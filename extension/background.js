// ODM background service worker: bridges pages to the native host.
const HOST_NAME = 'com.orx.odm';

let port = null;
let chain = Promise.resolve();

function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative(HOST_NAME);
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError;
    port = null;
    if (error) console.warn('ODM native host:', error.message);
  });
  return port;
}

function sendOnce(message, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let p;
    try {
      p = connect();
    } catch (e) {
      resolve({ ok: false, error: String(e) });
      return;
    }

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { p.onMessage.removeListener(onMessage); } catch {}
      try { p.onDisconnect.removeListener(onDisconnect); } catch {}
      resolve(value);
    };

    const timer = setTimeout(
      () => finish({ ok: false, error: 'ODM did not respond in time.' }),
      timeoutMs
    );

    const onMessage = (msg) => finish(msg || { ok: false, error: 'Empty response from ODM.' });
    const onDisconnect = () => {
      const error = chrome.runtime.lastError;
      finish({
        ok: false,
        error: error && error.message
          ? `ODM native host: ${error.message}`
          : 'ODM native host is not installed, or the app is not running.',
      });
    };

    p.onMessage.addListener(onMessage);
    p.onDisconnect.addListener(onDisconnect);

    try {
      p.postMessage(message);
    } catch (e) {
      finish({ ok: false, error: String(e) });
    }
  });
}

// The native host answers one message at a time, so serialise requests.
function native(message) {
  const run = () => sendOnce(message);
  chain = chain.then(run, run);
  return chain;
}

async function cookieHeader(url) {
  if (!chrome.cookies || !url || !/^https?:/i.test(url)) return undefined;
  try {
    const list = await chrome.cookies.getAll({ url });
    if (!list || !list.length) return undefined;
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return undefined;
  }
}

function flashBadge(ok) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: ok ? '#22C55E' : '#EF4444' });
    chrome.action.setBadgeText({ text: ok ? 'OK' : '!' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
  } catch {}
}

async function startDownload(tab, payload) {
  // If the quality list was built without cookies, the download must match it,
  // otherwise the picked format id may be missing from the signed-in session.
  const cookies = payload.anonymous ? undefined : await cookieHeader(payload.url);
  const response = await native({
    type: 'download',
    url: payload.url,
    formatId: payload.formatId,
    height: payload.height,
    title: payload.title,
    referer: payload.referer,
    cookies,
    directory: payload.directory,
    anonymous: !!payload.anonymous,
    confirm: true,
  });

  flashBadge(!!(response && response.ok));

  if (tab && tab.id != null) {
    chrome.tabs
      .sendMessage(tab.id, {
        type: 'odm-toast',
        ok: !!(response && response.ok),
        text:
          response && response.ok
            ? 'Sent to ODM - review the download'
            : (response && response.error) || 'Could not add the download',
      })
      .catch(() => {});
  }

  return response;
}

// ---------------------------------------------------------------- downloads
// Any download Chrome starts (a link, a form post, a "Download" button) is
// stopped here and handed to ODM, which shows the Download File Info window.
const handoffSeen = new Map();

function baseName(value) {
  if (!value) return '';
  const parts = String(value).split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function fileNameOf(item) {
  const fromPath = baseName(item.filename);
  if (fromPath) return fromPath;
  try {
    const name = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || '');
    return name || '';
  } catch {
    return '';
  }
}

function recentlyHanded(url) {
  const at = handoffSeen.get(url);
  if (!at) return false;
  if (Date.now() - at > 10000) {
    handoffSeen.delete(url);
    return false;
  }
  return true;
}

// Chromium replays the whole download history through onCreated whenever the
// browser (or this service worker) starts again (crbug 451089037). Those items
// are old and mostly complete; forwarding them would open a stack of Download
// File Info windows at boot. Only genuinely fresh downloads are handed off.
const FRESH_DOWNLOAD_MS = 2 * 60 * 1000;

function isFreshDownload(item) {
  if (item.state && item.state !== 'in_progress') return false;
  const startedAt = Date.parse(item.startTime || '');
  return !Number.isFinite(startedAt) || Date.now() - startedAt <= FRESH_DOWNLOAD_MS;
}

chrome.downloads.onCreated.addListener((item) => {
  try {
    const url = item.finalUrl || item.url || '';
    if (!/^https?:/i.test(url)) return;
    if (!isFreshDownload(item)) return;
    if (recentlyHanded(url)) return;
    handoffSeen.set(url, Date.now());

    // Stop Chrome from keeping its own copy; ODM owns the download now.
    chrome.downloads.cancel(item.id, () => {
      void chrome.runtime.lastError;
      chrome.downloads.erase({ id: item.id }, () => void chrome.runtime.lastError);
    });

    const title = fileNameOf(item);
    cookieHeader(url)
      .then((cookies) =>
        native({
          type: 'download',
          url,
          title,
          referer: item.referrer || undefined,
          cookies,
          confirm: true,
        })
      )
      .then((response) => flashBadge(!!(response && response.ok)))
      .catch(() => {});
  } catch {}
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'odm-media',
      title: 'Download with ODM',
      contexts: ['link', 'video', 'audio', 'image'],
    });
    chrome.contextMenus.create({
      id: 'odm-page',
      title: 'Download this page with ODM',
      contexts: ['page'],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  let url = info.linkUrl || info.srcUrl || info.pageUrl || (tab && tab.url);
  if (!url) return;

  const isMedia = info.mediaType === 'video' || info.mediaType === 'audio';
  if (isMedia && url.startsWith('blob:')) url = info.pageUrl || (tab && tab.url) || url;

  await startDownload(tab, {
    url,
    title: tab ? tab.title : undefined,
    referer: info.pageUrl,
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'formats') {
    const pageUrl = message.pageUrl || (sender.tab && sender.tab.url);
    cookieHeader(pageUrl)
      .then((cookies) => native({ type: 'formats', pageUrl, referer: pageUrl, cookies }))
      .then(sendResponse);
    return true;
  }

  if (message.type === 'download') {
    startDownload(sender.tab, {
      url: message.url,
      formatId: message.formatId,
      height: message.height,
      title: message.title || (sender.tab && sender.tab.title),
      referer: message.referer,
      directory: message.directory,
      anonymous: message.anonymous,
    }).then(sendResponse);
    return true;
  }

  if (message.type === 'ping') {
    native({ type: 'ping' }).then(sendResponse);
    return true;
  }

  if (message.type === 'show') {
    native({ type: 'show' }).then(sendResponse);
    return true;
  }
});
