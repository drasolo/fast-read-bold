(() => {
  const DEFAULTS = {
    enabled: true,
    ratio: 0.5,
    weight: 650,
    readerWpm: 300,
    readerChunkSize: 3,
    whitelist: [],
    blacklist: []
  };

  const WORD_RE = /\p{L}[\p{L}\p{M}\p{N}'’\-]*/gu;
  const ROOT_SELECTORS = [
    "article",
    "main",
    "[role='main']",
    "#content",
    "#main",
    ".post-content",
    ".entry-content",
    ".article-content",
    ".article__content",
    ".story-body",
    ".main-content",
    ".content"
  ];
  const BLOCK_SELECTOR = "p, li, blockquote, h1, h2, h3, h4, figcaption";

  let observer = null;
  let refreshTimer = null;
  let isRefreshing = false;
  let reader = null;

  function normalizeHost(host = location.hostname) {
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

  function computeEffective(settings) {
    const host = normalizeHost();
    const whitelist = dedupeHosts(settings.whitelist);
    const blacklist = dedupeHosts(settings.blacklist);

    if (!settings.enabled) return false;
    if (blacklist.includes(host)) return false;
    if (whitelist.length > 0) return whitelist.includes(host);
    return true;
  }

  function isHidden(el) {
    if (!el || !(el instanceof Element)) return true;
    const style = window.getComputedStyle(el);
    return style.display === "none" || style.visibility === "hidden";
  }

  function shouldSkipElement(el) {
    if (!el || !(el instanceof Element)) return true;
    if (el.closest(".fr-text-node, [data-fast-read-ignore='1']")) return true;
    if (
      el.closest(
        "script, style, noscript, textarea, input, code, pre, svg, canvas, button, select, option, nav, header, footer, aside"
      )
    ) {
      return true;
    }
    if (
      el.closest(
        "[contenteditable='true'], [contenteditable=''], [role='navigation'], .sidebar, .comment, .comments, .advert, .ads, .menu, .navbar, .breadcrumb, .toc, .pager, .pagination, .related-posts"
      )
    ) {
      return true;
    }
    return false;
  }

  function getReadableTextLength(el) {
    if (!el || isHidden(el) || shouldSkipElement(el)) return 0;

    let score = 0;
    const blocks = el.querySelectorAll("p, li, blockquote");

    for (const block of blocks) {
      if (isHidden(block) || shouldSkipElement(block)) continue;
      const text = (block.innerText || block.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length >= 60) score += Math.min(text.length, 500);
    }

    return score;
  }

  function pickMainRoot() {
    const candidates = [];
    const seen = new Set();

    for (const selector of ROOT_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (!seen.has(el) && !shouldSkipElement(el)) {
          seen.add(el);
          candidates.push(el);
        }
      }
    }

    let best = null;
    let bestScore = 0;

    for (const el of candidates) {
      const score = getReadableTextLength(el);
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }

    if (best && bestScore >= 500) return best;
    return document.body;
  }

  function getProcessingBlocks(root) {
    if (!root) return [];

    const blocks = [...root.querySelectorAll(BLOCK_SELECTOR)].filter((el) => {
      if (isHidden(el) || shouldSkipElement(el)) return false;
      const minLength = el.matches("h1, h2, h3, h4") ? 4 : 20;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      return text.length >= minLength;
    });

    return blocks.length ? blocks : [root];
  }

  function shouldProcessTextNode(node) {
    if (!node || !node.nodeValue) return false;
    if (!/\p{L}/u.test(node.nodeValue)) return false;
    if (!node.nodeValue.trim()) return false;

    const parent = node.parentElement;
    if (!parent || shouldSkipElement(parent)) return false;
    if (parent.closest(".fr-text-node")) return false;

    return true;
  }

  function buildWord(word, ratio) {
    const chars = Array.from(word);
    const splitIndex = Math.max(
      1,
      Math.min(chars.length, Math.round(chars.length * ratio))
    );

    const wrapper = document.createElement("span");
    wrapper.className = "fr-word";

    const bold = document.createElement("span");
    bold.className = "fr-bold";
    bold.textContent = chars.slice(0, splitIndex).join("");

    wrapper.appendChild(bold);
    wrapper.appendChild(document.createTextNode(chars.slice(splitIndex).join("")));

    return wrapper;
  }

  function transformTextNode(node, ratio) {
    const text = node.nodeValue;
    WORD_RE.lastIndex = 0;

    let match;
    let lastIndex = 0;
    let changed = false;

    const wrapper = document.createElement("span");
    wrapper.className = "fr-text-node";
    wrapper.dataset.fastReadIgnore = "1";
    wrapper.__frOriginal = text;

    while ((match = WORD_RE.exec(text)) !== null) {
      changed = true;

      if (match.index > lastIndex) {
        wrapper.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }

      wrapper.appendChild(buildWord(match[0], ratio));
      lastIndex = match.index + match[0].length;
    }

    if (!changed) return;

    if (lastIndex < text.length) {
      wrapper.appendChild(document.createTextNode(text.slice(lastIndex)));
    }

    node.replaceWith(wrapper);
  }

  function processSubtree(root, ratio) {
    if (!root) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];

    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (shouldProcessTextNode(node)) nodes.push(node);
    }

    for (const node of nodes) {
      transformTextNode(node, ratio);
    }
  }

  function applyToPage(ratio, weight) {
    document.documentElement.style.setProperty("--fr-bold-weight", String(weight));

    const root = pickMainRoot();
    const blocks = getProcessingBlocks(root);

    for (const block of blocks) {
      processSubtree(block, ratio);
    }
  }

  function restorePage() {
    document.querySelectorAll(".fr-text-node").forEach((el) => {
      const original =
        typeof el.__frOriginal === "string" ? el.__frOriginal : el.textContent;
      el.replaceWith(document.createTextNode(original));
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }

    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  }

  function startObserver(ratio) {
    stopObserver();

    observer = new MutationObserver((mutations) => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        for (const mutation of mutations) {
          for (const added of mutation.addedNodes) {
            if (added.nodeType === Node.TEXT_NODE) {
              if (shouldProcessTextNode(added)) transformTextNode(added, ratio);
              continue;
            }

            if (added.nodeType !== Node.ELEMENT_NODE) continue;
            if (shouldSkipElement(added)) continue;

            const blocks = added.matches?.(BLOCK_SELECTOR)
              ? [added]
              : getProcessingBlocks(added);

            for (const block of blocks) {
              processSubtree(block, ratio);
            }
          }
        }
      }, 120);
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  function getSelectedText() {
    return String(window.getSelection()?.toString() || "").replace(/\s+/g, " ").trim();
  }

  function splitReaderWords(text) {
    return text.match(/\S+/g) || [];
  }

  function buildReaderChunks(words, chunkSize) {
    const chunks = [];

    for (let i = 0; i < words.length; i += chunkSize) {
      const chunkWords = words.slice(i, i + chunkSize);
      chunks.push({
        text: chunkWords.join(" "),
        wordCount: chunkWords.length,
        wordStart: i + 1,
        wordEnd: i + chunkWords.length
      });
    }

    return chunks;
  }

  function getReaderDelay(chunk, wpm) {
    const text = chunk?.text || "";
    const baseDelay = (60000 / wpm) * (chunk?.wordCount || 1);

    if (/[.!?]["')\]]*$/.test(text)) return baseDelay + 420;
    if (/[,;:]["')\]]*$/.test(text)) return baseDelay + 220;

    return baseDelay;
  }

  function ensureReader() {
    if (reader) return reader;

    const overlay = document.createElement("div");
    overlay.className = "fr-reader";
    overlay.dataset.fastReadIgnore = "1";
    overlay.hidden = true;

    const word = document.createElement("div");
    word.className = "fr-reader__word";

    const status = document.createElement("div");
    status.className = "fr-reader__status";

    const controls = document.createElement("div");
    controls.className = "fr-reader__controls";

    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "fr-reader__button";
    playButton.textContent = "Pause";

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "fr-reader__button";
    closeButton.textContent = "Close";

    controls.append(playButton, closeButton);
    overlay.append(word, status, controls);
    document.documentElement.appendChild(overlay);

    reader = {
      overlay,
      word,
      status,
      playButton,
      timer: null,
      chunks: [],
      index: 0,
      wpm: DEFAULTS.readerWpm,
      totalWords: 0,
      playing: false
    };

    playButton.addEventListener("click", toggleReader);
    closeButton.addEventListener("click", closeReader);

    document.addEventListener("keydown", (event) => {
      if (!reader || reader.overlay.hidden) return;

      if (event.key === "Escape") {
        event.preventDefault();
        closeReader();
      }

      if (event.key === " " && event.target === document.body) {
        event.preventDefault();
        toggleReader();
      }
    });

    return reader;
  }

  function renderReader() {
    if (!reader) return;

    const count = reader.chunks.length;
    const current = count > 0 ? Math.min(reader.index + 1, count) : 0;
    const chunk = count > 0 ? reader.chunks[reader.index] : null;

    reader.word.textContent = chunk ? chunk.text : "Select text first";
    reader.status.textContent =
      chunk
        ? `${chunk.wordStart}-${chunk.wordEnd} / ${reader.totalWords} words · ${current} / ${count} flashes · ${reader.wpm} WPM`
        : "Highlight text on the page, then press the reader shortcut.";
    reader.playButton.textContent = reader.playing ? "Pause" : "Play";
  }

  function scheduleReader() {
    if (!reader) return;

    clearTimeout(reader.timer);
    reader.timer = null;

    if (!reader.playing || reader.chunks.length === 0) {
      renderReader();
      return;
    }

    reader.timer = setTimeout(() => {
      if (!reader) return;

      if (reader.index >= reader.chunks.length - 1) {
        reader.playing = false;
        renderReader();
        return;
      }

      reader.index += 1;
      renderReader();
      scheduleReader();
    }, getReaderDelay(reader.chunks[reader.index], reader.wpm));

    renderReader();
  }

  function toggleReader() {
    if (!reader || reader.chunks.length === 0) return;
    reader.playing = !reader.playing;
    scheduleReader();
  }

  function closeReader() {
    if (!reader) return;
    clearTimeout(reader.timer);
    reader.timer = null;
    reader.playing = false;
    reader.overlay.hidden = true;
  }

  function showReaderMessage() {
    const activeReader = ensureReader();

    clearTimeout(activeReader.timer);
    activeReader.timer = null;
    activeReader.chunks = [];
    activeReader.index = 0;
    activeReader.totalWords = 0;
    activeReader.playing = false;
    activeReader.overlay.hidden = false;
    renderReader();
  }

  async function openSelectionReader() {
    const words = splitReaderWords(getSelectedText());

    if (words.length === 0) {
      showReaderMessage();
      return;
    }

    const settings = await chrome.storage.local.get(DEFAULTS);
    const activeReader = ensureReader();
    const chunkSize = normalizeReaderChunkSize(settings.readerChunkSize);

    clearTimeout(activeReader.timer);
    activeReader.chunks = buildReaderChunks(words, chunkSize);
    activeReader.index = 0;
    activeReader.wpm = normalizeReaderWpm(settings.readerWpm);
    activeReader.totalWords = words.length;
    activeReader.playing = true;
    activeReader.overlay.hidden = false;

    renderReader();
    scheduleReader();
  }

  async function refresh() {
    if (isRefreshing) return;
    isRefreshing = true;

    try {
      const settings = await chrome.storage.local.get(DEFAULTS);
      const ratio = Number(settings.ratio) || 0.5;
      const weight = normalizeWeight(settings.weight);
      const active = computeEffective(settings);

      stopObserver();
      restorePage();

      if (active) {
        applyToPage(ratio, weight);
        startObserver(ratio);
      }
    } finally {
      isRefreshing = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "FAST_READ_REFRESH") {
      refresh().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (message?.type === "FAST_READ_GET_PAGE_STATE") {
      chrome.storage.local.get(DEFAULTS).then((settings) => {
        const host = normalizeHost();
        const whitelist = dedupeHosts(settings.whitelist);
        const blacklist = dedupeHosts(settings.blacklist);

        sendResponse({
          host,
          effectiveEnabled: computeEffective(settings),
          enabled: Boolean(settings.enabled),
          ratio: Number(settings.ratio) || 0.5,
          weight: normalizeWeight(settings.weight),
          readerWpm: normalizeReaderWpm(settings.readerWpm),
          readerChunkSize: normalizeReaderChunkSize(settings.readerChunkSize),
          inWhitelist: whitelist.includes(host),
          inBlacklist: blacklist.includes(host)
        });
      });
      return true;
    }

    if (message?.type === "FAST_READ_FLASH_SELECTION") {
      openSelectionReader().then(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  });

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        refresh();
      },
      { once: true }
    );
  } else {
    refresh();
  }
})();
