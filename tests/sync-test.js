/* Team sync under bad conditions: no internet, two owner phones at once, typing while something arrives, refused writes,
   app closed in the middle – and a long random run.  Rule: every phone ends with the same khata, no line and no rupee lost. */
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
const { createFbMock, PAGE_ADAPTER } = require('./fbmock');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 700) : '')); } };
const DOCS = path.join(__dirname, '..', 'docs');
(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  let mock = createFbMock();
  async function phone(name, M = mock) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); if (u.host === 'app.local') { const f = path.join(DOCS, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); } return r.abort(); });
    const p = await ctx.newPage(); p.online = true; p.errs = []; p.ctx = ctx; p.nm = name; p.M = M;
    p.on('pageerror', e => p.errs.push(e.message)); if (process.env.DBG) p.on('console', m => { if (m.type() === 'error') console.log('   [' + name + ']', m.text().slice(0, 300)); });
    await p.exposeBinding('__fb', (src, op, a) => M.call(p, op, a));
    await p.addInitScript(PAGE_ADAPTER);
    await p.goto('https://app.local/'); await ready(p); p.setDefaultTimeout(8000);
    await p.evaluate(() => { settings.fbConfig = JSON.stringify({ apiKey: 'x', projectId: 'demo' }); settings.dateOnNew = false; persistSettings(); });
    return p;
  }
  const ready = p => p.waitForFunction(() => window.__cnfReady, null, { timeout: 20000 });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (p, fn, arg, ms = 10000) => { const end = Date.now() + ms; for (;;) { try { if (await p.evaluate(fn, arg)) return true; } catch (e) {} if (Date.now() > end) return false; await wait(120); } };
  const offline = async (p, off) => { p.online = !off; await p.ctx.setOffline(off); p.M.setOnline(p, !off); };
  const quiet = async (list, ms = 25000) => { const end = Date.now() + ms; let calm = 0; while (Date.now() < end) { const s = await Promise.all(list.map(p => p.evaluate(() => teamOn() && !Team.dirty.kh && !Team.dirty.notes.size && !Team.pushing && !teamLater.size && !Team.timer && Team.status === 'ok').catch(() => false))); if (s.every(Boolean)) { if (++calm >= 4) return true; } else calm = 0; await wait(200); } return false; };
  const createTeam = async (p, name) => { await p.evaluate(n => teamCreate(n), name); return until(p, () => teamOn() && Team.status === 'ok'); };
  const invite = (p, o) => p.evaluate(o => teamMakeCode(o), o);
  const join = (p, c) => p.evaluate(c => teamJoin(c), c);
  /* the whole khata of a phone in one comparable form */
  const khata = p => p.evaluate(() => ({ p: KH.data.parties.map(x => tHash(x) + ' ' + x.name).sort(), e: KH.data.entries.map(e => tHash(e) + ' ' + e.amount + (e.deleted ? ' x' : '')).sort(), b: Object.fromEntries(KH.data.parties.map(x => [x.name, khBalance(x.id)]).sort((a, b) => a[0].localeCompare(b[0]))) }));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const live = p => p.evaluate(() => KH.data.entries.filter(e => !e.deleted).map(e => khParty(e.partyId).name + ' ' + e.amount).sort());

  let early = [];
  if (!process.env.ONLY_RANDOM) {
  console.log('\n[Sync] two owner phones');
  const A = await phone('A'), B = await phone('B'), W = await phone('W');
  await A.evaluate(async () => { await khLoad(); await khUpsertParty({ name: 'Gopi', phone: '9876543210' }); await khUpsertParty({ name: 'Suri', phone: '9876500000' }); setSetting('khataShop', 'Sharma Kirana'); setSetting('khataUpi', 'a@upi'); await createFile('Hisab', ['20/12/2026', 'gopi 500']); await flushSave(); });
  ok(await createTeam(A, 'Dukaan'), 'Team made'); await quiet([A]);
  ok(await join(B, await invite(A, { role: 'owner', name: 'Owner', perms: {} })), 'Second owner phone joined');
  ok(await until(B, () => state.files.some(f => f.title === 'Hisab') && KH.data.parties.length === 2), 'It has the notes and the khata');
  ok(await until(B, () => settings.khataShop === 'Sharma Kirana' && settings.khataUpi === 'a@upi'), 'Shop name and UPI come along to the second owner phone', await B.evaluate(() => [settings.khataShop, settings.khataUpi]));
  await B.evaluate(() => setSetting('khataUpi', 'b@upi')); ok(await until(A, () => settings.khataUpi === 'b@upi'), 'Changing the UPI on one owner phone changes it on the other');
  await quiet([A, B]);
  const pub = async p => p.evaluate(async () => { const f = state.files.find(x => x.title === 'Hisab'); if (state.fileId !== f.id) await openFile(f.id); await khApplyPlan(khPlan()); });
  await Promise.all([pub(A), pub(B)]);                                // both press Publish at the same moment
  ok(await quiet([A, B]), 'Calm again'); const k1 = await khata(A), k2 = await khata(B);
  ok(k1.b.Gopi === 500 && k2.b.Gopi === 500 && k1.e.length === 1 && same(k1, k2), 'Both publish the same line at once → ₹500 once, not ₹1,000', [k1.b, k2.b, k1.e, k2.e]);

  console.log('\n[Sync] same entry / customer changed on two phones without internet');
  await offline(A, true); await offline(B, true);
  await A.evaluate(async () => { const e = KH.data.entries[0]; e.amount = 600; e.updatedAt = new Date().toISOString(); await khSave(); await khUpsertParty({ phone: '9000000001' }, khResolve('gopi').id); });
  await wait(1100);
  await B.evaluate(async () => { const e = KH.data.entries[0]; e.amount = 700; e.updatedAt = new Date().toISOString(); await khSave(); await khUpsertParty({ aliases: ['Gopu'], note: 'Naya Bazaar' }, khResolve('gopi').id); });
  await wait(300); await offline(B, false); await wait(2500); await offline(A, false);
  await quiet([A, B]); const c1 = await khata(A), c2 = await khata(B);
  ok(c1.b.Gopi === 700 && same(c1, c2), 'The later change of the amount counts (700), also when the older one is sent last', [c1.b, c2.b]);
  const gp = await A.evaluate(() => { const p = khResolve('gopi'); return [p.phone, p.aliases, p.note]; });
  ok(same(gp, ['9000000001', ['Gopu'], 'Naya Bazaar']), 'Phone number from one phone, second name + note from the other: nothing lost', gp);

  console.log('\n[Sync] khata deleted on one phone, new entry for it on the other');
  await offline(A, true); await A.evaluate(async () => { const p = khResolve('suri'); const x = khDeleteParty(p); await new Promise(r => setTimeout(r, 200)); document.querySelector('.sheet.open .btn.danger').click(); await x; });
  await B.evaluate(async () => { KH.data.entries.push({ id: newId('ke_'), partyId: khResolve('suri').id, date: khToday(), amount: 90, effect: 'gave', reason: 'udhaar', reasonName: 'Udhaar', src: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), hist: [], msgs: [] }); await khSave(); });
  await wait(2500); await offline(A, false); await quiet([A, B]);
  const s1 = await khata(A), s2 = await khata(B); ok(same(s1, s2) && s1.b.Suri === 90, 'The ₹90 keep their khata on both phones', [s1.b, s2.b]);

  console.log('\n[Sync] typing while the other phone sends the same note');
  await A.evaluate(async () => { await openFile(state.files.find(x => x.title === 'Hisab').id); });
  await B.evaluate(async () => { await openFile(state.files.find(x => x.title === 'Hisab').id); });
  await A.click('#ed'); await A.keyboard.press('Control+End');
  const typing = (async () => { for (let i = 1; i <= 12; i++) { await A.keyboard.type(`suri ${i}1`, { delay: 40 }); await A.keyboard.press('Enter'); await wait(150); } })();
  for (let i = 1; i <= 6; i++) { await B.evaluate(i => { setValue(ED.value.replace(/\n*$/, '\n') + 'gopi ' + i + '2\n'); changed(); return flushSave(); }, i); await wait(700); }
  await typing; await quiet([A, B]); await wait(500); await quiet([A, B]);
  const tA = await A.evaluate(() => ED.value), tB = await B.evaluate(() => ED.value); const need = [...Array(12)].map((_, i) => `suri ${i + 1}1`).concat([...Array(6)].map((_, i) => `gopi ${i + 1}2`));
  ok(need.every(l => tA.split('\n').filter(x => x === l).length === 1) && need.every(l => tB.split('\n').filter(x => x === l).length === 1), 'All 18 lines are on both phones, each once', { miss: need.filter(l => !tA.includes(l)), missB: need.filter(l => !tB.includes(l)), tA });

  console.log('\n[Sync] app closed without internet');
  await offline(A, true);
  await A.evaluate(async () => { await createFile('Raat ka note', ['20/12/2026', 'gopi 77']); await flushSave(); const e = KH.data.entries.find(x => !x.deleted && x.amount === 90); e.amount = 95; e.updatedAt = new Date().toISOString(); await khSave(); await khSaving; }); await wait(600);
  await A.ctx.setOffline(false); await A.reload(); await ready(A); await offline(A, false);           // "switched off", later opened again
  ok(await until(B, () => state.files.some(f => f.title === 'Raat ka note'), null, 20000), 'A note written before closing the app reaches the other phone after the next start');
  ok(await until(B, () => khBalance(khResolve('suri').id) === 95, null, 12000), '… and the khata change too', await B.evaluate(() => khBalance(khResolve('suri').id)));

  console.log('\n[Sync] one note is refused by the server');
  mock.fail = (pg, a) => a.ops.some(o => /notes\//.test(o.path) && JSON.stringify(o.data || {}).includes('KHARAB'));
  await A.evaluate(async () => { await createFile('KHARAB', ['20/12/2026', 'gopi 1']); await flushSave(); await createFile('Achha', ['20/12/2026', 'gopi 2']); await flushSave(); const e = KH.data.entries.find(x => !x.deleted && x.amount === 95); e.amount = 96; e.updatedAt = new Date().toISOString(); await khSave(); });
  ok(await until(B, () => state.files.some(f => f.title === 'Achha') && khBalance(khResolve('suri').id) === 96, null, 15000), 'Everything else is still sent');
  ok(await until(A, () => teamTroubles().some(t => /KHARAB/.test(t.t)), null, 5000), 'The phone says which note is stuck', await A.evaluate(() => teamTroubles()));
  mock.fail = null; await A.evaluate(() => { for (const k in Team.bad) Team.bad[k].next = 0; teamPushSoon(10); });
  ok(await until(B, () => state.files.some(f => f.title === 'KHARAB'), null, 15000) && await until(A, () => !teamTroubles().length, null, 5000), 'Accepted later → sent, warning gone', await A.evaluate(() => teamTroubles()));

  console.log('\n[Sync] worker without khata permission');
  ok(await join(W, await invite(A, { role: 'worker', name: 'Ramu', perms: { khataView: false, khataBalance: false } })), 'Ramu joins');
  ok(await until(W, () => KH.data.parties.length === 2), 'He gets the names');
  const wd = await W.evaluate(async () => JSON.stringify([KH.data, await Store.get('khata')])); ok(!/9000000001|9876500000|a@upi.*phone/.test(wd) && !/"amount"/.test(wd) && /Gopu/.test(wd), 'Only names on his phone – no numbers, no amounts', wd.slice(0, 400));
  ok(!(mock.denied || []).length, 'The app never even asks for something it may not see', mock.denied);
  const wuid = await W.evaluate(() => Team.uid);
  await A.evaluate(u => teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT) }), wuid);
  ok(await until(W, () => KH.data.entries.some(e => e.amount === 96) && khResolve('gopi').phone === '9000000001', null, 12000), 'Owner allows the khata → it comes');
  await A.evaluate(u => teamSetMember(u, { perms: Object.assign({}, PERM_DEFAULT, { khataBalance: false }) }), wuid);
  ok(await until(W, async () => { await khSaving; const d = JSON.stringify(await Store.get('khata')); return !/9000000001/.test(d) && !/"amount"/.test(d) && KH.data.parties.length === 2; }, null, 12000), 'Taken away again → erased from the phone, not just hidden');
  ok(!(mock.denied || []).length, 'Still nothing refused by the server', mock.denied);

  console.log('\n[Sync] codes');
  const N = await phone('N'); const cx = await invite(A, { role: 'worker', name: 'Naya', perms: {} }); mock.docs.get('invites/' + cx).exp = Date.now() - 1000;
  ok(await join(N, cx) === false, 'A code older than 48 hours does not work'); const c5 = await invite(A, { role: 'worker', name: 'Naya', perms: {} });
  const two = await phone('N2'); const [r1, r2] = await Promise.all([join(N, c5), join(two, c5)]); ok((r1 ? 1 : 0) + (r2 ? 1 : 0) === 1, 'One code on two phones at the same moment: only one gets in', [r1, r2]);
  const J = r1 ? N : two; const ju = await J.evaluate(() => Team.uid); await J.evaluate(async () => { await createFile('Naya ka note', ['20/12/2026', 'gopi 5']); await flushSave(); }); await quiet([J]);
  await offline(J, true); await J.evaluate(async () => { setValue('20/12/2026\ngopi 5\nsuri 123\n'); changed(); await flushSave(); }); await A.evaluate(u => teamSetMember(u, { active: false }), ju); await wait(800); await offline(J, false);
  ok(await until(J, () => !teamOn(), null, 12000), 'Removed phone leaves the team');
  ok(await J.evaluate(async () => { const f = state.files.find(x => /Bheja nahi gaya/.test(x.title)); const r = f && await Store.get(f.id); return !!r && JSON.stringify(r).includes('suri 123'); }), 'A line it could not send any more stays on that phone (marked), it does not vanish');
  ok(await J.evaluate(() => TeamTestAdapter.stopped === 1), 'Its cloud cache and login are cleared');
  ok(await join(J, await invite(A, { role: 'worker', name: 'Naya', perms: {} })), 'The same phone can come back with a new code');
  const em = await invite(A, { role: 'owner', name: 'Owner', perms: {}, emergency: true }); ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(em) && !mock.docs.get('invites/' + em).exp, 'Emergency owner code: 12 letters, does not run out', em);
  const E = await phone('E'); ok(await join(E, em.toLowerCase().replace(/-/g, '')) && await until(E, () => teamOwner() && KH.data.entries.length > 0), 'New phone + emergency code = owner again, everything there');

  console.log('\n[Sync] a lot of entries in one 10-day block');
  await A.evaluate(async () => { const now = new Date().toISOString(), g = khResolve('gopi').id; for (let i = 0; i < 1300; i++) KH.data.entries.push({ id: 'ke_big' + i, partyId: g, date: '2026-12-24', amount: 1, effect: 'gave', reason: 'udhaar', reasonName: 'Udhaar', src: { fileId: 'file_x', fileTitle: 'Bada', sheetId: 'sh_1', sheetName: 'Sheet 1', line: 'gopi 1', pos: i, x: 1, formula: 'x', date: '2026-12-24', detached: now }, createdAt: now, updatedAt: now, hist: [], msgs: [] }); await khSave(); });
  ok(await until(E, () => KH.data.entries.filter(e => /^ke_big/.test(e.id)).length === 1300, null, 30000), 'All 1,300 reach the other phone');
  const S = await A.evaluate(() => Team.st.shop); const blocks = [...mock.docs.keys()].filter(k => k.startsWith(`shops/${S}/kh/e_2026_12_c`)); const mx = Math.max(...blocks.map(k => Object.keys(mock.docs.get(k).e).length));
  ok(blocks.length >= 4 && mx <= 460, 'They are split into blocks of about 400', blocks.map(k => [k.split('/').pop(), Object.keys(mock.docs.get(k).e).length]));

  early = [A, B, W, N, two, E];
  }

  console.log('\n[Sync] long random run: 2 owners + 1 worker, internet comes and goes');
  mock = createFbMock(); let seed = +process.env.SEED || 12345; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const O = await phone('O'), Q = await phone('Q'), R = await phone('R');
  await O.evaluate(async () => { await khLoad(); for (const n of ['Gopi', 'Suri', 'Ramesh', 'Mohan', 'Lata']) await khUpsertParty({ name: n, phone: '98765432' + String(10 + KH.data.parties.length) }); await createFile('N1', ['20/12/2026', 'gopi 10', 'suri 20']); await flushSave(); });
  await createTeam(O, 'Zufall'); await quiet([O]); await join(Q, await invite(O, { role: 'owner', name: 'Owner', perms: {} })); await join(R, await invite(O, { role: 'worker', name: 'Ramu', perms: { khataView: true, khataBalance: true, editOld: true, newFile: true } })); await quiet([O, Q, R]);
  const names = ['gopi', 'suri', 'ramesh', 'mohan', 'lata']; let uniq = 1000; const written = []; const phones = [O, Q, R]; const NR = +process.env.ROUNDS || 90;
  const where = {}; const step = async p => {
    const k = rnd(100), nm = names[rnd(5)], amt = ++uniq;
    if (k < 45) { written.push(`${nm} ${amt}`); where[`${nm} ${amt}`] = [p.nm, p.online, step.i, 'add']; await p.evaluate(async ([l, w]) => { const mine = state.files.filter(f => w ? (!f.own || f.own === Team.uid) : true); let f = mine[Math.floor(Math.random() * mine.length)]; if (!f) { await createFile('W' + Date.now() % 1000, ['20/12/2026', l]); await flushSave(); return; } if (state.fileId !== f.id) await openFile(f.id); setValue(ED.value.replace(/\n*$/, '\n') + l + '\n'); changed(); if (Math.random() < .7) await flushSave(); }, [`${nm} ${amt}`, p === R]); }
    else if (k < 55) { written.push(`${nm} ${amt}`); where[`${nm} ${amt}`] = [p.nm, p.online, step.i, 'new']; await p.evaluate(async ([l, n]) => { await createFile('Naya ' + n, ['20/12/2026', l]); await flushSave(); }, [`${nm} ${amt}`, uniq]); }
    else if (k < 75 && p !== R) await p.evaluate(async () => { await flushSave(); const pl = await khCollect(); const G = [{ party: null, lines: pl.adds.filter(() => Math.random() < .8).map(ref => ({ kind: 'add', ref, on: true })) }]; if (G[0].lines.length) await khCommit(true, pl, G); });
    else if (k < 82 && p !== R) await p.evaluate(async a => { const l = KH.data.entries.filter(e => !e.deleted); if (!l.length) return; const e = l[Math.floor(Math.random() * l.length)]; e.amount = a; e.updatedAt = new Date().toISOString(); if (e.src) e.src = Object.assign({}, e.src, { lock: 'edit', date: e.src.date || e.date }); await khSave(); }, amt);
    else if (k < 86 && p !== R) await p.evaluate(async () => { const l = KH.data.entries.filter(e => !e.deleted); if (l.length) await khDeleteEntries([l[Math.floor(Math.random() * l.length)]]); });
    else if (k < 90 && p !== R) await p.evaluate(async a => { const l = KH.data.parties; const x = l[Math.floor(Math.random() * l.length)]; await khUpsertParty({ phone: '900000' + a }, x.id); }, amt);
    else await offline(p, p.online);
  };
  for (let i = 0; i < NR; i++) { step.i = i; const p = phones[rnd(3)]; try { await step(p); } catch (e) { console.log('   step', i, e.message.slice(0, 200)); fail++; } if (rnd(4) === 0) await wait(rnd(900)); if (i === NR >> 1) { if (!O.online) await offline(O, false); await O.reload(); await ready(O); } }
  for (const p of phones) if (!p.online) await offline(p, false); await Promise.all(phones.map(p => p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); return flushSave(); })));
  ok(await quiet(phones, 60000), 'All phones calm at the end', await Promise.all(phones.map(p => p.evaluate(() => [Team.status, Team.err, Team.dirty.kh, [...Team.dirty.notes], Object.values(Team.bad), teamLater.size]))));
  await wait(1500); await quiet(phones, 20000);
  const kO = await khata(O), kQ = await khata(Q), kR = await khata(R);
  ok(same(kO, kQ), 'Both owner phones have exactly the same khata', [kO.b, kQ.b, kO.e.length, kQ.e.length, kO.e.filter(x => !kQ.e.includes(x)).slice(0, 4), kQ.e.filter(x => !kO.e.includes(x)).slice(0, 4)]);
  ok(same(kO, kR), 'The worker sees exactly the same khata', [kO.b, kR.b]);
  const notes = p => p.evaluate(async () => { const o = {}; for (const f of state.files) { const r = await Store.get(f.id); o[f.id] = r.sheets.map(s => s.rows.map(x => x.text).join('\n').replace(/\n+$/, '')).join('\u0001'); } return o; });
  const nO = await notes(O), nQ = await notes(Q); const key = o => JSON.stringify(Object.entries(o).filter(x => /[a-z]+ \d/.test(x[1].replace(/^.*20\d\d.*$/gm, ''))).sort()); ok(key(nO) === key(nQ), 'Both owner phones have exactly the same notes', [Object.keys(nO).length, Object.keys(nQ).length]);
  const allText = Object.values(nO).join('\n').split('\n'); const cnt = l => allText.filter(x => x === l).length; const miss = written.filter(l => cnt(l) !== 1);
  ok(!miss.length, `Every one of the ${written.length} written lines is there exactly once`, miss.map(l => [l, cnt(l), where[l]]), NR >> 1);
  const srv = Object.fromEntries([...mock.docs.entries()].filter(x => /\/notes\//.test(x[0])).map(([k, d]) => [k.split('/').pop(), Object.values(d.s || {}).filter(s => !s._del).map(s => s.text.replace(/\n+$/, '')).join('\u0001')])); ok(key(nO) === key(srv), 'The server has the same');
  // publish the rest on one phone → the khata must be exactly the sum of all lines that were not changed / deleted by hand
  await O.evaluate(async () => { const pl = await khCollect(); await khCommit(true, pl, [{ party: null, lines: pl.adds.map(ref => ({ kind: 'add', ref, on: true })) }]); }); await quiet(phones, 30000);
  const chk = await O.evaluate(() => { const by = new Map(); for (const e of KH.data.entries) if (e.src && e.src.line && !e.undone) by.set(e.src.fileId + '|' + e.src.sheetId + '|' + e.src.line, (by.get(e.src.fileId + '|' + e.src.sheetId + '|' + e.src.line) || 0) + 1); const twice = [...by].filter(x => x[1] > 1); return { twice, lines: [...by.keys()].map(k => k.split('|').pop()) }; });
  ok(!chk.twice.length, 'No line was published twice', chk.twice.slice(0, 5)); const un = written.filter(l => !chk.lines.includes(l)); ok(!un.length, 'Every line is in the khata', un.slice(0, 8));
  ok(same(await khata(O), await khata(Q)), 'Same khata on both phones after the last publish');
  ok(!(mock.denied || []).length, 'Nothing was refused by the server rules', (mock.denied || []).slice(0, 5));
  for (const p of [...early, O, Q, R]) ok(p.errs.length === 0, `No JS errors on ${p.nm}`, p.errs);
  await browser.close();
  console.log(`\nSYNC PASS ${pass}  FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
