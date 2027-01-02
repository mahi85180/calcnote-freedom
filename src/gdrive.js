/* =====================================================================
   GMAIL LOGIN – everything (notes, khata, settings) is kept in the app's own hidden folder in the person's Google Drive
     cnf_{phone}_latest      the newest state, rewritten a moment after every change
     cnf_{phone}_2027-01-02  the state of that day: the last 10 days, and the first copy of each of the last 6 months
   Every phone writes only its own files, so an empty or a second phone can never overwrite the data of another one.
   ===================================================================== */
/* never leave this phone: lock, worker mode, chosen backup place, server address, WhatsApp state */
const G_LOCAL_KEYS = ['lock', 'lockDelay', 'pinHash', 'pinSalt', 'pinLen', 'lockBio', 'secureScreen', 'fbConfig', 'waOn', 'khataLinkOk', ...CLOUD_KEYS, 'workerOn', 'workerName', 'workerPerms', 'ownerHash', 'ownerSalt', 'ownerRec'];
const gSettings = () => { const s = {}; for (const k of Object.keys(DEFAULTS)) if (!G_LOCAL_KEYS.includes(k) && settings[k] !== undefined) s[k] = settings[k]; return s; };
function gApplySettings(s) { if (!s || typeof s !== 'object') return; for (const k of Object.keys(DEFAULTS)) if (k in s && !G_LOCAL_KEYS.includes(k) && typeof s[k] === typeof DEFAULTS[k] && Array.isArray(s[k]) === Array.isArray(DEFAULTS[k])) settings[k] = s[k]; persistSettings(); fmtCache.clear(); applySettings(); }
const gHash = s => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; } return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36); };
async function gPack(js) { const raw = new Blob([js]); if (!window.CompressionStream) return raw; try { return await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob(); } catch (e) { return raw; } }
async function gUnpack(buf) {
  const u = new Uint8Array(buf); if (u[0] !== 0x1f || u[1] !== 0x8b) return new TextDecoder().decode(u);
  if (window.DecompressionStream) { try { return await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); } catch (e) { /* below */ } }
  return new TextDecoder().decode(gInflate(u));                                                          // a phone with an old WebView
}
/* gzip → bytes (RFC 1951), for phones without DecompressionStream */
function gInflate(u) {
  let p = 10; const fl = u[3]; if (fl & 4) p += 2 + u[p] + (u[p + 1] << 8); if (fl & 8) { while (u[p++]); } if (fl & 16) { while (u[p++]); } if (fl & 2) p += 2;
  const n = u.length, size = (u[n - 4] | (u[n - 3] << 8) | (u[n - 2] << 16) | (u[n - 1] << 24)) >>> 0, out = new Uint8Array(size); let o = 0, bb = 0, bc = 0;
  const bits = k => { while (bc < k) { if (p >= n) throw new Error('short'); bb |= u[p++] << bc; bc += 8; } const v = bb & ((1 << k) - 1); bb >>>= k; bc -= k; return v; };
  const tree = L => { const c = new Uint16Array(16), off = new Uint16Array(16), sy = new Uint16Array(L.length); for (const l of L) c[l]++; c[0] = 0; for (let i = 1; i < 16; i++) off[i] = off[i - 1] + c[i - 1]; for (let i = 0; i < L.length; i++) if (L[i]) sy[off[L[i]]++] = i; return { c, sy }; };
  const sym = t => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const k = t.c[l]; if (code - k < first) return t.sy[idx + code - first]; idx += k; first = (first + k) << 1; code <<= 1; } throw new Error('code'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  let last = 0; while (!last) {
    last = bits(1); const ty = bits(2); if (ty === 0) { bb = 0; bc = 0; const len = u[p] | (u[p + 1] << 8); p += 4; out.set(u.subarray(p, p + len), o); o += len; p += len; continue; }
    let lt, dt; if (ty === 1) { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280); lt = tree(l); dt = tree(new Uint8Array(30).fill(5)); }
    else if (ty === 2) { const hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = new Uint8Array(19), O = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]; for (let i = 0; i < hc; i++) cl[O[i]] = bits(3); const ct = tree(cl), l = new Uint8Array(hl + hd); for (let i = 0; i < hl + hd;) { const s = sym(ct); if (s < 16) { l[i++] = s; continue; } let v = 0, k; if (s === 16) { v = l[i - 1]; k = 3 + bits(2); } else if (s === 17) k = 3 + bits(3); else k = 11 + bits(7); while (k--) l[i++] = v; } lt = tree(l.subarray(0, hl)); dt = tree(l.subarray(hl)); }
    else throw new Error('block');
    for (;;) { const s = sym(lt); if (s === 256) break; if (s < 256) { out[o++] = s; continue; } const len = LB[s - 257] + bits(LX[s - 257]), d = sym(dt), dist = DB[d] + bits(DX[d]); for (let i = 0; i < len; i++, o++) out[o] = out[o - dist]; }
  }
  return out;
}
const G_API = 'https://www.googleapis.com/drive/v3/files', G_UP = 'https://www.googleapis.com/upload/drive/v3/files';
const GD = {
  tok: '', tokAt: 0, busy: null, timer: null, first: 0,
  plugin() { return Native.on ? Native.p('GoogleDrive') : null; },
  get st() { if (!this._st) { try { this._st = JSON.parse(LS.get('cnf_gd', '')) || {}; } catch (e) { this._st = {}; } } return this._st; },
  save(o) { Object.assign(this.st, o); LS.set('cnf_gd', JSON.stringify(this.st)); },
  get on() { return !!this.st.email; },
  allowed() { return !(typeof teamWorker === 'function' && teamWorker()) && can('backup'); },               // a worker's phone never copies the shop's data anywhere
  /* the id lives in the native part, which Android never copies to another phone: a copied phone gets its own files */
  async dev() { if (!this.devOk) { const d = await this.plugin().device(); if (!d.id) throw new Error('device'); if (d.id !== this.st.dev) this.save({ dev: d.id, sig: '', day: '', n: 0 }); this.save({ phone: d.name || 'Phone' }); this.devOk = true; } return this.st.dev; },
  status() { const s = this.st; if (!s.email) return 'Login nahi hai'; if (s.err) return '⚠ ' + this.errText(s.err); return (s.dirty ? 'Naye badlav jaane wale hain' : '✓ Sab Google par surakshit') + (s.at ? ' · ' + khAgo(s.at) : ''); },
  errText(e) { return { login: 'Dobara login karna hoga', net: 'Internet aate hi bhej denge', full: 'Google Drive bhar gaya hai – jagah khaali karein', empty: 'Is phone mein data bahut kam hai, isliye purani copy nahi badli', setup: 'Google login abhi taiyaar nahi hai, thodi der baad koshish karein' }[e] || 'Abhi nahi bheja ja saka, dobara koshish hogi'; },
  async token(fresh) {
    if (!fresh && this.tok && Date.now() - this.tokAt < 40 * 60000) return this.tok; const p = this.plugin(); if (!p) throw Object.assign(new Error('app'), { g: 'setup' });
    try { const r = await p.token(); this.tok = r.token; this.tokAt = Date.now(); return this.tok; } catch (e) { const c = String((e && (e.code || e.message)) || ''); throw Object.assign(new Error(c), { g: /NEED_LOGIN|SIGNED_OUT|NO_SCOPE/.test(c) ? 'login' : !navigator.onLine || /network|: 7\b|timeout/i.test(String(e && e.message)) ? 'net' : 'setup' }); }
  },
  async call(url, opt) {
    for (let i = 0; ; i++) {
      const t = await this.token(i > 0), c = window.AbortController ? new AbortController() : null, tm = setTimeout(() => c && c.abort(), 90000); let r;
      try { r = await fetch(url, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + t }, opt && opt.headers), credentials: 'omit', signal: c ? c.signal : undefined })); } catch (e) { throw Object.assign(new Error('net'), { g: 'net' }); } finally { clearTimeout(tm); }
      if (r.ok) return r; if (r.status === 401 && i === 0) continue; const b = await r.text().catch(() => '');
      throw Object.assign(new Error(r.status + ' ' + b.slice(0, 200)), { st: r.status, g: r.status === 401 ? 'login' : /storageQuotaExceeded/.test(b) ? 'full' : /insufficientPermissions|insufficientScopes|ACCESS_TOKEN_SCOPE/.test(b) ? 'login' : /accessNotConfigured|SERVICE_DISABLED/.test(b) ? 'setup' : 'fail' });
    }
  },
  async list() {
    const out = []; let pt = ''; do { const j = await (await this.call(`${G_API}?spaces=appDataFolder&pageSize=200&fields=nextPageToken,files(id,name,size,modifiedTime,appProperties)${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`)).json(); out.push(...(j.files || [])); pt = j.nextPageToken || ''; } while (pt && out.length < 2000);
    return out.filter(f => /^cnf_/.test(f.name || '') && f.appProperties && +f.size > 20).map(f => ({ id: f.id, name: f.name, at: f.appProperties.at || f.modifiedTime, dev: f.appProperties.dev || '', phone: f.appProperties.phone || 'Phone', khate: +f.appProperties.khate || 0, notes: +f.appProperties.notes || 0, n: +f.appProperties.n || 0, day: (/_(\d{4}-\d\d-\d\d)$/.exec(f.name) || [])[1] || '' })).sort((a, b) => b.at.localeCompare(a.at));
  },
  /* one file, new or rewritten; Google's answer must name the size that was sent */
  async put(id, name, blob, props) {
    const meta = Object.assign({ name, appProperties: props }, id ? null : { parents: ['appDataFolder'] }), q = '&fields=id,size', m = id ? 'PATCH' : 'POST', u = G_UP + (id ? '/' + id : ''); let r;
    if (blob.size < 4.5e6) { const b = 'cnf' + Math.random().toString(36).slice(2) + Date.now(); r = await this.call(`${u}?uploadType=multipart${q}`, { method: m, headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`, blob, `\r\n--${b}--`]) }); }
    else { const s = await this.call(`${u}?uploadType=resumable${q}`, { method: m, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream' }, body: JSON.stringify(meta) }); const loc = s.headers.get('Location'); if (!loc || !/^https:\/\/www\.googleapis\.com\//.test(loc)) throw Object.assign(new Error('location'), { g: 'fail' }); r = await this.call(loc, { method: 'PUT', body: blob }); }
    const j = await r.json(); if (!j.id || +j.size !== blob.size) throw Object.assign(new Error('size'), { g: 'fail' }); return j.id;
  },
  /* something was saved on this phone */
  touch() {
    if (!this.on) return; if (!this.st.dirty) this.save({ dirty: 1 }); if (!this.first) this.first = Date.now();
    clearTimeout(this.timer); this.timer = setTimeout(() => this.run(false), Math.max(2000, Math.min(45000, this.first + 240000 - Date.now())));
  },
  soon(ms) { if (this.on && (this.st.dirty || !this.st.at)) { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(false), ms); } },
  run(manual) {
    if (!this.on || !this.plugin() || !this.allowed() || this.hold) return Promise.resolve(false); if (this.busy) return this.busy; clearTimeout(this.timer);
    this.busy = this._run(manual).catch(e => { console.error('google', e); this.save({ err: e.g || 'fail' }); if (manual) toast('⚠ ' + this.errText(e.g || 'fail'), 4500); if (this.st.dirty && e.g !== 'login') { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(false), 5 * 60000); } return false; }).then(r => { this.busy = null; if (pageStack.includes('gmail')) refreshOpenPage(); else if (pageStack.includes('khata')) refreshKhataPages(); return r; });
    return this.busy;
  },
  async _run(manual) {
    this.first = 0; this.save({ dirty: 0 });
    try {
      const d = await backupData(true), n = backupCount(d); delete d.auto; const at = d.exportedAt; delete d.exportedAt; const js0 = JSON.stringify(d), sig = gHash(js0), day = khToday();
      if (!manual && sig === this.st.sig && this.st.day === day && !this.st.err) return true;
      if (!manual && (this.st.n || 0) >= 3 && n <= 1) { this.save({ err: 'empty' }); return false; }             // never an (almost) empty copy over a good one
      const blob = await gPack(JSON.stringify(Object.assign(d, { exportedAt: at }))), who = await this.dev(), L = (await this.list()).filter(f => f.dev === who), props = { dev: who, phone: String(this.st.phone || 'Phone').slice(0, 40), at, n: String(n), khate: String(((d.khata && d.khata.parties) || []).length), notes: String((d.files || []).length) };
      const cur = L.find(f => !f.day); await this.put(cur && cur.id, `cnf_${who}_latest`, blob, props);
      if (!L.some(f => f.day === day) && n) await this.put('', `cnf_${who}_${day}`, blob, props);
      this.save({ at, sig, day, n, err: '' }); this.tidy(L).catch(e => console.error(e)); if (manual) toast('✓ Sab kuch Google par surakshit hai'); return true;
    } catch (e) { this.save({ dirty: 1 }); throw e; }
  },
  /* this phone's own daily copies: 10 newest days + the first of each of the last 6 months */
  async tidy(L) { const D = L.filter(f => f.day).sort((a, b) => b.day.localeCompare(a.day)), keep = new Set(D.slice(0, 10).map(f => f.id)), M = new Map(); for (const f of D) M.set(f.day.slice(0, 7), f.id); [...M.values()].slice(0, 6).forEach(id => keep.add(id)); for (const f of D) if (!keep.has(f.id)) await this.call(`${G_API}/${f.id}`, { method: 'DELETE' }); },
  async login(again) {
    const p = this.plugin(); if (!p) { toast('Gmail login sirf phone app mein chalta hai'); return false; } if (!this.allowed()) { toast('Worker phone par Gmail login nahi hota – dukaan ka data owner ke paas hai', 4500); return false; }
    let r; try { r = await p.login(again ? { email: this.st.email } : {}); } catch (e) { const c = String((e && (e.code || e.message)) || ''); console.error('login', e); if (!/CANCELLED/.test(c)) toast(/NO_SCOPE/.test(c) ? 'Google ki screen par Drive wala tick lagana zaroori hai – dobara koshish karein' : /NO_PLAY/.test(c) ? 'Is phone mein Google Play services nahi hai' : 'Gmail login nahi hua – internet dekh kar dobara koshish karein', 5000); return false; }
    this.tok = r.token; this.tokAt = Date.now(); const other = r.email !== this.st.email; this.save(Object.assign({ email: r.email, err: '', dirty: 1 }, other ? { sig: '', at: '', n: 0, day: '' } : null));
    toast('✓ Login ho gaya: ' + r.email); refreshOpenPage(); refreshKhataPages(); this.hold = true; let L = [], me = ''; try { me = await this.dev(); L = await this.list(); this.save({ err: '' }); } catch (e) { console.error(e); this.save({ err: e.g || 'fail' }); } finally { this.hold = false; }
    await khLoad(); const empty = !state.files.some(f => f.lines > 0) && !KH.data.parties.length, old = L.filter(f => f.dev !== me && !f.day && f.n);
    if (empty && old.length) { this.offer(old); return true; }
    await this.run(false); if (!this.st.err) toast('✓ Sab kuch Google par surakshit hai'); if (old.length && other) setTimeout(() => { if (!Sheet.isOpen) this.offer(old, true); }, 900); refreshOpenPage(); return true;
  },
  line(f) { return [f.khate ? `${f.khate} khate` : '', f.notes ? `${f.notes} note` : ''].filter(Boolean).join(' · ') || 'khaali'; },
  offer(L, full) {
    Sheet.show(el('div', { id: 'gOffer' }, el('h3', { text: '☁️ Is Gmail par aapka data hai' }), el('p', { class: 'msg', text: full ? 'Doosre phone ka data is phone mein jodna ho to chunein. Is phone ka kuch nahi mitega.' : 'Kaun sa data is phone mein laana hai?' }),
      el('div', { class: 'kh-list' }, ...L.slice(0, 6).map(f => el('button', { class: 'kh-row g-row', 'data-gid': f.id, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => this.bring(f, !full), 300); } }, el('span', { class: 'mid' }, el('b', { text: '📱 ' + f.phone }), el('small', { text: this.line(f) + ' · ' + khAgo(f.at) })), el('span', { text: '›' })))),
      el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: full ? 'Nahi, rehne dein' : 'Naya shuru karein', onclick: () => Sheet.close() }))), () => { this.soon(3000); });
  },
  /* all = an empty phone: the settings come back too */
  async bring(f, all) {
    if (this.hold) return 0; this.hold = true; toast('Data aa raha hai…', 8000);
    try { const txt = await gUnpack(await (await this.call(`${G_API}/${f.id}?alt=media`)).arrayBuffer()); const n = await importBackupText(txt, { quiet: !!all, settings: !!all }); await khLoad(); refreshOpenPage(); refreshKhataPages(); return n; }
    catch (e) { console.error(e); toast('⚠ Data nahi aaya: ' + this.errText(e.g || 'fail'), 5000); return 0; } finally { this.hold = false; this.touch(); }
  },
  async copies() {
    let L; toast('Dekh rahe hain…'); try { L = (await this.list()).filter(f => f.n); } catch (e) { toast('⚠ ' + this.errText(e.g || 'fail'), 4500); return; } if (!L.length) { toast('Google par abhi koi copy nahi'); return; } const me = await this.dev();
    Sheet.show(el('div', { id: 'gCopies' }, el('h3', { text: '🕘 Google par rakhi copy' }), el('p', { class: 'msg', text: 'Chuni hui copy mein se jo is phone mein nahi hai wo jud jayega. Abhi ka kuch nahi mitega.' }),
      el('div', { class: 'kh-list' }, ...L.slice(0, 40).map(f => el('button', { class: 'kh-row g-row', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => this.bring(f, false), 300); } }, el('span', { class: 'mid' }, el('b', { text: f.day ? khLongDate(f.day) : 'Sabse nayi · ' + khAgo(f.at) }), el('small', { text: (f.dev === me ? 'Ye phone' : '📱 ' + f.phone) + ' · ' + this.line(f) })), el('span', { text: '›' }))))));
  },
  async logout() {
    const left = this.st.dirty || this.st.err; if (left) await this.run(false); const bad = !!this.st.err;
    if (!(await dialogConfirm({ title: 'Gmail se logout karein?', message: (bad ? '⚠ Kuch naye badlav abhi Google par nahi pahunche.\n\n' : '') + 'Is phone ka data yahin rahega aur Google par rakhi copy bhi. Bas aage ke badlav Google par nahi jayenge.', okText: 'Logout', danger: true }))) return; await this.stop(); toast('Logout ho gaya'); refreshOpenPage(); refreshKhataPages();
  },
  async stop() { clearTimeout(this.timer); this.tok = ''; const dev = this.st.dev, phone = this.st.phone; this._st = { dev, phone }; this.save({}); const p = this.plugin(); if (p) { try { await p.logout(); } catch (e) {} } }
};
const dataSafe = () => GD.on || Cloud.on;
/* every change of notes, khata or settings */
{ const set = Store.set.bind(Store), per = persistSettings; Store.set = (k, v) => { const r = set(k, v); if (!/^(khsnap_|khata_snaps|team|staff_|sendq|cnf_)/.test(k)) GD.touch(); return r; }; persistSettings = function () { per(); GD.touch(); }; }
SETTINGS_PAGES.gmail = { title: 'Google account', render: body => {
  const s = GD.st, w = el('div', { class: 'g-page' });
  if (!Native.on) { w.append(el('p', { class: 'msg', text: 'Gmail login phone app mein chalta hai.' })); body.replaceChildren(w); return; }
  if (!GD.on) w.append(el('div', { class: 'g-card' }, el('h3', { text: 'Gmail se login karein' }), el('p', { text: 'Aapke saare note, khate aur settings aapke apne Google Drive mein surakshit rahenge. Phone kho jaaye ya badle, usi Gmail se login karte hi sab wapas.' }), el('button', { class: 'btn ok g-go', id: 'gLogin', text: 'Gmail se login karein', onclick: () => GD.login() })),
    el('p', { class: 'kk-note', text: 'App ko sirf apna ek alag, chhupa hua folder dikhta hai. Aapki photo, mail ya Drive ki doosri files nahi, aur password bhi nahi.' }));
  else w.append(el('div', { class: 'g-card' }, el('h3', { class: 'g-mail', text: s.email }), el('p', { id: 'gStatus', class: s.err ? 'g-bad' : 'g-ok', text: GD.status() }), s.err === 'login' ? el('button', { class: 'btn ok g-go', id: 'gAgain', text: 'Dobara login karein', onclick: () => GD.login(true) }) : el('button', { class: 'btn ok g-go', id: 'gNow', text: 'Abhi sync karein', onclick: () => GD.run(true) })),
    el('div', { class: 'kh-list' }, ...[['🕘', 'Purani copy dekhein / wapas laayein', 'Pichhle 10 din, aur doosre phone', () => GD.copies(), 'gList'], ['🔄', 'Doosre Gmail se login karein', 'Abhi: ' + s.email, () => GD.login(), 'gSwitch'], ['🚪', 'Logout', 'Data phone aur Google, dono jagah rahega', () => GD.logout(), 'gOut']].map(([i, a, b, f, id]) => el('button', { class: 'kh-row g-row', id, onclick: f }, el('span', { class: 'g-i', text: i }), el('span', { class: 'mid' }, el('b', { text: a }), el('small', { text: b })), el('span', { text: '›' })))),
    el('p', { class: 'kk-note', text: 'Har badlav ke kareeb ek minute baad apne aap sync hota hai. Internet na ho to aate hi.\nDo phone par ek saath kaam karna ho to Team ka istemal karein – ye har phone ki alag copy rakhta hai.' }));
  body.replaceChildren(w);
} };
/* once, on phones that were here before the login existed */
function gNews(tries = 0) {
  if (!Native.on || GD.on || !GD.allowed() || LS.get('cnf_gnews', '')) return; if (!state.files.some(f => f.lines > 0) && !(KH.data && KH.data.parties.length)) return;
  if (Sheet.isOpen || pageStack.length || document.hidden || document.activeElement === ED || $('#lock').classList.contains('open')) { if (tries < 30) setTimeout(() => gNews(tries + 1), 6000); return; } LS.set('cnf_gnews', '1');
  Sheet.show(el('div', { id: 'gNews' }, el('h3', { text: '☁️ Naya: Gmail se login' }), el('p', { class: 'msg', text: 'Saare note, khate aur settings aapke apne Google mein surakshit. Phone kho jaaye ya badle, usi Gmail se login karte hi sab wapas.' }),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Baad mein', onclick: () => Sheet.close() }), el('button', { class: 'btn ok', text: 'Login karein', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => GD.login(), 280); } }))));
}
