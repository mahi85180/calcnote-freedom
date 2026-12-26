/* =====================================================================
   WORKER MODE – the owner hands the phone to a worker. Every permission
   can be switched on / off by the owner; leaving worker mode, opening its
   settings or doing anything that is switched off needs the owner PIN.
   ===================================================================== */
const PERM_GROUPS = [
  ['✍️ Note aur entry', [
    ['write', '✍️', 'Nayi entry likhna', true],
    ['editOld', '✏️', 'Purani entry badalna / mitana', false, 'Band ho to worker sirf neeche nayi lines jod sakta hai – pehle ki lines badal / mita nahi sakta'],
    ['newFile', '📄', 'Naya note banana', true],
    ['openOther', '📂', 'Doosre notes kholna', true],
    ['fileEdit', '🏷️', 'Note ka naam, folder, pin badalna', false],
    ['deleteFile', '🗑', 'Note delete karna / sab lines saaf karna', false],
    ['tabAdd', '📑', 'Naya tab banana', true],
    ['tabEdit', '📑', 'Tab ka naam, rang, jagah, khata setting badalna / tab hatana', false],
    ['totals', 'Σ', 'Total dekhna', true],
    ['share', '📤', 'Share – image, PDF, text, copy', true]
  ]],
  ['📒 Khata book', [
    ['khataView', '📒', 'Khata book kholna', true],
    ['khataBalance', '₹', 'Logon ka baaki dekhna', true],
    ['publish', '📤', 'Note se khate mein publish karna', true],
    ['messages', '📨', 'SMS / WhatsApp bhejna', true],
    ['partyAdd', '＋', 'Naya khata banana', true],
    ['partyEdit', '✏️', 'Khata badalna (naam, number, purana baaki)', false],
    ['partyDelete', '🗑', 'Khata delete karna', false],
    ['khataAdd', '💰', 'Khate mein haath se entry (Diye / Mile)', false],
    ['khataEdit', '✏️', 'Khate ki entry badalna / delete karna', false],
    ['undoPublish', '↶', 'Publish wapas lena', false],
    ['reports', '📄', 'Report, PDF, image', true],
    ['remindAll', '📢', 'Sabko ek saath yaad dilana', false]
  ]],
  ['🕘 Itihaas aur suraksha', [
    ['screenshot', '🖼', 'Screenshot lena', true, 'Band ho to is phone par app ka screenshot aur screen recording nahi hoga'],
    ['history', '🕘', 'Badlav ka itihaas dekhna (entry history, message log)', false],
    ['trash', '♻️', 'Recycle bin (delete kiye notes)', false],
    ['backup', '💾', 'Backup / restore / import / export', false],
    ['settings', '⚙️', 'Settings badalna', false]
  ]]
];
const PERM_LIST = PERM_GROUPS.flatMap(g => g[1]);
const PERM_LABEL = Object.fromEntries(PERM_LIST.map(p => [p[0], p[2]]));
const PERM_DEFAULT = Object.fromEntries(PERM_LIST.map(p => [p[0], p[3]]));
const WORKER_KEYS = ['workerOn', 'workerName', 'workerPerms', 'ownerHash', 'ownerSalt', 'ownerRec'];
const W = { owner: false, ownerAt: 0, prot: null, last: null, deniedAt: 0, fails: +LS.get('cnf_wfail', '0') || 0, waitUntil: +LS.get('cnf_wwait', '0') || 0 };

const workerActive = () => !!settings.workerOn && !W.owner;
function can(key) {
  if (!workerActive()) return true;
  const p = settings.workerPerms || {};
  return key in p ? !!p[key] : !!PERM_DEFAULT[key];
}
function workerName() { return workerActive() ? (settings.workerName || 'Worker') : ''; }
function deny(key, quiet) {
  WLog.add('mana', PERM_LABEL[key] || key);
  if (quiet && Date.now() - W.deniedAt < 3000) return false;
  W.deniedAt = Date.now();
  const team = typeof teamWorker === 'function' && teamWorker();
  toast(`🔒 Owner ne "${PERM_LABEL[key] || key}" band kiya hai` + (team ? ' – chahiye to owner se kahein' : ''), 3200, team ? undefined : { label: 'Owner PIN', run: () => ownerUnlock() });
  return false;
}
function need(key, quiet) { return can(key) || deny(key, quiet); }

/* ---------------- activity log (what the worker did) ---------------- */
const WLog = {
  list() { try { return JSON.parse(LS.get('cnf_wlog', '[]')) || []; } catch (e) { return []; } },
  add(kind, what) {
    if (!settings.workerOn) return;
    const l = this.list(); l.push({ at: new Date().toISOString(), who: W.owner ? 'Owner' : (settings.workerName || 'Worker'), kind, what: String(what || '').slice(0, 160) });
    if (l.length > 400) l.splice(0, l.length - 400);
    LS.set('cnf_wlog', JSON.stringify(l));
  },
  clear() { LS.set('cnf_wlog', '[]'); }
};

/* ---------------- owner PIN ---------------- */
function pinSheet(title, msg, { allowRecovery = false } = {}) {
  return new Promise(resolve => {
    const inp = el('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '8', placeholder: '••••', class: 'w-pin' });
    const err = el('p', { class: 'kf-err' });
    let done = false; const finish = v => { if (done) return; done = true; Sheet.onClose = null; Sheet.close(); resolve(v); };
    const ok = () => { const v = inp.value.trim(); if (!/^\d{4,8}$/.test(v)) { err.textContent = '4 se 8 ank ka PIN'; return; } finish(v); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
    Sheet.show(el('div', { class: 'kf' }, el('h3', { text: title }), msg ? el('p', { class: 'msg', text: msg }) : null, inp, err,
      allowRecovery ? el('button', { class: 'kp-link', text: 'PIN bhool gaye? Recovery code se kholein', onclick: () => finish({ recovery: true }) }) : null,
      el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => finish(null) }), el('button', { class: 'btn ok', id: 'wPinOk', text: 'OK', onclick: ok }))), () => { if (!done) { done = true; resolve(null); } });
    setTimeout(() => inp.focus(), 80);
  });
}
async function ownerUnlock(then) {
  if (!settings.workerOn || W.owner) { if (then) then(); return true; }
  if (typeof teamWorker === 'function' && teamWorker()) { toast('Ye team ka worker phone hai – permission owner apne phone se deta hai (Settings → Team)', 4000); return false; }
  if (Date.now() < W.waitUntil) { toast(`Bahut galat PIN – ${Math.ceil((W.waitUntil - Date.now()) / 1000)} sec ruk kar try karein`); return false; }
  const v = await pinSheet('🔐 Owner PIN', 'Ye kaam sirf owner kar sakta hai', { allowRecovery: true });
  if (!v) return false;
  let good = false;
  if (v.recovery) {
    const code = await dialogText({ title: 'Recovery code', label: 'Worker mode chalu karte waqt mila 8 akshar ka code', value: '', okText: 'Kholein' });
    if (!code) return false;
    good = !!settings.ownerRec && await pinOk(code.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), settings.ownerSalt, settings.ownerRec);
  } else {
    good = !!settings.ownerHash && await pinOk(v, settings.ownerSalt, settings.ownerHash);
    if (good && !/^p2\$/.test(settings.ownerHash)) { settings.ownerHash = await pinHash(v, settings.ownerSalt); persistSettings(); }      // PIN from the older app: kept in the stronger form from now on
  }
  if (!good) {
    W.fails++; const w = pinWait(W.fails); if (w) W.waitUntil = Date.now() + w; LS.set('cnf_wfail', String(W.fails)); LS.set('cnf_wwait', String(W.waitUntil));
    WLog.add('mana', 'Galat owner PIN'); toast('✗ Galat PIN'); return false;
  }
  W.fails = 0; LS.set('cnf_wfail', '0'); W.owner = true; W.ownerAt = Date.now(); applyWorker(); WLog.add('owner', 'Owner ne khola');
  toast('🔓 Owner mode – kaam ke baad "Worker ko dein" dabayein', 3500);
  if (then) then();
  return true;
}
function ownerLock(silent) {
  if (!settings.workerOn) return;
  W.owner = false; applyWorker(); snapshotProtected();
  if (!silent) toast(`👷 Worker mode${settings.workerName ? ': ' + settings.workerName : ''}`);
}
async function setOwnerPin() {
  const a = await pinSheet('🔐 Naya owner PIN', '4 se 8 ank. Ye PIN worker ko na batayein.'); if (!a) return false;
  const b = await pinSheet('🔐 PIN dobara likhein'); if (!b) return false;
  if (a !== b) { toast('Dono PIN alag the – dobara karein'); return false; }
  const salt = pinSalt();
  const rec = Array.from(crypto.getRandomValues(new Uint8Array(8)), x => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
  settings.ownerSalt = salt; settings.ownerHash = await pinHash(a, salt); settings.ownerRec = await pinHash(rec, salt); persistSettings();
  await new Promise(r => {
    Sheet.show(el('div', {}, el('h3', { text: '📝 Recovery code – likh kar rakhein' }), el('p', { class: 'msg', text: 'Agar owner PIN bhool gaye to isi code se worker mode khulega. Ye sirf ek baar dikhega.' }),
      el('div', { class: 'w-rec', text: rec.slice(0, 4) + '-' + rec.slice(4) }),
      el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Copy', onclick: () => copyText(rec).then(ok => toast(ok ? 'Copy hua ✓' : 'Copy nahi hua')) }), el('button', { class: 'btn ok', id: 'wRecOk', text: 'Likh liya ✓', onclick: () => { Sheet.onClose = null; Sheet.close(); r(); } }))), r);
  });
  return true;
}
async function startWorker() {
  if (!settings.ownerHash && !(await setOwnerPin())) return;
  if (!settings.workerPerms) settings.workerPerms = Object.assign({}, PERM_DEFAULT);
  settings.workerOn = true; persistSettings(); W.owner = false;
  WLog.add('owner', 'Worker mode chalu'); closeAllPages(); applyWorker(); snapshotProtected();
  toast(`👷 Worker mode chalu${settings.workerName ? ' – ' + settings.workerName : ''}. Wapas aane ke liye upar 👷 pe tap karein.`, 4500);
}
async function stopWorker() {
  if (typeof teamWorker === 'function' && teamWorker()) { toast('Ye team ka worker phone hai – team chhodne ke liye Settings → Team'); return; }
  if (!(await ownerUnlock())) return;
  const ok = await dialogConfirm({ title: 'Worker mode band karein?', message: 'Phone phir se poori tarah owner ka ho jaayega.', okText: 'Band karein' }); if (!ok) return;
  WLog.add('owner', 'Worker mode band'); settings.workerOn = false; persistSettings(); W.owner = false; W.prot = null; applyWorker(); refreshOpenPage(); toast('Worker mode band ✓');
}

/* ---------------- old lines are locked (editOld off) ---------------- */
function snapshotProtected() {
  W.prot = null; W.last = ED.value;
  if (!workerActive() || can('editOld') || !state.fileId) return;
  const lines = ED.value.split('\n');
  let n = lines.length; while (n > 0 && (!lines[n - 1].trim() || DATE_RE.test(lines[n - 1]))) n--;   // a fresh date line at the end stays editable
  const prefix = lines.slice(0, n).join('\n');
  W.prot = { fileId: state.fileId, sheet: state.sheets[state.sheetIdx] && state.sheets[state.sheetIdx].id, prefix };
}
const protOk = v => { const P = W.prot; return !workerActive() || !P || P.fileId !== state.fileId || !P.prefix || v === P.prefix || v.startsWith(P.prefix + '\n'); };
/* undo / redo may not bring back or remove locked lines either */
function workerUndoOk(v) {
  if (!workerActive()) return true;
  if (!can('write')) { deny('write', true); return false; }
  if (!protOk(v)) { deny('editOld', true); return false; }
  return true;
}
/* returns true when the change was undone because it touched a locked line */
function workerGuard() {
  if (!workerActive()) { W.last = ED.value; return false; }
  if (!can('write') && W.last != null && ED.value !== W.last) { const v = W.last; ED.value = v; render(); deny('write', true); return true; }
  const P = W.prot;
  if (!P || P.fileId !== state.fileId || !P.prefix) { W.last = ED.value; return false; }
  const v = ED.value;
  if (v === P.prefix || v.startsWith(P.prefix + '\n')) { W.last = v; return false; }
  const back = W.last != null && protOk(W.last) ? W.last : P.prefix + '\n';
  const caret = Math.min(back.length, Math.max(P.prefix.length + 1, ED.selectionStart));
  ED.value = back; try { ED.setSelectionRange(caret, caret); } catch (e) {}
  render(); deny('editOld', true);
  return true;
}

/* ---------------- what the screen shows ---------------- */
function applyWorker() {
  const b = document.body; const on = workerActive();
  b.classList.toggle('worker', !!settings.workerOn);
  b.classList.toggle('w-owner', !!settings.workerOn && W.owner);
  b.classList.toggle('w-nototal', on && !can('totals'));
  b.classList.toggle('w-nobal', on && !can('khataBalance'));
  ED.readOnly = on && !can('write');
  Guard.secure();
  let badge = $('#wBadge');
  if (settings.workerOn) {
    if (!badge) { badge = el('button', { class: 'w-badge', id: 'wBadge', onclick: () => typeof teamWorker === 'function' && teamWorker() ? openPage('staff') : W.owner ? workerBadgeMenu() : ownerUnlock(() => workerBadgeMenu()) }); $('#headerTitle').after(badge); }
    badge.textContent = W.owner ? '🔓 Owner' : '👷 ' + (settings.workerName || 'Worker');
  } else if (badge) badge.remove();
  if (typeof renderToolbar === 'function') { renderToolbar(); renderSideActions(); }
  if (typeof renderTabs === 'function' && state.sheets.length) renderTabs(false);
}
function workerBadgeMenu() {
  dialogMenu('👷 Worker mode', [
    { key: 'give', icon: '👷', label: 'Phone worker ko dein', sub: 'Owner mode band, worker ki permissions laagu' },
    { key: 'perm', icon: '🔐', label: 'Permissions aur worker ki activity' },
    { key: 'stop', icon: '✕', label: 'Worker mode band karein', danger: true }
  ]).then(k => { if (k === 'give') ownerLock(); else if (k === 'perm') openPage('worker'); else if (k === 'stop') stopWorker(); });
}
/* owner mode ends by itself after 10 minutes in the background */
document.addEventListener('visibilitychange', () => {
  if (!settings.workerOn) return;
  if (document.visibilityState === 'hidden') W.hiddenAt = Date.now();
  else if (W.owner && W.hiddenAt && Date.now() - W.hiddenAt > 10 * 60e3) ownerLock(true);
});

/* ---------------- guards on every action ---------------- */
const ACTION_PERM = { new: 'newFile', copy: 'share', image: 'share', pdf: 'share', sharetext: 'share', csv: 'share', rename: 'fileEdit', move: 'fileEdit', clear: 'deleteFile', newtab: 'tabAdd', khata: 'khataView', publish: 'publish', update: 'settings', settings: null, serial: 'write', date: 'write', newline: 'write' };
const actionAllowed = k => { const p = ACTION_PERM[k]; return !p || can(p); };
for (const [k, p] of Object.entries(ACTION_PERM)) {
  const a = ACTIONS[k]; if (!a || !p) continue;
  const run = a.run; a.run = (...args) => need(p) && run(...args);
}
function wrapFn(name, check) {
  const orig = window[name]; if (typeof orig !== 'function') return;
  window[name] = function (...args) { const r = check.apply(this, args); if (r !== true) return r === false ? undefined : r; return orig.apply(this, args); };
}
const G = key => () => need(key);
[['renameFlow', 'fileEdit'], ['moveFlow', 'fileEdit'], ['pinFlow', 'fileEdit'], ['deleteFlow', 'deleteFile'], ['clearAll', 'deleteFile'], ['duplicateFlow', 'newFile'],
 ['openTrash', 'trash'], ['exportBackup', 'backup'], ['importBackupText', 'backup'], ['exportCsv', 'share'], ['shareImage', 'share'], ['pdfMenu', 'share'], ['sharePdf', 'share'],
 ['addSheet', 'tabAdd'], ['duplicateSheet', 'tabAdd'], ['renameSheet', 'tabEdit'], ['deleteSheet', 'tabEdit'], ['khTabSettings', 'tabEdit'],
 ['openKhata', 'khataView'], ['khPublishFlow', 'publish'], ['khApplyPlan', 'publish'], ['khSendJobs', 'messages'], ['khRemind', 'messages'], ['khOfferSend', 'messages'], ['khLinkMenu', 'messages'],
 ['khBulkRemind', 'remindAll'], ['khUndoPublish', 'undoPublish'], ['khDeleteParty', 'partyDelete'], ['khShareReportImage', 'reports'], ['khShareReportText', 'reports'], ['khReportPdf', 'reports'], ['khBalancesPdf', 'reports'],
 ['khReasonForm', 'settings'], ['khIgnoreSheet', 'settings'], ['exportSettings', 'backup'], ['khSharePayCard', 'messages'], ['khUnbin', 'khataEdit']
].forEach(([n, k]) => wrapFn(n, G(k)));
wrapFn('moveSheet', () => need('tabEdit', true));
wrapFn('newFileFlow', G('newFile')); wrapFn('khBalancesPdf', () => need('reports') && need('khataBalance')); wrapFn('newFolderFlow', G('fileEdit')); wrapFn('folderMenu', G('fileEdit')); wrapFn('openTotalEditor', G('totals'));
['setup', 'run', 'restore', 'off'].forEach(m => { const f = Cloud[m]; Cloud[m] = function (...a) { if (m === 'run' && !a[0]) return f.apply(this, a); return need('backup') ? f.apply(this, a) : false; }; });
wrapFn('saveFlow', () => !state.title || need('fileEdit'));
wrapFn('khPartyForm', p => need(p ? 'partyEdit' : 'partyAdd'));
wrapFn('khUpsertParty', (data, id) => need(id ? 'partyEdit' : 'partyAdd'));
wrapFn('khEntryForm', o => need(o && o.entry ? 'khataEdit' : 'khataAdd'));
wrapFn('openPage', name => {
  if (name === 'worker') return W.owner || !settings.workerOn ? true : (ownerUnlock(() => openPage('worker')), false);
  if (['khata', 'kparty'].includes(name)) return need('khataView');
  if (name === 'kreport') return need('reports');
  if (name === 'kreasons') return need('settings');
  if (['staff', 'team', 'ksent'].includes(name) && typeof teamWorker === 'function' && teamWorker()) return true;       // his own work, the connection of this phone
  if (['khealth', 'kbin'].includes(name)) return need('khataEdit');
  if (['kvasooli', 'kday'].includes(name)) return need('khataView') && need('khataBalance');
  if (!can('settings')) { ownerUnlock(() => openPage(name)); return false; }
  return true;
});

/* ---------------- settings page for the owner ---------------- */
function renderWorkerPage(body) {
  if (typeof teamOn === 'function' && teamOn()) { body.replaceChildren(el('div', { class: 'w-page' }, el('div', { class: 'p-note', text: teamWorker() ? 'Ye phone team ka worker phone hai. Permissions owner ke phone se aati hain (Settings → Team / Multi-device).' : 'Team chalu hai – har worker ki permission ab Settings → Team / Multi-device mein, har phone ke liye alag.' }), el('button', { class: 'p-btn', style: 'margin:12px 16px', text: 'Team kholein', onclick: () => openPage('team') }))); return; }
  const P = Object.assign({}, PERM_DEFAULT, settings.workerPerms || {});
  const wrap = el('div', { class: 'w-page' });
  const status = settings.workerOn ? (W.owner ? '🔓 Worker mode chalu hai – abhi owner mode khula hai' : '👷 Worker mode chalu hai') : 'Band – phone poori tarah owner ka hai';
  wrap.append(el('div', { class: 'p-note', text: `${status}\n\nWorker ko phone dene se pehle chuniye ki wo kya kar sakta hai. Band kiye kaam ke liye owner PIN maanga jaayega.` }));
  const name = el('input', { type: 'text', class: 'p-input', placeholder: 'Worker ka naam (jaise Ramu)', value: settings.workerName || '', autocomplete: 'off' });
  let t; name.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { settings.workerName = name.value.trim().slice(0, 30); persistSettings(); applyWorker(); }, 300); });
  wrap.append(el('div', { class: 'p-item col', style: 'cursor:default' }, el('div', { class: 'p-row' }, pIcon('👷'), el('span', { class: 'p-txt' }, 'Worker ka naam', el('span', { class: 'p-sub', text: 'Entry aur activity mein dikhega' }))), name));
  const btnRow = el('div', { class: 'w-acts' },
    el('button', { class: 'w-btn on', text: '✓ Sab chalu', onclick: () => { settings.workerPerms = Object.fromEntries(PERM_LIST.map(p => [p[0], true])); persistSettings(); refreshOpenPage(); } }),
    el('button', { class: 'w-btn', text: '↺ Default', onclick: () => { settings.workerPerms = Object.assign({}, PERM_DEFAULT); persistSettings(); refreshOpenPage(); } }),
    el('button', { class: 'w-btn off', text: '✕ Sab band', onclick: () => { settings.workerPerms = Object.fromEntries(PERM_LIST.map(p => [p[0], false])); persistSettings(); refreshOpenPage(); } }));
  wrap.append(btnRow);
  for (const [title, perms] of PERM_GROUPS) {
    wrap.append(el('div', { class: 'p-section', text: title }));
    for (const [key, ic, label, , sub] of perms) {
      const input = el('input', { type: 'checkbox', 'data-perm': key }); input.checked = !!P[key];
      input.addEventListener('change', () => { settings.workerPerms = Object.assign({}, PERM_DEFAULT, settings.workerPerms || {}, { [key]: input.checked }); persistSettings(); applyWorker(); WLog.add('owner', `${label}: ${input.checked ? 'chalu' : 'band'}`); });
      wrap.append(el('label', { class: 'p-item' }, pIcon(ic), el('span', { class: 'p-txt' }, label, sub ? el('span', { class: 'p-sub', text: sub }) : null), el('span', { class: 'switch' }, input, el('span', { class: 'slider' }))));
    }
  }
  wrap.append(el('div', { class: 'p-section', text: '🔐 Owner' }));
  const act = (ic, label, sub, run, id) => el('button', { class: 'p-item', id, onclick: run }, pIcon(ic), el('span', { class: 'p-txt' }, label, sub ? el('span', { class: 'p-sub', text: sub }) : null));
  if (!settings.workerOn) wrap.append(act('👷', 'Worker mode chalu karein', settings.ownerHash ? 'Phone worker ko dene ke liye' : 'Pehle owner PIN banega', () => startWorker(), 'wStart'));
  else {
    if (W.owner) wrap.append(act('👷', 'Phone worker ko dein', 'Owner mode band – worker ki permissions laagu', () => { closeAllPages(); ownerLock(); }, 'wGive'));
    wrap.append(act('✕', 'Worker mode band karein', 'Phone phir se poori tarah owner ka', () => stopWorker(), 'wStop'));
  }
  wrap.append(act('🔑', settings.ownerHash ? 'Owner PIN badlein' : 'Owner PIN banayein', 'Naya recovery code bhi milega', async () => { if (await setOwnerPin()) toast('✓ Owner PIN save hua'); }));
  wrap.append(el('div', { class: 'p-section', text: '🕘 Worker ki activity' }));
  const log = WLog.list().slice(-60).reverse();
  if (!log.length) wrap.append(el('div', { class: 'p-note', text: 'Abhi koi activity nahi.' }));
  else wrap.append(el('div', { class: 'w-log' }, ...log.map(x => el('div', { class: 'w-li' + (x.kind === 'mana' ? ' mana' : '') }, el('span', { class: 'w-t', text: `${khShortDate(x.at.slice(0, 10))} ${khTime(x.at)}` }), el('span', { class: 'w-who', text: x.who }), el('span', { class: 'w-what', text: (x.kind === 'mana' ? '🔒 Mana: ' : '') + x.what })))),
    act('🧹', 'Activity saaf karein', '', async () => { if (await dialogConfirm({ title: 'Activity saaf karein?', okText: 'Saaf', danger: true })) { WLog.clear(); refreshOpenPage(); } }));
  body.replaceChildren(wrap);
}
SETTINGS_PAGES.worker = { title: '👷 Worker mode', render: body => renderWorkerPage(body) };
SETTINGS_PAGES.root.items.splice(Math.max(0, SETTINGS_PAGES.root.items.findIndex(i => i.page === 'khataset')), 0,
  { t: 'nav', page: 'worker', icon: '👷', label: 'Worker mode', sub: () => settings.workerOn ? `Chalu · ${settings.workerName || 'Worker'}` : 'Worker ko phone dein – har kaam ki permission aapke haath' });
