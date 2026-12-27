/* The day of the update, played through for real: the shop runs the LAST RELEASE with the old server rules, then the new rules go
   online, then one phone after the other gets the new app.  Real Firebase SDK of both versions, Firestore + Auth emulators.
   OLD_DOCS = docs/ of the last release, OLD_RULES = its firestore.rules
   npx firebase emulators:exec --only firestore,auth --project demo-calcnote "node tests/rollout-test.js" */
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 900) : '')); } };
const NEW = path.join(__dirname, '..', 'docs'), OLD = process.env.OLD_DOCS, RULES = path.join(__dirname, '..', 'firestore.rules'), OLD_RULES = process.env.OLD_RULES;
const CFG = { apiKey: 'demo-key', projectId: 'demo-calcnote', appId: '1:1:web:1', emulator: '127.0.0.1' }, HOST = 'http://127.0.0.1:8080', REST = HOST + '/v1/projects/demo-calcnote/databases/(default)/documents/';
const setRules = async f => { const r = await fetch(HOST + '/emulator/v1/projects/demo-calcnote:securityRules', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'security.rules', content: fs.readFileSync(f, 'utf8') }] } }) }); if (!r.ok) throw new Error('rules: ' + r.status + ' ' + await r.text()); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch(Object.assign({ args: ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests'] }, process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}));
  const ready = p => p.waitForFunction(() => window.__cnfReady, null, { timeout: 20000 }); const all = [];
  async function phone(name, docs) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', bypassCSP: true });
    // the old release knows no emulator: its SDK is pointed there from outside
    await ctx.addInitScript(() => { let v; Object.defineProperty(window, 'FB', { configurable: true, get: () => v, set: o => { const a = o.initializeAuth, d = o.initializeFirestore; v = Object.assign({}, o, { initializeAuth: (...x) => { const r = a(...x); if (!window.TEAM_NEW) o.connectAuthEmulator(r, 'http://127.0.0.1:9099', { disableWarnings: true }); return r; }, initializeFirestore: (...x) => { const r = d(...x); if (!window.TEAM_NEW) o.connectFirestoreEmulator(r, '127.0.0.1', 8080); return r; } }); } }); });
    const p = await ctx.newPage(); p.docs = docs; p.nm = name; p.errs = []; p.perm = []; all.push(p);
    await ctx.route('https://app.local/**', r => { const u = new URL(r.request().url()); const f = path.join(p.docs, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
    p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() !== 'error') return; const t = m.text(); if (/permission/i.test(t)) p.perm.push(t.slice(0, 200)); if (!/Failed to load resource|net::ERR|Could not reach Cloud Firestore|WebChannel/.test(t)) console.log(`   [${name}] ${t.slice(0, 260)}`); });
    await p.goto('https://app.local/'); await ready(p); p.setDefaultTimeout(20000); await p.evaluate(c => { settings.fbConfig = JSON.stringify(c); settings.dateOnNew = false; LS.set('cnf_welcome', '1'); LS.set('cnf_news', '51'); persistSettings(); }, CFG); if (docs === NEW) { await ctx.addInitScript(() => { window.TEAM_NEW = true; }); await p.evaluate(() => { window.TEAM_NEW = true; }); } return p;
  }
  const update = async p => { p.docs = NEW; await p.context().addInitScript(() => { window.TEAM_NEW = true; }); await p.reload(); await ready(p); };
  const until = async (p, fn, arg, ms = 25000) => { const end = Date.now() + ms; for (;;) { try { if (await p.evaluate(fn, arg)) return true; } catch (e) {} if (Date.now() > end) return false; await wait(200); } };
  const st = p => p.evaluate(() => [Team.status, Team.err, KH.data && KH.data.parties.length, KH.data && KH.data.entries.length, state.files.map(f => f.title)]);
  const code = (p, o) => p.evaluate(o => teamMakeCode(o), o), join = (p, c) => p.evaluate(c => teamJoin(c), c);
  const write = (p, title, line) => p.evaluate(async ([t, l]) => { const f = state.files.find(x => x.title === t); if (f) { if (state.fileId !== f.id) await openFile(f.id); setValue(ED.value.replace(/\n*$/, '\n') + l + '\n'); changed(); } else await createFile(t, ['20/12/2026', l]); await flushSave(); }, [title, line]);
  const has = (p, title, line, ms) => until(p, async ([t, l]) => { const f = state.files.find(x => x.title === t); return !!f && JSON.stringify(await Store.get(f.id)).includes(l); }, [title, line], ms);
  const publish = async p => {                                       // through the screen, like the owner does it
    await p.evaluate(() => { if (Sheet.isOpen) { Sheet.onClose = null; Sheet.close(); } setSetting('khataChannel', 'none'); return khPublishAll(); }); await p.waitForSelector('#khPublishGo', { timeout: 10000 }); await wait(300);
    const n = +((/(\d+)/.exec(await p.textContent('#khPublishGo')) || [0, 0])[1]); for (let i = 0; i < 2; i++) if (await p.isVisible('#khPublishGo').catch(() => false)) { await p.click('#khPublishGo').catch(() => {}); await wait(900); } await p.evaluate(() => { if (Sheet.isOpen) { Sheet.onClose = null; Sheet.close(); } }); return n;
  };
  const bal = (p, n, v, ms) => until(p, ([n, v]) => { const q = khResolve(n); return !!q && khBalance(q.id) === v; }, [n, v], ms);

  console.log('\n[Rollout] yesterday: all phones on the last release, old server rules'); await setRules(OLD_RULES);
  const O = await phone('O', OLD), Q = await phone('Q', OLD), W = await phone('W', OLD); console.log('   version', await O.evaluate(() => APP.version));
  await O.evaluate(async () => { await khLoad(); for (const [n, ph] of [['Gopi', '9876543210'], ['Suri', '9876500000'], ['Mohan', '']]) await khUpsertParty({ name: n, phone: ph }); setSetting('khataShop', 'Sharma Kirana'); setSetting('khataUpi', 'a@upi'); await createFile('Hisab', ['20/12/2026', 'gopi 500', 'suri 40']); await flushSave(); await khApplyPlan(khPlan()); });
  ok(await O.evaluate(() => teamCreate('Dukaan')), 'Old app: team made', await st(O)); await wait(2500);
  ok(await join(Q, await code(O, { role: 'owner', name: 'Owner 2', perms: {} })) && await join(W, await code(O, { role: 'worker', name: 'Ramu', perms: await O.evaluate(() => Object.assign({}, PERM_DEFAULT)) })), 'Old app: second owner phone and worker joined', [await st(Q), await st(W)]);
  ok(await bal(W, 'gopi', 500) && await bal(Q, 'suri', 40), 'Everybody has the khata'); await write(W, 'Ramu 1', 'gopi 30'); ok(await has(O, 'Ramu 1', 'gopi 30'), 'Worker’s note reaches the owner');

  console.log('\n[Rollout] the new server rules go online, no phone is updated yet'); await setRules(RULES); await wait(1500);
  await write(W, 'Ramu 1', 'suri 12'); ok(await has(O, 'Ramu 1', 'suri 12'), 'Old worker phone still writes', await st(W)); await write(W, 'Ramu 2', 'mohan 5'); ok(await has(O, 'Ramu 2', 'mohan 5'), '… also a new note');
  for (const p of [O, Q, W]) { await p.reload(); await ready(p); } ok(await until(O, () => Team.status === 'ok') && await until(Q, () => Team.status === 'ok') && await until(W, () => Team.status === 'ok'), 'Old phones connect again after a restart', [await st(O), await st(Q), await st(W)]);
  const n1 = await publish(O); ok(n1 === 3 && await bal(W, 'gopi', 530) && await bal(Q, 'mohan', 5), 'Old owner publishes → old worker and second phone see it', [n1, await st(W)]);
  await write(Q, 'Hisab', 'mohan 7'); ok(await has(O, 'Hisab', 'mohan 7'), 'Second owner phone writes → first one has it'); const wu = await W.evaluate(() => Team.uid);
  await O.evaluate(u => teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT, { newFile: false }) }), wu); ok(await until(W, () => !can('newFile')), 'Old owner changes a permission → works');

  console.log('\n[Rollout] a new worker installs the app today (= new version) while the owner is still on the old one');
  const N = await phone('N', NEW); ok(await join(N, await code(O, { role: 'worker', name: 'Shyam', perms: await O.evaluate(() => Object.assign({}, PERM_DEFAULT)) })), 'New app joins with a code from the old app', await st(N)); ok(await bal(N, 'gopi', 530), '… and sees the khata', await st(N)); await write(N, 'Shyam 1', 'suri 3'); ok(await has(O, 'Shyam 1', 'suri 3'), 'His note reaches the old owner app', await st(N));

  console.log('\n[Rollout] owner phone gets the new app'); await update(O); ok(await until(O, () => teamOwner() && Team.status === 'ok' && state.files.length >= 4 && KH.data.entries.length === 5), 'All data is there', await st(O)); await wait(4000);
  ok(await until(O, () => !Team.dirty.kh && !Team.dirty.notes.size && !Object.keys(Team.bad).length), 'Nothing hangs', await O.evaluate(() => [Team.dirty.kh, [...Team.dirty.notes], Team.bad])); const n2 = await publish(O); ok(n2 === 2 && await bal(W, 'mohan', 12) && await bal(Q, 'suri', 55) && await bal(N, 'suri', 55), 'New owner publishes → old worker, old owner phone and new worker see it', [n2, await st(W), await st(Q)]);
  await write(W, 'Ramu 1', 'gopi 4'); ok(await has(O, 'Ramu 1', 'gopi 4'), 'Old worker writes → new owner has it'); await Q.evaluate(async () => { const e = KH.data.entries.find(x => x.amount === 40); e.note = 'haath se'; e.updatedAt = new Date().toISOString(); await khSave(); }); ok(await until(O, () => KH.data.entries.find(x => x.amount === 40).note === 'haath se'), 'Old owner phone changes an entry → new owner phone has it');
  ok(!(await O.evaluate(() => (Team.shop || {}).minVer)), 'Strict mode waits for the old phones'); const live = await O.evaluate(async () => { const p = khResolve('gopi'); const s = await Live.put([p]); return s.has(p.id) ? p.lid : ''; }); const pg = live && await (await fetch(REST + 'pub/' + live)).json(); ok(pg && JSON.parse(pg.fields.j.stringValue).b === 530, 'The customer’s live page is online', live);

  console.log('\n[Rollout] worker and second owner phone get the new app'); await update(W); ok(await until(W, () => teamWorker() && Team.status === 'ok' && khBalance(khResolve('gopi').id) === 530), 'Worker phone fine', await st(W)); await write(W, 'Ramu 1', 'mohan 9'); ok(await has(O, 'Ramu 1', 'mohan 9'), 'Worker writes → owner has it');
  await update(Q); ok(await until(Q, () => teamOwner() && Team.status === 'ok'), 'Second owner phone fine', await st(Q)); ok(await until(O, () => (Team.shop || {}).minVer === 50, null, 40000), 'All new → strict mode comes by itself', await O.evaluate(() => [Team.shop, Team.members]));
  await W.reload(); await ready(W); ok(await until(W, () => Team.status === 'ok' && khBalance(khResolve('gopi').id) === 530), 'Worker still sees the khata in strict mode', await st(W)); const n3 = await publish(O); ok(n3 === 2 && await bal(W, 'mohan', 21) && await bal(Q, 'gopi', 534) && await bal(N, 'gopi', 534), 'Publishing in strict mode reaches everybody', [n3, await st(W), await st(Q), await st(N)]);
  console.log('\n[Rollout] workers write straight into the khata (real rules)'); ok(await until(W, () => staffDirect()) && await until(N, () => staffDirect()), 'Worker phones know that the owner’s app takes entries');
  const b0 = await O.evaluate(() => khBalance(khResolve('gopi').id)); const put = (p, a) => p.evaluate(a => staffEntry(khResolve('gopi'), khReason('jama'), a, 'got', khToday(), 'cash', ''), a); await put(W, 3); ok(await W.evaluate(b => khBalance(khResolve('gopi').id) === b - 3, b0), 'Counted at once on his phone'); await put(N, 2);
  ok(await bal(O, 'gopi', b0 - 5) && await bal(Q, 'gopi', b0 - 5) && await bal(W, 'gopi', b0 - 5), 'Two workers, two owner phones → each entry once, everywhere', [b0, await O.evaluate(() => KH.data.entries.filter(e => e.wid).map(e => [e.amount, e.by])), await st(W), W.perm, O.perm]);
  ok(await until(W, async () => !KH.data.entries.some(e => e.pend) && !Object.keys(staffK(Team.uid)).length, null, 30000), 'His page is empty again', await W.evaluate(() => [staffK(Team.uid), staffTk(Team.uid)]));
  await wait(2500); const sum = p => p.evaluate(() => JSON.stringify([KH.data.parties.map(x => [x.name, khBalance(x.id)]).sort(), KH.data.entries.map(e => [e.id, e.amount, e.partyId, !!e.deleted]).sort()])); const S = await Promise.all([O, Q, W, N].map(sum)); ok(S.every(x => x === S[0]), 'All four phones have exactly the same khata', S.map(x => x.slice(0, 200)));
  await O.evaluate(u => teamSetMember(u, { active: false }), await N.evaluate(() => Team.uid)); ok(await until(N, () => !teamOn()), 'Removed worker is out');
  for (const p of all) { ok(!p.errs.length, 'No JS errors on ' + p.nm, p.errs); } ok(![O, Q, W].some(p => p.perm.length), 'No phone was refused anything', [O, Q, W, N].map(p => p.perm));
  await browser.close(); console.log(`\nROLLOUT PASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); console.log(`ROLLOUT CRASH after ${pass}`); process.exit(1); });
