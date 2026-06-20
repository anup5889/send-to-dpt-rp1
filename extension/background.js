// Send to DPT-RP1 — toolbar button handler.
//
// Left-click  : render the current tab to PDF and send it to your DEFAULT folder.
// Right-click : a menu to send this page to a specific folder, change the default,
//               refresh the folder list from the device, or open Options.
//
// Rendering uses Chrome's own print engine (CDP Page.printToPDF) on the live tab,
// then streams the PDF in chunks to the native helper, which uploads via dptrp1.

const HOST = "com.dpt.send";
const CHUNK = 200 * 1024;
const DEFAULT_FOLDER = "Document/WebClips";

console.log("[dpt] background service worker loaded");

// ---------- small helpers ----------
function notify(title, message) {
  chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title, message: message || "" });
}
function badge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}
function clearBadgeSoon() {
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 4000);
}
async function getState() {
  const s = await chrome.storage.local.get({ folders: [DEFAULT_FOLDER], defaultFolder: DEFAULT_FOLDER });
  if (!Array.isArray(s.folders) || s.folders.length === 0) s.folders = [DEFAULT_FOLDER];
  if (!s.folders.includes(s.defaultFolder)) s.folders.unshift(s.defaultFolder || DEFAULT_FOLDER);
  return s;
}

// ---------- context menu ----------
async function buildMenus() {
  const { folders, defaultFolder } = await getState();
  await chrome.contextMenus.removeAll();

  chrome.contextMenus.create({ id: "send_parent", title: "Send this page to", contexts: ["action"] });
  for (const f of folders) {
    chrome.contextMenus.create({
      id: "send::" + f, parentId: "send_parent",
      title: f + (f === defaultFolder ? "  (default)" : ""), contexts: ["action"]
    });
  }
  chrome.contextMenus.create({ id: "sep1", type: "separator", contexts: ["action"] });

  chrome.contextMenus.create({ id: "default_parent", title: "Default folder", contexts: ["action"] });
  for (const f of folders) {
    chrome.contextMenus.create({
      id: "default::" + f, parentId: "default_parent", type: "radio",
      checked: f === defaultFolder, title: f, contexts: ["action"]
    });
  }
  chrome.contextMenus.create({ id: "sep2", type: "separator", contexts: ["action"] });
  chrome.contextMenus.create({ id: "refresh", title: "Refresh folder list from device", contexts: ["action"] });
  chrome.contextMenus.create({ id: "options", title: "Edit folders…", contexts: ["action"] });
}

chrome.runtime.onInstalled.addListener(buildMenus);
chrome.runtime.onStartup.addListener(buildMenus);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const id = info.menuItemId;
  if (id.startsWith("send::")) {
    sendPage(tab, id.slice(6));
  } else if (id.startsWith("default::")) {
    await chrome.storage.local.set({ defaultFolder: id.slice(9) });
    await buildMenus();
    notify("Default folder set", id.slice(9));
  } else if (id === "refresh") {
    refreshFolders();
  } else if (id === "options") {
    chrome.runtime.openOptionsPage();
  }
});

// ---------- render ----------
function printTabToPdf(tabId) {
  return new Promise((resolve, reject) => {
    const target = { tabId };
    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      chrome.debugger.sendCommand(target, "Page.enable", {}, () => {
        chrome.debugger.sendCommand(target, "Page.printToPDF",
          { printBackground: true, preferCSSPageSize: true }, (result) => {
            const err = chrome.runtime.lastError;
            chrome.debugger.detach(target, () => void chrome.runtime.lastError);
            if (err) reject(new Error(err.message));
            else if (!result || !result.data) reject(new Error("printToPDF returned no data"));
            else resolve(result.data);
          });
      });
    });
  });
}

// ---------- native messaging ----------
function nativeRequest(buildMessages) {
  // buildMessages(port) posts the messages; resolves with the first reply.
  return new Promise((resolve, reject) => {
    let port;
    try { port = chrome.runtime.connectNative(HOST); }
    catch (e) { return reject(e); }
    let settled = false;
    port.onMessage.addListener((msg) => { settled = true; resolve(msg); try { port.disconnect(); } catch (e) {} });
    port.onDisconnect.addListener(() => {
      if (!settled) reject(new Error(
        chrome.runtime.lastError ? chrome.runtime.lastError.message : "native helper disconnected"));
    });
    buildMessages(port);
  });
}

function streamPdf(port, title, folder, b64) {
  const total = Math.ceil(b64.length / CHUNK);
  port.postMessage({ type: "start", title, total, dest_folder: folder });
  for (let i = 0; i < total; i++) port.postMessage({ type: "chunk", data: b64.substr(i * CHUNK, CHUNK) });
  port.postMessage({ type: "end" });
}

// ---------- actions ----------
async function sendPage(tab, folder) {
  if (!tab || !tab.url || !/^https?:\/\//.test(tab.url)) {
    notify("Can't send this page", "Open a normal http(s) web page first.");
    return;
  }
  if (!folder) folder = (await getState()).defaultFolder;
  badge("…", "#888888");
  try {
    const pdf_b64 = await printTabToPdf(tab.id);
    console.log("[dpt] rendered PDF, base64 length =", pdf_b64.length, "folder =", folder);
    const response = await nativeRequest((port) => streamPdf(port, tab.title || "webpage", folder, pdf_b64));
    console.log("[dpt] native response:", response);
    if (response && response.ok) { badge("✓", "#2e7d32"); notify("Sent to DPT-RP1", response.message || ""); }
    else { badge("!", "#cc3300"); notify("Send failed", (response && response.message) || "Unknown error."); }
  } catch (e) {
    console.error("[dpt] error:", e);
    badge("!", "#cc3300"); notify("Send failed", String(e && e.message ? e.message : e));
  }
  clearBadgeSoon();
}

async function refreshFolders() {
  badge("…", "#888888");
  try {
    const resp = await nativeRequest((port) => port.postMessage({ type: "list_folders" }));
    if (resp && resp.ok && Array.isArray(resp.folders)) {
      const { folders, defaultFolder } = await getState();
      const merged = Array.from(new Set([...folders, ...resp.folders])).sort();
      await chrome.storage.local.set({ folders: merged, defaultFolder });
      await buildMenus();
      badge("✓", "#2e7d32");
      notify("Folder list updated", merged.length + " folders available");
    } else {
      badge("!", "#cc3300");
      notify("Couldn't list folders", (resp && resp.message) || "Is the device awake & on Wi-Fi?");
    }
  } catch (e) {
    badge("!", "#cc3300"); notify("Couldn't list folders", String(e && e.message ? e.message : e));
  }
  clearBadgeSoon();
}

// rebuild menu if the folder list / default changes (e.g. from the Options page)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.folders || changes.defaultFolder)) buildMenus();
});

// the Options page can ask us to fetch the device folder list
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.cmd === "refresh") {
    refreshFolders().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, message: String(e) }));
    return true; // async
  }
});

// left-click → default folder
chrome.action.onClicked.addListener((tab) => {
  console.log("[dpt] button clicked. tab url =", tab && tab.url);
  sendPage(tab, null);
});

// make sure menus exist even if the worker just woke up
buildMenus();
