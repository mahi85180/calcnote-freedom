/* In-memory stand-in for Firestore, shared by several browser pages ("phones").
   Pages call it through an exposed binding; watches are pushed back with page.evaluate. */
function createFbMock() {
  const docs = new Map(); const watchers = []; let uidN = 0;
  const parent = p => p.split('/').slice(0, -1).join('/');
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  function setPath(obj, path, val) { const ks = path.split('.'); let o = obj; for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; } if (val && val.__del) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = clone(val); }
  function getPath(obj, path) { return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }
  const strip = v => { if (v && typeof v === 'object' && !Array.isArray(v)) { const o = {}; for (const k in v) if (!(v[k] && v[k].__del)) o[k] = strip(v[k]); return o; } return v; };
  function notify(changed) {
    for (const w of watchers) {
      if (!w.page.online) { for (const p of changed) w.missed.add(p); continue; }
      const hit = changed.filter(p => w.isCol ? parent(p) === w.path : p === w.path); if (!hit.length) continue;
      send(w, hit);
    }
  }
  function send(w, paths) {
    const payload = w.isCol ? paths.map(p => ({ id: p.split('/').pop(), data: clone(docs.get(p)) || null })) : clone(docs.get(w.path)) || null;
    w.page.evaluate(([id, pl]) => window.__fbPush && window.__fbPush(id, pl), [w.id, payload]).catch(() => {});
  }
  const api = {
    async call(page, op, a) {
      if (op === 'init') { page.uid = page.uid || 'u' + (++uidN); return page.uid; }
      if (!page.online && op !== 'watch' && op !== 'unwatch') throw Object.assign(new Error('offline'), { code: 'unavailable' });
      if (op === 'get') return clone(docs.get(a.path)) || null;
      if (op === 'batch') {
        api.writes = (api.writes || 0) + a.ops.length; (api.log = api.log || []).push(page.nm + ' ' + a.ops.map(o => o.path.split('/').slice(2).join('/') + (o.fields ? '[' + o.fields.join(',') + ']' : '')).join(' ; ')); const changed = [];
        for (const o of a.ops) {
          if (o.t === 'del') { docs.delete(o.path); changed.push(o.path); continue; }
          let cur = docs.get(o.path);
          if (o.fields) { cur = cur ? clone(cur) : {}; for (const f of o.fields) setPath(cur, f, getPath(o.data, f)); }
          else if (o.merge) cur = Object.assign(cur ? clone(cur) : {}, strip(o.data));
          else cur = strip(clone(o.data));
          docs.set(o.path, cur); changed.push(o.path);
        }
        if (a.ops.length > 500) throw new Error('batch too big');
        notify([...new Set(changed)]); return true;
      }
      if (op === 'watch') {
        const w = { id: a.id, path: a.path, isCol: a.path.split('/').length % 2 === 1, page, missed: new Set() }; watchers.push(w);
        const init = w.isCol ? [...docs.keys()].filter(p => parent(p) === a.path) : [a.path];
        if (page.online) setTimeout(() => send(w, init), 0); else init.forEach(p => w.missed.add(p));
        return true;
      }
      if (op === 'unwatch') { const i = watchers.findIndex(w => w.id === a.id && w.page === page); if (i >= 0) watchers.splice(i, 1); return true; }
    },
    setOnline(page, on) { page.online = on; if (on) for (const w of watchers) if (w.page === page && w.missed.size) { const m = [...w.missed]; w.missed.clear(); const hit = m.filter(p => w.isCol ? parent(p) === w.path : p === w.path); if (hit.length) send(w, hit); } },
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
    async get(path) { return await window.__fb('get', { path }); },
    del: () => ({ __del: 1 }),
    async batch(ops) {
      ops = JSON.parse(JSON.stringify(ops));
      queue.push(1);
      try {
        for (;;) {                                         // like Firestore: the promise ends when the server has it
          try { await window.__fb('batch', { ops }); return; }
          catch (e) { if (!/offline/.test(String(e && e.message || e))) throw e; await new Promise(r => window.addEventListener('online', r, { once: true })); }
        }
      } finally { queue.pop(); }
    },
    watch(path, cb) { const id = 'w' + (++n); cbs.set(id, cb); window.__fb('watch', { id, path }); return () => { cbs.delete(id); window.__fb('unwatch', { id }); }; },
    pending: () => queue.length
  };
  return A;
})();`;
module.exports = { createFbMock, PAGE_ADAPTER };
