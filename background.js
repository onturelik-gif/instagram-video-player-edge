// Background Service Worker for Instagram Video Player Pro
// Handles reliable video downloads via chrome.downloads API

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'IGVP_DOWNLOAD_VIDEO') {
    const { url, filename } = message;
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('blob:'))) {
      sendResponse({ ok: false, error: 'Geçersiz video URL\'si.' });
      return false;
    }

    const safeName = sanitizeFilename(filename || buildDefaultFilename());

    chrome.downloads.download(
      {
        url,
        filename: safeName,
        saveAs: false,
        conflictAction: 'uniquify'
      },
      (downloadId) => {
        if (chrome.runtime.lastError || !downloadId) {
          sendResponse({
            ok: false,
            error: chrome.runtime.lastError?.message || 'İndirme başlatılamadı.'
          });
        } else {
          sendResponse({ ok: true, downloadId });
        }
      }
    );

    return true; // keep channel open for async response
  }
  return false;
});

function buildDefaultFilename() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `instagram_video_${stamp}.mp4`;
}

function sanitizeFilename(name) {
  let cleaned = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  if (!cleaned.toLowerCase().endsWith('.mp4')) {
    cleaned += '.mp4';
  }
  return cleaned;
}
