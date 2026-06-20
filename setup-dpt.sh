#!/usr/bin/env bash
#
# setup-dpt.sh — one-time setup: install dpt-rp1-py, pair this Mac with your
# DPT-RP1, and write the config the extension helper uses.
#
# Run this ONCE. After it succeeds, install the browser extension (see README).

set -euo pipefail

CONF_DIR="$HOME/.dptrp1"
CONF_FILE="$CONF_DIR/config"
CLIENT_ID="$CONF_DIR/deviceid.dat"
KEY="$CONF_DIR/privatekey.dat"

echo "==> Send-to-DPT-RP1 setup"
mkdir -p "$CONF_DIR"

# ---------------------------------------------------------------------------
# 1. Install dptrp1 (the dpt-rp1-py CLI)
# ---------------------------------------------------------------------------
if command -v dptrp1 >/dev/null 2>&1; then
  echo "==> dptrp1 already installed: $(command -v dptrp1)"
else
  echo "==> Installing dpt-rp1-py ..."
  if command -v pipx >/dev/null 2>&1; then
    pipx install dpt-rp1-py
  elif command -v brew >/dev/null 2>&1; then
    brew install pipx && pipx ensurepath && pipx install dpt-rp1-py
  else
    python3 -m pip install --user dpt-rp1-py
  fi
fi
command -v dptrp1 >/dev/null 2>&1 || {
  echo "!! 'dptrp1' is not on PATH. Open a new terminal (or run 'pipx ensurepath') and re-run."
  exit 1
}

# locate the dptrp1 binary by absolute path (Chrome launches the helper with a
# minimal PATH, so the extension helper needs the explicit location).
DPTRP1_BIN="$(command -v dptrp1 || true)"
if [[ -z "$DPTRP1_BIN" ]]; then
  DPTRP1_BIN="$(ls -1 /Library/Frameworks/Python.framework/Versions/*/bin/dptrp1 2>/dev/null | sort -V | tail -1 || true)"
fi

# ---------------------------------------------------------------------------
# 2. Device address
# ---------------------------------------------------------------------------
echo
echo "Your DPT-RP1 must be awake and on the SAME Wi-Fi (or connected by USB)."
echo "Tip: you can usually just use the name 'digitalpaper.local'."
echo "To find the numeric IP: on the device, Settings -> Wi-Fi -> tap the connected network."
echo
read -r -p "Enter your DPT-RP1 address [digitalpaper.local]: " DPT_ADDR
DPT_ADDR="${DPT_ADDR:-digitalpaper.local}"

# ---------------------------------------------------------------------------
# 3. Register (pairing)
# ---------------------------------------------------------------------------
echo
echo "Make sure the Sony Digital Paper App is FULLY QUIT before continuing."
echo "You do NOT need to find a PIN first — registration makes the device show one."
echo
read -r -p "Press Enter to begin registration ..." _

echo "==> Starting registration. An 8-digit PIN will appear on the DEVICE screen;"
echo "    type it here when prompted."
# Global options must come BEFORE the 'register' subcommand.
dptrp1 --addr "$DPT_ADDR" --client-id "$CLIENT_ID" --key "$KEY" register

if [[ ! -f "$CLIENT_ID" || ! -f "$KEY" ]]; then
  echo "!! Registration did not produce credential files."
  echo "   Common fixes: quit the Digital Paper App, reboot the DPT-RP1, retry."
  exit 1
fi

# ---------------------------------------------------------------------------
# 4. Write config
# ---------------------------------------------------------------------------
{
  echo "# Config for the Send to DPT-RP1 helper"
  echo "DPT_ADDR=\"$DPT_ADDR\""
  echo "CLIENT_ID=\"$CLIENT_ID\""
  echo "KEY=\"$KEY\""
  echo "# Folder on the device to drop pages into (root is \"Document\")."
  echo "DEST_FOLDER=\"Document/WebClips\""
  [[ -n "$DPTRP1_BIN" ]] && {
    echo "# Absolute path to dptrp1 (Chrome launches the helper with a minimal PATH)."
    echo "DPTRP1_BIN=\"$DPTRP1_BIN\""
  }
} > "$CONF_FILE"

# create the destination folder (harmless if it exists)
dptrp1 --addr "$DPT_ADDR" --client-id "$CLIENT_ID" --key "$KEY" \
  new-folder "Document/WebClips" 2>/dev/null || true

echo
echo "==> Setup complete. Config: $CONF_FILE"
echo "    Next: install the browser extension (see README -> 'Install the button')."
