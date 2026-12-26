/* Runs on a real Android (emulator in GitHub Actions): old release → update keeps the notes; the native parts (SMS queue in the
   background, no screenshots, token safe, updater) work.  Talks to the app's WebView over adb (needs webContentsDebuggingEnabled). */
const { execSync } = require('child_process'); const fs = require('fs'), path = require('path');
const PKG = 'com.mahi85180.calcnotefreedom', OUT = process.env.OUT || 'android-out'; fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 900) : '')); } };
const wait = ms => new Promise(r => setTimeout(r, ms)); const adb = (c, o = {}) => { try { return execSync('adb ' + c, { encoding: 'utf8', maxBuffer: 1e8, timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'], ...o }); } catch (e) { return String((e.stdout || '') + (e.stderr || '')); } };
const shot = n => { try { fs.writeFileSync(path.join(OUT, n + '.png'), execSync('adb exec-out screencap -p', { maxBuffer: 1e8, timeout: 30000 })); } catch (e) { console.log('  (no screenshot ' + n + ')'); } };
const dump = () => { adb('shell uiautomator dump /sdcard/u.xml'); return adb('shell cat /sdcard/u.xml'); };
const tapText = t => { const m = new RegExp(`text="[^"]*${t}[^"]*"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(dump()); if (!m) return false; adb(`shell input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); return true; };
const tapId = id => { const m = new RegExp(`resource-id="[^"]*${id}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(dump()); if (!m) return false; adb(`shell input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); return true; };
const start = () => adb(`shell am start -W -n ${PKG}/.MainActivity`);
let ws, seq = 0; const waiting = new Map();
async function connect() {                                          // a new socket after every start of the app
  if (ws) { try { ws.close(); } catch (e) {} } let last;
  for (let i = 0; i < 14; i++) {
    try {
      const pid = adb(`shell pidof ${PKG}`).trim().split(' ')[0]; if (!/^\d+$/.test(pid)) throw new Error('no pid'); adb('forward --remove-all'); adb(`forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
      const list = await (await fetch('http://127.0.0.1:9333/json')).json(); const pg = list.find(x => x.type === 'page' && /localhost/.test(x.url)); if (!pg) throw new Error('no page');
      ws = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
      ws.onmessage = m => { const d = JSON.parse(m.data); const w = waiting.get(d.id); if (w) { waiting.delete(d.id); w(d); } };
      for (let k = 0; k < 40; k++) { if (await ev(() => !!window.__cnfReady, null, 8000).catch(() => false)) return true; await wait(500); }
      throw new Error('app not ready ' + JSON.stringify(await ev(() => [window.__cnfBoot, document.readyState, document.body.innerText.slice(0, 200)], null, 8000).catch(x => x.message)));
    } catch (e) { last = e; await wait(1000); }
  }
  throw last;
}
function ev(fn, arg, ms = 90000) { return new Promise((res, rej) => { if (!ws || ws.readyState !== 1) return rej(new Error('not connected (app gone?)')); const id = ++seq; const t = setTimeout(() => { waiting.delete(id); rej(new Error('timeout')); }, ms); waiting.set(id, d => { clearTimeout(t); const r = d.result || {}; if (r.exceptionDetails) rej(new Error(((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text || '').slice(0, 400))); else res((r.result || {}).value); }); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(${fn})(${JSON.stringify(arg === undefined ? null : arg)})`, awaitPromise: true, returnByValue: true, userGesture: true } })); }); }
const until = async (fn, arg, ms = 60000) => { const end = Date.now() + ms; for (;;) { try { if (await ev(fn, arg)) return true; } catch (e) {} if (Date.now() > end) return false; await wait(700); } };
const smsBox = () => adb('shell content query --uri content://sms --projection address:body:type').split('\n').filter(l => /address=/.test(l)).map(l => { const m = /address=(.*?), body=([\s\S]*), type=(\d+)/.exec(l); return m ? { to: m[1], body: m[2], type: m[3] } : null; }).filter(Boolean);
(async () => {
  const api = adb('shell getprop ro.build.version.sdk').trim(); console.log(`\n[Android ${api}] old version → update`);
  adb('shell settings put global hide_error_dialogs 1'); adb('shell settings put global window_animation_scale 0'); adb('shell settings put global transition_animation_scale 0'); adb('shell settings put global animator_duration_scale 0');
  let typed = false;
  if (process.env.OLD_APK) {
    console.log('   ' + adb(`install -r "${process.env.OLD_APK}"`).trim().split('\n').pop()); start(); await wait(14000); shot('01-old-start'); tapText('Naya shuru karein'); await wait(1500); tapText('Baad mein'); await wait(1200);
    const sz = /(\d+)x(\d+)/.exec(adb('shell wm size')) || [0, 1080, 2340]; for (let i = 0; i < 4 && !/gopi 512[\s\S]*suri 34|gopi 512&#10;suri 34/.test(dump()); i++) { if (i) { adb('shell input keyevent 4'); await wait(1500); tapText('Baad mein'); await wait(1500); } adb(`shell input tap ${sz[1] >> 2} ${Math.round(sz[2] * .42)}`); await wait(2500); adb('shell input text "gopi%s512"'); adb('shell input keyevent 66'); await wait(800); adb('shell input text "suri%s34"'); await wait(3500); } typed = /gopi 512/.test(dump()); shot('02-old-typed'); adb('shell input keyevent 3'); await wait(3000); adb(`shell am force-stop ${PKG}`);
  }
  const ins = adb(`install -r "${process.env.NEW_APK}"`); ok(/Success/.test(ins), 'New version installs over the old one', ins); adb(`shell pm grant ${PKG} android.permission.SEND_SMS`); adb(`shell pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  start(); await connect(); await wait(2500); shot('03-new-start');
  const v = await ev(async () => { const out = []; for (const f of state.files) { const r = await Store.get(f.id); out.push(sheetsFromRecord(r).map(s => s.text).join('|')); } return { ver: APP.version, native: Native.on, notes: out, trouble: !!document.querySelector('#trouble'), kind: await Store.kind() }; }); console.log('   ', JSON.stringify(v));
  if (typed) ok(v.notes.join('\n').includes('gopi 512') && v.notes.join('\n').includes('suri 34'), 'Notes of the old version are still there', v); else console.log('   (nothing could be typed into the old version on this phone)'); ok(v.native && !v.trouble && v.kind === 'IndexedDB', 'App runs natively, storage fine', v);
  await ev(() => { Sheet.onClose = null; if (Sheet.isOpen) Sheet.close(); LS.set('cnf_welcome', '1'); });
  const step = async (n, f) => {
    try { await f(); } catch (e) {
      const f1 = 'err-' + n.replace(/\W+/g, '_'), pid = adb(`shell pidof ${PKG}`).trim(), L = adb('logcat -d -v time').split('\n'); ok(false, n + ' – stopped', [String(e && e.message), 'pid ' + (pid || 'none')]); shot(f1); fs.writeFileSync(path.join(OUT, f1 + '.txt'), L.slice(-3000).join('\n'));
      console.log(L.filter(l => /FATAL|has died|lowmemorykiller|am_crash|am_kill|Fatal signal|tombstone|backtrace|#0\d|Abort message|WIN DEATH|Force finishing/i.test(l)).slice(-25).map(l => '      ' + l.slice(0, 260)).join('\n')); try { start(); await connect(); } catch (x) { console.log('      does not come back: ' + x.message); }
    }
  };
  console.log('\n[Android] own protections');
  await step('protections', async () => {
  const g = await ev(async () => { const p = Native.p('Guard'); const i = await p.info(); settings.secureScreen = true; Guard.last = null; Guard.secure(); return i; }); ok(typeof g.secure === 'boolean', 'Guard plugin answers', g); await wait(1200); const win = () => (adb('shell dumpsys window windows').split(/\n\s*Window #/).find(x => x.includes(PKG + '/') && /mAttrs/.test(x)) || ''); const w1 = win(); ok(/\bfl=[^\n]*\bSECURE\b|FLAG_SECURE/.test(w1), 'Screenshots are blocked when switched on', (/fl=[^\n]*/.exec(w1) || [w1.slice(0, 300)])[0]); shot('04-secure'); await ev(() => { settings.secureScreen = false; Guard.secure(); }); await wait(800); ok(!/\bfl=[^\n]*\bSECURE\b/.test(win()), '… and allowed again when switched off');
  const p0 = adb(`shell pidof ${PKG}`).trim(); await ev(async () => { for (let i = 0; i < 16; i++) { settings.secureScreen = i % 2 === 0; Guard.last = null; Guard.secure(); await new Promise(r => setTimeout(r, 450)); } settings.secureScreen = false; Guard.last = null; Guard.secure(); return 1; }); await wait(1500); const p1 = adb(`shell pidof ${PKG}`).trim(); ok(p0 && p0 === p1 && await ev(() => !!window.__cnfReady), 'Switched on and off 16 times: the app stays up', [p0, p1]);
  });
  await step('token', async () => {
  const tk = await ev(async () => { const p = khPlugin(); await p.waSet({ phoneId: '12345', wabaId: '678', token: 'EAAG-test-token' }); const a = await p.waInfo(); let r = ''; try { const x = await Promise.race([p.waCall({ method: 'GET', path: 'v23.0/12345?fields=id' }), new Promise((_, j) => setTimeout(() => j(new Error('no answer in 60 s')), 60000))]); r = x.status + ' ' + x.body.slice(0, 160); } catch (e) { r = 'ERR ' + e.message; } let bad = ''; try { await p.waCall({ method: 'GET', path: '../evil' }); bad = 'allowed'; } catch (e) { bad = 'refused'; } await p.waClear(); const b = await p.waInfo(); return { a, r, bad, b }; }); ok(tk.a.token === true && tk.b.token === false && tk.bad === 'refused', 'WhatsApp token goes into the phone’s key store and can be wiped', tk); ok(/^4\d\d /.test(tk.r) && /OAuth|token/i.test(tk.r), 'Meta’s server is reached (and refuses the test token)', tk.r);
  });

  console.log('\n[Android] one tap → many SMS, by itself, also in the background'); const before = smsBox().length;
  await step('sms', async () => {
  await ev(async () => { await khLoad(); setSetting('khataShop', 'Test Dukaan'); setSetting('khataLink', false); for (let i = 1; i <= 12; i++) { const p = await khUpsertParty({ name: 'Grahak ' + 'ABCDEFGHIJKLM'[i], phone: '98000000' + String(10 + i) }); KH.data.entries.push({ id: 'ke_a' + i, partyId: p.id, date: khToday(), amount: 100 * i, effect: 'gave', reason: 'udhaar', reasonName: 'Udhaar', src: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), hist: [], msgs: [] }); } await khSave(); });
  const t0 = Date.now(); await ev(() => { const L = KH.data.parties.filter(p => /^Grahak/.test(p.name)); khSendJobs(L.flatMap(p => khJobsFor(p, khReminder(p), ['ke_a' + ('ABCDEFGHIJKLM'.indexOf(p.name.slice(-1)))], 'sms', { lines: [] })), 'Test', true); return true; });
  await wait(6000); shot('05-sending'); const n1 = adb('shell dumpsys notification --noredact'); ok(/khata_send/.test(n1), 'A notification shows the progress'); adb('shell input keyevent 3'); await wait(1500); shot('06-home');       // the person goes on with something else
  await wait(28000); start(); await wait(1500); await connect().catch(() => {}); const done = await until(() => SendQ.batch(SendQ.items[SendQ.items.length - 1].b).every(x => ['sent', 'done'].includes(x.st)), null, 60000); const took = Date.now() - t0;
  const r1 = await ev(() => SendQ.items.map(x => [x.name, x.st, x.why])); ok(done && r1.length === 12, `12 SMS gone, the app was in the background (${Math.round(took / 1000)} s)`, r1); shot('07-sent');
  const box1 = smsBox(); const mine = box1.filter(x => /98000000/.test(x.to)); ok(mine.length === 12 && new Set(mine.map(x => x.to)).size === 12, 'Exactly one SMS per customer in the phone’s own SMS list', [before, box1.length, mine.slice(0, 2)]); if (mine[0]) console.log('    e.g. ' + mine[0].to + ': ' + mine[0].body);
  ok(await ev(() => KH.data.entries.filter(e => /^ke_a/.test(e.id)).every(e => (e.msgs || []).filter(m => m.ok).length === 1)), 'Every entry is marked "msg ✓" once');
  });

  console.log('\n[Android] app killed in the middle of sending');
  await step('kill', async () => {
  await ev(() => { const L = KH.data.parties.filter(p => /^Grahak/.test(p.name)).slice(0, 8); khSendJobs(L.map(p => ({ party: p, ch: 'sms', text: 'Doosra message ' + p.name, ids: [], edited: true })), 'Test 2', true); return true; });
  await wait(6500); adb(`shell am force-stop ${PKG}`); await wait(2500); const mid = smsBox().filter(x => /Doosra/.test(x.body)).length; start(); await connect(); await wait(3000); shot('08-after-kill');
  const fin = await until(() => { const b = SendQ.items[SendQ.items.length - 1].b; return SendQ.batch(b).every(x => ['sent', 'done', 'fail'].includes(x.st)); }, null, 60000); const r2 = await ev(() => SendQ.batch(SendQ.items[SendQ.items.length - 1].b).map(x => [x.name, x.st, x.why])); const two = smsBox().filter(x => /Doosra/.test(x.body)); const per = {}; two.forEach(x => { per[x.to] = (per[x.to] || 0) + 1; });
  ok(mid > 0 && mid < 8, `Killed after ${mid} of 8`); ok(fin && Object.values(per).every(n => n === 1) && r2.filter(x => x[1] !== 'fail').length + 1 >= 8, 'After opening the app the rest goes out – nobody gets it twice, a doubtful one is shown to the person', { r2, per });
  await ev(() => { const L = KH.data.parties.filter(p => /^Grahak/.test(p.name)); khSendJobs(L.map(p => ({ party: p, ch: 'sms', text: 'Teesra ' + p.name, ids: [], edited: true })), 'Test 3', true); return true; }); await wait(5000); await ev(() => SendQ.stop()); await wait(3500); const s1 = smsBox().filter(x => /Teesra/.test(x.body)).length; await wait(5000); const s2 = smsBox().filter(x => /Teesra/.test(x.body)).length; ok(s1 === s2 && s1 < 12 && await until(() => !!SendQ.paused, null, 5000), `Stop button works (${s2} of 12 sent)`, [s1, s2]); shot('09-stopped');
  await ev(async () => { const L = KH.data.parties.filter(p => /^Grahak/.test(p.name)).slice(-2); await khSendJobs(L.map(p => ({ party: p, ch: 'sms', text: 'Chautha ' + p.name, ids: [], edited: true })), 'Test 4', false); return true; });
  await until(() => SendQ.batch(SendQ.items[SendQ.items.length - 1].b).every(x => ['sent', 'done'].includes(x.st)), null, 40000); await wait(3000); const bx = smsBox(); const hs = await ev(async () => (await khPlugin().qState()).items.filter(x => x.st === 'hold').length); ok(bx.filter(x => /Chautha/.test(x.body)).length === 2 && bx.filter(x => /Teesra/.test(x.body)).length === s2 && hs === 12 - s2 - 2, 'Stopped ones stay stopped while a new list goes out; an old text never follows a newer one', [hs, s2]);
  const drop = await ev(async () => { await SendQ.drop(SendQ.open().map(x => x.id)); await new Promise(r => setTimeout(r, 1500)); return [SendQ.open().length, !!document.querySelector('#sendPill')]; }); ok(drop[0] === 0 && !drop[1], 'The rest can be dropped', drop);
  });

  await step('whatsapp', async () => {
  const w = await ev(async () => { const p = khPlugin(); await p.waSet({ phoneId: '12345', wabaId: '678', token: 'EAAG-test-token' }); await SendQ.add([{ id: 'q_wa1', b: 'b_wa', name: 'Test', to: '9800000011', ch: 'wa', ids: [], st: 'wait', auto: 1, body: { messaging_product: 'whatsapp', to: '919800000011', type: 'text', text: { body: 'x' } } }]); for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 500)); await SendQ.sync(); if (SendQ.paused || SendQ.items.find(x => x.id === 'q_wa1').st === 'fail') break; } const x = SendQ.items.find(x => x.id === 'q_wa1'); const o = [SendQ.paused, x.st, x.why]; await SendQ.drop(['q_wa1']); await p.waClear(); return o; }); ok(/token/i.test(w[0]) && w[1] === 'wait', 'Official WhatsApp with a dead token: the list stops with the reason, the message is not lost', w);
  });
  await step('permission', async () => {
  adb(`shell pm revoke ${PKG} android.permission.SEND_SMS`); await wait(2000); start(); await connect(); await wait(2500);
  await ev(() => { if (Sheet.isOpen) { Sheet.onClose = null; Sheet.close(); } const p = KH.data.parties.find(x => /^Grahak/.test(x.name)); khSendJobs([{ party: p, ch: 'sms', text: 'Paanchva ' + p.name, ids: [], edited: true }], 'Test 5', true); return true; });
  await wait(3500); shot('14-ask'); const no = tapId('permission_deny_button'); const help = await until(() => !!document.querySelector('#khPermGo'), null, 10000); await wait(600); shot('15-help'); ok(no && help, 'SMS permission refused → the app shows how to switch it on', [no, help]);
  await ev(() => { document.querySelector('#khPermGo').click(); return true; }); await wait(3500); shot('16-settings'); const top = (/(top|m)ResumedActivity[^\n]*/.exec(adb('shell dumpsys activity activities')) || [''])[0]; adb(`shell pm grant ${PKG} android.permission.SEND_SMS`); adb(`shell appops set ${PKG} SEND_SMS allow`); adb('shell input keyevent 4'); await wait(1500);
  const went = await until(() => { const x = SendQ.items[SendQ.items.length - 1]; return x.ch === 'sms' && x.auto && ['sent', 'done'].includes(x.st); }, null, 30000); shot('17-back'); const dg = went ? 0 : await ev(async () => [document.visibilityState, await khPlugin().apps(), (document.querySelector('.sheet.open') || {}).textContent, SendQ.items.slice(-2).map(x => [x.ch, x.auto, x.st, x.why, x.text])], null, 9000).catch(e => String(e.message)); if (dg) console.log('      ' + JSON.stringify(dg)); ok(/settings/i.test(top) && went && smsBox().filter(x => /Paanchva/.test(x.body)).length === 1, 'Allowed in the phone settings → back in the app the message goes by itself', [top, went]);
  });

  console.log('\n[Android] update file is checked');
  await step('update', async () => {
  let rel = {}; for (let i = 0; i < 4 && !rel.assets; i++) { if (i) await wait(5000); rel = await (await fetch('https://api.github.com/repos/mahi85180/calcnote-freedom/releases/latest', process.env.GITHUB_TOKEN ? { headers: { authorization: 'Bearer ' + process.env.GITHUB_TOKEN } } : {})).json().catch(() => ({})); }      // asked from here: the shared address of the runner is often over GitHub's limit
  const up = await ev(async a => { const p = Native.p('Updater'), o = {}; o.digest = (a && a.digest) || ''; try { await p.download({ url: a.browser_download_url, sha256: 'ab'.repeat(32) }); o.wrong = 'accepted'; } catch (e) { o.wrong = e.message; } try { const r = await p.download({ url: a.browser_download_url, sha256: String(a.digest || '').replace(/^sha256:/, '') }); o.right = r.sha256; } catch (e) { o.right = 'ERR ' + e.message; } try { await p.download({ url: 'https://example.com/x.apk', sha256: '' }); o.host = 'accepted'; } catch (e) { o.host = e.message; } return o; }, (rel.assets || []).find(x => /\.apk$/.test(x.name))); ok(/damaged/.test(up.wrong) && /^[0-9a-f]{64}$/.test(up.right) && /Not a GitHub/.test(up.host), 'Wrong checksum and other servers are refused, the real file is accepted', up);
  });

  console.log('\n[Android] screens'); await step('screens', async () => { await ev(() => { if (Sheet.isOpen) { Sheet.onClose = null; Sheet.close(); } return openKhata(); }); await wait(1500); shot('10-khata'); await ev(() => openPage('kvasooli')); await wait(1200); shot('11-vasooli'); await ev(() => { closeAllPages(); return openPage('khealth'); }); await wait(1500); shot('12-health'); await ev(() => { closeAllPages(); return openPage('waset'); }); await wait(1200); shot('13-wa'); await ev(() => closeAllPages()); });
  const log = adb('logcat -d -v brief').split('\n').filter(l => /AndroidRuntime|FATAL|chromium.*(Uncaught|Refused)|Capacitor.*(Error|Unable)/i.test(l)); fs.writeFileSync(path.join(OUT, 'logcat.txt'), adb('logcat -d -v time').split('\n').slice(-4000).join('\n')); ok(!log.some(l => /FATAL|AndroidRuntime/.test(l) && /calcnote/i.test(l)), 'No crash in the log', log.slice(0, 6)); console.log(log.slice(0, 12).map(l => '    ' + l.slice(0, 220)).join('\n'));
  console.log(`\nANDROID ${api} PASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); shot('99-crash'); try { fs.writeFileSync(path.join(OUT, 'logcat.txt'), adb('logcat -d -v time').split('\n').slice(-4000).join('\n')); } catch (x) {} console.log(`\nANDROID CRASH PASS ${pass} FAIL ${fail + 1}`); process.exit(1); });
