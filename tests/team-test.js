/* Team / multi-device: owner + worker phones on one (fake) Firestore */
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
const { createFbMock, PAGE_ADAPTER } = require('./fbmock');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 400) : '')); } };
const DOCS = path.join(__dirname, '..', 'docs');
(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const mock = createFbMock();
  async function phone(name) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); if (u.host === 'app.local') { const f = path.join(DOCS, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); } return r.abort(); });
    const p = await ctx.newPage(); p.online = true; p.errs = []; p.ctx = ctx; p.nm = name;
    p.on('pageerror', e => p.errs.push(e.message));
    await p.exposeBinding('__fb', (src, op, a) => mock.call(p, op, a));
    await p.addInitScript(PAGE_ADAPTER);
    await p.goto('https://app.local/'); await p.waitForFunction(() => window.__cnfReady, null, { timeout: 20000 });
    p.setDefaultTimeout(8000);
    return p;
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (p, fn, arg, ms = 8000) => { try { await p.waitForFunction(fn, arg, { timeout: ms, polling: 100 }); return true; } catch (e) { return false; } };
  const offline = async (p, off) => { p.online = !off; await p.ctx.setOffline(off); mock.setOnline(p, !off); };

  console.log('\n[Team] owner creates the team with existing data');
  const O = await phone('owner');
  await O.evaluate(async () => {
    settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); persistSettings();
    await khLoad(); for (const n of ['Gopi', 'Suri']) await khUpsertParty({ name: n, phone: '9876543210' });
    await createFile('Bazaar', ['18/12/2026', 'gopi 100', 'suri 50']); await new Promise(r => setTimeout(r, 300)); await khApplyPlan(khPlan());
  });
  await O.evaluate(() => openPage('team')); await O.waitForSelector('#teamCreate'); await O.click('#teamCreate');
  await O.fill('#teamShopName', 'Sharma Kirana'); await O.click('#teamCreateGo');
  ok(await until(O, () => teamOn() && Team.status === 'ok' && Team.st.notesSent), 'Team created, owner phone in sync');
  const shop = await O.evaluate(() => Team.st.shop);
  ok([...mock.docs.keys()].some(k => k.startsWith(`shops/${shop}/notes/`)) && mock.docs.get(`shops/${shop}/kh/meta`) && Object.keys(mock.docs.get(`shops/${shop}/kh/meta`).p).length === 2, 'Notes, parties and entries uploaded');

  console.log('\n[Team] worker code with own permissions');
  await O.evaluate(() => openPage('team')); await O.waitForSelector('#teamAddWorker'); await O.click('#teamAddWorker');
  await O.fill('#teamWName', 'Ramu');
  await O.evaluate(() => document.querySelector('.sheet.open input[data-perm=\"khataBalance\"]').click());                  // Ramu must not see balances
  await O.click('#teamMakeCode'); await O.waitForSelector('#teamCode');
  const code = (await O.textContent('#teamCode')).trim();
  ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'Code made: ' + code);
  await O.evaluate(() => Sheet.close());

  const A = await phone('ramu');
  await A.evaluate(async () => { settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); persistSettings(); await createFile('Ramu ka apna note', ['meri cheez 5']); });
  await A.evaluate(() => openPage('team')); await A.waitForSelector('#teamJoin'); await A.click('#teamJoin');
  await A.fill('#teamJoinCode', code.toLowerCase().replace('-', ' ')); await A.click('#teamJoinGo');
  await A.waitForSelector('.dialog .btn.ok, .sheet.open .btn.ok'); await A.evaluate(() => { const b = [...document.querySelectorAll('.sheet.open .btn.ok, .dialog .btn.ok')].pop(); b.click(); });
  ok(await until(A, () => teamOn() && state.files.some(f => f.title === 'Bazaar') && KH.data && KH.data.parties.length === 2, null, 15000), 'Worker joined: sees the shop notes and khata');
  ok(await A.evaluate(() => !state.files.some(f => f.title === 'Ramu ka apna note')), 'Worker phone’s own note is kept aside (not mixed into the shop)');
  ok(await A.evaluate(() => settings.workerOn === true && settings.workerName === 'Ramu' && can('khataBalance') === false && can('write') === true), 'Worker phone is in worker mode with the owner’s switches');
  ok(await A.evaluate(() => khBalance(khResolve('gopi').id)) === 100, 'Balances came over');

  console.log('\n[Team] live sync both ways');
  if (process.env.DBG) { A.on('console', m => console.log('A>', m.text().slice(0, 300))); await A.evaluate(() => { const o = teamReloadOpen; window.teamReloadOpen = function (rec) { console.log('reload ' + JSON.stringify(rec.sheets.map(s => s.rows.map(r => r.text).join('|'))) + ' ED=' + JSON.stringify(ED.value)); return o.apply(this, arguments); }; }); }
  await A.evaluate(async () => { const f = state.files.find(x => x.title === 'Bazaar'); await openFile(f.id); setValue(ED.value + '\ngopi 30'); changed(); console.log('after set ' + JSON.stringify(ED.value)); await flushSave(); console.log('after save ' + JSON.stringify(ED.value)); await khApplyPlan(khPlan()); console.log('after pub ' + JSON.stringify(ED.value)); });
  ok(await until(O, () => khBalance(khResolve('gopi').id) === 130), 'Worker publishes → owner’s khata updates');
  ok(await until(O, () => { const s = state.sheets[state.sheetIdx]; return /gopi 30/.test(ED.value); }), 'Worker’s note line appears on the owner phone', await O.evaluate(async () => { const r = await Store.get(state.fileId); return { ed: ED.value, rec: r.sheets.map(s => s.rows.map(x => x.text).join('|')), dirty: state.dirty, st: !!saveTimer, pn: Team.pushed.n[state.fileId], files: state.files.map(f => f.title) }; }));
  if (process.env.DBG) { console.log('W', JSON.stringify(await A.evaluate(async () => { const r = await Store.get(state.fileId); return { ed: ED.value, rec: r && r.sheets.map(s => s.rows.map(x => x.text).join('|')), title: state.title, pn: Team.pushed.n[state.fileId], dirty: [...Team.dirty.notes], status: Team.status, err: Team.err, applying: Team.applying }; })));  console.log(JSON.stringify([...mock.docs.entries()].filter(([k]) => k.includes('/notes/')).map(([k, v]) => [k, Object.keys(v.s || {}).map(x => v.s[x].text)]))); }
  ok(await O.evaluate(() => KH.data.entries.some(e => e.by === 'Ramu')), 'Entry remembers it was made by Ramu');
  await O.evaluate(async () => { await khUpsertParty({ name: 'Om', phone: '9000000000' }); });
  ok(await until(A, () => KH.data.parties.some(p => p.name === 'Om')), 'Owner adds a khata → worker sees it');

  console.log('\n[Team] permissions change live, owner can remove');
  await O.evaluate(() => openPage('team')); await O.waitForSelector('.tm-m[data-uid]');
  const wuid = await A.evaluate(() => Team.uid);
  await O.click(`.tm-m[data-uid="${wuid}"]`); await O.waitForSelector('#teamSaveMember');
  await O.evaluate(() => document.querySelector('.sheet.open input[data-perm=\"khataBalance\"]').click()); await O.evaluate(() => document.querySelector('.sheet.open input[data-perm=\"publish\"]').click());
  await O.click('#teamSaveMember');
  ok(await until(A, () => can('khataBalance') === true && can('publish') === false), 'Owner changes Ramu’s permissions → applied on his phone at once');

  console.log('\n[Team] offline work, then sync');
  await offline(A, true);
  await A.evaluate(async () => { setValue(ED.value + '\nsuri 20'); changed(); await flushSave(); const p = khResolve('suri'); KH.data.entries.push({ id: 'off1', partyId: p.id, date: '2026-12-19', amount: 20, effect: 'gave', reason: 'udhaar', reasonName: 'Udhaar', createdAt: new Date().toISOString(), hist: [], msgs: [], by: 'Ramu' }); await khSave(); });
  await O.evaluate(async () => { const p = khResolve('gopi'); KH.data.entries.push({ id: 'own1', partyId: p.id, date: '2026-12-19', amount: 5, effect: 'got', reason: 'jama', reasonName: 'Jama', createdAt: new Date().toISOString(), hist: [], msgs: [] }); await khSave(); });
  await wait(2500);
  ok(await A.evaluate(() => khBalance(khResolve('suri').id)) === 70 && await O.evaluate(() => khBalance(khResolve('suri').id)) === 50, 'Offline: worker keeps working on his phone, owner not yet updated');
  await offline(A, false);
  ok(await until(O, () => khBalance(khResolve('suri').id) === 70 && /suri 20/.test(ED.value), null, 12000), 'Back online → worker’s offline work reaches the owner');
  ok(await until(A, () => khBalance(khResolve('gopi').id) === 125, null, 12000), '…and the owner’s work reaches the worker');

  console.log('\n[Team] two phones edit different tabs of the same note');
  await O.evaluate(async () => { await addSheet(); setValue('om 10'); changed(); await flushSave(); });
  ok(await until(A, () => state.sheets.length === 2), 'New tab appears on the worker phone');
  await A.evaluate(async () => { showSheet(0); setValue(ED.value + '\ngopi 1'); changed(); await flushSave(); });
  await O.evaluate(async () => { showSheet(1); setValue(ED.value + '\nom 2'); changed(); await flushSave(); });
  ok(await until(O, () => state.sheets[0].text.includes('gopi 1') && state.sheets[1].text.includes('om 2'), null, 10000) && await until(A, () => state.sheets[0].text.includes('gopi 1') && state.sheets[1].text.includes('om 2'), null, 10000), 'Both edits kept on both phones');

  console.log('\n[Team] both phones write in the SAME tab at the same time (offline) – no line may be lost');
  await O.evaluate(() => showSheet(0)); await A.evaluate(() => showSheet(0));
  await offline(A, true); await offline(O, true);
  await A.evaluate(async () => { setValue(ED.value.replace(/\n*$/, '') + '\nramu wali line 11\n'); changed(); await flushSave(); });
  await O.evaluate(async () => { setValue(ED.value.replace(/\n*$/, '') + '\nowner wali line 22\n'); changed(); await flushSave(); });
  await wait(1500); await offline(O, false); await wait(2500); await offline(A, false);
  const both = () => /ramu wali line 11/.test(state.sheets[0].text) && /owner wali line 22/.test(state.sheets[0].text) && /gopi 1/.test(state.sheets[0].text);
  ok(await until(O, both, null, 15000) && await until(A, both, null, 15000), 'Same tab, same time: both phones end with BOTH lines', await O.evaluate(() => state.sheets[0].text));
  ok(await until(O, () => (state.sheets[0].text.match(/owner wali line 22/g) || []).length === 1, null, 3000), 'No line doubled by the merge');

  console.log('\n[Team] owner’s second phone and removing a worker');
  await O.evaluate(() => { closeAllPages(); openPage('team'); }); await O.waitForSelector('#teamAddOwner'); await O.click('#teamAddOwner'); await O.waitForSelector('#teamCode');
  const ocode = (await O.textContent('#teamCode')).trim(); await O.evaluate(() => Sheet.close());
  const B = await phone('owner2');
  await B.evaluate(c => { settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); persistSettings(); return teamJoin(c); }, ocode);
  ok(await until(B, () => teamOwner() && !settings.workerOn && KH.data.parties.length === 3, null, 15000), 'Owner’s second phone joins as owner (no worker limits)');
  const used = await A.evaluate(c => teamJoin(c), code);
  ok(used === false, 'A used code cannot be used again');
  await O.evaluate(u => teamSetMember(u, { active: false }), wuid);
  ok(await until(A, () => !teamOn() && state.files.some(f => f.title === 'Ramu ka apna note') && !state.files.some(f => f.title === 'Bazaar'), null, 12000), 'Removed worker: shop data gone, his own note back');
  await wait(4000); const w0 = mock.writes; await wait(6000);
  ok(mock.writes - w0 <= 2, 'Quiet when nothing changes (no sync ping-pong)', mock.log.slice(-8));
  for (const p of [O, A, B]) ok(p.errs.length === 0, `No JS errors on ${p.nm}`, p.errs);
  await browser.close();
  console.log(`\nTEAM PASS ${pass}  FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
