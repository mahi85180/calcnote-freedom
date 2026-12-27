/* =====================================================================
   SENDING – one tap for everybody.
   · SMS (and WhatsApp through Meta's official API) go into a queue that the phone works off by itself in the
     background: slowly enough for Android's own limit, with a result for every single customer, and it goes on
     when the app is closed.  Nothing is ever sent twice by itself.
   · Ordinary WhatsApp has no such door for apps: there a chat opens with everything filled in and the person
     presses Send.  That list is kept too, so nobody is forgotten when the app is closed half way.
   ===================================================================== */
const SMS_GAP = 4000;                                                     // ms after each SMS: 15 a minute, half of what Android allows – easy on the SIM, 100 take 7 minutes in the background
const SQ_FINAL = new Set(['sent', 'done', 'open', 'fail', 'skip']);
const SMS_CARE = 'SMS aapki apni SIM se jaate hain – sirf apne grahakon ko bhejein. 10 din mein 3-5 log "spam" ki shikayat kar dein to company SIM ki outgoing rok sakti hai (TRAI niyam). Roz bahut SMS jaate hon to iske liye alag SIM rakhna behtar hai.';
const SendQ = {
  items: [], paused: '', today: 0, running: false, timer: null, waOn: null, loaded: null,
  wa: () => !!settings.waOn && !!khPlugin() && Live.can(),                                    // the button in the message opens the customer's own page
  load() { return this.loaded = this.loaded || Store.get('sendq').then(d => { this.items = Array.isArray(d) ? d.filter(x => x && x.id) : []; }).catch(e => { console.error(e); this.items = []; }); },
  save() { const cut = Date.now() - 45 * 864e5; this.items = this.items.filter(x => x.t > cut || !SQ_FINAL.has(x.st)).slice(-1500); return Store.set('sendq', this.items); },
  /* on app start and on coming back: what happened meanwhile? */
  start() {
    const p = khPlugin(); if (p && p.addListener) { try { p.addListener('queue', () => { clearTimeout(this.evT); this.evT = setTimeout(() => this.sync(), 250); }); } catch (e) {} }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.sync(); });
    return this.load().then(() => this.sync()).then(() => khResumePrep()).catch(e => console.error(e));
  },
  open() { return this.items.filter(x => !SQ_FINAL.has(x.st)); },
  batch(b) { return this.items.filter(x => x.b === b); },
  /* ask the phone how far it is; new results go into the khata ("msg ✓") */
  async sync() {
    const p = khPlugin(); if (!p || !p.qState) { this.pill(); return; }
    const seq = this.seq; let r; try { r = await p.qState(); } catch (e) { if (!khNotImpl(e)) console.error(e); this.pill(); return; }
    await this.load(); this.running = !!r.running; this.paused = r.paused || ''; this.today = +r.today || 0;
    const byId = new Map(this.items.map(x => [x.id, x])); let ch = false; const gone = [], logs = new Map(), known = new Set((r.items || []).map(n => n.id));
    if (!this.adding && this.seq === seq) for (const x of this.items) if (x.auto && !SQ_FINAL.has(x.st) && !known.has(x.id) && Date.now() - x.t > 60000) { x.st = 'fail'; x.why = 'Beech mein ruk gaya – gaya ya nahi, pakka nahi'; x.t = Date.now(); x.lg = 1; ch = true; }      // the phone's own list does not know it: never guess, show it
    for (const n of r.items || []) {
      const x = byId.get(n.id); if (!x) { gone.push(n.id); continue; }
      if (x.st !== n.st || x.why !== (n.why || '')) { if (!(x.st === 'done' && n.st === 'sent')) { if (x.st === 'fail' && n.st !== 'fail') x.lg = 0; x.st = n.st; x.why = n.why || ''; x.t = n.at || x.t; ch = true; } }
      if (SQ_FINAL.has(x.st) && !x.lg) { x.lg = 1; ch = true; if (x.ids && x.ids.length) logs.set(x, x.st !== 'fail'); if (x.st === 'fail' && x.ch === 'wa' && x.sms) this.fallback(x); }
      if (x.st === 'done' || (x.st === 'fail' && !(/^Beech mein/.test(x.why) && Date.now() - x.t < 120000)) || (x.st === 'sent' && Date.now() - x.t > 864e5)) gone.push(n.id);
    }
    if (logs.size && KH.data) { for (const [x, ok] of logs) khLogMsg(x.ids, x.ch, ok); await khSave(); }
    if (ch) await this.save();
    if (gone.length) { try { await p.qRemove({ ids: gone }); } catch (e) { console.error(e); } }
    // the phone (or a restart) ended the app in the middle: a fresh list goes on by itself, an old one waits for a yes
    const left = (r.items || []).filter(n => n.st === 'wait' || n.st === 'busy');
    if (left.length && !r.running && !this.paused) {
      if (Date.now() - Math.max(...left.map(n => +n.at || 0)) >= 12 * 3600e3) this.paused = 'Ye message pehle ke hain – ab bhejein ya chhod dein?';
      else if (Date.now() - (this.kick || 0) > 8000) { this.kick = Date.now(); this.running = true; try { await p.qStart({ ids: left.map(n => n.id) }); } catch (e) { console.error(e); } }
    }
    this.pill(); if (this.onChange) this.onChange();
    clearTimeout(this.timer); if (this.running || (r.items || []).some(n => n.st === 'wait' || n.st === 'busy')) this.timer = setTimeout(() => this.sync(), document.visibilityState !== 'visible' ? 8000 : Date.now() - (this.addedAt || 0) < 6000 ? 300 : 1500);
  },
  /* WhatsApp (official) could not deliver: the same message as an SMS */
  fallback(x) { this.add([{ id: newId('q_'), b: x.b, pid: x.pid, name: x.name, to: x.to, ch: 'sms', text: x.sms, ids: x.ids, st: 'wait', t: Date.now(), auto: 1 }]); },
  async add(list) {
    this.adding = (this.adding || 0) + 1;
    this.seq = (this.seq || 0) + 1;
    try { await this.load(); await this.stale(list); for (const x of list) x.t = Date.now(); this.items.push(...list); await this.save(); await this.hand(list.filter(x => x.auto)); } finally { this.adding--; }
    this.sync();
  },
  /* stopped earlier and never sent, and now there is newer news for the same customer: the old text (old balance) must not arrive after it */
  async stale(list) {
    const k = x => x.ch + '|' + (x.pid || x.to); const now = new Set(list.map(k)); const old = this.items.filter(x => x.auto && (x.st === 'hold' || (x.st === 'wait' && this.paused)) && now.has(k(x))); if (!old.length) return;
    const p = khPlugin(); if (p) { try { await p.qRemove({ ids: old.map(x => x.id) }); } catch (e) { console.error(e); } } for (const x of old) { x.st = 'skip'; x.why = 'Naya message bheja gaya'; x.t = Date.now(); }
  },
  async hand(auto) {
    const p = khPlugin();
    if (auto.length && p) {
      try { await p.qAdd({ items: auto.map(x => ({ id: x.id, to: x.ch === 'wa' ? khPhone(x.to) : String(x.to).replace(/[^\d+]/g, ''), name: x.name, ch: x.ch, text: x.text || '', body: x.body || null })), gap: SMS_GAP, limit: +settings.smsLimit || 100 }); this.running = true; this.addedAt = Date.now(); if (auto.filter(x => x.ch === 'sms').length >= 10) LS.set('cnf_smsnote', String((+LS.get('cnf_smsnote', '0') || 0) + 1)); }
      catch (e) { console.error(e); for (const x of auto) { x.st = 'fail'; x.why = (e && e.message) || 'Nahi gaya'; } await this.save(); }
    }
  },
  async again(ids) {                                               // failed ones once more (new ids: the old result stays in the record)
    await this.load(); const list = this.items.filter(x => ids.includes(x.id)); for (const x of list) x.st = 'skip';
    await this.add(list.map(x => Object.assign({}, x, { id: newId('q_'), st: x.auto ? 'wait' : 'todo', why: '', lg: 0, t: Date.now() })));
  },
  async stop() { const p = khPlugin(); if (p) { try { await p.qStop(); } catch (e) {} } this.sync(); },
  async go(ids) { const p = khPlugin(); if (p) { try { await p.qStart(ids ? { ids } : {}); } catch (e) { toast('Shuru nahi hua'); } } this.sync(); },
  async drop(ids) { const p = khPlugin(); if (p) { try { await p.qRemove({ ids }); } catch (e) {} } for (const x of this.items) if (ids.includes(x.id) && !SQ_FINAL.has(x.st)) { x.st = 'skip'; x.t = Date.now(); } await this.save(); this.sync(); },
  /* small round counter that stays on every screen while something is on its way */
  pill() {
    let b = $('#sendPill'); const op = this.open(); const auto = op.filter(x => x.auto), man = op.filter(x => !x.auto && Date.now() - x.t < 2 * 864e5);
    if (!auto.length && !man.length) { if (b) b.remove(); return; }
    if (!b) { b = el('button', { id: 'sendPill', class: 'send-pill', onclick: () => khSendSheet() }); document.body.append(b); }
    const B = new Set(auto.map(x => x.b)); const all = this.items.filter(x => B.has(x.b) && x.auto && x.st !== 'skip'); const done = all.filter(x => SQ_FINAL.has(x.st)).length;
    const halt = this.paused || (!this.running && auto.some(x => x.st === 'hold')); b.className = 'send-pill' + (halt ? ' warn' : this.running ? ' run' : ''); b.textContent = auto.length ? (halt ? `⚠ ${auto.length} baaki` : `📨 ${done}/${all.length}`) : `💬 ${man.length} baaki`;
  },
  /* on the publish list: how to reach many people with one tap */
  hint(m, setAll) {
    if (!khPlugin()) return null; const lim = +settings.smsLimit || 100, left = Math.max(0, lim - this.today), out = [];
    if (m.sms > left) out.push(el('p', { class: 'kp-how', id: 'khSmsMax', text: `Aaj ${this.today} SMS ja chuke hain, SIM ki roz ki seema ${lim} hai. ${left ? left + ' aaj jaayenge, ' : ''}baaki ${m.sms - left} kal ek tap mein.` }));
    if (m.sms >= 10 && (+LS.get('cnf_smsnote', '0') || 0) < 4) out.push(el('p', { class: 'kp-how', id: 'khSmsNote', text: SMS_CARE }));
    if (!this.wa() && m.wa >= 3) out.push(this.hintWa(m, setAll));
    return out.length ? el('div', {}, ...out) : null;
  },
  hintWa(m, setAll) {
    return el('div', { class: 'kp-how' }, el('span', { text: `WhatsApp mein har grahak par khud Send dabana padta hai (${m.wa} baar) – WhatsApp kisi app ko ye apne aap nahi karne deta.` }),
      el('div', { class: 'chips' }, el('button', { class: 'chip active', id: 'khAllSms', text: `⚡ Sabko SMS – ek click`, onclick: () => { setSetting('khataBulk', 'sms'); setAll('sms'); } }),
        el('button', { class: 'chip', id: 'khWaAuto', text: '💬 WhatsApp apne aap kaise? ›', onclick: () => { Sheet.onClose = null; Sheet.close(); openPage('waset'); } })));
  }
};

/* ---------------- texts ---------------- */
const GSM7 = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
const smsParts = t => { if (GSM7.test(t)) { const n = t.length + (t.match(/[\^{}\\[~\]|€]/g) || []).length; return n <= 160 ? 1 : Math.ceil(n / 153); } return t.length <= 70 ? 1 : Math.ceil(t.length / 67); };
const smsPlain = t => String(t || '').replace(/₹\s?/g, 'Rs').replace(/[·•]/g, ',').replace(/[–—−]/g, '-').replace(/➜/g, '->').replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/\u00a0/g, ' ').replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F\u200D]/gu, '').replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim();
/* one customer, one SMS: date, what was written, balance, link – kept to 160 letters */
function khSmsText(p, lines, link) {
  const bal = khBalance(p.id), en = settings.khataLang === 'english'; const plain = s => { const t = smsPlain(s); return GSM7.test(t) ? t : ''; };
  const nm = plain(p.name).slice(0, 24), shop = plain(settings.khataShop).slice(0, 26), ph = String(settings.khataShopPhone || '').replace(/[^\d+]/g, '');
  const m = v => 'Rs' + fmtNum(khRound(Math.abs(v)));
  const one = x => { const rs = plain(x.reasonName) || (en ? 'entry' : 'entry'); return `${khShortDate(x.date)} ${rs} ${x.flip ? '-' : ''}${m(x.amount)}` + (x.kind === 'change' ? (en ? ' (changed)' : ' (badla)') : x.kind === 'remove' ? ' (cancel)' : ''); };
  const L = lines || []; const head = nm ? `${nm} ji, ` : (en ? 'Hello, ' : 'Namaste, ');
  const balT = Math.abs(bal) < 0.5 ? (en ? 'All settled.' : 'Hisaab barabar.') : bal > 0 ? (en ? `Balance due ${m(bal)}.` : `Kul baaki ${m(bal)}.`) : (en ? `Your advance ${m(bal)}.` : `Aapke jama ${m(bal)}.`);
  const ask = !L.length && bal > 0.5 ? (en ? ' Please pay soon.' : ' Kripya jaldi jama karein.') : '';
  const pay = link ? (bal > 0.5 ? (en ? ' Pay/details: ' : ' Hisaab/Pay: ') : (en ? ' Details: ' : ' Hisaab: ')) + link : (bal > 0.5 && settings.khataUpi && GSM7.test(settings.khataUpi) ? ` UPI: ${settings.khataUpi}` : '');
  const tail = shop || ph ? ` -${shop || ph}` : '';
  for (let k = Math.min(3, L.length); ; k--) {
    const body = L.length ? (k ? L.slice(0, k).map(one).join(', ') + (L.length > k ? (en ? ` +${L.length - k} more` : ` +${L.length - k} aur`) : '') : `${L.length} entry`) + '. ' : '';
    const t = head + body + balT + ask + pay + tail; if (smsParts(t) === 1 || k <= 0) return t;
  }
}

/* ---------------- a customer's own page: short link, always today's balance ----------------
   shops of a team keep the statement at pub/{long random id}; only somebody with the link can open it, only this
   shop's owner phones can write it.  Without a team the statement travels inside the (long) link as before. */
const Live = {
  sent: null, timer: null,
  can: () => typeof teamOwner === 'function' && teamOwner() && settings.khataLive !== false && (!settings.fbConfig || !!window.TeamTestAdapter || !!(teamConfig() || {}).emulator),        // the page reads from the app's own server, not from a private one
  on() { return this.can() && !!Team.api && !!Team.uid && Team.status !== 'err'; },
  url: id => khLinkBase() + '?s=' + id,
  async state() { return this.sent = this.sent || (await Store.get('live_sent')) || {}; },
  doc(p) { const d = khLinkData(p, 60); delete d.at; return d; },
  /* puts the newest statement of these customers online; answers with the ids that are safely there */
  async put(list, ms = 9000) {
    const ok = new Set(); if (!this.on() || !list.length || !teamNet()) return ok;
    const S = await this.state(); const ops = [], done = []; let fresh = false;
    for (const p0 of list) {
      const p = khParty(p0.id); if (!p) continue;
      if (!p.lid) { p.lid = Array.from(crypto.getRandomValues(new Uint8Array(14)), x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join(''); p.updatedAt = new Date().toISOString(); fresh = true; }
      const d = this.doc(p), h = p.lid + tHash(d); if (S[p.id] === h) { ok.add(p.id); continue; }
      const now = new Date(); ops.push({ path: 'pub/' + p.lid, data: { sh: Team.st.shop, j: JSON.stringify(Object.assign(d, { at: `${khToday()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}` })), at: Date.now() } }); done.push([p.id, h]);
    }
    if (fresh) await khSave();
    if (!ops.length) return ok;
    try { await Promise.race([Team.api.batch(ops), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]); for (const [id, h] of done) { S[id] = h; ok.add(id); } await Store.set('live_sent', S); }
    catch (e) { console.error('live', e); }
    return ok;
  },
  /* customers who already have a page see every change a moment later (a change that came from another phone: later,
     that phone has most likely put it online already) */
  touch() { if (!this.can()) return; const far = typeof Team !== 'undefined' && Team.applying > 0; clearTimeout(this.timer); this.timer = setTimeout(() => this.refresh().catch(e => console.error(e)), far ? 60000 : 15000); },
  async refresh() {
    if (!this.on() || !KH.data || !teamNet()) return; const S = await this.state();
    const list = KH.data.parties.filter(p => p.lid && S[p.id] !== p.lid + tHash(this.doc(p))); if (list.length) await this.put(list.slice(0, 300), 20000);
    const gone = Object.keys(S).filter(id => !khParty(id)); if (!gone.length) return;                // khata deleted → its page too
    try { await Team.api.batch(gone.map(id => ({ t: 'del', path: 'pub/' + S[id].slice(0, 14) }))); for (const id of gone) delete S[id]; await Store.set('live_sent', S); } catch (e) { console.error(e); }
  },
  async drop(p) { if (!p || !p.lid || !this.can() || !Team.api) return; const id = p.lid; try { await Team.api.batch([{ t: 'del', path: 'pub/' + id }]); } catch (e) { console.error(e); } const S = await this.state(); delete S[p.id]; await Store.set('live_sent', S); },
  async renew(p) { const old = Object.assign({}, p); await this.drop(old); const q = khParty(p.id); if (!q) return; delete q.lid; q.updatedAt = new Date().toISOString(); await khSave(); await this.put([q]); }
};
/* the link for one customer: the short live one when it is online, else the long one that carries everything itself */
/* a worker's entry that is not on the customer's page yet: the page would show the old balance, so the long link (with everything inside) goes out */
const khLinkOld = p => typeof teamWorker === 'function' && teamWorker() && KH.data.entries.some(e => e.pend && e.partyId === p.id);
async function khLinkFor(p) {
  if (!settings.khataLink || !p || !p.id) return '';
  if (Live.on()) { const ok = await Live.put([p]); if (ok.has(p.id)) return Live.url(khParty(p.id).lid); }
  else if (typeof teamWorker === 'function' && teamWorker() && p.lid && !khLinkOld(p)) return Live.url(p.lid);
  return (await khCheckLinkPage()) ? khLink(p) : '';
}

/* ---------------- a list of messages → on their way ---------------- */
function khJobsFor(party, text, ids, ch = khChannel(party), extra = {}) {
  if (!khHasPhone(party.phone) || ch === 'none') return [];
  return (ch === 'both' ? ['sms', 'wa'] : [ch]).map(c => Object.assign({ party, ch: c, text, ids }, extra));
}
/* no SMS permission: Android (15+) hides it for apps that did not come from the Play Store until the person allows it once */
function khSmsHelp(p) {
  return new Promise(resolve => {
    let done = false, look = null; const end = v => { if (done) return; done = true; clearInterval(look); Sheet.onClose = null; Sheet.close(); resolve(v); };
    look = setInterval(async () => { if (done || document.visibilityState !== 'visible') return; try { const i = await p.apps(); if (i.smsPermission && !done) { clearInterval(look); toast('✓ Permission mil gayi – message ja rahe hain'); setTimeout(() => end(true), 1300); } } catch (e) {} }, 1200);       // back from the settings: it goes on by itself (after a moment – the phone needs it until the new permission counts for SMS)
    Sheet.show(el('div', { class: 'kf' }, el('h3', { text: '✉️ SMS ki permission chahiye' }), el('p', { class: 'msg', text: 'Iske bina phone khud SMS nahi bhej sakta. Ek baar permission dein – phir hamesha ek click mein sabko jaayega.' }),
      el('ol', { class: 'kf-steps' }, el('li', { text: '"Settings kholein" dabayein' }), el('li', { text: 'Upar ⋮ (teen dot) dikhe to "Allow restricted settings" dabayein' }), el('li', { text: 'Permissions → SMS → Allow' }), el('li', { text: 'Wapas is app mein aayein – message apne aap jaane lagenge' })),
      el('div', { class: 'sheet-actions text' }, el('button', { class: 'btn cancel', id: 'khPermNo', text: 'Ek-ek karke bhejein', onclick: () => end(false) }), el('button', { class: 'btn ok', id: 'khPermGo', text: 'Settings kholein', onclick: async () => { Lock.trip(); try { await p.appSettings(); } catch (e) { toast('Phone ki Settings → Apps → CalcNote Freedom → Permissions → SMS'); } } }))), () => end(false));
  });
}
async function khSmsAllowed() {
  const p = khPlugin(); if (!p || !p.qAdd) return false; if (khSmsAsk.denied) return false;
  try { const i = await p.apps(); if (i.sms === false) return false; if (i.smsPermission) return true; Lock.trip(); const r = await p.requestSms(); if (r && r.granted) return true; if (p.appSettings && await khSmsHelp(p)) return true; khSmsAsk.denied = true; setTimeout(() => { khSmsAsk.denied = false; }, 60000); } catch (e) { console.error(e); }
  return false;
}
/* Written down before anything slow happens (permission, upload of the pages): if the app dies in between, it asks at the next start. */
const khPrepLine = x => ({ date: x.date, reasonName: x.reasonName, amount: x.amount, flip: x.flip, kind: x.kind });
const khPrep = { mine: new Set(), q: Promise.resolve(), get: async () => { const l = await Store.get('sendprep'); return Array.isArray(l) ? l : []; },
  edit(fn) { return this.q = this.q.then(async () => { const n = fn(await this.get()); if (n.length) await Store.set('sendprep', n); else await Store.remove('sendprep'); }).catch(e => console.error(e)); } };
async function khResumePrep() {
  await SendQ.load(); const d = (await khPrep.get().catch(() => [])).find(x => !khPrep.mine.has(x.b)); if (!d) return; const drop = () => khPrep.edit(l => l.filter(x => x.b !== d.b));
  if (!Array.isArray(d.jobs) || !d.jobs.length || Date.now() - d.t > 2 * 864e5 || SendQ.items.some(x => x.b === d.b)) { await drop(); return khResumePrep(); }                // too old, or already on the list: nothing to ask
  if (Sheet.isOpen || pageStack.length || $('#lock').classList.contains('open') || $('#trouble') || !KH.data) { clearTimeout(khResumePrep.t); khResumePrep.t = setTimeout(() => khResumePrep().catch(e => console.error(e)), 3000); return; }
  const n = new Set(d.jobs.map(j => j.pid || j.phone)).size;
  const yes = await dialogConfirm({ title: '📨 Message bhejna reh gaya', message: `${n} logon ko message bhejne se pehle app band ho gayi thi (${khAgo(new Date(d.t).toISOString())}). Khate mein entry ho chuki hai, sirf message baaki hai. Ab bhejein?`, okText: `Haan, ${n} ko bhejein` });
  await drop(); if (!yes) return;
  await khSendJobs(d.jobs.map(j => ({ party: khParty(j.pid) || { id: '', name: j.name, phone: j.phone }, ch: j.ch, text: j.text, ids: j.ids, lines: j.lines || undefined, edited: j.edited })), d.title, true);
}
async function khSendJobs(jobs, title = '📨 Messages', auto = false) {
  if (!jobs.length) return; const b = newId('b_'); khPrep.mine.add(b);
  try {
    await khPrep.edit(l => [...l, { b, t: Date.now(), title, jobs: jobs.map(j => ({ pid: j.party.id || '', name: j.party.name, phone: j.party.phone, ch: j.ch, text: j.text, ids: j.ids || [], lines: j.lines ? j.lines.map(khPrepLine) : null, edited: !!j.edited })) }]);
    await khSendList(jobs, title, auto, b);
  } finally { khPrep.edit(l => l.filter(x => x.b !== b)); }
}
async function khSendList(jobs, title, auto, b) {
  const now = Date.now(); const seen = new Set();
  jobs = jobs.filter(j => { const k = j.ch + '|' + (j.party.id || j.party.phone); if (seen.has(k)) return false; seen.add(k); return khHasPhone(j.party.phone); });      // one customer, one message
  const smsAuto = jobs.some(j => j.ch === 'sms') && (await khSmsAllowed()); const waAuto = SendQ.wa();
  jobs.sort((a, c) => (a.ch === 'sms' ? 0 : 1) - (c.ch === 'sms' ? 0 : 1)); const autoJobs = jobs.filter(j => j.ch === 'sms' ? smsAuto : waAuto);
  if (autoJobs.length > 3) toast('Message taiyaar ho rahe hain…', 2500);
  // everybody's page first (one upload), then the texts
  const live = settings.khataLink && Live.on() ? await Live.put(jobs.map(j => j.party).filter(p => p.id), 8000) : new Set();
  const linkOf = async (p, sms) => { const q = khParty(p.id); if (!settings.khataLink || !q) return ''; if (live.has(p.id) || (!Live.can() && q.lid && !khLinkOld(q))) return Live.url(q.lid); return sms && settings.smsShort !== false ? '' : ((await khCheckLinkPage()) ? khLink(q) : ''); };
  const list = [];
  for (const j of jobs) {
    const p = j.party, isAuto = autoJobs.includes(j); const x = { id: newId('q_'), b, pid: p.id, name: p.name, to: p.phone, ch: j.ch, ids: j.ids || [], t: now, title, st: isAuto ? 'wait' : 'todo' }; if (isAuto) x.auto = 1;
    if (j.ch === 'sms' && settings.smsShort !== false && !j.edited && KH.data && khParty(p.id)) x.text = khSmsText(khParty(p.id), j.lines, settings.khataLinkSms !== false ? await linkOf(p, true) : '');
    else { const l = /\{link\}/.test(j.text) ? await linkOf(p, false) : ''; x.text = j.text.split('\n').map(s => /\{link\}/.test(s) ? (l && !(j.ch === 'sms' && settings.khataLinkSms === false) ? s.replace(/\{link\}/g, l) : null) : s).filter(s => s !== null).join('\n'); if (j.ch === 'sms') x.text = smsPlain(x.text); }
    if (isAuto && j.ch === 'wa') { x.body = waBody(khParty(p.id) || p, j.lines); if (settings.waSms !== false && KH.data && khParty(p.id)) x.sms = khSmsText(khParty(p.id), j.lines, await linkOf(p, true)); }
    list.push(x);
  }
  if (list.some(x => x.auto)) { const p = khPlugin(); if (p && p.askNotify) { Lock.trip(); try { await p.askNotify(); } catch (e) {} } }
  await SendQ.add(list);
  khSendSheet({ batch: b, title, auto });
}

/* ---------------- the sheet: how far is it ---------------- */
const SQ_WORD = { wait: '…', busy: '…', hold: 'Ruka hai', sent: '✓ Gaya', done: '✓✓ Pahuncha', open: '✓ Khula', todo: '', skip: 'Chhoda' };
function khSendSheet(o = {}) {
  const B = o.batch ? new Set([o.batch]) : new Set(SendQ.open().map(x => x.b)); const items = () => SendQ.items.filter(x => B.has(x.b) && x.st !== 'skip');
  const prog = el('div', { class: 'kq-prog' }), bar = el('div', { class: 'kq-bar' }, el('i')), list = el('div', { class: 'kq-list' }), msg = el('p', { class: 'msg' }), warn = el('div', {}), foot = el('div', { class: 'sheet-actions' });
  let paused = false, waiting = null, nextT = null, closed = false;
  const manual = () => items().filter(x => !x.auto && !SQ_FINAL.has(x.st));
  const openOne = async x => {
    if (x.busy) return; x.busy = true; clearTimeout(nextT); draw();
    const img = x.ch === 'wa' && settings.khataCard !== false && KH.data && khParty(x.pid) ? khPayCardB64(khParty(x.pid), x.ids) : '';   // amount + QR picture with the message
    let r; try { r = x.ch === 'sms' ? await khSmsOpen(x.to, x.text) : await khWa(x.to, x.text, img); } catch (e) { r = { ok: false, why: 'Nahi khula' }; }
    delete x.busy; x.st = r.ok ? 'open' : 'fail'; x.why = r.why || ''; x.t = Date.now(); if (r.ok) waiting = x;
    if (x.ids && x.ids.length && KH.data) { khLogMsg(x.ids, x.ch, r.ok); khSave(); }
    await SendQ.save(); SendQ.pill(); draw();
  };
  const row = x => el('div', { class: 'kq-row ' + (x.st === 'sent' || x.st === 'done' ? 'sent' : x.st === 'open' ? 'opened' : x.st) },
    el('span', { class: 'kq-ch', text: x.ch === 'sms' ? '✉️' : '💬' }),
    el('div', { class: 'kq-main' }, el('b', { text: x.name }), el('span', { text: (x.ch === 'sms' ? 'SMS' : 'WhatsApp') + ' · ' + (x.to || '') + (x.st === 'fail' && x.why ? ' · ' + x.why : '') })),
    x.st === 'fail' ? el('span', { class: 'kq-st', text: '✗ Fail' }) : SQ_WORD[x.st] ? el('span', { class: 'kq-st', text: SQ_WORD[x.st] }) : null,
    !x.auto || x.st === 'fail' ? el('button', { class: 'kq-btn', text: x.st === 'open' ? 'Dobara' : x.st === 'fail' ? 'Dobara' : 'Bhejo', disabled: !!x.busy, onclick: () => { paused = true; if (x.auto) SendQ.again([x.id]).then(draw); else openOne(x); } }) : null);
  function draw() {
    if (closed) return; const L = items(); const auto = L.filter(x => x.auto), man = L.filter(x => !x.auto);
    const a1 = auto.filter(x => ['sent', 'done'].includes(x.st)).length, a2 = auto.filter(x => x.st === 'done').length, af = auto.filter(x => x.st === 'fail').length, left = auto.filter(x => x.st === 'wait' || x.st === 'busy').length, held = auto.filter(x => x.st === 'hold' || (x.st === 'wait' && SendQ.paused));
    const m1 = man.filter(x => x.st === 'open').length, mf = man.filter(x => x.st === 'fail').length;
    prog.textContent = [auto.length ? `${a1}/${auto.length} apne aap gaye` + (a2 ? ` · ${a2} pahunche` : '') : '', man.length ? `${man.every(x => x.ch === 'wa') ? 'WhatsApp' : man.every(x => x.ch === 'sms') ? 'SMS app' : 'Message'} ${m1}/${man.length} khule` : '', af + mf ? `${af + mf} fail` : ''].filter(Boolean).join(' · ');
    bar.firstChild.style.width = (L.length ? Math.round(100 * L.filter(x => SQ_FINAL.has(x.st)).length / L.length) : 0) + '%';
    msg.textContent = held.length ? 'Ye message abhi ruke hue hain – aap batayein.' : left ? 'Phone khud bhej raha hai – aap doosra kaam kar sakte hain. Bas app ko recent list se swipe karke na hatayein (hat gayi to kholte hi baaki chale jaayenge).' : man.some(x => !SQ_FINAL.has(x.st)) ? 'Message likha hua khulega – Send dabakar wapas aayein, agla apne aap khulega.' : L.length ? 'Sab nipat gaya.' : 'Abhi koi message nahi.';
    warn.replaceChildren(held.length ? el('div', { class: 'kp-warn' }, el('b', { text: '⚠ Ruk gaya' }), el('span', { text: SendQ.paused || 'Ye pehle roke gaye the' }), el('div', { class: 'chips' }, el('button', { class: 'chip active', id: 'sqGo', text: `▶ Baaki ${held.length} bhejein`, onclick: () => SendQ.go(held.map(x => x.id)) }), el('button', { class: 'chip', id: 'sqDrop', text: 'Baaki ko chhod dein', onclick: () => SendQ.drop(held.map(x => x.id)).then(draw) }))) : '');
    const order = { fail: 0, busy: 1, hold: 2, wait: 2, todo: 2, open: 3, sent: 4, done: 5 }, ord = x => x.st in order ? order[x.st] : 9;
    list.replaceChildren(...L.slice().sort((a, c) => ord(a) - ord(c)).slice(0, 200).map(row));
    const next = manual()[0], fails = L.filter(x => x.st === 'fail');
    foot.replaceChildren(el('button', { class: 'btn cancel', id: 'sqClose', text: left ? 'Theek hai' : 'Band karein', onclick: () => Sheet.close() }), ...[
      left && SendQ.running && !SendQ.paused ? el('button', { class: 'btn cancel', id: 'sqStop', text: '✋ Roko', onclick: () => SendQ.stop() }) : null,
      next ? el('button', { class: 'btn ok', id: 'sqNext', text: `▶ Agla bhejo (${manual().length} baaki)`, onclick: () => { paused = false; openOne(next); } }) : fails.length ? el('button', { class: 'btn ok', id: 'sqAgain', text: `↻ Fail wale dobara (${fails.length})`, onclick: () => { paused = false; SendQ.again(fails.map(x => x.id)).then(draw); } }) : null].filter(Boolean));
  }
  // back from WhatsApp → the next chat opens by itself (can be stopped)
  const onBack = () => {
    if (document.visibilityState !== 'visible') return; SendQ.sync(); if (!waiting) return; waiting = null; draw();
    const next = manual()[0]; if (paused || !next) return;
    toast(`Agla: ${next.name} – khul raha hai…`, 1200, { label: 'Ruko', run: () => { paused = true; clearTimeout(nextT); } });
    clearTimeout(nextT); nextT = setTimeout(() => { if (!paused && !closed) openOne(next); }, 650);
  };
  document.addEventListener('visibilitychange', onBack); SendQ.onChange = draw;
  const split = khPlugin() && items().some(x => !x.auto && x.ch === 'wa') && items().length > 2 ? el('label', { class: 'kq-split' }, (() => { const c = el('input', { type: 'checkbox' }); c.checked = !!settings.waSplit; c.addEventListener('change', () => setSetting('waSplit', c.checked)); return c; })(), el('span', {}, 'Aadhi screen mein kholein (tez)', el('small', { text: 'Ek taraf WhatsApp, ek taraf ye list – wapas aane ki zaroorat nahi. Har phone mein nahi chalta.' }))) : null;
  Sheet.show(el('div', { class: 'kq' }, el('h3', { text: o.title || '📨 Messages' }), msg, prog, bar, warn, split, list, foot), () => { closed = true; clearTimeout(nextT); SendQ.onChange = null; document.removeEventListener('visibilitychange', onBack); });
  draw(); SendQ.sync();
  if (o.auto && manual().length) { const first = manual()[0]; nextT = setTimeout(() => { if (!paused && !closed) openOne(first); }, items().some(x => x.auto) ? 900 : 50); }      // the user already chose "send" – open the first chat straight away
}
async function khSmsOpen(phone, text) { Lock.trip(); openLink('sms:' + String(phone || '').replace(/[^\d+]/g, '') + '?body=' + encodeURIComponent(text)); return { ok: true, opened: true }; }

/* ---------------- record: who got what ---------------- */
function khRenderSent(body) {
  const wrap = el('div', { class: 'kk' }); const L = SendQ.items.filter(x => x.st !== 'skip'); const B = new Map(); for (const x of L) { let a = B.get(x.b); if (!a) B.set(x.b, a = []); a.push(x); }
  const list = [...B.values()].sort((a, b) => b[0].t - a[0].t).slice(0, 80);
  wrap.append(el('p', { class: 'kk-note', text: `Kis grahak ko message gaya, kisko nahi (pichhle 45 din). Aaj ${SendQ.today} SMS gaye.` }));
  if (!list.length) wrap.append(el('div', { class: 'kk-empty', text: 'Abhi koi message nahi bheja gaya.' }));
  for (const a of list) {
    const n = st => a.filter(x => st.includes(x.st)).length; const f = n(['fail']), w = n(['wait', 'busy', 'hold', 'todo']); const t = new Date(Math.min(...a.map(x => x.t))).toISOString();
    wrap.append(el('button', { class: 'kk-row', onclick: () => khSendSheet({ batch: a[0].b, title: a[0].title }) }, el('span', { class: 'kk-av cus', text: String(a.length) }),
      el('span', { class: 'mid' }, el('b', { text: a.length === 1 ? a[0].name : `${a.length} logon ko` }), el('span', { text: `${khDayHead(khISODay(new Date(t)))} · ${khTime(t)}` })),
      el('span', { class: 'kk-amt ' + (f ? 'get' : w ? '' : 'give') }, el('b', { text: f ? `${f} fail` : w ? `${w} baaki` : '✓ Sab gaye' }), el('span', { text: [n(['done']) ? n(['done']) + ' pahunche' : '', n(['sent']) ? n(['sent']) + ' gaye' : '', n(['open']) ? n(['open']) + ' khule' : ''].filter(Boolean).join(' · ') }))));
  }
  body.replaceChildren(wrap);
}

/* =====================================================================
   WhatsApp by itself – only through Meta's official WhatsApp Business Platform (Cloud API).
   The access token is kept by Android (encrypted with the phone's key store); this page never gets it back.
   ===================================================================== */
const WA_VER = 'v23.0', WA_TPL = { hisaab: 'khata_hisaab_1', yaad: 'khata_yaad_1' };
const waClean = s => String(s || '').replace(/[\n\t\r]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 700) || '-';                  // Meta refuses new lines and tabs inside a value
function waBody(p, lines) {
  const bal = khBalance(p.id), L = lines || []; const txt = t => ({ type: 'text', text: waClean(t) });
  const ent = L.length ? L.slice(0, 6).map(x => `${khShortDate(x.date)} ${x.reasonName} ${x.flip ? '−' : ''}${khMoney(x.amount)}${x.kind === 'change' ? ' (badla)' : x.kind === 'remove' ? ' (cancel)' : ''}`).join(', ') + (L.length > 6 ? ` +${L.length - 6} aur` : '') : '';
  const balT = Math.abs(bal) < 0.5 ? 'Hisaab barabar' : bal > 0 ? `${khMoney(bal)} baaki` : `${khMoney(bal)} aapke jama`;
  const body = ent ? [txt(p.name), txt(ent), txt(balT), txt(settings.khataShop || APP.name)] : [txt(p.name), txt(balT), txt(settings.khataShop || APP.name)];
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: khPhone(p.phone), type: 'template', template: { name: ent ? WA_TPL.hisaab : WA_TPL.yaad, language: { code: 'hi' }, components: [{ type: 'body', parameters: body }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: p.lid || 'x' }] }] } };
}
const waTemplates = () => { const btn = { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Hisaab / Pay karein', url: khLinkBase() + '?s={{1}}', example: [khLinkBase() + '?s=abcdefghjk2345'] }] };
  return [{ name: WA_TPL.hisaab, language: 'hi', category: 'UTILITY', components: [{ type: 'BODY', text: 'Namaste {{1}} ji,\nAapke khate mein nayi entry hui hai: {{2}}\nAb kul hisaab: {{3}}\n\nPoora hisaab dekhne ya payment karne ke liye neeche ka button dabayein. Ye message {{4}} ki taraf se hai.', example: { body_text: [['Gopi Kumar', '26 Dec Udhaar ₹850', '₹4,350 baaki', 'Sharma Kirana']] } }, btn] },
    { name: WA_TPL.yaad, language: 'hi', category: 'UTILITY', components: [{ type: 'BODY', text: 'Namaste {{1}} ji,\nAapke khate ka hisaab: {{2}}\n\nPoora hisaab dekhne ya payment karne ke liye neeche ka button dabayein. Ye message {{3}} ki taraf se hai.', example: { body_text: [['Gopi Kumar', '₹4,350 baaki', 'Sharma Kirana']] } }, btn] }]; };
async function waCall(method, path, body) {
  const p = khPlugin(); if (!p || !p.waCall) throw new Error('Ye phone app mein hi chalta hai');
  const r = await p.waCall({ method, path, body: body || null }); let j = {}; try { j = JSON.parse(r.body || '{}'); } catch (e) {}
  if (r.status >= 400 || j.error) { const e = j.error || {}; throw new Error(waWhy(+e.code || r.status, (e.error_user_msg || e.message || '') + (e.error_data && e.error_data.details ? ' – ' + e.error_data.details : ''))); } return j;
}
function waWhy(code, msg) {
  const T = { 190: 'Token purana ho gaya ya galat hai – naya token daalein', 10: 'Token ko WhatsApp ki permission nahi hai', 200: 'Token ko WhatsApp ki permission nahi hai', 100: 'Phone number ID / account ID galat hai', 131030: 'Test number hai – sirf Meta mein jode gaye number par jaata hai', 131042: 'Meta account mein payment method jodna baaki hai', 131026: 'Is number par WhatsApp nahi hai', 132000: 'Template ke khaane alag hain – "Template banayein" dobara dabayein', 132001: 'Template abhi bana / pass nahi hua', 133010: 'Number abhi register nahi hua', 130429: 'Bahut tez bheja – thoda rukein', 131048: 'WhatsApp ne kuch der ke liye roka hai', 131056: 'Isi number par bahut jaldi-jaldi bheja' };
  return (T[code] || msg || 'Nahi hua') + (T[code] ? '' : ` (${code})`);
}
function renderWaPage(body) {
  const wrap = el('div', { class: 'w-page' }); const act = (ic, label, sub, run, id, cls) => el('button', { class: 'p-item' + (cls ? ' ' + cls : ''), id, onclick: run }, pIcon(ic), el('span', { class: 'p-txt' }, label, sub ? el('span', { class: 'p-sub', text: sub }) : null));
  const inp = (label, sub, ph, id, type) => { const i = el('input', { type: type || 'text', class: 'p-input', placeholder: ph, id, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }); wrap.append(el('div', { class: 'p-item col', style: 'cursor:default' }, el('div', { class: 'p-row' }, pIcon('settings'), el('span', { class: 'p-txt' }, label, el('span', { class: 'p-sub', text: sub }))), i)); return i; };
  wrap.append(el('div', { class: 'p-note', text: settings.waOn ? '✓ Chalu hai – publish aur reminder ke WhatsApp ab ek click mein sabko apne aap jaate hain.' : 'WhatsApp aam app se apne aap message bhejna mana karta hai (number band ho sakta hai). Ek click mein sabko bhejne ka sahi raasta Meta ka official "WhatsApp Business Platform" hai:\n\n• Ek alag number chahiye jo WhatsApp par na ho (nayi SIM)\n• Meta (Facebook) business account aur payment method\n• India mein ek hisaab wale message ka kharcha lagbhag 12-14 paise\n• Shuru mein roz kai sau logon tak – aapke liye kaafi\n\nJis number par WhatsApp nahi hai wahan message nahi pahunchta – aise grahak ko SMS chunein.\n\nTab tak: SMS ek click mein sabko jaata hai, WhatsApp mein har chat apne aap khulti hai aur aap Send dabate hain.' }));
  if (!khPlugin()) wrap.append(el('div', { class: 'p-note err', text: 'Ye sirf phone app mein set hota hai.' }));
  if (!Live.can()) wrap.append(el('div', { class: 'p-note err', text: 'Pehle Settings → Team mein team banayein (akele hon tab bhi) – message ka "Hisaab / Pay karein" button grahak ka taaza hisaab wahin se kholta hai.' }));
  wrap.append(el('div', { class: 'p-section', text: 'Meta se mili jaankari' }));
  const a = inp('Phone number ID', 'Meta → WhatsApp → API Setup mein', 'jaise 1065432…', 'waPhone'), c = inp('WhatsApp Business Account ID', 'Wahin par', 'jaise 1023456…', 'waAcc'), t = inp('Access token', 'System user ka permanent token – phone mein tala laga kar rakha jaata hai, dobara dikhaya nahi jaata', settings.waOn ? '•••••••• (badalna ho to naya daalein)' : 'EAAG…', 'waTok', 'password');
  const p = khPlugin(); if (p && p.waInfo) p.waInfo().then(i => { if (i) { a.value = i.phoneId || ''; c.value = i.wabaId || ''; } }).catch(() => {});
  const say = el('div', { class: 'p-note', style: 'display:none' }); const tell = (ok, m) => { say.style.display = ''; say.className = 'p-note ' + (ok ? 'ok' : 'err'); say.textContent = m; };
  wrap.append(act('save', 'Save aur jaanch karein', 'Number aur token sahi hain ya nahi', async () => {
    const ph = a.value.replace(/\D/g, ''), ac = c.value.replace(/\D/g, ''); if (!ph || !ac) { tell(false, 'Dono ID daalein'); return; } if (!p) return;
    try { await p.waSet({ phoneId: ph, wabaId: ac, token: t.value.trim() }); t.value = ''; const r = await waCall('GET', `${WA_VER}/${ph}?fields=display_phone_number,verified_name,quality_rating`); setSetting('waOn', true); tell(true, `✓ Jud gaya: ${r.verified_name || ''} ${r.display_phone_number || ''}`); }
    catch (e) { setSetting('waOn', false); tell(false, '✗ ' + (e.message || e)); }
  }, 'waSave'));
  wrap.append(act('publish', 'Message ke template banayein', 'Ek baar – Meta inhe dekh kar pass karta hai (aam taur par kuch minute)', async () => {
    const out = []; for (const x of waTemplates()) { try { const r = await waCall('POST', `${WA_VER}/${c.value.replace(/\D/g, '')}/message_templates`, x); out.push(`✓ ${x.name}: ${r.status || 'bheja'}`); } catch (e) { out.push(`✗ ${x.name}: ${e.message}`); } } tell(!out.some(o => o[0] === '✗'), out.join('\n'));
  }, 'waTpl'));
  wrap.append(act('info', 'Template pass hue ya nahi', '', async () => { try { const r = await waCall('GET', `${WA_VER}/${c.value.replace(/\D/g, '')}/message_templates?fields=name,status&limit=50`); const L = (r.data || []).filter(x => Object.values(WA_TPL).includes(x.name)); tell(L.length > 0 && L.every(x => x.status === 'APPROVED'), L.length ? L.map(x => `${x.name}: ${{ APPROVED: '✓ pass', PENDING: 'jaanch mein', REJECTED: '✗ mana' }[x.status] || x.status}`).join('\n') : 'Abhi koi template nahi – pehle "Template banayein"'); } catch (e) { tell(false, '✗ ' + e.message); } }, 'waTplSt'));
  wrap.append(act('send', 'Mujhe test message bhejein', settings.khataShopPhone ? 'Aapke number par: ' + settings.khataShopPhone : 'Pehle Settings → Khata book mein apna number daalein', async () => { if (!khHasPhone(settings.khataShopPhone)) { toast('Pehle apna mobile number daalein'); return; } try { await waCall('POST', `${WA_VER}/${a.value.replace(/\D/g, '')}/messages`, Object.assign(waBody({ id: '_t', name: 'Test', phone: settings.khataShopPhone, lid: 'test' }, [{ date: khToday(), reasonName: 'Test entry', amount: 1 }]))); tell(true, '✓ Bhej diya – WhatsApp dekhein'); } catch (e) { tell(false, '✗ ' + e.message); } }, 'waTest'));
  wrap.append(say); if (settings.waOn) wrap.append(act('close', 'Band karein aur token mita dein', '', async () => { try { if (p) await p.waClear(); } catch (e) {} setSetting('waOn', false); refreshOpenPage(); toast('WhatsApp auto band'); }, 'waOff', 'danger'));
  body.replaceChildren(wrap);
}
