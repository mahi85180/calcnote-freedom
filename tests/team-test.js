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
  const until = async (p, fn, arg, ms = 8000) => { const end = Date.now() + ms; for (;;) { try { if (await p.evaluate(fn, arg)) return true; } catch (e) {} if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 150)); } };   // works with async checks too
  const offline = async (p, off) => { p.online = !off; await p.ctx.setOffline(off); mock.setOnline(p, !off); };

  const go = async p => { await p.click('#khPublishGo'); await wait(150); if (await p.$('.sheet.open #khHot')) await p.click('#khPublishGo'); };
  console.log('\n[Team] owner creates the team with existing data');
  const O = await phone('owner');
  await O.evaluate(() => { window.staffTurnOn = async () => {}; });              // this file: workers whose owner still has the app before 5.1 (collection goes into the Vasooli note); the direct way: worker-test.js
  await O.evaluate(async () => {
    settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); persistSettings();
    await khLoad(); for (const n of ['Gopi', 'Suri']) await khUpsertParty({ name: n, phone: '9876543210' });
    await createFile('Bazaar', ['18/12/2026', 'gopi 100', 'suri 50']); await new Promise(r => setTimeout(r, 300)); await khApplyPlan(khPlan());
  });
  await O.evaluate(() => openPage('team')); await O.waitForSelector('#teamCreate'); await O.click('#teamCreate');
  await O.fill('#teamShopName', 'Sharma Kirana'); await O.click('#teamCreateGo');
  ok(await until(O, () => teamOn() && Team.status === 'ok' && !Team.dirty.kh && !Team.dirty.notes.size), 'Team created, owner phone in sync');
  const shop = await O.evaluate(() => Team.st.shop);
  ok([...mock.docs.keys()].some(k => k.startsWith(`shops/${shop}/notes/`)) && mock.docs.get(`shops/${shop}/kh/meta`) && Object.keys(mock.docs.get(`shops/${shop}/kh/meta`).p).length === 2, 'Notes, parties and entries uploaded');

  const makeCode = async name => {
    await O.evaluate(() => { closeAllPages(); openPage('team'); }); await O.waitForSelector('#teamAddWorker'); await O.click('#teamAddWorker');
    await O.fill('#teamWName', name); await O.click('#teamMakeCode'); await O.waitForSelector('#teamCode');
    const c = (await O.textContent('#teamCode')).trim(); await O.evaluate(() => Sheet.close()); return c;
  };
  const join = async (P, c) => { await P.evaluate(() => { settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); persistSettings(); }); return P.evaluate(c => teamJoin(c), c); };
  const write = (P, title, lines) => P.evaluate(async ([t, l]) => { await createFile(t, l); await new Promise(r => setTimeout(r, 200)); await flushSave(); }, [title, lines]);

  console.log('\n[Team] two workers, each with his own notes');
  const code = await makeCode('Ramu');
  ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'Code made: ' + code);
  const A = await phone('ramu');
  await A.evaluate(async () => { await createFile('Ramu ka apna note', ['meri cheez 5']); });
  await A.evaluate(() => openPage('team')); await A.waitForSelector('#teamJoin'); await A.click('#teamJoin');
  await A.fill('#teamJoinCode', code.toLowerCase().replace('-', ' ')); await A.click('#teamJoinGo');
  await A.waitForSelector('.dialog .btn.ok, .sheet.open .btn.ok'); await A.evaluate(() => { const b = [...document.querySelectorAll('.sheet.open .btn.ok, .dialog .btn.ok')].pop(); b.click(); });
  ok(await until(A, () => teamOn() && Team.status === 'ok', null, 15000), 'Ramu joined');
  ok(await A.evaluate(() => !state.files.some(f => f.title === 'Bazaar') && !state.files.some(f => f.title === 'Ramu ka apna note')), 'Ramu does NOT get the owner’s notes (and his own old note is kept aside)');
  ok(await until(A, () => KH.data && KH.data.parties.length === 2), 'Ramu gets the customer names (for suggestions)');
  const ownerKh = await O.evaluate(() => JSON.stringify([KH.data.entries.length, khBalance(khResolve('gopi').id)]));
  ok(await until(A, k => JSON.stringify([KH.data.entries.length, khBalance(khResolve('gopi').id)]) === k, ownerKh), 'Ramu sees the khata (customers, balances) for collection', [ownerKh, await A.evaluate(() => JSON.stringify([KH.data.entries.length, khBalance(khResolve('gopi').id), can('khataView'), Team.khataLive]))]);
  ok(await A.evaluate(() => can('khataView') === true && can('khataAdd') === true && can('publish') === false && can('khataEdit') === false && can('partyAdd') === false), 'Ramu: can see + write a collection, cannot publish / edit / add customers');
  const code2 = await makeCode('Subhash');
  const B2 = await phone('subhash'); ok(await join(B2, code2), 'Subhash joined');

  await write(A, 'Ramu – 24 Dec', ['22/12/2026', 'gopi 30', 'suri 20']);
  await write(B2, 'Subhash – 24 Dec', ['22/12/2026', 'gopi 50']);
  ok(await until(O, () => { const g = teamWorkerGroups(state.files); return g.length === 2 && g[0].files.some(f => f.title === 'Ramu – 24 Dec') && g[1].files.some(f => f.title === 'Subhash – 24 Dec'); }, null, 12000), 'Owner sees two separate groups: Ramu’s notes and Subhash’s notes');
  await O.evaluate(() => closeAllPages()); ok(await until(O, () => { if (!document.querySelector('#sidebar').classList.contains('open')) openSidebar(); return [...document.querySelectorAll('#wkCol .wc-w .mid b')].map(x => x.textContent).sort().join('|') === 'Ramu|Subhash'; }), 'Notes list shows Ramu and Subhash with their collection');
  await O.click('.wc-w[data-wk] >> nth=0'); await O.click('.folder.wk'); ok(await O.evaluate(() => document.querySelectorAll('#wkCol .file').length >= 1), 'His written notes are one tap further'); await O.evaluate(() => { openFolders.clear(); closeSidebar(); });
  await wait(1500);
  ok(await A.evaluate(() => !state.files.some(f => /Subhash/.test(f.title))) && await B2.evaluate(() => !state.files.some(f => /Ramu/.test(f.title))), 'Ramu and Subhash never see each other’s notes');
  ok(!mock.log.some(l => /^(ramu|subhash) .*(kh\/e_|kh\/meta|app\/meta)/.test(l)), 'Workers never write to the khata');

  console.log('\n[Team] owner publishes everything in one list, same customer added up');
  await O.evaluate(() => khPublishAll()); await O.waitForSelector('#khPublishGo');
  const card = await O.evaluate(() => { const c = [...document.querySelectorAll('.sheet.open .kp-card')].find(x => /Gopi/.test(x.textContent)); return { lines: [...c.querySelectorAll('.kp-line')].map(l => l.textContent), tot: c.querySelector('.kp-tot').textContent }; });
  ok(card.lines.length === 2 && card.lines.some(l => /Ramu/.test(l)) && card.lines.some(l => /Subhash/.test(l)) && /80/.test(card.tot), 'Gopi card: Ramu’s ₹30 and Subhash’s ₹50 together, total ₹80', card);
  await go(O); await wait(800); await O.evaluate(() => { if (Sheet.isOpen) Sheet.close(); });
  ok(await O.evaluate(() => khBalance(khResolve('gopi').id) === 180 && khBalance(khResolve('suri').id) === 70), 'Published: Gopi 100+30+50 = 180, Suri 50+20 = 70');
  ok(await O.evaluate(() => KH.data.entries.filter(e => e.by === 'Ramu').length === 2 && KH.data.entries.filter(e => e.by === 'Subhash').length === 1), 'Each entry remembers who wrote it');
  ok(await O.evaluate(async () => { await khPublishAll(); return !Sheet.isOpen; }), 'Nothing left to publish');

  console.log('\n[Team] collection: worker taps "Mile" on a customer → his Vasooli note → owner publishes');
  await A.evaluate(() => { openKhata(); khOpenParty(khResolve('gopi').id); }); await A.waitForSelector('.page[data-page=kparty] .kk-e');
  await A.evaluate(() => khEntryForm({ pid: khResolve('gopi').id, effect: 'got' })); await A.waitForSelector('#khEntrySave');
  await A.fill('.sheet.open input[inputmode=decimal]', '500'); await A.click('#khEntrySave'); await wait(800);
  ok(await A.evaluate(() => khBalance(khResolve('gopi').id) === 180), 'Worker’s collection does NOT change the khata by itself');
  const vas = await A.evaluate(async () => { const f = state.files.find(x => /^Vasooli/.test(x.title)); const r = f && await Store.get(f.id); return r ? r.sheets[0].rows.map(x => x.text).join('|') : null; });
  ok(/Gopi Jama 500/.test(vas || ''), 'It is written in his "Vasooli" note', vas);
  await A.evaluate(() => { closeAllPages(); khOpenParty(khResolve('gopi').id); }); await wait(800);
  ok(/500/.test(await A.evaluate(() => (document.querySelector('.page[data-page=kparty] .kk-mine') || {}).textContent || '')), 'His customer page shows it as "waiting for owner"');
  await A.evaluate(() => closeAllPages());
  ok(await until(O, () => state.files.some(f => /^Vasooli/.test(f.title) && teamIsWorkerNote(f)), null, 12000), 'Owner gets Ramu’s Vasooli note under Ramu');
  await O.evaluate(() => khPublishAll()); await O.waitForSelector('#khPublishGo');
  const vl = await O.evaluate(() => [...document.querySelectorAll('.sheet.open .kp-line')].map(l => l.textContent));
  ok(vl.length === 1 && /Jama/.test(vl[0]) && /500/.test(vl[0]) && /Ramu/.test(vl[0]), 'Owner’s publish list: Gopi Jama ₹500 by Ramu', vl);
  await go(O); await wait(600); await O.evaluate(() => { if (Sheet.isOpen) Sheet.close(); });
  ok(await O.evaluate(() => khBalance(khResolve('gopi').id)) === -320 || await O.evaluate(() => khBalance(khResolve('gopi').id)) === 180 - 500, 'Published by owner: Gopi 180 − 500');
  ok(await until(A, () => khBalance(khResolve('gopi').id) === -320, null, 12000), 'Worker sees the new balance');
  await O.evaluate(async u => { await teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT, { khataView: false }) }); }, await A.evaluate(() => Team.uid));
  ok(await until(A, () => can('khataView') === false && KH.data.entries.length === 0, null, 12000), 'Owner turns off khata for Ramu → entries gone from his phone');
  await O.evaluate(async u => { await teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT) }); }, await A.evaluate(() => Team.uid));
  ok(await until(A, () => can('khataView') === true && KH.data.entries.length > 0, null, 12000), '…and back on → khata comes back');

  console.log('\n[Team] worker clears his note and writes a new one');
  const ruid0 = await A.evaluate(() => Team.uid);
  await O.evaluate(u => teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT, { editOld: true }) }), ruid0);
  ok(await until(A, () => can('editOld') === true), 'Owner allows Ramu to change old lines');
  await A.evaluate(async () => { ED.value = ''; ED.dispatchEvent(new Event('input')); await flushSave(); await new Promise(r => setTimeout(r, 1500)); ED.value = '22/12/2026\ngopi 10'; ED.dispatchEvent(new Event('input')); await flushSave(); });
  ok(await until(O, async () => { const f = state.files.find(x => x.title === 'Ramu – 24 Dec'); const r = f && await Store.get(f.id); return r && r.sheets[0].rows.some(x => x.text === 'gopi 10'); }, null, 12000), 'Owner gets Ramu’s new note');
  if (process.env.DBG) { console.log(mock.log.slice(-6).join('\n')); console.log(JSON.stringify(await A.evaluate(() => ({ t: state.title, ed: ED.value, st: Team.status, err: Team.err, dirty: [...Team.dirty.notes] })))); }
  if (process.env.DBG) console.log(JSON.stringify(await O.evaluate(async () => { const f = state.files.find(x => x.title === 'Ramu – 24 Dec'); const r = await Store.get(f.id); const p = khPlanFor(f.id, sheetsFromRecord(r)); return { upd: f.updatedAt, pub: KH.data.pub[f.id], rows: r.sheets.map(s => s.rows.map(x => x.text)), adds: p.adds.length, ch: p.changes.length, rm: p.removes.length, unk: p.unknown.length, ents: KH.data.entries.filter(e => e.src && e.src.fileId === f.id).map(e => [e.amount, e.src.line, !!e.src.detached]) }; })));
  await O.evaluate(() => khPublishAll()); await O.waitForSelector('#khPublishGo');
  const lines2 = await O.evaluate(() => [...document.querySelectorAll('.sheet.open .kp-line')].map(l => l.className.split(' ')[1] + ':' + l.textContent.slice(0, 40)));
  ok(lines2.length === 1 && /^add/.test(lines2[0]), 'Only the new ₹10 is offered (old ₹30 and ₹20 are not changed or removed)', lines2);
  await go(O); await wait(600); await O.evaluate(() => { if (Sheet.isOpen) Sheet.close(); });
  ok(await O.evaluate(() => khBalance(khResolve('gopi').id) === -310 && khBalance(khResolve('suri').id) === 70), 'Gopi −320+10, Suri 70 – nothing lost');

  console.log('\n[Team] permissions change live');
  const wuid = await A.evaluate(() => Team.uid);
  await O.evaluate(() => { closeAllPages(); openPage('team'); }); await O.waitForSelector(`.tm-m[data-uid="${wuid}"]`);
  await O.click(`.tm-m[data-uid="${wuid}"]`); await O.waitForSelector('#teamSaveMember');
  ok(await O.evaluate(() => !document.querySelector('.sheet.open input[data-perm="publish"]')), 'Worker permission screen has no khata switches (workers only write notes)');
  await O.evaluate(() => document.querySelector('.sheet.open input[data-perm="newFile"]').click()); await O.click('#teamSaveMember');
  ok(await until(A, () => can('newFile') === false), 'Owner turns off "new note" for Ramu → applied at once');

  console.log('\n[Team] offline work, then sync');
  await offline(A, true);
  await A.evaluate(async () => { ED.value = ED.value + '\nsuri 15'; ED.dispatchEvent(new Event('input')); await flushSave(); });
  await wait(1500);
  ok(await O.evaluate(async () => { const f = state.files.find(x => x.title === 'Ramu – 24 Dec'); const r = await Store.get(f.id); return !r.sheets[0].rows.some(x => x.text === 'suri 15'); }), 'Offline: Ramu keeps writing, owner not updated yet');
  await offline(A, false);
  ok(await until(O, async () => { const f = state.files.find(x => x.title === 'Ramu – 24 Dec'); const r = await Store.get(f.id); return r.sheets[0].rows.some(x => x.text === 'suri 15'); }, null, 12000), 'Back online → reaches the owner');

  console.log('\n[Team] owner and worker change the same note at the same time');
  await O.evaluate(async () => { const f = state.files.find(x => x.title === 'Ramu – 24 Dec'); await openFile(f.id); });
  await offline(A, true); await offline(O, true);
  await A.evaluate(async () => { ED.value = ED.value.replace(/\n*$/, '') + '\nramu wali line 11'; ED.dispatchEvent(new Event('input')); await flushSave(); });
  await O.evaluate(async () => { ED.value = ED.value.replace(/\n*$/, '') + '\nowner wali line 22'; ED.dispatchEvent(new Event('input')); await flushSave(); });
  await wait(1500); await offline(O, false); await wait(2500); await offline(A, false);
  const both = () => /ramu wali line 11/.test(ED.value) && /owner wali line 22/.test(ED.value);
  ok(await until(O, both, null, 15000) && await until(A, both, null, 15000), 'Both lines kept on both phones');

  console.log('\n[Team] older shop: notes without an owner get one, old copies leave worker phones');
  const S = await O.evaluate(() => Team.st.shop); const ruid = wuid;
  mock.docs.set(`shops/${S}/notes/file_old1`, { m: { title: 'Purana owner note', order: ['sh_1'], _t: 1 }, s: { sh_1: { name: 'Sheet 1', text: 'om 5', by: 'Owner', _t: 1 } } });
  mock.docs.set(`shops/${S}/notes/file_old2`, { m: { title: 'Purana Ramu note', order: ['sh_1'], _t: 1 }, s: { sh_1: { name: 'Sheet 1', text: 'om 7', by: 'Ramu', _t: 1 } } });
  const sd = mock.docs.get(`shops/${S}`); delete sd.ownV;
  await A.evaluate(async () => { for (const [id, t] of [['file_old1', 'Purana owner note'], ['file_old2', 'Purana Ramu note']]) { await Store.set(id, { id, title: t, sheets: [{ id: 'sh_1', name: 'Sheet 1', rows: [{ id: 'row_1', text: 'x' }] }], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }); state.files.push(metaOf({ id, title: t })); Team.pushed.n[id] = { m: 'x', s: {} }; } await saveFileList(); Team.cleaned = false; });
  await O.evaluate(() => { Team.shop.ownV = 0; teamListen(); });
  ok(await until(O, () => true, null, 100) && await (async () => { for (let i = 0; i < 60; i++) { const a = mock.docs.get(`shops/${S}/notes/file_old1`), b = mock.docs.get(`shops/${S}/notes/file_old2`); if (a.own && b.own) return a.own !== ruid && b.own === ruid; await wait(200); } return false; })(), 'Owner phone gives old notes an owner (by who wrote them)');
  await A.evaluate(() => teamListen());
  ok(await until(A, () => !state.files.some(f => f.id === 'file_old1') && state.files.some(f => f.id === 'file_old2'), null, 12000), 'Ramu’s phone drops the owner’s old note, keeps his own');

  console.log('\n[Team] owner’s second phone and removing a worker');
  await O.evaluate(() => { closeAllPages(); openPage('team'); }); await O.waitForSelector('#teamAddOwner'); await O.click('#teamAddOwner'); await O.waitForSelector('#teamCode');
  const ocode = (await O.textContent('#teamCode')).trim(); await O.evaluate(() => Sheet.close());
  const B = await phone('owner2');
  ok(await join(B, ocode), 'Owner’s second phone joins');
  ok(await until(B, () => teamOwner() && !settings.workerOn && KH.data.parties.length === 2 && state.files.some(f => /Subhash/.test(f.title)), null, 15000), 'Second owner phone sees everything');
  const used = await A.evaluate(c => teamJoin(c), code);
  ok(used === false, 'A used code cannot be used again');
  await O.evaluate(u => teamSetMember(u, { active: false }), wuid);
  ok(await until(A, () => !teamOn() && state.files.some(f => f.title === 'Ramu ka apna note') && !state.files.some(f => /Ramu –/.test(f.title)), null, 12000), 'Removed worker: shop notes gone, his own note back');
  const phones = [O, A, B2, B];
  await wait(4000); const w0 = mock.writes; await wait(6000);
  ok(mock.writes - w0 <= 2, 'Quiet when nothing changes (no sync ping-pong)', mock.log.slice(-8));
  for (const p of phones) ok(p.errs.length === 0, `No JS errors on ${p.nm}`, p.errs);
  await browser.close();
  console.log(`\nTEAM PASS ${pass}  FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
