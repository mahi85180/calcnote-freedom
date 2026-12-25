/* =====================================================================
   TEAM – one account on many phones (Firebase Firestore + anonymous login)

   Owner phone  : "Team banayein" → everything (notes, tabs, khata) goes to the
                  shop in the cloud.  For every worker the owner makes a code
                  with that worker's own on/off permissions.
   Other phones : "Code se judein" → the phone shows the shop's notes + khata,
                  works offline, and syncs the moment the internet is back.

   Cloud layout (shops/{S}/…):
     members/{uid}   role (owner | worker), name, perms, active, lastSeen
     kh/meta         p.{partyId}, r.{reasonId}, c (khata settings), x (resetAt)
     kh/e_YYYY_MM_x  e.{entryId}   (entries in 10-day blocks, max ~1 MB a doc)
     notes/{fileId}  m (title, folder, pin, tab order, deleted), s.{tabId}
     app/meta        f.{folderId}
   invites/{CODE}    shop, role, name, perms, active   (one code = one phone)

   Every object carries _t (ms, when it was sent).  The newest wins, but a
   change made on this phone and not yet sent is never thrown away.
   ===================================================================== */
const FB_CONFIG = /*FB_CONFIG*/null;
const TEAM_SET_KEYS = ['khataShop', 'khataShopPhone', 'khataUpi', 'khataMsg', 'khataLang', 'khataLink', 'khataCard', 'khataLinkBase', 'khataLinkOk', 'khataLinkSms'];
const Team = {
  st: null,               // { shop, role, uid, name, shopName, joinedAt }
  pushed: null,           // what this phone knows the cloud has: hashes
  api: null, uid: '', status: 'off', err: '', online: navigator.onLine,
  member: null, shop: null, members: [], invites: [],
  applying: 0, timer: null, dirty: { kh: false, notes: new Set(), folders: false, set: false, purge: new Set() },
  unsubs: [], firstSync: null, lastSync: 0, pending: 0
};
const teamOn = () => !!(Team.st && Team.st.shop);
// a worker never changes the khata itself – the owner publishes.  He can see it (if allowed) and write a collection,
// which goes into his own "Vasooli" note and reaches the owner's publish list.
const TEAM_WORKER_OFF = { publish: false, partyAdd: false, partyEdit: false, partyDelete: false, khataEdit: false, undoPublish: false };
const teamWorkerPerms = mp => { const P = Object.assign({}, PERM_DEFAULT, mp || {}, TEAM_WORKER_OFF); P.khataAdd = !mp || mp.collect !== false; return P; };
const teamOwner = () => teamOn() && Team.st.role === 'owner';
const teamWorker = () => teamOn() && Team.st.role === 'worker';
function teamConfig() {
  if (settings.fbConfig) { try { const c = typeof settings.fbConfig === 'string' ? JSON.parse(settings.fbConfig) : settings.fbConfig; if (c && c.projectId && c.apiKey) return c; } catch (e) {} }
  return FB_CONFIG && FB_CONFIG.projectId ? FB_CONFIG : null;
}

/* ---------------- stable hash (key order does not matter, _t ignored) ---------------- */
function tStable(v) {
  if (v === null || typeof v !== 'object') return v === undefined ? 'u' : JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(tStable).join(',') + ']';
  return '{' + Object.keys(v).filter(k => k !== '_t' && v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + tStable(v[k])).join(',') + '}';
}
function tHash(v) { const s = tStable(v); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + s.length.toString(36); }
const tClean = o => JSON.parse(JSON.stringify(o));                         // no undefined, no functions
const tShard = date => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || ''); if (!m) return 'e_0000_00_a'; const d = +m[3]; return `e_${m[1]}_${m[2]}_${d <= 10 ? 'a' : d <= 20 ? 'b' : 'c'}`; };

/* ---------------- Firebase adapter (tests swap this for an in-memory one) ---------------- */
const FBAdapter = {
  async load() {
    if (window.FB) return;
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'fb.js'; s.onload = res; s.onerror = () => rej(new Error('sdk')); document.head.appendChild(s); });
  },
  async init(cfg) {
    await this.load();
    const F = window.FB; const app = F.initializeApp(cfg, 'team');
    let auth; try { auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence] }); } catch (e) { auth = F.getAuth(app); }
    let db; try { db = F.initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: F.persistentLocalCache({ tabManager: F.persistentSingleTabManager() }) }); }
    catch (e) { db = F.initializeFirestore(app, { ignoreUndefinedProperties: true }); }
    this.F = F; this.db = db; this.auth = auth;
    const uid = await new Promise((res, rej) => {
      const off = F.onAuthStateChanged(auth, u => { if (u) { off(); res(u.uid); } }, rej);
      if (!auth.currentUser) F.signInAnonymously(auth).catch(e => { off(); rej(e); });
    });
    return uid;
  },
  r(path) { const p = path.split('/'); return p.length % 2 ? this.F.collection(this.db, path) : this.F.doc(this.db, path); },
  async get(path) { const s = await this.F.getDoc(this.r(path)); return s.exists() ? s.data() : null; },
  del: () => ({ __del: 1 }),
  fix(v) { if (v && v.__del) return this.F.deleteField(); if (v && typeof v === 'object' && !Array.isArray(v)) { const o = {}; for (const k in v) o[k] = this.fix(v[k]); return o; } return v; },
  async batch(ops) {
    for (let i = 0; i < ops.length; i += 400) {
      const b = this.F.writeBatch(this.db);
      for (const op of ops.slice(i, i + 400)) {
        if (op.t === 'del') b.delete(this.r(op.path));
        else if (op.fields) b.set(this.r(op.path), this.fix(op.data), { mergeFields: op.fields });
        else b.set(this.r(op.path), this.fix(op.data), op.merge ? { merge: true } : undefined);
      }
      await b.commit();
    }
  },
  watch(path, cb, err, where) {
    const isCol = path.split('/').length % 2 === 1;
    const ref = where ? this.F.query(this.r(path), this.F.where(where[0], where[1], where[2])) : this.r(path);
    return this.F.onSnapshot(ref, { includeMetadataChanges: true }, snap => {
      if (isCol) cb(snap.docChanges().map(c => ({ id: c.doc.id, data: c.type === 'removed' ? null : c.doc.data() })), snap.metadata);
      else cb(snap.exists() ? snap.data() : null, snap.metadata);
    }, err);
  }
};

/* ---------------- state on this phone ---------------- */
async function teamLoadState() {
  const s = await Store.get('team_state');
  Team.st = s && s.shop ? s : null;
  Team.pushed = (await Store.get('team_pushed')) || teamEmptyPushed();
}
const teamEmptyPushed = () => ({ p: {}, r: {}, e: {}, n: {}, f: {}, c: '', x: '' });
let teamPushSave = null;
function teamSavePushed() { clearTimeout(teamPushSave); teamPushSave = setTimeout(() => Store.set('team_pushed', Team.pushed), 400); }
const teamSaveState = () => Store.set('team_state', Team.st);
function teamSetStatus(s, err) { Team.status = s; Team.err = err || ''; const b = $('#teamDot'); if (b) b.className = 'team-dot ' + s; teamRefreshPage(); }
function teamRefreshPage() { $$('#pages .page[data-page="team"]').forEach(pg => renderPage(pg, 'team', true)); }

/* ---------------- start / connect ---------------- */
async function teamStart() {
  await teamLoadState();
  if (!teamOn()) return;
  teamApplyLocalRole();
  teamConnect();
}
async function teamConnect() {
  const cfg = teamConfig(); if (!cfg) { teamSetStatus('err', 'Server set nahi hai'); return false; }
  if (Team.api && Team.uid) return true;
  teamSetStatus('connecting');
  try {
    Team.api = Team.api || (window.TeamTestAdapter || FBAdapter);
    Team.uid = await Team.api.init(cfg);
  } catch (e) { console.error(e); Team.api = null; teamSetStatus('offline', navigator.onLine ? 'Server se jud nahi paaye' : 'Internet nahi hai'); setTimeout(() => { if (teamOn()) teamConnect(); }, 30000); return false; }
  if (teamOn()) {
    if (Team.st.uid && Team.st.uid !== Team.uid) { teamSetStatus('err', 'Login badal gaya – dobara code se judein'); return false; }
    teamListen();
  }
  return true;
}
function teamStop() { Team.unsubs.forEach(u => { try { u(); } catch (e) {} }); Team.unsubs = []; }
function teamListen() {
  teamStop();
  const S = 'shops/' + Team.st.shop; const api = Team.api;
  let got = 0; const need = 4; const firstDone = () => { if (++got === need) { Team.lastSync = Date.now(); teamSetStatus('ok'); if (Team.firstSync) { Team.firstSync(); Team.firstSync = null; } teamPushSoon(50); } };
  const once = () => { let d = false; return () => { if (!d) { d = true; firstDone(); } }; };
  const meErr = e => { console.error(e); teamSetStatus('err', 'Permission nahi – shayad owner ne hata diya'); };
  const o1 = once(), o2 = once(), o3 = once(), o4 = once();
  Team.unsubs.push(api.watch(`${S}/members/${Team.uid}`, d => { teamOnMember(d); o1(); }, meErr));
  Team.unsubs.push(api.watch(S, d => { Team.shop = d; if (d && d.name && Team.st.shopName !== d.name) { Team.st.shopName = d.name; teamSaveState(); } teamApplyLocalRole(); if (Team.notesIn) q(() => teamWorkerCleanup()); o2(); }, meErr));
  const q = fn => { Team.q = (Team.q || Promise.resolve()).then(fn).catch(e => console.error(e)); };   // one change at a time, in order
  if (teamWorker()) {
    // a worker phone gets only: its OWN notes, and the list of khata names (for suggestions) – nothing of the owner or other workers
    let firstNotes = true;
    Team.khataLive = teamWorkerPerms((Team.member || Team.st.member || {}).perms).khataView !== false;
    if (Team.khataLive) Team.unsubs.push(api.watch(`${S}/kh`, (ch, meta) => q(async () => { await teamOnKhata(ch); teamMeta(meta); o3(); }), meErr));
    else Team.unsubs.push(api.watch(`${S}/kh/meta`, (d, meta) => q(async () => { await teamOnKhata([{ id: 'meta', data: d }]); teamMeta(meta); o3(); }), meErr));
    Team.unsubs.push(api.watch(`${S}/notes`, (ch, meta) => q(async () => { await teamOnNotes(ch); if (firstNotes && (!meta || !meta.fromCache)) { firstNotes = false; Team.notesIn = true; await teamWorkerCleanup(); } teamMeta(meta); o4(); }), meErr, ['own', '==', Team.uid]));
  } else {
    let firstNotes = true;
    Team.unsubs.push(api.watch(`${S}/app`, ch => q(() => teamOnApp(ch)), () => {}));
    Team.unsubs.push(api.watch(`${S}/kh`, (ch, meta) => q(async () => { await teamOnKhata(ch); teamMeta(meta); o3(); }), meErr));
    Team.unsubs.push(api.watch(`${S}/notes`, (ch, meta) => q(async () => { await teamOnNotes(ch); if (firstNotes && (!meta || !meta.fromCache)) { firstNotes = false; teamOwnerMigrate(ch); } teamMeta(meta); o4(); }), meErr));
  }
  if (teamOwner()) {
    Team.unsubs.push(api.watch(`${S}/members`, ch => { for (const c of ch) { Team.members = Team.members.filter(m => m.uid !== c.id); if (c.data) Team.members.push(Object.assign({ uid: c.id }, c.data)); } teamRefreshPage(); }, () => {}));
    Team.unsubs.push(api.watch('shops/' + Team.st.shop + '/codes', ch => { for (const c of ch) { Team.invites = Team.invites.filter(m => m.code !== c.id); if (c.data) Team.invites.push(Object.assign({ code: c.id }, c.data)); } teamRefreshPage(); }, () => {}));
  }
  teamSeen();
}
function teamMeta(meta) { if (!meta) return; Team.pending = meta.hasPendingWrites ? 1 : 0; if (!meta.fromCache) Team.lastSync = Date.now(); const s = Team.status; if (s === 'ok' || s === 'offline') teamSetStatus(meta.fromCache && !navigator.onLine ? 'offline' : 'ok'); }
async function teamSeen() {
  if (!Team.api || !teamOn()) return; const last = +LS.get('cnf_tseen', '0') || 0; if (Date.now() - last < 10 * 60000) return; LS.set('cnf_tseen', String(Date.now()));
  try { await Team.api.batch([{ path: `shops/${Team.st.shop}/members/${Team.uid}`, data: { lastSeen: Date.now(), device: navigator.userAgent.slice(0, 80) }, fields: ['lastSeen', 'device'] }]); } catch (e) {}
}

/* the role decides what this phone may do: a worker phone is always in worker mode with the owner's switches */
function teamApplyLocalRole() {
  if (!teamOn()) return;
  if (teamWorker()) {
    const m = Team.member || Team.st.member || {};
    const perms = teamWorkerPerms(m.perms);
    const sh = Team.shop || {};
    const ch = settings.workerOn !== true || JSON.stringify(settings.workerPerms) !== JSON.stringify(perms) || settings.workerName !== (m.name || Team.st.name) || (sh.ownerHash && settings.ownerHash !== sh.ownerHash);
    if (ch) {
      settings.workerOn = true; settings.workerPerms = perms; settings.khataMarks = false; settings.workerName = m.name || Team.st.name || 'Worker';
      if (sh.ownerHash) { settings.ownerHash = sh.ownerHash; settings.ownerSalt = sh.ownerSalt || ''; settings.ownerRec = sh.ownerRec || ''; }
      const sawKhata = Team.khataLive; Team.khataLive = perms.khataView !== false;
      if (!Team.khataLive && KH.data) { KH.data.entries = []; Team.pushed.e = {}; teamSavePushed(); khSave(); }   // not allowed any more → gone from this phone
      persistSettings(); try { applyWorker(); snapshotProtected(); } catch (e) {}   // new switches apply to the open note at once
      if (sawKhata !== undefined && sawKhata !== Team.khataLive && Team.uid) setTimeout(teamListen, 50);
    }
  }
}
function teamOnMember(d) {
  Team.member = d;
  if (!d || d.active === false) {
    if (teamOn() && Team.status !== 'connecting') { toast('Is phone ko team se hata diya gaya hai', 6000); teamLeaveLocal(true); }
    return;
  }
  Team.st.member = { name: d.name, perms: d.perms, role: d.role }; teamSaveState();
  if (d.role && d.role !== Team.st.role) { Team.st.role = d.role; teamSaveState(); }
  teamApplyLocalRole(); teamRefreshPage();
}

/* ---------------- incoming: khata ---------------- */
function teamTakeRemote(remote, loc, pushedHash) {
  // newest wins; a local change not yet sent wins only when it is newer
  if (!loc) return true;
  const locDirty = tHash(loc) !== pushedHash;
  if (!locDirty) return true;
  const lt = loc._t || Date.parse(loc.updatedAt || loc.createdAt || 0) || 0;
  return (remote._t || 0) >= lt;
}
async function teamOnKhata(changes) {
  await khLoad(); const D = KH.data; const P = Team.pushed; let touched = false;
  for (const c of changes) {
    const d = c.data; if (!d) continue;
    if (c.id === 'meta') {
      for (const [id, r] of Object.entries(d.p || {})) {
        const h = tHash(r); if (P.p[id] === h) continue;
        const i = D.parties.findIndex(x => x.id === id); const loc = i >= 0 ? D.parties[i] : null;
        if (!teamTakeRemote(r, loc, P.p[id])) { P.p[id] = h; continue; }
        if (r._del) { if (i >= 0) D.parties.splice(i, 1); } else { const o = tClean(r); if (i >= 0) D.parties[i] = o; else D.parties.push(o); }
        P.p[id] = h; touched = true;
      }
      for (const [id, r] of Object.entries(d.r || {})) {
        const h = tHash(r); if (P.r[id] === h) continue;
        const i = D.reasons.findIndex(x => x.id === id); const loc = i >= 0 ? D.reasons[i] : null;
        if (!teamTakeRemote(r, loc, P.r[id])) { P.r[id] = h; continue; }
        if (r._del) { if (i >= 0) D.reasons.splice(i, 1); } else { const o = tClean(r); if (i >= 0) D.reasons[i] = o; else D.reasons.push(o); }
        P.r[id] = h; touched = true;
      }
      if (d.c && tHash(d.c) !== P.c) {
        P.c = tHash(d.c);
        if (!teamOwner()) { let ch = false; for (const k of TEAM_SET_KEYS) if (k in d.c && settings[k] !== d.c[k]) { settings[k] = d.c[k]; ch = true; } if (ch) persistSettings(); }
      }
      if (d.x && tHash(d.x) !== P.x) { P.x = tHash(d.x); if (d.x.resetAt && d.x.resetAt !== D.resetAt) { D.resetAt = d.x.resetAt; D.lastPub = null; touched = true; } }
      continue;
    }
    if (!/^e_/.test(c.id)) continue;
    const byId = new Map(D.entries.map((e, i) => [e.id, i]));
    for (const [id, r] of Object.entries(d.e || {})) {
      const h = tHash(r); const pe = P.e[id]; if (pe && pe[0] === h) continue;
      const i = byId.has(id) ? byId.get(id) : -1; const loc = i >= 0 ? D.entries[i] : null;
      if (!teamTakeRemote(r, loc, pe && pe[0])) { P.e[id] = [h, c.id]; continue; }
      if (r._del) { if (i >= 0) { D.entries.splice(i, 1); byId.clear(); D.entries.forEach((e, j) => byId.set(e.id, j)); } }
      else { const o = tClean(r); if (i >= 0) D.entries[i] = o; else { byId.set(id, D.entries.length); D.entries.push(o); } }
      P.e[id] = [h, c.id]; touched = true;
    }
  }
  teamSavePushed();
  if (touched) { Team.applying++; try { await khSave(); } finally { Team.applying--; } }
}
function teamOnApp(changes) {
  for (const c of changes) {
    if (c.id !== 'meta' || !c.data) continue; let touched = false; const P = Team.pushed;
    for (const [id, r] of Object.entries(c.data.f || {})) {
      const h = tHash(r); if (P.f[id] === h) continue;
      const i = state.folders.findIndex(x => x.id === id); const loc = i >= 0 ? state.folders[i] : null;
      if (!teamTakeRemote(r, loc, P.f[id])) { P.f[id] = h; continue; }
      if (r._del) { if (i >= 0) state.folders.splice(i, 1); } else { const o = tClean(r); if (i >= 0) state.folders[i] = o; else state.folders.push(o); }
      P.f[id] = h; touched = true;
    }
    teamSavePushed();
    if (touched) { Team.applying++; saveFolders().finally(() => Team.applying--); renderFileList(); }
  }
}

/* ---------------- incoming: notes ---------------- */
const teamSheetObj = sh => ({ name: sh.name, color: sh.color || '', text: (sh.rows || []).map(r => (r && r.text) || '').join('\n'), total: sh.totalSettings || null, khata: sh.khata || null });
const teamSheetNorm = r => r._del ? { _del: 1 } : { name: r.name || '', color: r.color || '', text: String(r.text || ''), total: r.total || null, khata: r.khata || null };   // what the hash is taken of (not who / when)
const teamNoteMeta = (rec, m) => ({ title: rec.title || '', folder: rec.folder || '', pinned: !!(m ? m.pinned : rec.pinned), createdAt: rec.createdAt || '', order: (rec.sheets || []).map(s => s.id), deletedAt: (m && m.deletedAt) || null });
function teamTyping(id) { return id === state.fileId && (state.dirty || saveTimer || (document.activeElement === ED && Date.now() - (state.lastInput || 0) < 4000)); }
async function teamOnNotes(changes) {
  if (teamOwner()) await khLoad();
  const P = Team.pushed; let listChanged = false;
  for (const c of changes) {
    const id = c.id; const pn = P.n[id] || (P.n[id] = { m: '', s: {} });
    if (!c.data) {                                                    // deleted for good on another phone
      if (pn.gone) continue; pn.gone = 1;
      state.files = state.files.filter(f => f.id !== id); state.trash = state.trash.filter(f => f.id !== id);
      Team.applying++; try { await Store.remove(id); await saveTrash(); await saveFileList(); } finally { Team.applying--; }
      if (state.fileId === id) await teamOpenSomething();
      continue;
    }
    const d = c.data; const m = d.m || {}; const sheets = d.s || {};
    let rec = await Store.get(id); const meta = state.files.find(f => f.id === id) || state.trash.find(f => f.id === id);
    const isNew = !rec;
    rec = rec || { id, title: m.title || '', folder: m.folder || '', createdAt: m.createdAt || '', sheets: [] };   // never invent a date here: every phone must compute the same
    let changed = isNew, deferred = false, rewrote = 0, maxT = 0; const merged = [];
    // tabs
    const locSheets = Array.isArray(rec.sheets) && rec.sheets.length ? rec.sheets : (rec.rows ? [{ id: 'sh_1', name: 'Sheet 1', rows: rec.rows, totalSettings: rec.totalSettings }] : []);
    const byId = new Map(locSheets.map(s => [s.id, s]));
    for (const [sid, r] of Object.entries(sheets)) {
      const h = tHash(teamSheetNorm(r)); if (pn.s[sid] === h) continue;
      const loc = byId.get(sid); const locObj = loc ? teamSheetObj(loc) : null;
      const locDirty = loc && tHash(teamSheetNorm(locObj)) !== pn.s[sid];
      let text = String(r.text || '');
      if (locDirty && !r._del) {
        // both phones changed this tab: keep every line of both (3-way merge on lines), never throw one side away
        if (teamTyping(id)) { teamDefer(c); deferred = true; break; }
        const base = (pn.b || {})[sid]; text = teamMerge3(base == null ? '' : base, locObj.text, text);
        if (text !== locObj.text && text !== String(r.text || '')) merged.push(r.by || 'Doosre phone');
      } else if (locDirty && r._del) { pn.s[sid] = h; continue; }          // tab deleted there, changed here → keep it here
      // the other phone cleared this tab and wrote a new one → the old published entries stay as they are (owner phone)
      if (loc && !r._del && teamOwner()) { const det = khDetectRewrite(id, sid, locObj.text, text); if (det) { rewrote += det.list.length; } }
      if (r._del) byId.delete(sid);
      else byId.set(sid, { id: sid, name: r.name || 'Sheet', color: r.color || '', rows: text.split('\n').map((t, i) => ({ id: 'row_' + (i + 1), text: t })), totalSettings: r.total || null, khata: r.khata || undefined });
      pn.s[sid] = h; (pn.b = pn.b || {})[sid] = String(r.text || ''); changed = true; maxT = Math.max(maxT, r._t || Date.now());
    }
    if (deferred) continue;
    if (rewrote) { await khSave(); }
    if (merged.length) toast(`${merged[0]} ne bhi isi tab mein likha tha – dono ki saari lines rakh li gayi hain`, 6000);
    if (d.own && (rec.own !== d.own || rec.ownName !== d.ownName)) { rec.own = d.own; rec.ownName = d.ownName || ''; pn.o = d.own; changed = true; }
    const mh = tHash(m); let metaCh = false;
    if (pn.m !== mh) {
      const locM = teamNoteMeta(rec, meta);
      if (isNew || tHash(locM) === pn.m || (m._t || 0) >= (Date.parse(rec.updatedAt) || 0)) { metaCh = true; changed = true; }
      pn.m = mh;
    }
    if (!changed) continue;
    const order = metaCh && Array.isArray(m.order) ? m.order : locSheets.map(s => s.id);
    const out = order.filter(s => byId.has(s)).map(s => byId.get(s)); for (const [s, v] of byId) if (!order.includes(s)) out.push(v);
    if (!out.length) continue;
    rec.sheets = out; rec.rows = out[0].rows; rec.totalSettings = out[0].totalSettings;
    if (metaCh) { rec.title = m.title || ''; rec.folder = m.folder || ''; rec.pinned = !!m.pinned; if (m.createdAt) rec.createdAt = m.createdAt; }
    rec.updatedAt = new Date(Math.max(maxT, metaCh ? (m._t || 0) : 0) || Date.now()).toISOString();
    Team.applying++;
    try {
      await Store.set(id, rec);
      const mm = metaOf(Object.assign({}, rec, { lines: out.reduce((a, s) => a + s.rows.filter(r => r.text.trim()).length, 0), tabs: out.length }));
      state.files = state.files.filter(f => f.id !== id); state.trash = state.trash.filter(f => f.id !== id);
      if (metaCh && m.deletedAt) { mm.deletedAt = m.deletedAt; state.trash.unshift(mm); } else state.files.unshift(mm);
      listChanged = true;
    } finally { Team.applying--; }
    if (id === state.fileId) {
      if (metaCh && m.deletedAt) await teamOpenSomething();
      else teamReloadOpen(rec);
    }
  }
  teamSavePushed();
  if (listChanged) { Team.applying++; try { await saveTrash(); await saveFileList(); } finally { Team.applying--; } }
  if (!state.fileId && state.files.length) await teamOpenSomething();
}
/* line merge: start from this phone's text, drop the lines the other phone deleted, add the lines it wrote
   (after the same line they followed there).  A line both phones wrote the same way is kept once. */
function teamMerge3(base, mine, theirs) {
  const B = base.split('\n'), A = mine.split('\n'), C = theirs.split('\n');
  const cnt = arr => { const m = new Map(); for (const l of arr) m.set(l, (m.get(l) || 0) + 1); return m; };
  const mb = cnt(B), ma = cnt(A), mc = cnt(C);
  const out = A.slice();
  for (const [l, n] of mb) {                                    // their deletions (only if this phone still has the old line)
    const d = n - (mc.get(l) || 0); if (d <= 0) continue;
    const a = ma.get(l) || 0; let rm = a - Math.max(mc.get(l) || 0, a - d);  // never delete more than they did
    for (let i = out.length - 1; i >= 0 && rm > 0; i--) if (out[i] === l) { out.splice(i, 1); rm--; }
  }
  const left = new Map(mb); const aExtra = new Map(); for (const [l, n] of ma) { const e = n - (mb.get(l) || 0); if (e > 0) aExtra.set(l, e); }
  C.forEach((l, i) => {
    const n = left.get(l) || 0; if (n > 0) { left.set(l, n - 1); return; }   // was there before
    const e = aExtra.get(l) || 0; if (e > 0) { aExtra.set(l, e - 1); return; } // this phone wrote the same line too
    let pos = -2; for (let j = i - 1; j >= 0 && pos === -2; j--) { if (!C[j].trim()) continue; const k = out.lastIndexOf(C[j]); if (k >= 0) pos = k; }
    if (pos === -2) pos = i === 0 ? -1 : out.length - 1;
    if (pos === out.length - 1 && out.length && out[out.length - 1] === '') pos = out.length - 2;   // stay above the empty last line
    out.splice(pos + 1, 0, l);
  });
  return out.join('\n');
}
const teamLater = new Map();
function teamDefer(c) {                                              // typing right now – merge a moment later
  teamLater.set(c.id, c);
  clearTimeout(teamDefer.t); teamDefer.t = setTimeout(function again() {
    if ([...teamLater.keys()].some(teamTyping)) { teamDefer.t = setTimeout(again, 1500); return; }
    const list = [...teamLater.values()]; teamLater.clear();
    Team.q = (Team.q || Promise.resolve()).then(() => teamOnNotes(list)).catch(e => console.error(e));
  }, 1500);
}
function teamReloadOpen(rec) {
  if (teamTyping(rec.id)) return;                                   // typing right now – this phone's text is sent next
  const cur = state.sheets[state.sheetIdx]; const curId = cur && cur.id;
  const sel = [ED.selectionStart, ED.selectionEnd];
  state.loading = true;
  state.title = rec.title || ''; state.folder = rec.folder || ''; setTitle(state.title);
  state.sheets = sheetsFromRecord(rec);
  let idx = state.sheets.findIndex(s => s.id === curId); if (idx < 0) idx = Math.min(state.sheetIdx, state.sheets.length - 1);
  showSheet(Math.max(0, idx));
  try { if (document.activeElement === ED) ED.setSelectionRange(Math.min(sel[0], ED.value.length), Math.min(sel[1], ED.value.length)); } catch (e) {}
  state.loading = false; state.dirty = false;
  if (typeof renderTabs === 'function') renderTabs();
}
async function teamOpenSomething() {
  const f = state.files[0];
  if (f) { await openFile(f.id); } else { await createFile(''); }
}

/* ---------------- outgoing ---------------- */
function teamPushSoon(ms = 1200) { if (!teamOn()) return; clearTimeout(Team.timer); Team.timer = setTimeout(teamPush, ms); }
function teamNoteChanged(id) { if (!teamOn()) return; Team.dirty.notes.add(id); teamPushSoon(); }
let teamPushing = null;
async function teamPush() {
  if (!teamOn() || !Team.api || !Team.uid || Team.status === 'err') return;
  if (teamPushing) { teamPushSoon(800); return; }
  teamPushing = (async () => {
    const ops = []; const now = Date.now(); const S = 'shops/' + Team.st.shop; let P = Team.pushed; const later = [];
    const W = teamWorker();
    // khata (owner phones only – a worker never writes the khata)
    await khLoad(); const D = W ? { parties: [], reasons: [], entries: [] } : KH.data;
    const P0 = P; if (W) P = { p: {}, r: {}, e: {}, f: {}, n: P0.n, c: P0.c, x: P0.x };
    const meta = { p: {}, r: {} }; const mf = [];
    const seenP = new Set();
    for (const p of D.parties) { seenP.add(p.id); const h = tHash(p); if (P.p[p.id] !== h) { p._t = now; meta.p[p.id] = tClean(p); mf.push('p.' + p.id); later.push(() => { P.p[p.id] = h; }); } }
    for (const id of Object.keys(P.p)) if (!seenP.has(id) && P.p[id] !== 'del') { meta.p[id] = { _del: 1, _t: now }; mf.push('p.' + id); later.push(() => { P.p[id] = tHash({ _del: 1 }); }); }
    const seenR = new Set();
    for (const r of D.reasons) { seenR.add(r.id); const h = tHash(r); if (P.r[r.id] !== h) { r._t = now; meta.r[r.id] = tClean(r); mf.push('r.' + r.id); later.push(() => { P.r[r.id] = h; }); } }
    for (const id of Object.keys(P.r)) if (!seenR.has(id)) { const dh = tHash({ _del: 1 }); if (P.r[id] === dh) continue; meta.r[id] = { _del: 1, _t: now }; mf.push('r.' + id); later.push(() => { P.r[id] = dh; }); }
    if (teamOwner()) { const c = {}; for (const k of TEAM_SET_KEYS) if (settings[k] !== undefined) c[k] = settings[k]; const h = tHash(c); if (h !== P.c) { meta.c = c; mf.push('c'); later.push(() => { P.c = h; }); } }
    if (D.resetAt) { const x = { resetAt: D.resetAt }; const h = tHash(x); if (h !== P.x) { meta.x = x; mf.push('x'); later.push(() => { P.x = h; }); } }
    if (mf.length) ops.push({ path: `${S}/kh/meta`, data: meta, fields: mf });
    if (teamOwner() && Team.shop && (Team.shop.ownerHash || '') !== (settings.ownerHash || '')) ops.push({ path: S, data: { ownerHash: settings.ownerHash || '', ownerSalt: settings.ownerSalt || '', ownerRec: settings.ownerRec || '' }, fields: ['ownerHash', 'ownerSalt', 'ownerRec'] });   // owner PIN works on every worker phone
    const shards = new Map(); const sh = k => { let o = shards.get(k); if (!o) shards.set(k, o = { data: { e: {} }, fields: [] }); return o; };
    const seenE = new Set();
    for (const e of D.entries) {
      seenE.add(e.id); const h = tHash(e); const pe = P.e[e.id]; if (pe && pe[0] === h) continue;
      const k = tShard(e.date); e._t = now; const o = sh(k); o.data.e[e.id] = tClean(e); o.fields.push('e.' + e.id);
      if (pe && pe[1] && pe[1] !== k) { const q = sh(pe[1]); q.data.e[e.id] = Team.api.del(); q.fields.push('e.' + e.id); }
      later.push(() => { P.e[e.id] = [h, k]; });
    }
    const dh = tHash({ _del: 1 });
    for (const [id, pe] of Object.entries(P.e)) if (!seenE.has(id) && pe[0] !== dh) { const o = sh(pe[1] || 'e_0000_00_a'); o.data.e[id] = { _del: 1, _t: now }; o.fields.push('e.' + id); later.push(() => { P.e[id] = [dh, pe[1]]; }); }
    for (const [k, o] of shards) ops.push({ path: `${S}/kh/${k}`, data: o.data, fields: o.fields });
    // folders
    const fm = { f: {} }, ff = []; const seenF = new Set();
    for (const f of (W ? [] : state.folders)) { seenF.add(f.id); const h = tHash(f); if (P.f[f.id] !== h) { f._t = now; fm.f[f.id] = tClean(f); ff.push('f.' + f.id); later.push(() => { P.f[f.id] = h; }); } }
    for (const id of (W ? [] : Object.keys(P.f))) if (!seenF.has(id) && P.f[id] !== dh) { fm.f[id] = { _del: 1, _t: now }; ff.push('f.' + id); later.push(() => { P.f[id] = dh; }); }
    if (ff.length) ops.push({ path: `${S}/app/meta`, data: fm, fields: ff });
    // notes: the changed ones (or all of them the first time)
    const ids = Team.dirty.notes.size ? [...Team.dirty.notes] : [];
    Team.dirty.notes.clear();
    if (!Team.st.notesSent) { for (const f of state.files) ids.push(f.id); for (const f of state.trash) ids.push(f.id); }
    for (const id of new Set(ids)) {
      const rec = await Store.get(id);
      const pn = P.n[id] || { m: '', s: {} };
      if (!rec) { if (pn.m && !pn.gone) { ops.push({ t: 'del', path: `${S}/notes/${id}` }); later.push(() => { P.n[id] = { m: '', s: {}, gone: 1 }; }); } continue; }
      const metaF = state.files.find(f => f.id === id) || state.trash.find(f => f.id === id);
      if (!rec.own) { rec.own = Team.uid; rec.ownName = Team.st.name || (teamOwner() ? 'Owner' : 'Worker'); Team.applying++; try { await Store.set(id, rec); } finally { Team.applying--; } if (metaF) { metaF.own = rec.own; metaF.ownName = rec.ownName; } }
      if (W && rec.own !== Team.uid) continue;                       // never send someone else's note from a worker phone
      if (!pn.m && !((rec.sheets && rec.sheets.length) ? rec.sheets : [{ rows: rec.rows || [] }]).some(sh => (sh.rows || []).some(r => r && String(r.text || '').trim()))) { Team.dirty.notes.add(id); continue; }   // empty new note: sent once something is written
      const m = teamNoteMeta(rec, metaF); const data = { s: {} }; const fields = [];
      if (pn.o !== rec.own) { data.own = rec.own; data.ownName = rec.ownName || ''; fields.push('own', 'ownName'); }
      const mh = tHash(m); if (pn.m !== mh) { m._t = now; data.m = m; fields.push('m'); }
      const locSheets = Array.isArray(rec.sheets) && rec.sheets.length ? rec.sheets : [{ id: 'sh_1', name: 'Sheet 1', rows: rec.rows || [], totalSettings: rec.totalSettings }];
      const hs = {}; const bs = {};
      for (const s of locSheets) {
        const o = teamSheetObj(s); const h = tHash(teamSheetNorm(o)); hs[s.id] = h; bs[s.id] = o.text;
        if (pn.s[s.id] === h) continue;
        if (o.text.length > 700000) { toast('⚠ Note "' + (rec.title || 'Untitled') + '" bahut bada hai – team mein nahi gaya'); continue; }
        o._t = now; o.by = Team.st.name || ''; data.s[s.id] = tClean(o); fields.push('s.' + s.id);
      }
      for (const sid of Object.keys(pn.s)) if (!hs[sid]) { if (pn.s[sid] !== dh) { data.s[sid] = { _del: 1, _t: now }; fields.push('s.' + sid); } hs[sid] = dh; }
      if (!fields.length) continue;
      ops.push({ path: `${S}/notes/${id}`, data, fields });
      later.push(() => { P.n[id] = { m: mh, s: Object.assign({}, pn.s, hs), b: Object.assign({}, pn.b || {}, bs), del: pn.del, o: rec.own }; });
    }
    if (!ops.length) { if (!Team.st.notesSent) { Team.st.notesSent = true; teamSaveState(); } return; }
    teamSetStatus(Team.status === 'ok' ? 'sync' : Team.status);
    try {
      await Team.api.batch(ops);
      later.forEach(f => f());
      if (!Team.st.notesSent) { Team.st.notesSent = true; teamSaveState(); }
      teamSavePushed(); Team.lastSync = Date.now(); teamSetStatus('ok');
    } catch (e) {
      console.error(e);
      ids.forEach(id => Team.dirty.notes.add(id));
      const perm = /permission|PERMISSION/.test(String(e && (e.code || e.message)));
      teamSetStatus(perm ? 'err' : 'offline', perm ? 'Server ne mana kiya (permission)' : 'Sync nahi hua – thodi der mein phir');
      if (!perm) teamPushSoon(20000);
    }
  })();
  try { await teamPushing; } finally { teamPushing = null; }
}

/* hooks: every local save of a note / folders / trash / khata tells the team */
(function teamHooks() {
  const set = Store.set.bind(Store), rem = Store.remove.bind(Store);
  Store.set = async (k, v) => {
    const r = await set(k, v);
    if (teamOn()) {                     // what came from the cloud is already marked as sent, so this finds nothing new for it
      if (k === 'khata') teamPushSoon();
      else if (k === 'folders') teamPushSoon();
      else if (k === 'trash' || k === 'filesList') { for (const f of [...state.trash, ...state.files]) { const pn = Team.pushed.n[f.id]; const m = f.deletedAt || null; if (!pn || pn.del !== m) { (Team.pushed.n[f.id] = pn || { m: '', s: {} }).del = m; Team.dirty.notes.add(f.id); } } teamPushSoon(); }
      else if (v && typeof v === 'object' && v.id === k && (v.sheets || v.rows)) teamNoteChanged(k);
    }
    return r;
  };
  Store.remove = async k => { const r = await rem(k); if (teamOn() && /^file_/.test(k)) teamNoteChanged(k); return r; };
})();
window.addEventListener('online', () => { Team.online = true; if (teamOn()) { if (!Team.uid) teamConnect(); else teamPushSoon(300); } });
window.addEventListener('offline', () => { Team.online = false; if (teamOn()) teamSetStatus('offline', 'Internet nahi hai – kaam chalta rahega, net aate hi sync'); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && teamOn()) { clearTimeout(Team.timer); teamPush(); } else if (teamOn()) teamSeen(); });

/* ---------------- codes ---------------- */
const TEAM_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function teamNewCode() { const a = new Uint8Array(8); crypto.getRandomValues(a); const s = [...a].map(x => TEAM_ABC[x % TEAM_ABC.length]).join(''); return s.slice(0, 4) + '-' + s.slice(4); }
const teamNormCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})(.{4}).*$/, '$1-$2');

/* owner: start the team with everything on this phone */
async function teamCreate(shopName) {
  if (!teamConfig()) { toast('Server (Firebase) set nahi hai'); return false; }
  Team.api = Team.api || (window.TeamTestAdapter || FBAdapter);
  if (!(await teamConnect())) { toast('Internet chahiye – pehli baar server se judna zaroori hai'); return false; }
  const shop = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const name = (shopName || settings.khataShop || 'Meri dukaan').trim();
  try {
    await Team.api.batch([{ path: `shops/${shop}`, data: { name, creator: Team.uid, createdAt: Date.now(), ownV: 2, ownerHash: settings.ownerHash || '', ownerSalt: settings.ownerSalt || '', ownerRec: settings.ownerRec || '' } }]);
    await Team.api.batch([{ path: `shops/${shop}/members/${Team.uid}`, data: { role: 'owner', name: 'Owner', active: true, joinedAt: Date.now(), perms: {} } }]);
  } catch (e) { console.error(e); toast('Team nahi bani: ' + (e.code || e.message || e)); return false; }
  Team.st = { shop, role: 'owner', uid: Team.uid, name: 'Owner', shopName: name, joinedAt: Date.now(), notesSent: false };
  Team.pushed = teamEmptyPushed(); await Store.set('team_pushed', Team.pushed); await teamSaveState();
  settings.workerOn = false; persistSettings();
  teamListen(); await teamPush();
  toast('✓ Team ban gayi – ab workers ke liye code banayein');
  return true;
}
/* owner: a code for one phone (worker, or the owner's own second phone) */
async function teamMakeCode(o) {
  const code = teamNewCode();
  const data = { shop: Team.st.shop, role: o.role || 'worker', name: o.name || 'Worker', perms: o.perms || {}, active: true, createdAt: Date.now(), by: Team.uid };
  await Team.api.batch([{ path: `invites/${code}`, data }, { path: `shops/${Team.st.shop}/codes/${code}`, data }]);
  return code;
}
async function teamCancelCode(code) { await Team.api.batch([{ t: 'del', path: `invites/${code}` }, { t: 'del', path: `shops/${Team.st.shop}/codes/${code}` }]); }
async function teamSetMember(uid, patch) { const f = Object.keys(patch); await Team.api.batch([{ path: `shops/${Team.st.shop}/members/${uid}`, data: patch, fields: f }]); }

/* any phone: join with a code.  This phone's own notes / khata are kept aside (can come back on leaving). */
async function teamJoin(codeIn) {
  const code = teamNormCode(codeIn); if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) { toast('Code galat hai – 8 akshar, jaise K7M2-QX9P'); return false; }
  if (!teamConfig()) { toast('Server (Firebase) set nahi hai'); return false; }
  Team.api = Team.api || (window.TeamTestAdapter || FBAdapter);
  if (!(await teamConnect())) { toast('Internet chahiye – judne ke liye'); return false; }
  let inv; try { inv = await Team.api.get('invites/' + code); } catch (e) { console.error(e); }
  if (!inv || !inv.active) { toast('Ye code kaam nahi kar raha – owner se naya code lein'); return false; }
  try {
    await Team.api.batch([{ path: `shops/${inv.shop}/members/${Team.uid}`, data: { role: inv.role, name: inv.name, perms: inv.perms || {}, code, active: true, joinedAt: Date.now() } }]);
    await Team.api.batch([{ path: `invites/${code}`, data: { active: false, usedBy: Team.uid, usedAt: Date.now() }, fields: ['active', 'usedBy', 'usedAt'] }]);
  } catch (e) { console.error(e); toast('Jud nahi paaye: ' + (e.code || e.message || e)); return false; }
  // keep this phone's own data aside, start empty, then the shop's data comes in
  await flushSave();
  const keep = { files: [], folders: state.folders, trash: state.trash, khata: KH.data || (await Store.get('khata')), at: Date.now(), settings: { workerOn: settings.workerOn, workerPerms: settings.workerPerms, workerName: settings.workerName } };
  for (const f of [...state.files, ...state.trash]) { const r = await Store.get(f.id); if (r) keep.files.push(r); }
  await Store.set('team_own_backup', keep);
  Team.applying++;
  try {
    for (const f of [...state.files, ...state.trash]) await Store.remove(f.id);
    state.files = []; state.trash = []; state.folders = []; await saveFileList(); await saveTrash(); await saveFolders();
    KH.data = khNormalize(null); await Store.set('khata', KH.data);
  } finally { Team.applying--; }
  Team.st = { shop: inv.shop, role: inv.role, uid: Team.uid, name: inv.name, joinedAt: Date.now(), notesSent: true, member: { name: inv.name, perms: inv.perms, role: inv.role } };
  Team.pushed = teamEmptyPushed(); await Store.set('team_pushed', Team.pushed); await teamSaveState();
  state.fileId = null;
  const first = new Promise(res => { Team.firstSync = res; setTimeout(res, 15000); });
  teamApplyLocalRole(); teamListen();
  await first;
  if (!state.fileId) await teamOpenSomething();
  khAfterChange();
  toast(`✓ "${Team.st.shopName || 'Team'}" se jud gaye`);
  return true;
}
/* this phone leaves (owner: the team stays in the cloud for the other phones) */
async function teamLeaveLocal(removed) {
  teamStop(); const wasWorker = teamWorker();
  Team.st = null; Team.member = null; Team.members = []; Team.invites = []; await Store.set('team_state', null); await Store.set('team_pushed', null);
  if (wasWorker) {
    const keep = await Store.get('team_own_backup');
    Team.applying++;
    try {
      for (const f of [...state.files, ...state.trash]) await Store.remove(f.id);
      state.files = []; state.trash = []; state.folders = [];
      if (keep) { for (const r of keep.files || []) await Store.set(r.id, r); state.files = (keep.files || []).filter(r => !(keep.trash || []).some(t => t.id === r.id)).map(metaOf); state.trash = keep.trash || []; state.folders = keep.folders || []; KH.data = khNormalize(keep.khata); }
      else KH.data = khNormalize(null);
      await saveFileList(); await saveTrash(); await saveFolders(); await Store.set('khata', KH.data);
      Object.assign(settings, keep && keep.settings ? keep.settings : { workerOn: false }); if (!keep || !keep.settings) settings.workerOn = false; persistSettings(); try { applyWorker(); } catch (e) {}
    } finally { Team.applying--; }
    state.fileId = null; await teamOpenSomething(); khAfterChange();
  }
  teamSetStatus('off'); if (!removed) toast('Ye phone team se hat gaya');
}

/* =====================================================================
   TEAM SCREENS
   ===================================================================== */
function teamPermEditor(perms) {
  const P = Object.assign({}, PERM_DEFAULT, perms || {}); if (P.collect === undefined) P.collect = true;
  const box = el('div', { class: 'tm-perms' });
  const draw = () => {
    box.replaceChildren(el('div', { class: 'w-acts' },
      el('button', { class: 'w-btn on', text: '✓ Sab chalu', onclick: () => { PERM_LIST.forEach(p => { P[p[0]] = true; }); P.collect = true; draw(); } }),
      el('button', { class: 'w-btn', text: '↺ Default', onclick: () => { Object.assign(P, PERM_DEFAULT); P.collect = true; draw(); } }),
      el('button', { class: 'w-btn off', text: '✕ Sab band', onclick: () => { PERM_LIST.forEach(p => { P[p[0]] = false; }); P.collect = false; draw(); } })));
    for (const [title, list0] of PERM_GROUPS) {
      const list = list0.filter(x => !(x[0] in TEAM_WORKER_OFF)).map(x => x[0] === 'khataAdd' ? ['collect', '💰', 'Vasooli / entry likhna', true, 'Uske "Vasooli" note mein jaati hai – khate mein aap publish karte ho'] : x); if (!list.length) continue;
      box.append(el('div', { class: 'p-section', text: title }));
      for (const [key, ic, label, , sub] of list) {
        const input = el('input', { type: 'checkbox', 'data-perm': key }); input.checked = !!P[key];
        input.addEventListener('change', () => { P[key] = input.checked; });
        box.append(el('label', { class: 'p-item' }, pIcon(ic), el('span', { class: 'p-txt' }, label, sub ? el('span', { class: 'p-sub', text: sub }) : null), el('span', { class: 'switch' }, input, el('span', { class: 'slider' }))));
      }
    }
  };
  draw();
  return { box, get: () => Object.assign({}, P) };
}
function teamCodeSheet(code, who, role) {
  const msg = `${APP.name} – ${Team.st.shopName || 'dukaan'} ki team mein judne ka code:\n\n${code}\n\nApp kholein → ⚙ Settings → Team / Multi-device → "Code se judein" → ye code daalein.`;
  let qr = null; try { qr = qrCanvas(code, 220); } catch (e) {}
  Sheet.show(el('div', { class: 'tm-code' },
    el('h3', { text: role === 'owner' ? '🔐 Aapke doosre phone ka code' : `🔑 ${who} ka code` }),
    el('p', { class: 'msg', text: 'Ye code sirf ek phone ke liye hai. Us phone mein: Settings → Team / Multi-device → "Code se judein".' }),
    el('div', { class: 'tm-big', id: 'teamCode', text: code }),
    qr ? el('div', { class: 'tm-qr' }, qr) : null,
    el('div', { class: 'sheet-actions' },
      el('button', { class: 'btn cancel', text: '📋 Copy', onclick: () => { copyText(code); toast('Code copy hua'); } }),
      el('button', { class: 'btn ok', text: '💬 WhatsApp', onclick: () => openLink('https://wa.me/?text=' + encodeURIComponent(msg)) }))));
}
async function teamNewMemberFlow(role) {
  if (!teamOwner()) return;
  if (role === 'owner') { const code = await teamMakeCode({ role: 'owner', name: 'Owner', perms: {} }); teamCodeSheet(code, 'Owner', 'owner'); return; }
  const name = el('input', { type: 'text', placeholder: 'Worker ka naam (jaise Ramu)', id: 'teamWName', autocomplete: 'off' });
  const ed = teamPermEditor(PERM_DEFAULT);
  Sheet.show(el('div', { class: 'tm-new' }, el('h3', { text: '👤 Naya worker jodein' }),
    el('label', { class: 'lbl', text: 'Naam' }), name,
    el('p', { class: 'msg', text: 'Worker apne notes likhta hai aur (aap chahein to) khata dekh kar vasooli likhta hai. Uska likha sab aapke phone par "👤 naam" ke neeche alag aata hai – khate mein sirf aap publish karte ho.' }), ed.box,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }),
      el('button', { class: 'btn ok', id: 'teamMakeCode', text: 'Code banayein', onclick: async ev => {
        const n = name.value.trim().slice(0, 30); if (!n) { toast('Naam likhein'); name.focus(); return; }
        ev.target.disabled = true;
        try { const code = await teamMakeCode({ role: 'worker', name: n, perms: ed.get() }); Sheet.onClose = null; Sheet.close(); setTimeout(() => teamCodeSheet(code, n, 'worker'), 260); }
        catch (e) { console.error(e); ev.target.disabled = false; toast('Code nahi bana: ' + (e.code || e.message || e)); }
      } }))));
  setTimeout(() => name.focus(), 300);
}
function teamMemberSheet(m) {
  const ed = m.role === 'worker' ? teamPermEditor(m.perms) : null;
  const name = el('input', { type: 'text', value: m.name || '', autocomplete: 'off' });
  Sheet.show(el('div', { class: 'tm-new' }, el('h3', { text: (m.role === 'owner' ? '🔐 ' : '👤 ') + (m.name || 'Worker') }),
    el('p', { class: 'msg', text: (m.role === 'owner' ? 'Owner phone' : 'Worker') + (m.lastSeen ? ' · aakhri baar ' + relTime(new Date(m.lastSeen).toISOString()) : '') + (m.uid === Team.uid ? ' · ye phone' : '') }),
    el('label', { class: 'lbl', text: 'Naam' }), name,
    ed ? ed.box : null,
    el('div', { class: 'sheet-actions' },
      m.uid !== Team.uid ? el('button', { class: 'btn danger', id: 'teamRemove', text: 'Hatayein', onclick: async () => {
        if (!(await dialogConfirm({ title: `${m.name || 'Worker'} ko hatayein?`, message: 'Us phone se dukaan ka data turant band ho jaayega. Uska apna purana data us phone par wapas aa jaayega.', okText: 'Hatayein', danger: true }))) return;
        try { await teamSetMember(m.uid, { active: false }); toast('Hata diya'); Sheet.close(); } catch (e) { toast('Nahi hua: ' + (e.code || e.message)); }
      } }) : null,
      el('button', { class: 'btn ok', id: 'teamSaveMember', text: 'Save', onclick: async () => {
        const patch = { name: name.value.trim().slice(0, 30) || m.name || 'Worker' }; if (ed) patch.perms = ed.get();
        try { await teamSetMember(m.uid, patch); toast('✓ Save hua – us phone par turant laagu'); Sheet.close(); } catch (e) { toast('Nahi hua: ' + (e.code || e.message)); }
      } }))));
}
function teamJoinSheet() {
  const inp = el('input', { type: 'text', id: 'teamJoinCode', placeholder: 'K7M2-QX9P', autocomplete: 'off', autocapitalize: 'characters', maxlength: 12, style: 'font-size:24px;letter-spacing:.12em;text-align:center;font-weight:700' });
  const go = el('button', { class: 'btn ok', id: 'teamJoinGo', text: 'Judein', onclick: async () => {
    if (!(await dialogConfirm({ title: 'Team se judein?', message: 'Is phone ke apne notes aur khata alag sambhaal kar rakh diye jaayenge (team chhodne par wapas aa jaayenge). Phone par dukaan ka data aa jaayega.', okText: 'Judein' }))) return;
    go.disabled = true; go.textContent = 'Jud rahe hain…';
    const ok = await teamJoin(inp.value); if (ok) { Sheet.onClose = null; Sheet.close(); closeAllPages(); } else { go.disabled = false; go.textContent = 'Judein'; }
  } });
  Sheet.show(el('div', {}, el('h3', { text: '🔑 Code se judein' }),
    el('p', { class: 'msg', text: 'Owner ne jo 8 akshar ka code diya hai wo daalein. Pehli baar internet chahiye, uske baad bina net ke bhi kaam chalega.' }),
    inp, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), go)));
  setTimeout(() => inp.focus(), 300);
}
function teamCreateSheet() {
  const inp = el('input', { type: 'text', id: 'teamShopName', value: settings.khataShop || '', placeholder: 'Dukaan ka naam', autocomplete: 'off' });
  const go = el('button', { class: 'btn ok', id: 'teamCreateGo', text: 'Team banayein', onclick: async () => {
    go.disabled = true; go.textContent = 'Ban rahi hai…';
    const ok = await teamCreate(inp.value); if (ok) { Sheet.onClose = null; Sheet.close(); teamRefreshPage(); } else { go.disabled = false; go.textContent = 'Team banayein'; }
  } });
  Sheet.show(el('div', {}, el('h3', { text: '👥 Team banayein' }),
    el('p', { class: 'msg', text: 'Is phone ke saare notes, tabs aur khata aapke server (Firebase) par chale jaayenge. Phir aap har kaam wale ke liye alag code aur alag permission bana sakte hain.' }),
    el('label', { class: 'lbl', text: 'Dukaan / team ka naam' }), inp,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), go)));
}
const TEAM_STATUS = { off: ['Band', ''], connecting: ['Jud raha hai…', 'wait'], ok: ['✓ Sab sync hai', 'ok'], sync: ['Bhej raha hai…', 'wait'], offline: ['Offline – net aate hi sync', 'wait'], err: ['Dikkat', 'bad'] };
function renderTeamPage(body) {
  const wrap = el('div', { class: 'w-page tm-page' });
  const act = (ic, label, sub, run, id, cls) => el('button', { class: 'p-item' + (cls ? ' ' + cls : ''), id, onclick: run }, pIcon(ic), el('span', { class: 'p-txt' }, label, sub ? el('span', { class: 'p-sub', text: sub }) : null));
  if (!teamOn()) {
    wrap.append(el('div', { class: 'tm-hero' }, el('b', { text: 'Ek account, kai phone' }), el('span', { text: 'Owner team banata hai, har kaam wale ko ek code deta hai. Code daalte hi us phone par wahi notes aur khata – sirf utni permission jitni aap dein. Bina net ke bhi kaam chalta hai, net aate hi sab phones mein sync.' })));
    if (!teamConfig()) wrap.append(el('div', { class: 'p-note err', text: 'Server (Firebase) abhi set nahi hai – app ke naye update mein aayega, ya neeche "Advanced" mein config daalein.' }));
    wrap.append(el('div', { class: 'p-section', text: 'Shuru karein' }));
    wrap.append(act('👥', 'Team banayein – main owner hoon', 'Is phone ka sab data team mein jaayega', () => teamCreateSheet(), 'teamCreate'));
    wrap.append(act('🔑', 'Code se judein', 'Kaam wale ka phone, ya owner ka doosra phone', () => teamJoinSheet(), 'teamJoin'));
  } else {
    const [st, cls] = TEAM_STATUS[Team.status] || TEAM_STATUS.off;
    wrap.append(el('div', { class: 'tm-head' }, el('div', {}, el('b', { text: Team.st.shopName || 'Team' }), el('span', { text: (teamOwner() ? 'Owner' : 'Worker: ' + (Team.st.name || '')) + (Team.lastSync ? ' · sync ' + relTime(new Date(Team.lastSync).toISOString()) : '') })),
      el('span', { class: 'tm-st ' + cls, id: 'teamStatus', text: st })));
    if (Team.err) wrap.append(el('div', { class: 'p-note err', text: Team.err }));
    if (teamOwner()) {
      wrap.append(el('div', { class: 'p-section', text: 'Log (phones)' }));
      const ms = Team.members.slice().sort((a, b) => (a.role === 'owner' ? 0 : 1) - (b.role === 'owner' ? 0 : 1) || String(a.name).localeCompare(String(b.name)));
      for (const m of ms) {
        const on = Object.entries(Object.assign({}, PERM_DEFAULT, m.perms || {})).filter(x => x[1]).length;
        wrap.append(el('button', { class: 'p-item tm-m' + (m.active === false ? ' off' : ''), 'data-uid': m.uid, onclick: () => teamMemberSheet(m) }, pIcon(m.role === 'owner' ? '🔐' : '👤'),
          el('span', { class: 'p-txt' }, (m.name || 'Worker') + (m.uid === Team.uid ? ' (ye phone)' : ''), el('span', { class: 'p-sub', text: m.active === false ? 'Hataya gaya' : (m.role === 'owner' ? 'Owner – sab kuch' : `${on}/${PERM_LIST.length} permission chalu`) + (m.lastSeen ? ' · ' + relTime(new Date(m.lastSeen).toISOString()) : '') }))));
      }
      wrap.append(act('＋', 'Naya worker jodein', 'Naam + permissions → ek code', () => teamNewMemberFlow('worker'), 'teamAddWorker'));
      wrap.append(act('📱', 'Apna doosra phone jodein', 'Owner ka code – us phone par bhi sab kuch', () => teamNewMemberFlow('owner'), 'teamAddOwner'));
      const open = Team.invites.filter(i => i.active && !Team.members.some(m => m.code === i.code));
      if (open.length) {
        wrap.append(el('div', { class: 'p-section', text: 'Code jo abhi use nahi hue' }));
        for (const i of open) wrap.append(el('div', { class: 'p-item tm-inv' }, pIcon('🔑'), el('span', { class: 'p-txt' }, `${i.code} · ${i.name}`, el('span', { class: 'p-sub', text: i.role === 'owner' ? 'Owner phone' : 'Worker' })),
          el('button', { class: 'chip', text: 'Dikhayein', onclick: () => teamCodeSheet(i.code, i.name, i.role) }), el('button', { class: 'chip', text: '✕', onclick: async () => { await teamCancelCode(i.code); } })));
      }
    } else {
      const m = Team.member || Team.st.member || {}; const P = teamWorkerPerms(m.perms);
      wrap.append(el('div', { class: 'p-section', text: 'Aapki permissions (owner ne di hain)' }));
      wrap.append(el('div', { class: 'tm-plist' }, ...PERM_LIST.map(p => el('span', { class: 'tm-p ' + (P[p[0]] ? 'on' : 'off'), text: (P[p[0]] ? '✓ ' : '✕ ') + p[2] }))));
    }
    wrap.append(el('div', { class: 'p-section', text: 'Ye phone' }));
    wrap.append(act('ℹ', 'Connection jaanch karein', 'Server tak likh-padh kar dekhta hai', () => teamCheck(), 'teamCheck'));
    wrap.append(act('↻', 'Abhi sync karein', '', async () => { if (!Team.uid) await teamConnect(); await teamPush(); toast(Team.status === 'ok' ? '✓ Sync ho gaya' : (Team.err || 'Sync baaki')); }, 'teamSyncNow'));
    wrap.append(act('✕', 'Is phone ko team se hatayein', teamWorker() ? 'Owner PIN chahiye · phone ka apna purana data wapas aayega' : 'Team baaki phones par chalti rahegi', async () => {
      if (teamWorker() && settings.ownerHash && !(await ownerUnlock())) return;
      if (!(await dialogConfirm({ title: 'Team se hatayein?', message: teamWorker() ? 'Is phone se dukaan ka data hat jaayega.' : 'Ye phone team se alag ho jaayega. Data is phone par bana rahega.', okText: 'Hatayein', danger: true }))) return;
      try { if (Team.api && Team.uid) await teamSetMember(Team.uid, { active: false }); } catch (e) {}
      await teamLeaveLocal(); teamRefreshPage();
    }, 'teamLeave', 'danger'));
  }
  if (!teamOn() || teamOwner()) {
    wrap.append(el('div', { class: 'p-section', text: 'Advanced' }));
    const cfg = el('textarea', { class: 'p-text', rows: 3, placeholder: '{"apiKey":"…","projectId":"…","appId":"…"}', id: 'teamCfg' }); cfg.value = settings.fbConfig || '';
    wrap.append(el('div', { class: 'p-item col', style: 'cursor:default' }, el('div', { class: 'p-row' }, pIcon('☁'), el('span', { class: 'p-txt' }, 'Apna Firebase config', el('span', { class: 'p-sub', text: FB_CONFIG ? 'App mein pehle se hai – sirf badalna ho to' : 'Firebase console → Project settings → Web app → config' }))), cfg,
      el('button', { class: 'p-btn ghost', text: 'Save', onclick: () => { const v = cfg.value.trim(); if (v) { try { const j = JSON.parse(v.replace(/^[^{]*/, '').replace(/[^}]*$/, '').replace(/(\w+)\s*:/g, '"$1":').replace(/""/g, '"').replace(/'/g, '"')); if (!j.projectId || !j.apiKey) throw 0; settings.fbConfig = JSON.stringify(j); } catch (e) { toast('Config samajh nahi aaya'); return; } } else settings.fbConfig = ''; persistSettings(); toast('✓ Save'); refreshOpenPage(); } })));
  }
  body.replaceChildren(wrap);
}
SETTINGS_PAGES.team = { title: '👥 Team / Multi-device', render: body => renderTeamPage(body) };
SETTINGS_PAGES.root.items.splice(Math.max(0, SETTINGS_PAGES.root.items.findIndex(i => i.page === 'worker')), 0,
  { t: 'nav', page: 'team', icon: '👥', label: 'Team / Multi-device', sub: () => teamOn() ? `${Team.st.shopName || 'Team'} · ${teamOwner() ? 'owner' : 'worker'} · ${(TEAM_STATUS[Team.status] || TEAM_STATUS.off)[0]}` : 'Ek code se kaam wale ka phone jodein – sab ek account par' });

/* self-check: write a small note to the server, read it back, report how long it took */
async function teamCheck() {
  const rows = []; const add = (ok, t) => rows.push(el('div', { class: 'tm-ck ' + (ok ? 'ok' : 'bad'), text: (ok ? '✓ ' : '✕ ') + t }));
  const box = el('div', { class: 'tm-cks' }, el('div', { class: 'tm-ck', text: 'Jaanch ho rahi hai…' }));
  Sheet.show(el('div', {}, el('h3', { text: 'ℹ Connection jaanch' }), box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', text: 'Theek hai', onclick: () => Sheet.close() }))));
  add(navigator.onLine, navigator.onLine ? 'Phone mein internet hai' : 'Phone mein internet nahi hai – kaam chalta rahega, net aate hi sync');
  add(!!teamConfig(), teamConfig() ? 'Server: ' + teamConfig().projectId : 'Server set nahi hai');
  if (!Team.uid) await teamConnect();
  add(!!Team.uid, Team.uid ? 'Login ho gaya' : 'Server se login nahi hua');
  if (Team.uid && teamOn()) {
    const t0 = Date.now(); const tag = Math.random().toString(36).slice(2);
    try {
      await Promise.race([Team.api.batch([{ path: `shops/${Team.st.shop}/app/ping_${Team.uid}`, data: { at: Date.now(), tag, by: Team.st.name || '' } }]), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))]);
      const back = await Team.api.get(`shops/${Team.st.shop}/app/ping_${Team.uid}`);
      add(back && back.tag === tag, `Server par likha aur wapas padha – ${Date.now() - t0} ms`);
    } catch (e) { add(false, 'Server tak nahi pahuncha: ' + (e.code || e.message || e)); }
    add(Team.member && Team.member.active !== false, Team.member ? `Team mein: ${Team.member.name || ''} (${Team.member.role === 'owner' ? 'owner' : 'worker'})` : 'Team ki jaankari nahi mili');
    add(!Team.pending, Team.pending ? 'Kuch badlav abhi server par jaane baaki hain' : 'Sab badlav server par pahunch chuke hain');
  }
  box.replaceChildren(...rows);
}

/* worker phone, once the owner has given every cloud note an owner (shop.ownV = 2): notes on this phone that are
   not this worker's own (the owner's, other workers') are removed.  The server decides: a note this worker may not
   read is not his. */
async function teamWorkerCleanup() {
  if (!teamWorker() || !Team.shop || (Team.shop.ownV || 0) < 2 || Team.cleaned) return;
  Team.cleaned = true; let n = 0;
  for (const f of [...state.files, ...state.trash]) {
    const rec = await Store.get(f.id); if (!rec) continue;
    let mine = rec.own === Team.uid;
    if (!rec.own) {
      if (!Team.pushed.n[f.id]) continue;                             // only on this phone, never sent → his
      try { const d = await Team.api.get(`shops/${Team.st.shop}/notes/${f.id}`); mine = !d || d.own === Team.uid; if (mine && d) { rec.own = d.own; rec.ownName = d.ownName; Team.applying++; try { await Store.set(f.id, rec); } finally { Team.applying--; } } }
      catch (e) { if (!/permission/i.test(String(e && (e.code || e.message)))) { Team.cleaned = false; return; } mine = false; }
    }
    if (mine) continue;
    Team.applying++; try { await Store.remove(f.id); } finally { Team.applying--; }
    state.files = state.files.filter(x => x.id !== f.id); state.trash = state.trash.filter(x => x.id !== f.id); delete Team.pushed.n[f.id]; n++;
  }
  if (n) { await saveFileList(); await saveTrash(); teamSavePushed(); if (!state.files.some(f => f.id === state.fileId)) await teamOpenSomething(); renderFileList(); }
}
/* owner phone, once: give every older cloud note an owner (the worker who wrote it, else the owner), then mark the shop */
async function teamOwnerMigrate(first) {
  if (!teamOwner() || (Team.shop && (Team.shop.ownV || 0) >= 2)) return;
  for (let i = 0; i < 40 && !Team.members.length; i++) await new Promise(r => setTimeout(r, 250));
  if (!Team.members.length) return;
  const names = new Map(Team.members.filter(m => m.role === 'worker').map(m => [String(m.name || '').trim().toLowerCase(), m]));
  const ops = [];
  for (const c of first || []) {
    if (!c.data || c.data.own) continue;
    const cnt = new Map(); for (const sh of Object.values(c.data.s || {})) { const b = String((sh && sh.by) || '').trim().toLowerCase(); if (names.has(b)) cnt.set(b, (cnt.get(b) || 0) + 1); }
    const best = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0];
    const m = best ? names.get(best[0]) : null;
    ops.push({ path: `shops/${Team.st.shop}/notes/${c.id}`, data: { own: m ? m.uid : Team.uid, ownName: m ? m.name : 'Owner' }, fields: ['own', 'ownName'] });
  }
  ops.push({ path: `shops/${Team.st.shop}`, data: { ownV: 2 }, fields: ['ownV'] });
  try { await Team.api.batch(ops); } catch (e) { console.error(e); }
}

/* ---------------- owner phone: whose note is it ---------------- */
function teamIsWorkerNote(f) {
  if (!teamOwner() || !f || !f.own || f.own === Team.uid) return false;
  const m = Team.members.find(x => x.uid === f.own);
  return m ? m.role !== 'owner' : f.ownName !== 'Owner';
}
function teamNoteAuthor(fileId) {
  if (!teamOn() || !fileId) return '';
  const f = state.files.find(x => x.id === fileId) || state.trash.find(x => x.id === fileId);
  if (!teamIsWorkerNote(f)) return '';
  const m = Team.members.find(x => x.uid === f.own); return (m && m.name) || f.ownName || 'Worker';
}
function teamWorkerGroups(files) {
  if (!teamOwner()) return [];
  const g = new Map();
  for (const m of Team.members) if (m.role === 'worker' && m.active !== false) g.set(m.uid, { uid: m.uid, name: m.name || 'Worker', files: [] });
  for (const f of files) if (teamIsWorkerNote(f)) { let x = g.get(f.own); if (!x) g.set(f.own, x = { uid: f.own, name: f.ownName || 'Worker', files: [] }); x.files.push(f); }
  return [...g.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function teamPendingCount() { return (KH.pendingNotes && KH.pendingNotes.list || []).reduce((a, n) => a + n.n, 0); }

/* worker phone: "Mile ₹500" on a customer → a line in today's "Vasooli" note (never straight into the khata) */
async function teamCollect(p, r, amount, date) {
  const d = new Date(date + 'T12:00:00'); const dd = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const title = 'Vasooli ' + khShortDate(date);
  const line = `${p.name} ${r.name} ${fmtNum(amount)}`.replace(/\s+/g, ' ');
  let f = state.files.find(x => x.title === title && (!x.own || x.own === Team.uid));
  if (f && f.id === state.fileId) {
    const L = ED.value.replace(/\n+$/, '').split('\n'); const lastDate = [...L].reverse().find(x => parseDateLine(x));
    const add = []; if (!lastDate || parseDateLine(lastDate) !== date) add.push(dd); add.push(line);
    setValue((L.join('\n') ? L.join('\n') + '\n' : '') + add.join('\n') + '\n'); changed(); await flushSave();
  } else {
    let rec = f ? await Store.get(f.id) : null; const now = new Date().toISOString();
    if (!rec) { const id = 'file_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); rec = { id, title, folder: '', createdAt: now, updatedAt: now, own: Team.uid, ownName: Team.st.name, sheets: [{ id: 'sh_1', name: 'Sheet 1', rows: [], totalSettings: defaultTotal() }] }; }
    const sh = (rec.sheets && rec.sheets[0]) || (rec.sheets = [{ id: 'sh_1', name: 'Sheet 1', rows: rec.rows || [], totalSettings: rec.totalSettings || defaultTotal() }])[0];
    const L = sh.rows.map(x => x.text); while (L.length && !L[L.length - 1].trim()) L.pop();
    const lastDate = [...L].reverse().find(x => parseDateLine(x)); if (!lastDate || parseDateLine(lastDate) !== date) L.push(dd); L.push(line);
    sh.rows = L.map((t, i) => ({ id: 'row_' + (i + 1), text: t })); rec.rows = sh.rows; rec.updatedAt = now;
    await Store.set(rec.id, rec);
    state.files = state.files.filter(x => x.id !== rec.id); state.files.unshift(metaOf(Object.assign({}, rec, { lines: L.filter(x => x.trim()).length, tabs: rec.sheets.length })));
    await saveFileList(); renderFileList(); teamNoteChanged(rec.id);
  }
  toast(`✓ ${p.name}: ${r.name} ${khMoney(amount)} – "${title}" note mein likh di. Owner publish karega.`, 5000);
}
/* worker phone, customer page: what he wrote for this customer that the owner has not published yet */
async function teamMyPending(pid) {
  const out = [];
  for (const f of state.files) {
    if (f.own && f.own !== Team.uid) continue;
    let plan;
    if (f.id === state.fileId) plan = khPlan(); else { const rec = await Store.get(f.id); if (!rec) continue; plan = khPlanFor(f.id, sheetsFromRecord(rec)); }
    for (const it of plan.adds) if (it.party && it.party.id === pid) out.push({ title: f.title || 'Untitled', it });
  }
  return out;
}
