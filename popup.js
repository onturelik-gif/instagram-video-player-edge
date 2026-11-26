const DEFAULT_SETTINGS = {
  enabled: true,
  rememberVolume: true,
  autoHide: false,
  skipSeconds: 5,
  defaultSpeed: 1
};

const els = {
  enabled: document.getElementById('enabled'),
  rememberVolume: document.getElementById('rememberVolume'),
  autoHide: document.getElementById('autoHide'),
  skipSeconds: document.getElementById('skipSeconds'),
  defaultSpeed: document.getElementById('defaultSpeed'),
  status: document.getElementById('status')
};

let statusTimer = null;

function showSaved() {
  els.status.textContent = 'Ayarlar kaydedildi ✓';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    els.status.textContent = '';
  }, 1500);
}

chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
  els.enabled.checked = Boolean(items.enabled);
  els.rememberVolume.checked = Boolean(items.rememberVolume);
  els.autoHide.checked = Boolean(items.autoHide);
  els.skipSeconds.value = String(items.skipSeconds);
  els.defaultSpeed.value = String(items.defaultSpeed);
});

function save() {
  const next = {
    enabled: els.enabled.checked,
    rememberVolume: els.rememberVolume.checked,
    autoHide: els.autoHide.checked,
    skipSeconds: Number(els.skipSeconds.value),
    defaultSpeed: Number(els.defaultSpeed.value)
  };
  chrome.storage.local.set(next, showSaved);
}

els.enabled.addEventListener('change', save);
els.rememberVolume.addEventListener('change', save);
els.autoHide.addEventListener('change', save);
els.skipSeconds.addEventListener('change', save);
els.defaultSpeed.addEventListener('change', save);
