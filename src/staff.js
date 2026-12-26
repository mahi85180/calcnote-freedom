/* =====================================================================
   STAFF – the worker's own page ("Mera kaam") and the owner's view of it:
   what was collected today, cash in hand, what was handed over, promises
   of customers, lines that were changed or deleted afterwards.
     work/{uid}  w.{partyId} = promise a customer gave this worker   (written by the worker)
     cash/{uid}  from, open, h.{id} = cash handed over               (written by the owner)
     log/{id}    changed / deleted lines – can only be added, never changed
   ===================================================================== */
const Staff = { work: new Map(), cash: new Map(), log: null, busy: false };
/* whose note is it: the worker's id, '' = the owner's own */
const teamNoteUid = fid => { const f = state.files.find(x => x.id === fid) || state.trash.find(x => x.id === fid); return teamOn() && f && teamIsWorkerNote(f) ? f.own : ''; };
const staffName = uid => uid === Team.uid ? (Team.st && Team.st.name) || 'Aap' : (Team.members.find(m => m.uid === uid) || {}).name || (state.files.find(f => f.own === uid) || {}).ownName || 'Worker';
const staffSoon = () => { clearTimeout(staffSoon.t); staffSoon.t = setTimeout(() => { teamRefreshPage(); refreshKhataPages(); }, 120); };
function staffListen(S, on) {
  if (teamOwner()) {
    on(`${S}/work`, ch => { for (const c of ch) if (c.data) Staff.work.set(c.id, c.data); else Staff.work.delete(c.id); teamDo(staffTakePromises); staffSoon(); }, 'work', false);
    on(`${S}/cash`, ch => { for (const c of ch) if (c.data) Staff.cash.set(c.id, c.data); else Staff.cash.delete(c.id); staffSoon(); }, 'cash', false);
    setTimeout(staffTidy, 20000);
  } else {
    setTimeout(staffCleanBackups, 6000);
    on(`${S}/work/${Team.uid}`, d => { if (d) { Staff.work.set(Team.uid, d); staffSoon(); } }, 'work', false);
    on(`${S}/cash/${Team.uid}`, d => { if (d) { Staff.cash.set(Team.uid, d); staffSoon(); } }, 'cash', false);
  }
}
/* older versions also made the daily backup on worker phones – copies of the shop's khata in a public folder: they go */
async function staffCleanBackups() {
  if (!teamWorker() || !Native.on || LS.get('cnf_wbk', '') === Team.st.shop) return; const fs = Native.p('Filesystem'); if (!fs) return;
  const t = Team.st.joinedAt; if (!t) return;                                                   // unknown since when: nothing is touched
  try {
    const from = khISODay(new Date(t)); const r = await fs.readdir({ path: 'CalcNote Freedom/Auto-backup', directory: 'DOCUMENTS' });
    for (const f of r.files || []) {
      const n = typeof f === 'string' ? f : f.name, m = /^CalcNote-(\d{4}-\d\d-\d\d)\.json$/.exec(n); if (!m) continue;
      if (f.mtime ? f.mtime > t : m[1] > from) await fs.deleteFile({ path: 'CalcNote Freedom/Auto-backup/' + n, directory: 'DOCUMENTS' });      // what he saved before he joined is his own and stays
    }
    LS.set('cnf_wbk', Team.st.shop);
  }
  catch (e) { if (/exist|not found/i.test(String(e && e.message))) LS.set('cnf_wbk', Team.st.shop); else console.error(e); }
}
async function staffForget() { Staff.work.clear(); Staff.cash.clear(); Staff.log = null; staffLockHide(); }

/* ---------------- promises ("wada") a worker was given ---------------- */
function staffOwnDue(pid) { const d = teamWorker() && Staff.work.get(Team.uid); return d && d.w && d.w[pid] ? d.w[pid] : null; }
async function staffPromise(p, due) {
  const o = Object.assign({ date: '', amt: 0, note: '' }, due || {}, { at: Date.now(), by: Team.st.name || '' }); const cur = Staff.work.get(Team.uid) || {}; Staff.work.set(Team.uid, Object.assign({}, cur, { w: Object.assign({}, cur.w, { [p.id]: o }) })); staffSoon();
  if (Team.api) Team.api.batch([{ path: `shops/${Team.st.shop}/work/${Team.uid}`, data: { w: { [p.id]: o } }, fields: [['w', p.id]] }]).catch(e => { console.error(e); toast('Wada owner tak nahi gaya – internet dekhein'); });
}
/* owner phone: the newest promise goes into the customer's khata, so everybody sees it */
async function staffTakePromises() {
  if (!teamOwner()) return; await khLoad(); let n = 0;
  for (const d of Staff.work.values()) for (const [pid, w] of Object.entries((d && d.w) || {})) { const p = khParty(pid); if (!p || !w || (+w.at || 0) <= ((p.due && +p.due.at) || 0)) continue; p.due = { date: String(w.date || ''), amt: +w.amt || 0, note: String(w.note || '').slice(0, 80), at: +w.at || Date.now(), by: String(w.by || '').slice(0, 30) }; p.updatedAt = new Date().toISOString(); n++; }
  if (n) await khSave();
}

/* ---------------- what somebody wrote: published + still waiting ---------------- */
async function staffRows(uid, from = '0000-00-00', to = '9999-99-99') {
  await khLoad(); const nm = staffName(uid), out = []; const changed = new Set();
  const notes = [...state.files, ...state.trash].filter(f => (uid === Team.uid ? (!f.own || f.own === uid) : f.own === uid) && String(f.updatedAt).slice(0, 10) >= from);
  for (const f of notes) {
    if (f.deletedAt) continue; let pl; if (f.id === state.fileId) pl = khPlan(); else { const rec = await Store.get(f.id); if (!rec) continue; pl = khPlanFor(f.id, sheetsFromRecord(rec), null, khNoteDay(rec, f)); }
    const add = (it, st) => { if (it.date >= from && it.date <= to) out.push({ date: it.date, name: it.party ? it.party.name : it.label, amount: it.amount || 0, effect: it.effect, mode: it.mode, reason: it.reasonName, raw: it.raw, st, note: f.title || 'Untitled', i: it.i }); };
    pl.adds.forEach(it => add(it, 'wait')); pl.guess.forEach(it => add(it, 'ask')); pl.unknown.forEach(it => add(it, 'ask')); pl.changes.forEach(([it, e]) => { changed.add(e.id); add(it, 'wait'); });
  }
  for (const e of KH.data.entries) { if (e.deleted || changed.has(e.id) || !(e.wid ? e.wid === uid : e.by && e.by === nm) || e.date < from || e.date > to) continue; out.push({ date: e.date, name: (khParty(e.partyId) || {}).name || '-', amount: e.amount, effect: e.effect, mode: e.mode, reason: khReasonOf(e).name, raw: e.src ? e.src.line : '', st: 'ok', note: e.src ? e.src.fileTitle : '', at: e.createdAt }); }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
const STAFF_IN = /nagad|cash|naqad|bikri/i, STAFF_OUT = /kharch|expense|bhada|kiraya/i;
function staffSum(rows) {
  const R = { gave: 0, cash: 0, upi: 0, sale: 0, cost: 0, n: rows.length, wait: 0, ask: 0 };
  for (const r of rows) { if (r.st === 'wait') R.wait++; if (r.st === 'ask') R.ask++; if (r.effect === 'gave') R.gave += r.amount; else if (r.effect === 'got') { if (r.mode === 'upi') R.upi += r.amount; else R.cash += r.amount; } else if (STAFF_OUT.test(r.reason || '')) R.cost += r.amount; else if (STAFF_IN.test(r.reason || '')) R.sale += r.amount; }
  for (const k of ['gave', 'cash', 'upi', 'sale', 'cost']) R[k] = khRound(R[k]); return R;
}
/* cash in hand = start + collected in cash + cash sales − expenses − handed over */
async function staffCash(uid) {
  const c = Staff.cash.get(uid); if (!c || !c.from) return null; const S = staffSum(await staffRows(uid, c.from)); const h = Object.entries(c.h || {}).map(([id, x]) => Object.assign({ id }, x)).filter(x => +x.amt).sort((a, b) => b.at - a.at); const given = khRound(h.reduce((a, x) => a + (+x.amt || 0), 0));
  return { from: c.from, open: +c.open || 0, S, h, given, left: khRound((+c.open || 0) + S.cash + S.sale - S.cost - given) };
}
function staffSaveCash(uid, patch, fields) { const cur = Staff.cash.get(uid) || {}, nx = Object.assign({}, cur, patch, { h: Object.assign({}, cur.h, patch.h) }); for (const [k, v] of Object.entries(nx.h)) if (v && v.__del) delete nx.h[k]; Staff.cash.set(uid, nx); staffSoon(); return Team.api.batch([{ path: `shops/${Team.st.shop}/cash/${uid}`, data: patch, fields }]).catch(e => { console.error(e); toast('Save nahi hua: ' + (e.code || e.message)); }); }
async function staffCashStart(uid) {
  const v = await dialogText({ title: `${staffName(uid)} ka cash hisaab shuru karein`, label: 'Abhi uske paas dukaan ka kitna cash hai? (₹)', value: '0', okText: 'Aaj se shuru' }); if (v === null) return; const n = khEvalAmount(v || '0');
  staffSaveCash(uid, { from: khToday(), open: Number.isFinite(n) ? khRound(n) : 0 }, [['from'], ['open']]); toast('✓ Aaj se cash ka hisaab chalega');
}
async function staffCashTake(uid) {
  const C = await staffCash(uid); if (!C) return staffCashStart(uid); const amt = el('input', { type: 'text', inputmode: 'decimal', value: C.left > 0 ? String(C.left) : '', placeholder: '0', autocomplete: 'off', id: 'stCashAmt' }), note = el('input', { type: 'text', placeholder: 'Note (zaroori nahi)', autocomplete: 'off' }), err = el('p', { class: 'kf-err' });
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `💵 ${staffName(uid)} ne cash diya` }), el('p', { class: 'msg', text: `Hisaab ke mutabik uske paas ${khMoney(C.left)}${C.left < 0 ? ' (zyada diya)' : ''} hai.` }), el('label', { class: 'lbl', text: 'Kitna mila (₹)' }), amt, el('label', { class: 'lbl', text: 'Note' }), note, err,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), el('button', { class: 'btn ok', id: 'stCashSave', text: 'Mil gaya ✓', onclick: () => { const v = khEvalAmount(amt.value); if (!Number.isFinite(v) || Math.abs(v) < 0.5) { err.textContent = 'Rakam likhein'; return; } const id = newId('ch_'); staffSaveCash(uid, { h: { [id]: { at: Date.now(), amt: khRound(v), note: note.value.trim().slice(0, 60), by: Team.st.name || 'Owner' } } }, [['h', id]]); Sheet.close(); toast(`✓ ${khMoney(v)} mila – ${staffName(uid)} ke phone par bhi dikhega`); } }))));
}

/* ---------------- changed / deleted lines ---------------- */
/* old text → new text: which lines vanished or became something else (a line still being typed does not count) */
function staffDiff(a, b) {
  const L = t => String(t || '').split('\n').map(x => x.trim()); const A = L(a), B = L(b), cb = new Map(), ca = new Map(); for (const x of B) cb.set(x, (cb.get(x) || 0) + 1); for (const x of A) ca.set(x, (ca.get(x) || 0) + 1);
  const gone = [], fresh = []; const seenA = new Map(cb); A.forEach((x, i) => { const n = seenA.get(x) || 0; if (n) { seenA.set(x, n - 1); return; } if (x && !isDateLine(x)) gone.push([x, i]); }); const seenB = new Map(ca); B.forEach((x, i) => { const n = seenB.get(x) || 0; if (n) { seenB.set(x, n - 1); return; } if (x && !isDateLine(x)) fresh.push([x, i]); });
  const last = A.reduce((k, x, i) => x ? i : k, -1), key = x => khNorm(x.split(/[\d₹=:]/)[0]), out = [];
  for (const [x, i] of gone) { let j = fresh.findIndex(f => f[0].startsWith(x) || x.startsWith(f[0])); if (j >= 0 && i === last && fresh[j][0].startsWith(x)) { fresh.splice(j, 1); continue; } if (j < 0) j = fresh.findIndex(f => key(f[0]) && key(f[0]) === key(x)); if (j < 0) j = fresh.findIndex(f => f[1] === i); if (j >= 0) { out.push({ t: 'c', o: x.slice(0, 120), l: fresh[j][0].slice(0, 120) }); fresh.splice(j, 1); } else out.push({ t: 'd', o: x.slice(0, 120) }); }
  return out;
}
async function staffLoadLog(force) { if (!teamOwner() || !Team.api || (Staff.log && !force && Date.now() - Staff.log.at < 60000)) return Staff.log ? Staff.log.list : []; try { Staff.log = { at: Date.now(), list: await tLimit(Team.api.list(`shops/${Team.st.shop}/log`, { order: 'at', limit: 200 }), 15000) }; } catch (e) { console.error(e); Staff.log = { at: Date.now(), list: (Staff.log && Staff.log.list) || [], err: 1 }; } return Staff.log.list; }
async function staffTidy() {                                         // owner phone, once a day: activity older than 60 days goes
  if (!teamOwner() || !Team.api || LS.get('cnf_logday', '') === khToday()) return; LS.set('cnf_logday', khToday());
  try { const old = await Team.api.list(`shops/${Team.st.shop}/log`, { where: ['at', '<', Date.now() - 60 * 864e5], limit: 300 }); if (old.length) await Team.api.batch(old.map(x => ({ t: 'del', path: `shops/${Team.st.shop}/log/${x.id}` }))); } catch (e) { console.error(e); }
}

/* ---------------- collection: "Mile ₹500" → a line in today's Vasooli note ---------------- */
async function teamCollect(p, r, amount, date, mode, note) {
  const d = khDate(date), dd = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`, title = 'Vasooli ' + khShortDate(date);
  const rem = [mode === 'upi' ? 'upi' : mode === 'cash' ? 'cash' : '', String(note || '').replace(/[\n#/]+/g, ' ').trim().slice(0, 60)].filter(Boolean).join(' · ');
  const line = `${p.name} ${r.name} ${fmtNum(amount)}`.replace(/\s+/g, ' ') + (rem ? '  // ' + rem : '');
  const put = text => { const L = text.replace(/\s+$/, '').split('\n'); if (L.length === 1 && !L[0].trim()) L.pop(); const ld = [...L].reverse().map(x => parseDateLine(x)).find(Boolean); if (!ld || khISODay(ld) !== date) L.push(dd); L.push(line); return L; };
  const f = state.files.find(x => x.title === title && (!x.own || x.own === Team.uid));
  if (f && f.id === state.fileId) { if (state.sheetIdx) await switchSheet(0, { animate: false }); setValue(put(ED.value).join('\n') + '\n'); changed(); await flushSave(); snapshotProtected(); }
  else {
    const now = new Date().toISOString(), id = f ? f.id : newId();
    await noteLock(async () => {
      const rec = (f && await Store.get(id)) || { id, title, folder: '', createdAt: now, own: Team.uid, ownName: Team.st.name, sheets: [{ id: 'sh_1', name: 'Sheet 1', color: '', rows: [], totalSettings: defaultTotal() }] };
      rec.sheets = teamSheetsOf(rec); const sh = rec.sheets[0]; const L = put((sh.rows || []).map(x => (x && x.text) || '').join('\n')); sh.rows = L.map((t, i) => ({ id: 'row_' + (i + 1), text: t })); rec.rows = sh.rows; rec.updatedAt = now;
      await Store.set(id, rec); state.files = state.files.filter(x => x.id !== id); state.files.unshift(metaOf(Object.assign({}, rec, { lines: L.filter(x => x.trim()).length, tabs: rec.sheets.length })));
    });
    await saveFileList();
  }
  const said = `✓ ${p.name}: ${r.name} ${khMoney(amount)} – likh liya. Owner publish karega.`; refreshKhataPages(); teamRefreshPage();
  if (can('messages') && khHasPhone(p.phone)) setTimeout(() => staffReceipt(p, r, amount, date, mode, said), 350); else toast(said, 4000);
}
function staffReceiptText(p, r, amount, date, mode) {
  const en = settings.khataLang === 'english', hi = settings.khataLang === 'hindi', who = [Team.st.name, settings.khataShop || Team.st.shopName].filter(Boolean).join(', ') + (settings.khataShopPhone ? ' ' + settings.khataShopPhone : ''); const got = r.effect === 'got', m = mode === 'upi' ? 'UPI' : mode === 'cash' ? 'cash' : '';
  if (hi) return `नमस्ते ${p.name} जी,\n${khShortDate(date)} को आपसे ${khMoney(amount)} ${m} ${got ? 'मिले। धन्यवाद 🙏' : `(${r.name}) लिखा गया।`}\n– ${who}`;
  if (en) return `Hello ${p.name},\n${got ? `Received ${khMoney(amount)} ${m} on ${khShortDate(date)}. Thank you 🙏` : `${r.name} ${khMoney(amount)} noted on ${khShortDate(date)}.`}\n– ${who}`;
  return `Namaste ${p.name} ji,\n${khShortDate(date)} ko aapse ${khMoney(amount)} ${m} ${got ? 'mile. Dhanyavaad 🙏' : `(${r.name}) likha gaya.`}`.replace(/ {2,}/g, ' ') + `\n– ${who}`;
}
function staffReceipt(p, r, amount, date, mode, said) {
  const text = staffReceiptText(p, r, amount, date, mode), job = ch => [{ party: p, ch, text, ids: [], edited: true }];
  if (settings.autoReceipt && khPlugin()) { khSendJobs(job('sms'), '🧾 Raseed', false).then(() => { Sheet.onClose = null; Sheet.close(); toast(`✓ Raseed ka SMS ${p.name} ko ja raha hai`); }); return; }
  const auto = el('input', { type: 'checkbox' }); const send = ch => { if (auto.checked) setSetting('autoReceipt', true); Sheet.onClose = null; Sheet.close(); setTimeout(() => khSendJobs(job(ch), '🧾 Raseed', true), 260); };
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `🧾 ${p.name} ko raseed bhejein?` }), said ? el('p', { class: 'msg', text: said }) : null, el('pre', { class: 'kb-prev', text }), khPlugin() ? el('label', { class: 'kq-split' }, auto, el('span', {}, 'Aage se SMS apne aap bhejein', el('small', { text: 'Har vasooli par – bina pooche' }))) : null,
    el('div', { class: 'kf-send' }, el('button', { class: 'btn ok', id: 'stRecSms', text: '✉️ SMS', onclick: () => send('sms') }), el('button', { class: 'btn cancel', text: '💬 WhatsApp', onclick: () => send('wa') })), el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Nahi', onclick: () => Sheet.close() }))));
}
/* worker phone, customer page: what he wrote for this customer that the owner has not published yet */
async function teamMyPending(pid) {
  const out = []; for (const f of state.files) { if (f.own && f.own !== Team.uid) continue; let plan; if (f.id === state.fileId) plan = khPlan(); else { const rec = await Store.get(f.id); if (!rec) continue; plan = khPlanFor(f.id, sheetsFromRecord(rec), null, khNoteDay(rec, f)); } for (const it of plan.adds) if (it.party && it.party.id === pid) out.push({ title: f.title || 'Untitled', it }); } return out;
}
/* find a customer fast and write the collection */
function staffQuick() {
  const q = el('input', { type: 'search', class: 'kk-q', placeholder: 'Grahak ka naam', autocomplete: 'off', id: 'stQuick' }), box = el('div', { class: 'kk-list km-list' }); const bal = can('khataBalance') && Team.khMode !== 'names';
  const draw = () => { const s = khNorm(q.value); const L = KH.data.parties.filter(x => !s || khNorm([x.name, ...(x.aliases || [])].join(' ')).split(' ').some(w => w.startsWith(s)) || khNorm(x.name).includes(s)).sort((a, b) => bal ? khBalance(b.id) - khBalance(a.id) : a.name.localeCompare(b.name)).slice(0, 50);
    box.replaceChildren(...(L.length ? L.map(x => el('button', { class: 'kk-row', 'data-pid': x.id, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khEntryForm({ pid: x.id, effect: 'got' }), 260); } }, khAvatar(x), el('span', { class: 'mid' }, el('b', { text: x.name }), x.phone ? el('span', { text: x.phone }) : null), bal ? el('span', { class: 'kk-amt ' + khCls(khBalance(x.id)) }, el('b', { text: khMoney(khBalance(x.id)) })) : null)) : [el('div', { class: 'kk-empty', text: 'Koi nahi mila – note mein naam aur rakam likh dein.' })])); };
  q.addEventListener('input', draw); draw(); Sheet.show(el('div', { class: 'kf' }, el('h3', { text: '⬇️ Kisse paisa mila?' }), q, box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Band', onclick: () => Sheet.close() })))); setTimeout(() => q.focus(), 300);
}

/* ---------------- pages ---------------- */
const STAFF_PER = [['today', 'Aaj'], ['yday', 'Kal'], ['week', '7 din'], ['month', 'Is mahine']];
function staffRange(k) { const t = khToday(), d = new Date(); if (k === 'yday') { d.setDate(d.getDate() - 1); const y = khISODay(d); return [y, y]; } if (k === 'week') { d.setDate(d.getDate() - 6); return [khISODay(d), t]; } if (k === 'month') return [khISODay(new Date(d.getFullYear(), d.getMonth(), 1)), t]; return [t, t]; }
const staffTiles = S => el('div', { class: 'kd-tiles' }, ...[['Cash mila', S.cash, 'got'], ['UPI mila', S.upi, 'got'], ['Udhaar diya', S.gave, 'gave'], S.sale || S.cost ? ['Nagad bikri − kharcha', S.sale - S.cost, ''] : ['Kul line', S.n, '', 1]].map(([l, v, c, plain]) => el('div', { class: 'kd-tile ' + c }, el('span', { text: l }), el('b', { text: plain ? String(v || 0) : khMoney(v) }))));
const staffRowEl = r => el('div', { class: 'st-r ' + r.st }, el('span', { class: 'mid' }, el('b', { text: `${r.name} · ${r.reason || ''}` }), el('small', { text: [khShortDate(r.date), r.mode === 'upi' ? 'UPI' : r.mode === 'cash' ? 'cash' : '', r.st === 'ok' ? '✓ khate mein' : r.st === 'ask' ? '? naam pakka nahi' : '⏳ publish baaki', r.note].filter(Boolean).join(' · ') })), el('b', { class: r.effect === 'got' ? 'kk-give' : r.effect === 'gave' ? 'kk-get' : '', text: khMoney(r.amount) }));
function staffCashCard(C, uid) {
  if (!C) return teamOwner() ? el('button', { class: 'kk-pend kk-cloud', id: 'stCashStart', onclick: () => staffCashStart(uid) }, el('span', { text: '💵' }), el('span', { class: 'm' }, el('b', { text: 'Cash ka hisaab chalu karein' }), el('small', { text: 'Kitna cash uske paas hai aur kitna aapko diya – hamesha saamne' })), el('span', { text: '›' })) : '';
  return el('div', { class: 'kk-rsum st-cash' }, el('div', { class: 'r1 big' }, el('span', { text: teamOwner() ? 'Uske paas cash hona chahiye' : 'Aapke paas dukaan ka cash' }), el('b', { id: 'stCashLeft', text: (C.left < 0 ? '−' : '') + khMoney(C.left) })),
    el('div', { class: 'r1' }, el('span', { text: `${khShortDate(C.from)} se: cash mila ${khMoney(C.S.cash + C.S.sale)}` + (C.S.cost ? ` − kharcha ${khMoney(C.S.cost)}` : '') + (C.open ? ` + shuru ka ${khMoney(C.open)}` : '') }), el('b', { text: `diya ${khMoney(C.given)}` })),
    ...C.h.slice(0, 6).map(x => el('div', { class: 'r1' }, el('span', { text: `${khShortDate(khISODay(new Date(x.at)))} ${khTime(new Date(x.at).toISOString())} · owner ko diya${x.note ? ' · ' + x.note : ''}` }), el('b', {}, khMoney(x.amt), teamOwner() ? el('button', { class: 'st-x', 'aria-label': 'Hatayein', text: '✕', onclick: async () => { if (await dialogConfirm({ title: `${khMoney(x.amt)} wali line hatayein?`, okText: 'Hatayein', danger: true })) staffSaveCash(uid, { h: { [x.id]: Team.api.del() } }, [['h', x.id]]); } }) : ''))),
    teamOwner() ? el('button', { class: 'btn ok kf-wide', id: 'stCashTake', text: '💵 Cash mila – likh lein', onclick: () => staffCashTake(uid) }) : '');
}
async function staffRenderMine(body) {                              // the worker's own page
  const wrap = el('div', { class: 'kk' }), per = Staff.per || 'today', [a, b] = staffRange(per); const un = Team.dirty.notes.size, tr = teamTroubles();
  wrap.append(el('div', { class: 'st-me' }, el('div', {}, el('b', { text: Team.st.name || 'Worker' }), el('span', { text: Team.st.shopName || '' })), el('button', { class: 'chip', id: 'stTeam', text: tr.length ? '⚠ Sync dekhein' : Team.status === 'ok' && !un ? '✓ Owner tak pahunch gaya' : 'Bheja ja raha hai…', onclick: () => openPage('team') })));
  for (const t of tr) wrap.append(el('div', { class: 'p-note err', text: t.t + (t.sub ? ' – ' + t.sub : '') }));
  wrap.append(el('div', { class: 'st-go' }, can('khataAdd') ? el('button', { class: 'btn kk-got', id: 'stCollect', text: '⬇ Paisa mila – likhein', onclick: staffQuick }) : '', can('khataView') && can('khataBalance') ? el('button', { class: 'btn cancel', id: 'stVas', text: '🏃 Vasooli list', onclick: () => openPage('kvasooli') }) : ''));
  wrap.append(el('div', { class: 'chips kk-per' }, ...STAFF_PER.map(([k, l]) => el('button', { class: 'chip' + (per === k ? ' active' : ''), 'data-sper': k, text: l, onclick: () => { Staff.per = k; teamRefreshPage(); } }))));
  const slot = el('div', {}); wrap.append(slot); body.replaceChildren(wrap); const rows = await staffRows(Team.uid, a, b), S = staffSum(rows), C = await staffCash(Team.uid);
  slot.replaceChildren(staffTiles(S), staffCashCard(C, Team.uid), el('div', { class: 'kk-pend-h', text: rows.length ? `Aapki likhi (${rows.length})` + (S.wait + S.ask ? ` · ${S.wait + S.ask} publish baaki` : '') : 'Is samay mein kuch nahi likha' }), ...rows.slice(0, 200).map(staffRowEl));
}
async function staffRenderAll(body) {                               // the owner: all workers, or one of them
  const per = Staff.per || 'today', [a, b] = staffRange(per); const chips = el('div', { class: 'chips kk-per' }, ...STAFF_PER.map(([k, l]) => el('button', { class: 'chip' + (per === k ? ' active' : ''), 'data-sper': k, text: l, onclick: () => { Staff.per = k; teamRefreshPage(); } })));
  const wrap = el('div', { class: 'kk' }), slot = el('div', {}); const W = Team.members.filter(m => m.role === 'worker' && m.active !== false).sort((x, y) => String(x.name).localeCompare(String(y.name))); const one = Staff.uid && Team.members.find(m => m.uid === Staff.uid);
  if (one) {
    wrap.append(el('div', { class: 'st-me' }, el('div', {}, el('b', { text: one.name || 'Worker' }), el('span', { text: one.lastSeen ? 'aakhri baar ' + khAgo(new Date(one.lastSeen).toISOString()) : '' })), el('button', { class: 'chip', text: '‹ Sab', onclick: () => { Staff.uid = ''; teamRefreshPage(); } }), el('button', { class: 'chip', text: '🔐 Permission', onclick: () => teamMemberSheet(one) })), chips, slot); body.replaceChildren(wrap);
    const rows = await staffRows(one.uid, a, b), S = staffSum(rows), C = await staffCash(one.uid); slot.replaceChildren(staffTiles(S), staffCashCard(C, one.uid), S.wait + S.ask ? el('button', { class: 'btn ok kf-wide', id: 'stPub', text: `📤 ${S.wait + S.ask} line publish karein`, onclick: () => { closeAllPages(); setTimeout(khPublishAll, 280); } }) : '', el('div', { class: 'kk-pend-h', text: rows.length ? `Likha (${rows.length})` : 'Is samay mein kuch nahi likha' }), ...rows.slice(0, 200).map(staffRowEl));
    const lg = el('div', {}); slot.append(lg); const L = (await staffLoadLog()).filter(x => x.uid === one.uid); const ev = L.flatMap(x => (x.ev || []).map(e => Object.assign({ at: x.at }, e))).slice(0, 60);
    lg.replaceChildren(el('div', { class: 'kk-pend-h', text: 'Baad mein badli / hatayi gayi lines' }), ...(ev.length ? ev.map(e => el('div', { class: 'st-r log' }, el('span', { class: 'mid' }, el('b', { text: e.t === 'c' ? `${e.o}  ➜  ${e.l}` : e.t === 'x' ? `Note "${e.n}" hataya` : `✕ ${e.o}` }), el('small', { text: `${khShortDate(khISODay(new Date(e.at)))} ${khTime(new Date(e.at).toISOString())} · ${e.n || ''}` })))) : [el('p', { class: 'kk-note', text: Staff.log && Staff.log.err ? 'Internet chahiye – dobara kholein.' : 'Kuch nahi badla (pichhle 60 din). Ye list server par sirf jud sakti hai – worker isse mita nahi sakta.' })])); return;
  }
  if (!W.length) { body.replaceChildren(el('div', { class: 'kk' }, el('div', { class: 'kk-empty' }, el('b', { text: 'Abhi koi worker nahi juda' }), el('p', { text: 'Team mein worker jodein – phir yahan uska roz ka kaam aur cash dikhega.' }), el('button', { class: 'btn ok', text: '👤 Worker jodein', onclick: () => openPage('team') })))); return; }
  wrap.append(chips, slot); body.replaceChildren(wrap); const cards = []; let T = { cash: 0, upi: 0, gave: 0, sale: 0, cost: 0, n: 0 };
  for (const m of W) { const rows = await staffRows(m.uid, a, b), S = staffSum(rows), C = await staffCash(m.uid); for (const k in T) T[k] += S[k];
    cards.push(el('button', { class: 'kk-row st-w', 'data-uid': m.uid, onclick: () => { Staff.uid = m.uid; teamRefreshPage(); } }, el('span', { class: 'kk-av cus', text: khInitials(m.name) }), el('span', { class: 'mid' }, el('b', { text: m.name || 'Worker' }), el('span', { text: [`${S.n} line`, S.wait + S.ask ? `${S.wait + S.ask} publish baaki` : '', m.lastSeen ? khAgo(new Date(m.lastSeen).toISOString()) : ''].filter(Boolean).join(' · ') }), C ? el('span', { class: 'st-c', text: `💵 Uske paas ${khMoney(C.left)}` }) : null), el('span', { class: 'kk-amt give' }, el('b', { text: khMoney(S.cash + S.upi) }), el('span', { text: S.upi ? `UPI ${khMoney(S.upi)}` : 'mila' })))); }
  slot.replaceChildren(W.length > 1 ? staffTiles(T) : '', el('div', { class: 'kk-list' }, ...cards), el('p', { class: 'kk-note', text: 'Naam par tap karein: us din ki har line, cash ka hisaab, aur baad mein badli gayi lines.' }));
}
SETTINGS_PAGES.staff = { title: () => teamWorker() ? '👷 Mera kaam' : '👷 Staff ka kaam', cls: 'kpage', render: body => { if (!teamOn()) { body.replaceChildren(el('div', { class: 'kk' }, el('div', { class: 'kk-empty', text: 'Pehle Settings → Team / Multi-device mein team banayein.' }))); return; } khLoad().then(() => teamWorker() ? staffRenderMine(body) : staffRenderAll(body)).catch(e => console.error(e)); } };

/* ---------------- a worker's phone that was not online for days ----------------
   the owner may have taken it out of the team meanwhile – it has to ask the server before it shows anything */
const staffLockDays = () => { const n = Team.shop && Team.shop.lockDays; return n === undefined || n === null ? (Team.st && Team.st.lockDays) || 7 : +n; };
function staffSeen() { if (!teamWorker()) return; const now = Date.now(), d = staffLockDays(); if (!Team.st.okAt || now - Team.st.okAt > 30 * 60000 || now < Team.st.okAt || Team.st.lockDays !== d) { Team.st.okAt = now; Team.st.lockDays = d; teamSaveState(); } staffLockHide(); }
function staffLockHide() { const x = $('#staffLock'); if (x) x.remove(); }
function staffLockCheck() {
  if (!teamWorker()) return; if (!Team.st.okAt) { Team.st.okAt = Date.now(); teamSaveState(); return; } const d = staffLockDays(); if (!d || Date.now() - Team.st.okAt < d * 864e5) { staffLockHide(); return; } if ($('#staffLock')) return;
  document.body.append(el('div', { id: 'staffLock', class: 'trouble', role: 'alert' }, el('b', { text: '🔒 Internet chalu karein' }), el('p', { text: `Ye phone ${Math.floor((Date.now() - Team.st.okAt) / 864e5)} din se dukaan ke server se nahi juda. Suraksha ke liye ek baar internet chahiye – judte hi sab waise hi khul jaayega. Aapka likha surakshit hai.` }), el('button', { class: 'btn ok', text: 'Dobara try karein', onclick: async () => { if (!Team.uid) await teamConnect(); else { teamListen(); } setTimeout(staffLockCheck, 4000); } })));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') staffLockCheck(); });
setInterval(staffLockCheck, 30 * 60000);
