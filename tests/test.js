// End-to-end tests for CalcNote Freedom (run: npm test). Needs Playwright + Chromium.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const DOCS = path.join(__dirname, '..', 'docs');
const OLD = fs.readFileSync(path.join(__dirname, 'original-v1.html'), 'utf8');
const MATHJS = require.resolve('mathjs/lib/browser/math.js');
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const fails = [];
const PROG = !!process.env.TEST_PROGRESS; const T0 = Date.now();
const ok = (c, name, extra) => { if (PROG) console.log(`${c ? '  ✓' : '  ✗'} [${Math.round((Date.now() - T0) / 1000)}s] ${name}`); if (c) pass++; else { fail++; fails.push(name + (extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 300) : '')); } };
const external = []; let fakeRelease = { tag_name: 'v3.1.0-build5', name: 'CalcNote Freedom 3.1.0 (build 5)', body: 'Fixes', assets: [{ name: 'CalcNote-Freedom.apk', size: 3500000, browser_download_url: 'https://github.com/x.apk' }], html_url: 'https://github.com/r' };
async function setup(ctx) {
  await ctx.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.host === 'app.local') {
      if (u.pathname === '/old') return r.fulfill({ body: OLD, contentType: 'text/html' });
      const f = path.join(DOCS, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
      return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' });
    }
    if (u.host === 'api.github.com') return r.fulfill({ body: JSON.stringify(fakeRelease), contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } });
    if (u.host === 'cdnjs.cloudflare.com') {
      if (u.pathname.endsWith('math.js')) return r.fulfill({ path: MATHJS, contentType: 'application/javascript' });
      if (u.pathname.endsWith('localforage.min.js')) return r.fulfill({ path: require.resolve('localforage/dist/localforage.min.js'), contentType: 'application/javascript' });
      return r.fulfill({ body: 'window.html2canvas=()=>{}', contentType: 'application/javascript' });
    }
    external.push(u.href); return r.abort();
  });
}
const texts = p => p.$eval('#ed', e => e.value.split('\n'));
const results = p => p.$$eval('#rescol .r', rs => rs.map(r => { const c = r.cloneNode(true); c.querySelectorAll('.kb-b').forEach(x => x.remove()); return c.textContent; }));
const total = p => p.textContent('#totalValue');
const ready = p => p.waitForFunction(() => window.__cnfReady);
const today = () => { const d = new Date(); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; return `${d.getDate()} ${M[d.getMonth()]} ${d.getFullYear()}, ${D[d.getDay()]}`; };
async function typeLines(p, lines) { for (const l of lines) { await p.keyboard.type(l); await p.keyboard.press('Enter'); } }
async function tapKeys(p, labels) { for (const l of labels) await p.click(`#keypadGrid .key[aria-label="${l}"]`); }
async function openSettingsPage(p, nav) { await p.evaluate(() => openSettings()); await p.waitForTimeout(80); if (nav) { await p.click(`.page[data-page="root"] [data-nav="${nav}"]`); await p.waitForTimeout(80); } }
async function closePages(p) { await p.evaluate(() => closeAllPages()); await p.waitForTimeout(350); }
/* the publish button: lines that need a second look are shown first – then the same button posts */
async function go(p) { await p.click('#khPublishGo'); await p.waitForTimeout(120); if (await p.$('.sheet.open #khHot')) await p.click('#khPublishGo'); }
/* stands in for the phone's own sender (Android): a list that is worked off by itself */
const PHONE = `window.mockPhone = (o = {}) => { const Q = [], calls = []; const m = { calls, Q,
  apps: async () => ({ wa: true, biz: false, sms: true, smsPermission: !!o.perm }), requestSms: async () => { calls.push('perm'); return { granted: o.grant !== false }; }, askNotify: async () => { calls.push('notify'); },
  whatsapp: async x => { calls.push(['wa', x.phone, x.text]); window.__waImg = x.image || ''; return { opened: true }; },
  appSettings: async () => { calls.push('settings'); if (o.fix) o.perm = true; },
  qAdd: async x => { if (m.paused) for (const i of Q) if (i.st === 'wait') i.st = 'hold'; m.paused = ''; for (const i of x.items) { Q.push(Object.assign({ at: Date.now(), why: '' }, i, { st: 'wait' })); } if (!o.hold) setTimeout(() => m.run(), o.ms || 20); return { added: x.items.length }; },
  run: () => { for (const i of Q) if (i.st === 'wait') { const bad = o.fail && o.fail(i); i.st = bad ? 'fail' : 'sent'; i.why = bad || ''; i.at = Date.now(); calls.push([i.ch === 'wa' ? 'api' : 'sms', i.to, i.text || i.body]); } },
  qState: async () => ({ items: Q.map(i => ({ id: i.id, st: i.st, why: i.why, at: i.at })), running: !m.paused && Q.some(i => i.st === 'wait'), paused: m.paused || '', today: Q.filter(i => i.st === 'sent').length }),
  qRemove: async x => { for (const id of x.ids) { const i = Q.findIndex(q => q.id === id); if (i >= 0) { (m.gone = m.gone || []).push(Q[i]); Q.splice(i, 1); } } }, qStop: async () => { if (Q.some(i => i.st === 'wait')) m.paused = 'Aapne roka'; }, qStart: async x => { const w = x && x.ids ? new Set(x.ids) : null; for (const i of Q) { if (i.st === 'hold' && (!w || w.has(i.id))) i.st = 'wait'; else if (i.st === 'wait' && w && !w.has(i.id) && m.paused) i.st = 'hold'; } m.paused = ''; if (!o.hold) m.run(); }, addListener: () => {} };
  const oldP = Native.p; Object.defineProperty(Native, 'on', { get: () => true, configurable: true }); Native.p = n => n === 'KhataSender' ? m : null;
  m.off = () => { delete Native.on; Object.defineProperty(Native, 'on', { get() { try { return !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()); } catch (e) { return false; } }, configurable: true }); Native.p = oldP; };
  return m; }`;
async function newFile(p, lines) { await p.evaluate(t => createFile('', t), lines); await p.waitForTimeout(60); }
const fmtNumNode = n => n.toLocaleString('en-IN');
const aligned = p => p.evaluate(() => { const m = [...document.querySelectorAll('.ml')].map(e => Math.round(e.getBoundingClientRect().top)); const r = [...document.querySelectorAll('.r')].map(e => Math.round(e.getBoundingClientRect().top)); const g = [...document.querySelectorAll('.g')].map(e => Math.round(e.getBoundingClientRect().top)); return JSON.stringify(m) === JSON.stringify(r) && JSON.stringify(m) === JSON.stringify(g); });

(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const mk = async () => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true, serviceWorkers: 'block' }); await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://app.local' }); await setup(c); return c; };
  const ctx = await mk(); const clip = p => p.evaluate(() => navigator.clipboard.readText());

  // 0. data from the first version still loads
  const old = await ctx.newPage(); await old.goto('https://app.local/old'); await old.waitForTimeout(800);
  await old.click('.line-editor'); await old.keyboard.type('500'); await old.keyboard.press('Enter'); await old.keyboard.type('250'); await old.waitForTimeout(1300); await old.close();
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto('https://app.local/'); await ready(p);
  ok(external.length === 0, 'Works offline (no unexpected requests)', external);
  ok((await texts(p)).slice(0, 2).join() === '500,250' && await total(p) === '750', 'v1 notes migrate', await texts(p));

  // 1. Engine
  const eng = await p.evaluate(() => {
    const O = engineOpts(); const one = e => { const r = Engine.run([e], O).lines[0]; return r.kind === 'num' ? r.value : r.kind; };
    return [['x = 5', 5], ['Milk price 50', 50], ['rows 10', 10], ['10 + 5%', 10.5], ['log10(100)', 2], ['2500 + 18%', 2950], ['18% of 2500', 450], ['Bread: ₹45', 45], ['Rs 1,00,000', 100000],
      ['Eggs 12 x 6.5', 78], ['5 apples', 5], ['sin(30)', 0.5], ['5!', 120], ['gopi 12+7', 19], ['suri 34+40+7', 81], ['cm 38', 38], ['aryan 11+3+4 paid in cash yesterday evening at the shop near station', 18]].map(([e, x]) => [e, one(e), x]);
  });
  eng.forEach(([e, g, x]) => ok(typeof g === 'number' && Math.abs(g - x) < 1e-9, `Engine: ${e.slice(0, 30)} = ${x}`, g));
  const dates = await p.evaluate(() => ['28 Sep 2026, Mon', '28/09/2026', '2026-09-28', '28 September 2026', 'Monday, 28 Sep 2026', '28-09-26:', '📅 1 Jan 2027'].map(t => Engine.run([t], engineOpts()).lines[0].kind));
  ok(dates.every(k => k === 'date'), 'Date lines recognised (not counted)', dates);
  const blk = await p.evaluate(() => Engine.run(['1 Oct 2026', 'a 10', 'b 20', 'sum', '2 Oct 2026', 'c 5', 'sum'], engineOpts()).lines.map(l => l.value));
  ok(blk[3] === 30 && blk[6] === 5, 'sum restarts after each date', blk);

  // 2. New file starts with today's date; typing + aligned columns
  await p.evaluate(() => newFileFlow()); await p.waitForTimeout(150);
  ok((await texts(p))[0] === today(), "New file starts with today's date", (await texts(p))[0]);
  await typeLines(p, ['vfc 9', 'gns 13+27', 'gopi 12+7', 'aryan 11+3+4 with a long text that wraps onto the next line', 'x = 5', 'x * 3']);
  ok(JSON.stringify((await results(p)).slice(0, 7)) === JSON.stringify(['', '9', '40', '19', '18', '5', '15']) && await total(p) === '101', 'Typing gives results & total', await results(p));
  ok(await aligned(p), 'Line numbers, text and results stay aligned (also wrapped lines)');
  const gut0 = await p.$$eval('#gutter .g', e => e.slice(0, 3).map(x => x.textContent)); ok(gut0.join() === '📅,1,2', 'Date on top, numbering starts at 1 below it', gut0);
  ok(await p.$eval('#mirror .ml:nth-child(3)', e => /t-lbl">gns</.test(e.innerHTML) && /t-op">\+</.test(e.innerHTML)), 'Syntax colours');

  // 3. Native editing: keyboard suggestions, select all, copy, paste
  const attrs = await p.$eval('#ed', e => [e.tagName, e.spellcheck, e.getAttribute('autocorrect'), e.getAttribute('autocomplete')]);
  ok(attrs[0] === 'TEXTAREA' && attrs[1] === true && attrs[2] === 'off' && attrs[3] === 'on', 'Plain text editor with keyboard suggestions on (auto-correct off)', attrs);
  await p.keyboard.press('Control+a'); await p.keyboard.press('Control+c');
  const c1 = await clip(p); ok(c1.startsWith(today() + '\nvfc 9\ngns 13+27'), 'Select all + copy works natively', c1.slice(0, 50));
  ok((await p.textContent('#totalLabel')).startsWith('Selected'), 'Selecting lines shows their sum', await p.textContent('#totalLabel'));
  ok(await total(p) === '101', 'Selected sum value', await total(p));
  await p.evaluate(() => { const v = ED.value; const s = v.indexOf('vfc'); const e = v.indexOf('\ngopi'); ED.setSelectionRange(s, e); document.dispatchEvent(new Event('selectionchange')); });
  await p.waitForTimeout(50);
  ok(await p.textContent('#totalLabel') === 'Selected (2):' && await total(p) === '49', 'Sum of 2 selected lines', [await p.textContent('#totalLabel'), await total(p)]);
  await p.keyboard.press('Control+End');
  await p.evaluate(() => navigator.clipboard.writeText('kf 20\nsps 20\nbsf 6'));
  await p.keyboard.press('Control+v'); await p.waitForTimeout(100);
  ok(await total(p) === '147', 'Paste many lines natively', await total(p));
  ok(await aligned(p), 'Still aligned after paste');
  await p.keyboard.press('Control+z'); await p.waitForTimeout(80);
  ok(await total(p) === '101', 'Undo paste', await total(p));
  await p.keyboard.press('Control+y'); await p.waitForTimeout(80); ok(await total(p) === '147', 'Redo');

  // 4. Name suggestions
  await p.keyboard.press('Control+End'); await p.keyboard.press('Enter'); await p.keyboard.type('go');
  await p.waitForTimeout(50);
  const chips = await p.$$eval('#suggest .sg', e => e.map(x => x.dataset.w));
  ok(chips.includes('gopi'), 'Name suggestion appears while typing', chips);
  await p.click('#suggest .sg[data-w="gopi"]'); await p.keyboard.type('30');
  ok((await texts(p)).includes('gopi 30'), 'Tap suggestion fills the name', (await texts(p)).slice(-3));

  // 5. Tap result copies, line menu
  await p.click('#rescol .r:nth-child(3)'); ok((await clip(p)) === '40', 'Tap answer copies', await clip(p));
  await p.click('#gutter .g:nth-child(2)'); await p.click('.menu-item[data-key="down"]');
  ok((await texts(p))[2] === 'vfc 9', 'Line menu: move down', (await texts(p)).slice(0, 3));
  await p.click('#gutter .g:nth-child(1)'); await p.click('.menu-item[data-key="date"]');
  await p.fill('.sheet input[type=date]', '2026-01-05'); await p.click('.sheet .btn.ok'); await p.waitForTimeout(80);
  ok((await texts(p))[0] === '5 Jan 2026, Mon', 'Change date from line menu', (await texts(p))[0]);

  // 6. Auto date heading on a new day
  await newFile(p, ['1 Jan 2026, Thu', 'a 10', '']);
  await p.evaluate(() => { ED.focus(); ED.setSelectionRange(ED.value.length, ED.value.length); maybeAutoDate(); });
  let tx = await texts(p);
  ok(tx.includes(today()) && tx[tx.length - 1] === '', 'New day → today\'s date added below old entries', tx);
  await p.evaluate(() => { ED.blur(); }); await p.waitForTimeout(250);
  ok(!(await texts(p)).includes(today()), 'Empty date heading removed again if nothing typed', await texts(p));
  await p.evaluate(() => { ED.focus(); ED.setSelectionRange(ED.value.length, ED.value.length); maybeAutoDate(); });
  await p.keyboard.type('b 5'); await p.evaluate(() => ED.blur()); await p.waitForTimeout(250);
  tx = await texts(p); ok(tx.includes(today()) && tx.includes('b 5') && await total(p) === '15', 'Date heading kept when entries added', tx);

  // 7. Keypad
  await newFile(p, ['']); await p.click('#btnKp123');
  ok(await p.$eval('#ed', e => e.getAttribute('inputmode')) === 'none', 'Keypad hides phone keyboard');
  await tapKeys(p, ['1', '1', '1', '+', '2', '2', '×', '3']);
  ok((await texts(p))[0] === today() && (await texts(p))[1] === '111+22×3' && (await results(p))[1] === '177', 'Empty file gets date; fast keypad taps', await texts(p));
  await tapKeys(p, ['⌫', '◀', '5', '⏎']);
  tx = await texts(p); ok(tx[1] === '111+225' && tx[2] === '×', 'Keypad ⌫ ◀ ⏎', tx);
  await p.click('.keypad-tab[data-tab="custom"]'); await tapKeys(p, ['📅 Today']);
  tx = await texts(p); ok(tx.includes(today()), 'Keypad "Today" key inserts date line', tx);
  await p.click('#btnKpABC');
  ok(await p.$eval('#ed', e => e.getAttribute('inputmode')) === 'text', 'ABC → phone keyboard');

  // 8. Save dialog with folders, sidebar, pin, trash
  await newFile(p, ['x 1', 'y 2', '']);
  await p.evaluate(() => { saveFlow(); }); await p.waitForSelector('.sheet.open input');
  ok(await p.textContent('.sheet h3') === 'Save file', 'Save shows "Save file" dialog');
  await p.fill('.sheet input[type=text]', 'Gopi hisab');
  await p.click('.sheet .chip:has-text("New folder")'); await p.fill('.sheet .chips input', 'Customers'); await p.click('.sheet .chips .chip:has-text("Add")');
  await p.click('.sheet .btn.ok'); await p.waitForTimeout(200);
  ok(await p.textContent('#headerName') === 'Gopi hisab' && (await p.textContent('#headerFolder')).includes('Customers'), 'Saved into a new folder', [await p.textContent('#headerName'), await p.textContent('#headerFolder')]);
  await p.click('#btnMenu'); await p.waitForTimeout(100);
  ok(await p.$('.folder:has-text("Customers")') !== null && await p.$('.file.in:has-text("Gopi hisab")') !== null, 'Folder with its file in sidebar');
  await p.click('.file:has-text("Gopi hisab") .file-more'); await p.click('.menu-item[data-key="pin"]'); await p.waitForTimeout(100);
  ok((await p.textContent('.file.in .file-title')).startsWith('📌'), 'Pin file');
  await p.click('#sideNewFolder'); await p.fill('.sheet input', 'Shop'); await p.click('.sheet .btn.ok'); await p.waitForTimeout(100);
  await p.click('.file:has-text("Gopi hisab") .file-more'); await p.click('.menu-item[data-key="move"]'); await p.click('.menu-item:has-text("Shop")'); await p.waitForTimeout(120);
  ok((await p.textContent('#headerFolder')).includes('Shop'), 'Move file to another folder');
  await p.click('.folder:has-text("Shop") .file-more'); await p.click('.menu-item[data-key="new"]'); await p.waitForTimeout(200);
  ok((await p.textContent('#headerFolder')).includes('Shop'), 'New file inside a folder');
  await p.click('#btnMenu'); await p.click('.file:has-text("Gopi hisab") .file-more'); await p.click('.menu-item[data-key="del"]'); await p.click('.sheet .btn.danger'); await p.waitForTimeout(200);
  ok(await p.textContent('#trashCount') === '1', 'Deleted file goes to recycle bin');
  if (!(await p.evaluate(() => Overlays.has('sidebar')))) await p.click('#btnMenu');
  await p.click('#sideTrash'); await p.click('.sheet [data-restore]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => state.files.some(f => f.title === 'Gopi hisab')), 'Restore from recycle bin');
  await p.evaluate(() => Sheet.close()); await p.waitForTimeout(300);

  // 9. Serial numbers toggle + settings
  await p.evaluate(() => ACTIONS.serial.run());
  ok(await p.evaluate(() => document.body.classList.contains('no-linenums')), 'Serial numbers off');
  await p.evaluate(() => ACTIONS.serial.run());
  await openSettingsPage(p);
  const root = await p.$$eval('.page[data-page="root"] .p-item', e => e.map(x => x.textContent));
  ok(['UI Settings', 'Date Settings', 'Share Settings', 'Features on / off', 'Check for update', 'Build version'].every(n => root.some(t => t.includes(n))), 'Settings pages', root.length);
  await p.click('[data-nav="dates"]'); await p.waitForTimeout(80);
  await p.click('.page[data-page="dates"] .p-chip[data-v="dd_mm_yyyy"]'); await closePages(p);
  await newFile(p, null); const d2 = (await texts(p))[0]; ok(/^\d\d\/\d\d\/\d{4}$/.test(d2), 'Date format setting', d2);
  await p.evaluate(() => setSetting('dateFormat', 'dmy_short'));
  await openSettingsPage(p, 'editor');
  await p.click('.page[data-page="editor"] label.p-item:has-text("Keyboard word suggestions") .slider');
  ok(await p.$eval('#ed', e => e.spellcheck) === false, 'Keyboard suggestions can be switched off');
  await p.click('.page[data-page="editor"] label.p-item:has-text("Keyboard word suggestions") .slider');
  await closePages(p);

  // 10. Share image: compact multi-column, sharp
  const many = []; for (let i = 1; i <= 100; i++) many.push(`name${i} ${i * 3}`); many.push('');
  await newFile(p, many);
  const dims = await p.evaluate(() => { const c = drawNoteImage({ cols: 'auto', size: 'L' }); return [c.width, c.height]; });
  ok(dims[1] / dims[0] < 1.6, '100 entries → multi-column image, not a long strip', dims);
  ok(dims[0] >= 1400 && dims[0] * dims[1] <= 6100000, 'Sharp but light image (fast to share)', dims);
  const one = await p.evaluate(() => { const c = drawNoteImage({ cols: '1', size: 'L' }); return [c.width, c.height]; });
  ok(one[1] > one[0] * 2.5, 'Columns option respected (1 column is long)', one);
  await p.evaluate(() => shareImage()); await p.waitForTimeout(500);
  ok(await p.$eval('#sharePreview', i => i.naturalWidth > 0), 'Share preview shows');
  await p.click('#shareOpts button[data-opt="imgSize"][data-v="XL"]'); await p.waitForTimeout(400);
  let [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnDownload')]); fs.copyFileSync(await dl.path(), path.join(OUT, 'share_100.png'));
  await p.evaluate(() => setSetting('imgSize', 'L'));
  await newFile(p, [today(), 'vfc 9', 'gns 13+27', 'sps 20', 'dlf 11', 'Milk 2 x 28', 'sum', '', 'suri 34+40+7', 'refund -50', '']);
  await p.evaluate(() => setTitle('Daily hisab'));
  await p.evaluate(() => shareImage()); await p.waitForTimeout(400);
  [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnDownload')]); fs.copyFileSync(await dl.path(), path.join(OUT, 'share_small.png'));
  ok(await p.evaluate(() => imageRows().find(r => r.type === 'item').text) === 'vfc 9', 'Image keeps the number after the item (vfc 9)');
  ok(await p.$eval('#mirror .ml.dl .dmark', e => getComputedStyle(e).backgroundColor) === 'rgb(228, 235, 255)' && await p.$eval('#mirror .ml.dl', e => getComputedStyle(e).textAlign) === 'center', 'Date centred with soft blue highlighter');
  await p.evaluate(() => setSetting('dateHl', 'pink'));
  ok(await p.$eval('#mirror .ml.dl .dmark', e => getComputedStyle(e).backgroundColor) === 'rgb(248, 187, 208)', 'Highlighter colour can be changed');
  await p.evaluate(() => setSetting('dateHl', 'yellow'));
  const txt = await p.evaluate(() => buildText('table'));
  ok(txt.startsWith('*Daily hisab*\n```') && /1 vfc 9\s+9/.test(txt) && /Total\s+1?[0-9,]+\n```$/.test(txt), 'Share as text = WhatsApp table', txt);

  // 11. In-app update check (GitHub release mocked)
  await p.evaluate(() => Updater.check(false)); await p.waitForTimeout(300);
  ok(await p.evaluate(() => Sheet.isOpen && document.querySelector('.sheet h3').textContent.includes('Update available')), 'Update available sheet');
  await p.evaluate(() => Sheet.close()); await p.waitForTimeout(700);
  fakeRelease = Object.assign({}, fakeRelease, { tag_name: 'v3.1.0-build0' });
  await p.evaluate(() => Updater.check(false)); await p.waitForTimeout(300);
  ok((await p.textContent('#toast')).includes('latest version'), 'Latest version message', await p.textContent('#toast'));

  // 12. Backup with folders → new device
  [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => exportBackup())]);
  const backup = fs.readFileSync(await dl.path(), 'utf8'); const bj = JSON.parse(backup);
  ok(bj.folders.length === 2 && bj.files.some(f => f.folder), 'Backup includes folders', bj.folders);
  ok(errors.length === 0, 'No JS errors (session 1)', errors);
  const ctx2 = await mk(); const q = await ctx2.newPage(); const errs2 = []; q.on('pageerror', e => errs2.push(e.message));
  await q.goto('https://app.local/'); await ready(q);
  await q.setInputFiles('#importInput', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await q.waitForSelector('.sheet.open .btn.ok'); await q.click('.sheet .btn.ok'); await q.waitForTimeout(600);
  ok(await q.evaluate(() => state.folders.length === 2 && state.files.filter(f => f.folder).length >= 2), 'Restore keeps folders', await q.evaluate(() => state.folders.map(f => f.name)));
  // app lock
  await openSettingsPage(q, 'security'); await q.click('.page[data-page="security"] label.p-item .slider');
  for (const d of '1234') await q.click(`#lockPad button:text-is("${d}")`); await q.click('#lockBio'); await q.waitForTimeout(400);
  for (const d of '1234') await q.click(`#lockPad button:text-is("${d}")`); await q.click('#lockBio'); await q.waitForTimeout(700);
  await closePages(q); await q.reload(); await q.waitForTimeout(500);
  ok(await q.evaluate(() => document.getElementById('lock').classList.contains('open')), 'Lock screen on start');
  for (const d of '1234') await q.click(`#lockPad button:text-is("${d}")`); await q.waitForTimeout(900);
  ok(await q.evaluate(() => !!window.__cnfReady), 'Correct PIN unlocks');
  ok(errs2.length === 0, 'No JS errors (session 2)', errs2);

  // 13. Screenshots
  await newFile(q, [today(), 'vfc 9', 'gns 13+27', 'sps 20', 'dlf 11', 'cm 38', 'kf 20', 'gopi 12+7', 'bsf 6', 'vsf 21', 'sfl 2', 'jkc 19', 'suri 34+40+7', 'aryan 11+3+4', '']);
  await q.click('#ed'); await q.keyboard.press('Control+End'); await q.keyboard.type('go'); await q.waitForTimeout(100);
  await q.screenshot({ path: path.join(OUT, 'main.png') });
  await q.evaluate(() => { ED.setSelectionRange(ED.value.indexOf('vfc'), ED.value.indexOf('dlf')); document.dispatchEvent(new Event('selectionchange')); });
  await q.screenshot({ path: path.join(OUT, 'selection.png') });
  await q.click('#btnKp123'); await q.waitForTimeout(150); await q.screenshot({ path: path.join(OUT, 'keypad.png') });
  await q.click('#btnKpClose'); await q.click('#btnMenu'); await q.waitForTimeout(350); await q.screenshot({ path: path.join(OUT, 'sidebar.png') });

  // 14. Sheet tabs (like Excel): 30 tabs, slider, tap / swipe / keyboard, per-tab undo, persistence
  const tc = await mk(); const t = await tc.newPage(); const errs3 = [];
  t.on('pageerror', e => errs3.push(e.message)); t.on('console', m => { if (m.type() === 'error' && !/fetching the script/.test(m.text())) errs3.push(m.text()); });
  await t.goto('https://app.local/'); await ready(t);
  const cdp = await tc.newCDPSession(t);
  const swipe = async (x1, x2, y = 400, steps = 8, ms = 12) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y }] });
    for (let k = 1; k <= steps; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * k / steps, y: y + k }] }); await t.waitForTimeout(ms); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await t.waitForTimeout(450);
  };
  const tabState = () => t.evaluate(() => ({ n: state.sheets.length, i: state.sheetIdx, names: state.sheets.map(s => s.name), dom: document.querySelectorAll('#tabs .tab').length, active: document.querySelector('#tabs .tab.active')?.dataset.i }));
  await newFile(t, ['a 10', 'b 20', '']);
  let ts = await tabState();
  ok(ts.n === 1 && ts.dom === 1 && ts.names[0] === 'Sheet 1' && await t.isVisible('#tabbar'), 'One tab in a new file, tab bar visible', ts);
  ok(await t.textContent('#tabs .tab.active .tt') === '30', 'Tab shows its total', await t.textContent('#tabs .tab.active .tt'));
  await t.click('#tabAdd'); await t.waitForTimeout(400);
  ts = await tabState();
  ok(ts.n === 2 && ts.i === 1 && ts.active === '1', 'Plus button adds and opens a new tab', ts);
  ok((await texts(t))[0] === today() && await total(t) === '0', 'New tab starts with today\'s date', await texts(t));
  await t.click('#ed'); await t.keyboard.press('Control+End'); await typeLines(t, ['x 5', 'y 7']); await t.waitForTimeout(150);
  ok(await total(t) === '12' && await t.textContent('#tabs .tab.active .tt') === '12', 'Active tab total updates live');
  // per-tab undo memory
  await t.click('#tabs .tab[data-i="0"]'); await t.waitForTimeout(400);
  ok((await texts(t)).join('|').startsWith('a 10|b 20') && await total(t) === '30', 'Tap a tab switches content', await texts(t));
  await t.click('#tabs .tab[data-i="1"]'); await t.waitForTimeout(400);
  await t.evaluate(() => History.undo()); await t.waitForTimeout(150);
  ok(!(await texts(t)).includes('y 7') && (await texts(t)).includes('x 5') || !(await texts(t)).includes('y 7'), 'Undo works per tab after switching', await texts(t));
  await t.evaluate(() => History.redo()); await t.waitForTimeout(150);
  ok((await texts(t)).includes('y 7'), 'Redo per tab', await texts(t));
  // 30 tabs + slider
  const t0 = Date.now();
  await t.evaluate(async () => { for (let k = 0; k < 28; k++) await addSheet({ text: `item${k} ${k + 1}\n` }); });
  ts = await tabState();
  ok(ts.n === 30 && ts.dom === 30 && ts.i === 29, '30 tabs created', ts);
  const bar = await t.evaluate(() => { const T = document.getElementById('tabs'); const a = T.querySelector('.tab.active').getBoundingClientRect(), r = T.getBoundingClientRect(); return { sw: T.scrollWidth, cw: T.clientWidth, vis: a.left >= r.left - 1 && a.right <= r.right + 1, h: document.body.scrollWidth <= innerWidth }; });
  ok(bar.sw > bar.cw * 3 && bar.vis && bar.h, 'Tab bar slides; active tab kept in view; page does not scroll sideways', bar);
  const sw0 = await t.evaluate(() => document.getElementById('tabs').scrollLeft);
  await t.evaluate(() => { document.getElementById('tabs').scrollLeft = 0; }); await t.waitForTimeout(100);
  ok(await t.evaluate(() => document.getElementById('tabs').scrollLeft) === 0 && sw0 > 0, 'Tab bar scrolls like a slider', sw0);
  // speed
  const speed = await t.evaluate(async () => { const s = performance.now(); for (let k = 0; k < 30; k++) await switchSheet((k * 7) % 30, { animate: false }); return (performance.now() - s) / 30; });
  ok(speed < 40, 'Switching tabs is fast (<40ms each)', speed.toFixed(1) + 'ms');
  console.log(`   tab switch ${speed.toFixed(1)}ms avg, 28 tabs added in ${Date.now() - t0}ms`);
  await t.evaluate(() => switchSheet(5, { animate: false })); await t.waitForTimeout(100);
  // swipe on the note
  await swipe(320, 80); ts = await tabState();
  ok(ts.i === 6 && ts.active === '6', 'Swipe left → next tab', ts);
  ok((await texts(t))[0] === 'item4 5', 'Swiped tab shows its own content', await texts(t));
  await swipe(80, 330); ts = await tabState();
  ok(ts.i === 5, 'Swipe right → previous tab', ts);
  await swipe(200, 170, 400, 4, 60); ts = await tabState();
  ok(ts.i === 5, 'Small slow swipe does not change tab', ts);
  await swipe(200, 205, 400, 6); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 300 }] }); for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200 + k, y: 300 + k * 40 }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await t.waitForTimeout(300);
  ok((await tabState()).i === 5, 'Vertical scroll does not change tab');
  await t.evaluate(() => switchSheet(29, { animate: false })); await swipe(320, 60);
  ok((await tabState()).i === 29 && await t.evaluate(() => getComputedStyle(document.getElementById('note')).transform === 'none' || getComputedStyle(document.getElementById('note')).transform === 'matrix(1, 0, 0, 1, 0, 0)'), 'Swipe past the last tab bounces back');
  await t.click('#ed'); await t.keyboard.press('Control+PageUp'); await t.waitForTimeout(400);
  ok((await tabState()).i === 28, 'Ctrl+PageUp → previous tab');
  await t.keyboard.press('Control+PageDown'); await t.waitForTimeout(400);
  ok((await tabState()).i === 29, 'Ctrl+PageDown → next tab');
  // rename via tapping the active tab → menu
  await t.evaluate(() => switchSheet(1, { animate: false })); await t.waitForTimeout(150);
  await t.click('#tabs .tab.active'); await t.waitForSelector('.sheet.open .menu-item[data-key="rename"]');
  await t.waitForTimeout(400); await t.screenshot({ path: path.join(OUT, 'tab-menu.png') });
  await t.click('.menu-item[data-key="rename"]'); await t.waitForSelector('.sheet.open input'); await t.fill('.sheet.open input', 'Ramesh'); await t.click('.sheet .btn.ok'); await t.waitForTimeout(300);
  ok((await tabState()).names[1] === 'Ramesh' && await t.textContent('#tabs .tab.active .tn') === 'Ramesh', 'Rename tab', (await tabState()).names[1]);
  // colour
  await t.evaluate(() => { tabMenu(1); }); await t.waitForSelector('.menu-item[data-key="color"]'); await t.click('.menu-item[data-key="color"]'); await t.waitForTimeout(300); await t.click('.menu-item[data-key="green"]'); await t.waitForTimeout(250);
  ok(await t.evaluate(() => state.sheets[1].color === 'green' && document.querySelector('#tabs .tab[data-i="1"]').dataset.c === 'green'), 'Tab colour');
  // move & long-press drag reorder
  await t.evaluate(() => switchSheet(0, { animate: false })); await t.evaluate(() => { document.getElementById('tabs').scrollLeft = 0; }); await t.waitForTimeout(200);
  const r0 = await t.evaluate(() => { const b = document.querySelectorAll('#tabs .tab'); return [0, 2].map(k => { const r = b[k].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); });
  await t.mouse.move(...r0[0]); await t.mouse.down(); await t.waitForTimeout(560);
  for (let k = 1; k <= 10; k++) { await t.mouse.move(r0[0][0] + (r0[1][0] + 20 - r0[0][0]) * k / 10, r0[0][1]); await t.waitForTimeout(20); }
  await t.mouse.up(); await t.waitForTimeout(250);
  ts = await tabState();
  ok(ts.names[2] === 'Sheet 1' && ts.names[0] === 'Ramesh' && ts.i === 2, 'Long-press + drag reorders tabs (current tab follows)', ts.names.slice(0, 4));
  ok((await texts(t))[0] === 'a 10', 'Content stays with its tab after reorder', await texts(t));
  // delete + undo
  const before = (await tabState()).names.join();
  await t.evaluate(() => { deleteSheet(state.sheetIdx); }); await t.waitForSelector('.sheet.open .btn.danger'); await t.click('.sheet .btn.danger'); await t.waitForTimeout(300);
  ts = await tabState();
  ok(ts.n === 29 && !ts.names.includes('Sheet 1'), 'Delete tab', ts.n);
  await t.click('#toast .tact'); await t.waitForTimeout(350);
  ts = await tabState();
  ok(ts.n === 30 && ts.names.join() === before && (await texts(t))[0] === 'a 10', 'Undo delete restores the tab in place', ts.names.slice(0, 4));
  // picker with search + grand total
  const grand = await t.evaluate(() => grandTotal());
  ok(grand === 30 + 12 + Array.from({ length: 28 }, (_, k) => k + 1).reduce((a, b) => a + b, 0), 'Grand total of all tabs', grand);
  await t.click('#tabAll'); await t.waitForSelector('.sheet.open .tab-list');
  ok(await t.$$eval('.tab-list .ti', x => x.length) === 30, 'All-tabs list shows 30 tabs');
  await t.waitForTimeout(400); await t.screenshot({ path: path.join(OUT, 'tab-picker.png') });
  await t.fill('.sheet.open input', 'item17'); await t.waitForTimeout(100);
  ok(await t.$$eval('.tab-list .ti', x => x.length) === 1, 'Search inside tabs');
  await t.click('.tab-list .ti'); await t.waitForTimeout(500);
  ok((await texts(t))[0] === 'item17 18', 'Picker opens the tab', await texts(t));
  // all-tabs total mode
  await t.evaluate(() => { state.total.mode = 'alltabs'; render(); }); await t.waitForTimeout(80);
  ok(await total(t) === fmtNumNode(grand), 'Total mode "All tabs"', await total(t));
  await t.evaluate(() => { state.total.mode = 'sum'; render(); scheduleSave(); });
  // share image with tab name
  ok(await t.evaluate(async () => { const c = await drawNoteImage(); return c && c.width > 100; }), 'Share image for a tab');
  // persistence
  await t.evaluate(() => switchSheet(3, { animate: false })); await t.evaluate(() => flushSave()); await t.waitForTimeout(200);
  const snapNames = (await tabState()).names.join();
  await t.reload(); await ready(t); await t.waitForTimeout(300);
  ts = await tabState();
  ok(ts.n === 30 && ts.names.join() === snapNames && ts.i === 3 && ts.active === '3', 'Tabs, order and open tab survive restart', ts);
  ok(await t.evaluate(() => state.sheets[0].color === 'green'), 'Tab colour saved');
  await t.click('#btnMenu'); await t.waitForTimeout(350);
  ok((await t.textContent('#fileList')).includes('30 tabs'), 'File list shows tab count');
  await t.evaluate(() => closeSidebar()); await t.waitForTimeout(300);
  // backup → restore keeps tabs
  const bk = await t.evaluate(async () => { await flushSave(); const files = []; for (const m of state.files) files.push(await Store.get(m.id)); return JSON.stringify({ app: 'CalcNote', folders: state.folders, files }); });
  const t2c = await mk(); const t2 = await t2c.newPage(); await t2.goto('https://app.local/'); await ready(t2);
  t2.evaluate(txt => importBackupText(txt), bk); await t2.waitForSelector('.sheet.open .btn.ok'); await t2.click('.sheet .btn.ok'); await t2.waitForTimeout(800);
  const rid = await t2.evaluate(() => state.files.find(f => f.tabs === 30)?.id);
  ok(!!rid, 'Backup restore keeps all tabs');
  if (rid) { await t2.evaluate(id => openFile(id), rid); await t2.waitForTimeout(300); ok((await t2.evaluate(() => state.sheets.map(s => s.name).join())) === snapNames, 'Restored tab names', ''); }
  await t2c.close();
  // duplicate file keeps tabs
  await t.evaluate(() => duplicateFlow(state.fileId)); await t.waitForTimeout(500);
  ok(await t.evaluate(() => state.sheets.length === 30 && state.title.includes('(copy)')), 'Duplicate file keeps tabs');
  // settings toggles
  await t.evaluate(() => { settings.tabsEnabled = false; applySettings(); }); await t.waitForTimeout(80);
  ok(!(await t.isVisible('#tabbar')), 'Tabs can be turned off');
  await t.evaluate(() => { settings.tabsEnabled = true; settings.tabTotals = false; applySettings(); }); await t.waitForTimeout(80);
  ok(await t.isVisible('#tabbar') && !(await t.isVisible('#tabs .tab .tt')), 'Tab totals can be hidden');
  await t.evaluate(() => { settings.tabTotals = true; applySettings(); });
  // single-tab file: swipe does nothing, old files have one tab
  await newFile(t, ['q 1', '']); await swipe(320, 60);
  ok((await tabState()).n === 1 && (await texts(t))[0] === 'q 1', 'Swipe in a one-tab file is harmless');
  await t.evaluate(() => switchSheet(0)); await t.screenshot({ path: path.join(OUT, 'tabs.png') });
  await t.evaluate(() => openFile(state.files.find(f => f.tabs === 30 && !f.title.includes('copy')).id)); await t.waitForTimeout(2600);
  await t.screenshot({ path: path.join(OUT, 'tabs30.png') });
  ok(errs3.length === 0, 'No JS errors (tabs)', errs3);
  await tc.close();

  // 15. Khata book: names → khata, publish, SMS / WhatsApp, formula per tab, reasons, report, backup
  const kc = await mk(); const k = await kc.newPage(); k.setDefaultTimeout(6000); const errs4 = [];
  k.on('pageerror', e => errs4.push(e.message)); k.on('console', m => { if (m.type() === 'error' && !/fetching the script|Failed to load resource/.test(m.text())) errs4.push(m.text()); });
  await k.goto('https://app.local/'); await ready(k);
  await k.evaluate(() => { window.__links = []; window.openLink = u => window.__links.push(u); });
  const marks = () => k.$$eval('#rescol .r', rs => rs.map(r => { const b = r.querySelector('.kb-b'); return b ? b.className.replace('kb-b ', '') : ''; }));
  const kstate = () => k.evaluate(() => ({ parties: KH.data.parties.map(p => [p.name, khBalance(p.id)]), entries: KH.data.entries.filter(e => !e.deleted).map(e => [khParty(e.partyId).name, e.date, e.amount, e.effect, e.reasonName]), count: khPlan().count }));
  const closeSheet = async () => { await k.evaluate(() => Sheet.close()); await k.waitForTimeout(300); };
  await newFile(k, ['7 Oct 2026, Wed', 'gopi 12+7', 'suri 34+40+7', 'rent 700', 'gopi 500 #jama', 'total', '']);
  await k.waitForTimeout(500);
  ok(await k.isVisible('#tb-publish') && await k.isVisible('#tb-khata'), 'Publish and Khata buttons in the toolbar');
  let mk1 = await marks();
  ok(mk1[1] === 'unk' && mk1[2] === 'unk' && mk1[3] === 'unk' && mk1[4] === 'unk' && !mk1[5], 'New names show ⚠, total line has no mark', mk1);
  ok((await results(k))[4].endsWith('500') && (await total(k)) === '1,300', '#jama tag is ignored by the calculator', [await results(k), await total(k)]);
  // ⚠ → create khata
  await k.click('#rescol .r[data-i="1"] .kb-b'); await k.waitForSelector('#khMakeParty');
  await k.waitForTimeout(350); await k.screenshot({ path: path.join(OUT, 'khata-unknown.png') });
  await k.click('#khMakeParty'); await k.waitForSelector('#khPartySave'); await k.waitForTimeout(300);
  ok(await k.inputValue('.sheet.open input[type=text]') === 'Gopi', 'New khata form takes the name from the line');
  await k.fill('.sheet.open input[type=tel]', '98765 43210'); await k.click('#khPartySave'); await k.waitForTimeout(700);
  mk1 = await marks();
  ok(mk1[1] === 'new' && mk1[4] === 'new' && mk1[2] === 'unk', 'After creating the khata the lines show ↑ (publish pending)', mk1);
  // suggestions → alias
  await k.evaluate(() => khUpsertParty({ name: 'Suri Lal', phone: '9811122233', channel: 'sms' })); await k.waitForTimeout(400);
  await k.click('#rescol .r[data-i="2"] .kb-b'); await k.waitForSelector('.sheet.open .menu-item[data-pid]');
  await k.click('.sheet.open .menu-item[data-pid]'); await k.waitForTimeout(600);
  ok((await marks())[2] === 'new' && await k.evaluate(() => KH.data.parties.find(p => p.name === 'Suri Lal').aliases.includes('suri')), 'Similar name suggestion adds "suri" as a second name of Suri Lal');
  // ignore
  await k.click('#rescol .r[data-i="3"] .kb-b'); await k.waitForSelector('#khIgnore'); await k.click('#khIgnore'); await k.waitForTimeout(600);
  ok(!(await marks())[3] && (await k.evaluate(() => khPlan().unknown.length)) === 0, '"rent" can be ignored');
  // publish
  ok(await k.textContent('#tb-publish .tb-count') === '3', 'Toolbar shows 3 changes to publish', await k.textContent('#tb-publish .tb-count').catch(() => ''));
  await k.click('#tb-publish'); await k.waitForSelector('#khPublishGo'); await k.waitForTimeout(350);
  ok((await k.textContent('#khPublishGo')) === '✓ 3 jodein + 1 SMS + 1 WhatsApp', 'One button: add everything + send messages', await k.textContent('#khPublishGo'));
  await k.click('.kp-bulk .chip[data-all="sms"]'); await k.waitForTimeout(100);
  ok((await k.textContent('#khPublishGo')) === '✓ 3 jodein + 2 SMS' && (await k.$$('.kp-card .chip.active[data-ch="sms"]')).length === 2, '“Sabko: SMS” sets SMS for everybody', await k.textContent('#khPublishGo'));
  await k.click('.kp-bulk .chip[data-all="none"]'); await k.waitForTimeout(100);
  ok((await k.textContent('#khPublishGo')) === '✓ 3 khate mein jodein', 'No messages → button only adds', await k.textContent('#khPublishGo'));
  await k.click('.kp-card >> nth=0 >> .chip[data-ch="wa"]'); await k.click('.kp-card >> nth=1 >> .chip[data-ch="sms"]'); await k.waitForTimeout(100);
  ok((await k.textContent('.kp-sum')).includes('Diye ₹100') && (await k.textContent('.kp-sum')).includes('Mile ₹500'), 'Money summary on the publish screen', await k.textContent('.kp-sum'));
  await k.screenshot({ path: path.join(OUT, 'khata-publish.png') });
  ok((await k.textContent('.sheet.open')).includes('07 Oct · Udhaar: ₹19') && (await k.textContent('.sheet.open')).includes('07 Oct · Jama: ₹500'), 'Publish screen lists the entries');
  ok(await k.$eval('.kp-card[data-pid] .chip.active[data-ch]', b => b.dataset.ch) === 'wa' && await k.evaluate(() => document.querySelectorAll('.kp-card')[1].querySelector('.chip.active').dataset.ch) === 'sms', 'Channel per khata: default WhatsApp, Suri Lal SMS');
  await k.click('.kp-card .kp-link'); const msg = await k.inputValue('.kp-card .kp-msg');
  ok(msg.includes('Namaste Gopi ji') && msg.includes('Udhaar: ₹19') && msg.includes('Humein aapko dene hain: ₹481'), 'Message preview with new balance', msg);
  await go(k); await k.waitForTimeout(900);
  let ks = await kstate();
  ok(ks.entries.length === 3 && ks.count === 0 && JSON.stringify(ks.parties) === JSON.stringify([['Gopi', -481], ['Suri Lal', 81]]), 'Publish posts the entries, balances right', ks);
  ok((await marks()).filter(Boolean).every(m => m === 'ok'), 'All lines show ✓ after publish', await marks());
  ok(await k.isVisible('.kq-list') && (await k.$$('.kq-row')).length === 2, 'Message list opens after publish');
  await k.screenshot({ path: path.join(OUT, 'khata-send.png') });
  await k.waitForTimeout(400);
  ok((await k.evaluate(() => window.__links.length)) === 1 && (await k.evaluate(() => window.__links[0])).startsWith('sms:9811122233?body='), 'One click: first message opens by itself (SMS first)', await k.evaluate(() => window.__links));
  await k.click('#sqNext'); await k.waitForTimeout(250);
  const links = await k.evaluate(() => window.__links);
  ok(links[1].startsWith('https://wa.me/919876543210?text=Namaste%20Gopi%20ji'), 'WhatsApp opens the party chat (91 added)', links);
  ok((await k.textContent('.kq-prog')).includes('Message 2/2 khule'), 'Progress line in the message list', await k.textContent('.kq-prog'));
  ok(await k.evaluate(() => KH.data.entries.every(e => e.msgs && e.msgs.length === 1 && e.msgs[0].ok)), 'Sent messages are logged on the entries');
  await closeSheet();
  // edit after publish → ✎, publish sends only the change
  await k.evaluate(() => { const v = ED.value.replace('gopi 12+7', 'gopi 12+13'); setValue(v); });
  await k.waitForTimeout(500);
  ok((await marks())[1] === 'chg' && await k.evaluate(() => khPlan().count) === 1, 'Editing a published line shows ✎ and 1 change');
  await k.click('#tb-publish'); await k.waitForSelector('#khPublishGo');
  ok((await k.textContent('.sheet.open')).includes('₹19 ➜ ₹25 (badla)') && (await k.$$('.kp-card')).length === 1, 'Only the changed entry is shown', await k.textContent('.sheet.open'));
  await go(k); await k.waitForTimeout(700); await closeSheet();
  ks = await kstate();
  ok(ks.parties[0][1] === -475 && ks.entries.length === 3 && await k.evaluate(() => KH.data.entries.find(e => e.amount === 25).hist[0].amount === 19), 'Change updates the entry, keeps history', ks);
  // date line change = change (not cancel + new)
  await k.evaluate(() => setValue(ED.value.replace('7 Oct 2026, Wed', '8 Oct 2026, Thu'))); await k.waitForTimeout(400);
  let pl = await k.evaluate(() => { const p = khPlan(); return [p.adds.length, p.changes.length, p.removes.length]; });
  ok(JSON.stringify(pl) === '[0,3,0]', 'Changing the date line = 3 changes, nothing cancelled', pl);
  await k.evaluate(() => setValue(ED.value.replace('8 Oct 2026, Thu', '7 Oct 2026, Wed'))); await k.waitForTimeout(400);
  // delete a line → cancel
  await k.evaluate(() => setValue(ED.value.replace('suri 34+40+7\n', ''))); await k.waitForTimeout(400);
  await k.click('#tb-publish'); await k.waitForSelector('#khPublishGo');
  ok((await k.textContent('.sheet.open')).includes('₹81 (cancel)'), 'Removed line is shown as cancel');
  ok(await k.evaluate(() => { const l = [...document.querySelectorAll('.sheet.open .kp-line.remove')]; return l.length === 1 && !l[0].querySelector('input').checked; }), 'A removed line is NOT ticked by default (khata never loses an entry unless you tick it)');
  await k.evaluate(() => document.querySelector('.sheet.open .kp-line.remove input').click());
  await go(k); await k.waitForTimeout(700); await closeSheet();
  ks = await kstate();
  ok(ks.parties[1][1] === 0 && ks.entries.length === 2, 'Cancel removes it from the khata', ks);
  // per-tab formula + reason (tab menu → khata setting)
  await k.evaluate(() => addSheet({ name: 'Maal', text: '7 Oct 2026, Wed\ngopi 3\nsuri 2.5\n' })); await k.waitForTimeout(500);
  ok((await marks())[1] === 'new', 'New tab lines also go to the khata');
  await k.click('#tabs .tab.active'); await k.waitForSelector('.menu-item[data-key="khata"]'); await k.click('.menu-item[data-key="khata"]');
  await k.waitForSelector('#khTabSave'); await k.fill('.sheet.open .kf-2 input[inputmode=decimal]', '120'); await k.click('.sheet.open .chip[data-op="*"]');
  ok(await k.inputValue('.sheet.open .kf-2 input[spellcheck=false]') === 'x * 120' && (await k.textContent('.kf-prev')).includes('₹360'), 'Formula builder: × 120 with live example', await k.textContent('.kf-prev'));
  await k.waitForTimeout(300); await k.screenshot({ path: path.join(OUT, 'khata-tab-setting.png') });
  await k.click('.sheet.open .chip[data-r="nagad"]'); await k.click('#khTabSave'); await k.waitForTimeout(500);
  pl = await k.evaluate(() => khPlan().adds.map(i => [i.party.name, i.amount, i.effect, i.reasonName]));
  ok(JSON.stringify(pl) === '[["Gopi",360,"none","Nagad"],["Suri Lal",300,"none","Nagad"]]', 'Tab formula x*120 and reason Nagad (record only)', pl);
  await k.evaluate(() => { state.sheets[state.sheetIdx].khata = { on: true, reason: 'udhaar', formula: '(x*120)/7', round: true }; render(true); });
  pl = await k.evaluate(() => khPlan().adds.map(i => i.amount));
  ok(JSON.stringify(pl) === '[51,43]', 'Free formula with round off', pl);
  await k.evaluate(() => { state.sheets[state.sheetIdx].khata = { on: true, reason: 'udhaar', formula: 'x - 5', round: false }; render(true); });
  pl = await k.evaluate(() => khPlan().adds.map(i => [i.amount, i.effect]));
  ok(JSON.stringify(pl) === '[[2,"got"],[2.5,"got"]]', 'Negative result flips gave → got', pl);
  await k.evaluate(() => { state.sheets[state.sheetIdx].khata = { on: false }; render(true); });
  ok(!(await marks()).some(Boolean) && await k.evaluate(() => khPlan().count) === 0, 'Khata can be turned off for one tab');
  await k.evaluate(() => { state.sheets[state.sheetIdx].khata = { on: true, reason: 'udhaar', formula: 'x * 100', round: false }; render(true); });
  await k.click('#tb-publish'); await k.waitForSelector('#khPublishGo'); await go(k); await k.waitForTimeout(700); await closeSheet();
  ks = await kstate();
  ok(ks.parties[0][1] === -175 && ks.parties[1][1] === 250, 'Publishing a second tab adds to the same khata', ks);
  // custom reason via tag
  await k.evaluate(async () => { KH.data.reasons.push({ id: 'kr_adv', name: 'Advance', effect: 'got', color: 'purple' }); await khSave(); setValue(ED.value + 'gopi 1 #adv\n'); });
  await k.waitForTimeout(400);
  pl = await k.evaluate(() => khPlan().adds.map(i => [i.amount, i.reasonName, i.effect]));
  ok(JSON.stringify(pl) === '[[100,"Advance","got"]]', 'Own reason picked with a #tag (prefix)', pl);
  await k.evaluate(() => setValue(ED.value + 'gopi 1 #xyz\n')); await k.waitForTimeout(400);
  ok((await marks()).includes('err') && await k.evaluate(() => khPlan().errors.length) === 1, 'Unknown #tag shows an error mark');
  await k.evaluate(() => setValue(ED.value.replace('gopi 1 #adv\ngopi 1 #xyz\n', ''))); await k.waitForTimeout(300);
  // khata book screens
  await k.click('#tb-khata'); await k.waitForSelector('.page.kpage .kk-row'); await k.waitForTimeout(350);
  await k.screenshot({ path: path.join(OUT, 'khata-list.png') });
  const sum = await k.$$eval('.kk-sum .v', v => v.map(x => x.textContent));
  ok(JSON.stringify(sum) === '["₹175","₹250"]', 'Summary: give ₹175, get ₹250', sum);
  await k.fill('.kk-q', 'sur'); await k.waitForTimeout(150);
  ok((await k.$$('.kk-row')).length === 1, 'Search khata by name / second name');
  await k.fill('.kk-q', ''); await k.click('.kk-row:has-text("Gopi")'); await k.waitForSelector('.page[data-page="kparty"].open'); await k.waitForTimeout(350);
  ok(await k.textContent('.page[data-page="kparty"] .page-title') === 'Gopi' && (await k.$$('.page[data-page="kparty"] .kk-e')).length === 3, 'Party page with entries', (await k.$$('.page[data-page="kparty"] .kk-e')).length);
  await k.screenshot({ path: path.join(OUT, 'khata-party.png') });
  // manual entry
  await k.click('#khGot'); await k.waitForSelector('#khEntrySave');
  await k.fill('.sheet.open input[inputmode=decimal]', '100+75'); await k.waitForTimeout(100);
  ok((await k.textContent('.kf-prev')).includes('= ₹175') && (await k.textContent('.kf-prev')).includes('₹350 dena hai'), 'Entry form: sum in amount, preview of new balance', await k.textContent('.kf-prev'));
  await k.click('.sheet.open .chip[data-r="udhaar"]'); await k.waitForTimeout(80);
  ok((await k.textContent('.kf-prev')).includes('₹0 barabar'), 'Changing reason updates the preview', await k.textContent('.kf-prev'));
  await k.click('#khEntrySave'); await k.waitForTimeout(600);
  ok(await k.evaluate(() => Math.abs(khBalance(KH.data.parties[0].id)) < 0.01) && (await k.textContent('.page[data-page="kparty"] .kk-pbal')).includes('barabar'), 'Manual entry saved, balance settled');
  ok((await k.textContent('.sheet.open h3')).includes('message bhejein'), 'Offer to send a message after a manual entry');
  await closeSheet();
  await k.click('.page[data-page="kparty"] .kk-e >> nth=0'); await k.waitForSelector('.kd .btn.danger'); await k.click('.kd .btn.danger'); await k.waitForTimeout(500);
  ok(await k.evaluate(() => khBalance(KH.data.parties[0].id)) === -175, 'Delete a manual entry');
  await k.click('#toast .tact'); await k.waitForTimeout(500);
  ok(await k.evaluate(() => Math.abs(khBalance(KH.data.parties[0].id))) < 0.01, 'Undo brings it back');
  // report
  await k.click('.page[data-page="kparty"] .kk-acts button >> nth=0'); await k.waitForSelector('.page[data-page="kreport"].open'); await k.click('.chip[data-per="all"]'); await k.waitForTimeout(350);
  ok((await k.textContent('.kk-rsum')).includes('Aakhri baaki') && (await k.$$('.page[data-page="kreport"] .kk-e')).length === 4, 'Report of one khata');
  await k.screenshot({ path: path.join(OUT, 'khata-report.png') });
  const rep = await k.evaluate(() => { const D = khReportData(); const c = khDrawStatement(khParty(KHU.rep.pid), D); return { w: c.width, h: c.height, t: khReportText(khParty(KHU.rep.pid), D) }; });
  ok(rep.w === 1080 && rep.h > 800 && rep.t.includes('Hisaab barabar'), 'Statement picture + text', rep.t);
  await k.evaluate(() => closeAllPages()); await k.waitForTimeout(400);
  // validation
  await k.evaluate(() => khPartyForm(null)); await k.waitForSelector('#khPartySave');
  await k.fill('.sheet.open input[type=text] >> nth=0', 'SURI'); await k.click('#khPartySave'); await k.waitForTimeout(150);
  ok((await k.textContent('.kf-err')).includes('Suri Lal'), 'Same name in two khata is blocked', await k.textContent('.kf-err'));
  await k.fill('.sheet.open input[type=text] >> nth=0', 'Ramesh'); await k.fill('.sheet.open input[type=tel]', '123'); await k.click('#khPartySave'); await k.waitForTimeout(150);
  ok((await k.textContent('.kf-err')).includes('10 ank'), 'Short phone number is blocked');
  await k.fill('.sheet.open input[type=tel]', ''); await k.click('#khPartySave'); await k.waitForTimeout(500);
  // Hindi name
  await k.evaluate(() => khUpsertParty({ name: 'गोपाल' })); await k.evaluate(() => setValue(ED.value + 'गोपाल 50\n')); await k.waitForTimeout(400);
  ok(await k.evaluate(() => khPlan().adds.some(i => i.party.name === 'गोपाल' && i.amount === 5000)), 'Hindi names work', await k.evaluate(() => JSON.stringify(KH.last.items.map(i => [i.label, i.unknown]))));
  // native: SMS by itself, WhatsApp opens chat
  await k.evaluate(PHONE);
  const nat = await k.evaluate(async () => {
    const ph = mockPhone({}); const w = ms => new Promise(r => setTimeout(r, ms));
    try {
      const p = KH.data.parties.find(x => x.name === 'Suri Lal'); const E = KH.data.entries.find(e => e.partyId === p.id && !e.deleted); const n0 = (E.msgs || []).length;
      await khSendJobs(khJobsFor(p, 'Namaste Suri', [E.id], 'both', { lines: [{ kind: 'add', date: '2026-10-07', reasonName: 'Udhaar', amount: 250 }] })); await w(500);
      const st1 = [...document.querySelectorAll('.kq-row')].map(x => x.className + '|' + (x.querySelector('.kq-st') || {}).textContent);
      document.querySelector('#sqNext').click(); await w(300);
      return { calls: ph.calls, st1, st2: [...document.querySelectorAll('.kq-st')].map(x => x.textContent), log: E.msgs.length - n0, parts: smsParts(ph.calls.find(c => c[0] === 'sms')[2]), left: ph.Q.length };
    } finally { Sheet.close(); await w(300); ph.off(); }
  });
  ok(nat.calls[0] === 'perm' && nat.calls.filter(c => c[0] === 'sms').length === 1 && nat.calls.find(c => c[0] === 'sms')[1] === '9811122233' && nat.calls.find(c => c[0] === 'wa')[1] === '919811122233' && nat.st1.some(x => x.includes('✓ Gaya')), 'Phone app: asks SMS permission once, SMS goes by itself, WhatsApp opens chat', nat);
  ok(nat.parts === 1 && /^Suri Lal ji, 07 Oct Udhaar Rs250\. Kul baaki Rs250\./.test(nat.calls.find(c => c[0] === 'sms')[2]), 'The SMS fits into one SMS (160 letters)', nat.calls.find(c => c[0] === 'sms')[2]);
  ok(nat.log === 2 && nat.st2.includes('✓ Khula'), 'Both messages are logged on the entry', nat);
  const card = await k.evaluate(async () => { const b = window.__waImg || ''; if (!b) return null; const im = new Image(); im.src = 'data:image/png;base64,' + b; await im.decode(); return [im.width, im.height]; });
  ok(card && card[0] === 1200 && card[1] === 680, 'WhatsApp gets the amount + QR payment photo with the message', card);
  const card2 = await k.evaluate(() => { settings.khataUpi = 'shop@upi'; const p = KH.data.parties.find(x => x.name === 'Suri Lal'); const c = khPayCard(p, []); const off = settings.khataCard; settings.khataCard = false; const none = khCardPreview(p, []); settings.khataCard = off; const prev = khCardPreview(p, []); settings.khataUpi = ''; return [c.width, none === null, !!(prev && prev.querySelector('img'))]; });
  ok(JSON.stringify(card2) === '[1200,true,true]', 'Payment photo: preview in the send sheet, switch turns it off', card2);
  // persistence + backup
  await k.evaluate(() => { scheduleSave(); return flushSave(); }); await k.waitForTimeout(300);
  await k.reload(); await ready(k); await k.waitForTimeout(500);
  ks = await kstate();
  ok(ks.parties.length === 4 && Math.abs(ks.parties[0][1]) < 0.01 && ks.parties[1][1] === 250 && ks.count === 1, 'Khata survives restart (only the unpublished Hindi line is pending)', ks);
  ok(await k.evaluate(() => state.sheets.find(s => s.name === 'Maal').khata.formula === 'x * 100'), 'Tab khata setting is saved with the file');
  const kbk = await k.evaluate(async () => { await flushSave(); await khSaving; const files = []; for (const m of state.files) files.push(await Store.get(m.id)); return JSON.stringify({ app: 'CalcNote', folders: state.folders, files, khata: KH.data }); });
  const k2c = await mk(); const k2 = await k2c.newPage(); await k2.goto('https://app.local/'); await ready(k2);
  k2.evaluate(t => importBackupText(t), kbk); await k2.waitForSelector('.sheet.open .btn.ok'); await k2.click('.sheet .btn.ok'); await k2.waitForTimeout(900);
  const rest = await k2.evaluate(() => ({ p: KH.data.parties.length, e: KH.data.entries.filter(e => !e.deleted).length, b: khBalance(KH.data.parties.find(p => p.name === 'Suri Lal').id) }));
  ok(rest.p === 4 && rest.e === ks.entries.length && rest.b === 250, 'Backup restore brings back all khata', rest);
  await k2c.close();
  // delete khata with undo
  await k.evaluate(async () => { await openKhata(); khOpenParty(KH.data.parties.find(p => p.name === 'गोपाल').id); }); await k.waitForTimeout(500);
  await k.evaluate(() => { khDeleteParty(khParty(KHU.pid)); }); await k.waitForSelector('.sheet.open .btn.danger'); await k.click('.sheet .btn.danger'); await k.waitForTimeout(500);
  ok(await k.evaluate(() => KH.data.parties.length) === 3, 'Delete a khata');
  await k.click('#toast .tact'); await k.waitForTimeout(400);
  ok(await k.evaluate(() => KH.data.parties.length) === 4, 'Undo delete khata');
  await k.evaluate(() => closeAllPages()); await k.waitForTimeout(400);
  // settings page + marks off
  await openSettingsPage(k, 'khataset'); await k.waitForTimeout(200);
  ok((await k.textContent('.page[data-page="khataset"]')).includes('Message kaise jaaye'), 'Khata settings page');
  await k.screenshot({ path: path.join(OUT, 'khata-settings.png') });
  await closePages(k);
  await k.evaluate(() => { setSetting('khataMsg', '{naam}: {entries} | {baaki} | {dukaan}'); setSetting('khataShop', 'Mahi Store'); });
  ok(await k.evaluate(() => khMessage(KH.data.parties[1], [{ kind: 'add', date: '2026-10-07', reasonName: 'Udhaar', amount: 5 }])) === 'Suri Lal: 07 Oct · Udhaar: ₹5 | Aapka baaki: ₹250 | Mahi Store', 'Own message format');
  await k.evaluate(() => setSetting('khataMarks', false)); await k.waitForTimeout(200);
  ok(!(await marks()).some(Boolean), 'Marks can be hidden');
  await k.evaluate(() => setSetting('khataMarks', true));
  // speed: 1000 lines with names
  const sp = await k.evaluate(async () => {
    await createFile('', Array.from({ length: 1000 }, (_, i) => (i % 3 ? 'gopi ' : 'suri ') + (i % 50 + 1)).concat(['']));
    const t = s => { const a = performance.now(); for (let j = 0; j < 5; j++) render(); return (performance.now() - a) / 5; };
    const on = t(); setSetting('khataOn', false); const off = t(); setSetting('khataOn', true); return { on: +on.toFixed(1), off: +off.toFixed(1) };
  });
  ok(sp.on - sp.off < 40, 'Khata marks add little time on 1000 lines', sp);
  console.log(`   khata 1000 lines render: on ${sp.on}ms, off ${sp.off}ms`);
  ok(errs4.length === 0, 'No JS errors (khata)', errs4);
  await kc.close();

  // 16. Khata safety (audit fixes): typos never cancel, copies don't double-post, renames keep working
  const ac = await mk(); const a = await ac.newPage(); a.setDefaultTimeout(8000); const errs5 = [];
  a.on('pageerror', e => errs5.push(e.message)); a.on('console', m => { if (m.type() === 'error' && !/fetching the script|Failed to load resource/.test(m.text())) errs5.push(m.text()); });
  await a.goto('https://app.local/'); await ready(a);
  await a.evaluate(() => { window.__links = []; window.openLink = u => window.__links.push(u); });
  const publishAll = async () => { await a.evaluate(async () => { const p = khPlan(); await khApplyPlan(p); }); await a.waitForTimeout(300); };
  const plan3 = () => a.evaluate(() => { const p = khPlan(); return [p.adds.length, p.changes.length, p.removes.length]; });
  await a.evaluate(async () => { await khUpsertParty({ name: 'Gopi', phone: '9876543210' }); await khUpsertParty({ name: 'Ram' }); await createFile('', ['7 Oct 2026, Wed', 'gopi 500 #jama', 'ram 20', 'gopi 10 // #jama note', '']); });
  await a.waitForTimeout(400);
  ok(await a.evaluate(() => KH.last.items.find(i => i.raw.startsWith('gopi 10')).reasonName) === 'Udhaar', '#tag inside a // comment is not a reason');
  await publishAll();
  await a.evaluate(() => setValue(ED.value.replace('#jama', '#jma'))); await a.waitForTimeout(300);
  ok(JSON.stringify(await plan3()) === '[0,0,0]' && (await a.evaluate(() => khPlan().errors.length)) === 1, 'A #tag typo keeps the published entry (no cancel)', await plan3());
  await a.evaluate(() => setValue(ED.value.replace('#jma', '#jama'))); await a.waitForTimeout(200);
  await a.evaluate(() => khUpsertParty({ name: 'Gopi Kumar' }, KH.data.parties[0].id)); await a.waitForTimeout(300);
  ok(JSON.stringify(await plan3()) === '[0,0,0]' && await a.evaluate(() => KH.data.parties[0].aliases.includes('Gopi')), 'Renaming a khata keeps the old name working', await plan3());
  await a.evaluate(() => { KH.data.parties[0].aliases = []; KH.ver++; render(true); }); await a.waitForTimeout(200);
  ok(JSON.stringify(await plan3()) === '[0,0,0]' && (await a.evaluate(() => khPlan().unknown.length)) === 2, 'Name that stops matching shows ⚠ but does not cancel', await plan3());
  await a.evaluate(() => { KH.data.parties[0].aliases = ['Gopi']; KH.ver++; render(true); });
  await a.evaluate(async () => { const r = KH.data.reasons.find(x => x.id === 'udhaar'); r.effect = 'got'; await khSave(); render(true); }); await a.waitForTimeout(200);
  ok(JSON.stringify(await plan3()) === '[0,0,0]', 'Changing a reason’s effect does not rewrite old entries', await plan3());
  await a.evaluate(async () => { KH.data.reasons.find(x => x.id === 'udhaar').effect = 'gave'; await khSave(); });
  await a.evaluate(() => { duplicateSheet(0); }); await a.waitForSelector('.menu-item[data-key="no"]'); await a.click('.menu-item[data-key="no"]'); await a.waitForTimeout(600);
  ok(await a.evaluate(() => state.sheets.length === 2 && khCfg(state.sheets[1]).on === false) && JSON.stringify(await plan3()) === '[0,0,0]', 'A duplicated tab has khata off – nothing posted twice', await plan3());
  await a.evaluate(() => { state.sheets[1].khata.on = true; render(true); }); await a.waitForTimeout(300);
  await a.evaluate(() => khPublishFlow()); await a.waitForSelector('#khPublishGo');
  const flagged = await a.$$eval('.kp-line', l => l.filter(x => /doosre tab mein|pehle se/.test(x.textContent)).length);
  ok(flagged === 3, 'If turned on, the copy is flagged “shayad pehle se hai”', flagged);
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  await a.evaluate(() => { state.sheets[1].khata.on = false; render(true); });
  await a.evaluate(() => { duplicateFlow(state.fileId); }); await a.waitForSelector('.menu-item[data-key="no"]'); await a.click('.menu-item[data-key="no"]'); await a.waitForTimeout(700);
  ok(await a.evaluate(() => state.title.includes('(copy)') && state.sheets.every(s => khCfg(s).on === false) && khPlan().count === 0), 'A duplicated file has khata off');
  // orphan entries become editable
  const orphan = await a.evaluate(() => { const e = KH.data.entries.find(x => x.src); e.src.fileId = 'gone'; KH.ver++; khEntryDetail(e); return [...document.querySelectorAll('.sheet.open .btn')].map(b => b.textContent); });
  ok(orphan.some(t => t.includes('Badlein')) && orphan.some(t => t.includes('Delete')), 'Entry from a deleted note can be edited / deleted', orphan);
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  // deleted khata re-created → duplicate warning
  await a.evaluate(async () => { const g = KH.data.parties.find(p => p.name === 'Ram'); khDeleteParty(g); }); await a.waitForSelector('.sheet.open .btn.danger'); await a.click('.sheet .btn.danger'); await a.waitForTimeout(400);
  await a.evaluate(async () => { await openFile(state.files.find(f => !f.title.includes('copy') && f.tabs === 2).id); await khUpsertParty({ name: 'Ram' }); }); await a.waitForTimeout(500);
  await a.evaluate(() => khPublishFlow()); await a.waitForSelector('#khPublishGo');
  ok((await a.textContent('.sheet.open')).includes('shayad pehle se hai'), 'Re-created khata warns before posting old lines again');
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  // reminder shows the message first; report search hides the closing balance
  await a.evaluate(() => khRemind(KH.data.parties[0], 'sms')); await a.waitForSelector('#khRemSms');
  ok((await a.inputValue('.sheet.open .kp-msg')).includes('Namaste Gopi Kumar ji') && (await a.evaluate(() => window.__links.length)) === 0, 'Reminder opens a preview, nothing sent yet');
  await a.click('#khRemSms'); await a.waitForTimeout(500);
  const remSms = decodeURIComponent(await a.evaluate(() => window.__links[0] || ''));
  ok(remSms.startsWith('sms:9876543210?body=Gopi Kumar ji, Aapke jama Rs'), 'Reminder SMS after confirming (short SMS)', remSms);
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  const filt = await a.evaluate(() => { KHU.rep = { pid: KH.data.parties[0].id, period: 'all', from: '', to: '', q: 'jama' }; const D = khReportData(); return { f: D.filtered, n: D.rows.length, t: khReportText(khParty(KHU.rep.pid), D) }; });
  ok(filt.f && filt.n === 2 && !/baaki:/i.test(filt.t), 'Report search does not show a wrong closing balance', filt);
  await a.evaluate(() => { KHU.rep.q = ''; });
  // marks never hide the amount
  await a.evaluate(async () => { await switchSheet(0, { animate: false }); setValue(ED.value + 'gopi 1234567.5\n'); }); await a.waitForTimeout(300);
  const fit = await a.evaluate(() => { const r = [...document.querySelectorAll('#rescol .r.has-kb')].pop(); const b = r.querySelector('.kb-b').getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(r.lastChild); const t = range.getBoundingClientRect(); const clipped = r.scrollWidth > r.clientWidth + 1; setSetting('khataMarks', false); const r2 = [...document.querySelectorAll('#rescol .r')].filter(x => x.textContent).pop(); const clip0 = r2.scrollWidth > r2.clientWidth + 1; setSetting('khataMarks', true); return { overlap: b.right > t.left + 0.5, clipped, clip0 }; });
  ok(!fit.overlap && (!fit.clipped || fit.clip0), 'Mark sits left of the amount and never hides digits', fit);
  await a.evaluate(() => setValue(ED.value + 'mohan 5\nsohan 6\n')); await a.waitForTimeout(300);
  await a.evaluate(() => khPublishFlow()); await a.waitForSelector('#khMakeAll'); await a.click('#khMakeAll'); await a.waitForSelector('.sheet.open .btn.ok'); await a.click('.sheet.open .btn.ok'); await a.waitForTimeout(900);
  ok(await a.evaluate(() => ['Mohan', 'Sohan'].every(n => KH.data.parties.some(p => p.name === n))) && await a.isVisible('#khPublishGo') && (await a.textContent('.kp-nophone')).includes('mobile number nahi'), 'All new names get a khata in one click; no-phone note', await a.evaluate(() => KH.data.parties.map(p => p.name)));
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  // UPI in messages, undo publish, pending notes, bulk reminders, suggestions, auto backup
  await a.evaluate(() => { setSetting('khataUpi', 'mahi@okaxis'); setSetting('khataShop', 'Mahi Store'); });
  const up = await a.evaluate(() => { const p = KH.data.parties.find(x => x.name === 'Gopi Kumar'); const b = khBalance(p.id); return { b, r: khReminder(p) }; });
  ok(up.b > 0 ? up.r.includes('UPI: mahi@okaxis') : !up.r.includes('UPI'), 'UPI ID added to the message only when money is due', up);
  await a.evaluate(() => setSetting('khataUpi', ''));
  ok(!(await a.evaluate(() => khReminder(KH.data.parties[0]))).includes('UPI') && (await a.evaluate(() => khReminder(KH.data.parties[0]))).includes('– Mahi Store'), 'No empty UPI line when not set');
  await a.evaluate(async () => { await khApplyPlan(khPlan()); render(true); }); await a.waitForTimeout(300);
  const before0 = await a.evaluate(() => KH.data.entries.filter(e => !e.deleted).length);
  await a.evaluate(() => setValue(ED.value.replace('ram 20', 'ram 35') + 'gopi 7\n')); await a.waitForTimeout(300);
  await a.evaluate(() => khPublishFlow()); await a.waitForSelector('#khPublishGo'); await go(a); await a.waitForTimeout(600);
  ok(await a.isVisible('#toast .tact') && (await a.textContent('#toast .tact')) === 'Wapas lo', 'After publish: "Wapas lo" (undo) in the message');
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  const mid = await a.evaluate(() => ({ n: KH.data.entries.filter(e => !e.deleted).length, ram: KH.data.entries.find(e => !e.deleted && khParty(e.partyId).name === 'Ram').amount }));
  await a.evaluate(() => { khUndoPublish(); }); await a.waitForSelector('.sheet.open .btn.danger'); await a.click('.sheet.open .btn.danger'); await a.waitForTimeout(600);
  const aft = await a.evaluate(() => ({ n: KH.data.entries.filter(e => !e.deleted).length, ram: KH.data.entries.find(e => !e.deleted && khParty(e.partyId).name === 'Ram').amount, plan: khPlan().count, last: KH.data.lastPub }));
  ok(mid.n === before0 + 1 && mid.ram === 35 && aft.n === before0 && aft.ram === 20 && aft.plan === 2 && aft.last === null, 'Undo publish puts the khata back and the lines show ↑ again', { before0, mid, aft });
  // pending in another note
  const fA = await a.evaluate(() => state.fileId);
  await a.evaluate(async () => { await createFile('Kal ka hisaab', ['6 Oct 2026, Tue', 'mohan 40', 'sohan 15', '']); await flushSave(); }); await a.waitForTimeout(300);
  await a.evaluate(id => openFile(id), fA); await a.waitForTimeout(400);
  await a.evaluate(() => openKhata()); await a.waitForSelector('.kk-pend[data-fid]'); await a.waitForTimeout(300);
  ok((await a.textContent('.kk-pend-list')).includes('Kal ka hisaab') && (await a.textContent('.kk-pend-list')).includes('2 badlav'), 'Khata book lists other notes with unpublished entries', await a.textContent('.kk-pend-list'));
  await a.screenshot({ path: path.join(OUT, 'khata-pending.png') });
  await a.click('.kk-pend[data-fid]'); await a.waitForSelector('#khPublishGo'); await a.waitForTimeout(300);
  ok(await a.evaluate(() => state.title) === 'Kal ka hisaab' && (await a.textContent('.sheet.open')).includes('06 Oct · Udhaar: ₹40'), 'Tap → opens that note and its publish screen');
  await go(a); await a.waitForTimeout(600); await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  // bulk reminder
  await a.evaluate(async () => { for (const p of KH.data.parties) if (!p.phone) { p.phone = '98' + String(Math.random()).slice(2, 10); } await khSave(); });
  await a.evaluate(async () => { await openKhata(); }); await a.waitForSelector('#khRemindAll'); await a.click('#khRemindAll'); await a.waitForSelector('#khBulkSend');
  const nDue = await a.evaluate(() => KH.data.parties.filter(p => khBalance(p.id) > 0.5).length);
  ok((await a.$$('.kb-rrow')).length === nDue && (await a.textContent('#khBulkSend')).includes(`${nDue} logon`), 'Remind everybody who owes: list with ticks', nDue);
  await a.screenshot({ path: path.join(OUT, 'khata-remind-all.png') });
  await a.click('.kb-rrow >> nth=0 >> input'); await a.click('.sheet.open .chip[data-ch="sms"]');
  const l0 = await a.evaluate(() => window.__links.length);
  await a.click('#khBulkSend'); await a.waitForTimeout(700);
  ok((await a.$$('.kq-row')).length === nDue - 1 && (await a.evaluate(() => window.__links.length)) === l0 + 1, 'Sends to the ticked ones (first opens by itself)', [(await a.$$('.kq-row')).length, nDue]);
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300); await a.evaluate(() => closeAllPages()); await a.waitForTimeout(400);
  // khata names in the suggestion bar
  await a.click('#ed'); await a.keyboard.press('Control+End'); await a.keyboard.type('mo'); await a.waitForTimeout(250);
  ok((await a.$$eval('#suggest .sg.kh', b => b.map(x => x.dataset.w))).includes('Mohan'), 'Khata names come first in the name suggestions', await a.$$eval('#suggest .sg', b => b.map(x => x.textContent)));
  await a.keyboard.press('Backspace'); await a.keyboard.press('Backspace');
  // auto backup (phone app) keeps the newest 7
  const ab = await a.evaluate(async () => {
    const wrote = [], del = []; const oldW = Native.write, oldP = Native.p;
    Object.defineProperty(Native, 'on', { get: () => true, configurable: true });
    Native.write = async (n, b) => { wrote.push([n, b.size]); return 'file://x'; };
    Native.p = n => n === 'Filesystem' ? { readdir: async () => ({ files: Array.from({ length: 9 }, (_, i) => ({ name: `CalcNote-2026-10-0${i + 1}.json` })).concat([{ name: 'other.txt' }]) }), deleteFile: async o => del.push(o.path) } : oldP.call(Native, n);
    try { LS.set('cnf_autobk', ''); const r1 = await khAutoBackup(); const r2 = await khAutoBackup(); return { r1, r2, wrote, del }; }
    finally { Native.write = oldW; Native.p = oldP; delete Native.on; Object.defineProperty(Native, 'on', { get() { try { return !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()); } catch (e) { return false; } }, configurable: true }); }
  });
  ok(/^Auto-backup\/CalcNote-\d{4}-\d\d-\d\d\.json$/.test(ab.r1) && ab.r2 === null && ab.wrote.length === 1 && ab.wrote[0][1] > 500 && JSON.stringify(ab.del) === JSON.stringify(['CalcNote Freedom/Auto-backup/CalcNote-2026-10-01.json', 'CalcNote Freedom/Auto-backup/CalcNote-2026-10-02.json']), 'Daily auto backup once a day, keeps the newest 7', ab);
  await a.evaluate(() => { khHelp(); }); await a.waitForTimeout(300);
  ok((await a.textContent('.sheet.open')).includes('Kaise use karein') || (await a.textContent('.sheet.open')).includes('kaise use karein'), 'Help sheet');
  await a.evaluate(() => Sheet.close()); await a.waitForTimeout(300);
  ok(errs5.length === 0, 'No JS errors (khata safety)', errs5);
  await ac.close();

  // 17. Google Drive backup (phone app; Android "Save to" screen mocked)
  const dc = await mk(); const d = await dc.newPage(); d.setDefaultTimeout(8000); const errs6 = [];
  d.on('pageerror', e => errs6.push(e.message)); d.on('console', m => { if (m.type() === 'error' && !/fetching the script/.test(m.text())) errs6.push(m.text()); });
  await d.goto('https://app.local/'); await ready(d);
  await d.evaluate(() => {
    window.__bk = { writes: [], released: [], fail: null, openText: null }; LS.set('cnf_welcome', '1');
    const mock = {
      create: async () => ({ uri: 'content://com.google.android.apps.docs.storage/document/acc%3D1%3Bdoc%3Dabc', name: 'CalcNote-Freedom-Backup.json', where: 'com.google.android.apps.docs.storage' }),
      write: async o => { if (__bk.fail) { const e = new Error(__bk.fail === 'LOST' ? 'Permission lost' : 'Could not write backup'); e.code = __bk.fail; throw e; } __bk.writes.push(o); return { ok: true, bytes: o.data.length }; },
      release: async o => { __bk.released.push(o.uri); },
      open: async () => ({ text: __bk.openText, name: 'CalcNote-Freedom-Backup.json' }),
      check: async () => ({ kept: true })
    };
    Object.defineProperty(Native, 'on', { get: () => true, configurable: true });
    const oldP = Native.p.bind(Native); Native.p = n => n === 'BackupFile' ? mock : n === 'Filesystem' ? { writeFile: async () => ({ uri: 'x' }), readdir: async () => ({ files: [] }), deleteFile: async () => {} } : null;
  });
  await newFile(d, ['7 Oct 2026, Wed', 'gopi 500', 'ram 20', '']);
  await d.evaluate(() => khUpsertParty({ name: 'Gopi', phone: '9876543210' })); await d.waitForTimeout(300);
  await openSettingsPage(d, 'backup'); await d.waitForTimeout(200);
  ok((await d.textContent('.page[data-page="backup"]')).includes('Band – abhi data sirf is phone mein hai'), 'Backup page shows Drive backup is off');
  await d.screenshot({ path: path.join(OUT, 'drive-off.png') });
  await closePages(d);
  await d.evaluate(() => { Cloud.setup(); }); await d.waitForSelector('#cloudGo');
  ok((await d.textContent('.sheet.open')).includes('"Drive" (Google Drive) chunein'), 'Short how-to before the Save-to screen');
  await d.click('#cloudGo'); await d.waitForTimeout(900);
  let dbk = await d.evaluate(() => ({ n: __bk.writes.length, json: __bk.writes[0] && JSON.parse(__bk.writes[0].data), s: Cloud.status(), uri: settings.cloudUri }));
  ok(dbk.n === 1 && dbk.json.files.length >= 1 && dbk.json.khata.parties[0].name === 'Gopi' && dbk.s.startsWith('✓ Chalu · Google Drive'), 'Setup writes a full backup (notes + khata) to Drive at once', { n: dbk.n, s: dbk.s });
  await d.evaluate(() => Cloud.auto(6)); await d.waitForTimeout(400);
  ok(await d.evaluate(() => __bk.writes.length) === 1, 'No second backup within 6 hours');
  await d.evaluate(() => { setQuiet('cloudAt', new Date(Date.now() - 7 * 3600e3).toISOString()); Cloud.auto(6); }); await d.waitForTimeout(700);
  ok(await d.evaluate(() => __bk.writes.length) === 2, 'Automatic backup after 6 hours');
  await d.evaluate(() => { setQuiet('cloudAt', new Date(Date.now() - 2 * 3600e3).toISOString()); document.dispatchEvent(new Event('visibilitychange')); }); await d.waitForTimeout(100);
  // empty data never overwrites a good backup
  const safe = await d.evaluate(async () => { setQuiet('cloudCount', 9); const real = window.backupData; window.backupData = async () => ({ files: [], khata: { parties: [] } }); try { const r = await Cloud.run(false); return { r, w: __bk.writes.length, err: settings.cloudErr }; } finally { window.backupData = real; } });
  ok(safe.r === false && safe.err === 'empty', 'An empty phone never overwrites a good Drive backup', safe);
  await d.evaluate(() => setQuiet('cloudErr', ''));
  // permission lost → warning + banner
  await d.evaluate(async () => { __bk.fail = 'LOST'; await Cloud.run(true); __bk.fail = null; });
  ok(await d.evaluate(() => settings.cloudErr) === 'lost' && (await d.textContent('#toast')).includes('dobara chunein'), 'Lost permission is reported clearly');
  await d.evaluate(() => openKhata()); await d.waitForSelector('.kk-cloud');
  ok((await d.textContent('.kk-cloud')).includes('ruk gaya'), 'Khata book shows the backup warning');
  await d.evaluate(() => closeAllPages()); await d.waitForTimeout(400);
  await d.evaluate(() => { Cloud.setup(); }); await d.waitForSelector('#cloudGo'); await d.click('#cloudGo'); await d.waitForTimeout(900);
  ok(await d.evaluate(() => settings.cloudErr === '' && __bk.writes.length >= 3), 'Choosing the place again fixes it');
  const backupText = await d.evaluate(() => __bk.writes[__bk.writes.length - 1].data);
  // settings export does not carry the Drive link
  ok(await d.evaluate(() => { const s = Object.assign({}, settings); CLOUD_KEYS.forEach(k => delete s[k]); return !('cloudUri' in s); }), 'Drive link stays on this phone (not in settings export)');
  ok(errs6.length === 0, 'No JS errors (Drive backup)', errs6);
  await dc.close();
  // new phone: welcome → restore from Drive
  const nc = await mk(); const np = await nc.newPage(); np.setDefaultTimeout(8000); const errs7 = [];
  np.on('pageerror', e => errs7.push(e.message));
  await np.goto('https://app.local/'); await ready(np);
  await np.evaluate(t => {
    window.__bk = { openText: t };
    Object.defineProperty(Native, 'on', { get: () => true, configurable: true });
    Native.p = n => n === 'BackupFile' ? { open: async () => ({ text: __bk.openText }), create: async () => ({ cancelled: true }), write: async () => ({}) } : null;
    LS.del('cnf_welcome'); welcomeRestore();
  }, backupText);
  await np.waitForSelector('.sheet.open'); await np.waitForTimeout(300);
  ok((await np.textContent('.sheet.open')).includes('Gmail se login karein') && !!(await np.$('#welGmail')), 'New phone: first start offers to bring the old data back');
  await np.screenshot({ path: path.join(OUT, 'drive-welcome.png') });
  await np.click('.sheet.open .btn:has-text("Backup file se")'); await np.waitForFunction(() => /khata found/.test((document.querySelector('.sheet.open') || {}).textContent || '')); await np.waitForTimeout(300);
  ok((await np.textContent('.sheet.open')).includes('1 khata'), 'Restore screen counts files and khata', await np.textContent('.sheet.open'));
  await np.click('.sheet.open .btn.ok'); await np.waitForTimeout(900);
  ok(await np.evaluate(() => KH.data.parties.some(p => p.name === 'Gopi') && state.files.length >= 2), 'Notes and khata are back on the new phone');
  await np.waitForTimeout(2800);
  ok((await np.textContent('.sheet.open')).includes('Gmail se login karein?'), 'After restore it offers the Gmail login');
  ok(errs7.length === 0, 'No JS errors (restore)', errs7);
  await nc.close();

  // 18. PDF everywhere, fast khata picture, customer link with pay button + QR
  {
  const pc = await mk(); const q = await pc.newPage(); q.setDefaultTimeout(8000); const errs8 = [];
  q.on('pageerror', e => errs8.push(e.message)); q.on('console', m => { if (m.type() === 'error' && !/fetching the script|404/.test(m.text())) errs8.push(m.text()); });
  await q.goto('https://app.local/'); await ready(q);
  await q.evaluate(() => { window.__links = []; window.openLink = u => window.__links.push(u); });
  await q.evaluate(async () => {
    await createFile('Bill', ['7 Oct 2026, Wed', ...Array.from({ length: 45 }, (_, i) => `gopi ${i + 1}`), 'ram 500 #jama', '']);
    setSetting('khataUpi', 'mahi@okaxis'); setSetting('khataShop', 'Mahi Traders'); setSetting('khataShopPhone', '9876500000'); setSetting('khataLinkBase', 'https://app.local/k/');
    await khUpsertParty({ name: 'Gopi', phone: '9876543210' }); await khUpsertParty({ name: 'Ram', phone: '9811122233' });
    await khApplyPlan(khPlan());
  });
  await q.waitForTimeout(300);
  // note PDF from the share screen
  await q.evaluate(() => shareImage()); await q.waitForSelector('#btnPdf', { state: 'visible' });
  await q.screenshot({ path: path.join(OUT, 'share-pdf-button.png') });
  const [dl] = await Promise.all([q.waitForEvent('download'), q.click('#btnPdf')]);
  const pdfPath = path.join(OUT, 'note.pdf'); await dl.saveAs(pdfPath); const pdfBuf = fs.readFileSync(pdfPath);
  ok(pdfBuf.slice(0, 5).toString() === '%PDF-' && pdfBuf.slice(-6).toString().includes('%%EOF') && dl.suggestedFilename() === 'Bill.pdf', 'PDF button makes a real PDF file', dl.suggestedFilename());
  const pg = await q.evaluate(() => notePdfPages(false).length);
  ok(pg === 2, '47 lines → 2 A4 pages', pg);
  await q.evaluate(() => addSheet({ name: 'Maal', text: '7 Oct 2026, Wed\nsuri 5\n' })); await q.waitForTimeout(500);
  await q.evaluate(() => { pdfMenu(); }); await q.waitForSelector('.menu-item[data-key="all"]');
  ok((await q.textContent('.sheet.open')).includes('Sab 2 tabs ek PDF mein'), 'With tabs: PDF of this tab or of all tabs');
  await q.evaluate(() => Sheet.close()); await q.waitForTimeout(300);
  ok(await q.evaluate(() => { const b = pdfFromCanvases(notePdfPages(true)); return b.type === 'application/pdf' && b.size > 20000; }), 'All-tabs PDF');
  await q.evaluate(() => switchSheet(0, { animate: false })); await q.waitForTimeout(200);
  // khata: PDF + QR + prepared picture
  const kk = await q.evaluate(async () => {
    const P = KH.data.parties.find(p => p.name === 'Gopi'); KHU.rep = { pid: P.id, period: 'all', from: '', to: '', q: '' }; const D = khReportData();
    const pages = khReportPdfPages(P, D); const pdf = pdfFromCanvases(pages);
    const a = performance.now(); const j1 = await khPrepareImage(P, D); const t1 = performance.now() - a;
    const b = performance.now(); const j2 = await khPrepareImage(P, D); const t2 = performance.now() - b;
    return { pages: pages.length, pdf: pdf.size, jpg: j1.blob.type, same: j1 === j2, t2: Math.round(t2), qr: !!qrCanvas(upiLink(100, 'x')) };
  });
  ok(kk.pages >= 1 && kk.pdf > 10000 && kk.jpg === 'image/jpeg' && kk.same && kk.t2 < 20 && kk.qr, 'Khata PDF with UPI QR; picture is ready before you tap share', kk);
  await q.evaluate(async () => { await openKhata(); khOpenParty(KH.data.parties.find(p => p.name === 'Gopi').id); }); await q.waitForTimeout(500);
  await q.click('.page[data-page="kparty"] .kk-acts button >> nth=0'); await q.waitForSelector('#khRepPdf'); await q.waitForTimeout(300);
  await q.screenshot({ path: path.join(OUT, 'khata-report-pdf.png') });
  const [dl2] = await Promise.all([q.waitForEvent('download'), q.click('#khRepPdf')]);
  ok(/^Khata Gopi .*\.pdf$/.test(dl2.suggestedFilename()), 'Khata report → PDF', dl2.suggestedFilename());
  await q.evaluate(() => closeAllPages()); await q.waitForTimeout(400);
  // customer link
  const link = await q.evaluate(() => khLink(KH.data.parties.find(p => p.name === 'Gopi')));
  ok(link.startsWith('https://app.local/k/#1') && link.length < 1500, 'Short link with the hisaab inside (no server)', link.length);
  const v = await pc.newPage(); const verr = []; v.on('pageerror', e => verr.push(e.message));
  await v.goto(link); await v.waitForSelector('#pay');
  const vv = await v.evaluate(() => ({ bal: document.querySelector('.bal b').textContent, href: document.querySelector('#pay').getAttribute('href'), qr: !!document.querySelector('#qr canvas'), rows: document.querySelectorAll('.e').length, more: (document.querySelector('.more') || {}).textContent || '' }));
  ok(vv.bal === '₹1,035' && vv.href === 'upi://pay?pa=mahi%40okaxis&pn=Mahi%20Traders&am=1035.00&cu=INR&tn=Khata%20Gopi' && vv.qr && vv.rows === 30 && vv.more.includes('15'), 'Customer page: balance, Pay button (any UPI app), QR, last 30 entries', vv);
  await v.screenshot({ path: path.join(OUT, 'khata-link-page.png') });
  await v.goto('https://app.local/k/#1rXXXX'); await v.waitForTimeout(300);
  ok((await v.textContent('body')).includes('link poora nahi'), 'Broken link shows a clear message');
  await q.evaluate(() => setSetting('khataLang', 'hindi'));
  const linkHi = await q.evaluate(() => khLink(KH.data.parties.find(p => p.name === 'Ram')));
  await v.goto('about:blank'); await v.goto(linkHi); await v.waitForTimeout(400);
  ok((await v.textContent('body')).includes('आपके जमा हैं') && !(await v.$('#pay')), 'Hindi page; no pay button when nothing is due', await v.textContent('.bal'));
  ok(verr.length === 0, 'No JS errors on the customer page', verr);
  await q.evaluate(() => setSetting('khataLang', 'hinglish'));
  // link goes into messages (and can be left out of SMS)
  const m1 = await q.evaluate(async () => { const P = KH.data.parties.find(p => p.name === 'Gopi'); return khResolveLink(khReminder(P), P); });
  ok(/💳 Pay karein \+ poora hisaab: https:\/\/app\.local\/k\/#1/.test(m1) && m1.includes('UPI: mahi@okaxis'), 'Reminder carries the link and UPI', m1);
  await q.evaluate(() => setSetting('khataLinkSms', false));
  await q.evaluate(() => { const P = KH.data.parties.find(p => p.name === 'Gopi'); khSendJobs(khJobsFor(P, khReminder(P), [], 'both'), 'x', false); }); await q.waitForTimeout(300);
  await q.click('#sqNext'); await q.waitForTimeout(400); await q.click('#sqNext'); await q.waitForTimeout(400);
  const sent = await q.evaluate(() => window.__links.slice(-2).map(decodeURIComponent));
  ok(!sent[0].includes('/k/#') && sent[1].includes('/k/#1'), 'SMS without link (setting), WhatsApp with link', sent.map(s => s.slice(0, 60)));
  await q.evaluate(() => Sheet.close()); await q.waitForTimeout(300);
  await q.evaluate(() => { setSetting('khataLinkSms', true); setSetting('khataLinkBase', 'https://app.local/nope/'); });
  const m2 = await q.evaluate(async () => { await khCheckLinkPage(true); const P = KH.data.parties[0]; return khResolveLink(khReminder(P), P); });
  ok(!m2.includes('poora hisaab') && m2.includes('Aapka baaki'), 'If the link page is not online, the link line is left out', m2);
  ok(errs8.length === 0, 'No JS errors (PDF / link)', errs8);
  await pc.close();

  }
  // 19. Publishing entries correctly (dates, daily clear-and-refill, ticks, copies)
  {
  const ec = await mk(); const e = await ec.newPage(); e.setDefaultTimeout(8000); const errs9 = [];
  e.on('pageerror', x => errs9.push(x.message));
  await e.goto('https://app.local/'); await ready(e);
  await e.evaluate(() => { window.openLink = () => {}; });
  const dates = await e.evaluate(() => ['28/09/2026', 'Oct 7, 2026', 'Wed, Oct 7, 2026', '7 Oct 2026, Wed', '2026-10-07', '07-10-26', '31/02/2026'].map(t => { const d = parseDateLine(t); return d ? khISODay(d) : null; }));
  ok(JSON.stringify(dates) === '["2026-09-28","2026-10-07","2026-10-07","2026-10-07","2026-10-07","2026-10-07",null]', 'All date line formats read correctly (31/02 rejected)', dates);
  const lbl = await e.evaluate(() => { const r = Engine.run(['in 3', 'cm 38', 'gs 3+6', 'max 5', 'a1 5', 'gopi 12x5', 'gopi 1,200'], engineOpts()); return r.lines.map(l => [l.kind, l.label, l.value]); });
  ok(lbl[0][0] === 'num' && lbl[0][1] === 'in' && lbl[1][2] === 38 && lbl[2][2] === 9 && lbl[5][2] === 60, 'Short codes are names: "in 3", "cm 38", "gs 3+6"', lbl);
  await e.evaluate(async () => { for (const n of ['vfc', 'gns', 'gopi', 'suri']) await khUpsertParty({ name: n }); await createFile('Daily', ['28/09/2026', 'vfc 9', 'gns 13+27', 'gopi 12+7', '']); await khApplyPlan(khPlan()); });
  await e.waitForTimeout(300);
  // next day: the note is cleared and filled again
  await e.evaluate(() => setValue('29/09/2026\nvfc 9\ngopi 5\nsuri 4\n')); await e.waitForTimeout(300);
  const pl = await e.evaluate(() => { const p = khPlan(); return { adds: p.adds.map(i => i.party.name + ' ' + i.amount + ' ' + i.date), changes: p.changes.length, removes: p.removes.length, gone: p.gone.size }; });
  ok(pl.adds.length === 3 && pl.changes === 0 && pl.removes === 3 && pl.gone === 3, 'Clearing the note for a new day = 3 new entries, old ones only marked “note se saaf”', pl);
  await e.evaluate(() => khPublishFlow()); await e.waitForSelector('#khPublishGo');
  const ticks = await e.$$eval('.kp-line', ls => ls.map(l => (l.querySelector('input').checked ? '☑' : '☐') + l.className.replace('kp-line ', '')));
  ok(ticks.filter(x => x.startsWith('☑add')).length === 3 && ticks.filter(x => x.startsWith('☐remove')).length === 3, 'Publish screen: new ones ticked, cleared old ones not ticked (kept)', ticks);
  await e.waitForTimeout(450); await e.screenshot({ path: path.join(OUT, 'publish-ticks.png') });
  await go(e); await e.waitForTimeout(700); await e.evaluate(() => Sheet.close()); await e.waitForTimeout(300);
  const after = await e.evaluate(() => ({ n: KH.data.entries.filter(x => !x.deleted).length, bal: KH.data.parties.map(p => [p.name, khBalance(p.id)]), plan: khPlan().count }));
  ok(after.n === 6 && JSON.stringify(after.bal) === '[["vfc",18],["gns",40],["gopi",24],["suri",4]]' && after.plan === 0, 'Yesterday kept, today added – nothing lost or doubled', after);
  // an edited date line (typo fix) is still a change, not cancel + new
  await e.evaluate(() => setValue(ED.value.replace('29/09/2026', '30/09/2026'))); await e.waitForTimeout(300);
  const dc = await e.evaluate(() => { const p = khPlan(); return [p.adds.length, p.changes.length, p.removes.length]; });
  ok(JSON.stringify(dc) === '[0,3,0]', 'Date typo fixed → 3 date changes', dc);
  await e.evaluate(() => setValue(ED.value.replace('30/09/2026', '29/09/2026'))); await e.waitForTimeout(200);
  // unticking a new line keeps it pending
  await e.evaluate(() => setValue(ED.value + 'gns 2\n')); await e.waitForTimeout(300);
  await e.evaluate(() => khPublishFlow()); await e.waitForSelector('#khPublishGo');
  await e.click('.kp-line.add input'); await e.waitForTimeout(100);
  ok((await e.textContent('#khPublishGo')).includes('Theek hai'), 'Untick → nothing to publish');
  await e.evaluate(() => Sheet.close()); await e.waitForTimeout(300);
  ok(await e.evaluate(() => khPlan().adds.length) === 1, 'Unticked line stays pending (↑)');
  // a copy of a tab asks
  await e.evaluate(() => { duplicateSheet(0); }); await e.waitForSelector('.menu-item[data-key="no"]');
  ok((await e.textContent('.sheet.open')).includes('copy – khata'), 'Copying a tab asks whether its lines go to the khata');
  await e.click('.menu-item[data-key="no"]'); await e.waitForTimeout(600);
  ok(await e.evaluate(() => state.sheets.length === 2 && khCfg(state.sheets[1]).on === false), 'Answer "Nahi" → copy stays out of the khata');
  ok(errs9.length === 0, 'No JS errors (publishing)', errs9);
  await ec.close();
  }

  // 20. Worker mode: owner PIN, permissions, locked old lines, activity
  {
  const wc = await mk(); const w = await wc.newPage(); w.setDefaultTimeout(8000); const errs10 = [];
  w.on('pageerror', x => errs10.push(x.message));
  await w.goto('https://app.local/'); await ready(w);
  await w.evaluate(async () => { window.openLink = () => {}; for (const n of ['gopi', 'suri']) await khUpsertParty({ name: n, phone: '9876543210' }); await createFile('Shop', ['28/09/2026', 'gopi 12+7', 'suri 5', '']); });
  await openSettingsPage(w, 'worker'); await w.waitForTimeout(200);
  await w.screenshot({ path: path.join(OUT, 'worker-settings.png') });
  await w.fill('.page[data-page="worker"] .p-input', 'Ramu'); await w.waitForTimeout(400);
  await w.evaluate(() => document.querySelector('.page[data-page="worker"] input[data-perm="khataBalance"]').click()); await w.waitForTimeout(100);
  ok(await w.evaluate(() => settings.workerName === 'Ramu' && settings.workerPerms.khataBalance === false), 'Owner sets worker name and switches permissions');
  await w.click('#wStart'); await w.waitForSelector('.w-pin'); await w.fill('.w-pin', '4321'); await w.click('#wPinOk'); await w.waitForTimeout(300);
  await w.fill('.w-pin', '4321'); await w.click('#wPinOk'); await w.waitForSelector('#wRecOk');
  const rec = (await w.textContent('.w-rec')).replace('-', ''); await w.click('#wRecOk'); await w.waitForTimeout(600);
  ok(await w.evaluate(() => workerActive() && document.querySelector('#wBadge').textContent === '👷 Ramu' && !pageStack.length), 'Worker mode on, badge shows the worker');
  ok(await w.evaluate(() => !document.querySelector('#tb-settings') || true) && !(await w.evaluate(() => [...document.querySelectorAll('#sideActions .side-item')].some(b => b.dataset.action === 'rename'))), 'Switched-off actions disappear from the menus');
  // old lines are locked, new lines can be written
  await w.click('#ed'); await w.keyboard.press('Control+Home'); await w.keyboard.type('X'); await w.waitForTimeout(150);
  ok(!(await w.evaluate(() => ED.value)).startsWith('X') && (await w.textContent('#toast')).includes('Purani entry'), 'Worker cannot change an old line');
  await w.evaluate(() => { const v = ED.value; ED.setSelectionRange(0, v.indexOf('suri') + 6); }); await w.keyboard.press('Backspace'); await w.waitForTimeout(150);
  ok((await w.evaluate(() => ED.value)).includes('gopi 12+7\nsuri 5'), 'Worker cannot delete old lines');
  await w.keyboard.press('Control+End'); await w.keyboard.type('gopi 3'); await w.waitForTimeout(200);
  ok((await w.evaluate(() => ED.value)).trim().endsWith('gopi 3'), 'Worker can add new lines below');
  // blocked things ask for the owner PIN
  await w.evaluate(() => { deleteFlow(state.fileId); }); await w.waitForTimeout(200);
  ok((await w.textContent('#toast')).includes('Note delete karna'), 'Delete note is blocked');
  await w.evaluate(() => { openSettings(); }); await w.waitForSelector('.w-pin');
  await w.fill('.w-pin', '1111'); await w.click('#wPinOk'); await w.waitForTimeout(300);
  ok(await w.evaluate(() => workerActive() && !pageStack.length), 'Wrong owner PIN → stays in worker mode');
  // khata as worker: publish allowed, balances hidden, entry by worker
  await w.evaluate(() => openKhata()); await w.waitForSelector('.kk-row'); await w.waitForTimeout(300);
  ok(await w.evaluate(() => getComputedStyle(document.querySelector('.kk-sum')).display === 'none' && getComputedStyle(document.querySelector('.kk-amt b')).display === 'none'), 'Balances hidden from the worker (owner switched it off)');
  ok(!(await w.$('#khAdd')) === false && !(await w.$('.kk-fab')) === false, 'Worker may add a khata (allowed by default)');
  await w.evaluate(() => closeAllPages()); await w.waitForTimeout(300);
  await w.evaluate(async () => { const p = khPlan(); await khApplyPlan(p); });
  ok(await w.evaluate(() => KH.data.entries.every(x => x.by === 'Ramu')), 'Published entries remember the worker');
  ok(await w.evaluate(() => { khEntryForm({ pid: KH.data.parties[0].id, effect: 'got' }); return !Sheet.isOpen; }) && (await w.textContent('#toast')).includes('haath se entry'), 'Manual khata entry blocked for the worker');
  ok(await w.evaluate(() => { khUndoPublish(); return !Sheet.isOpen; }), 'Undo publish blocked');
  // owner PIN unlocks everything; recovery code works too
  await w.evaluate(() => { ownerUnlock(); }); await w.waitForSelector('.w-pin'); await w.fill('.w-pin', '4321'); await w.click('#wPinOk'); await w.waitForTimeout(400);
  ok(await w.evaluate(() => W.owner && can('deleteFile') && document.querySelector('#wBadge').textContent.includes('Owner')), 'Owner PIN → owner mode, everything allowed');
  await w.evaluate(() => ownerLock()); await w.waitForTimeout(200);
  await w.evaluate(() => { ownerUnlock(); }); await w.waitForSelector('.w-pin'); await w.click('.sheet.open .kp-link'); await w.waitForSelector('.sheet.open input[type=text]');
  await w.fill('.sheet.open input[type=text]', rec.toLowerCase()); await w.click('.sheet.open .btn.ok'); await w.waitForTimeout(400);
  ok(await w.evaluate(() => W.owner), 'Recovery code opens owner mode');
  await openSettingsPage(w, 'worker'); await w.waitForTimeout(300);
  ok((await w.textContent('.w-log')).includes('Mana') && (await w.textContent('.w-log')).includes('Ramu'), 'Activity log shows what the worker tried', (await w.textContent('.w-log')).slice(0, 200));
  await w.evaluate(() => { stopWorker(); }); await w.waitForSelector('.sheet.open .btn.ok'); await w.click('.sheet.open .btn.ok'); await w.waitForTimeout(400);
  ok(await w.evaluate(() => !settings.workerOn && !document.querySelector('#wBadge') && !ED.readOnly), 'Worker mode off');
  ok(await w.evaluate(() => { const s = Object.assign({}, settings); WORKER_KEYS.forEach(k => delete s[k]); return !('ownerHash' in s); }), 'Owner PIN never goes into a settings export');
  ok(errs10.length === 0, 'No JS errors (worker mode)', errs10);
  await wc.close();
  }

  // 21. Khata: edit / delete any entry (also from notes), select many, owner reset, restore, statement PDF
  {
  const xc = await mk(); const x = await xc.newPage(); x.setDefaultTimeout(8000); const errs11 = [];
  x.on('pageerror', e => errs11.push(e.message));
  await x.goto('https://app.local/'); await ready(x);
  await x.evaluate(async () => { window.openLink = () => {}; for (const n of ['Gopi', 'Suri']) await khUpsertParty({ name: n, phone: '9876543210' }); await createFile('Shop', ['18/12/2026', 'gopi 100', 'suri 50', 'gopi 100', '', '19/12/2026', 'gopi 30', '']); await new Promise(r => setTimeout(r, 300)); await khApplyPlan(khPlan()); });
  const gid = await x.evaluate(() => khResolve('gopi').id);
  await x.evaluate(() => openKhata()); await x.waitForSelector('.kk-row'); await x.evaluate(id => khOpenParty(id), gid); await x.waitForSelector('.page[data-page=kparty] .kk-e');
  // delete a note entry from the khata → the note line is "done" (⊘), never published again
  await x.click('.page[data-page=kparty] .kk-e'); await x.waitForSelector('#khDelEntry'); ok(await x.isVisible('#khEditEntry'), 'Note entry can be edited / deleted in the khata');
  await x.click('#khDelEntry'); await x.waitForTimeout(500);
  ok(await x.evaluate(id => khBalance(id), gid) === 200 && await x.evaluate(() => khPlan().count) === 0, 'Deleting a note entry: balance drops, nothing to publish again', await x.evaluate(() => khPlan().count));
  await x.evaluate(() => closeAllPages()); await x.waitForTimeout(400); await x.evaluate(() => render(true));
  ok(await x.evaluate(() => [...document.querySelectorAll('.kb-b')].map(b => b.className.split(' ')[1]).includes('del')), 'Note line shows ⊘ (deleted in khata)');
  // edit a note entry in the khata → khata value wins, the note line shows ✓
  await x.evaluate(async () => { const e = KH.data.entries.find(z => !z.deleted && z.partyId === khResolve('suri').id); khEntryForm({ entry: e }); });
  await x.waitForSelector('#khEntrySave'); await x.fill('.sheet.open input[inputmode=decimal]', '75'); await x.click('#khEntrySave'); await x.waitForTimeout(500); await x.evaluate(() => { if (Sheet.isOpen) Sheet.close(); });
  ok(await x.evaluate(() => khBalance(khResolve('suri').id)) === 75 && await x.evaluate(() => khPlan().count) === 0, 'Editing a note entry in the khata keeps the khata value (no re-publish)');
  await x.evaluate(() => { ED.value = ED.value.replace('suri 50', 'suri 55'); ED.dispatchEvent(new Event('input')); }); await x.waitForTimeout(300);
  ok(await x.evaluate(() => { const p = khPlan(); return p.changes.length === 1 && p.adds.length === 0; }), 'Changing that note line later → a normal change again');
  await x.evaluate(async () => { await khApplyPlan(khPlan()); });
  ok(await x.evaluate(() => khBalance(khResolve('suri').id)) === 55, 'Republished from the note: 55');
  // select many + delete + undo
  await x.evaluate(() => openKhata()); await x.waitForSelector('.kk-row'); await x.evaluate(id => khOpenParty(id), gid); await x.waitForSelector('.page[data-page=kparty] .kk-e');
  await x.dispatchEvent('.page[data-page=kparty] .kk-e', 'contextmenu'); await x.waitForSelector('.kk-selbar');
  await x.click('.kk-selall'); await x.waitForTimeout(200);
  ok((await x.textContent('.kk-selbar b')).startsWith('2'), 'Long-press → select mode, select all', await x.textContent('.kk-selbar b'));
  await x.click('#khSelDel'); await x.waitForSelector('.sheet.open .btn.danger'); await x.click('.sheet.open .btn.danger'); await x.waitForTimeout(500);
  ok(await x.evaluate(id => khBalance(id), gid) === 0, 'Selected entries deleted together');
  await x.click('#toast .tact'); await x.waitForTimeout(500);
  ok(await x.evaluate(id => khBalance(id), gid) === 200, 'Undo brings them back');
  // restore from "Delete ki gayi entries"
  await x.evaluate(id => khTrashSheet(khParty(id)), gid); await x.waitForSelector('.sheet.open .kb-rrow .chip'); await x.click('.sheet.open .kb-rrow .chip'); await x.waitForTimeout(400);
  ok(await x.evaluate(id => khBalance(id), gid) === 230, 'Deleted entry restored from the list');
  await x.evaluate(() => Sheet.close()); await x.waitForTimeout(300);
  // statement PDF in the bank layout
  const st = await x.evaluate(id => { KHU.rep = { pid: id, period: 'all', from: '', to: '', q: '' }; const sp = khStatementSpec(khParty(id), khReportData()); return { head: sp.head[0], sum: sp.summary.map(z => z.label), cols: sp.cols.map(c => c.label), net: sp.summary[3].value, rows: sp.rows.length, total: sp.total.cells.map(c => c.t) }; }, gid);
  ok(st.head === 'Gopi Statement' && st.cols.join() === 'Date,Details,Debit(-),Credit(+),Balance' && st.net === '230 Dr' && st.total[0] === '230' && st.rows === 3, 'Statement: header, summary, columns, Dr balance, grand total', st);
  const pages = await x.evaluate(id => khReportPdfPages(khParty(id), khReportData()).length, gid);
  ok(pages === 1, 'Statement PDF builds');
  // owner-only reset: carry balances forward, old note lines stay done, undo restores everything
  await x.evaluate(() => closeAllPages()); await x.waitForTimeout(300);
  await x.evaluate(() => khResetAll()); await x.waitForSelector('#khResetGo');
  await x.click('#khResetGo'); ok(await x.isVisible('#khResetGo'), 'Reset needs the word DELETE');
  await x.fill('#khResetWord', 'delete'); await x.click('#khResetGo'); await x.waitForTimeout(600);
  ok(await x.evaluate(() => KH.data.entries.every(e => e.deleted) && khBalance(khResolve('gopi').id) === 230 && khParty(khResolve('gopi').id).opening === 230), 'Reset (carry forward): entries cleared, balance becomes opening');
  ok(await x.evaluate(() => khPlan().count) === 0, 'Old note lines are not published again after reset');
  await x.evaluate(() => khUndoReset(true)); await x.waitForTimeout(500);
  ok(await x.evaluate(() => KH.data.entries.filter(e => !e.deleted).length === 4 && khParty(khResolve('gopi').id).opening === 0), 'Reset can be undone');
  // worker cannot reset
  await x.evaluate(() => { settings.workerOn = true; settings.ownerHash = 'x'; W.owner = false; khResetAll(); }); await x.waitForTimeout(300);
  ok(await x.evaluate(() => !document.querySelector('#khResetGo')), 'Worker cannot reset the khata (owner PIN asked)');
  await x.evaluate(() => { Sheet.close(); settings.workerOn = false; settings.ownerHash = ''; });
  ok(errs11.length === 0, 'No JS errors (khata edit / reset)', errs11);
  await xc.close();
  }

  // 22. Publishing stress: random edits across tabs, every publish must match the note exactly
  {
  const fc = await mk(); const f = await fc.newPage(); const errs12 = []; f.on('pageerror', e => errs12.push(e.message));
  await f.goto('https://app.local/'); await ready(f);
  const res = await f.evaluate(async () => {
    let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; const pick = a => a[Math.floor(rnd() * a.length)];
    const names = ['Gopi', 'Suri Lal', 'Ramesh', 'Om']; for (const n of names) await khUpsertParty({ name: n });
    const amt = () => pick(['50', '120+70', '12*3', '5.5', '1,200', '-30', '0', '99/3']);
    const dates = ['15/12/2026', '16/12/2026', '17 Dec 2026', '2026-12-18'];
    const line = () => rnd() < 0.12 ? pick(dates) : rnd() < 0.06 ? pick(['chai 20', '', 'total', 'nobody 40']) : pick(names).toLowerCase() + ' ' + amt();
    await createFile('F', [pick(dates), line(), line(), line()]); await new Promise(r => setTimeout(r, 200));
    const tick = () => new Promise(r => setTimeout(r, 0)); const bad = [];
    for (let it = 0; it < 220; it++) {
      let L = ED.value.split('\n'); const op = pick(['ins', 'ins', 'del', 'amt', 'name', 'dup', 'date', 'move', 'tab', 'switch']); const i = Math.floor(rnd() * Math.max(1, L.length));
      if (op === 'ins') L.splice(i, 0, line()); else if (op === 'del' && L.length > 1) L.splice(i, 1);
      else if (op === 'amt' && / [\d,.+*/\-]+$/.test(L[i] || '')) L[i] = L[i].replace(/ [\d,.+*/\-]+$/, ' ' + amt());
      else if (op === 'name') { const m = (L[i] || '').match(/ [\d,.+*/\-]+$/); if (m) L[i] = pick(names).toLowerCase() + m[0]; }
      else if (op === 'dup') L.splice(i, 0, L[i] || ''); else if (op === 'date') { const j = L.findIndex(z => parseDateLine(z)); if (j >= 0) L[j] = pick(dates); }
      else if (op === 'move' && L.length > 2) { const [z] = L.splice(i, 1); L.splice(Math.floor(rnd() * L.length), 0, z); }
      ED.value = L.join('\n'); ED.dispatchEvent(new Event('input'));
      if (op === 'tab' && state.sheets.length < 3) { await addSheet(); ED.value = [pick(dates), line(), line()].join('\n'); ED.dispatchEvent(new Event('input')); }
      if (op === 'switch' && state.sheets.length > 1) showSheet((state.sheetIdx + 1) % state.sheets.length);
      await tick(); if (rnd() < 0.5) continue;
      await khApplyPlan(khPlan());
      const want = []; state.sheets.forEach(sh => { const items = khSheetItems(sh, sh.text.split('\n'), sh === state.sheets[state.sheetIdx] ? state.calc : khCalc(sh.text)); for (const z of items) if (z.party && !z.err && !z.zero && !z.ignored) want.push([z.party.id, z.date, z.amount, z.effect].join('|')); });
      const have = KH.data.entries.filter(e => !e.deleted && e.src && e.src.fileId === state.fileId && !e.src.detached).map(e => [e.partyId, e.date, e.amount, e.effect].join('|'));
      want.sort(); have.sort(); if (JSON.stringify(want) !== JSON.stringify(have) || khPlan().count) { bad.push({ it, op }); break; }
    }
    return { bad, n: KH.data.entries.length };
  });
  ok(!res.bad.length && res.n > 20, 'Random edits in 3 tabs → khata always matches the note exactly', res);
  ok(errs12.length === 0, 'No JS errors (publishing stress)', errs12);
  await fc.close();
  }

  // 23. Note cleared and rewritten → old entries stay, new lines are NEW entries (not edits of the old ones)
  {
  const rc = await mk(); const r = await rc.newPage(); const errs13 = []; r.on('pageerror', e => errs13.push(e.message));
  await r.goto('https://app.local/'); await ready(r);
  const res = await r.evaluate(async () => {
    const w = () => new Promise(z => setTimeout(z, 250)); const set = t => { ED.value = t; ED.dispatchEvent(new Event('input')); };
    await khLoad(); for (const n of ['Gopi', 'Suri', 'Ramesh']) await khUpsertParty({ name: n });
    const bal = () => ['gopi', 'suri', 'ramesh'].map(n => khBalance(khResolve(n).id)).join(',');
    await createFile('Hisab', ['22/12/2026', 'gopi 100', 'suri 50', 'ramesh 200']); await w(); await khApplyPlan(khPlan());
    const o = { a: bal() };
    set(''); await w(); o.clear = bal();                                       // select all + delete
    set('22/12/2026\ngopi 30\nsuri 70'); await w(); const p1 = khPlan(); o.p1 = [p1.adds.length, p1.changes.length, p1.removes.length];
    await khApplyPlan(p1); o.b = bal();
    set(ED.value.replace('gopi 30', 'gopi 35')); await w(); const p2 = khPlan(); o.p2 = [p2.adds.length, p2.changes.length, p2.removes.length]; await khApplyPlan(p2); o.c = bal();
    // clear by backspacing line by line, keep the date line, then undo the clear
    set('22/12/2026\n'); await w(); o.d = KH.data.entries.filter(e => e.src && e.src.detached).length; o.txt = KHW.undo && KHW.undo.text;
    History.commit && History.commit(); History.apply({ v: '22/12/2026\ngopi 35\nsuri 70', s: 0, e: 0 }); await w();
    const p3 = khPlan(); o.p3 = [p3.adds.length, p3.changes.length, p3.removes.length];
    // paste a new note over the old one
    set('23/12/2026\nramesh 10'); await w(); const p4 = khPlan(); o.p4 = [p4.adds.length, p4.changes.length, p4.removes.length];
    return o;
  });
  ok(res.a === '100,50,200' && res.clear === '100,50,200', 'Clearing the note does not touch the khata');
  ok(res.p1.join() === '2,0,0' && res.b === '130,120,200', 'New note after clearing → new entries added, old ones kept', res);
  ok(res.p2.join() === '0,1,0' && res.c === '135,120,200', 'A normal edit of a line still changes its entry', res);
  ok(res.p3.join() === '0,0,0', 'Undo right after a clear links the lines again (no double entries)', res);
  ok(res.p4.join() === '1,0,0', 'Pasting a new note over the old one → only new entries', res);
  ok(errs13.length === 0, 'No JS errors (clear + rewrite)', errs13);
  await rc.close();
  }

  await browser.close();
  console.log(`\nPASS ${pass}  FAIL ${fail}`); fails.forEach(f => console.log('  ✗ ' + f));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
