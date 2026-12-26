/* =====================================================================
   ICONS – the screens are written with emoji for speed of reading the
   code; on screen every known emoji in a title, button, menu or label is
   drawn as a clean line icon instead (one style across the whole app).
   ===================================================================== */
Object.assign(ICON, {
  delete: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  call: 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
  sms: 'M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM9 11H7V9h2v2zm4 0h-2V9h2v2zm4 0h-2V9h2v2z',
  chat: 'M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18zM18 14H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z',
  link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  personAdd: 'M15 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  people: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  tune: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  cloud: 'M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z',
  warning: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
  bell: 'M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
  label: 'M17.63 5.84C17.27 5.33 16.67 5 16 5L5 5.01C3.9 5.01 3 5.9 3 7v10c0 1.1.9 1.99 2 1.99L16 19c.67 0 1.27-.33 1.63-.84L22 12l-4.37-6.16z',
  download: 'M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z',
  sweep: 'M15 16h4v2h-4zm0-8h7v2h-7zm0 4h6v2h-6zM3 18c0 1.1.9 2 2 2h6c1.1 0 2-.9 2-2V8H3v10zM14 5h-3l-1-1H6L5 5H2v2h12z',
  checkbox: 'M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.11 0 2-.9 2-2V5c0-1.1-.89-2-2-2zm-9 14l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
  info: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
  chevron: 'M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
  qr: 'M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zm0 10h2v2h-2zm-6-6h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm2 2h2v2h-2zm2-2h2v2h-2zm0-4h2v2h-2zm2 2h2v2h-2z',
  wallet: 'M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  contacts: 'M20 0H4v2h16V0zM4 24h16v-2H4v2zM20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 2.75c1.24 0 2.25 1.01 2.25 2.25s-1.01 2.25-2.25 2.25S9.75 10.24 9.75 9 10.76 6.75 12 6.75zM17 17H7v-1.5c0-1.67 3.33-2.5 5-2.5s5 .83 5 2.5V17z',
  up: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  down: 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z',
  table: 'M10 10.02h5V21h-5zM17 21h3c1.1 0 2-.9 2-2v-9h-5v11zm3-18H5c-1.1 0-2 .9-2 2v3h19V5c0-1.1-.9-2-2-2zM3 19c0 1.1.9 2 2 2h3V10H3v9z',
  eye: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
  tabs: 'M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h10v4h8v10z',
  run: 'M13.49 5.48c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.6 13.9l1-4.4 2.1 2v6h2v-7.5l-2.1-2 .6-3c1.3 1.5 3.3 2.5 5.5 2.5v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1l-5.2 2.200v4.700h2v-3.400l1.800-.7-1.600 8.100-4.900-1-.4 2 7 1.400z',
  bolt: 'M7 2v11h3v9l7-12h-4l4-8z',
  backup: 'M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z'
});
const EMOJI_ICON = {
  '📒': 'book', '📘': 'book', '📤': 'publish', '💾': 'save', '🔢': 'numbers', '📅': 'calendar', '🗓': 'calendar', '📋': 'copy', '🖼': 'image', '📄': 'file', '📃': 'file',
  '📝': 'edit', '📊': 'table', '📈': 'table', '⌨': 'keyboard', '🌓': 'theme', '🏷': 'label', '📁': 'folder', '📂': 'folder', '🧹': 'sweep', '📑': 'tabs', '▦': 'tabs',
  '⬆': 'update', '❓': 'help', '⋮': 'more', '⚙': 'settings', '🗑': 'delete', '♻': 'delete', '✏': 'edit', '✍': 'edit', '💬': 'chat', '✉': 'sms', '📨': 'send', '📞': 'call',
  '🔗': 'link', '⚠': 'warning', '📵': 'warning', '☁': 'cloud', '🔐': 'lock', '🔒': 'lock', '🔓': 'lock', '📇': 'contacts', '💵': 'wallet', '💰': 'wallet', '📱': 'phone',
  '↶': 'undo', '↷': 'redo', '☑': 'checkbox', '🕘': 'history', '👷': 'person', '🎨': 'palette', '🧩': 'puzzle', '📢': 'bell', '📥': 'import', '⬇': 'download', '📚': 'file',
  '🔍': 'search', 'ℹ': 'info', '⭐': 'star', '🖨': 'file', '＋': 'add', '👤': 'person', '👥': 'people', '🧾': 'file', '📲': 'phone', '🛡': 'shield', '🔔': 'bell', '⏳': 'history', '🏪': 'wallet', '🏃': 'run', '⚡': 'bolt'
};
const EMOJI_RE = /^(\s*)(📒|📘|📤|💾|🔢|📅|🗓|📋|🖼|📄|📃|📝|📊|📈|⌨|🌓|🏷|📁|📂|🧹|📑|▦|⬆|❓|⋮|⚙|🗑|♻|✏|✍|💬|✉|📨|📞|🔗|⚠|📵|☁|🔐|🔒|🔓|📇|💵|💰|📱|↶|↷|☑|🕘|👷|🎨|🧩|📢|📥|⬇|📚|🔍|ℹ|⭐|🖨|＋|👤|👥|🧾|📲|🛡|🔔|⏳|🏪|🏃|⚡)\uFE0F?\s*/u;
const ICO_SEL = '.p-section,.kk-pend>span,button,h3,.page-title,.lbl,.ic,.p-ic,.kp-warn b,.kp-err b,.kk-pend-h,.kk-acts span,.kp-nophone,.kk-pend b,.kk-off b,.toast,.menu-item>span,.kd-st,.kp-link,.kk-sum-rep,.chip,.sheet p.msg';
const ICO_SKIP = '.file-title,.kk-row .mid,.kp-nm,.kk-pid .nm,.tab,.p-text,.kq-main,.kb-prev,.w-rec,.sg';
const icoEl = name => { const s = el('span', { class: 'ico', html: `<svg class="ii" viewBox="0 0 24 24"><path d="${ICON[name]}"/></svg>` }); return s; };
function iconizeEl(n) {
  const t = n.firstChild; if (!t || t.nodeType !== 3) return;
  const m = EMOJI_RE.exec(t.data); if (!m) return;
  if (n.closest(ICO_SKIP)) return;
  const name = EMOJI_ICON[m[2]]; if (!name || !ICON[name]) return;
  const whole = t.data.length === m[0].length && n.childNodes.length === 1;
  if (whole && (n.matches('.ic,.p-ic,.kk-acts span') || n.tagName === 'SPAN')) { n.innerHTML = `<svg class="ii" viewBox="0 0 24 24"><path d="${ICON[name]}"/></svg>`; return; }
  if (n.matches('.toast,.sheet p.msg,.kd-st')) { t.data = t.data.slice(m[0].length); return; }
  t.data = t.data.slice(m[0].length);
  n.insertBefore(icoEl(name), t);
}
function iconize(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches && root.matches(ICO_SEL)) iconizeEl(root);
  if (root.firstElementChild) root.querySelectorAll(ICO_SEL).forEach(iconizeEl);
}
const IconObserver = new MutationObserver(list => {
  for (const m of list) {
    if (m.type === 'characterData') { const p = m.target.parentNode; if (p && p.nodeType === 1 && p.matches(ICO_SEL)) iconizeEl(p); continue; }
    if (m.target.nodeType === 1 && m.target.matches(ICO_SEL)) iconizeEl(m.target);
    for (const n of m.addedNodes) if (n.nodeType === 1) iconize(n);
  }
});
function startIcons() {
  for (const id of ['sheet', 'pages', 'sidebar', 'toast', 'shareModal']) { const r = document.getElementById(id); if (r) { iconize(r); IconObserver.observe(r, { childList: true, subtree: true, characterData: true }); } }
}
