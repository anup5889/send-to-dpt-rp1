# Send to DPT-RP1

A one-click Chrome toolbar button that sends the web page you're reading to a
**Sony DPT-RP1** as a PDF — like the *Send to Supernote* extension, but for the
DPT-RP1.

The DPT-RP1 has no working "send from browser" tool of its own and Sony's app is
discontinued, so this fills the gap using the community
[`dpt-rp1-py`](https://github.com/janten/dpt-rp1-py) project to talk to the
device directly over your Wi-Fi (or USB). No cloud, no account — everything stays
on your local network.

> **Platform:** macOS + Chromium-family browsers (Chrome, Brave, Edge, Chromium).
> Linux/Windows would need small tweaks to the installer paths (PRs welcome).

---

## How it works

```
toolbar button
   └─ renders the CURRENT tab to PDF with Chrome's own print engine (CDP Page.printToPDF)
        └─ streams the PDF in chunks to a tiny native helper (Python)
             └─ the helper uploads it to the DPT-RP1 via `dptrp1`
```

Because it renders the *live tab*, pages behind a login render correctly (unlike
headless approaches), and because it uses Chrome's own engine there's no second
browser process to fight with.

---

## Requirements

- macOS, with **Google Chrome** (or Brave / Edge / Chromium).
- **Python 3** (preinstalled on macOS; or from python.org / Homebrew).
- A **Sony DPT-RP1** on the same Wi-Fi as your Mac (or connected by USB).
- [`dpt-rp1-py`](https://github.com/janten/dpt-rp1-py) — installed for you by the setup script.

---

## Install

### 1. Pair your Mac with the device (one time)

```bash
git clone https://github.com/<you>/send-to-dpt-rp1.git
cd send-to-dpt-rp1
chmod +x setup-dpt.sh native-host/install-host.sh native-host/com.dpt.send.py
./setup-dpt.sh
```

`setup-dpt.sh` installs `dpt-rp1-py`, asks for the device address (just press Enter
to use `digitalpaper.local`), and walks you through pairing — you'll type an
8-digit PIN that appears **on the device screen**. This writes your credentials
and config to `~/.dptrp1/`.

> Quit Sony's Digital Paper App first — the device allows one client at a time.
> If pairing errors with "Nonce N2 doesn't match", reboot the DPT-RP1 and retry.

### 2. Install the button

1. Open `chrome://extensions`, turn on **Developer mode** (top-right).
2. Click **Load unpacked** and select the **`extension`** folder.
3. Copy the **Extension ID** shown on the card.
4. Register the native helper:
   ```bash
   cd native-host
   ./install-host.sh        # paste the Extension ID when asked
   ```
5. **Fully quit and reopen Chrome** (native helpers load only at launch).
6. Click the 🧩 puzzle icon and **pin** *Send to DPT-RP1* to your toolbar.

---

## Use it

1. Make sure the DPT-RP1 is **awake** and on Wi-Fi.
2. On any normal web page:
   - **Left-click** the button → sends to your **default folder**.
   - **Right-click** the button → choose a specific folder for this page, change the
     default, refresh the folder list from the device, or open **Edit folders…**.
3. The badge shows `…` then `✓`; the PDF appears in the chosen folder.

You can also bind a keyboard shortcut at `chrome://extensions/shortcuts`.

### Choosing folders

By default everything goes to `Document/WebClips`. To use others, right-click the
button → **Edit folders…** (the options page), list one folder per line (e.g.
`Document/Articles`), and pick a default. Folders are **created on the device
automatically** if they don't exist, so you can name a new one freely. The
**Refresh folder list from device** button pulls in folders you already have on
the DPT-RP1.

---

## Troubleshooting

Every send is logged to `~/.dptrp1/extension.log`. Open the extension's
**service worker** console (from `chrome://extensions`) to see `[dpt] …` lines.

| Symptom | Likely cause / fix |
|---|---|
| Button does nothing, no logs | Chrome loaded an old/duplicate copy of the extension. Remove it and Load unpacked from the correct `extension/` folder. |
| "Helper not reachable" / host not found | Extension ID in the helper manifest doesn't match, or Chrome wasn't restarted. Re-run `install-host.sh` and fully quit/reopen Chrome. |
| "Error when communicating with the native messaging host", no `host launched` log | Chrome couldn't start the helper. Re-run `install-host.sh` (it writes a wrapper with an explicit Python path) and restart Chrome. |
| "Send failed" / upload error | Device asleep, off Wi-Fi, or wrong address. Wake it; check `DPT_ADDR` in `~/.dptrp1/config`. |
| Blank/odd PDF | Some pages print poorly; try `preferCSSPageSize` off, or use the page's own Print → Save as PDF and upload with `dptrp1`. |

---

## Credits & license

Built on [`janten/dpt-rp1-py`](https://github.com/janten/dpt-rp1-py) — all the
hard device-protocol work is theirs; this repo is a browser front-end on top of
it. Please see that project for its own license and terms.

This project is released under the **MIT License** (see [LICENSE](LICENSE)).
Not affiliated with or endorsed by Sony.
