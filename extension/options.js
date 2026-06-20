const DEFAULT_FOLDER = "Document/WebClips";
const $ = (id) => document.getElementById(id);

function parseFolders(text) {
  return Array.from(new Set(
    text.split("\n").map((s) => s.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean)
  ));
}

function fillDefaultSelect(folders, current) {
  const sel = $("default");
  sel.innerHTML = "";
  for (const f of folders) {
    const o = document.createElement("option");
    o.value = f; o.textContent = f;
    if (f === current) o.selected = true;
    sel.appendChild(o);
  }
}

async function load() {
  const s = await chrome.storage.local.get({ folders: [DEFAULT_FOLDER], defaultFolder: DEFAULT_FOLDER });
  const folders = (Array.isArray(s.folders) && s.folders.length) ? s.folders : [DEFAULT_FOLDER];
  $("folders").value = folders.join("\n");
  fillDefaultSelect(folders, s.defaultFolder);
}

// keep the default dropdown in sync as you edit the list
$("folders").addEventListener("input", () => {
  const folders = parseFolders($("folders").value);
  fillDefaultSelect(folders.length ? folders : [DEFAULT_FOLDER], $("default").value);
});

$("save").addEventListener("click", async () => {
  let folders = parseFolders($("folders").value);
  if (folders.length === 0) folders = [DEFAULT_FOLDER];
  let def = $("default").value;
  if (!folders.includes(def)) def = folders[0];
  await chrome.storage.local.set({ folders, defaultFolder: def });
  $("status").textContent = "Saved ✓";
  setTimeout(() => ($("status").textContent = ""), 2000);
});

$("fetch").addEventListener("click", async () => {
  $("status").style.color = "#667";
  $("status").textContent = "Asking the device… (it must be awake & on Wi-Fi)";
  try {
    const r = await chrome.runtime.sendMessage({ cmd: "refresh" });
    if (r && r.ok) {
      await load();
      $("status").style.color = "#2e7d32";
      $("status").textContent = "Folder list updated ✓";
    } else {
      $("status").style.color = "#cc3300";
      $("status").textContent = "Couldn't fetch (see the notification).";
    }
  } catch (e) {
    $("status").style.color = "#cc3300";
    $("status").textContent = "Error: " + e;
  }
});

// reflect background updates (e.g. after a fetch)
chrome.storage.onChanged.addListener((c, area) => { if (area === "local") load(); });

load();
