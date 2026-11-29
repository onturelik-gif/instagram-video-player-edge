// Content Script (ISOLATED world) for Instagram Video Player Pro
// Uses a top-level document.body portal with position:fixed so Instagram overlays,
// overflow:hidden containers, and React DOM reconciliation can never hide or remove the player.

(function () {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    rememberVolume: true,
    savedVolume: 0.8,
    savedMuted: false,
    skipSeconds: 5,
    defaultSpeed: 1,
    autoHide: false,
    collapsed: false
  };

  let settings = { ...DEFAULT_SETTINGS };
  let idCounter = 1;
  let activeVideo = null;
  let mouseX = -9999;
  let mouseY = -9999;

  const players = new Map(); // video -> playerState
  const pendingResolves = new Map();

  // Root portal attached to document.body (or fullscreenElement)
  const portalRoot = document.createElement('div');
  portalRoot.id = 'igvp-portal-root';

  let activeFsTarget = null;
  let activeFsVideo = null;

  function ensurePortalMounted() {
    const target = document.fullscreenElement || document.body || document.documentElement;
    if (target && portalRoot.parentElement !== target) {
      target.appendChild(portalRoot);
    }
  }

  document.addEventListener('fullscreenchange', () => {
    const fsEl = document.fullscreenElement;
    if (fsEl) {
      fsEl.classList.add('igvp-fs-active');
      activeFsTarget = fsEl;
      const v = fsEl.tagName === 'VIDEO' ? fsEl : fsEl.querySelector('video');
      if (v) {
        v.classList.add('igvp-fs-video');
        activeFsVideo = v;
      }
    } else {
      if (activeFsTarget) {
        activeFsTarget.classList.remove('igvp-fs-active');
        activeFsTarget = null;
      }
      if (activeFsVideo) {
        activeFsVideo.classList.remove('igvp-fs-video');
        activeFsVideo = null;
      }
    }
    ensurePortalMounted();
  });

  // SVG Icons
  const ICONS = {
    play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`,
    pause: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`,
    rewind: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z"/></svg>`,
    forward: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>`,
    volumeHigh: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`,
    volumeLow: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>`,
    volumeMute: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`,
    download: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 20h14v-2H5v2zm7-18v12.17l3.59-3.58L17 12l-5 5-5-5 1.41-1.41L11 14.17V2h1z"/></svg>`,
    spinner: `<svg class="igvp-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M12 3a9 9 0 0 1 9 9" stroke-linecap="round"/></svg>`,
    pip: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z"/></svg>`,
    fullscreen: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>`,
    chevronDown: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>`,
    chevronUp: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z"/></svg>`
  };

  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

  // Track cursor globally so auto-hide works even when Instagram overlays sit over the <video>
  document.addEventListener(
    'mousemove',
    (e) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    },
    { passive: true }
  );

  // Listen for URL resolution responses from injected.js
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.type !== 'IGVP_RESOLVE_VIDEO_URL_RESULT') return;
    const { requestId } = event.data;
    const resolver = pendingResolves.get(requestId);
    if (resolver) {
      pendingResolves.delete(requestId);
      resolver(event.data);
    }
  });

  function requestVideoUrlFromPage(igvpId) {
    return new Promise((resolve) => {
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timeout = setTimeout(() => {
        pendingResolves.delete(requestId);
        resolve({ ok: false, error: 'Zaman aşımı: video adresi alınamadı.' });
      }, 6000);

      pendingResolves.set(requestId, (data) => {
        clearTimeout(timeout);
        resolve(data);
      });

      window.postMessage({ type: 'IGVP_RESOLVE_VIDEO_URL', requestId, igvpId }, '*');
    });
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  function loadSettings() {
    return new Promise((resolve) => {
      if (!chrome?.storage?.local) {
        resolve(settings);
        return;
      }
      chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
        settings = { ...DEFAULT_SETTINGS, ...items };
        resolve(settings);
      });
    });
  }

  function saveVolumeState(volume, muted) {
    settings.savedVolume = volume;
    settings.savedMuted = muted;
    if (settings.rememberVolume && chrome?.storage?.local) {
      chrome.storage.local.set({ savedVolume: volume, savedMuted: muted });
    }
  }

  function saveSpeedState(rate) {
    settings.defaultSpeed = rate;
    if (chrome?.storage?.local) {
      chrome.storage.local.set({ defaultSpeed: rate });
    }
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [k, { newValue }] of Object.entries(changes)) {
        settings[k] = newValue;
      }
      applySettingsToAllPlayers();
    });
  }

  function applySettingsToAllPlayers() {
    portalRoot.style.display = settings.enabled ? '' : 'none';
    for (const [video, data] of players.entries()) {
      data.rewindBtn.title = `${settings.skipSeconds} sn geri sar (←)`;
      data.forwardBtn.title = `${settings.skipSeconds} sn ileri sar (→)`;
      data.bar.classList.toggle('igvp-collapsed', Boolean(settings.collapsed));
      if (settings.defaultSpeed && Math.abs(video.playbackRate - settings.defaultSpeed) > 0.01) {
        video.playbackRate = settings.defaultSpeed;
      }
    }
    if (settings.enabled) scanVideos();
  }

  function isGridThumbnailVideo(video) {
    const inDialog = Boolean(video.closest('[role="dialog"]'));
    const path = window.location.pathname;
    // Explore grid (unless opened inside a modal dialog)
    if (path.startsWith('/explore') && !inDialog) {
      return true;
    }
    // Home feed (/), feed <article> posts, Reels (/reels/ or /reel/), /p/, /tv/, and opened modals always show the player
    if (
      path === '/' ||
      path.startsWith('/reels') ||
      path.startsWith('/direct') ||
      /\/(?:reel|p|tv)\//.test(path) ||
      video.closest('article') ||
      inDialog
    ) {
      return false;
    }
    // Profile / Saved / Search grid cards are wrapped in <a href>
    if (video.closest('a[href]')) {
      return true;
    }
    return false;
  }

  function showHud(data, text) {
    if (!data?.hud) return;
    data.hud.textContent = text;
    data.hud.classList.add('igvp-hud-visible');
    clearTimeout(data.hudTimer);
    data.hudTimer = setTimeout(() => {
      data.hud.classList.remove('igvp-hud-visible');
    }, 950);
  }

  function stopEvent(e) {
    e.stopPropagation();
  }

  function attachPlayer(video) {
    if (!video || players.has(video)) return;
    ensurePortalMounted();

    const igvpId = `igvp_${idCounter++}`;
    video.dataset.igvpId = igvpId;

    if (settings.defaultSpeed && settings.defaultSpeed !== 1) {
      video.playbackRate = settings.defaultSpeed;
    }
    if (settings.rememberVolume) {
      video.volume = Math.max(0, Math.min(1, settings.savedVolume));
    }

    // Center HUD toast (positioned via fixed coordinates)
    const hud = document.createElement('div');
    hud.className = 'igvp-hud';

    // Control bar (positioned via fixed coordinates in portalRoot)
    const bar = document.createElement('div');
    bar.className = `igvp-bar${settings.collapsed ? ' igvp-collapsed' : ''}`;
    bar.innerHTML = `
      <div class="igvp-top-row">
        <div class="igvp-progress-wrap" title="İleri/geri sar">
          <div class="igvp-progress-bg">
            <div class="igvp-progress-buffered"></div>
            <div class="igvp-progress-fill"></div>
            <div class="igvp-progress-thumb"></div>
          </div>
          <div class="igvp-time-tooltip">0:00</div>
        </div>
        <button type="button" class="igvp-btn igvp-expand-btn" title="Kontrolleri aç">${ICONS.chevronUp}</button>
      </div>
      <div class="igvp-controls-row">
        <div class="igvp-left">
          <button type="button" class="igvp-btn igvp-play-btn" title="Oynat / Duraklat (Boşluk)">${ICONS.play}</button>
          <button type="button" class="igvp-btn igvp-rewind-btn" title="${settings.skipSeconds} sn geri sar (←)">${ICONS.rewind}</button>
          <button type="button" class="igvp-btn igvp-forward-btn" title="${settings.skipSeconds} sn ileri sar (→)">${ICONS.forward}</button>
          <div class="igvp-volume-wrap">
            <button type="button" class="igvp-btn igvp-mute-btn" title="Sesi Aç / Kapat (M)">${ICONS.volumeHigh}</button>
            <input type="range" class="igvp-volume-slider" min="0" max="1" step="0.02" value="${video.muted ? 0 : video.volume}" aria-label="Ses Seviyesi" />
          </div>
          <span class="igvp-time">0:00 / 0:00</span>
        </div>
        <div class="igvp-right">
          <button type="button" class="igvp-btn igvp-speed-btn" title="Oynatma Hızı (< / >)">${video.playbackRate}x</button>
          <button type="button" class="igvp-btn igvp-pip-btn" title="Resim İçinde Resim (P)">${ICONS.pip}</button>
          <button type="button" class="igvp-btn igvp-fs-btn" title="Tam Ekran (F)">${ICONS.fullscreen}</button>
          <button type="button" class="igvp-btn igvp-download-btn" title="Videoyu İndir (D)">${ICONS.download}</button>
          <button type="button" class="igvp-btn igvp-collapse-btn" title="Kontrolleri gizle (sadece sarma çubuğu)">${ICONS.chevronDown}</button>
        </div>
      </div>
    `;

    ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend'].forEach(
      (evt) => bar.addEventListener(evt, stopEvent)
    );

    portalRoot.appendChild(hud);
    portalRoot.appendChild(bar);

    const progressWrap = bar.querySelector('.igvp-progress-wrap');
    const progressFill = bar.querySelector('.igvp-progress-fill');
    const progressBuffered = bar.querySelector('.igvp-progress-buffered');
    const progressThumb = bar.querySelector('.igvp-progress-thumb');
    const timeTooltip = bar.querySelector('.igvp-time-tooltip');
    const playBtn = bar.querySelector('.igvp-play-btn');
    const rewindBtn = bar.querySelector('.igvp-rewind-btn');
    const forwardBtn = bar.querySelector('.igvp-forward-btn');
    const muteBtn = bar.querySelector('.igvp-mute-btn');
    const volumeSlider = bar.querySelector('.igvp-volume-slider');
    const timeLabel = bar.querySelector('.igvp-time');
    const speedBtn = bar.querySelector('.igvp-speed-btn');
    const pipBtn = bar.querySelector('.igvp-pip-btn');
    const fsBtn = bar.querySelector('.igvp-fs-btn');
    const downloadBtn = bar.querySelector('.igvp-download-btn');
    const collapseBtn = bar.querySelector('.igvp-collapse-btn');
    const expandBtn = bar.querySelector('.igvp-expand-btn');

    const data = {
      video,
      bar,
      hud,
      hudTimer: null,
      rewindBtn,
      forwardBtn,
      isSeeking: false,
      isDownloading: false,
      attachedAt: Date.now(),
      applyingAudioUntil: 0,
      userPaused: false
    };

    players.set(video, data);

    function markApplyingAudio() {
      data.applyingAudioUntil = Date.now() + 120;
    }

    function isApplyingAudio() {
      return Date.now() < data.applyingAudioUntil;
    }

    function applySavedSpeed() {
      if (settings.defaultSpeed && Math.abs(video.playbackRate - settings.defaultSpeed) > 0.01) {
        video.playbackRate = settings.defaultSpeed;
      }
      updateSpeedState();
    }

    function applySavedVolumeOnly() {
      if (!settings.rememberVolume) return;
      const targetVol = Math.max(0, Math.min(1, Number(settings.savedVolume ?? 0.8)));
      markApplyingAudio();
      if (Math.abs(video.volume - targetVol) > 0.01) {
        video.volume = targetVol;
      }
      if (settings.savedMuted && !video.muted) {
        video.muted = true;
      }
      updateVolumeState();
    }

    function applySavedAudioOnPlay() {
      if (!settings.rememberVolume || video.paused) return;
      const targetVol = Math.max(0, Math.min(1, Number(settings.savedVolume ?? 0.8)));
      const targetMuted = Boolean(settings.savedMuted);
      const canUnmute = Boolean(navigator.userActivation && navigator.userActivation.hasBeenActive);

      markApplyingAudio();
      let didUnmute = false;
      if (Math.abs(video.volume - targetVol) > 0.01) {
        video.volume = targetVol;
      }
      if (targetMuted) {
        if (!video.muted) video.muted = true;
      } else if (canUnmute && video.muted) {
        video.muted = false;
        didUnmute = true;
      }
      updateVolumeState();

      // Safety net: if Edge's autoplay policy pauses the video right after unmuting,
      // re-mute and resume so the video never gets stuck unplayed.
      if (didUnmute) {
        setTimeout(() => {
          if (video.paused && !data.userPaused && document.contains(video)) {
            markApplyingAudio();
            video.muted = true;
            video.play().catch(() => {});
            updateVolumeState();
          }
        }, 100);
      }
    }

    function updatePlayState() {
      playBtn.innerHTML = video.paused ? ICONS.play : ICONS.pause;
    }

    function updateVolumeState() {
      const effectiveVol = video.muted ? 0 : video.volume;
      volumeSlider.value = String(effectiveVol);
      volumeSlider.style.setProperty('--vol-pct', `${Math.round(effectiveVol * 100)}%`);
      if (video.muted || video.volume === 0) {
        muteBtn.innerHTML = ICONS.volumeMute;
      } else if (video.volume < 0.5) {
        muteBtn.innerHTML = ICONS.volumeLow;
      } else {
        muteBtn.innerHTML = ICONS.volumeHigh;
      }
    }

    function updateTimeState() {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

      if (!data.isSeeking) {
        progressFill.style.width = `${pct}%`;
        progressThumb.style.left = `${pct}%`;
      }
      timeLabel.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;

      if (dur > 0 && video.buffered.length > 0) {
        try {
          const end = video.buffered.end(video.buffered.length - 1);
          progressBuffered.style.width = `${Math.min(100, (end / dur) * 100)}%`;
        } catch {}
      }
    }

    function updateSpeedState() {
      const rate = Number(video.playbackRate.toFixed(2));
      speedBtn.textContent = `${rate}x`;
    }

    // Play / Pause
    playBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      if (video.paused) {
        data.userPaused = false;
        video.play().catch(() => {});
        showHud(data, '▶ Oynatılıyor');
      } else {
        data.userPaused = true;
        video.pause();
        showHud(data, '⏸ Duraklatıldı');
      }
    });

    // Rewind / Forward
    rewindBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      seekBy(video, data, -settings.skipSeconds);
    });

    forwardBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      seekBy(video, data, settings.skipSeconds);
    });

    // Mute toggle
    muteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      markApplyingAudio();
      if (video.muted || video.volume === 0) {
        const vol = video.volume === 0 ? (settings.savedVolume > 0 ? settings.savedVolume : 0.7) : video.volume;
        saveVolumeState(vol, false);
        video.volume = vol;
        video.muted = false;
        showHud(data, `🔊 ${Math.round(vol * 100)}%`);
      } else {
        saveVolumeState(video.volume, true);
        video.muted = true;
        showHud(data, '🔇 Sessiz');
      }
      updateVolumeState();
    });

    // Volume slider
    volumeSlider.addEventListener('input', () => {
      activeVideo = video;
      const val = parseFloat(volumeSlider.value);
      const isMuted = val === 0;
      saveVolumeState(val, isMuted);
      markApplyingAudio();
      video.volume = val;
      video.muted = isMuted;
      updateVolumeState();
      showHud(data, isMuted ? '🔇 Sessiz' : `🔊 ${Math.round(val * 100)}%`);
    });

    // Seek bar scrubbing
    function getSeekFraction(clientX) {
      const rect = progressWrap.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    }

    function applySeekFromEvent(e) {
      const dur = video.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const frac = getSeekFraction(e.clientX);
      progressFill.style.width = `${frac * 100}%`;
      progressThumb.style.left = `${frac * 100}%`;
      video.currentTime = frac * dur;
      timeLabel.textContent = `${formatTime(video.currentTime)} / ${formatTime(dur)}`;
    }

    progressWrap.addEventListener('mousemove', (e) => {
      const dur = video.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const frac = getSeekFraction(e.clientX);
      timeTooltip.textContent = formatTime(frac * dur);
      timeTooltip.style.left = `${frac * 100}%`;
    });

    progressWrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activeVideo = video;
      data.isSeeking = true;
      progressWrap.setPointerCapture(e.pointerId);
      applySeekFromEvent(e);
    });

    progressWrap.addEventListener('pointermove', (e) => {
      if (!data.isSeeking) return;
      applySeekFromEvent(e);
    });

    const endSeek = (e) => {
      if (!data.isSeeking) return;
      data.isSeeking = false;
      try {
        progressWrap.releasePointerCapture(e.pointerId);
      } catch {}
    };
    progressWrap.addEventListener('pointerup', endSeek);
    progressWrap.addEventListener('pointercancel', endSeek);

    // Speed cycle
    speedBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      const currentIdx = SPEEDS.findIndex((s) => Math.abs(s - video.playbackRate) < 0.05);
      const nextSpeed = SPEEDS[(currentIdx + 1) % SPEEDS.length];
      video.playbackRate = nextSpeed;
      saveSpeedState(nextSpeed);
      updateSpeedState();
      showHud(data, `⚡ ${nextSpeed}x`);
    });

    // Picture-in-Picture
    pipBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      activeVideo = video;
      try {
        if (document.pictureInPictureElement === video) {
          await document.exitPictureInPicture();
        } else if (document.pictureInPictureEnabled) {
          await video.requestPictureInPicture();
        }
      } catch {
        showHud(data, 'PiP desteklenmiyor');
      }
    });

    // Fullscreen
    fsBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      activeVideo = video;
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          const fsTarget = video.parentElement || video;
          if (fsTarget.requestFullscreen) {
            await fsTarget.requestFullscreen();
          } else if (video.requestFullscreen) {
            await video.requestFullscreen();
          }
        }
      } catch {
        showHud(data, 'Tam ekran açılamadı');
      }
    });

    // Download
    downloadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      triggerDownload(video, data, downloadBtn);
    });

    // Collapse / Expand mini bar
    function setCollapsed(val) {
      settings.collapsed = Boolean(val);
      for (const p of players.values()) {
        p.bar.classList.toggle('igvp-collapsed', settings.collapsed);
      }
      if (chrome?.storage?.local) {
        chrome.storage.local.set({ collapsed: settings.collapsed });
      }
    }

    collapseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      setCollapsed(true);
    });

    expandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      activeVideo = video;
      setCollapsed(false);
    });

    // Sync video events
    video.addEventListener('play', () => {
      activeVideo = video;
      data.userPaused = false;
      applySavedSpeed();
      applySavedVolumeOnly();
      updatePlayState();
    });
    video.addEventListener('playing', () => {
      activeVideo = video;
      data.userPaused = false;
      applySavedSpeed();
      applySavedAudioOnPlay();
      setTimeout(applySavedAudioOnPlay, 150);
      updatePlayState();
    });
    video.addEventListener('pause', updatePlayState);
    video.addEventListener('timeupdate', updateTimeState);
    video.addEventListener('progress', updateTimeState);
    video.addEventListener('loadedmetadata', () => {
      applySavedSpeed();
      applySavedVolumeOnly();
      updateTimeState();
    });
    video.addEventListener('loadeddata', () => {
      applySavedSpeed();
      applySavedVolumeOnly();
    });
    video.addEventListener('volumechange', () => {
      // Never let Instagram's own programmatic volume/mute changes (e.g. in Reels)
      // overwrite the user's saved extension audio settings.
      if (!isApplyingAudio() && settings.rememberVolume) {
        if (video.paused) {
          applySavedVolumeOnly();
        } else {
          applySavedAudioOnPlay();
        }
        return;
      }
      updateVolumeState();
    });
    video.addEventListener('ratechange', updateSpeedState);

    applySavedSpeed();
    applySavedVolumeOnly();
    updatePlayState();
    updateVolumeState();
    updateTimeState();
  }

  function detachPlayer(video, data) {
    data.bar.remove();
    data.hud.remove();
    players.delete(video);
    if (activeVideo === video) activeVideo = null;
  }

  function getClippedVisibleRect(video, vw, vh) {
    const rect = video.getBoundingClientRect();
    if (rect.width < 150 || rect.height < 120) return null;

    let left = Math.max(0, rect.left);
    let right = Math.min(vw, rect.right);
    let top = Math.max(0, rect.top);
    let bottom = Math.min(vh, rect.bottom);

    // Walk all ancestors up to fullscreenElement / body (Instagram modals can be 20+ divs deep)
    let parent = video.parentElement;
    const stopEl = document.fullscreenElement || document.body;
    while (parent && parent !== stopEl && parent !== document.documentElement) {
      const ps = window.getComputedStyle(parent);
      if (ps.display === 'none' || ps.visibility === 'hidden' || ps.opacity === '0') {
        return null;
      }
      const hasContainPaint =
        ps.contain && (ps.contain.includes('paint') || ps.contain.includes('strict') || ps.contain.includes('content'));
      const clipX =
        hasContainPaint ||
        ps.overflowX === 'hidden' ||
        ps.overflowX === 'clip' ||
        ps.overflowX === 'scroll' ||
        ps.overflowX === 'auto';
      const clipY =
        hasContainPaint ||
        ps.overflowY === 'hidden' ||
        ps.overflowY === 'clip' ||
        ps.overflowY === 'scroll' ||
        ps.overflowY === 'auto';

      if (clipX || clipY) {
        const pr = parent.getBoundingClientRect();
        if (clipX && pr.width > 0) {
          left = Math.max(left, pr.left);
          right = Math.min(right, pr.right);
        }
        if (clipY && pr.height > 0) {
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
        }
      }
      if (right - left <= 0 || bottom - top <= 0) return null;
      if (ps.position === 'fixed' || parent.getAttribute('role') === 'dialog') {
        break;
      }
      parent = parent.parentElement;
    }

    const visW = right - left;
    const visH = bottom - top;
    // Hide if the video is mostly slid out / clipped by a carousel or viewport
    if (visW < Math.min(200, rect.width * 0.6) || visH < Math.min(100, rect.height * 0.4)) {
      return null;
    }

    return { left, right, top, bottom, width: visW, height: visH };
  }

  // Position all active player overlays smoothly via rAF
  function syncPositions() {
    if (settings.enabled && players.size > 0) {
      ensurePortalMounted();

      // If a visible modal dialog with a video is open, only show players inside the topmost dialog
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => {
        if (!d.querySelector('video')) return false;
        const dr = d.getBoundingClientRect();
        return dr.width > 100 && dr.height > 100;
      });
      const topDialog = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      for (const [video, data] of players.entries()) {
        if (!document.contains(video)) {
          detachPlayer(video, data);
          continue;
        }

        if (isGridThumbnailVideo(video)) {
          data.bar.style.display = 'none';
          continue;
        }

        if (topDialog && !topDialog.contains(video)) {
          data.bar.style.display = 'none';
          continue;
        }

        const style = window.getComputedStyle(video);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          data.bar.style.display = 'none';
          continue;
        }

        const rect = getClippedVisibleRect(video, vw, vh);
        if (!rect) {
          data.bar.style.display = 'none';
          continue;
        }

        // Compute bar frame clamped to clipped visible video bounds
        const isFs = Boolean(document.fullscreenElement);
        const isCollapsed = Boolean(settings.collapsed);
        const pad = isCollapsed && !isFs ? 0 : 8;
        const maxBarW = isFs ? Math.min(720, vw - 32) : rect.width - pad * 2;
        const barWidth = Math.max(160, Math.min(maxBarW, vw - pad * 2));
        const barLeft = isFs
          ? (vw - barWidth) / 2
          : isCollapsed
            ? Math.max(0, Math.min(rect.left, vw - barWidth))
            : Math.max(8, Math.min(rect.left + (rect.width - barWidth) / 2, vw - barWidth - 8));
        const barBottomY = isFs
          ? isCollapsed ? vh : vh - 18
          : Math.min(rect.bottom - pad, vh - pad);

        data.bar.style.display = 'flex';
        data.bar.style.left = `${Math.round(barLeft)}px`;
        data.bar.style.top = `${Math.round(barBottomY)}px`;
        data.bar.style.width = `${Math.round(barWidth)}px`;
        data.bar.classList.toggle('igvp-compact', barWidth < 340);

        // Position center HUD
        data.hud.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
        data.hud.style.top = `${Math.round(Math.max(40, Math.min(vh - 40, rect.top + rect.height / 2)))}px`;

        // Auto-hide check based on global mouse coordinates
        if (settings.autoHide) {
          const isHovering =
            data.isSeeking ||
            (mouseX >= rect.left && mouseX <= rect.right && mouseY >= rect.top && mouseY <= rect.bottom);
          data.bar.classList.toggle('igvp-faded', !isHovering);
        } else {
          data.bar.classList.remove('igvp-faded');
        }
      }
    }

    requestAnimationFrame(syncPositions);
  }

  function seekBy(video, data, delta) {
    const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
    const next = Math.max(0, Math.min(dur, (video.currentTime || 0) + delta));
    video.currentTime = next;
    showHud(data, delta > 0 ? `+${delta} sn ⏩` : `⏪ ${delta} sn`);
  }

  async function triggerDownload(video, data, downloadBtn) {
    if (data.isDownloading) return;
    data.isDownloading = true;
    downloadBtn.innerHTML = ICONS.spinner;
    downloadBtn.disabled = true;
    showHud(data, '⬇ Video aranıyor...');

    try {
      const igvpId = video.dataset.igvpId;
      const resolved = await requestVideoUrlFromPage(igvpId);

      if (!resolved?.ok || !resolved.url) {
        showHud(data, '❌ İndirme bağlantısı bulunamadı');
        return;
      }

      const nameParts = ['instagram'];
      if (resolved.username) nameParts.push(resolved.username);
      if (resolved.code) nameParts.push(resolved.code);
      if (nameParts.length === 1) nameParts.push(String(Date.now()));
      const filename = `${nameParts.join('_')}.mp4`;

      chrome.runtime.sendMessage(
        { type: 'IGVP_DOWNLOAD_VIDEO', url: resolved.url, filename },
        (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            window.open(resolved.url, '_blank', 'noopener');
            showHud(data, '↗ Video yeni sekmede açıldı');
          } else {
            showHud(data, '✅ İndirme başladı!');
          }
        }
      );
    } catch {
      showHud(data, '❌ İndirme başarısız');
    } finally {
      data.isDownloading = false;
      downloadBtn.innerHTML = ICONS.download;
      downloadBtn.disabled = false;
    }
  }

  function getTargetVideo() {
    if (activeVideo && document.contains(activeVideo)) {
      const rect = activeVideo.getBoundingClientRect();
      if (rect.width > 50 && rect.height > 50 && rect.bottom > 0 && rect.top < window.innerHeight) {
        return activeVideo;
      }
    }

    let best = null;
    let bestScore = 0;

    for (const v of players.keys()) {
      const r = v.getBoundingClientRect();
      const visibleH = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
      const visibleW = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
      let score = visibleH * visibleW;
      if (!v.paused) score *= 2;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (!settings.enabled) return;

    const target = e.target;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        target.getAttribute('role') === 'textbox')
    ) {
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const video = getTargetVideo();
    if (!video) return;
    const data = players.get(video);
    if (!data) return;

    switch (e.key) {
      case 'ArrowLeft':
      case 'j':
      case 'J':
        e.preventDefault();
        seekBy(video, data, -settings.skipSeconds);
        break;
      case 'ArrowRight':
      case 'l':
      case 'L':
        e.preventDefault();
        seekBy(video, data, settings.skipSeconds);
        break;
      case ' ':
      case 'k':
      case 'K':
        e.preventDefault();
        if (video.paused) {
          data.userPaused = false;
          video.play().catch(() => {});
          showHud(data, '▶ Oynatılıyor');
        } else {
          data.userPaused = true;
          video.pause();
          showHud(data, '⏸ Duraklatıldı');
        }
        break;
      case 'm':
      case 'M': {
        e.preventDefault();
        const nextMuted = !video.muted;
        saveVolumeState(video.volume, nextMuted);
        data.applyingAudioUntil = Date.now() + 120;
        video.muted = nextMuted;
        showHud(data, nextMuted ? '🔇 Sessiz' : `🔊 ${Math.round(video.volume * 100)}%`);
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const nextVol = Math.min(1, Number((video.volume + 0.1).toFixed(2)));
        saveVolumeState(nextVol, false);
        data.applyingAudioUntil = Date.now() + 120;
        video.muted = false;
        video.volume = nextVol;
        showHud(data, `🔊 ${Math.round(nextVol * 100)}%`);
        break;
      }
      case 'ArrowDown': {
        e.preventDefault();
        const nextVol = Math.max(0, Number((video.volume - 0.1).toFixed(2)));
        const nextMuted = nextVol === 0;
        saveVolumeState(nextVol, nextMuted);
        data.applyingAudioUntil = Date.now() + 120;
        video.volume = nextVol;
        video.muted = nextMuted;
        showHud(data, nextMuted ? '🔇 Sessiz' : `🔊 ${Math.round(nextVol * 100)}%`);
        break;
      }
      case '>':
      case '.': {
        e.preventDefault();
        const next = Math.min(2, Number((video.playbackRate + 0.25).toFixed(2)));
        video.playbackRate = next;
        saveSpeedState(next);
        showHud(data, `⚡ ${next}x`);
        break;
      }
      case '<':
      case ',': {
        e.preventDefault();
        const prev = Math.max(0.25, Number((video.playbackRate - 0.25).toFixed(2)));
        video.playbackRate = prev;
        saveSpeedState(prev);
        showHud(data, `⚡ ${prev}x`);
        break;
      }
      case 'p':
      case 'P':
        e.preventDefault();
        data.bar.querySelector('.igvp-pip-btn')?.click();
        break;
      case 'f':
      case 'F':
        e.preventDefault();
        data.bar.querySelector('.igvp-fs-btn')?.click();
        break;
      case 'd':
      case 'D':
        e.preventDefault();
        data.bar.querySelector('.igvp-download-btn')?.click();
        break;
    }
  });

  function scanVideos() {
    if (!settings.enabled) return;
    document.querySelectorAll('video').forEach((v) => attachPlayer(v));
  }

  // Initialize
  loadSettings().then(() => {
    ensurePortalMounted();
    portalRoot.style.display = settings.enabled ? '' : 'none';
    scanVideos();
    requestAnimationFrame(syncPositions);

    const observer = new MutationObserver(() => {
      if (settings.enabled) scanVideos();
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    // Periodic safety scan in case Instagram swaps videos silently
    setInterval(scanVideos, 1500);
  });
})();
