// Runs in MAIN world on instagram.com
// Captures real MP4 video URLs from Instagram's network responses, React Fiber tree, and embedded JSON

(function () {
  'use strict';

  if (window.__IGVP_INJECTED__) return;
  window.__IGVP_INJECTED__ = true;

  const mediaByCode = new Map();
  const mediaById = new Map();
  const mediaByThumbKey = new Map();
  const recentVideos = [];
  const MAX_RECENT = 80;

  function extractThumbKey(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const clean = url.split('?')[0];
      const parts = clean.split('/');
      const file = parts[parts.length - 1];
      return file && file.length > 8 ? file : null;
    } catch {
      return null;
    }
  }

  function pickBestVideoUrl(obj) {
    if (!obj || typeof obj !== 'object') return null;

    if (Array.isArray(obj.video_versions) && obj.video_versions.length > 0) {
      // Pick highest resolution (width * height) or first available mp4
      const sorted = [...obj.video_versions]
        .filter((v) => v && typeof v.url === 'string' && v.url.startsWith('http'))
        .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
      if (sorted.length > 0) return sorted[0].url;
    }

    const directFields = [
      'playable_url_quality_hd',
      'playable_url',
      'video_url',
      'download_url'
    ];
    for (const field of directFields) {
      if (typeof obj[field] === 'string' && obj[field].startsWith('http')) {
        return obj[field];
      }
    }

    return null;
  }

  function recordMedia(item) {
    const videoUrl = pickBestVideoUrl(item);
    if (!videoUrl) return;

    const code = item.code || item.shortcode || null;
    const id = item.pk || item.id || null;
    const username = item.user?.username || item.owner?.username || null;
    const entry = { url: videoUrl, code, id: id ? String(id) : null, username, ts: Date.now() };

    if (code) mediaByCode.set(String(code), entry);
    if (id) mediaById.set(String(id), entry);

    // Index by thumbnail candidates
    const candidates = item.image_versions2?.candidates;
    if (Array.isArray(candidates)) {
      for (const c of candidates) {
        const key = extractThumbKey(c?.url);
        if (key) mediaByThumbKey.set(key, entry);
      }
    }
    if (item.display_url) {
      const key = extractThumbKey(item.display_url);
      if (key) mediaByThumbKey.set(key, entry);
    }
    if (item.thumbnail_src) {
      const key = extractThumbKey(item.thumbnail_src);
      if (key) mediaByThumbKey.set(key, entry);
    }

    recentVideos.unshift(entry);
    if (recentVideos.length > MAX_RECENT) recentVideos.pop();
  }

  function deepScan(node, depth = 0, seen = new WeakSet()) {
    if (!node || typeof node !== 'object' || depth > 14) return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        deepScan(node[i], depth + 1, seen);
      }
      return;
    }

    if (
      node.video_versions ||
      node.video_url ||
      node.playable_url ||
      node.playable_url_quality_hd
    ) {
      recordMedia(node);
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object') {
        deepScan(val, depth + 1, seen);
      }
    }
  }

  function tryParseAndScan(text) {
    if (!text || typeof text !== 'string') return;
    if (
      !text.includes('video_versions') &&
      !text.includes('video_url') &&
      !text.includes('playable_url')
    ) {
      return;
    }
    try {
      // Instagram sometimes prefixes JSON with "for (;;);"
      const cleaned = text.startsWith('for (;;);') ? text.slice(9) : text;
      const json = JSON.parse(cleaned);
      deepScan(json);
    } catch {
      // Ignore non-JSON or malformed chunks
    }
  }

  // Hook fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const promise = origFetch.apply(this, args);
      promise
        .then((res) => {
          try {
            const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
            if (
              url.includes('graphql') ||
              url.includes('/api/v1/') ||
              url.includes('instagram.com')
            ) {
              const ct = res.headers?.get('content-type') || '';
              if (ct.includes('json') || ct.includes('text')) {
                res.clone().text().then(tryParseAndScan).catch(() => {});
              }
            }
          } catch {}
        })
        .catch(() => {});
      return promise;
    };
  }

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__igvpUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (
          this.responseType === '' ||
          this.responseType === 'text'
        ) {
          if (
            this.__igvpUrl &&
            (this.__igvpUrl.includes('graphql') ||
              this.__igvpUrl.includes('/api/v1/') ||
              this.__igvpUrl.includes('instagram.com'))
          ) {
            tryParseAndScan(this.responseText);
          }
        }
      } catch {}
    });
    return origSend.apply(this, args);
  };

  // Scan embedded <script type="application/json"> tags on demand
  function scanPageScripts() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const s of scripts) {
      if (s.dataset.igvpScanned) continue;
      s.dataset.igvpScanned = '1';
      tryParseAndScan(s.textContent);
    }
  }

  function findReactFiber(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        return el[key];
      }
    }
    return null;
  }

  function searchObjectForVideo(obj, maxDepth = 6, seen = new WeakSet()) {
    if (!obj || typeof obj !== 'object' || maxDepth < 0) return null;
    if (seen.has(obj)) return null;
    seen.add(obj);

    const direct = pickBestVideoUrl(obj);
    if (direct) {
      return {
        url: direct,
        code: obj.code || obj.shortcode || null,
        username: obj.user?.username || obj.owner?.username || null
      };
    }

    if (Array.isArray(obj)) {
      for (let i = 0; i < Math.min(obj.length, 20); i++) {
        const found = searchObjectForVideo(obj[i], maxDepth - 1, seen);
        if (found) return found;
      }
      return null;
    }

    const priorityKeys = [
      'media',
      'item',
      'post',
      'reel',
      'clip',
      'video',
      'xdt_shortcode_media',
      'node',
      'data',
      'props',
      'videoData',
      'implementations',
      'dashInfo'
    ];

    for (const k of priorityKeys) {
      if (k in obj && obj[k] && typeof obj[k] === 'object') {
        const found = searchObjectForVideo(obj[k], maxDepth - 1, seen);
        if (found) return found;
      }
    }

    // Check remaining own keys lightly
    if (maxDepth >= 3) {
      const keys = Object.keys(obj);
      for (let i = 0; i < Math.min(keys.length, 25); i++) {
        const k = keys[i];
        if (k.startsWith('_') || k === 'children' || k === 'return' || k === 'sibling' || k === 'stateNode') continue;
        const val = obj[k];
        if (val && typeof val === 'object') {
          const found = searchObjectForVideo(val, maxDepth - 2, seen);
          if (found) return found;
        }
      }
    }

    return null;
  }

  function resolveFromReactFiber(videoEl) {
    let fiber = findReactFiber(videoEl);
    let steps = 0;
    const seen = new WeakSet();

    while (fiber && steps < 40) {
      const candidates = [fiber.memoizedProps, fiber.pendingProps, fiber.memoizedState];
      for (const cand of candidates) {
        if (cand && typeof cand === 'object') {
          const found = searchObjectForVideo(cand, 5, seen);
          if (found) return found;
        }
      }
      fiber = fiber.return;
      steps++;
    }
    return null;
  }

  function findShortcodeNearVideo(videoEl) {
    // 1. Check ancestor/nearby links
    let container = videoEl.closest('article') || videoEl.closest('section') || videoEl.parentElement;
    for (let i = 0; i < 6 && container; i++) {
      const links = container.querySelectorAll('a[href*="/reel/"], a[href*="/p/"], a[href*="/tv/"]');
      for (const a of links) {
        const m = a.getAttribute('href')?.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
        if (m && m[1]) return m[1];
      }
      container = container.parentElement;
    }

    // 2. Check current URL
    const locMatch = window.location.pathname.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    if (locMatch && locMatch[1]) return locMatch[1];

    return null;
  }

  function findPosterThumbKey(videoEl) {
    if (videoEl.poster) {
      const k = extractThumbKey(videoEl.poster);
      if (k) return k;
    }
    const parent = videoEl.parentElement?.parentElement || videoEl.parentElement;
    if (parent) {
      const img = parent.querySelector('img[src]');
      if (img?.src) {
        return extractThumbKey(img.src);
      }
    }
    return null;
  }

  async function resolveVideoUrl(videoEl) {
    // 1. Direct non-blob HTTP(S) URL
    const directSrc = videoEl.currentSrc || videoEl.src;
    if (directSrc && (directSrc.startsWith('https://') || directSrc.startsWith('http://'))) {
      const code = findShortcodeNearVideo(videoEl);
      return { url: directSrc, code, username: null };
    }

    // 2. Check <source> child elements
    const sourceEl = videoEl.querySelector('source[src^="http"]');
    if (sourceEl?.src) {
      return { url: sourceEl.src, code: findShortcodeNearVideo(videoEl), username: null };
    }

    // 3. Walk React Fiber tree around the <video>
    const fromFiber = resolveFromReactFiber(videoEl);
    if (fromFiber?.url) return fromFiber;

    // 4. Scan embedded JSON scripts in DOM
    scanPageScripts();

    // 5. Lookup by shortcode
    const shortcode = findShortcodeNearVideo(videoEl);
    if (shortcode && mediaByCode.has(shortcode)) {
      return mediaByCode.get(shortcode);
    }

    // 6. Lookup by poster/thumbnail key
    const thumbKey = findPosterThumbKey(videoEl);
    if (thumbKey && mediaByThumbKey.has(thumbKey)) {
      return mediaByThumbKey.get(thumbKey);
    }

    // 7. Fetch shortcode JSON endpoint directly if we have a shortcode
    if (shortcode) {
      try {
        const res = await origFetch(`https://www.instagram.com/p/${shortcode}/?__a=1&__d=dis`, {
          credentials: 'include'
        });
        if (res.ok) {
          const text = await res.text();
          tryParseAndScan(text);
          if (mediaByCode.has(shortcode)) {
            return mediaByCode.get(shortcode);
          }
        }
      } catch {}
    }

    // 8. Fallback: most recent video if on a single reel/post page
    if (shortcode && recentVideos.length > 0) {
      const match = recentVideos.find((v) => v.code === shortcode);
      if (match) return match;
    }

    return null;
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.data?.type !== 'IGVP_RESOLVE_VIDEO_URL') return;

    const { requestId, igvpId } = event.data;
    const videoEl = document.querySelector(`video[data-igvp-id="${CSS.escape(igvpId)}"]`);

    if (!videoEl) {
      window.postMessage(
        { type: 'IGVP_RESOLVE_VIDEO_URL_RESULT', requestId, ok: false, error: 'Video öğesi bulunamadı.' },
        '*'
      );
      return;
    }

    try {
      const result = await resolveVideoUrl(videoEl);
      if (result?.url) {
        window.postMessage(
          {
            type: 'IGVP_RESOLVE_VIDEO_URL_RESULT',
            requestId,
            ok: true,
            url: result.url,
            code: result.code || null,
            username: result.username || null
          },
          '*'
        );
      } else {
        window.postMessage(
          {
            type: 'IGVP_RESOLVE_VIDEO_URL_RESULT',
            requestId,
            ok: false,
            error: 'Video indirme bağlantısı bulunamadı. Videoyu birkaç saniye oynatıp tekrar deneyin.'
          },
          '*'
        );
      }
    } catch (err) {
      window.postMessage(
        {
          type: 'IGVP_RESOLVE_VIDEO_URL_RESULT',
          requestId,
          ok: false,
          error: err?.message || 'Bilinmeyen bir hata oluştu.'
        },
        '*'
      );
    }
  });
})();
