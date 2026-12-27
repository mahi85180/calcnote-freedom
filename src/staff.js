/* =====================================================================
   STAFF – the worker's own page ("Mera kaam") and the owner's view of it:
   what was collected today, cash in hand, what was handed over, promises
   of customers, lines that were changed or deleted afterwards.
     work/{uid}  w.{partyId} = promise a customer gave this worker, k.{id} = khata entries on their way   (written by the worker)
     cash/{uid}  from, open, h.{id} = cash handed over, tk.{id} = entries taken over                       (written by the owner)
     log/{id}    changed / deleted lines – can only be added, never changed
   ===================================================================== */
const Staff = { work: new Map(), cash: new Map(), log: null, busy: false, mine: null, khIn: false, cashIn: false, col: null };
/* whose note is it: the worker's id, '' = the owner's own */
const teamNoteUid = fid => { const f = state.files.find(x => x.id === fid) || state.trash.find(x => x.id === fid); return teamOn() && f && teamIsWorkerNote(f) ? f.own : ''; };
const staffName = uid => uid === Team.uid ? (Team.st && Team.st.name) || 'Aap' : (Team.members.find(m => m.uid === uid) || {}).name || (state.files.find(f => f.own === uid) || {}).ownName || 'Worker';
const staffSoon = () => { clearTimeout(staffSoon.t); staffSoon.t = setTimeout(() => { teamRefreshPage(); refreshKhataPages(); staffColSoon(); }, 120); };
function staffListen(S, on) {
  if (teamOwner()) {
    teamDo(async () => { await khLoad(); for (const e of KH.data.entries) if (e.pend) delete e.pend; });       // this phone was a worker's before
    on(`${S}/work`, ch => { for (const c of ch) if (c.data) Staff.work.set(c.id, c.data); else Staff.work.delete(c.id); teamDo(staffTakePromises); teamDo(staffTakeEntries); staffSoon(); }, 'work', false);
    on(`${S}/cash`, (ch, meta) => { for (const c of ch) if (c.data) Staff.cash.set(c.id, c.data); else Staff.cash.delete(c.id); if (!meta || !meta.fromCache) Staff.cashIn = true; teamDo(staffTakeEntries); staffSoon(); }, 'cash', false);
    setTimeout(staffTidy, 20000);
  } else {
    setTimeout(staffCleanBackups, 6000);
    teamDo(staffOverlay);
    on(`${S}/work/${Team.uid}`, (d, meta) => { if (d) Staff.work.set(Team.uid, d); teamDo(async () => { await staffClear(d, meta); await staffOverlay(); }); staffSoon(); }, 'work', false);
    on(`${S}/cash/${Team.uid}`, d => { if (d) { Staff.cash.set(Team.uid, d); teamDo(async () => { await staffClear(); await staffOverlay(); }); staffSoon(); } }, 'cash', false);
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
async function staffForget() { Staff.work.clear(); Staff.cash.clear(); Staff.log = null; Staff.mine = null; Staff.col = null; Staff.khIn = Staff.cashIn = false; await Store.remove('staff_k'); staffLockHide(); }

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
  const notes = [...state.files, ...state.trash].filter(f => (uid === Team.uid ? (!f.own || f.own === uid) : f.own === uid) && (from === '0000-00-00' || khISODay(new Date(f.updatedAt)) >= from));
  for (const f of notes) {
    if (f.deletedAt) continue; let pl; if (f.id === state.fileId) pl = khPlan(); else { const rec = await Store.get(f.id); if (!rec) continue; pl = khPlanFor(f.id, sheetsFromRecord(rec), null, khNoteDay(rec, f)); }
    const add = (it, st) => { if (it.date >= from && it.date <= to) out.push({ date: it.date, pid: it.party ? it.party.id : '', name: it.party ? it.party.name : it.label, amount: it.amount || 0, effect: it.effect, mode: it.mode, reason: it.reasonName, raw: it.raw, st, note: f.title || 'Untitled', i: it.i }); };
    pl.adds.forEach(it => add(it, 'wait')); pl.guess.forEach(it => add(it, 'ask')); pl.unknown.forEach(it => add(it, 'ask')); pl.changes.forEach(([it, e]) => { changed.add(e.id); add(it, 'wait'); });
  }
  for (const e of KH.data.entries) { if (e.deleted || changed.has(e.id) || !(e.wid ? e.wid === uid : e.by && e.by === nm) || e.date < from || e.date > to) continue; out.push({ date: e.date, pid: e.partyId, name: (khParty(e.partyId) || {}).name || '-', amount: e.amount, effect: e.effect, mode: e.mode, reason: khReasonOf(e).name, raw: e.src ? e.src.line : '', st: e.pend ? 'pend' : 'ok', note: e.src ? e.src.fileTitle : '', at: e.createdAt }); }
  const K = Object.entries(staffK(uid)); if (K.length) { const have = new Set(KH.data.entries.map(e => e.id)), tk = staffTk(uid); for (const [id, x] of K) if (!have.has(id) && staffGood(x) && x.date >= from && x.date <= to && (!tk[id] || Team.khMode === 'names')) out.push({ date: x.date, pid: x.partyId, name: (khParty(x.partyId) || {}).name || x.pn || '-', amount: +x.amount, effect: x.effect, mode: x.mode, reason: x.reasonName, raw: '', st: tk[id] ? 'ok' : 'pend', note: '', at: x.createdAt }); }
  return out.sort((a, b) => b.date.localeCompare(a.date) || String(b.at || '').localeCompare(String(a.at || '')));
}
const STAFF_IN = /nagad|cash|naqad|bikri/i, STAFF_OUT = /kharch|expense|bhada|kiraya/i;
function staffSum(rows) {
  const R = { gave: 0, cash: 0, upi: 0, sale: 0, cost: 0, n: rows.length, wait: 0, ask: 0 };
  for (const r of rows) { if (r.st === 'wait') R.wait++; if (r.st === 'ask') R.ask++; if (r.effect === 'gave') R.gave += r.amount; else if (r.effect === 'got') { if (r.mode === 'upi') R.upi += r.amount; else R.cash += r.amount; } else if (STAFF_OUT.test(r.reason || '')) R.cost += r.amount; else if (STAFF_IN.test(r.reason || '')) R.sale += r.amount; }
  for (const k of ['gave', 'cash', 'upi', 'sale', 'cost']) R[k] = khRound(R[k]); return R;
}
/* cash in hand = start + collected in cash + cash sales − expenses − handed over */
async function staffCash(uid) {
  const c = Staff.cash.get(uid); if (!c || !c.from || (teamWorker() && Team.khMode === 'names' && staffDirect())) return null; const S = staffSum(await staffRows(uid, c.from)); const h = Object.entries(c.h || {}).map(([id, x]) => Object.assign({ id }, x)).filter(x => +x.amt).sort((a, b) => b.at - a.at); const given = khRound(h.reduce((a, x) => a + (+x.amt || 0), 0));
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

/* ---------------- a worker's entry goes straight into the khata ----------------
   Only owner phones may write the khata.  So the worker's phone puts the entry on his own page (work/{uid}.k) and shows it in
   its khata at once (e.pend); the first owner phone that is online takes it over under the same id – two owner phones can do
   that at the same moment, it stays one entry.  cash/{uid}.tk = ids that are safely in the khata: never taken a second time,
   even if the owner deleted the entry since.  A copy stays on the worker's phone until then. */
const staffMe = () => Team.uid || (Team.st && Team.st.uid) || '';
const staffDirect = () => teamWorker() && !!((Team.shop && Team.shop.wkAdd) || Team.st.wkAdd);         // written by an owner phone that knows how to take entries over
const staffTk = uid => (Staff.cash.get(uid) || {}).tk || {};
const staffK = uid => Object.assign({}, (Staff.work.get(uid) || {}).k, teamWorker() && uid === staffMe() && Staff.mine ? Staff.mine.k : null);
async function staffMine() {
  if (Staff.mine && Staff.mine.shop === Team.st.shop) return Staff.mine; const d = await Store.get('staff_k'); if (!teamOn()) return { shop: '', k: {} };
  if (!Staff.mine || Staff.mine.shop !== Team.st.shop) Staff.mine = d && d.shop === Team.st.shop && d.k ? d : { shop: Team.st.shop, k: {} }; return Staff.mine;
}
const staffMineSave = () => Store.set('staff_k', Staff.mine);
const staffKOp = l => ({ path: `shops/${Team.st.shop}/work/${staffMe()}`, data: { k: Object.fromEntries(l.map(([id, x]) => { const o = Object.assign({}, x); delete o.ok; return [id, o]; })) }, fields: l.map(([id]) => ['k', id]) });
function staffSendK(l) {
  if (!Team.api || !l.length) return; const M = Staff.mine;
  Team.api.batch([staffKOp(l)]).then(() => { if (!M || Staff.mine !== M) return; for (const [id] of l) if (M.k[id]) M.k[id].ok = 1; staffSoon(); return staffMineSave(); }).catch(e => { console.error(e); toast(`${l.length} entry owner tak nahi gayi – internet dekhein (phone mein surakshit hai)`, 5000); });
}
/* written here, but the server has not confirmed it: goes out again (the same id, so it can never count twice) */
function staffResend() {
  if (!teamWorker() || !Team.api || !Team.uid || !Staff.mine || !navigator.onLine || Date.now() - (Staff.again || 0) < 45000) return; const tk = staffTk(staffMe()), l = Object.entries(Staff.mine.k).filter(([id, x]) => !x.ok && !tk[id]);
  if (l.length) { Staff.again = Date.now(); staffSendK(l.slice(0, 200)); }
}
setInterval(staffResend, 60000);
async function staffEntry(p, r, amount, effect, date, mode, note) {
  const now = new Date().toISOString(), id = newId('ke_'), x = { partyId: p.id, date, amount, effect, reason: r.id, reasonName: r.name, mode: mode || '', note: String(note || '').trim().slice(0, 200), createdAt: now, pn: p.name };
  const M = await staffMine(); M.k[id] = x; await staffMineSave(); staffSendK([[id, x]]); await staffOverlay(); staffSoon(); return staffAsEntry(id, x, staffMe(), Team.st.name);
}
const staffAsEntry = (id, x, uid, by) => ({ id, partyId: String(x.partyId), date: x.date, amount: khRound(+x.amount), effect: x.effect, reason: x.reason || '', reasonName: String(x.reasonName || ''), mode: x.mode || '', note: String(x.note || ''), src: null, createdAt: x.createdAt, updatedAt: x.createdAt, hist: [], msgs: [], by: by || 'Worker', wid: uid });
const staffGood = x => !!x && !!x.partyId && +x.amount > 0 && Number.isFinite(+x.amount) && /^\d{4}-\d\d-\d\d$/.test(x.date) && ['gave', 'got', 'none'].includes(x.effect) && !!Date.parse(x.createdAt);
/* worker phone: own entries that no owner phone has taken over yet, on top of the khata from the server */
async function staffOverlay() {
  if (!teamWorker()) return; await khLoad(); await staffMine(); if (!teamWorker()) return; const D = KH.data, me = staffMe(), tk = staffTk(me), day = Date.now() - 864e5; let ch = false;
  const K = Team.khMode === 'names' ? {} : staffK(me), have = new Set(D.entries.map(e => e.id)), open = id => !!K[id] && !(tk[id] && tk[id] < day);
  if (D.entries.some(e => e.pend && !open(e.id))) { D.entries = D.entries.filter(e => !e.pend || open(e.id)); ch = true; }
  if (Team.khMode !== 'names') for (const [id, x] of Object.entries(K)) if (!have.has(id) && open(id) && staffGood(x)) { D.entries.push(Object.assign(staffAsEntry(id, x, me, Team.st.name), { pend: 1 })); ch = true; }
  if (ch) { Team.applying++; const s = khSave(); Team.applying--; await s; }
}
/* worker phone: what is safely in the khata leaves his page; what the server does not have (yet) is sent again */
async function staffClear(d, meta) {
  if (!teamWorker()) return; await khLoad(); const M = await staffMine(), me = staffMe(); if (!teamWorker()) return; const tk = staffTk(me), now = Date.now(), srv = (Staff.work.get(me) || {}).k || {}; let ch = false;
  if (meta && !meta.fromCache) {
    const k = (d && d.k) || {}; if (!meta.hasPendingWrites) for (const [id, x] of Object.entries(M.k)) { const there = !!k[id] || !!tk[id]; if (!!x.ok !== there) { x.ok = there ? 1 : 0; ch = true; } }
    clearTimeout(staffResend.t); staffResend.t = setTimeout(staffResend, meta.hasPendingWrites ? 4000 : 300);
  }
  const names = Team.khMode === 'names', ei = names ? null : new Map(KH.data.entries.map(e => [e.id, e])), gone = [];
  for (const id of new Set([...Object.keys(srv), ...Object.keys(M.k)])) { if (!tk[id]) continue; const e = ei && ei.get(id); if (names ? now - tk[id] > 35 * 864e5 : (e && !e.pend) || now - tk[id] > 864e5) gone.push(id); }
  if (gone.length && Team.api) { for (const id of gone) { if (M.k[id]) { delete M.k[id]; ch = true; } delete srv[id]; } Team.api.batch([{ path: `shops/${Team.st.shop}/work/${me}`, data: { k: Object.fromEntries(gone.slice(0, 300).map(id => [id, Team.api.del()])) }, fields: gone.slice(0, 300).map(id => ['k', id]) }]).catch(e => console.error(e)); }
  if (ch) { await staffMineSave(); staffSoon(); }
}
const staffUnsent = () => teamWorker() && Staff.mine ? Object.values(Staff.mine.k).filter(x => !x.ok).length : 0;
/* owner phone: take the entries of the workers into the khata */
async function staffTakeEntries() {
  if (!teamOwner() || !Staff.khIn || !Staff.cashIn) return; const L = []; for (const [uid, d] of Staff.work) { const tk = staffTk(uid); for (const [id, x] of Object.entries((d && d.k) || {})) if (!tk[id]) L.push([uid, id, x]); } if (!L.length) return;
  await khLoad(); const D = KH.data, have = new Set(D.entries.map(e => e.id)), done = new Map(), fresh = []; const ready = (uid, id) => { let a = done.get(uid); if (!a) done.set(uid, a = []); a.push(id); };
  for (const [uid, id, x] of L) {
    if (have.has(id)) { const pe = Team.pushed.e[id]; if (pe && pe[0] !== undefined) ready(uid, id); continue; }                    // in the khata and on the server
    if (!staffGood(x) || Team.pushed.e[id]) { ready(uid, id); continue; }                                                              // was there already and has been deleted since
    const e = staffAsEntry(id, x, uid, staffName(uid)); let p = khParty(e.partyId);
    if (!p) { p = khResolve(x.pn || ''); if (p) e.partyId = p.id; }                                                                    // joined with another khata meanwhile
    if (!p) { const b = (D.bin || []).find(b => b.p.id === e.partyId), at = new Date().toISOString(); D.parties.push(Object.assign({ phone: '', type: 'customer', aliases: [], channel: '', note: '', createdAt: x.createdAt }, b ? tClean(b.p) : null, { id: e.partyId, name: (b && b.p.name) || String(x.pn || 'Bina naam').slice(0, 80), opening: 0, updatedAt: at })); KH.ver++; }      // khata deleted meanwhile: money is never left without a name
    D.entries.push(e); have.add(id); fresh.push(e);
  }
  if (fresh.length) {
    await khSave(); const now = Date.now(), nw = fresh.filter(e => now - Date.parse(e.createdAt) < 6 * 36e5);
    if (nw.length) { const e = nw[nw.length - 1], p = khParty(e.partyId); toast(nw.length === 1 ? `👤 ${e.by}: ${p ? p.name : ''} · ${e.reasonName} ${khMoney(e.amount)} – khate mein jud gaya` : `👤 Workers ki ${nw.length} nayi entry khate mein jud gayi`, 4000); }
  }
  const ops = []; for (const [uid, ids] of done) { const l = ids.slice(0, 300), at = Date.now(), cur = Staff.cash.get(uid) || {}, tk = Object.fromEntries(l.map(id => [id, at])); Staff.cash.set(uid, Object.assign({}, cur, { tk: Object.assign({}, cur.tk, tk) })); ops.push({ path: `shops/${Team.st.shop}/cash/${uid}`, data: { tk }, fields: l.map(id => ['tk', id]) }); }
  if (ops.length) Team.api.batch(ops).catch(e => console.error(e));
}
/* the owner's app tells the workers' phones that it takes entries; writing and sending is switched on once for everybody */
async function staffTurnOn() {
  if (!teamOwner() || !Team.api || !Team.shop || Team.shop.wkAdd || !Team.membersFull || Staff.turning) return; Staff.turning = true;
  const S = 'shops/' + Team.st.shop, ops = [{ path: S, data: { wkAdd: 1 }, fields: ['wkAdd'] }];
  for (const m of Team.members) if (m.role === 'worker' && m.active !== false && m.perms && (m.perms.collect === false || m.perms.messages === false)) ops.push({ path: `${S}/members/${m.uid}`, data: { perms: { collect: true, messages: true } }, fields: [['perms', 'collect'], ['perms', 'messages']] });
  try { await Team.api.batch(ops); } catch (e) { console.error(e); setTimeout(() => { Staff.turning = false; }, 60000); return; } Staff.turning = false;
}

/* ---------------- owner: notes list → who collected how much, from whom ---------------- */
const staffColPer = () => Staff.colPer || (Staff.colPer = LS.get('cnf_colper', '') || 'today');
async function staffCollect(per) {
  const [a, b] = staffRange(per), out = []; const W = Team.members.filter(m => m.role === 'worker' && m.active !== false).map(m => m.uid); for (const f of state.files) if (teamIsWorkerNote(f) && !W.includes(f.own)) W.push(f.own); for (const e of KH.data.entries) if (e.wid && !W.includes(e.wid) && !e.deleted && e.date >= a && e.date <= b) W.push(e.wid);
  for (const uid of W) {
    const all = await staffRows(uid, a, b), G = new Map(), x = { uid, name: staffName(uid), cash: 0, upi: 0, wait: 0, active: Team.members.some(m => m.uid === uid && m.active !== false) }; for (const e of KH.data.entries) if (e.wid === uid && x.name === 'Worker' && e.by) x.name = e.by;
    for (const r of all) { if (r.st === 'wait' || r.st === 'ask') x.wait++; if (r.effect !== 'got') continue; if (r.mode === 'upi') x.upi += r.amount; else x.cash += r.amount; const k = r.pid || khNorm(r.name); let g = G.get(k); if (!g) G.set(k, g = { pid: r.pid || '', name: r.name, sum: 0, n: 0, cash: 0, upi: 0, wait: 0, at: '' }); g.sum += r.amount; g.n++; g[r.mode === 'upi' ? 'upi' : 'cash'] += r.amount; if (r.st !== 'ok') g.wait++; const t = r.at || r.date; if (t > g.at) g.at = t; }
    x.sum = khRound(x.cash + x.upi); x.cash = khRound(x.cash); x.upi = khRound(x.upi); x.list = [...G.values()].sort((p, q) => q.at.localeCompare(p.at)); if (x.active || x.sum || x.wait) out.push(x);
  }
  return out.sort((p, q) => q.sum - p.sum || p.name.localeCompare(q.name));
}
function staffColBox() {                                             // drawn from what is known, then counted again
  const box = el('div', { id: 'wkCol', class: 'wc' }); staffColDraw(box); staffColSoon(30); return box;
}
function staffColSoon(ms = 250) {
  clearTimeout(staffColSoon.t); staffColSoon.t = setTimeout(async () => {
    if (!teamOwner() || !$('#wkCol') || !$('#sidebar').classList.contains('open')) return; const per = staffColPer(), n = Staff.colN = (Staff.colN || 0) + 1;
    try { await khLoad(); const L = await staffCollect(per); if (n !== Staff.colN || per !== staffColPer()) return; Staff.col = { per, L }; const box = $('#wkCol'); if (box) staffColDraw(box); } catch (e) { console.error(e); }
  }, ms);
}
function staffColDraw(box) {
  const per = staffColPer(), C = Staff.col && Staff.col.per === per ? Staff.col.L : null, wait = C ? C.reduce((a, x) => a + x.wait, 0) : 0, sum = C ? khRound(C.reduce((a, x) => a + x.sum, 0)) : 0; const out = [];
  out.push(el('div', { class: 'side-section wc-h' }, 'Kisne kitna collection kiya'), el('div', { class: 'chips wc-per' }, ...STAFF_PER.map(([k, l]) => el('button', { class: 'chip' + (per === k ? ' active' : ''), 'data-cper': k, text: l, onclick: () => { Staff.colPer = k; LS.set('cnf_colper', k); staffColDraw(box); staffColSoon(10); } }))));
  if (!C) out.push(el('p', { class: 'wc-e', text: 'Hisaab ho raha hai…' }));
  else {
    if (C.length > 1) out.push(el('div', { class: 'wc-t' }, el('span', { text: 'Kul collection' }), el('b', { text: khMoney(sum) })));
    for (const x of C) {
      const key = 'wk_' + x.uid, open = openFolders.has(key), notes = sortedFiles().filter(f => teamIsWorkerNote(f) && f.own === x.uid);
      out.push(el('button', { class: 'wc-w' + (open ? ' open' : ''), 'data-wk': x.uid, 'aria-expanded': String(open), onclick: () => { if (open) openFolders.delete(key); else openFolders.add(key); LS.set('cnf_open_folders', [...openFolders].join(',')); staffColDraw(box); } },
        el('span', { class: 'arrow', text: '▶' }), el('span', { class: 'mid' }, el('b', { text: x.name }), el('small', { text: x.list.length ? [`${x.list.length} grahak`, x.cash ? `cash ${khMoney(x.cash)}` : '', x.upi ? `UPI ${khMoney(x.upi)}` : ''].filter(Boolean).join(' · ') : 'Kuch nahi mila' })), el('b', { class: 'amt', text: khMoney(x.sum) })));
      if (!open) continue;
      for (const g of x.list) out.push(el('button', { class: 'wc-c', 'data-pid': g.pid, onclick: () => { if (!g.pid) return; closeSidebar(); khOpenParty(g.pid); } }, el('span', { class: 'mid' }, el('b', { text: g.name }), el('small', { text: [per === 'today' || per === 'yday' ? (g.at.length > 10 ? khTime(g.at) : '') : khShortDate(g.at.length > 10 ? khISODay(new Date(g.at)) : g.at), g.cash && g.upi ? `cash ${khMoney(g.cash)} + UPI ${khMoney(g.upi)}` : g.upi ? 'UPI' : 'cash', g.n > 1 ? `${g.n} baar` : '', g.wait ? '⏳ publish baaki' : ''].filter(Boolean).join(' · ') })), el('b', { class: 'amt', text: khMoney(g.sum) })));
      out.push(el('button', { class: 'wc-l', 'data-more': x.uid, text: 'Udhaar, cash aur poora hisaab ›', onclick: () => { closeSidebar(); Staff.uid = x.uid; openPage('staff'); } }));
      if (notes.length) { const nk = 'wkn_' + x.uid, no = openFolders.has(nk); out.push(el('div', { class: 'folder wk' + (no ? ' open' : ''), 'data-folder': nk, role: 'button' }, el('span', { class: 'arrow', text: '▶' }), el('span', { class: 'fname', text: `${x.name} ke likhe note` }), el('span', { class: 'fcount', text: String(notes.length) }))); if (no) notes.forEach(f => out.push(fileRow(f, true))); }
    }
    if (!C.length) out.push(el('p', { class: 'wc-e', text: 'Abhi koi worker nahi juda.' }));
    if (wait) out.push(el('button', { class: 'side-pub', id: 'teamPublishAll', onclick: () => { closeSidebar(); khPublishAll(); } }, el('span', { class: 'ic', html: svg('publish') }), el('span', {}, el('b', { text: `Workers ke note mein ${wait} line publish baaki` }), el('small', { text: 'Dekh kar ek saath khate mein daalein' }))));
  }
  out.push(el('div', { class: 'side-section wk-mine', text: 'Mere notes' })); box.replaceChildren(...out);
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
  try { const old = await Team.api.list(`shops/${Team.st.shop}/log`, { where: ['at', '<', Date.now() - 60 * 864e5], limit: 300 }); if (old.length) await Team.api.batch(old.map(x => ({ t: 'del', path: `shops/${Team.st.shop}/log/${x.id}` })));   for (const [uid, c] of Staff.cash) { const k = (Staff.work.get(uid) || {}).k || {}, old = Object.entries(c.tk || {}).filter(([id, at]) => !k[id] && at < Date.now() - 3 * 864e5).slice(0, 300).map(x => x[0]); if (old.length) await Team.api.batch([{ path: `shops/${Team.st.shop}/cash/${uid}`, data: { tk: Object.fromEntries(old.map(id => [id, Team.api.del()])) }, fields: old.map(id => ['tk', id]) }]); }
  } catch (e) { console.error(e); }
}

/* ---------------- collection while the owner's app is older than 5.1: a line in today's Vasooli note ---------------- */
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
const staffRowEl = r => el('div', { class: 'st-r ' + r.st }, el('span', { class: 'mid' }, el('b', { text: `${r.name} · ${r.reason || ''}` }), el('small', { text: [khShortDate(r.date), r.mode === 'upi' ? 'UPI' : r.mode === 'cash' ? 'cash' : '', r.st === 'ok' ? '✓ khate mein' : r.st === 'pend' ? '✓ likh liya · owner ke phone tak ja raha hai' : r.st === 'ask' ? '? naam pakka nahi' : '⏳ publish baaki', r.note].filter(Boolean).join(' · ') })), el('b', { class: r.effect === 'got' ? 'kk-give' : r.effect === 'gave' ? 'kk-get' : '', text: khMoney(r.amount) }));
function staffCashCard(C, uid) {
  if (!C) return teamOwner() ? el('button', { class: 'kk-pend kk-cloud', id: 'stCashStart', onclick: () => staffCashStart(uid) }, el('span', { text: '💵' }), el('span', { class: 'm' }, el('b', { text: 'Cash ka hisaab chalu karein' }), el('small', { text: 'Kitna cash uske paas hai aur kitna aapko diya – hamesha saamne' })), el('span', { text: '›' })) : '';
  return el('div', { class: 'kk-rsum st-cash' }, el('div', { class: 'r1 big' }, el('span', { text: teamOwner() ? 'Uske paas cash hona chahiye' : 'Aapke paas dukaan ka cash' }), el('b', { id: 'stCashLeft', text: (C.left < 0 ? '−' : '') + khMoney(C.left) })),
    el('div', { class: 'r1' }, el('span', { text: `${khShortDate(C.from)} se: cash mila ${khMoney(C.S.cash + C.S.sale)}` + (C.S.cost ? ` − kharcha ${khMoney(C.S.cost)}` : '') + (C.open ? ` + shuru ka ${khMoney(C.open)}` : '') }), el('b', { text: `diya ${khMoney(C.given)}` })),
    ...C.h.slice(0, 6).map(x => el('div', { class: 'r1' }, el('span', { text: `${khShortDate(khISODay(new Date(x.at)))} ${khTime(new Date(x.at).toISOString())} · owner ko diya${x.note ? ' · ' + x.note : ''}` }), el('b', {}, khMoney(x.amt), teamOwner() ? el('button', { class: 'st-x', 'aria-label': 'Hatayein', text: '✕', onclick: async () => { if (await dialogConfirm({ title: `${khMoney(x.amt)} wali line hatayein?`, okText: 'Hatayein', danger: true })) staffSaveCash(uid, { h: { [x.id]: Team.api.del() } }, [['h', x.id]]); } }) : ''))),
    teamOwner() ? el('button', { class: 'btn ok kf-wide', id: 'stCashTake', text: '💵 Cash mila – likh lein', onclick: () => staffCashTake(uid) }) : '');
}
async function staffRenderMine(body) {                              // the worker's own page
  const wrap = el('div', { class: 'kk' }), per = Staff.per || 'today', [a, b] = staffRange(per); const un = Team.dirty.notes.size, tr = teamTroubles();
  wrap.append(el('div', { class: 'st-me' }, el('div', {}, el('b', { text: Team.st.name || 'Worker' }), el('span', { text: Team.st.shopName || '' })), el('button', { class: 'chip', id: 'stTeam', text: tr.length ? '⚠ Sync dekhein' : Team.status === 'ok' && !un && !staffUnsent() ? '✓ Owner tak pahunch gaya' : 'Bheja ja raha hai…', onclick: () => openPage('team') })));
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
