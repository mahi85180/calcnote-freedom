/* The real Firebase SDK (vendor/firebase.bundle.js) against the Firestore + Auth emulators with the real firestore.rules.
   npx firebase emulators:exec --only firestore,auth --project demo-calcnote "node tests/live-test.js" */
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 700) : '')); } };
const DOCS = path.join(__dirname, '..', 'docs'), CFG = { apiKey: 'demo-key', projectId: 'demo-calcnote', appId: '1:1:web:1', emulator: '127.0.0.1' }, REST = 'http://127.0.0.1:8080/v1/projects/demo-calcnote/databases/(default)/documents/';
(async () => {
  const args = ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests'];         // the page may talk to the emulators on this computer
  const browser = await chromium.launch(Object.assign({ args }, process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const ready = p => p.waitForFunction(() => window.__cnfReady, null, { timeout: 20000 });
  async function phone(name) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', bypassCSP: true });
    await ctx.route('https://app.local/**', r => { const u = new URL(r.request().url()); const f = path.join(DOCS, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
    const p = await ctx.newPage(); p.errs = []; p.nm = name; p.ctx = ctx; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|Could not reach Cloud Firestore|WebChannel/.test(m.text())) console.log(`   [${name}] ${m.text().slice(0, 260)}`); });
    await p.goto('https://app.local/'); await ready(p); p.setDefaultTimeout(10000); await p.evaluate(c => { settings.fbConfig = JSON.stringify(c); settings.dateOnNew = false; persistSettings(); }, CFG); return p;
  }
  const until = async (p, fn, arg, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { if (await p.evaluate(fn, arg)) return true; } catch (e) {} if (Date.now() > end) return false; await wait(200); } };
  const quiet = async (l, ms = 40000) => { const end = Date.now() + ms; let n = 0; while (Date.now() < end) { const s = await Promise.all(l.map(p => p.evaluate(() => teamOn() && !Team.dirty.kh && !Team.dirty.notes.size && !Team.pushing && !Team.timer && Team.status === 'ok').catch(() => false))); if (s.every(Boolean)) { if (++n > 3) return true; } else n = 0; await wait(250); } return false; };
  const st = p => p.evaluate(() => [Team.status, Team.err, Team.dirty.kh, [...Team.dirty.notes], Object.values(Team.bad)]);
  const code = (p, o) => p.evaluate(o => teamMakeCode(o), o), join = (p, c) => p.evaluate(c => teamJoin(c), c);
  const pubOf = async id => { const r = await fetch(REST + 'pub/' + id); return { s: r.status, d: r.ok ? JSON.parse((await r.json()).fields.j.stringValue) : null }; };

  console.log('\n[Live] owner, second owner phone, worker – real SDK, real rules');
  const A = await phone('A'), B = await phone('B'), W = await phone('W');
  await A.evaluate(async () => { await khLoad(); await khUpsertParty({ name: 'Gopi', phone: '9876543210' }); await khUpsertParty({ name: 'Suri', phone: '9876500000' }); setSetting('khataShop', 'Sharma Kirana'); setSetting('khataUpi', 'a@upi'); await createFile('Hisab', ['20/12/2026', 'gopi 500', 'suri 40']); await flushSave(); });
  ok(await A.evaluate(() => teamCreate('Dukaan')), 'Team made', await st(A)); ok(await quiet([A]), 'Everything sent', await st(A));
  ok(await join(B, await code(A, { role: 'owner', name: 'Owner', perms: {} })), 'Second owner phone joins in one step', await st(B));
  ok(await until(B, () => state.files.some(f => f.title === 'Hisab') && KH.data.parties.length === 2 && settings.khataUpi === 'a@upi'), 'It gets notes, khata, settings');
  const cw = await code(A, { role: 'worker', name: 'Ramu', perms: { khataView: true, khataBalance: true, editOld: true } }); ok(await join(W, cw), 'Worker joins', await st(W)); ok(await until(W, () => KH.data.parties.length === 2), 'Worker sees the khata');
  const X = await phone('X'); ok(await join(X, cw) === false, 'The same code on another phone is refused by the server');
  await A.evaluate(async () => { const f = state.files.find(x => x.title === 'Hisab'); if (state.fileId !== f.id) await openFile(f.id); await khApplyPlan(khPlan()); });
  ok(await until(W, () => khBalance(khResolve('gopi').id) === 500), 'Published on A → worker sees ₹500');
  await W.evaluate(async () => { await createFile('Ramu note', ['20/12/2026', 'gopi 30', 'suri 20']); await flushSave(); }); ok(await until(A, () => state.files.some(f => f.title === 'Ramu note')), 'Worker’s new note reaches the owner', await st(W));
  await W.evaluate(async () => { const f = state.files.find(x => x.title === 'Ramu note'); if (state.fileId !== f.id) await openFile(f.id); setValue('20/12/2026\ngopi 35\n'); changed(); await flushSave(); }); await quiet([W]); ok(await until(A, async () => { const f = state.files.find(x => x.title === 'Ramu note'); return sheetsFromRecord(await Store.get(f.id))[0].text.trim() === '20/12/2026\ngopi 35'; }), 'His change arrives');
  const log = await A.evaluate(async () => { const l = await staffLoadLog(true); return l.flatMap(x => x.ev || []); }); ok(log.some(e => e.t === 'c' && e.o === 'gopi 30' && e.l === 'gopi 35') && log.some(e => e.t === 'd' && e.o === 'suri 20'), 'Owner sees: "gopi 30 → gopi 35", "suri 20" deleted', log);
  await W.evaluate(async () => { await staffPromise(khResolve('gopi'), { date: '2027-01-05', amt: 200, note: 'tankhwah' }); }); ok(await until(A, () => (khResolve('gopi').due || {}).date === '2027-01-05'), 'A promise noted by the worker reaches the khata');
  await A.evaluate(u => { staffSaveCash(u, { from: khToday(), open: 100 }, [['from'], ['open']]); staffSaveCash(u, { h: { x1: { at: Date.now(), amt: 60 } } }, [['h', 'x1']]); }, await W.evaluate(() => Team.uid)); ok(await until(W, async () => { const c = await staffCash(Team.uid); return c && c.left === 40; }), 'Cash ledger: worker sees what the owner wrote', await W.evaluate(() => staffCash(Team.uid)));

  console.log('\n[Live] customer page');
  const lid = await A.evaluate(async () => { const p = khResolve('gopi'); const ok = await Live.put([p]); return ok.has(p.id) ? p.lid : ''; }); const pg = await pubOf(lid); ok(lid.length === 14 && pg.s === 200 && pg.d.b === 500 && pg.d.n === 'Gopi', 'Statement is online, readable with the link only', pg); ok((await fetch(REST + 'pub')).status === 403, 'The list of all pages cannot be read');
  await A.evaluate(() => Live.renew(khResolve('gopi'))); ok((await pubOf(lid)).s === 404, 'After "new link" the old one is dead');

  console.log('\n[Live] without internet');
  await A.ctx.setOffline(true); await A.evaluate(async () => { const e = KH.data.entries.find(x => x.amount === 40); e.amount = 45; e.updatedAt = new Date().toISOString(); await khSave(); await createFile('Offline note', ['20/12/2026', 'gopi 7']); await flushSave(); await khSaving; }); await wait(2500);
  await A.ctx.setOffline(false); await A.reload(); await ready(A);
  ok(await until(B, () => state.files.some(f => f.title === 'Offline note') && khBalance(khResolve('suri').id) === 45, null, 40000), 'App closed offline, opened again → note and change arrive', [await st(A), await B.evaluate(() => khBalance(khResolve('suri').id))]);
  const uids = [await A.evaluate(() => Team.uid), await A.evaluate(() => Team.st.uid)]; ok(uids[0] === uids[1] && !!uids[0], 'Same login after a restart');
  await Promise.all([A, B].map((p, i) => p.evaluate(async i => { const f = state.files.find(x => x.title === 'Hisab'); if (state.fileId !== f.id) await openFile(f.id); setValue(ED.value.replace(/\n*$/, '\n') + (i ? 'gopi 222' : 'suri 111') + '\n'); changed(); await flushSave(); }, i)));
  const both = () => /gopi 222/.test(ED.value) && /suri 111/.test(ED.value); ok(await until(A, both, null, 30000) && await until(B, both, null, 30000), 'Both phones write in the same note at once: both lines on both', [await A.evaluate(() => ED.value), await B.evaluate(() => ED.value)]);

  console.log('\n[Live] permissions and leaving');
  await quiet([A, B, W]); ok(await until(A, () => (Team.shop || {}).minVer === 50), 'All phones on the new app → the server gets strict');
  const wu = await W.evaluate(() => Team.uid); await A.evaluate(u => teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT, { khataBalance: false }) }), wu);
  ok(await until(W, async () => { await khSaving; const d = JSON.stringify(await Store.get('khata')); return !/9876543210/.test(d) && !/"amount"/.test(d) && KH.data.parties.length === 2; }), 'Khata switched off for the worker → only names left on his phone', await st(W));
  const den = await W.evaluate(async () => { const o = []; for (const p of ['kh/meta', 'kh/e_2026_12_b', 'members/zzz', 'log/x']) { try { await Team.api.tx([`shops/${Team.st.shop}/${p}`], () => []); o.push('read ' + p); } catch (e) { o.push('no'); } } return o; }); ok(den.every(x => x === 'no'), 'The server refuses him khata, numbers, other phones, activity', den);
  await A.evaluate(u => teamSetMember(u, { active: false }), wu); ok(await until(W, () => !teamOn()), 'Removed worker is out'); await wait(4000);
  const left = await W.evaluate(async () => ({ dbs: (await indexedDB.databases()).map(d => d.name).filter(n => /firestore/.test(n)), user: !!FBAdapter.auth, files: state.files.map(f => f.title) })); ok(!left.dbs.length && !left.user && !left.files.includes('Ramu note'), 'Nothing of the shop stays on his phone (cache, login, notes)', left);
  ok(await join(W, await code(A, { role: 'worker', name: 'Ramu', perms: {} })), 'He can come back with a new code (new login)', await st(W)); await wait(1500); await W.reload(); await ready(W); ok(await until(W, () => teamOn() && Team.status === 'ok'), '… and stays connected after a restart', await st(W));

  console.log('\n[Live] big blocks');
  await A.evaluate(async () => { const now = new Date().toISOString(), g = khResolve('gopi').id; for (let i = 0; i < 1000; i++) KH.data.entries.push({ id: 'ke_big' + i, partyId: g, date: '2026-12-24', amount: 1, effect: 'gave', reason: 'udhaar', reasonName: 'Udhaar', src: { fileId: 'file_x', fileTitle: 'Bada note ka naam', sheetId: 'sh_1', sheetName: 'Sheet 1', line: 'gopi 1', pos: i, x: 1, formula: 'x', date: '2026-12-24', detached: now }, createdAt: now, updatedAt: now, hist: [], msgs: [] }); await khSave(); });
  ok(await until(B, () => KH.data.entries.filter(e => /^ke_big/.test(e.id)).length === 1000, null, 90000), '1,000 entries of one block arrive', await st(A));
  for (const p of [A, B, W, X]) ok(p.errs.length === 0, `No JS errors on ${p.nm}`, p.errs);
  await browser.close(); console.log(`\nLIVE PASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
