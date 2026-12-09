const statusEl = document.getElementById('status');
const dotEl = document.getElementById('dot');
const pageBtn = document.getElementById('page');
const videoBtn = document.getElementById('video');
const openBtn = document.getElementById('open');
const qualityEl = document.getElementById('quality');
const qualityNote = document.getElementById('qualityNote');

// Keep this in sync with MediaDownloader.MediaHosts in the desktop app.
const MEDIA_HOSTS =
  /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|dailymotion\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|instagram\.com|tiktok\.com|twitch\.tv|soundcloud\.com|bilibili\.com|reddit\.com|redd\.it|streamable\.com|rumble\.com|odysee\.com|brighteon\.com|bitchute\.com|pornhub\.com|xvideos\.com|xnxx\.com|linkedin\.com|pinterest\.com)$/i;

let currentTab = null;

function setStatus(text, kind) {
  statusEl.textContent = text;
  dotEl.className = 'dot' + (kind ? ' ' + kind : '');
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

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0];
}

function isMediaUrl(url) {
  try {
    const parsed = new URL(url);
    if (/\.(m3u8|mpd|f4m)$/i.test(parsed.pathname)) return true;
    return MEDIA_HOSTS.test(parsed.hostname);
  } catch {
    return false;
  }
}

function setNote(text, bad) {
  if (!qualityNote) return;
  qualityNote.textContent = text || '';
  qualityNote.className = 'quality-note' + (bad ? ' bad' : '');
}

function bestOnly(label, note, bad) {
  qualityEl.innerHTML = '';
  const option = document.createElement('option');
  option.value = 'best';
  option.textContent = label;
  qualityEl.appendChild(option);
  qualityEl.disabled = false;
  delete qualityEl.dataset.anonymous;
  setNote(note, bad);
}

async function refreshQualities() {
  currentTab = await activeTab();

  if (!currentTab || !currentTab.url || !/^https?:/i.test(currentTab.url)) {
    bestOnly('Best available', 'This page cannot be downloaded.', true);
    return;
  }

  if (!isMediaUrl(currentTab.url)) {
    bestOnly(
      'Best available',
      'No video found on this page. Open a YouTube, Vimeo or other video page.',
      true
    );
    return;
  }

  qualityEl.disabled = true;
  qualityEl.innerHTML = '<option>Checking qualities…</option>';
  setNote('Asking ODM for the qualities on this page.');

  const response = await send({
    type: 'formats',
    pageUrl: currentTab.url,
    referer: currentTab.url,
  });

  if (
    response &&
    response.ok &&
    Array.isArray(response.formats) &&
    response.formats.length > 0
  ) {
    qualityEl.innerHTML = '';
    for (const format of response.formats) {
      const option = document.createElement('option');
      option.value = format.id;
      if (format.height) option.dataset.height = String(format.height);
      const size = format.size && format.size !== '~' ? ` — ${format.size}` : '';
      option.textContent = `${format.label}${size}`;
      qualityEl.appendChild(option);
    }
    qualityEl.disabled = false;
    qualityEl.dataset.anonymous = response.anonymous ? '1' : '0';
    setNote('Pick a quality, then download.');
    return;
  }

  const reason =
    (response && response.error) ||
    'ODM returned no quality list for this page.';
  qualityEl.title = reason;
  bestOnly('Best available', reason, true);
}

async function downloadCurrent(forceMedia) {
  const tab = currentTab || (await activeTab());
  if (!tab || !tab.url) {
    setStatus('No page is open in this tab.', 'bad');
    return;
  }
  if (!/^https?:/i.test(tab.url)) {
    setStatus('This page cannot be downloaded.', 'bad');
    return;
  }

  // Both buttons honour the picker: "Download this page" on a video page
  // should download the chosen quality, not silently fall back to best.
  const media = isMediaUrl(tab.url);
  const chosen = media && qualityEl.selectedOptions ? qualityEl.selectedOptions[0] : null;
  const formatId = media ? qualityEl.value || 'best' : undefined;
  const height = chosen && chosen.dataset.height ? Number(chosen.dataset.height) : undefined;

  setStatus(forceMedia ? 'Sending the selected quality.' : 'Sending to ODM.');
  const response = await send({
    type: 'download',
    url: tab.url,
    title: tab.title,
    referer: tab.url,
    formatId,
    height,
    anonymous: qualityEl.dataset.anonymous === '1',
  });

  if (response && response.ok) setStatus('Sent to ODM - review the download.', 'ok');
  else setStatus((response && response.error) || 'Could not add the download.', 'bad');
}

pageBtn.addEventListener('click', () => downloadCurrent(false));
videoBtn.addEventListener('click', () => downloadCurrent(true));

openBtn.addEventListener('click', async () => {
  const response = await send({ type: 'show' });
  if (response && response.ok) setStatus('ODM is open.', 'ok');
  else setStatus((response && response.error) || 'ODM is not installed.', 'bad');
});

(async () => {
  const response = await send({ type: 'ping' });
  if (response && response.ok) {
    setStatus(`Connected · ${response.name || 'ODM'} ${response.version || ''}`.trim(), 'ok');
  } else {
    setStatus((response && response.error) || 'Desktop app not reachable.', 'bad');
  }

  await refreshQualities();
})();
