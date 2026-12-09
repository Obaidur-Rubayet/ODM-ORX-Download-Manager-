// ODM content script: adds a quality picker over every real <video>.
(() => {
  if (window.__odmInjected) return;
  window.__odmInjected = true;

  const MIN_W = 220;
  const MIN_H = 120;
  const Z = 2147483646;

  const tracked = new Map(); // video -> state
  const hiddenVideos = new WeakSet(); // videos the user dismissed with the pill X
  let root = null;
  let layer = null;
  let toastEl = null;
  let toastTimer = 0;
  let scanTimer = 0;

  // yt-dlp probing takes a few seconds. Cache the answer per page URL and share
  // one request at a time so reopening the picker (or hovering the pill) does
  // not start a second probe.
  const FORMAT_CACHE_MS = 5 * 60 * 1000;
  const formatCache = new Map(); // url -> { at, response }
  const formatInflight = new Map(); // url -> Promise

  const CSS = `
    :host { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; color: #e8edf6; }
    .layer { position: fixed; inset: 0; pointer-events: none; }
    .ff-host { position: fixed; z-index: ${Z}; pointer-events: auto; }
    .ff-pill {
      display: flex; align-items: center; gap: 7px;
      padding: 6px 12px 6px 7px;
      border: 1px solid rgba(255,255,255,.18);
      border-radius: 999px;
      background: rgba(11,15,23,.82);
      color: #eaf0fa;
      font: 600 12px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
      backdrop-filter: blur(10px);
      box-shadow: 0 8px 26px rgba(0,0,0,.38);
      transition: transform .12s ease, background .12s ease;
    }
    .ff-pill:hover { background: rgba(24,32,46,.95); transform: translateY(-1px); }
    .ff-bar { position: relative; display: inline-flex; }
    .ff-dismiss {
      position: absolute; top: -7px; right: -7px;
      width: 18px; height: 18px; padding: 0;
      border-radius: 50%;
      border: 1px solid rgba(255,255,255,.24);
      background: rgba(13,18,28,.95);
      color: #c3ccdc;
      font: 600 11px/1 "Segoe UI", system-ui, sans-serif;
      display: grid; place-items: center;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.45);
      transition: background .12s ease, border-color .12s ease, color .12s ease, transform .12s ease;
    }
    .ff-dismiss:hover { background: #ef4444; border-color: #ef4444; color: #fff; transform: scale(1.08); }
    .ff-logo {
      width: 24px; height: 24px; border-radius: 7px;
      display: block; flex: none;
      box-shadow: 0 1px 5px rgba(0,0,0,.35);
    }
    .ff-panel {
      margin-top: 8px; width: 268px; max-width: 100%;
      box-sizing: border-box;
      padding: 12px;
      border-radius: 12px;
      background: rgba(13,18,28,.97);
      border: 1px solid rgba(255,255,255,.13);
      box-shadow: 0 18px 44px rgba(0,0,0,.5);
    }
    .ff-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 9px; }
    .ff-title {
      font: 600 12px/1.3 "Segoe UI", system-ui, sans-serif;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 212px;
    }
    .ff-close {
      background: none; border: none; color: #8b97ac;
      font: 400 18px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer; padding: 0 2px;
    }
    .ff-close:hover { color: #e8edf6; }
    .ff-select {
      width: 100%; box-sizing: border-box;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid rgba(255,255,255,.14);
      background: #182030;
      color: #e8edf6;
      font: 400 12px/1.2 "Segoe UI", system-ui, sans-serif;
      outline: none;
    }
    .ff-select:focus { border-color: #3b82f6; }
    .ff-download {
      width: 100%; margin-top: 8px; padding: 9px;
      border: none; border-radius: 8px;
      background: #3b82f6; color: #fff;
      font: 600 12px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .ff-download:hover { background: #2563eb; }
    .ff-download:disabled { opacity: .6; cursor: default; }
    .ff-direct {
      width: 100%; margin-top: 6px; padding: 7px;
      border: 1px solid rgba(255,255,255,.14); border-radius: 8px;
      background: transparent; color: #8b97ac;
      font: 400 11px/1.2 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .ff-direct:hover { color: #e8edf6; border-color: rgba(255,255,255,.28); }
    .ff-note {
      margin-top: 8px; min-height: 14px;
      font: 400 11px/1.45 "Segoe UI", system-ui, sans-serif;
      color: #8b97ac;
    }
    .ff-toast {
      position: fixed; left: 50%; bottom: 26px; transform: translate(-50%, 16px);
      padding: 10px 16px;
      border-radius: 10px;
      background: rgba(13,18,28,.97);
      border: 1px solid rgba(255,255,255,.14);
      box-shadow: 0 16px 40px rgba(0,0,0,.45);
      color: #e8edf6;
      font: 600 12px/1.2 "Segoe UI", system-ui, sans-serif;
      pointer-events: none;
      opacity: 0;
      transition: opacity .18s ease, transform .18s ease;
    }
    .ff-toast.show { opacity: 1; transform: translate(-50%, 0); }
  `;

  function ensureRoot() {
    const fullscreen = document.fullscreenElement;
    const parent =
      fullscreen && fullscreen.tagName !== 'VIDEO'
        ? fullscreen
        : document.body || document.documentElement;

    if (!root) {
      root = document.createElement('div');
      root.id = 'odm-overlay-root';
      root.style.cssText =
        `all: initial; position: fixed; inset: 0; z-index: ${Z}; pointer-events: none;`;

      const shadow = root.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = CSS;

      layer = document.createElement('div');
      layer.className = 'layer';

      shadow.append(style, layer);
    }

    if (root.parentNode !== parent) parent.appendChild(root);
    return layer;
  }

  function send(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const error = chrome.runtime.lastError;
          if (error) resolve({ ok: false, error: error.message });
          else resolve(response || { ok: false, error: 'No response from ODM.' });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e) });
      }
    });
  }

  function truncate(text, max) {
    if (!text) return '';
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  function cachedFormats(url) {
    const hit = formatCache.get(url);
    if (!hit) return null;
    if (Date.now() - hit.at > FORMAT_CACHE_MS) {
      formatCache.delete(url);
      return null;
    }
    return hit.response;
  }

  function requestFormats(url) {
    const cached = cachedFormats(url);
    if (cached) return Promise.resolve(cached);

    const running = formatInflight.get(url);
    if (running) return running;

    const pending = send({ type: 'formats', pageUrl: url })
      .catch((e) => ({ ok: false, error: String(e) }))
      .then((response) => {
        formatInflight.delete(url);
        if (response && response.ok) formatCache.set(url, { at: Date.now(), response });
        return response;
      });

    formatInflight.set(url, pending);
    return pending;
  }

  function directUrl(video) {
    const src = video.currentSrc || video.src || '';
    return /^https?:/i.test(src) ? src : null;
  }

  function createState(video) {
    const host = document.createElement('div');
    host.className = 'ff-host';
    host.innerHTML = `
      <div class="ff-bar">
        <button class="ff-pill" type="button" title="ODM — download this video">
          <img class="ff-logo" alt="" src="data:image/png;base64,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"><span class="ff-pill-text">ODM</span>
        </button>
        <button class="ff-dismiss" type="button" title="Hide ODM for this video" aria-label="Hide ODM">×</button>
      </div>
      <div class="ff-panel" hidden>
        <div class="ff-head">
          <span class="ff-title">Video quality</span>
          <button class="ff-close" type="button" title="Close">×</button>
        </div>
        <select class="ff-select" aria-label="Quality"></select>
        <button class="ff-download" type="button">Download</button>
        <button class="ff-direct" type="button" hidden>Download this video file</button>
        <div class="ff-note"></div>
      </div>`;

    const state = {
      video,
      host,
      pill: host.querySelector('.ff-pill'),
      panel: host.querySelector('.ff-panel'),
      titleEl: host.querySelector('.ff-title'),
      select: host.querySelector('.ff-select'),
      downloadBtn: host.querySelector('.ff-download'),
      directBtn: host.querySelector('.ff-direct'),
      note: host.querySelector('.ff-note'),
      closeBtn: host.querySelector('.ff-close'),
      dismissBtn: host.querySelector('.ff-dismiss'),
      loaded: false,
      loading: false,
      directOnly: false,
      anonymous: false,
      formatsUrl: null,
      ro: null,
    };

    // Warm the quality list on hover/focus so the panel usually opens with a
    // ready answer instead of a "Loading…" placeholder.
    const prefetch = () => {
      const url = location.href;
      if (!cachedFormats(url) && !formatInflight.has(url)) requestFormats(url);
    };
    state.pill.addEventListener('pointerenter', prefetch);
    state.pill.addEventListener('focus', prefetch);

    state.pill.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const willOpen = state.panel.hidden;
      closeAllPanels(state);
      state.panel.hidden = !willOpen;
      // YouTube and similar sites swap the video without reloading the page,
      // so the quality list must be refreshed when the URL changed.
      if (willOpen && (!state.loaded || state.formatsUrl !== location.href)) loadFormats(state);
    });

    state.closeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      state.panel.hidden = true;
    });

    state.downloadBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      doDownload(state, false);
    });

    state.directBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      doDownload(state, true);
    });

    state.dismissBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      hiddenVideos.add(state.video);
      removeState(state);
    });

    state.panel.addEventListener('click', (event) => event.stopPropagation());

    return state;
  }

  function closeAllPanels(except) {
    for (const state of tracked.values()) {
      if (state !== except) state.panel.hidden = true;
    }
  }

  async function loadFormats(state) {
    const url = location.href;
    const cached = cachedFormats(url);
    let locked = false;

    state.loading = true;
    state.loaded = true;
    state.formatsUrl = url;

    if (!cached && !state.downloadBtn.disabled) {
      state.downloadBtn.disabled = true;
      locked = true;
    }
    state.select.innerHTML = '<option>Loading…</option>';
    state.note.textContent = 'Asking ODM for available qualities…';

    const response = await requestFormats(url);
    state.loading = false;
    if (locked) state.downloadBtn.disabled = false;
    // A newer page/video started loading while this probe ran: drop the answer.
    if (state.formatsUrl !== url) return;

    const formats = response && response.ok && Array.isArray(response.formats) ? response.formats : null;

    if (formats && formats.length) {
      state.select.innerHTML = '';
      for (const format of formats) {
        const option = document.createElement('option');
        option.value = format.id;
        if (format.height) option.dataset.height = String(format.height);
        const size = format.size && format.size !== '~' ? ` — ${format.size}` : '';
        option.textContent = `${format.label}${size}`;
        state.select.appendChild(option);
      }
      if (response.title) state.titleEl.textContent = truncate(response.title, 42);
      state.note.textContent = response.source === 'yt-dlp' ? 'Powered by yt-dlp' : '';
      state.anonymous = !!response.anonymous;
      state.directOnly = false;
      state.directBtn.hidden = !directUrl(state.video);
      return;
    }

    state.directOnly = true;
    state.anonymous = false;
    state.select.innerHTML = '<option value="best">Best available</option>';
    state.note.textContent =
      (response && response.error) || 'No quality list for this page. Try the direct file.';
    state.directBtn.hidden = !directUrl(state.video);
  }

  async function doDownload(state, forceDirect) {
    const direct = directUrl(state.video);
    const useDirect = forceDirect || (state.directOnly && direct);
    const url = useDirect ? direct : location.href;

    if (!url) {
      state.note.textContent = 'No downloadable URL was found for this video.';
      return;
    }

    const formatId = useDirect ? undefined : state.select.value || 'best';
    const original = state.downloadBtn.textContent;

    state.downloadBtn.disabled = true;
    state.downloadBtn.textContent = 'Adding…';
    state.note.textContent = '';

    // Single-page apps can change video without a reload. Refresh the quality
    // list and keep the same height tier so a stale format id is never sent.
    let chosenHeight = state.select.selectedOptions[0] && state.select.selectedOptions[0].dataset.height;
    if (!useDirect && state.formatsUrl && state.formatsUrl !== location.href) {
      await loadFormats(state);
      if (chosenHeight && state.select.options.length) {
        const options = Array.from(state.select.options);
        const exact = options.find((o) => o.dataset.height === chosenHeight);
        const lower = options
          .filter((o) => o.dataset.height && Number(o.dataset.height) <= Number(chosenHeight))
          .sort((a, b) => Number(b.dataset.height) - Number(a.dataset.height))[0];
        const match = exact || lower;
        if (match) state.select.value = match.value;
      }
      chosenHeight = state.select.selectedOptions[0] && state.select.selectedOptions[0].dataset.height;
    }

    const response = await send({
      type: 'download',
      url,
      formatId: useDirect ? undefined : (state.select.value || formatId),
      height: useDirect ? undefined : (chosenHeight ? Number(chosenHeight) : undefined),
      title: document.title,
      referer: location.href,
      anonymous: useDirect ? false : state.anonymous,
    });

    state.downloadBtn.disabled = false;
    state.downloadBtn.textContent = original;

    if (response && response.ok) {
      state.note.textContent = 'Sent to ODM. Review the download there.';
      showToast(true, 'Sent to ODM - review the download');
      setTimeout(() => { state.panel.hidden = true; }, 1400);
    } else {
      const message = (response && response.error) || 'Could not add the download.';
      state.note.textContent = message;
      showToast(false, message);
    }
  }

  function showToast(ok, text) {
    const target = ensureRoot();
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'ff-toast';
      target.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.borderColor = ok ? 'rgba(34,197,94,.55)' : 'rgba(239,68,68,.55)';
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  function position(state) {
    const video = state.video;

    if (!video.isConnected) {
      removeState(state);
      return;
    }

    if (video.mediaKeys) {
      removeState(state);
      return;
    }

    const rect = video.getBoundingClientRect();
    const visible =
      rect.width >= MIN_W &&
      rect.height >= MIN_H &&
      rect.bottom > 8 &&
      rect.top < innerHeight - 8 &&
      rect.right > 8 &&
      rect.left < innerWidth - 8;

    state.host.style.display = visible ? 'block' : 'none';
    if (!visible) return;

    state.host.style.top = Math.max(8, rect.top + 12) + 'px';
    state.host.style.right = Math.max(8, innerWidth - rect.right + 12) + 'px';
    state.host.style.left = 'auto';
    state.host.style.bottom = 'auto';
    state.host.style.maxWidth = Math.max(180, Math.min(280, rect.width - 24)) + 'px';
  }

  function attach(video) {
    if (tracked.has(video) || video.mediaKeys || hiddenVideos.has(video)) return;

    const target = ensureRoot();
    const state = createState(video);
    tracked.set(video, state);
    target.appendChild(state.host);

    try {
      state.ro = new ResizeObserver(() => position(state));
      state.ro.observe(video);
    } catch {}

    position(state);
  }

  function removeState(state) {
    try { state.ro && state.ro.disconnect(); } catch {}
    try { state.host.remove(); } catch {}
    tracked.delete(state.video);
  }

  function scan() {
    for (const video of document.querySelectorAll('video')) attach(video);
    for (const state of Array.from(tracked.values())) {
      if (!state.video.isConnected) removeState(state);
    }
  }

  document.addEventListener('fullscreenchange', () => {
    const target = ensureRoot();
    for (const state of tracked.values()) {
      if (state.host.parentNode !== target) target.appendChild(state.host);
      position(state);
    }
  }, true);

  document.addEventListener('pointerdown', (event) => {
    const path = event.composedPath ? event.composedPath() : [];
    // The overlay lives in a closed shadow root, so from out here the path is
    // trimmed at the shadow host. A click inside it must not close the panel.
    if (root && path.includes(root)) return;
    closeAllPanels(null);
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeAllPanels(null);
  }, true);

  addEventListener('scroll', () => {
    for (const state of tracked.values()) position(state);
  }, { passive: true, capture: true });

  addEventListener('resize', () => {
    for (const state of tracked.values()) position(state);
  }, { passive: true });

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === 'odm-toast') {
      showToast(!!message.ok, message.text || '');
    }
  });

  const loop = () => {
    scan();
    for (const state of tracked.values()) position(state);
    scanTimer = setTimeout(loop, 900);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(loop, 300), { once: true });
  } else {
    setTimeout(loop, 300);
  }
})();
