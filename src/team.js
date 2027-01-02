/* =====================================================================
   TEAM – one account on many phones (Firebase Firestore + anonymous login)

   Owner phone  : "Team banayein" → everything (notes, tabs, khata) goes to the
                  shop in the cloud.  For every worker the owner makes a code
                  with that worker's own on/off permissions.
   Other phones : "Code se judein" → works offline too, and syncs the moment
                  the internet is back.

   Cloud layout (shops/{S}/…):
     members/{uid}     role (owner | worker), name, perms, active, lastSeen, ver
     kh/meta           p.{partyId}, r.{reasonId}, c (khata settings), g (ignored names), x (resetAt)
     kh/names          n.{partyId} only the names – all a worker gets who may not see the khata
     kh/e_YYYY_MM_x    e.{entryId}   (10-day blocks; when one is full: …_2, …_3)
     notes/{fileId}    m (title, folder, pin, tab order, deleted), s.{tabId}, own (who wrote it)
     app/meta          f.{folderId}
     work/{uid}, cash/{uid}, log/{id}   → staff.js
   invites/{CODE}      shop, role, name, perms, active, exp   (one code = one phone)

   How nothing gets lost:
     · What is sent is first compared with what the server has at that moment (a transaction).  If somebody else
       changed the same thing meanwhile, that change is fetched and joined first, and only then ours is sent.
     · A change that has not reached the server stays marked as "to send", also after closing the app.
     · Every note and the khata are sent on their own: one that cannot be sent does not hold up the others.
   ===================================================================== */
const FB_CONFIG = /*FB_CONFIG*/null;
const TEAM_VER = 50;                                                     // written into the member record: which app this phone runs
const TEAM_SET_KEYS = ['khataShop', 'khataShopPhone', 'khataUpi', 'khataMsg', 'khataLang', 'khataLink', 'khataCard', 'khataLinkBase', 'khataLinkSms', 'khataLive', 'smsShort'];
const T_MAX_DOC = 940000, T_SHARD = 400;                                 // Firestore: 1 MiB a document · entries in one block
const Team = {
  st: null,               // { shop, role, uid, name, shopName, joinedAt }
  pushed: null,           // what this phone knows the cloud has (hashes)
  api: null, uid: '', status: 'off', err: '', online: navigator.onLine,
  member: null, shop: null, members: [], invites: [],
  applying: 0, timer: null, dirty: { kh: true, folders: true, notes: new Set() },
  bad: {}, solo: new Set(), full: new Set(), has: new Map(), lost: {}, gen: 0, since: 0, skew: 0,
  unsubs: [], firstSync: null, lastSync: 0, pending: 0
};
const teamOn = () => !!(Team.st && Team.st.shop);
// a worker's notes are published by the owner.  What he enters in the khata book itself ("Diye / Mile") goes straight into the
// khata (staff.js: staffEntry); he cannot change or delete what is there.
const TEAM_WORKER_OFF = { publish: false, partyAdd: false, partyEdit: false, partyDelete: false, khataEdit: false, undoPublish: false, backup: false };
const teamWorkerPerms = mp => { const P = Object.assign({}, PERM_DEFAULT, mp || {}, TEAM_WORKER_OFF); P.khataAdd = !mp || mp.collect !== false; return P; };
const teamOwner = () => teamOn() && Team.st.role === 'owner';
const teamWorker = () => teamOn() && Team.st.role === 'worker';
const teamFull = mp => { const P = teamWorkerPerms(mp); return P.khataView !== false && P.khataBalance !== false; };          // sees khata + balances → gets the khata; otherwise only the names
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
const T_DEL = tHash({ _del: 1 }), tGone = r => !!(r && r._del);
const tRH = r => tGone(r) ? T_DEL : tHash(r);                             // hash of something from the server ("deleted" always looks the same)
const tClean = o => JSON.parse(JSON.stringify(o));                         // no undefined, no functions
const tBytes = v => new TextEncoder().encode(JSON.stringify(v === undefined ? null : v)).length;
const tShard = date => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || ''); if (!m) return 'e_0000_00_a'; const d = +m[3]; return `e_${m[1]}_${m[2]}_${d <= 10 ? 'a' : d <= 20 ? 'b' : 'c'}`; };
/* when was it last changed by somebody (not: when was it sent) */
const tEdit = o => tGone(o) ? (+o.at || +o._t || 0) : (Date.parse((o && (o.updatedAt || o.createdAt)) || '') || (o && +o._t) || 0);
const tNewer = (a, b) => { const x = tEdit(a), y = tEdit(b); return x !== y ? x > y : (+a._t || 0) > (+b._t || 0); };
/* same object, new content: a form that is open on it keeps working with the real thing */
const tPut = (cur, o) => { for (const k of Object.keys(cur)) if (!(k in o)) delete cur[k]; return Object.assign(cur, o); };
const tLimit = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms))]);
const tNetErr = e => /unavailable|offline|timeout|network|deadline|cancelled|fetch/i.test(String((e && (e.code || '')) + ' ' + ((e && e.message) || e || '')));
const tPermErr = e => /permission/i.test(String((e && (e.code || '')) + ' ' + ((e && e.message) || '')));

/* ---------------- Firebase adapter (tests swap this for an in-memory one) ----------------
   fields: [['e', id], …]  – only these parts of a document are written, everything else in it stays */
const FBAdapter = {
  async load() {
    if (window.FB) return;
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'fb.js'; s.onload = res; s.onerror = () => rej(new Error('sdk')); document.head.appendChild(s); });
  },
  async init(cfg) {
    await this.load();
    const F = this.F = window.FB;
    if (!this.app) {                                                    // a second try after a failed start goes on with what is there
      const app = F.initializeApp(cfg, 'team');
      let auth; try { auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence] }); } catch (e) { auth = F.getAuth(app); }
      let db; try { db = F.initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: F.persistentLocalCache({ tabManager: F.persistentSingleTabManager() }) }); }
      catch (e) { db = F.initializeFirestore(app, { ignoreUndefinedProperties: true }); }
      if (cfg.emulator) { F.connectAuthEmulator(auth, 'http://' + cfg.emulator + ':9099', { disableWarnings: true }); F.connectFirestoreEmulator(db, cfg.emulator, 8080); }     // only for tests
      this.app = app; this.db = db; this.auth = auth;
    }
    const auth = this.auth;
    const uid = await new Promise((res, rej) => {
      let tried = false;
      const off = F.onAuthStateChanged(auth, u => { if (u) { off(); res(u.uid); } else if (!tried) { tried = true; F.signInAnonymously(auth).catch(e => { off(); rej(e); }); } }, rej);     // first look whether this phone already has its login
    });
    return uid;
  },
  r(path) { const p = path.split('/'); return p.length % 2 ? this.F.collection(this.db, path) : this.F.doc(this.db, path); },
  data(s) { if (!s.exists()) return null; const d = s.data(); for (const k in d) if (d[k] && typeof d[k].toMillis === 'function') d[k] = d[k].toMillis(); return d; },
  async get(path) { return this.data(await this.F.getDoc(this.r(path))); },
  async list(path, o = {}) {
    const F = this.F, q = []; if (o.where) q.push(F.where(o.where[0], o.where[1], o.where[2])); if (o.order) q.push(F.orderBy(o.order, 'desc')); if (o.limit) q.push(F.limit(o.limit));
    const s = await F.getDocs(q.length ? F.query(this.r(path), ...q) : this.r(path)); return s.docs.map(d => Object.assign({ id: d.id }, this.data(d)));
  },
  del: () => ({ __del: 1 }), now: () => ({ __now: 1 }),
  fix(v) { if (v && v.__del) return this.F.deleteField(); if (v && v.__now) return this.F.serverTimestamp(); if (v && typeof v === 'object' && !Array.isArray(v)) { const o = {}; for (const k in v) o[k] = this.fix(v[k]); return o; } return v; },
  put(w, op) {
    if (op.t === 'del') w.delete(this.r(op.path));
    else if (op.fields) w.set(this.r(op.path), this.fix(op.data), { mergeFields: op.fields.map(f => Array.isArray(f) ? new this.F.FieldPath(...f) : f) });
    else if (op.merge) w.set(this.r(op.path), this.fix(op.data), { merge: true });
    else w.set(this.r(op.path), this.fix(op.data));
  },
  /* small independent writes (all or nothing); without internet they wait in the phone */
  async batch(ops) { for (let i = 0; i < ops.length; i += 400) { const b = this.F.writeBatch(this.db); for (const op of ops.slice(i, i + 400)) this.put(b, op); await b.commit(); } },
  /* read these documents from the server, decide, write – nobody can come in between.  Needs internet. */
  async tx(paths, build) {
    await this.F.runTransaction(this.db, async t => {
      const got = await Promise.all(paths.map(p => t.get(this.r(p)))); const docs = {}; paths.forEach((p, i) => { docs[p] = this.data(got[i]); });
      for (const op of build(docs) || []) this.put(t, op);
    });
  },
  watch(path, cb, err, where) {
    const isCol = path.split('/').length % 2 === 1;
    const ref = where ? this.F.query(this.r(path), this.F.where(where[0], where[1], where[2])) : this.r(path);
    return this.F.onSnapshot(ref, { includeMetadataChanges: true }, snap => {
      if (isCol) cb(snap.docChanges().map(c => ({ id: c.doc.id, data: c.type === 'removed' ? null : this.data(c.doc) })), snap.metadata);
      else cb(this.data(snap), snap.metadata);
    }, err);
  },
  /* this phone leaves: nothing of the shop stays in its cache, and its login ends */
  async stop() {
    const F = this.F, db = this.db, auth = this.auth, app = this.app; if (!db) return; this.db = this.auth = this.app = null;
    try { await tLimit(F.terminate(db), 5000); await tLimit(F.clearIndexedDbPersistence(db), 5000); } catch (e) { console.error(e); }
    try { if (auth.currentUser) { try { await tLimit(F.deleteUser(auth.currentUser), 6000); } catch (e) { await F.signOut(auth); } } } catch (e) { console.error(e); }
    try { await tLimit(F.deleteApp(app), 5000); } catch (e) { console.error(e); location.reload(); }
  }
};

/* ---------------- state on this phone ---------------- */
async function teamLoadState() {
  const s = await Store.get('team_state');
  Team.st = s && s.shop ? s : null;
  Team.pushed = Object.assign(teamEmptyPushed(), (await Store.get('team_pushed')) || {});
}
const teamEmptyPushed = () => ({ p: {}, pb: {}, r: {}, e: {}, n: {}, f: {}, nm: {}, nx: '', c: '', x: '', g: '' });
let teamPushSave = null;
function teamSavePushed() { clearTimeout(teamPushSave); teamPushSave = setTimeout(() => { if (Team.pushed) Store.set('team_pushed', Team.pushed); }, 400); }
const teamSaveState = () => Store.set('team_state', Team.st);
function teamSetStatus(s, err) { const ch = Team.status !== s || Team.err !== (err || ''); Team.status = s; Team.err = err || ''; if (!ch) return; const b = $('#teamDot'); if (b) b.className = 'team-dot ' + s; teamRefreshPage(); }
function teamRefreshPage() { clearTimeout(teamRefreshPage.t); teamRefreshPage.t = setTimeout(() => $$('#pages .page[data-page="team"], #pages .page[data-page="staff"]').forEach(pg => renderPage(pg, pg.dataset.page, true)), 60); }
/* everything that touches the synced data runs one after the other: what comes in and what goes out never mix */
function teamDo(fn) { return Team.q = (Team.q || Promise.resolve()).then(fn).catch(e => console.error(e)); }

/* ---------------- start / connect ---------------- */
async function teamConnect() {
  const cfg = teamConfig(); if (!cfg) { teamSetStatus('err', 'Server set nahi hai'); return false; }
  if (Team.api && Team.uid) return true;
  if (Team.connecting) return Team.connecting;
  teamSetStatus('connecting');
  Team.connecting = (async () => {
    try { const api = window.TeamTestAdapter || FBAdapter; Team.uid = await tLimit(api.init(cfg), 25000); Team.api = api; }
    catch (e) { console.error(e); Team.api = null; Team.uid = ''; teamSetStatus('offline', navigator.onLine ? 'Server se jud nahi paaye' : 'Internet nahi hai'); setTimeout(() => { if (teamOn()) teamConnect(); }, 30000); return false; }
    if (teamOn()) {
      if (Team.st.uid && Team.st.uid !== Team.uid) { teamSetStatus('err', 'Is phone ka login badal gaya – owner se naya code lekar dobara judein'); return false; }
      teamListen();
    }
    return true;
  })().finally(() => { Team.connecting = null; });
  return Team.connecting;
}
function teamStop() { Team.gen++; clearTimeout(Team.relisten); Team.unsubs.forEach(u => { try { u(); } catch (e) {} }); Team.unsubs = []; Staff.khIn = Staff.cashIn = false; }
function teamListen() {
  teamStop(); if (!teamOn() || !Team.api) return;
  const S = 'shops/' + Team.st.shop, api = Team.api, gen = Team.gen, mine = () => gen === Team.gen && teamOn();
  let got = 0; const need = 4;
  const once = () => { let d = false; return () => { if (d || !mine()) return; d = true; if (++got !== need) return; Team.lastSync = Date.now(); teamSetStatus('ok'); if (Team.firstSync) { Team.firstSync(); Team.firstSync = null; } teamDo(teamCheckAll).then(() => teamPushSoon(50)); }; };
  // a listener that breaks off is started again (not: silently dead until the next app start)
  const broke = (what, hard) => e => { if (!mine()) return; console.error('listen ' + what, e); if (hard) teamSetStatus('err', tPermErr(e) ? 'Permission nahi – shayad owner ne hata diya' : 'Server se data nahi aa raha'); clearTimeout(Team.relisten); Team.relisten = setTimeout(() => { if (mine()) teamListen(); }, hard ? 60000 : 25000); };
  const on = (path, cb, what, hard, where) => Team.unsubs.push(api.watch(path, (d, meta) => { if (mine()) cb(d, meta); }, broke(what, hard), where));
  const o1 = once(), o2 = once(), o3 = once(), o4 = once();
  on(`${S}/members/${Team.uid}`, (d, meta) => { teamOnMember(d, meta); o1(); }, 'member', true);
  on(S, d => { if (!d) { o2(); return; } Team.shop = d; if (d.name && Team.st.shopName !== d.name) { Team.st.shopName = d.name; teamSaveState(); } if (d.wkAdd && !Team.st.wkAdd) { Team.st.wkAdd = 1; teamSaveState(); } teamApplyLocalRole(); if (Team.notesIn) teamDo(teamWorkerCleanup); teamOwnerDuties(); staffTurnOn(); o2(); }, 'shop', true);
  const khata = (ch, meta) => teamDo(async () => { if (!mine()) return; await teamOnKhata(ch, meta); if (teamOwner()) { if (!meta || !meta.fromCache) Staff.khIn = true; await staffTakeEntries(); } else { await staffClear(); await staffOverlay(); } teamMeta(meta); o3(); });
  let first = true;
  const notes = (ch, meta) => teamDo(async () => { if (!mine()) return; await teamOnNotes(ch); if (first && (!meta || !meta.fromCache)) { first = false; Team.notesIn = true; if (teamOwner()) teamOwnerMigrate(ch); else await teamWorkerCleanup(); } teamMeta(meta); o4(); });
  if (teamWorker()) {
    // a worker phone gets only: its OWN notes, and the khata only when the owner lets him see it – otherwise just the names
    Team.khMode = teamFull((Team.member || Team.st.member || {}).perms) ? 'all' : 'names';
    if (Team.khMode === 'all') on(`${S}/kh`, khata, 'khata', false);
    else {
      let old = false;
      on(`${S}/kh/names`, (d, meta) => { if (d) khata([{ id: 'names', data: d }], meta); else if (!meta || !meta.fromCache) { if (!old && (!Team.shop || (Team.shop.minVer || 0) < TEAM_VER)) { old = true; on(`${S}/kh/meta`, (m, mt) => khata([{ id: 'meta', data: m }], mt), 'names', false); } else o3(); } }, 'names', false);
    }
    on(`${S}/notes`, notes, 'notes', false, ['own', '==', Team.uid]);
  } else {
    Team.khMode = 'all';
    on(`${S}/app`, ch => teamDo(() => teamOnApp(ch)), 'app', false);
    on(`${S}/kh`, khata, 'khata', false);
    on(`${S}/notes`, notes, 'notes', false);
    Team.members = []; Team.invites = []; Team.membersFull = false;
    on(`${S}/members`, (ch, meta) => { if (!meta || !meta.fromCache) Team.membersFull = true;      // only a complete list from the server counts, not what the phone still had
      for (const c of ch) { Team.members = Team.members.filter(m => m.uid !== c.id); if (c.data) Team.members.push(Object.assign({ uid: c.id }, c.data)); } teamOwnerDuties(); staffTurnOn(); teamRefreshPage(); }, 'members', false);
    on(`${S}/codes`, ch => { for (const c of ch) { Team.invites = Team.invites.filter(m => m.code !== c.id); if (c.data) Team.invites.push(Object.assign({ code: c.id }, c.data)); } teamRefreshPage(); }, 'codes', false);
  }
  if (typeof staffListen === 'function') staffListen(S, on);
  teamSeen(true);
}
function teamMeta(meta) { if (!meta) return; if (!meta.fromCache) { Team.lastSync = Date.now(); if (typeof staffSeen === 'function') staffSeen(); } const s = Team.status; if (s === 'ok' || s === 'offline') teamSetStatus(meta.fromCache && !navigator.onLine ? 'offline' : 'ok', meta.fromCache && !navigator.onLine ? Team.err : ''); }
const teamNet = () => navigator.onLine || Date.now() - Team.lastSync < 120000;
/* "this phone was here", its app version, and how far its clock is off */
async function teamSeen(force) {
  if (!Team.api || !teamOn() || !teamNet()) return; const last = +LS.get('cnf_tseen', '0') || 0; if (!force && Date.now() - last < 10 * 60000) return; LS.set('cnf_tseen', String(Date.now()));
  const at = Date.now(), base = { lastSeen: at, device: navigator.userAgent.slice(0, 80), ver: TEAM_VER }, path = `shops/${Team.st.shop}/members/${Team.uid}`;
  try { Team.seen = { at }; await tLimit(Team.api.batch([{ path, data: Object.assign({ srv: Team.api.now() }, base), fields: ['lastSeen', 'device', 'ver', 'srv'] }]), 20000); if (Team.seen && Team.seen.at === at) { Team.seen.took = Date.now() - at; teamClock(Team.member); } }
  catch (e) { if (tPermErr(e)) { try { await Team.api.batch([{ path, data: base, fields: ['lastSeen', 'device'] }]); } catch (x) {} } }
}
function teamClock(d) { const s = Team.seen; if (!d || !s || s.took === undefined || s.took > 15000 || d.lastSeen !== s.at || !d.srv) return; const off = d.srv - s.at - s.took / 2; Team.skew = Math.abs(off) > 90000 ? Math.round(off) : 0; if (Team.skew) teamRefreshPage(); }

/* the role decides what this phone may do: a worker phone is always in worker mode with the owner's switches */
function teamApplyLocalRole() {
  if (!teamWorker()) return;
  const m = Team.member || Team.st.member || {}; const perms = teamWorkerPerms(m.perms), nm = m.name || Team.st.name || 'Worker';
  if (settings.workerOn !== true || JSON.stringify(settings.workerPerms) !== JSON.stringify(perms) || settings.workerName !== nm || settings.ownerHash) {
    settings.workerOn = true; settings.workerPerms = perms; settings.khataMarks = false; settings.workerName = nm;
    settings.ownerHash = settings.ownerSalt = settings.ownerRec = ''; W.owner = false;       // the owner's PIN is never kept on a worker's phone (it could be worked out there)
    persistSettings(); try { applyWorker(); snapshotProtected(); Guard.secure(); } catch (e) { console.error(e); }   // new switches apply to the open note at once
  }
  const mode = teamFull(m.perms) ? 'all' : 'names';
  if (Team.khMode && Team.khMode !== mode) {                          // khata switched on / off by the owner
    Team.khMode = mode;
    teamDo(async () => { if (mode === 'names') await teamForgetKhata(); if (Team.uid) teamListen(); });
  }
}
/* not allowed (any more) → gone from this phone, not just hidden */
async function teamForgetKhata() { await khLoad(); Team.nameSig = ''; KH.data.entries = []; KH.data.parties = []; KH.data.bin = []; KH.data.lastPub = null; Object.assign(Team.pushed, { p: {}, pb: {}, e: {}, r: {} }); teamSavePushed(); Team.applying++; const s = khSave(); Team.applying--; await s; }
function teamOnMember(d, meta) {
  if (!d && (!meta || meta.fromCache)) return;                        // not known yet (started without internet) is not "removed"
  if (!d || d.active === false) {
    if (meta && meta.fromCache) return;
    if (teamOn() && !Team.leaving) { toast('Is phone ko team se hata diya gaya hai', 6000); teamLeaveLocal(true); }
    return;
  }
  Team.member = d; teamClock(d);
  Team.st.member = { name: d.name, perms: d.perms, role: d.role }; teamSaveState();
  if (d.role && d.role !== Team.st.role) { Team.st.role = d.role; teamSaveState(); setTimeout(teamListen, 50); }
  teamApplyLocalRole(); teamRefreshPage();
}
/* owner phone, when every phone runs the new app: the server gets stricter, and the owner PIN is taken off it */
function teamOwnerDuties() { clearTimeout(Team.dutyT); Team.dutyT = setTimeout(teamOwnerDutiesNow, 5000); }
function teamOwnerDutiesNow() {
  if (!teamOwner() || !Team.shop || !Team.membersFull || !Team.api) return; const act = Team.members.filter(m => m.active !== false); const path = 'shops/' + Team.st.shop, sh = Team.shop;
  if (!act.length || !act.every(m => (m.ver || 0) >= TEAM_VER)) return; const D = {}, f = [];
  if ((sh.minVer || 0) < TEAM_VER) { D.minVer = TEAM_VER; f.push('minVer'); }
  for (const k of ['ownerHash', 'ownerSalt', 'ownerRec']) if (sh[k] !== undefined) { D[k] = Team.api.del(); f.push(k); }
  if (!f.length || (Team.dutyAt && Date.now() - Team.dutyAt < 60000)) return; Team.dutyAt = Date.now();
  Team.api.batch([{ path, data: D, fields: f }]).catch(e => console.error(e));
}

/* ---------------- incoming: khata ---------------- */
/* two phones changed the same customer: field by field, each keeps what it changed */
function teamJoinParty(base, mine, theirs) {
  const late = tNewer(mine, theirs); if (!base) return tClean(late ? mine : theirs);
  const out = tClean(theirs);
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (k === '_t' || k === 'updatedAt') continue; const b = tStable(base[k]), m = tStable(mine[k]), t = tStable(theirs[k]); if (m === b || m === t) continue;
    if (k === 'aliases') { const B = base.aliases || [], M = mine.aliases || []; const list = (theirs.aliases || []).filter(a => M.includes(a) || !B.includes(a)); for (const a of M) if (!B.includes(a) && !list.includes(a)) list.push(a); out.aliases = list; continue; }
    if (t === b || late) { if (mine[k] === undefined) delete out[k]; else out[k] = tClean(mine[k]); }
  }
  if (late) out.updatedAt = mine.updatedAt; return out;
}
/* "message sent" marks of both phones are kept */
function teamJoinMsgs(a, b) { const A = (a && a.msgs) || [], B = (b && b.msgs) || []; if (!A.length || tStable(A) === tStable(B)) return B; const seen = new Set(), out = []; for (const m of [...B, ...A]) { const k = m.at + '|' + m.ch; if (!seen.has(k)) { seen.add(k); out.push(m); } } return out.sort((x, y) => String(x.at).localeCompare(String(y.at))).slice(-20); }
function teamTakeSettings(c) {
  let ch = false; for (const k of TEAM_SET_KEYS) if (k in c && settings[k] !== c[k] && typeof c[k] === typeof DEFAULTS[k]) { settings[k] = c[k]; ch = true; }
  if (ch) { persistSettings(); refreshOpenPage(); } return ch;
}
async function teamOnKhata(changes, info) {
  await khLoad(); const D = KH.data, P = Team.pushed, owner = teamOwner(); let touched = false, again = false;
  const pi = new Map(D.parties.map(p => [p.id, p])), goneP = [], goneE = new Set(), newP = [], newE = []; let ei = null;
  for (const c of changes) if (c.data && /^e_/.test(c.id)) Team.has.set(c.id, new Set(Object.keys(c.data.e || {}))); else if (!c.data) Team.has.delete(c.id);
  for (const c of changes) {
    const d = c.data; if (!d) continue;
    if (Team.khMode === 'names') { if (c.id === 'names' || c.id === 'meta') touched = teamTakeNames(c.id, d) || touched; continue; }
    if (c.id === 'meta') {
      for (const [id, r] of Object.entries(d.p || {})) {
        const h = tRH(r); if (P.p[id] === h) { if (!P.pb[id] && !tGone(r)) { P.pb[id] = tClean(r); delete P.pb[id]._t; } continue; } const loc = pi.get(id), known = P.p[id]; P.p[id] = h;
        if (tGone(r)) { delete P.pb[id]; if (!loc) continue; if (known !== undefined && tHash(loc) !== known && tNewer(loc, r)) { again = true; continue; } goneP.push([id, r, loc]); continue; }
        const base = P.pb[id]; P.pb[id] = tClean(r); delete P.pb[id]._t;
        if (!loc) { const o = tClean(r); pi.set(id, o); newP.push(o); touched = true; continue; }
        const lh = tHash(loc); if (lh === h) { loc._t = r._t; continue; }
        if (!owner || lh === known) { tPut(loc, tClean(r)); touched = true; continue; }
        const j = teamJoinParty(base, loc, r); tPut(loc, j); touched = true; if (tHash(loc) !== h) again = true;
      }
      for (const [id, r] of Object.entries(d.r || {})) {
        const h = tRH(r); if (P.r[id] === h) continue; const known = P.r[id]; P.r[id] = h; const i = D.reasons.findIndex(x => x.id === id), loc = i >= 0 ? D.reasons[i] : null;
        if (tGone(r)) { if (loc) { if (known !== undefined && tHash(loc) !== known && tNewer(loc, r)) again = true; else if (D.reasons.length > 1) { D.reasons.splice(i, 1); touched = true; } } continue; }
        if (!loc) { D.reasons.push(tClean(r)); touched = true; continue; }
        const lh = tHash(loc); if (lh === h) continue; if (owner && known !== undefined && lh !== known && tNewer(loc, r)) { again = true; continue; }
        tPut(loc, tClean(r)); touched = true;
      }
      if (d.c) teamOnSettings(d.c) && (again = true);
      if (d.g && tHash(d.g) !== P.g) { P.g = tHash(d.g); const rt = +d.g._at || 0; if (!owner || rt > (D.ignoreAt || 0)) { D.ignore = (d.g.l || []).slice(); D.ignoreAt = rt; touched = true; } else if (rt < (D.ignoreAt || 0)) again = true; else { const all = [...new Set([...(d.g.l || []), ...D.ignore])]; if (all.length !== D.ignore.length) { D.ignore = all; touched = true; } if (all.length !== (d.g.l || []).length) again = true; } }
      if (d.x && tHash(d.x) !== P.x) { P.x = tHash(d.x); if (d.x.resetAt && d.x.resetAt > (D.resetAt || '')) { D.resetAt = d.x.resetAt; D.lastPub = null; touched = true; } }
      continue;
    }
    if (!/^e_/.test(c.id)) continue;
    if (!ei) ei = new Map(D.entries.map(e => [e.id, e]));
    for (const [id, r] of Object.entries(d.e || {})) {
      const h = tRH(r), pe = P.e[id]; if (pe && pe[0] === h) { if (pe[1] === c.id) continue; if (h === T_DEL) continue; }
      const loc = ei.get(id), t = tEdit(r);
      if (!loc) {
        if (tGone(r)) { if (!pe || pe[1] === c.id) P.e[id] = [h, c.id, t]; continue; }
        if (pe && pe[1] !== c.id && t <= (pe[2] || 0)) continue;      // an old copy left behind in another block: it was deleted / moved since
        const o = tClean(r); ei.set(id, o); newE.push(o); P.e[id] = [h, c.id, t]; touched = true; continue;
      }
      const lh = tHash(loc), clean = !owner || (pe && lh === pe[0]);
      const twice = pe && pe[1] !== c.id && Team.has.has(pe[1]) && Team.has.get(pe[1]).has(id);       // the same entry stands in two blocks (moved by a phone that was offline): the later one counts
      if (lh === h) { if (!twice || !pe) P.e[id] = [h, c.id, t]; loc._t = r._t; continue; }
      if (twice && !tNewer(r, loc)) continue;
      if (!clean && !twice && tNewer(loc, r)) { P.e[id] = [h, c.id, t]; again = true; continue; }       // changed here later than there: ours goes out next
      P.e[id] = [h, c.id, t]; touched = true;
      if (tGone(r)) { goneE.add(id); continue; }
      const o = tClean(r), msgs = owner ? teamJoinMsgs(loc, r) : o.msgs; tPut(loc, o); if (msgs && msgs.length) loc.msgs = msgs; if (tHash(loc) !== h) again = true;
    }
  }
  if (newP.length) D.parties.push(...newP); if (newE.length) for (const e of newE) D.entries.push(e);
  if (goneE.size) D.entries = D.entries.filter(e => !goneE.has(e.id));
  if (goneP.length) {
    const live = new Set(D.entries.filter(e => !e.deleted).map(e => e.partyId)); const drop = new Set();
    for (const [id, r, loc] of goneP) {
      if (owner && live.has(id)) { loc.updatedAt = new Date().toISOString(); again = true; continue; }      // deleted there, but an entry was added here meanwhile: the khata stays, money is never left without a name
      drop.add(id); khBin(loc, tEdit(r));
    }
    if (drop.size) { D.parties = D.parties.filter(p => !drop.has(p.id)); touched = true; }
  }
  if (owner && touched && !(info && info.fromCache) && khAdopt()) again = true;
  teamSavePushed();
  if (touched) { Team.applying++; const sv = khSave(); Team.applying--; await sv; }
  if (again) { Team.dirty.kh = true; teamPushSoon(); }
}
/* shop name, UPI, message format …: the same on every phone of the owner; the last change counts.  true = ours is newer */
function teamOnSettings(c) {
  const P = Team.pushed, h = tHash(c); if (h === P.c) return false; P.c = h;
  if (!teamOwner()) { teamTakeSettings(c); return false; }
  const rt = +c._at || 0, lt = teamSettings()._at;
  if (rt > lt || (rt === lt && rt && h > tHash(teamSettings()))) { teamTakeSettings(c); settings.teamSetAt = rt; persistSettings(); return tHash(teamSettings()) !== h; }
  if (!rt) { let ch = false; for (const k of TEAM_SET_KEYS) if (!settings[k] && c[k] && typeof c[k] === typeof DEFAULTS[k]) { settings[k] = c[k]; ch = true; } if (ch) persistSettings(); }       // written by the older app: only fill what is empty here
  return true;
}
const teamSettings = () => { const c = { _at: +settings.teamSetAt || (Team.shop && Team.shop.creator === Team.uid ? 2 : 1) }; for (const k of TEAM_SET_KEYS) if (settings[k] !== undefined) c[k] = settings[k]; return c; };
/* a worker without khata permission: names (for writing), reasons – no phone numbers, no amounts */
const teamNameOf = p => ({ n: p.name, a: (p.aliases || []).slice(0, 20), t: p.type === 'supplier' ? 's' : 'c' });
function teamTakeNames(doc, d) {
  const D = KH.data; const src = doc === 'names' ? Object.entries(d.n || {}).map(([id, x]) => [id, x]) : Object.entries(d.p || {}).filter(x => !tGone(x[1])).map(([id, p]) => [id, teamNameOf(p)]);
  const old = new Map(D.parties.map(p => [p.id, p])); const sig = tHash([src, d.r || 0]); if (d.c) { const h = tHash(d.c); if (h !== Team.pushed.c) { Team.pushed.c = h; teamTakeSettings(d.c); } }
  if (Team.nameSig === sig && !D.entries.length) return false; Team.nameSig = sig;
  D.parties = src.map(([id, x]) => { const p = old.get(id) || { id }; return tPut(p, { id, name: x.n, aliases: x.a || [], type: x.t === 's' ? 'supplier' : 'customer', phone: '', opening: 0 }); });
  D.entries = []; const rs = Object.values(d.r || {}).filter(r => r && r.id && r.name && !tGone(r)); if (rs.length) D.reasons = tClean(rs); return true;
}
function teamOnApp(changes) {
  for (const c of changes) {
    if (c.id !== 'meta' || !c.data) continue; let touched = false; const P = Team.pushed;
    for (const [id, r] of Object.entries(c.data.f || {})) {
      const h = tRH(r); if (P.f[id] === h) continue; const known = P.f[id]; P.f[id] = h;
      const i = state.folders.findIndex(x => x.id === id), loc = i >= 0 ? state.folders[i] : null;
      if (loc && known !== undefined && tHash(loc) !== known && tNewer(loc, r)) { Team.dirty.folders = true; continue; }
      if (tGone(r)) { if (i >= 0) { state.folders.splice(i, 1); touched = true; } } else if (loc) { if (tHash(loc) !== h) { tPut(loc, tClean(r)); touched = true; } } else { state.folders.push(tClean(r)); touched = true; }
    }
    teamSavePushed();
    if (touched) { Team.applying++; const s = saveFolders(); Team.applying--; s.catch(() => {}); renderFileList(); }
  }
}

/* ---------------- incoming: notes ---------------- */
const teamSheetObj = sh => ({ name: sh.name, color: sh.color || '', text: (sh.rows || []).map(r => (r && r.text) || '').join('\n'), total: sh.totalSettings || null, khata: sh.khata || null });
const teamSheetNorm = r => r._del ? { _del: 1 } : { name: r.name || '', color: r.color || '', text: String(r.text || ''), total: r.total || null, khata: r.khata || null };   // what the hash is taken of (not who / when)
const teamNoteMeta = (rec, m) => ({ title: rec.title || '', folder: rec.folder || '', pinned: !!(m ? m.pinned : rec.pinned), createdAt: rec.createdAt || '', order: (rec.sheets || []).map(s => s.id), deletedAt: (m && m.deletedAt) || null });
const teamSheetsOf = rec => Array.isArray(rec.sheets) && rec.sheets.length ? rec.sheets : [{ id: 'sh_1', name: 'Sheet 1', rows: rec.rows || [], totalSettings: rec.totalSettings }];
function teamTyping(id) { return id === state.fileId && (state.dirty || !!saveTimer || (document.activeElement === ED && Date.now() - (state.lastInput || 0) < 4000)); }
/* the state both phones started from – kept per note, needed to join two changes */
const teamBases = new Map();
async function teamBase(id) {
  if (teamBases.has(id)) return teamBases.get(id);
  let b = await Store.get('tb_' + id); const pn = Team.pushed.n[id];
  if (!b) { b = { s: {}, m: null }; if (pn && pn.b) for (const [sid, t] of Object.entries(pn.b)) b.s[sid] = { text: String(t || '') }; }      // from the older app: only the texts
  if (pn && pn.b) { delete pn.b; await Store.set('tb_' + id, b); teamSavePushed(); }
  if (teamBases.size > 60) teamBases.delete(teamBases.keys().next().value); teamBases.set(id, b); return b;
}
const teamSaveBase = (id, b) => { teamBases.set(id, b); return Store.set('tb_' + id, b); };
/* has this phone something in the note that the server does not have yet? */
function teamNoteUnsent(rec, pn) { return teamSheetsOf(rec).some(s => { const o = teamSheetObj(s); return o.text.trim() && tHash(teamSheetNorm(o)) !== (pn.s || {})[s.id]; }); }
/* reading, joining and writing a note is one step: saving, opening or renaming waits until it is done */
function noteLock(fn) { let out; const p = saveChain.then(async () => { for (let i = 0; openFile.busy && i < 300; i++) await new Promise(r => setTimeout(r, 15)); out = await fn(); }); saveChain = p.catch(e => console.error(e)); return p.then(() => out); }
async function teamOnNotes(changes) {
  if (teamOwner()) await khLoad(); let listCh = false, reopen = false;
  for (const c of changes) {
    if (c.id === state.fileId) { if (teamTyping(c.id)) { teamDefer(c); continue; } await flushSave(); }
    const r = await noteLock(() => teamApplyNote(c));
    if (r === 'later') teamDefer(c); else if (r) { listCh = true; if (r === 'reopen') reopen = true; }
  }
  teamSavePushed();
  if (listCh) { await saveTrash(); await saveFileList(); }
  if (reopen || (!state.fileId && state.files.length)) await teamOpenSomething();
}
async function teamApplyNote(c) {
  const id = c.id, P = Team.pushed, open = () => id === state.fileId; if (open() && teamTyping(id)) return 'later';
  const pn0 = P.n[id] || { m: '', s: {} }, pn = Object.assign({}, pn0, { s: Object.assign({}, pn0.s) }); let rec = await Store.get(id); const meta = state.files.find(f => f.id === id) || state.trash.find(f => f.id === id);
  if (!c.data) {                                                       // deleted for good on another phone
    if (pn.gone && !rec) return false;
    if (rec && meta && teamNoteUnsent(rec, pn) && (teamOwner() || rec.own === Team.uid)) { P.n[id] = { m: '', s: {} }; Team.dirty.notes.add(id); teamPushSoon(); return false; }     // something was written here meanwhile: the note stays and is sent again as a whole
    P.n[id] = { m: '', s: {}, gone: 1 }; teamBases.delete(id);
    state.files = state.files.filter(f => f.id !== id); state.trash = state.trash.filter(f => f.id !== id);
    Team.applying++; const rm = Store.remove(id); Team.applying--; await rm; await Store.remove('tb_' + id);
    return open() ? 'reopen' : true;
  }
  const d = c.data, m = d.m || {}, sheets = d.s || {}, isNew = !rec, B0 = await teamBase(id), B = { s: Object.assign({}, B0.s), m: B0.m };
  rec = rec || { id, title: m.title || '', folder: m.folder || '', createdAt: m.createdAt || '', sheets: [] };       // never invent a creation date here: every phone must compute the same
  delete pn.gone;
  let changed = isNew, textCh = false, maxT = 0, joined = '', again = false; const swaps = [];
  // tabs
  const locSheets = Array.isArray(rec.sheets) && rec.sheets.length ? rec.sheets : (rec.rows ? teamSheetsOf(rec) : []);
  const byId = new Map(locSheets.map(s => [s.id, s]));
  for (const [sid, r] of Object.entries(sheets)) {
    const n = teamSheetNorm(r), h = tHash(n); if (pn.s[sid] === h) continue;
    const loc = byId.get(sid), lo = loc ? teamSheetNorm(teamSheetObj(loc)) : null, lh = lo ? tHash(lo) : '', known = pn.s[sid], base = B.s[sid]; pn.s[sid] = h;
    if (tGone(r)) {
      if (loc && known !== undefined && lh !== known && lo.text.trim()) { delete B.s[sid]; again = true; continue; }                      // tab deleted there, changed here → it stays, and goes back up
      delete B.s[sid]; if (loc) { byId.delete(sid); changed = textCh = true; } continue;
    }
    B.s[sid] = tClean(n); if (lh === h) continue;
    let out = n;
    if (loc && lh !== known) {                                         // both phones changed this tab: every line of both is kept
      out = Object.assign({}, n, { text: teamMerge3(base ? base.text : '', lo.text, n.text) });
      for (const k of ['name', 'color', 'total', 'khata']) if (base && k in base && tStable(lo[k]) !== tStable(base[k]) && tStable(n[k]) === tStable(base[k])) out[k] = lo[k];
      if (out.text !== lo.text && out.text !== n.text) joined = r.by || 'Doosre phone';
      if (tHash(teamSheetNorm(out)) !== h) again = true;
    }
    if (loc) swaps.push([sid, lo.text, out.text]);
    byId.set(sid, { id: sid, name: out.name || 'Sheet', color: out.color || '', rows: out.text.split('\n').map((t, i) => ({ id: 'row_' + (i + 1), text: t })), totalSettings: out.total || null, khata: out.khata || undefined });
    changed = textCh = true; maxT = Math.max(maxT, +r._t || 0);
  }
  if (d.own && (rec.own !== d.own || rec.ownName !== d.ownName)) { rec.own = d.own; rec.ownName = d.ownName || ''; pn.o = d.own; changed = true; }
  // title, folder, pin, order of the tabs, recycle bin
  let mm = null; const mc = Object.assign({ title: '', folder: '', pinned: false, createdAt: '', order: [], deletedAt: null }, tClean(m)); delete mc._t; const mh = tHash(m);
  if (d.m && pn.m !== mh) {
    const lm = teamNoteMeta(rec, meta), known = pn.m, bm = B.m; pn.m = mh; B.m = tClean(mc);
    if (isNew || !known || tHash(lm) === known) mm = mc;
    else {                                                             // both changed: each field from the phone that changed it
      mm = Object.assign({}, mc); if (bm) for (const k of ['title', 'folder', 'pinned', 'order', 'deletedAt']) if (tStable(lm[k]) !== tStable(bm[k]) && tStable(mc[k]) === tStable(bm[k])) mm[k] = lm[k];
      if (tHash(Object.assign({}, mm)) !== mh) again = true;
    }
    if (tHash(teamNoteMeta(rec, meta)) !== tHash(mm)) changed = true;
  }
  const order = mm && Array.isArray(mm.order) ? mm.order : locSheets.map(s => s.id);
  const out = order.filter(s => byId.has(s)).map(s => byId.get(s)); for (const [s, v] of byId) if (!order.includes(s)) out.push(v);
  const finish = async () => { P.n[id] = pn; await teamSaveBase(id, B); if (again) { Team.dirty.notes.add(id); teamPushSoon(); } };
  if (!changed || !out.length) { await finish(); return false; }
  if (open() && teamTyping(id)) return 'later';                        // a key was pressed in this very moment: look at it again in a second
  if (joined) toast(`${joined} ne bhi isi tab mein likha tha – dono ki saari lines rakh li gayi hain`, 6000);
  rec.sheets = out; rec.rows = out[0].rows; rec.totalSettings = out[0].totalSettings;
  if (mm) { rec.title = mm.title || ''; rec.folder = mm.folder || ''; rec.pinned = !!mm.pinned; if (mm.createdAt) rec.createdAt = mm.createdAt; }
  const now = Date.now(); rec.updatedAt = new Date(isNew ? Math.min(now, maxT || +m._t || now) : textCh ? now : (Date.parse(rec.updatedAt) || now)).toISOString();      // this phone's own clock: "publish baaki" compares with it
  const mt = metaOf(Object.assign({}, rec, { lines: out.reduce((a, s) => a + s.rows.filter(r => r.text.trim()).length, 0), tabs: out.length }));
  const bin = mm ? mm.deletedAt : meta && meta.deletedAt, was = !!(meta && meta.deletedAt);
  state.files = state.files.filter(f => f.id !== id); state.trash = state.trash.filter(f => f.id !== id);
  if (bin) { mt.deletedAt = bin; state.trash.unshift(mt); } else state.files.unshift(mt);
  pn.del = bin || null;
  const isOpen = open(); if (isOpen && !bin) teamReloadOpen(rec);        // the editor first (nobody can type in between), then the store
  await Store.set(id, rec); await finish();
  if (textCh && teamOwner()) {
    delete KH.data.pub[id]; KH.pendingNotes = null; khScheduleCount();
    // the other phone cleared a tab and wrote a new one → the old published entries stay as they are
    let n = 0; for (const [sid, a, b] of swaps) { const det = khDetectRewrite(id, sid, a, b); if (det) n += det.list.length; } if (n) await khSave();
  }
  if (isOpen && bin) { if (!was) toast('Ye note doosre phone se Recycle bin mein daala gaya', 6000); return 'reopen'; }
  return true;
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
function teamDefer(c) {                                              // typing right now – join a moment later
  teamLater.set(c.id, c);
  clearTimeout(teamDefer.t); teamDefer.t = setTimeout(function again() {
    if ([...teamLater.keys()].some(teamTyping)) { teamDefer.t = setTimeout(again, 1500); return; }
    const list = [...teamLater.values()]; teamLater.clear(); teamDo(() => teamOnNotes(list)).then(() => teamPushSoon(200));
  }, 1500);
}
function teamReloadOpen(rec) {
  const cur = state.sheets[state.sheetIdx], curId = cur && cur.id, old = ED.value, sel = [ED.selectionStart, ED.selectionEnd], top = ws.scrollTop, focus = document.activeElement === ED;
  state.loading = true;
  state.title = rec.title || ''; state.folder = rec.folder || ''; setTitle(state.title);
  state.sheets = sheetsFromRecord(rec);
  let idx = state.sheets.findIndex(s => s.id === curId); const same = idx >= 0; if (idx < 0) idx = Math.min(state.sheetIdx, state.sheets.length - 1);
  if (same) {                                                        // stay at the same place in the text
    const t = state.sheets[idx].text; const at = p => { if (p >= old.length) return Infinity; const ln = old.slice(0, p).split('\n'), line = old.split('\n')[ln.length - 1], L = t.split('\n'); let best = -1; L.forEach((x, i) => { if (x === line && (best < 0 || Math.abs(i - ln.length + 1) < Math.abs(best - ln.length + 1))) best = i; }); if (best < 0) return Math.min(p, t.length); return L.slice(0, best).join('\n').length + (best ? 1 : 0) + ln[ln.length - 1].length; };
    const a = at(sel[0]); if (Number.isFinite(a)) state.sheets[idx].sel = [a, a]; state.sheets[idx].scroll = top;
  }
  showSheet(Math.max(0, idx)); if (focus) { try { ED.focus({ preventScroll: true }); } catch (e) {} }
  state.loading = false; state.dirty = false;
  if (typeof renderTabs === 'function') renderTabs();
}
async function teamOpenSomething() { const f = sortedFiles()[0]; if (f) { state.fileId = null; await openFile(f.id); } else { state.fileId = null; await createFile(''); } }

/* ---------------- outgoing ---------------- */
function teamPushSoon(ms = 1500) { if (!teamOn()) return; const at = Date.now() + ms; if (Team.timer && Team.timerAt <= at) return; clearTimeout(Team.timer); Team.timerAt = at; Team.timer = setTimeout(() => { Team.timer = null; teamPush(); }, ms); }
function teamNoteChanged(id) { if (!teamOn()) return; Team.dirty.notes.add(id); delete Team.bad['note ' + id]; if (!Team.since) Team.since = Date.now(); teamPushSoon(); }
/* called by khSave: a change made on this phone (not one that just came in) */
function teamKhChanged() { if (!teamOn() || Team.applying || teamWorker()) return; Team.dirty.kh = true; delete Team.bad.khata; if (!Team.since) Team.since = Date.now(); teamPushSoon(); }
const teamReady = () => teamOn() && !!Team.api && !!Team.uid && Team.status !== 'err' && Team.status !== 'connecting' && !Team.leaving;
function teamPush() { if (Team.pushing) { Team.pushMore = true; return Team.pushing; } return Team.pushing = teamDo(teamPushNow).finally(() => { Team.pushing = null; if (Team.pushMore) { Team.pushMore = false; teamPushSoon(300); } }); }
async function teamPushNow() {
  if (!teamReady()) return;
  // "no internet" is what the phone believes – some phones are wrong about it, so it is tried once a minute all the same
  if (!navigator.onLine && Date.now() - (Team.tryAt || 0) < 60000) { teamSetStatus('offline', 'Internet nahi hai – kaam chalta rahega, net aate hi sync'); teamPushSoon(61000); return; } Team.tryAt = Date.now();
  const units = [];
  if (teamOwner()) { if (Team.dirty.kh) units.push(...(await teamKhataUnits())); if (Team.dirty.folders) units.push(...teamFolderUnits()); }
  units.push(...(await teamNoteUnits()));
  if (!units.length) { if (!Object.keys(Team.bad).length) Team.since = 0; if (Team.status === 'sync') teamSetStatus('ok'); return; }
  if (Team.status === 'ok') teamSetStatus('sync');
  let net = false, wait = 0; const fresh = { kh: [], notes: [], app: [] };
  for (const u of units) {
    const b = Team.bad[u.key]; if (net || Team.leaving || (b && b.next > Date.now())) { u.back(); if (b) wait = Math.min(wait || 1e12, b.next - Date.now()); continue; }
    u.marks = []; u.fresh = [];
    try {
      await tLimit(Team.api.tx(u.paths, docs => { u.marks = []; u.fresh = []; return u.build(docs, u); }), 30000);
      for (const f of u.marks) f(); if (u.done) await u.done(); delete Team.bad[u.key]; Team.lastSync = Date.now(); for (const [k, x] of u.fresh) fresh[k].push(x);
    } catch (e) {
      u.back(); if (tNetErr(e) || (!navigator.onLine && !tPermErr(e))) { net = true; continue; }
      if (tPermErr(e) && u.log && !Team.noLog) { Team.noLog = true; wait = 1500; continue; }      // server still has the old rules: send the note without the activity list
      console.error('send ' + u.key, e); const n = (b ? b.n : 0) + 1; Team.bad[u.key] = { n, code: e.code || '', msg: String(e.message || e).slice(0, 160), what: u.what, at: (b && b.at) || Date.now(), next: Date.now() + Math.min(15 * 60000, 4000 * 2 ** n) }; if (u.split) u.split(); if (e.block && /^e_/.test(e.block) && !Team.full.has(e.block)) { Team.full.add(e.block); delete Team.bad[u.key]; } wait = Math.min(wait || 1e12, 5000);
    }
  }
  teamSavePushed();
  // somebody else had changed the same thing: take that in now, then ours goes out joined with it
  if (fresh.kh.length) await teamOnKhata(fresh.kh); if (fresh.app.length) teamOnApp(fresh.app); if (fresh.notes.length) await teamOnNotes(fresh.notes);
  const open = Team.dirty.kh || Team.dirty.notes.size; if (!open && !Object.keys(Team.bad).length) Team.since = 0;
  if (net) { teamSetStatus('offline', navigator.onLine ? 'Sync nahi hua – thodi der mein phir' : 'Internet nahi hai – kaam chalta rahega, net aate hi sync'); Team.netN = (Team.netN || 0) + 1; teamPushSoon(Math.min(120000, 8000 * Team.netN)); }
  else { Team.netN = 0; teamSetStatus('ok'); if (wait) teamPushSoon(Math.max(1500, wait)); else if (open || fresh.kh.length || fresh.notes.length) teamPushSoon(1500); }
}

/* ---- khata → one transaction (or several, when it is a lot: the first time) ---- */
async function teamKhataUnits() {
  await khLoad(); const D = KH.data, P = Team.pushed; Team.dirty.kh = false; let n = 0; const rest = async () => { if (++n % 500 === 0) await new Promise(r => setTimeout(r, 0)); };
  const W = { p: [], pd: [], r: [], rd: [], nm: [], e: [], ed: [], c: null, g: null, x: null, nx: null }; const seen = new Set();
  for (const p of D.parties.slice()) { await rest(); seen.add(p.id); const h = tHash(p); if (P.p[p.id] !== h) W.p.push({ id: p.id, o: tClean(p), h }); const v = teamNameOf(p), nh = tHash(v); if (P.nm[p.id] !== nh) W.nm.push({ id: p.id, v, h: nh }); }
  const bin = new Map((D.bin || []).map(b => [b.p.id, b]));
  for (const id of Object.keys(P.p)) if (!seen.has(id) && P.p[id] !== T_DEL) { const b = bin.get(id); W.pd.push({ id, at: (b && b.at) || Date.now(), o: b ? tClean(b.p) : null }); }
  for (const id of Object.keys(P.nm)) if (!seen.has(id)) W.nm.push({ id, v: null });
  const rs = new Set(); for (const r of D.reasons) { rs.add(r.id); const h = tHash(r); if (P.r[r.id] !== h) W.r.push({ id: r.id, o: tClean(r), h }); }
  for (const id of Object.keys(P.r)) if (!rs.has(id) && P.r[id] !== T_DEL) W.rd.push(id);
  const c = tClean(teamSettings()), ch = tHash(c); if (ch !== P.c) W.c = { o: c, h: ch };
  const g = { l: D.ignore.slice(), _at: D.ignoreAt || 0 }, gh = tHash(g); if (gh !== P.g && (D.ignoreAt || g.l.length)) W.g = { o: g, h: gh };
  if (D.resetAt) { const x = { resetAt: D.resetAt }, xh = tHash(x); if (xh !== P.x) W.x = { o: x, h: xh }; }
  const nx = { r: tClean(Object.fromEntries(D.reasons.map(r => [r.id, { id: r.id, name: r.name, effect: r.effect, color: r.color }]))), c }, nxh = tHash(nx); if (nxh !== P.nx) W.nx = { o: nx, h: nxh };
  const cnt = new Map(); for (const v of Object.values(P.e)) cnt.set(v[1], (cnt.get(v[1]) || 0) + 1);
  const place = (e, pe) => { const base = tShard(e.date); if (pe && pe[1] && (pe[1] === base || pe[1].startsWith(base + '_')) && !Team.full.has(pe[1])) return pe[1]; let k = base, i = 1; while ((cnt.get(k) || 0) >= T_SHARD || Team.full.has(k)) k = base + '_' + (++i); cnt.set(k, (cnt.get(k) || 0) + 1); return k; };
  const es = new Set();
  for (const e of D.entries.slice()) { await rest(); es.add(e.id); const h = tHash(e), pe = P.e[e.id]; if (pe && pe[0] === h) continue; const k = place(e, pe); W.e.push({ id: e.id, o: tClean(e), h, k, from: pe && pe[1] && pe[1] !== k ? pe[1] : '' }); }
  for (const id of Object.keys(P.e)) if (!es.has(id) && P.e[id][0] !== T_DEL) W.ed.push({ id, k: P.e[id][1] || 'e_0000_00_a' });
  const size = W.e.length + W.ed.length, any = W.p.length + W.pd.length + W.r.length + W.rd.length + W.nm.length + size || W.c || W.g || W.x || W.nx; if (!any) return [];
  if (size <= 800) return [teamKhataUnit(W, 'khata')];
  const none = { p: [], pd: [], r: [], rd: [], nm: [], e: [], ed: [], c: null, g: null, x: null, nx: null }, out = [teamKhataUnit(Object.assign({}, W, { e: [], ed: [] }), 'khata')];
  const by = new Map(); const at = k => { let a = by.get(k); if (!a) by.set(k, a = { e: [], ed: [] }); return a; }; for (const x of W.e) at(x.k).e.push(x); for (const x of W.ed) at(x.k).ed.push(x);
  let cur = Object.assign({}, none, { e: [], ed: [] }), i = 0; for (const a of by.values()) { if (cur.e.length + cur.ed.length + a.e.length + a.ed.length > 800 && cur.e.length + cur.ed.length) { out.push(teamKhataUnit(cur, 'khata ' + (++i))); cur = Object.assign({}, none, { e: [], ed: [] }); } cur.e.push(...a.e); cur.ed.push(...a.ed); }
  if (cur.e.length + cur.ed.length) out.push(teamKhataUnit(cur, 'khata ' + (++i))); return out;
}
function teamKhataUnit(W, key) {
  const S = `shops/${Team.st.shop}/kh/`, P = Team.pushed; const meta = W.p.length || W.pd.length || W.r.length || W.rd.length || W.c || W.g || W.x, names = W.nm.length || W.nx;
  const shards = new Set(); for (const x of W.e) { shards.add(x.k); if (x.from) shards.add(x.from); } for (const x of W.ed) shards.add(x.k);
  const paths = [...(meta ? [S + 'meta'] : []), ...(names ? [S + 'names'] : []), ...[...shards].map(k => S + k)];
  return { key, what: 'Khata', paths, back: () => { Team.dirty.kh = true; }, build(docs, u) {
    const now = Date.now(), ops = [], seen = new Set(); const news = k => { if (!seen.has(k)) { seen.add(k); u.fresh.push(['kh', { id: k, data: docs[S + k] }]); } };
    const send = (k, data, fields) => { if (!fields.length) return; if (tBytes(docs[S + k]) + tBytes(data) > T_MAX_DOC) throw Object.assign(new Error(k + ' bhar gaya'), { code: 'too-big', block: k }); ops.push({ path: S + k, data, fields }); };
    if (meta) {
      const s = docs[S + 'meta'] || {}, d = { p: {}, r: {} }, f = [];
      for (const x of W.p) { const r = (s.p || {})[x.id], h = r && tRH(r); if (h === x.h) { u.marks.push(() => { P.p[x.id] = x.h; P.pb[x.id] = x.o; }); continue; } if (r && h !== P.p[x.id] && !(tGone(r) && tNewer(x.o, r))) { news('meta'); continue; } d.p[x.id] = Object.assign({}, x.o, { _t: now }); f.push(['p', x.id]); u.marks.push(() => { P.p[x.id] = x.h; P.pb[x.id] = x.o; }); }
      for (const x of W.pd) { const r = (s.p || {})[x.id], h = r && tRH(r); if (r && h !== T_DEL && h !== P.p[x.id]) { news('meta'); continue; } if (h !== T_DEL) { d.p[x.id] = Object.assign({ _del: 1, _t: now, at: x.at }, x.o ? { o: x.o } : {}); f.push(['p', x.id]); } u.marks.push(() => { P.p[x.id] = T_DEL; delete P.pb[x.id]; }); }
      for (const x of W.r) { const r = (s.r || {})[x.id], h = r && tRH(r); if (h !== x.h) { if (r && P.r[x.id] !== undefined && h !== P.r[x.id] && !tNewer(x.o, r)) { news('meta'); continue; } if (r && P.r[x.id] === undefined && !tGone(r)) { news('meta'); continue; } d.r[x.id] = Object.assign({}, x.o, { _t: now }); f.push(['r', x.id]); } u.marks.push(() => { P.r[x.id] = x.h; }); }
      for (const id of W.rd) { const r = (s.r || {})[id], h = r && tRH(r); if (r && h !== T_DEL && h !== P.r[id]) { news('meta'); continue; } if (h !== T_DEL) { d.r[id] = { _del: 1, _t: now, at: now }; f.push(['r', id]); } u.marks.push(() => { P.r[id] = T_DEL; }); }
      if (W.c) { if (s.c && tHash(s.c) !== P.c && tHash(s.c) !== W.c.h && (+s.c._at || 0) >= (W.c.o._at || 0)) news('meta'); else { d.c = W.c.o; f.push(['c']); u.marks.push(() => { P.c = W.c.h; }); } }
      if (W.g) { if (s.g && (+s.g._at || 0) > W.g.o._at) news('meta'); else { d.g = W.g.o; f.push(['g']); u.marks.push(() => { P.g = W.g.h; }); } }
      if (W.x) { if (s.x && s.x.resetAt > W.x.o.resetAt) news('meta'); else { d.x = W.x.o; f.push(['x']); u.marks.push(() => { P.x = W.x.h; }); } }
      send('meta', d, f);
    }
    if (names) {
      const s = docs[S + 'names'] || {}, d = { n: {} }, f = [];
      for (const x of W.nm) { const r = (s.n || {})[x.id]; if (x.v ? !r || tHash(r) !== x.h : r) { d.n[x.id] = x.v || Team.api.del(); f.push(['n', x.id]); } u.marks.push(() => { if (x.v) P.nm[x.id] = x.h; else delete P.nm[x.id]; }); }
      if (W.nx) { d.r = W.nx.o.r; d.c = W.nx.o.c; f.push(['r'], ['c']); u.marks.push(() => { P.nx = W.nx.h; }); }
      send('names', d, f);
    }
    const D = new Map(); const sh = k => { let x = D.get(k); if (!x) D.set(k, x = { d: { e: {} }, f: [] }); return x; }; const old = (k, id) => ((docs[S + k] || {}).e || {})[id];
    for (const x of W.e) {
      const r = old(x.k, x.id), q = x.from && old(x.from, x.id), pe = P.e[x.id], known = pe && pe[0], cur = r || q, h = cur && tRH(cur);
      if (cur && h !== x.h && h !== known && !tNewer(x.o, cur)) { news(r ? x.k : x.from); continue; }       // changed on another phone later than here
      if (!(r && tRH(r) === x.h)) { const o = Object.assign({}, x.o, { _t: now }); if (cur && !tGone(cur) && h !== known) { const ms = teamJoinMsgs(x.o, cur); if (ms.length) o.msgs = ms; } sh(x.k).d.e[x.id] = o; sh(x.k).f.push(['e', x.id]); }
      if (q) { sh(x.from).d.e[x.id] = Team.api.del(); sh(x.from).f.push(['e', x.id]); }
      u.marks.push(() => { P.e[x.id] = [x.h, x.k, tEdit(x.o)]; });
    }
    const reset = Date.parse(KH.data.resetAt || '') || 0;
    for (const x of W.ed) { const r = old(x.k, x.id), pe = P.e[x.id], h = r && tRH(r); if (r && h !== T_DEL && pe && h !== pe[0] && tEdit(r) > reset) { news(x.k); continue; } if (h !== T_DEL) { sh(x.k).d.e[x.id] = { _del: 1, _t: now, at: now }; sh(x.k).f.push(['e', x.id]); } u.marks.push(() => { P.e[x.id] = [T_DEL, x.k, now]; }); }
    for (const [k, x] of D) send(k, x.d, x.f);
    return ops;
  } };
}
function teamFolderUnits() {
  const P = Team.pushed, path = `shops/${Team.st.shop}/app/meta`; Team.dirty.folders = false; const up = [], del = [], seen = new Set();
  for (const f of state.folders) { seen.add(f.id); const h = tHash(f); if (P.f[f.id] !== h) up.push({ id: f.id, o: tClean(f), h }); } for (const id of Object.keys(P.f)) if (!seen.has(id) && P.f[id] !== T_DEL) del.push(id);
  if (!up.length && !del.length) return [];
  return [{ key: 'folders', what: 'Folder', paths: [path], back: () => { Team.dirty.folders = true; }, build(docs, u) {
    const s = (docs[path] || {}).f || {}, d = { f: {} }, f = [], now = Date.now();
    for (const x of up) { const r = s[x.id], h = r && tRH(r); if (r && h !== x.h && h !== P.f[x.id] && !tNewer(x.o, r)) { u.fresh.push(['app', { id: 'meta', data: docs[path] }]); continue; } if (h !== x.h) { d.f[x.id] = Object.assign({}, x.o, { _t: now }); f.push(['f', x.id]); } u.marks.push(() => { P.f[x.id] = x.h; }); }
    for (const id of del) { if (!s[id] || !tGone(s[id])) { d.f[id] = { _del: 1, _t: now, at: now }; f.push(['f', id]); } u.marks.push(() => { P.f[id] = T_DEL; }); }
    return f.length ? [{ path, data: d, fields: f }] : [];
  } }];
}

/* ---- notes: each on its own; new ones (the first time) in groups ---- */
async function teamNoteUnits() {
  const ids = [...Team.dirty.notes]; Team.dirty.notes.clear(); const out = []; let grp = null;
  for (const id of ids) {
    if (teamLater.has(id)) { Team.dirty.notes.add(id); continue; }      // something for it is waiting until the typing stops: join first
    let w; try { w = await teamNoteWork(id); } catch (e) { console.error(e); Team.dirty.notes.add(id); continue; } if (!w) continue;
    if (w.fresh && !Team.solo.has(id)) { if (!grp || grp.length >= 15 || grp.bytes + w.bytes > 1500000) { grp = []; grp.bytes = 0; out.push(grp); } grp.push(w); grp.bytes += w.bytes; } else out.push([w]);
  }
  return out.map(g => teamNoteUnit(g));
}
/* what of this note has not been sent yet (null = everything is there) */
async function teamNoteWork(id) {
  const P = Team.pushed, pn = P.n[id] || { m: '', s: {} }; let rec = await Store.get(id);
  if (!rec) { if (!pn.m || pn.gone || state.files.some(f => f.id === id) || state.trash.some(f => f.id === id)) return null; return { id, pn, del: true, bytes: 0 }; }
  const meta = state.files.find(f => f.id === id) || state.trash.find(f => f.id === id);
  if (!rec.own) { await noteLock(async () => { rec = await Store.get(id); if (!rec || rec.own) return; rec.own = Team.uid; rec.ownName = Team.st.name || (teamOwner() ? 'Owner' : 'Worker'); Team.applying++; const s = Store.set(id, rec); Team.applying--; await s; if (meta) { meta.own = rec.own; meta.ownName = rec.ownName; } }); if (!rec) return null; }
  if (teamWorker() && rec.own !== Team.uid) return null;             // never send someone else's note from a worker phone
  const tabs = teamSheetsOf(rec).map(s => { const o = teamSheetNorm(teamSheetObj(s)); return { sid: s.id, o: tClean(o), h: tHash(o) }; });
  if (!pn.m && !tabs.some(t => t.o.text.split('\n').some(l => l.trim() && !isDateLine(l)))) return null;       // new and still empty: sent once something is written
  const m = tClean(teamNoteMeta(rec, meta)), mh = tHash(m), have = new Set(tabs.map(t => t.sid)), gone = Object.keys(pn.s).filter(sid => !have.has(sid) && pn.s[sid] !== T_DEL);
  const diff = pn.m !== mh || pn.o !== rec.own || gone.length || tabs.some(t => pn.s[t.sid] !== t.h); if (!diff) return null;
  const ev = []; if (teamWorker() && pn.m && !Team.noLog) {
    const B = await teamBase(id), n = String(rec.title || 'Untitled').slice(0, 60); for (const t of tabs) if (pn.s[t.sid] !== t.h && B.s[t.sid]) for (const e of staffDiff(B.s[t.sid].text, t.o.text)) ev.push(Object.assign(e, { n }));
    for (const sid of gone) if (B.s[sid]) for (const l of String(B.s[sid].text || '').split('\n')) if (l.trim() && !isDateLine(l)) ev.push({ t: 'd', o: l.trim().slice(0, 120), n }); if (m.deletedAt && !(B.m && B.m.deletedAt)) ev.unshift({ t: 'x', n });
  }
  return { id, pn, own: rec.own, ownName: rec.ownName || '', m, mh, tabs, gone, fresh: !pn.m, bytes: tBytes(tabs.map(t => t.o)), title: rec.title, ev: ev.slice(0, 100) };
}
function teamNoteUnit(list) {
  const S = `shops/${Team.st.shop}/notes/`, P = Team.pushed; const save = new Map();
  return { key: 'note ' + list[0].id, log: list.some(w => w.ev && w.ev.length), what: 'Note "' + (list[0].title || 'Untitled') + '"' + (list.length > 1 ? ` + ${list.length - 1}` : ''), paths: list.map(w => S + w.id),
    back: () => list.forEach(w => Team.dirty.notes.add(w.id)), split: list.length > 1 ? () => list.forEach(w => Team.solo.add(w.id)) : null,
    done: async () => { for (const [id, s] of save) { const B = await teamBase(id); for (const [sid, o] of Object.entries(s.s)) { if (o) B.s[sid] = o; else delete B.s[sid]; } if (s.m) B.m = s.m; await teamSaveBase(id, B); } },
    build(docs, u) {
      const ops = [], now = Date.now(); save.clear();
      for (const w of list) {
        const path = S + w.id, d = docs[path], pn = w.pn, sv = { s: {}, m: null };
        if (w.del) { if (d) ops.push({ t: 'del', path }); u.marks.push(() => { P.n[w.id] = { m: '', s: {}, gone: 1 }; Store.remove('tb_' + w.id); }); continue; }
        const all = !d, S0 = (d && d.s) || {}, data = { s: {} }, f = [], hs = {}; let clash = false;                      // all: not on the server (any more) → send the whole note
        for (const t of w.tabs) {
          const r = S0[t.sid], rh = r ? tHash(teamSheetNorm(r)) : ''; if (!all && pn.s[t.sid] === t.h) continue;
          if (r && rh !== t.h && rh !== pn.s[t.sid] && !(tGone(r) && pn.s[t.sid] === T_DEL)) { clash = true; break; }     // somebody else wrote in this tab: join first
          if (rh !== t.h) { data.s[t.sid] = Object.assign({}, t.o, { _t: now, by: Team.st.name || '' }); f.push(['s', t.sid]); } hs[t.sid] = t.h; sv.s[t.sid] = t.o;
        }
        if (!clash) for (const sid of w.gone) { const r = S0[sid]; if (r && !tGone(r) && tHash(teamSheetNorm(r)) !== pn.s[sid]) { clash = true; break; } if (r && !tGone(r)) { data.s[sid] = { _del: 1, _t: now }; f.push(['s', sid]); } hs[sid] = T_DEL; sv.s[sid] = null; }
        const dmh = d && d.m ? tHash(d.m) : ''; if (!clash && (all || !dmh || pn.m !== w.mh)) { if (dmh && dmh !== w.mh && pn.m && dmh !== pn.m) clash = true; else { if (dmh !== w.mh) { data.m = Object.assign({}, w.m, { _t: now }); f.push(['m']); } sv.m = w.m; } }
        if (clash) { u.fresh.push(['notes', { id: w.id, data: d }]); u.marks.push(() => Team.dirty.notes.add(w.id)); continue; }
        if (!d || !d.own) { data.own = w.own; data.ownName = w.ownName; f.push(['own'], ['ownName']); }
        if (f.length) {
          const keep = d ? Object.entries(S0).filter(([sid]) => !(sid in data.s)).map(x => x[1]) : []; if (tBytes(keep) + tBytes(data) > T_MAX_DOC) throw Object.assign(new Error('Note bahut bada hai'), { code: 'too-big' });
          ops.push({ path, data, fields: f }); if (w.ev && w.ev.length) ops.push({ path: `shops/${Team.st.shop}/log/l${now.toString(36)}${Math.random().toString(36).slice(2, 10)}`, data: { uid: Team.uid, who: Team.st.name || '', at: now, ev: w.ev } });
        }
        save.set(w.id, sv); u.marks.push(() => { const cur = P.n[w.id] || {}; const s = Object.assign({}, cur.s || {}, hs); P.n[w.id] = Object.assign({}, cur, { m: sv.m ? w.mh : cur.m || dmh, s, o: (d && d.own) || w.own }); delete P.n[w.id].gone; });
      }
      return ops;
    } };
}
/* once after every start: is there anything on this phone that never reached the server?  (app closed, no internet …) */
async function teamCheckAll() {
  if (!teamOn()) return; if (teamOwner()) Team.dirty.kh = Team.dirty.folders = true; let i = 0;
  for (const f of [...state.files, ...state.trash]) { if (++i % 20 === 0) await new Promise(r => setTimeout(r, 0)); try { if (await teamNoteWork(f.id)) Team.dirty.notes.add(f.id); } catch (e) { console.error(e); } }
}

/* hooks: every local save of a note / folders / recycle bin tells the team (the khata: khSave → teamKhChanged) */
(function teamHooks() {
  const set = Store.set.bind(Store), rem = Store.remove.bind(Store);
  Store.set = async (k, v) => {
    const quiet = Team.applying > 0; const r = await set(k, v);
    if (teamOn() && !quiet) {
      if (k === 'folders') { Team.dirty.folders = true; teamPushSoon(); }
      else if (k === 'trash' || k === 'filesList') { for (const f of [...state.trash, ...state.files]) { const pn = Team.pushed.n[f.id], m = f.deletedAt || null; if (!pn || (pn.del || null) !== m) { (Team.pushed.n[f.id] = pn || { m: '', s: {} }).del = m; teamNoteChanged(f.id); } } }
      else if (v && typeof v === 'object' && v.id === k && (v.sheets || v.rows)) teamNoteChanged(k);          // what came from the cloud is already marked as sent, so nothing is found for it
    }
    return r;
  };
  Store.remove = async k => { const quiet = Team.applying > 0; const r = await rem(k); if (teamOn() && !quiet && /^file_/.test(k)) teamNoteChanged(k); return r; };
  const ss = window.setSetting; window.setSetting = function (k, v) { const r = ss.apply(this, arguments); if (teamOwner() && TEAM_SET_KEYS.includes(k)) { settings.teamSetAt = Date.now(); persistSettings(); teamKhChanged(); } return r; };
})();
window.addEventListener('online', () => { Team.online = true; if (teamOn()) { if (!Team.uid) teamConnect(); else { Team.netN = 0; teamPushSoon(300); } } });
window.addEventListener('offline', () => { Team.online = false; if (teamOn() && Team.status !== 'err') teamSetStatus('offline', 'Internet nahi hai – kaam chalta rahega, net aate hi sync'); });
document.addEventListener('visibilitychange', () => { if (!teamOn()) return; if (document.visibilityState === 'hidden') { flushSave().then(() => { clearTimeout(Team.timer); Team.timer = null; teamPush(); }); } else { teamSeen(); if (Team.uid) teamPushSoon(400); else teamConnect(); } });
setInterval(() => { if (teamOn() && (Team.dirty.kh || Team.dirty.notes.size) && !Team.timer) teamPushSoon(100); }, 60000);

/* what is wrong right now, in words (empty = everything fine) */
function teamTroubles() {
  const out = []; if (!teamOn()) return out; const add = (t, sub, bad) => out.push({ t, sub: sub || '', bad: bad !== false });
  if (Team.status === 'err') add('Team se connection nahi hai', Team.err);
  for (const b of Object.values(Team.bad)) add(`${b.what} server par nahi jaa raha`, b.code === 'too-big' ? 'Bahut bada ho gaya hai – purani lines naye note mein daalein' : /permission/.test(b.code) ? 'Server ne mana kiya' : b.msg);
  if (Team.since && Date.now() - Team.since > 10 * 60000 && navigator.onLine && !out.length) add('Sync ruka hua hai', `${Math.round((Date.now() - Team.since) / 60000)} minute se kuch badlav server par nahi pahunche – internet dekhein`);
  if (Team.skew) add(`Phone ki ghadi ${Math.abs(Math.round(Team.skew / 60000))} minute ${Team.skew > 0 ? 'peeche' : 'aage'} hai`, 'Phone ki Settings → Date & time → "Automatic" chalu karein');
  if (teamOwner()) { const old = Team.members.filter(m => m.active !== false && m.uid !== Team.uid && (m.ver || 0) < TEAM_VER); if (old.length) add(`Purana app: ${old.map(m => m.name || 'phone').join(', ')}`, 'In phones mein app update karein – tab naye suraksha niyam poori tarah laagu honge', false); }
  return out;
}

/* ---------------- codes ---------------- */
const TEAM_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function teamNewCode(n = 8) { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => TEAM_ABC[x % TEAM_ABC.length]).join('').replace(/(.{4})(?=.)/g, '$1-'); }
const teamNormCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12).replace(/(.{4})(?=.)/g, '$1-');

/* owner: start the team with everything on this phone */
async function teamCreate(shopName) {
  if (!teamConfig()) { toast('Server (Firebase) set nahi hai'); return false; }
  if (!(await teamConnect())) { toast('Internet chahiye – pehli baar server se judna zaroori hai'); return false; }
  const shop = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const name = (shopName || settings.khataShop || 'Meri dukaan').trim();
  try {
    await tLimit(Team.api.batch([{ path: `shops/${shop}`, data: { name, creator: Team.uid, createdAt: Date.now(), ownV: 2, minVer: TEAM_VER } }]), 20000);
    await tLimit(Team.api.batch([{ path: `shops/${shop}/members/${Team.uid}`, data: { role: 'owner', name: 'Owner', active: true, joinedAt: Date.now(), perms: {}, ver: TEAM_VER } }]), 20000);
  } catch (e) { console.error(e); toast('Team nahi bani: ' + (e.code || e.message || e)); return false; }
  Team.st = { shop, role: 'owner', uid: Team.uid, name: 'Owner', shopName: name, joinedAt: Date.now() };
  Team.pushed = teamEmptyPushed(); await Store.set('team_pushed', Team.pushed); await teamSaveState();
  settings.workerOn = false; settings.teamSetAt = Date.now(); persistSettings(); Team.bad = {}; Team.dirty.kh = true; Team.dirty.folders = true;
  teamListen(); await teamDo(teamCheckAll); await teamPush();
  toast('✓ Team ban gayi – ab workers ke liye code banayein');
  return true;
}
/* owner: a code for one phone (worker, or the owner's own second phone).  Works once, for 48 hours. */
async function teamMakeCode(o) {
  const code = teamNewCode(o.emergency ? 12 : 8);
  const data = { shop: Team.st.shop, role: o.role || 'worker', name: o.name || 'Worker', perms: o.perms || {}, active: true, createdAt: Date.now(), by: Team.uid }; if (o.emergency) data.emg = true; else data.exp = Date.now() + 48 * 3600e3;
  await tLimit(Team.api.batch([{ path: `invites/${code}`, data }, { path: `shops/${Team.st.shop}/codes/${code}`, data }]), 20000);
  return code;
}
async function teamCancelCode(code) { await tLimit(Team.api.batch([{ t: 'del', path: `invites/${code}` }, { t: 'del', path: `shops/${Team.st.shop}/codes/${code}` }]), 20000); }
async function teamSetMember(uid, patch) { const f = Object.keys(patch); await tLimit(Team.api.batch([{ path: `shops/${Team.st.shop}/members/${uid}`, data: patch, fields: f }]), 20000); }

/* any phone: join with a code.  This phone's own notes / khata are kept aside (can come back on leaving). */
async function teamJoin(codeIn) {
  const code = teamNormCode(codeIn); if (!/^[A-Z0-9]{4}(-[A-Z0-9]{4}){1,2}$/.test(code)) { toast('Code galat hai – 8 akshar, jaise K7M2-QX9P'); return false; }
  if (!teamConfig()) { toast('Server (Firebase) set nahi hai'); return false; }
  if (teamOn()) { toast('Ye phone pehle se ek team mein hai'); return false; }
  if (!(await teamConnect())) { toast('Internet chahiye – judne ke liye'); return false; }
  let inv; try { inv = await tLimit(Team.api.get('invites/' + code), 15000); } catch (e) { console.error(e); if (tNetErr(e)) { toast('Internet dheema hai – dobara try karein'); return false; } }
  if (!inv || !inv.active) { toast('Ye code kaam nahi kar raha – owner se naya code lein'); return false; }
  if (inv.exp && Date.now() > inv.exp) { toast('Ye code purana ho gaya (48 ghante) – owner se naya code lein'); return false; }
  try {                                                               // joining and using up the code is one step: a code can never work on two phones
    await tLimit(Team.api.batch([{ path: `shops/${inv.shop}/members/${Team.uid}`, data: { role: inv.role, name: inv.name, perms: inv.perms || {}, code, active: true, joinedAt: Date.now(), ver: TEAM_VER } },
      { path: `invites/${code}`, data: { active: false, usedBy: Team.uid, usedAt: Date.now() }, fields: ['active', 'usedBy', 'usedAt'] }]), 20000);
  } catch (e) { console.error(e); toast('Jud nahi paaye: ' + (tPermErr(e) ? 'code purana ya use ho chuka hai' : e.code || e.message || e)); return false; }
  // keep this phone's own data aside, start empty, then the shop's data comes in
  await flushSave(); await khLoad(); await khSaving;
  const keep = { files: [], folders: state.folders, trash: state.trash, khata: KH.data || (await Store.get('khata')), at: Date.now(), settings: {} };
  for (const k of ['workerOn', 'workerPerms', 'workerName', 'ownerHash', 'ownerSalt', 'ownerRec', 'khataMarks', ...TEAM_SET_KEYS]) keep.settings[k] = settings[k];
  for (const f of [...state.files, ...state.trash]) { const r = await Store.get(f.id); if (r) keep.files.push(r); }
  await Store.set('team_own_backup', keep);
  Team.applying++;
  try {
    for (const f of [...state.files, ...state.trash]) await Store.remove(f.id);
    state.files = []; state.trash = []; state.folders = []; await saveFileList(); await saveTrash(); await saveFolders();
    KH.data = khNormalize(null); KH.saved = 0; KH.ver++; await Store.set('khata', KH.data);
  } finally { Team.applying--; }
  Team.st = { shop: inv.shop, role: inv.role, uid: Team.uid, name: inv.name, joinedAt: Date.now(), member: { name: inv.name, perms: inv.perms, role: inv.role } };
  Team.pushed = teamEmptyPushed(); await Store.set('team_pushed', Team.pushed); await teamSaveState(); Team.bad = {}; Team.has.clear(); Team.nameSig = ''; Team.dirty.notes.clear(); Team.dirty.kh = false; Team.dirty.folders = false; Team.cleaned = false; settings.teamSetAt = 0; persistSettings();
  state.fileId = null; Team.khMode = ''; await khAutoOff();
  const first = new Promise(res => { Team.firstSync = res; setTimeout(res, 20000); });
  teamApplyLocalRole(); teamListen();
  await first;
  if (!state.fileId) await teamOpenSomething();
  khAfterChange();
  toast(`✓ "${Team.st.shopName || 'Team'}" se jud gaye`);
  return true;
}
/* a copy of this phone's own files made before joining must not be overwritten by the shop's data */
async function khAutoOff() { if (teamWorker() && GD.on) await GD.stop(); if (teamWorker() && Cloud.on) { const u = settings.cloudUri; for (const k of CLOUD_KEYS) settings[k] = k === 'cloudCount' ? 0 : ''; persistSettings(); const p = Cloud.plugin(); if (p) { try { await p.release({ uri: u }); } catch (e) {} } } }
/* this phone leaves (owner: the team stays in the cloud for the other phones) */
async function teamLeaveLocal(removed) {
  if (Team.leaving) return; Team.leaving = true;
  try {
    teamStop(); await flushSave(); const wasWorker = teamWorker(), api = Team.api, me = Team.uid, P = Team.pushed;
    try { await tLimit(Team.q || Promise.resolve(), 8000); } catch (e) {}
    const own = []; if (wasWorker) for (const f of state.files) { const r = await Store.get(f.id); if (r && (!r.own || r.own === me) && teamNoteUnsent(r, P.n[f.id] || {})) own.push(r); }
    if (wasWorker) { const l = Object.values((await staffMine()).k).filter(x => !x.ok && staffGood(x)); if (l.length) own.push({ id: newId(), title: 'khate ki entry', folder: '', createdAt: l[0].createdAt, updatedAt: new Date().toISOString(), sheets: [{ id: 'sh_1', name: 'Sheet 1', color: '', totalSettings: defaultTotal(), rows: l.map((x, i) => ({ id: 'row_' + (i + 1), text: `${x.pn} ${x.reasonName} ${x.amount}  // ${khShortDate(x.date)} ${x.mode}`.trim() })) }] }); }       // written here, never reached the server: stays on this phone
    Team.st = null; Team.member = null; Team.shop = null; Team.members = []; Team.invites = []; Team.bad = {}; Team.since = 0; Team.khMode = ''; Team.has.clear(); await Store.set('team_state', null); await Store.set('team_pushed', null);
    for (const k of await Store.keys()) if (/^tb_/.test(k)) await Store.remove(k); teamBases.clear(); await Store.remove('live_sent'); Live.sent = null; if (typeof staffForget === 'function') await staffForget();
    if (wasWorker) {
      const keep = await Store.get('team_own_backup');
      for (const f of [...state.files, ...state.trash]) await Store.remove(f.id);
      state.files = []; state.trash = []; state.folders = []; await KhSnap.wipe();
      if (keep) { for (const r of keep.files || []) await Store.set(r.id, r); state.files = (keep.files || []).filter(r => !(keep.trash || []).some(t => t.id === r.id)).map(metaOf); state.trash = keep.trash || []; state.folders = keep.folders || []; KH.data = khNormalize(keep.khata); }
      else KH.data = khNormalize(null);
      for (const r of own) { delete r.own; delete r.ownName; r.title = '⚠ Bheja nahi gaya – ' + (r.title || 'note'); await Store.set(r.id, r); state.files.unshift(metaOf(r)); }
      KH.saved = 0; KH.ver++; await saveFileList(); await saveTrash(); await saveFolders(); await Store.set('khata', KH.data);
      Object.assign(settings, { workerOn: false, workerPerms: {}, workerName: '' }, (keep && keep.settings) || {}); persistSettings(); Guard.last = null; try { applyWorker(); Guard.secure(); } catch (e) {}
      state.fileId = null; await teamOpenSomething(); khAfterChange();
    }
    Team.api = null; Team.uid = ''; if (api && api.stop) { try { await api.stop(); } catch (e) { console.error(e); } }
    teamSetStatus('off'); if (!removed) toast('Ye phone team se hat gaya');
  } finally { Team.leaving = false; }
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
      const HELP = { khataView: 'Band ho to us phone par sirf naam jaate hain – number aur hisaab nahi', khataBalance: 'Band ho to us phone par sirf naam jaate hain – number aur hisaab nahi', messages: 'Entry likhte hi grahak ko WhatsApp / SMS se hisaab, aur yaad dilana' }; const list = list0.filter(x => !(x[0] in TEAM_WORKER_OFF)).map(x => x[0] === 'khataAdd' ? ['collect', '💰', 'Khate mein entry karna (Diye / Mile)', true, 'Seedha khate mein jaati hai – aapko naam ke saath dikhegi. Badalna / delete karna sirf aapke paas'] : HELP[x[0]] ? [x[0], x[1], x[2], x[3], HELP[x[0]]] : x); if (!list.length) continue;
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
  const msg = `${APP.name} – ${Team.st.shopName || 'dukaan'} ki team mein judne ka code:\n\n${code}\n\n1. App install karein: ${Remote.link}\n2. App kholein → ⚙ Settings → Team / Multi-device → "Code se judein" → ye code daalein.\n\nCode ek hi phone mein chalega, 48 ghante tak.`;
  let qr = null; try { qr = qrCanvas(code, 220); } catch (e) {}
  Sheet.show(el('div', { class: 'tm-code' },
    el('h3', { text: role === 'owner' ? '🔐 Aapke doosre phone ka code' : `🔑 ${who} ka code` }),
    el('p', { class: 'msg', text: 'Ye code sirf ek phone ke liye hai aur 48 ghante chalega. Us phone mein: Settings → Team / Multi-device → "Code se judein". Code sirf usi ko dein jiska phone jodna hai.' }),
    el('div', { class: 'tm-big', id: 'teamCode', text: code }),
    qr ? el('div', { class: 'tm-qr' }, qr) : null,
    el('div', { class: 'sheet-actions' },
      el('button', { class: 'btn cancel', text: '📋 Copy', onclick: () => { copyText(code); toast('Code copy hua'); } }),
      el('button', { class: 'btn ok', text: '💬 WhatsApp', onclick: () => openLink('https://wa.me/?text=' + encodeURIComponent(msg)) }))));
}
/* phone lost or broken: with this code any new phone becomes the owner again */
async function teamEmergency() {
  if (!teamOwner()) return; let inv = Team.invites.find(i => i.emg && i.active && !Team.members.some(m => m.code === i.code)), code = inv && inv.code;
  if (!code) { if (!(await dialogConfirm({ title: '🛟 Emergency code banayein?', message: 'Aapka phone kho jaaye ya toot jaaye, to naye phone mein yahi code daal kar aap phir se owner ban jaayenge – sara khata aur notes wapas.\n\nIse kaagaz par likh kar ghar mein rakhein. Jiske paas ye code hoga wo owner ban sakta hai.', okText: 'Banayein' }))) return; try { code = await teamMakeCode({ role: 'owner', name: 'Owner', perms: {}, emergency: true }); } catch (e) { toast('Nahi bana: ' + (e.code || e.message)); return; } }
  Sheet.show(el('div', { class: 'tm-code' }, el('h3', { text: '🛟 Emergency code' }), el('p', { class: 'msg', text: 'Kaagaz par likh kar surakshit rakhein – kisi ko na dein. Naye phone mein: Settings → Team / Multi-device → "Code se judein". Ek baar chalta hai, uske baad naya banayein.' }), el('div', { class: 'tm-big', id: 'teamEmgCode', style: 'font-size:27px', text: code }),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn danger', text: 'Badlein', onclick: async () => { if (!(await dialogConfirm({ title: 'Naya code banayein?', message: 'Purana code turant band ho jaayega.', okText: 'Naya banayein' }))) return; try { await teamCancelCode(code); setTimeout(teamEmergency, 700); } catch (e) { toast('Nahi hua: ' + (e.code || e.message)); } } }), el('button', { class: 'btn ok', text: 'Likh liya ✓', onclick: () => Sheet.close() }))));
}
/* notes of one phone go to another one (worker got a new phone / the app was installed again) */
async function teamMoveNotes(from) {
  const files = [...state.files, ...state.trash].filter(f => f.own === from.uid); if (!files.length) { toast('Iske koi notes nahi hain'); return; } const to = Team.members.filter(m => m.uid !== from.uid && m.active !== false); if (!to.length) { toast('Pehle naya phone jodein'); return; }
  const k = await dialogMenu(`${from.name || 'Worker'} ke ${files.length} notes kisko dein?`, to.map(m => ({ key: m.uid, icon: m.role === 'owner' ? '🔐' : '👤', label: m.name || 'Worker', sub: m.uid === Team.uid ? 'ye phone' : m.role === 'owner' ? 'owner' : 'worker' }))); if (!k) return; const m = to.find(x => x.uid === k);
  try { await tLimit(Team.api.batch(files.filter(f => (Team.pushed.n[f.id] || {}).m).map(f => ({ path: `shops/${Team.st.shop}/notes/${f.id}`, data: { own: m.uid, ownName: m.name || 'Worker' }, fields: ['own', 'ownName'] }))), 25000); toast(`✓ ${files.length} notes ${m.name || ''} ko mil gaye`); } catch (e) { toast('Nahi hua: ' + (e.code || e.message)); }
}
async function teamLeaveFlow() {
  const un = Team.dirty.notes.size + staffUnsent();
  if (teamOwner()) {
    const other = Team.members.some(m => m.role === 'owner' && m.active !== false && m.uid !== Team.uid), emg = Team.invites.some(i => i.emg && i.active && !Team.members.some(m => m.code === i.code)), workers = Team.members.filter(m => m.role === 'worker' && m.active !== false);
    if (!other) {                                                      // nobody would be left who can open the shop
      const k = await dialogMenu('Aap is team ke akele owner hain', [!emg ? { key: 'emg', icon: '🛟', label: 'Pehle emergency code likh lein', sub: 'Baad mein kisi bhi phone se owner ban sakein' } : { key: 'go', icon: '📱', label: 'Is phone ko hatayein', sub: 'Baad mein emergency code se wapas aa sakte hain. Workers ka kaam chalta rahega.' }, { key: 'close', icon: '✕', label: 'Team poori tarah band karein', sub: workers.length ? `${workers.length} workers ke phone se bhi dukaan ka data hat jaayega. Is phone par sab bana rahega.` : 'Is phone par sab bana rahega', danger: true }]);
      if (k === 'emg') return teamEmergency(); if (!k) return;
      if (k === 'close') { if (!(await dialogConfirm({ title: 'Team band karein?', message: 'Workers ke phone turant alag ho jaayenge. Phir se chalane ke liye nayi team banani hogi.', okText: 'Band karein', danger: true }))) return; try { for (const m of workers) await teamSetMember(m.uid, { active: false }); } catch (e) { toast('Nahi hua – internet dekhein'); return; } }
    } else if (!(await dialogConfirm({ title: 'Is phone ko team se hatayein?', message: 'Ye phone team se alag ho jaayega. Data is phone par bana rahega.', okText: 'Hatayein', danger: true }))) return;
  } else if (!(await dialogConfirm({ title: 'Team chhodein?', message: 'Is phone se dukaan ka data hat jaayega aur phone ka apna purana data wapas aa jaayega.' + (un ? `\n\n⚠ ${un} note / entry abhi owner tak nahi pahunche – pehle internet chalu karke sync hone dein.` : ''), okText: 'Chhodein', danger: true }))) return;
  if (Team.api && Team.uid) { try { await tLimit(teamPush(), 15000); await tLimit(Team.api.batch([{ path: `shops/${Team.st.shop}/members/${Team.uid}`, data: { active: false, leftAt: Date.now() }, fields: ['active', 'leftAt'] }]), 10000); } catch (e) { console.error(e); } }
  await teamLeaveLocal(); teamRefreshPage();
}
async function teamNewMemberFlow(role) {
  if (!teamOwner()) return;
  if (role === 'owner') { try { const code = await teamMakeCode({ role: 'owner', name: 'Owner', perms: {} }); teamCodeSheet(code, 'Owner', 'owner'); } catch (e) { toast('Code nahi bana: ' + (e.code || e.message || e)); } return; }
  const name = el('input', { type: 'text', placeholder: 'Worker ka naam (jaise Ramu)', id: 'teamWName', autocomplete: 'off' });
  const ed = teamPermEditor(PERM_DEFAULT);
  Sheet.show(el('div', { class: 'tm-new' }, el('h3', { text: '👤 Naya worker jodein' }),
    el('label', { class: 'lbl', text: 'Naam' }), name,
    el('p', { class: 'msg', text: 'Worker khata book mein entry karta hai aur grahak ko turant WhatsApp / SMS se hisaab bhejta hai. Kisne kitna collection kiya aur kis grahak se – aapke notes ki list mein dikhta hai. Uske likhe notes khate mein sirf aap publish karte ho.' }), ed.box,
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
    el('p', { class: 'msg', text: (m.role === 'owner' ? 'Owner phone' : 'Worker') + (m.lastSeen ? ' · aakhri baar ' + khAgo(new Date(m.lastSeen).toISOString()) : '') + (m.uid === Team.uid ? ' · ye phone' : '') + ((m.ver || 0) < TEAM_VER ? ' · purana app' : '') }),
    m.role === 'worker' ? el('div', { class: 'chips' }, m.active !== false ? el('button', { class: 'chip', text: '📊 Kaam aur cash', onclick: () => { Sheet.onClose = null; Sheet.close(); Staff.uid = m.uid; setTimeout(() => openPage('staff'), 260); } }) : null, el('button', { class: 'chip', text: '📄 Iske notes doosre phone ko dein', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => teamMoveNotes(m), 260); } })) : null,
    el('label', { class: 'lbl', text: 'Naam' }), name,
    ed && m.active !== false ? ed.box : null,
    el('div', { class: 'sheet-actions' },
      m.uid !== Team.uid && m.active !== false ? el('button', { class: 'btn danger', id: 'teamRemove', text: 'Hatayein', onclick: async () => {
        if (!(await dialogConfirm({ title: `${m.name || 'Worker'} ko hatayein?`, message: 'Us phone se dukaan ka data turant hat jaayega (phone band ho to internet aate hi). Uske likhe notes aapke paas rahenge.', okText: 'Hatayein', danger: true }))) return;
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
  if (!Remote.teamsOpen()) { toast('Nayi team abhi band hai – thodi der baad dekhein. Baaki app poora chalta hai.', 5000); return; }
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
    wrap.append(el('div', { class: 'tm-head' }, el('div', {}, el('b', { text: Team.st.shopName || 'Team' }), el('span', { text: (teamOwner() ? 'Owner' : 'Worker: ' + (Team.st.name || '')) + (Team.lastSync ? ' · sync ' + khAgo(new Date(Team.lastSync).toISOString()) : '') })),
      el('span', { class: 'tm-st ' + cls, id: 'teamStatus', text: st })));
    if (Team.err) wrap.append(el('div', { class: 'p-note err', text: Team.err }));
    for (const t of teamTroubles()) if (t.sub !== Team.err) wrap.append(el('div', { class: 'p-note' + (t.bad ? ' err' : ''), text: t.t + (t.sub ? '\n' + t.sub : '') }));
    wrap.append(act('📊', teamOwner() ? 'Staff ka kaam aur cash' : 'Mera kaam', teamOwner() ? 'Aaj kisne kitna likha, kitna cash uske paas hai' : 'Aaj kya likha, kitna cash aapke paas hai', () => { Staff.uid = ''; openPage('staff'); }, 'teamStaff'));
    if (teamOwner()) {
      wrap.append(el('div', { class: 'p-section', text: 'Log (phones)' }));
      const ms = Team.members.slice().sort((a, b) => (a.role === 'owner' ? 0 : 1) - (b.role === 'owner' ? 0 : 1) || String(a.name).localeCompare(String(b.name)));
      for (const m of ms) {
        const on = Object.entries(Object.assign({}, PERM_DEFAULT, m.perms || {})).filter(x => x[1]).length;
        wrap.append(el('button', { class: 'p-item tm-m' + (m.active === false ? ' off' : ''), 'data-uid': m.uid, onclick: () => teamMemberSheet(m) }, pIcon(m.role === 'owner' ? '🔐' : '👤'),
          el('span', { class: 'p-txt' }, (m.name || 'Worker') + (m.uid === Team.uid ? ' (ye phone)' : ''), el('span', { class: 'p-sub', text: m.active === false ? 'Hataya gaya' : (m.role === 'owner' ? 'Owner – sab kuch' : `${on}/${PERM_LIST.length} permission chalu`) + (m.lastSeen ? ' · ' + khAgo(new Date(m.lastSeen).toISOString()) : '') }))));
      }
      wrap.append(act('＋', 'Naya worker jodein', 'Naam + permissions → ek code', () => teamNewMemberFlow('worker'), 'teamAddWorker'));
      wrap.append(act('📱', 'Apna doosra phone jodein', 'Owner ka code – us phone par bhi sab kuch', () => teamNewMemberFlow('owner'), 'teamAddOwner'));
      const hasEmg = Team.invites.some(i => i.emg && i.active && !Team.members.some(m => m.code === i.code));
      const open = Team.invites.filter(i => i.active && !i.emg && !Team.members.some(m => m.code === i.code));
      if (open.length) {
        wrap.append(el('div', { class: 'p-section', text: 'Code jo abhi use nahi hue' }));
        for (const i of open) wrap.append(el('div', { class: 'p-item tm-inv' }, pIcon('🔑'), el('span', { class: 'p-txt' }, `${i.code} · ${i.name}`, el('span', { class: 'p-sub', text: (i.role === 'owner' ? 'Owner phone' : 'Worker') + (i.exp ? (i.exp < Date.now() ? ' · purana ho gaya' : ` · ${Math.max(1, Math.round((i.exp - Date.now()) / 3600e3))} ghante baaki`) : '') })),
          el('button', { class: 'chip', text: 'Dikhayein', onclick: () => teamCodeSheet(i.code, i.name, i.role) }), el('button', { class: 'chip', text: '✕', onclick: async () => { try { await teamCancelCode(i.code); } catch (e) { toast('Nahi hua – internet dekhein'); } } })));
      }
      wrap.append(el('div', { class: 'p-section', text: 'Suraksha' }));
      wrap.append(act('🛟', 'Emergency code', hasEmg ? '✓ Bana hua hai – tap karke dekhein' : '⚠ Abhi nahi bana. Phone kho gaya to isi se team wapas milegi – likh kar rakhein', () => teamEmergency(), 'teamEmg'));
      const ld = Team.shop && Team.shop.lockDays !== undefined ? +Team.shop.lockDays : 7;
      wrap.append(el('div', { class: 'p-item col', style: 'cursor:default' }, el('div', { class: 'p-row' }, pIcon('🔒'), el('span', { class: 'p-txt' }, 'Worker ka phone bina internet kitne din chale', el('span', { class: 'p-sub', text: 'Uske baad app ek baar internet maangega – taaki hataye gaye worker ka phone hamesha na chalta rahe' }))), el('div', { class: 'chips' }, ...[[3, '3 din'], [7, '7 din'], [15, '15 din'], [30, '30 din'], [0, 'Hamesha']].map(([n, l]) => el('button', { class: 'chip' + (ld === n ? ' active' : ''), 'data-lock': n, text: l, onclick: async () => { try { await tLimit(Team.api.batch([{ path: 'shops/' + Team.st.shop, data: { lockDays: n }, fields: ['lockDays'] }]), 15000); if (Team.shop) Team.shop.lockDays = n; teamRefreshPage(); } catch (e) { toast('Nahi hua – internet dekhein'); } } })))));
    } else {
      const m = Team.member || Team.st.member || {}; const P = teamWorkerPerms(m.perms);
      wrap.append(el('div', { class: 'p-section', text: 'Aapki permissions (owner ne di hain)' }));
      wrap.append(el('div', { class: 'tm-plist' }, ...PERM_LIST.map(p => el('span', { class: 'tm-p ' + (P[p[0]] ? 'on' : 'off'), text: (P[p[0]] ? '✓ ' : '✕ ') + p[2] }))));
    }
    wrap.append(el('div', { class: 'p-section', text: 'Ye phone' }));
    wrap.append(act('ℹ', 'Connection jaanch karein', 'Server tak likh-padh kar dekhta hai', () => teamCheck(), 'teamCheck'));
    wrap.append(act('↻', 'Abhi sync karein', '', async () => { if (!Team.uid) await teamConnect(); await teamPush(); toast(Team.status === 'ok' ? '✓ Sync ho gaya' : (Team.err || 'Sync baaki')); }, 'teamSyncNow'));
    wrap.append(act('✕', teamWorker() ? 'Team chhodein' : 'Is phone ko team se hatayein', teamWorker() ? 'Phone ka apna purana data wapas aayega' : 'Is phone ka data bana rahega', () => teamLeaveFlow(), 'teamLeave', 'danger'));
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
