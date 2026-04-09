const DEFAULTS = {
  enabled: true,
  ratio: 0.5,
  weight: 650,
  readerWpm: 300,
  readerChunkSize: 3,
  whitelist: [],
  blacklist: []
};

const els = {
  enabled: document.getElementById("enabled"),
  ratio: document.getElementById("ratio"),
  ratioValue: document.getElementById("ratioValue"),
  weight: document.getElementById("weight"),
  weightValue: document.getElementById("weightValue"),
  readerWpm: document.getElementById("readerWpm"),
  readerWpmValue: document.getElementById("readerWpmValue"),
  readerChunkSize: document.getElementById("readerChunkSize"),
  readerChunkSizeValue: document.getElementById("readerChunkSizeValue"),
  siteHost: document.getElementById("siteHost"),
  siteStatus: document.getElementById("siteStatus"),
  smartToggle: document.getElementById("smartToggle"),
  whitelistBtn: document.getElementById("whitelistBtn"),
  blacklistBtn: document.getElementById("blacklistBtn"),
  listHint: document.getElementById("listHint")
};

function normalizeHost(host = "") {
  return host.replace(/^www\./i, "").toLowerCase().trim();
}

function dedupeHosts(hosts = []) {
  return [...new Set(hosts.map(normalizeHost).filter(Boolean))];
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

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function getSettings() {
  const settings = await chrome.storage.local.get(DEFAULTS);
  return {
    enabled: Boolean(settings.enabled),
    ratio: Number(settings.ratio) || 0.5,
    weight: normalizeWeight(settings.weight),
    readerWpm: normalizeReaderWpm(settings.readerWpm),
    readerChunkSize: normalizeReaderChunkSize(settings.readerChunkSize),
    whitelist: dedupeHosts(settings.whitelist),
    blacklist: dedupeHosts(settings.blacklist)
  };
}

async function getPageState() {
  const tab = await getCurrentTab();
  if (!tab?.id) return null;

  try {
    return await chrome.tabs.sendMessage(tab.id, { type: "FAST_READ_GET_PAGE_STATE" });
  } catch {
    return null;
  }
}

async function refreshActiveTab() {
  const tab = await getCurrentTab();
  if (!tab?.id) return;

  try {
    await chrome.tabs.sendMessage(tab.id, { type: "FAST_READ_REFRESH" });
  } catch {
    // Ignore unsupported pages.
  }
}

function setUnsupportedState() {
  els.siteHost.textContent = "Unsupported page";
  els.siteStatus.textContent = "Open a normal website page to use the controls below.";
  els.smartToggle.disabled = true;
  els.whitelistBtn.disabled = true;
  els.blacklistBtn.disabled = true;
  els.listHint.textContent = "";
}

async function render() {
  const settings = await getSettings();
  const pageState = await getPageState();

  els.enabled.checked = settings.enabled;
  els.ratio.value = String(Math.round(settings.ratio * 100));
  els.ratioValue.textContent = `${Math.round(settings.ratio * 100)}%`;
  els.weight.value = String(settings.weight);
  els.weightValue.textContent = String(settings.weight);
  els.readerWpm.value = String(settings.readerWpm);
  els.readerWpmValue.textContent = `${settings.readerWpm} WPM`;
  els.readerChunkSize.value = String(settings.readerChunkSize);
  els.readerChunkSizeValue.textContent = String(settings.readerChunkSize);

  if (!pageState?.host) {
    setUnsupportedState();
    return;
  }

  const host = normalizeHost(pageState.host);
  const effective = computeEffective(settings, host);
  const inWhitelist = settings.whitelist.includes(host);
  const inBlacklist = settings.blacklist.includes(host);

  els.siteHost.textContent = host;

  if (!settings.enabled) {
    els.siteStatus.textContent = "Global switch is off.";
  } else if (effective) {
    els.siteStatus.textContent = "Currently enabled on this site.";
  } else {
    els.siteStatus.textContent = "Currently disabled on this site.";
  }

  els.smartToggle.disabled = !settings.enabled;
  els.whitelistBtn.disabled = false;
  els.blacklistBtn.disabled = false;

  els.smartToggle.textContent = effective ? "Disable on this site" : "Enable on this site";
  els.whitelistBtn.textContent = inWhitelist ? "Remove from whitelist" : "Add to whitelist";
  els.blacklistBtn.textContent = inBlacklist ? "Remove from blacklist" : "Add to blacklist";

  if (settings.whitelist.length > 0) {
    els.listHint.textContent =
      "Whitelist mode is active: only whitelisted sites are enabled, unless blacklisted.";
  } else {
    els.listHint.textContent =
      "No whitelist entries yet: the extension runs on all sites except blacklisted ones.";
  }
}

els.enabled.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: els.enabled.checked });
  await refreshActiveTab();
  await render();
});

els.ratio.addEventListener("input", () => {
  els.ratioValue.textContent = `${els.ratio.value}%`;
});

els.ratio.addEventListener("change", async () => {
  const ratio = Number(els.ratio.value) / 100;
  await chrome.storage.local.set({ ratio });
  await refreshActiveTab();
  await render();
});

els.weight.addEventListener("input", () => {
  els.weightValue.textContent = els.weight.value;
});

els.weight.addEventListener("change", async () => {
  const weight = normalizeWeight(els.weight.value);
  await chrome.storage.local.set({ weight });
  await refreshActiveTab();
  await render();
});

els.readerWpm.addEventListener("input", () => {
  els.readerWpmValue.textContent = `${els.readerWpm.value} WPM`;
});

els.readerWpm.addEventListener("change", async () => {
  const readerWpm = normalizeReaderWpm(els.readerWpm.value);
  await chrome.storage.local.set({ readerWpm });
  await render();
});

els.readerChunkSize.addEventListener("input", () => {
  els.readerChunkSizeValue.textContent = els.readerChunkSize.value;
});

els.readerChunkSize.addEventListener("change", async () => {
  const readerChunkSize = normalizeReaderChunkSize(els.readerChunkSize.value);
  await chrome.storage.local.set({ readerChunkSize });
  await render();
});

els.smartToggle.addEventListener("click", async () => {
  const settings = await getSettings();
  const pageState = await getPageState();
  if (!pageState?.host || !settings.enabled) return;

  const host = normalizeHost(pageState.host);
  let whitelist = [...settings.whitelist];
  let blacklist = [...settings.blacklist];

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

  await refreshActiveTab();
  await render();
});

els.whitelistBtn.addEventListener("click", async () => {
  const settings = await getSettings();
  const pageState = await getPageState();
  if (!pageState?.host) return;

  const host = normalizeHost(pageState.host);
  let whitelist = [...settings.whitelist];
  const blacklist = settings.blacklist.filter((item) => item !== host);

  if (whitelist.includes(host)) {
    whitelist = whitelist.filter((item) => item !== host);
  } else {
    whitelist.push(host);
  }

  await chrome.storage.local.set({
    whitelist: dedupeHosts(whitelist),
    blacklist: dedupeHosts(blacklist)
  });

  await refreshActiveTab();
  await render();
});

els.blacklistBtn.addEventListener("click", async () => {
  const settings = await getSettings();
  const pageState = await getPageState();
  if (!pageState?.host) return;

  const host = normalizeHost(pageState.host);
  let blacklist = [...settings.blacklist];
  const whitelist = settings.whitelist.filter((item) => item !== host);

  if (blacklist.includes(host)) {
    blacklist = blacklist.filter((item) => item !== host);
  } else {
    blacklist.push(host);
  }

  await chrome.storage.local.set({
    whitelist: dedupeHosts(whitelist),
    blacklist: dedupeHosts(blacklist)
  });

  await refreshActiveTab();
  await render();
});

render();
