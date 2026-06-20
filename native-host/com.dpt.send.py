#!/usr/bin/env python3
"""
Native messaging host for the "Send to DPT-RP1" Chrome extension.

Protocol (all messages are 4-byte-length-prefixed JSON over stdio):

  list folders:   {"type":"list_folders"}
                  -> {"ok":true,"folders":[...]}

  send a PDF:     {"type":"start","title":...,"total":N,"dest_folder":"Document/X"}
                  {"type":"chunk","data":<base64 piece>}   (xN)
                  {"type":"end"}
                  -> {"ok":true,"message":...}

A single {"pdf_b64":...,"title":...,"dest_folder":...} message is also accepted.

stdout is the messaging channel — nothing but framed replies may go there. All
subprocess output is redirected away; a debug log is written to
~/.dptrp1/extension.log and crash output to ~/.dptrp1/host-stderr.log.
"""

import sys
import os
import json
import struct
import shutil
import base64
import tempfile
import subprocess
import datetime

HOME = os.path.expanduser("~")
CONF_DIR = os.path.join(HOME, ".dptrp1")
CONF_FILE = os.path.join(CONF_DIR, "config")
LOG_FILE = os.path.join(CONF_DIR, "extension.log")


def log(msg):
    try:
        os.makedirs(CONF_DIR, exist_ok=True)
        with open(LOG_FILE, "a") as f:
            f.write("%s  %s\n" % (datetime.datetime.now().isoformat(timespec="seconds"), msg))
    except Exception:
        pass


# ---- native messaging framing ------------------------------------------------
def read_message():
    raw_len = sys.stdin.buffer.read(4)
    if len(raw_len) < 4:
        return None
    msg_len = struct.unpack("=I", raw_len)[0]
    data = sys.stdin.buffer.read(msg_len).decode("utf-8")
    return json.loads(data)


def send_message(obj):
    encoded = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


# ---- config / tooling --------------------------------------------------------
def load_config():
    cfg = {"DEST_FOLDER": "Document/WebClips"}
    if not os.path.exists(CONF_FILE):
        raise RuntimeError("No ~/.dptrp1/config — run setup-dpt.sh first.")
    with open(CONF_FILE) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            cfg[key.strip()] = val.strip().strip('"').strip("'")
    cfg["CLIENT_ID"] = os.path.expanduser(cfg.get("CLIENT_ID", ""))
    cfg["KEY"] = os.path.expanduser(cfg.get("KEY", ""))
    for req in ("DPT_ADDR", "CLIENT_ID", "KEY"):
        if not cfg.get(req):
            raise RuntimeError("Config missing %s — re-run setup-dpt.sh." % req)
    return cfg


def find_dptrp1(cfg=None):
    if cfg and cfg.get("DPTRP1_BIN") and os.path.exists(cfg["DPTRP1_BIN"]):
        return cfg["DPTRP1_BIN"]
    path = shutil.which("dptrp1")
    if path:
        return path
    import glob
    candidates = [
        os.path.join(HOME, ".local/bin/dptrp1"),
        "/opt/homebrew/bin/dptrp1",
        "/usr/local/bin/dptrp1",
        "/Library/Frameworks/Python.framework/Versions/Current/bin/dptrp1",
    ]
    candidates += glob.glob("/Library/Frameworks/Python.framework/Versions/*/bin/dptrp1")
    candidates += glob.glob(os.path.join(HOME, "Library/Python/*/bin/dptrp1"))
    for p in candidates:
        if os.path.exists(p):
            return p
    raise RuntimeError("`dptrp1` not found. Set DPTRP1_BIN in ~/.dptrp1/config.")


def dptrp1_run(dptrp1, cfg, args, timeout=120):
    return subprocess.run(
        [dptrp1, "--addr", cfg["DPT_ADDR"], "--client-id", cfg["CLIENT_ID"], "--key", cfg["KEY"]] + args,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
    )


def safe_name(title):
    bad = '/:\\*?"<>|'
    out = "".join("_" if ch in bad else ch for ch in (title or "webpage"))
    return (out.strip() or "webpage")[:80]


def normalize_folder(folder):
    folder = (folder or "").strip().strip("/")
    if not folder:
        folder = "Document/WebClips"
    if not folder.startswith("Document"):
        folder = "Document/" + folder
    return folder


def ensure_folder(dptrp1, cfg, folder):
    # create each path level (harmless if it already exists). "Document" is root.
    parts = folder.split("/")
    path = ""
    for p in parts:
        path = p if not path else path + "/" + p
        if path == "Document":
            continue
        try:
            dptrp1_run(dptrp1, cfg, ["new-folder", path], timeout=30)
        except Exception:
            pass


# ---- actions -----------------------------------------------------------------
def handle_pdf(title, b64, dest_folder=None):
    if not b64:
        return {"ok": False, "message": "No PDF data received from the extension."}
    try:
        pdf_bytes = base64.b64decode(b64)
    except Exception as e:
        return {"ok": False, "message": "Bad PDF data: %s" % e}
    if not pdf_bytes:
        return {"ok": False, "message": "Empty PDF."}

    cfg = load_config()
    dptrp1 = find_dptrp1(cfg)
    folder = normalize_folder(dest_folder or cfg.get("DEST_FOLDER"))

    tmpdir = tempfile.mkdtemp(prefix="dptclip_")
    pdf_path = os.path.join(tmpdir, "page.pdf")
    try:
        with open(pdf_path, "wb") as f:
            f.write(pdf_bytes)
        ensure_folder(dptrp1, cfg, folder)
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        remote = "%s/%s %s.pdf" % (folder, safe_name(title), stamp)
        proc = dptrp1_run(dptrp1, cfg, ["upload", pdf_path, remote])
        if proc.returncode != 0:
            out = (proc.stdout or b"").decode("utf-8", "replace")[-300:]
            log("upload failed: " + out)
            return {"ok": False, "message": "Upload failed (device awake & on Wi-Fi?). " + out.strip()}
        log("sent ok: " + remote)
        return {"ok": True, "message": "%s  →  %s" % (safe_name(title), folder)}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def _run_capture(dptrp1, cfg, args):
    try:
        p = dptrp1_run(dptrp1, cfg, args, timeout=60)
        return (p.stdout or b"").decode("utf-8", "replace"), p.returncode
    except Exception as e:
        return ("__error__ %r" % e, 1)


def list_folders():
    cfg = load_config()
    dptrp1 = find_dptrp1(cfg)
    folders = set([normalize_folder(cfg.get("DEST_FOLDER"))])

    lf_text, lf_rc = _run_capture(dptrp1, cfg, ["list-folders"])
    ld_text, ld_rc = _run_capture(dptrp1, cfg, ["list-documents"])

    # raw dump so issues can be diagnosed from ~/.dptrp1/folderdump.txt
    try:
        with open(os.path.join(CONF_DIR, "folderdump.txt"), "w") as f:
            f.write("### list-folders (rc=%s)\n%s\n\n### list-documents (rc=%s)\n%s\n"
                    % (lf_rc, lf_text, ld_rc, ld_text))
    except Exception:
        pass

    looks_bad = lambda t: ("__error__" in t) or ("usage:" in t.lower()) or ("invalid choice" in t.lower())

    # (a) dedicated folder listing, if the CLI supports it — one path per line
    if lf_rc == 0 and not looks_bad(lf_text):
        for line in lf_text.splitlines():
            p = line.strip().strip("/")
            if p:
                folders.add(normalize_folder(p))

    # (b) derive folders from document paths
    if not looks_bad(ld_text):
        for line in ld_text.splitlines():
            p = line.strip().strip("/")
            if not p:
                continue
            np = p if p.startswith("Document") else "Document/" + p
            comps = np.split("/")
            for i in range(2, len(comps)):  # ancestor dirs, excluding the file itself
                folders.add("/".join(comps[:i]))

    out = sorted(f for f in folders if f and f != "Document")
    log("list_folders -> %d folders" % len(out))
    return {"ok": True, "folders": out}


# ---- main loop ---------------------------------------------------------------
def main():
    title = "webpage"
    dest_folder = None
    chunks = []
    try:
        try:
            os.makedirs(CONF_DIR, exist_ok=True)
            sys.stderr = open(os.path.join(CONF_DIR, "host-stderr.log"), "a")
        except Exception:
            pass
        log("host launched: python=%s exe=%s" % (sys.version.split()[0], sys.executable))

        while True:
            msg = read_message()
            if msg is None:
                break
            mtype = (msg or {}).get("type")

            if mtype == "list_folders":
                try:
                    reply = list_folders()
                except Exception as e:
                    log("error: %r" % e)
                    reply = {"ok": False, "message": str(e)}
                send_message(reply)
                break
            elif mtype == "start":
                title = msg.get("title", "webpage")
                dest_folder = msg.get("dest_folder")
                chunks = []
            elif mtype == "chunk":
                chunks.append(msg.get("data", ""))
            elif mtype == "end":
                try:
                    reply = handle_pdf(title, "".join(chunks), dest_folder)
                except Exception as e:
                    log("error: %r" % e)
                    reply = {"ok": False, "message": str(e)}
                send_message(reply)
                break
            else:
                try:
                    b64 = (msg or {}).get("pdf_b64") or (msg or {}).get("pdf")
                    reply = handle_pdf(msg.get("title", "webpage"), b64, msg.get("dest_folder"))
                except Exception as e:
                    log("error: %r" % e)
                    reply = {"ok": False, "message": str(e)}
                send_message(reply)
                break
    except Exception as e:
        log("fatal: %r" % e)


if __name__ == "__main__":
    main()
