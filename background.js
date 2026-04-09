const DEFAULTS = {
  enabled: true,
  ratio: 0.5,
  weight: 650,
  readerWpm: 300,
  readerChunkSize: 3,
  whitelist: [],
  blacklist: []
};

function normalizeHost(host = "") {
  return host.replace(/^www\./i, "").toLowerCase().trim();
}

function dedupeHosts(hosts = []) {
  return [...new Set(hosts.map(normalizeHost).filter(Boolean))];
}

function normalizeWeight(weight) {
  const number = Number(weight);
  if (!Number.isFinite(number)) return DEFAULTS.weight;
  return Math.max(500, Math.min(900, number));
}

function normalizeReaderWpm(wpm) {
  const number = Number(wpm);
  if (!Number.isFinite(number)) return DEFAULTS.readerWpm;
  return Math.max(150, Math.min(800, number));
}

function normalizeReaderChunkSize(size) {
  const number = Number(size);
  if (!Number.isFinite(number)) return DEFAULTS.readerChunkSize;
  return Math.max(1, Math.min(4, Math.round(number)));
}

function computeEffective(settings, host) {
  const normalizedHost = normalizeHost(host);
  const whitelist = dedupeHosts(settings.whitelist);
  const blacklist = dedupeHosts(settings.blacklist);

  if (!settings.enabled) return false;
  if (blacklist.includes(normalizedHost)) return false;
  if (whitelist.length > 0) return whitelist.includes(normalizedHost);
  return true;
}

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function refreshTab(tabId) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "FAST_READ_REFRESH" });
  } catch {
    // Ignore unsupported pages.
  }
}

async function sendTabMessage(tabId, message) {
  if (!tabId) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await chrome.storage.local.get(DEFAULTS);
  await chrome.storage.local.set({
    enabled: Boolean(settings.enabled),
    ratio: Number(settings.ratio) || 0.5,
    weight: normalizeWeight(settings.weight),
    readerWpm: normalizeReaderWpm(settings.readerWpm),
    readerChunkSize: normalizeReaderChunkSize(settings.readerChunkSize),
    whitelist: dedupeHosts(settings.whitelist),
    blacklist: dedupeHosts(settings.blacklist)
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getCurrentTab();
  if (!tab?.id) return;

  if (command === "read-selection-word-by-word") {
    await sendTabMessage(tab.id, { type: "FAST_READ_FLASH_SELECTION" });
    return;
  }

  if (command !== "toggle-current-site") return;

  try {
    const pageState = await chrome.tabs.sendMessage(tab.id, {
      type: "FAST_READ_GET_PAGE_STATE"
    });

    const host = normalizeHost(pageState?.host || "");
    if (!host) return;

    const settings = await chrome.storage.local.get(DEFAULTS);
    let whitelist = dedupeHosts(settings.whitelist);
    let blacklist = dedupeHosts(settings.blacklist);

    if (computeEffective(settings, host)) {
      whitelist = whitelist.filter((item) => item !== host);
      if (!blacklist.includes(host)) blacklist.push(host);
    } else {
      blacklist = blacklist.filter((item) => item !== host);
      if (whitelist.length > 0 && !whitelist.includes(host)) whitelist.push(host);
    }

    await chrome.storage.local.set({
      whitelist: dedupeHosts(whitelist),
      blacklist: dedupeHosts(blacklist)
    });

    await refreshTab(tab.id);
  } catch {
    // Ignore unsupported pages.
  }
});
