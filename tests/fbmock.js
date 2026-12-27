/* In-memory stand-in for Firestore, shared by several browser pages ("phones").
   Pages call it through an exposed binding; watches are pushed back with page.evaluate. */
function createFbMock() {
  const docs = new Map(); const watchers = []; let uidN = 0;
  const parent = p => p.split('/').slice(0, -1).join('/');
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const seg = f => Array.isArray(f) ? f : String(f).split('.');
  function setPath(obj, path, val) { const ks = seg(path); let o = obj; for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; } if (val && val.__del) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = val && val.__now ? Date.now() : clone(val); }
  function getPath(obj, path) { return seg(path).reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }
  const strip = v => { if (v && v.__now) return Date.now(); if (v && typeof v === 'object' && !Array.isArray(v)) { const o = {}; for (const k in v) if (!(v[k] && v[k].__del)) o[k] = strip(v[k]); return o; } return v; };
  function notify(changed) {
    for (const w of watchers) {
      if (!w.ready) continue;                                          // the first answer (with everything) is still on its way
      if (!w.page.online) { for (const p of changed) w.missed.add(p); continue; }
      const hit = changed.filter(p => (w.isCol ? parent(p) === w.path : p === w.path) && api.sees(w, p)); if (!hit.length) continue;
      send(w, hit);
    }
  }
  function send(w, paths) {
    const payload = w.isCol ? paths.map(p => { const d = docs.get(p); return { id: p.split('/').pop(), data: d && match(w, d) ? clone(d) : null }; }) : clone(docs.get(w.path)) || null;
    w.page.evaluate(([id, pl]) => window.__fbPush && window.__fbPush(id, pl), [w.id, payload]).catch(() => {});
  }
  const match = (w, d) => !w.where || (d && d[w.where[0]] === w.where[2]);
  const api = {
    // what a page may read (mirrors firestore.rules for the parts the tests need)
    canRead(page, p) {
      const m = /^shops\/([^/]+)\/(\w+)\/([^/]+)$/.exec(p); if (!m) return true;
      const mem = docs.get(`shops/${m[1]}/members/${page.uid}`); if (!mem || mem.active === false) return m[2] === 'members' && m[3] === page.uid;
      if (mem.role === 'owner') return true;
      const pr = mem.perms || {}, legacy = ((docs.get('shops/' + m[1]) || {}).minVer || 0) < 50;
      if (m[2] === 'kh') return m[3] === 'names' || (pr.khataView !== false && pr.khataBalance !== false) || (legacy && (m[3] === 'meta' || pr.khataView !== false));
      if (m[2] === 'notes') { const d = docs.get(p); return !d || d.own === page.uid; }
      if (m[2] === 'app') return m[3] === 'ping_' + page.uid;
      if (m[2] === 'work' || m[2] === 'cash' || m[2] === 'members') return m[3] === page.uid;
      return false;
    },
    // what a page may write (the important parts of firestore.rules)
    canWrite(page, op, next) {
      const p = op.path; let m = /^shops\/([^/]+)\/(\w+)\/([^/]+)$/.exec(p); const cur = docs.get(p);
      const member = s => { const x = docs.get(`shops/${s}/members/${page.uid}`); return x && x.active !== false ? x : null; }, owner = s => { const x = member(s); return !!x && x.role === 'owner'; };
      if (!m) { m = /^(invites|pub|shops)\/([^/]+)$/.exec(p); if (!m) return false; if (m[1] === 'pub') return owner((cur || next || {}).sh); if (m[1] === 'invites') return owner((cur || next || {}).shop) || (cur && cur.active && next && next.active === false && next.usedBy === page.uid); return cur ? owner(m[2]) : next && next.creator === page.uid; }
      if (m[2] === 'members') { if (owner(m[1])) return op.t !== 'del'; if (m[3] !== page.uid || op.t === 'del') return false; const sh = docs.get('shops/' + m[1]) || {}; if (cur && cur.active !== false) return (op.fields || []).every(f => ['lastSeen', 'device', 'ver', 'srv'].includes(seg(f)[0])) || (next && next.active === false); if (!cur && sh.creator === page.uid) return true; const inv = docs.get('invites/' + (next || {}).code); return !!inv && inv.shop === m[1] && inv.active === true && !(inv.exp && Date.now() > inv.exp) && inv.role === next.role; }
      if (owner(m[1])) return !(m[2] === 'work' && m[3] !== page.uid) && !(m[2] === 'log' && cur && op.t !== 'del');
      if (!member(m[1])) return false;
      if (m[2] === 'notes') return (!cur || cur.own === page.uid) && (op.t === 'del' ? !!cur : next.own === page.uid);
      if (m[2] === 'work') return m[3] === page.uid;
      if (m[2] === 'log') return !cur && op.t !== 'del' && next.uid === page.uid;
      return m[2] === 'app' && m[3] === 'ping_' + page.uid;
    },
    deny(page, p) { (api.denied = api.denied || []).push(page.nm + ' ' + p); return Object.assign(new Error('permission-denied ' + p), { code: 'permission-denied' }); },
    write(page, ops) {                                               // all or nothing
      if (ops.length > 500) throw new Error('batch too big'); const next = new Map(), changed = [];
      for (const o of ops) {
        const has = next.has(o.path), at = has ? next.get(o.path) : docs.get(o.path); let cur = at ? clone(at) : undefined;
        if (o.t === 'del') cur = undefined;
        else if (o.fields) { cur = cur || {}; for (const f of o.fields) setPath(cur, f, getPath(o.data, f)); }
        else if (o.merge) cur = Object.assign(cur || {}, strip(o.data)); else cur = strip(clone(o.data));
        if (!api.canWrite(page, o, cur)) throw api.deny(page, o.path);
        if (cur && JSON.stringify(cur).length > 1048576) throw Object.assign(new Error('document too big'), { code: 'invalid-argument' });
        next.set(o.path, cur); changed.push(o.path);
      }
      api.writes = (api.writes || 0) + ops.length; (api.log = api.log || []).push(page.nm + ' ' + ops.map(o => o.path.split('/').slice(2).join('/') + (o.fields ? '[' + o.fields.map(f => seg(f).join('.')).join(',') + ']' : '')).join(' ; '));
      for (const [p, v] of next) if (v === undefined) docs.delete(p); else docs.set(p, v);
      notify([...new Set(changed)]);
    },
    sees(w, p) { return (!w.where || match(w, docs.get(p) || {}) || !docs.get(p)) && (w.where ? true : api.canRead(w.page, p)); },
    async call(page, op, a) {
      if (op === 'init') { page.uid = page.uid || 'u' + (++uidN); return page.uid; }
      if (!page.online && op !== 'watch' && op !== 'unwatch') throw Object.assign(new Error('offline'), { code: 'unavailable' });
      if (op === 'get') { if (!api.canRead(page, a.path)) throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' }); return clone(docs.get(a.path)) || null; }
      if (op === 'batch') { api.write(page, a.ops); return true; }
      if (op === 'read') { const out = {}, ver = {}; for (const p of a.paths) { if (!api.canRead(page, p)) throw api.deny(page, p); out[p] = clone(docs.get(p)) || null; ver[p] = JSON.stringify(docs.get(p) || null); } api.reads = (api.reads || 0) + a.paths.length; return { docs: out, ver }; }
      if (op === 'commit') { if (api.fail && api.fail(page, a)) throw Object.assign(new Error('refused by the test'), { code: 'internal-test' }); for (const p of Object.keys(a.ver)) if (JSON.stringify(docs.get(p) || null) !== a.ver[p]) return { again: true }; if (a.ops.length) api.write(page, a.ops); return { ok: true }; }
      if (op === 'list') { const o = a.o || {}; let l = [...docs.keys()].filter(p => parent(p) === a.path && api.canRead(page, p)).map(p => Object.assign({ id: p.split('/').pop() }, clone(docs.get(p)))); if (o.where) l = l.filter(d => d[o.where[0]] === o.where[2]); if (o.order) l.sort((x, y) => y[o.order] - x[o.order]); return o.limit ? l.slice(0, o.limit) : l; }
      if (op === 'watch') {
        const w = { id: a.id, path: a.path, isCol: a.path.split('/').length % 2 === 1, page, missed: new Set(), where: a.where }; watchers.push(w);
        if (w.isCol && !w.where && /\/(kh|notes|app|members|codes|log|work)$/.test(a.path) && [...docs.keys()].some(p => parent(p) === a.path && !api.canRead(page, p))) throw api.deny(page, a.path);
        if (!w.isCol && !api.canRead(page, a.path)) throw api.deny(page, a.path);
        const init = () => w.isCol ? [...docs.keys()].filter(p => parent(p) === a.path && match(w, docs.get(p))) : [a.path];
        if (page.online) setTimeout(() => { w.ready = true; send(w, init()); }, 0); else { w.ready = true; w.first = true; init().forEach(p => w.missed.add(p)); }      // an empty collection answers too
        return true;
      }
      if (op === 'unwatch') { const i = watchers.findIndex(w => w.id === a.id && w.page === page); if (i >= 0) watchers.splice(i, 1); return true; }
    },
    setOnline(page, on) { page.online = on; if (on) for (const w of watchers) if (w.page === page && (w.missed.size || w.first)) { const first = w.first; w.first = false; const m = [...w.missed]; w.missed.clear(); const hit = m.filter(p => w.isCol ? parent(p) === w.path : p === w.path); if (hit.length || first) send(w, hit); } },
    docs
  };
  return api;
}
/* runs inside the page: the adapter the app uses instead of Firebase (queues writes while offline, like Firestore) */
const PAGE_ADAPTER = `
window.TeamTestAdapter = (() => {
  const cbs = new Map(); let n = 0; const queue = [];
  window.__fbPush = (id, pl) => { const c = cbs.get(id); if (c) c(pl, { fromCache: false, hasPendingWrites: queue.length > 0 }); };
  const A = {
    async init() { return await window.__fb('init', {}); },
    async get(path) { return await window.__fb('get', { path }); }, async list(path, o) { return await window.__fb('list', { path, o }); },
    del: () => ({ __del: 1 }), now: () => ({ __now: 1 }), async stop() { A.stopped = (A.stopped || 0) + 1; cbs.clear(); },
    async tx(paths, build) { for (let i = 0; i < 6; i++) { const r = await window.__fb('read', { paths }); const ops = JSON.parse(JSON.stringify(build(r.docs) || [])); const c = await window.__fb('commit', { ops, ver: r.ver }); if (!c.again) return; } throw Object.assign(new Error('aborted'), { code: 'aborted' }); },
    async batch(ops) {
      ops = JSON.parse(JSON.stringify(ops));
      queue.push(1);
      try {
        for (;;) {                                         // like Firestore: the promise ends when the server has it
          try { await window.__fb('batch', { ops }); return; }
          catch (e) { if (!/offline/.test(String(e && e.message || e))) throw e; await new Promise(r => { window.addEventListener('online', r, { once: true }); setTimeout(r, 400); }); }
        }
      } finally { queue.pop(); }
    },
    watch(path, cb, err, where) { const id = 'w' + (++n); cbs.set(id, cb); window.__fb('watch', { id, path, where }).catch(e => err && err(e)); return () => { cbs.delete(id); window.__fb('unwatch', { id }); }; },
    pending: () => queue.length
  };
  return A;
})();`;
module.exports = { createFbMock, PAGE_ADAPTER };
