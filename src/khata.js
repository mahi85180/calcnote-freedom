/* =====================================================================
   KHATA BOOK – party accounts that fill themselves from the notes.
   A line like "gopi 12+7" (in a tab with khata on) becomes a DRAFT entry
   for Gopi's khata. Nothing is posted or sent until "Publish" is pressed;
   then the changes since the last publish go into the khata and the
   messages (SMS / WhatsApp) are sent.
   Sign rule (like Khatabook): balance > 0 → you will GET (red),
   balance < 0 → you have to GIVE (green).
   ===================================================================== */
const KH_DEFAULT_REASONS = [
  { id: 'udhaar', name: 'Udhaar', effect: 'gave', color: 'red' },
  { id: 'jama', name: 'Jama', effect: 'got', color: 'green' },
  { id: 'nagad', name: 'Nagad', effect: 'none', color: 'blue' },
  { id: 'cashsale', name: 'Cash sale', effect: 'none', color: 'teal' },
  { id: 'kharcha', name: 'Kharcha', effect: 'none', color: 'orange' }
];
const KH_COLORS = { red: '#C62828', green: '#1B7F4B', blue: '#1565C0', teal: '#00796B', orange: '#E65100', purple: '#6A1B9A', pink: '#AD1457', grey: '#616161', brown: '#6D4C41' };
const KH_EFFECTS = { gave: 'Baaki badhe (aapne diye)', got: 'Baaki ghate (aapko mile)', none: 'Sirf record (baaki par asar nahi)' };
const KH_LANG = {
  hinglish: {
    tpl: 'Namaste {naam} ji,\n{entries}\n{baaki}\n{upi}\n💳 Pay karein + poora hisaab: {link}\n– {dukaan}',
    get: 'Aapka baaki: {amt}', give: 'Humein aapko dene hain: {amt}', clear: 'Hisaab barabar ✓',
    changed: 'badla', removed: 'cancel', remind: 'Namaste {naam} ji,\n{baaki}\nKripya jaldi jama karein 🙏\n{upi}\n💳 Pay karein + poora hisaab: {link}\n– {dukaan}'
  },
  hindi: {
    tpl: 'नमस्ते {naam} जी,\n{entries}\n{baaki}\n{upi}\n💳 पेमेंट करें + पूरा हिसाब: {link}\n– {dukaan}',
    get: 'आपका बाकी: {amt}', give: 'हमें आपको देने हैं: {amt}', clear: 'हिसाब बराबर ✓',
    changed: 'बदला', removed: 'रद्द', remind: 'नमस्ते {naam} जी,\n{baaki}\nकृपया जल्द जमा करें 🙏\n{upi}\n💳 पेमेंट करें + पूरा हिसाब: {link}\n– {dukaan}'
  },
  english: {
    tpl: 'Hello {naam},\n{entries}\n{baaki}\n{upi}\n💳 Pay now + full statement: {link}\n– {dukaan}',
    get: 'Your balance: {amt}', give: 'We owe you: {amt}', clear: 'All settled ✓',
    changed: 'changed', removed: 'cancelled', remind: 'Hello {naam},\n{baaki}\nPlease pay at the earliest 🙏\n{upi}\n💳 Pay now + full statement: {link}\n– {dukaan}'
  }
};

const KH = { data: null, loading: null, ver: 0, maps: null, mapsVer: -1, calcCache: new Map(), last: null, countT: null };

/* ---------------- storage ---------------- */
function khNormalize(d) {
  d = d && typeof d === 'object' ? d : {};
  const reasons = Array.isArray(d.reasons) && d.reasons.length ? d.reasons.filter(r => r && r.id && r.name) : [];
  return {
    v: 1,
    parties: Array.isArray(d.parties) ? d.parties.filter(p => p && p.id && p.name) : [],
    entries: Array.isArray(d.entries) ? d.entries.filter(e => e && e.id && e.partyId) : [],
    reasons: reasons.length ? reasons : JSON.parse(JSON.stringify(KH_DEFAULT_REASONS)),
    ignore: Array.isArray(d.ignore) ? d.ignore.filter(Boolean) : [], ignoreAt: +d.ignoreAt || 0,
    pub: d.pub && typeof d.pub === 'object' ? d.pub : {},
    lastPub: d.lastPub && Array.isArray(d.lastPub.ops) ? d.lastPub : null,
    bin: Array.isArray(d.bin) ? d.bin.filter(b => b && b.p && b.p.id && b.p.name).slice(0, 300) : [],      // deleted khate (can be brought back)
    okDup: Array.isArray(d.okDup) ? d.okDup : [],
    resetAt: typeof d.resetAt === 'string' ? d.resetAt : ''
  };
}
function khLoad() {
  if (KH.data) return Promise.resolve(KH.data);
  if (!KH.loading) KH.loading = Store.get('khata').then(d => { KH.data = khNormalize(d); KH.ver++; KH.saved = KH.data.entries.length; return KH.data; })
    .catch(e => { KH.loading = null; throw e; });                    // could not read ≠ empty: going on with an empty khata would wipe the real one at the next save
  return KH.loading;
}
let khSaving = Promise.resolve();
function khSave() {
  if (!KH.data) return Promise.resolve();                            // never loaded → nothing to save
  KH.ver++;
  const snap = KH.data, n = snap.entries.length, was = KH.saved || 0; KH.saved = n;
  khSaving = khSaving.then(async () => {
    if (was >= 20 && n < was / 2) { try { const old = await Store.get('khata'); if (old) await KhSnap.put(old, 'bahut si entry ek saath hati'); } catch (e) { console.error(e); } }   // a big drop: keep the state from before
    await Store.set('khata', snap);
  }).catch(e => { console.error(e); toast('Khata save nahi hua – dobara koshish karein'); });
  khAfterChange(); if (typeof teamKhChanged === 'function') teamKhChanged();
  return khSaving;
}
/* a deleted khata is kept for a while (name, number, old balance) */
function khBin(p, at) { const D = KH.data; D.bin = [{ p: JSON.parse(JSON.stringify(p)), at: at || Date.now() }, ...(D.bin || []).filter(b => b.p.id !== p.id)].slice(0, 300); }
/* money without a name must not exist: entries whose khata is missing get it back (from the bin, or as "Bina naam") */
function khAdopt() {
  const D = KH.data, have = new Set(D.parties.map(p => p.id)), lost = new Map(); for (const e of D.entries) if (!e.deleted && !have.has(e.partyId)) { let a = lost.get(e.partyId); if (!a) lost.set(e.partyId, a = []); a.push(e); }
  for (const [id, list] of lost) { const b = (D.bin || []).find(x => x.p.id === id), now = new Date().toISOString(); const nm = list.map(e => e.delParty).find(Boolean); D.parties.push(b ? Object.assign(JSON.parse(JSON.stringify(b.p)), { updatedAt: now }) : { id, name: nm || `Bina naam ${id.slice(-3).toUpperCase()}`, phone: '', type: 'customer', aliases: [], opening: 0, channel: '', note: 'Is khate ka naam nahi mila – sahi naam likhein', createdAt: now, updatedAt: now }); if (b) D.bin = D.bin.filter(x => x !== b); }
  if (lost.size) KH.ver++; return lost.size;
}
function khSetIgnore(list) { KH.data.ignore = [...new Set(list)]; KH.data.ignoreAt = Date.now(); }
/* copies of the whole khata inside this phone: one for each of the last 7 days + before every risky step.
   (Khata ⋮ → "Purani copy se wapas") – never on a worker's phone. */
const KhSnap = {
  async list() { return (await Store.get('khata_snaps')) || []; },
  /* packed: about a tenth of the size */
  async pack(data) { const js = JSON.stringify(data); try { return { z: new Uint8Array(await new Response(new Blob([js]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()) }; } catch (e) { return JSON.parse(js); } },
  async get(id) { const v = await Store.get(id); if (!v || !v.z) return v; return JSON.parse(await new Response(new Blob([v.z]).stream().pipeThrough(new DecompressionStream('gzip'))).text()); },
  async put(data, why) {
    if (!data || !(data.entries || []).length && !(data.parties || []).length) return null;
    if (typeof teamWorker === 'function' && teamWorker()) return null;
    const id = 'khsnap_' + Date.now().toString(36); const list = await this.list();
    let due = 0; const bal = new Map(); for (const p of data.parties || []) bal.set(p.id, +p.opening || 0);
    let n = 0; for (const e of data.entries || []) if (!e.deleted) { n++; if (bal.has(e.partyId)) bal.set(e.partyId, bal.get(e.partyId) + (e.effect === 'gave' ? e.amount : e.effect === 'got' ? -e.amount : 0)); }
    for (const b of bal.values()) if (b > 0.5) due += b;
    await Store.set(id, await this.pack(data));
    list.unshift({ id, at: new Date().toISOString(), why: why || '', n, p: (data.parties || []).length, due: khRound(due) });
    const keep = [], days = new Set(); let ev = 0;
    for (const x of list) { const day = khISODay(new Date(x.at)); if (x.why === 'roz') { if (days.size < 7 && !days.has(day)) { days.add(day); keep.push(x); } } else if (ev++ < 8) keep.push(x); }
    for (const x of list) if (!keep.includes(x)) await Store.remove(x.id);
    await Store.set('khata_snaps', keep); return id;
  },
  async daily() { if (!KH.data || (typeof teamWorker === 'function' && teamWorker())) return; const today = khToday(); if (LS.get('cnf_snapday', '') === today) return; LS.set('cnf_snapday', today); await this.put(KH.data, 'roz'); },
  async wipe() { for (const x of await this.list()) await Store.remove(x.id); await Store.remove('khata_snaps'); }
};
function khAfterChange() { if (typeof render === 'function' && state.fileId) queueRender(); khScheduleCount(); refreshKhataPages(); Live.touch(); }
function refreshKhataPages() { $$('#pages .page.kpage').forEach(pg => renderPage(pg, pg.dataset.page, true)); }

/* ---------------- small helpers ---------------- */
const khRound = v => Math.round((+v + Number.EPSILON) * 100) / 100;
const khMoney = v => '₹' + fmtNum(khRound(Math.abs(v)));
const khNorm = s => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const khToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const khISODay = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const khDate = iso => { const [y, m, d] = String(iso || '').split('-').map(Number); return y ? new Date(y, (m || 1) - 1, d || 1) : new Date(); };
const khShortDate = iso => { const d = khDate(iso); return `${pad2(d.getDate())} ${MONTHS[d.getMonth()]}`; };
const khLongDate = iso => { const d = khDate(iso); return `${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
function khDayHead(iso) {
  const t = khToday(); const y = new Date(); y.setDate(y.getDate() - 1);
  return khLongDate(iso) + (iso === t ? ' · Aaj' : iso === khISODay(y) ? ' · Kal' : '');
}
function khAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'abhi';
  if (s < 3600) return Math.floor(s / 60) + ' min pehle';
  if (s < 86400) return Math.floor(s / 3600) + ' ghante pehle';
  if (s < 86400 * 30) return Math.floor(s / 86400) + ' din pehle';
  return khLongDate(String(iso).slice(0, 10));
}
const khTime = iso => { if (!iso) return ''; const d = new Date(iso); let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad2(d.getMinutes())} ${ap}`; };
function khInitials(name) { const w = String(name || '?').trim().split(/\s+/).filter(Boolean); return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); }
function khPhone(p) {                                             // for WhatsApp: country code, digits only
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '0') d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d;
}
const khHasPhone = p => String(p || '').replace(/\D/g, '').length >= 10;
function khLev(a, b) {                                            // edit distance, small strings only
  if (Math.abs(a.length - b.length) > 2) return 9;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const tmp = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)); diag = tmp; }
  }
  return prev[b.length];
}

/* ---------------- parties & entries ---------------- */
function khMaps() {
  if (KH.maps && KH.mapsVer === KH.ver) return KH.maps;
  const D = KH.data || khNormalize(null);
  const names = new Map(), byId = new Map(), bal = new Map(), byFile = new Map(), last = new Map(), reasons = new Map(), byParty = new Map(), twins = [];
  for (const r of D.reasons) reasons.set(r.id, r);
  for (const p of D.parties) { byId.set(p.id, p); bal.set(p.id, khRound(+p.opening || 0)); last.set(p.id, p.updatedAt || p.createdAt || ''); byParty.set(p.id, []); }
  // two khate with one name (made on two phones): the older one wins, on every phone the same
  const old1st = D.parties.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
  for (const p of old1st) { const k = khNorm(p.name); if (!k) continue; if (names.has(k)) twins.push([names.get(k), p]); else names.set(k, p); }
  for (const p of old1st) for (const n of p.aliases || []) { const k = khNorm(n); if (k && !names.has(k)) names.set(k, p); }
  const tomb = new Map();                                           // note entries deleted in the khata: their note line must not come back as new
  for (const e of D.entries) {
    if (e.deleted) { if (e.src && e.src.lock === 'del' && e.src.fileId && !e.src.detached) { let a = tomb.get(e.src.fileId); if (!a) tomb.set(e.src.fileId, a = []); a.push(e); } continue; }
    if (e.effect === 'gave') bal.set(e.partyId, khRound((bal.get(e.partyId) || 0) + e.amount));
    else if (e.effect === 'got') bal.set(e.partyId, khRound((bal.get(e.partyId) || 0) - e.amount));
    const t = e.updatedAt || e.createdAt || ''; if (t > (last.get(e.partyId) || '')) last.set(e.partyId, t);
    const bp = byParty.get(e.partyId); if (bp) bp.push(e);
    if (e.src && e.src.fileId && !e.src.detached) { let a = byFile.get(e.src.fileId); if (!a) byFile.set(e.src.fileId, a = []); a.push(e); }
  }
  KH.maps = { names, byId, bal, byFile, tomb, last, reasons, byParty, twins }; KH.mapsVer = KH.ver;
  return KH.maps;
}
const khParty = id => khMaps().byId.get(id) || null;
const khBalance = id => khMaps().bal.get(id) || 0;
const khReason = id => khMaps().reasons.get(id) || null;
function khReasonOf(e) { const r = khReason(e.reason); return { name: r ? r.name : (e.reasonName || 'Entry'), color: KH_COLORS[(r && r.color) || ''] || '#616161' }; }
function khResolve(name) { const m = khMatch(name); return m && m.party; }
/* "gopi" → sure.  "gopi maal" → Gopi + the word "maal".  "ram kumar" with only a khata "Ram" → Ram? – that could be
   somebody else, so the extra word is reported and the line is not posted before the owner says so. */
function khMatch(name) {
  const k = khNorm(name); if (!k) return null;
  const m = khMaps().names; const hit = m.get(k); if (hit) return { party: hit, rest: '' };
  const w = k.split(' ');
  for (let n = w.length - 1; n >= 1; n--) { const p = m.get(w.slice(0, n).join(' ')); if (p) return { party: p, rest: w.slice(n).join(' ') }; }
  return null;
}
const KH_MODES = [[/(?:^|\s)(?:upi|gpay|g\s?pay|google\s?pay|phone\s?pe|phonepe|paytm|bhim|online|qr|neft|imps|rtgs|bank|cheque|check|chq|transfer)(?=\s|$|[,.)])/i, 'upi'], [/(?:^|\s)(?:cash|naqad|nakad)(?=\s|$|[,.)])/i, 'cash']];
const khModeOf = text => { for (const [re, m] of KH_MODES) if (re.test(text)) return m; return ''; };
const KH_FILLER = new Set('ka ke ki ko se ne me mein par pe wala wale wali ji bhai bhaiya sahab saab sir madam aur and or the of for to in on at by with paid pay payment diya diye di liya liye li mila mile mili gaya gayi hua hui aaj kal subah shaam abhi purana purane baki baaki total udhaar udhar jama wapas return cash upi gpay phonepe paytm online bank cheque check transfer neft imps kg kilo gm gram ltr litre liter pcs pc piece pieces nag dozen darjan box peti bori bag packet pkt crate katta qtl quintal ton meter mtr feet ft no number num rs inr rupaye rupees rate per advance adv'.split(' '));
/* words that followed a customer's name in lines published before: with two different customers it is a goods word
   ("machhli"), with this customer it was accepted once already */
function khKnownWords() {
  if (KH.words && KH.words.ver === KH.ver) return KH.words;
  const by = new Map(), pair = new Set();
  for (const e of KH.data ? KH.data.entries : []) {
    if (e.deleted || !e.src || !e.src.line) continue; const p = khMaps().byId.get(e.partyId); if (!p) continue;      // (taken back = it was wrong, that confirms nothing)
    const head = khNorm(String(e.src.line).replace(/#[^\s#]+/g, ' ').split(/[\d₹=:]/)[0]); if (!head) continue;
    const nm = [p.name, ...(p.aliases || [])].map(khNorm).filter(n => head.startsWith(n + ' ')).sort((a, b) => b.length - a.length)[0]; if (!nm) continue;
    for (const w of head.slice(nm.length + 1).split(' ')) { let set = by.get(w); if (!set) by.set(w, set = new Set()); set.add(p.id); pair.add(p.id + '|' + w); }
  }
  return KH.words = { ver: KH.ver, any: new Set([...by].filter(x => x[1].size >= 2).map(x => x[0])), pair };
}
/* the part of "rest" that nobody has explained yet ('' = fine) */
function khStranger(party, rest) {
  if (!rest) return ''; const K = khKnownWords(); const rs = new Set((KH.data ? KH.data.reasons : []).flatMap(r => khNorm(r.name).split(' ')));
  return rest.split(' ').filter(w => !KH_FILLER.has(w) && !rs.has(w) && !/^\p{N}+$/u.test(w) && !K.any.has(w) && !K.pair.has(party.id + '|' + w)).join(' ');
}
/* khata names that contain a number – the calculator must know them ("Flat 302 Sharma 500" is ₹500, not ₹302) */
function khDigitNames() {
  if (!KH.data) return undefined; if (KH.digit && KH.digit.ver === KH.ver) return KH.digit.list;
  const list = []; for (const p of KH.data.parties) for (const n of [p.name, ...(p.aliases || [])]) if (/\d/.test(n)) list.push(String(n).trim().replace(/\s+/g, ' ').toLowerCase());
  list.sort((a, b) => b.length - a.length); const same = KH.digit && JSON.stringify(KH.digit.list || []) === JSON.stringify(list);
  KH.digit = { ver: KH.ver, list: same ? KH.digit.list : (list.length ? list : undefined) }; return KH.digit.list;
}
/* more than one separate number in a line ("gopi 500 26/12", "gopi 2 kg 100"): which one is the money? */
function khNumbers(raw, party) {
  let t = String(raw).slice(0, 400).replace(/(^|\s)\/\/.*$/, '').replace(/(^|\s)#[^\s#\d][^\s#]*/g, '$1').replace(/\s+/g, ' ').trim();
  if (party) for (const n of [party.name, ...(party.aliases || [])].sort((a, b) => b.length - a.length)) if (/\d/.test(n) && t.toLowerCase().startsWith(String(n).toLowerCase())) { t = t.slice(n.length); break; }
  return (t.match(/[-(]*\.?\d[\d.,+\-*\/^%()×÷−–\s]*(?:\s*[xX]\s*[\d(][\d.,+\-*\/^%()×÷−–\s]*)*/g) || []).map(x => x.trim()).filter(x => /\d/.test(x)).flatMap(x => x.split(/(?<=[\d)%])\s+(?=[\d(])/));
}
function khIgnored(name) { const k = khNorm(name); if (!k) return false; const ig = KH.data ? KH.data.ignore : []; if (ig.includes(k)) return true; const w = k.split(' '); return w.length > 1 && !khResolve(name) && ig.includes(w[0]); }
function khSuggest(name, max = 4) {
  const k = khNorm(name); if (!k) return [];
  const out = [];
  for (const p of (KH.data ? KH.data.parties : [])) {
    let best = 9;
    for (const n of [p.name, ...(p.aliases || [])]) {
      const m = khNorm(n); if (!m) continue;
      const s = khLev(k, m);
      best = Math.min(best, s);
    }
    const words = [p.name, ...(p.aliases || [])].map(khNorm);
    const wordHit = words.some(m => m.split(' ').includes(k) || (k.length >= 4 && m.startsWith(k)));
    if (best <= (k.length <= 3 ? 0 : k.length <= 5 ? 1 : 2) || wordHit) out.push([best, p]);   // short codes (gs, ps, cm…) only exact
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, max).map(x => x[1]);
}
const khByTime = (a, b) => (a.date + (a.createdAt || '')).localeCompare(b.date + (b.createdAt || '')) || (((a.src && a.src.pos) || 0) - ((b.src && b.src.pos) || 0));
function khPartyEntries(pid) { return (khMaps().byParty.get(pid) || []).slice().sort(khByTime); }
function khWithRunning(list, pid) {                               // oldest → newest, with balance after each entry
  const p = khParty(pid); let run = khRound(p ? +p.opening || 0 : 0);
  return list.map(e => { if (e.effect === 'gave') run = khRound(run + e.amount); else if (e.effect === 'got') run = khRound(run - e.amount); return { e, run }; });
}
function khNameTaken(names, exceptId) {
  for (const n of names) { const k = khNorm(n); if (!k) continue; const p = khMaps().names.get(k); if (p && p.id !== exceptId) return { name: n, party: p }; }
  return null;
}
async function khUpsertParty(data, id) {
  await khLoad();
  const now = new Date().toISOString();
  if (id) {
    const p = khParty(id); if (!p) return null;
    if (data.name && khNorm(data.name) !== khNorm(p.name)) {               // renamed: the old name keeps working in the notes
      const al = (data.aliases || p.aliases || []).slice(); if (!al.some(a => khNorm(a) === khNorm(p.name))) al.push(p.name); data.aliases = al;
    }
    Object.assign(p, data, { updatedAt: now }); await khSave(); return p;
  }
  const p = Object.assign({ id: newId('kp_'), name: '', phone: '', type: 'customer', aliases: [], opening: 0, channel: '', note: '', createdAt: now, updatedAt: now }, data);
  KH.data.parties.push(p); WLog.add('khata', `Naya khata: ${p.name}`);
  // a new khata name is no longer "ignored"
  const keys = [p.name, ...(p.aliases || [])].map(khNorm); if (KH.data.ignore.some(k => keys.includes(k))) khSetIgnore(KH.data.ignore.filter(k => !keys.includes(k)));
  await khSave(); return p;
}

/* ---------------- tab settings & formula ---------------- */
function khCfg(sh) { return Object.assign({ on: true, reason: settings.khataReason || 'udhaar', formula: 'x', round: false }, (sh && sh.khata) || {}); }
const khFormulaCache = new Map();
function khApplyFormula(formula, x) {
  const f = String(formula || '').trim();
  if (!f || f === 'x') return x;
  let c = khFormulaCache.get(f);
  if (c === undefined) {
    try { c = math.compile(f.replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/(\d),(?=\d{2,3}\b)/g, '$1')); } catch (e) { c = null; }
    if (khFormulaCache.size > 200) khFormulaCache.clear(); khFormulaCache.set(f, c);
  }
  if (!c) return NaN;
  try { const v = c.evaluate({ x, value: x, X: x }); return typeof v === 'number' ? v : (v && typeof v.toNumber === 'function' ? v.toNumber() : NaN); } catch (e) { return NaN; }
}
function khFormulaOk(formula) { const v = khApplyFormula(formula, 7); return Number.isFinite(v); }
function khTag(raw) { const m = String(raw || '').replace(/(^|\s)\/\/.*$/, '').match(/(?:^|\s)#([^\s#\d][^\s#]*)/); return m ? m[1] : ''; }
function khFindReason(tag) {
  const t = khNorm(tag); if (!t) return null;
  const rs = KH.data ? KH.data.reasons : [];
  return rs.find(r => r.id === t || khNorm(r.name) === t) || rs.find(r => khNorm(r.name).replace(/ /g, '').startsWith(t.replace(/ /g, ''))) || null;
}

/* a tab without its own khata setting (every note of a worker): what was already published from it decides.  So a later
   change of the default reason never turns lines that are in the khata into "changed" ones. */
function khTabFrom(fileId, sheetId) {
  const cnt = new Map(); const names = (KH.data ? KH.data.reasons : []).map(r => khNorm(r.name));
  for (const e of khMaps().byFile.get(fileId) || []) {
    if (e.src.sheetId !== sheetId || e.src.lock || khTag(e.src.line)) continue; const line = ' ' + khNorm(e.src.line) + ' ';
    if (names.some(n => line.includes(' ' + n + ' '))) continue;      // "gopi jama 500": the line says it itself
    const k = e.reason + '|' + (e.src.formula || 'x'); cnt.set(k, (cnt.get(k) || 0) + 1);
  }
  const best = [...cnt].sort((a, b) => b[1] - a[1])[0]; if (!best) return null; const i = best[0].indexOf('|');
  return { on: true, reason: best[0].slice(0, i), formula: best[0].slice(i + 1), round: false };
}
function khTabReady(fileId, sh) {
  if (sh.khata) return; sh.khata = khTabFrom(fileId, sh.id) || { on: true, reason: settings.khataReason || 'udhaar', formula: 'x', round: false };
  if (fileId === state.fileId && state.sheets.includes(sh) && !khWhoOf(fileId)) setTimeout(() => scheduleSave(), 0);      // written down once in the own note (never in a worker's note, he may be typing in it)
}
/* ---------------- reading the notes ---------------- */
function khCalc(text) {
  const key = text + '\u0000' + settings.angle + settings.extensions + settings.labelVars + settings.excludeAssign + settings.sumKeyword + settings.units + settings.xMultiply + settings.currency + (khDigitNames() || []).join('|');
  let r = KH.calcCache.get(key);
  if (r) { KH.calcCache.delete(key); KH.calcCache.set(key, r); return r; }      // most recently used goes last
  r = Engine.run(text.split('\n'), engineOpts());
  KH.calcCache.set(key, r); while (KH.calcCache.size > 400) KH.calcCache.delete(KH.calcCache.keys().next().value);
  return r;
}
function khFallbackDate() { const f = state.files.find(x => x.id === state.fileId); return f && f.createdAt ? khISODay(new Date(f.createdAt)) : khToday(); }
/* every entry line of one tab → item (or null) */
function khSheetItems(sh, texts, calc, fallbackDate) {
  const cfg = khCfg(sh); if (!cfg.on) { const o = []; o.dates = new Set(); return o; }
  const fallback = fallbackDate || khFallbackDate(); let date = fallback;
  const out = []; out.dates = new Set();                           // dates that still have a date line (or entries) in this tab
  texts.forEach((raw, i) => {
    const l = calc.lines[i]; if (!l) return;
    if (l.kind === 'date') { const d = parseDateLine(raw); date = d ? khISODay(d) : null; if (date) out.dates.add(date); return; }
    if (l.kind !== 'num' || l.agg || l.assign || !l.label) return;
    if (date) out.dates.add(date);
    const label = l.label.trim(); if (!label || /^(line|row)\d+$/i.test(label)) return;
    const it = { i, sheetId: sh.id, sheetName: sh.name, label, key: khNorm(label), raw: String(raw).trim(), x: l.value, date };
    if (!it.key) return;
    if (khIgnored(label)) { it.ignored = true; out.push(it); return; }
    if (!date) { it.date = fallback; it.err = 'Upar ki date line galat hai (jaise 31/09) – theek karein'; }
    const tag = khTag(raw); let reason = tag ? khFindReason(tag) : null;
    if (tag && !reason) it.err = `#${tag} naam ka reason nahi mila`;
    const who = khMatch(label); const rest = who ? who.rest : '';
    if (!reason && rest) {                                         // "gopi jama 500" → reason Jama
      const rw = (KH.data ? KH.data.reasons : []).find(r => khNorm(r.name) === rest || khNorm(r.name).split(' ')[0] === rest.split(' ')[0]);
      if (rw) reason = rw;
    }
    if (!reason) reason = khReason(cfg.reason) || (KH.data && KH.data.reasons[0]) || KH_DEFAULT_REASONS[0];
    let v = khApplyFormula(cfg.formula, l.value);
    if (!Number.isFinite(v)) { it.err = it.err || 'Tab ka formula galat hai'; v = 0; }
    if (cfg.round) v = Math.round(v);
    let effect = reason.effect;
    let flip = false;
    if (v < 0) { v = -v; flip = true; effect = effect === 'gave' ? 'got' : effect === 'got' ? 'gave' : 'none'; }
    Object.assign(it, { amount: khRound(v), effect, flip, reason: reason.id, reasonName: reason.name, formula: cfg.formula, mode: khModeOf(it.raw) });
    if (who) { it.party = who.party; const st = khStranger(who.party, rest); if (st) it.guess = st; } else it.unknown = true;   // guess: "ram kumar" matched only the khata "Ram"
    if (it.amount === 0 && !it.err) it.zero = true;
    out.push(it);
  });
  return out;
}
/* compare the tab's lines with what was published from it before */
function khDiffSheet(fileId, sheetId, items) {
  let published = (khMaps().byFile.get(fileId) || []).filter(e => e.src.sheetId === sheetId).sort((a, b) => (a.src.pos || 0) - (b.src.pos || 0) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  let live = items.filter(it => it.party && !it.err && !it.zero && !it.ignored);
  // entries changed or deleted by hand in the khata are "locked": the khata wins.  They stay tied to their note line
  // (same text) – that line shows ✓ / ⊘ and is never published again.  Once the line itself is edited, it counts as normal.
  const locked = [...published.filter(e => e.src.lock), ...(khMaps().tomb.get(fileId) || []).filter(e => e.src.sheetId === sheetId)];
  if (locked.length) {
    const used = new Set();
    for (const e of locked) {
      const k = khNorm(e.src.line);
      const it = items.find(x => !used.has(x) && !x.ignored && x.raw && khNorm(x.raw) === k && x.date === (e.src.date || e.date));
      if (!it) continue;
      used.add(it); it.entry = e; it.status = e.deleted ? 'deleted' : 'ok'; it.locked = true;
    }
    live = live.filter(it => !used.has(it)); published = published.filter(e => !(e.src.lock && items.some(it => it.entry === e && it.locked)));
  }
  const same = (it, e) => Math.abs(it.amount - e.amount) < 0.005 && it.reason === e.reason && !!it.flip === !!e.flip;
  const group = (arr, keyFn) => { const m = new Map(); for (const x of arr) { const k = keyFn(x); let a = m.get(k); if (!a) m.set(k, a = []); a.push(x); } return m; };
  const pairs = [], adds = [], removes = [], gone = new Set();
  const pubG = group(published, e => e.partyId + '|' + e.date), liveG = group(live, it => it.party.id + '|' + it.date);
  const leftPub = [], leftLive = [];
  for (const [k, its] of liveG) {
    const pubs = (pubG.get(k) || []).slice(); pubG.delete(k);
    const rest = [];
    for (const it of its) { const j = pubs.findIndex(e => same(it, e)); if (j >= 0) { pairs.push([it, pubs[j]]); pubs.splice(j, 1); } else rest.push(it); }
    while (rest.length && pubs.length) pairs.push([rest.shift(), pubs.shift()]);
    leftLive.push(...rest); leftPub.push(...pubs);
  }
  for (const pubs of pubG.values()) leftPub.push(...pubs);
  // the date line itself was edited (old date is gone from the tab, same person + same amount) → a change of date.
  // Anything else on a new date is a NEW entry – yesterday's entries are never overwritten by today's.
  // A whole date block moved to another date only when (almost) every line matches – a typo fixed in the date line.
  const dates = items.dates || new Set();
  const goneDates = [...new Set(leftPub.filter(e => !dates.has(e.date)).map(e => e.date))];
  const newDates = [...new Set(leftLive.map(it => it.date))];
  for (const g of goneDates) for (const nd of newDates) {
    const olds = leftPub.filter(e => e.date === g && !e.src.lock), news = leftLive.filter(it => it.date === nd && !it._paired);
    if (!olds.length || !news.length) continue;
    const m = []; const used = new Set();
    for (const it of news) { const e = olds.find(x => !used.has(x) && x.partyId === it.party.id && same(it, x)); if (e) { used.add(e); m.push([it, e]); } }
    if (m.length >= Math.ceil(olds.length * 0.8) && m.length >= Math.ceil(news.length * 0.8)) {
      for (const [it, e] of m) { it._paired = true; it.dateEdit = true; pairs.push([it, e]); leftPub.splice(leftPub.indexOf(e), 1); }
    }
  }
  for (const it of leftLive) if (!it._paired) adds.push(it);
  // a line that still exists but has a typo (#tag, formula) or a name that no longer matches keeps its entry as it is
  const held = items.filter(it => !it.zero && !it.ignored && (it.err || it.unknown) && it.raw);
  for (const e of leftPub) {
    if (e.src.lock) continue;                                      // changed by hand in the khata → stays even if the line is gone
    const j = held.findIndex(h => (h.party && h.party.id === e.partyId) || (e.src && (khNorm(h.raw) === khNorm(e.src.line) || (h.i === e.src.pos && Math.abs((h.amount || 0) - e.amount) < 0.005))));
    if (j >= 0) { held[j].held = e; held.splice(j, 1); }
    else { removes.push(e); if (!dates.has(e.date)) gone.add(e.id); }    // gone: its whole date block was cleared from the note
  }
  const changes = [];
  for (const [it, e] of pairs) {
    it.entry = e;
    if (same(it, e) && it.date === e.date) it.status = 'ok';
    else { it.status = 'changed'; changes.push([it, e]); }
  }
  for (const it of adds) it.status = 'new';
  return { adds, changes, removes, items, gone };
}
function khEnabled() { return !!(settings.khataOn && KH.data); }
/* the small mark shown before each answer: ✓ in khata, ↑ to publish, ✎ changed, ⚠ new name */
function khLineMarks(calc, texts) {
  KH.last = null;
  if (!khEnabled() || !settings.khataMarks || !state.fileId) return null;
  const sh = state.sheets[state.sheetIdx]; if (!sh) return null; khTabReady(state.fileId, sh); if (!khCfg(sh).on) return null;
  const items = khSheetItems(sh, texts, calc);
  khDiffSheet(state.fileId, sh.id, items);
  KH.last = { sheetId: sh.id, items };
  const marks = [];
  for (const it of items) {
    let c, t;
    if (it.ignored) continue;
    if (it.err) { c = 'err'; t = '!'; }
    else if (it.unknown) { c = 'unk'; t = '⚠\uFE0E'; }
    else if (it.zero) { c = 'zero'; t = '·'; }
    else if (it.guess && it.status === 'new') { c = 'unk'; t = '?'; }
    else if (it.status === 'deleted') { c = 'del'; t = '⊘'; }
    else if (it.status === 'ok') { c = 'ok'; t = '✓'; }
    else if (it.status === 'changed') { c = 'chg'; t = '✎'; }
    else { c = 'new'; t = '↑'; }
    marks[it.i] = `<span class="kb-b ${c}" data-kb="${it.i}">${t}</span>`;
  }
  return marks;
}
/* all tabs of the open file → publish plan */
function khPlan() {
  const cur = state.sheets[state.sheetIdx]; if (cur) { cur.text = ED.value; cur.total = state.total; }
  return khPlanFor(state.fileId, state.sheets, sh => sh === cur ? state.calc : khCalc(sh.text));
}
/* plan for any note (open or not): sheets as from sheetsFromRecord */
function khPlanFor(fileId, sheets, calcOf, fallbackDate) {
  calcOf = calcOf || (sh => khCalc(sh.text));
  const plan = { fileId, adds: [], changes: [], removes: [], unknown: [], errors: [], guess: [], sheets: 0, gone: new Set() };
  const liveSheetIds = new Set();
  sheets.forEach(sh => {
    liveSheetIds.add(sh.id);
    const texts = sh.text.split('\n'); const calc = calcOf(sh);
    if (!calc) return;
    khTabReady(fileId, sh);
    const items = khSheetItems(sh, texts, calc, fallbackDate);
    const cfg = khCfg(sh);
    if (!cfg.on) { (khMaps().byFile.get(fileId) || []).filter(e => e.src.sheetId === sh.id && !e.src.lock).forEach(e => { plan.removes.push(e); plan.gone.add(e.id); }); return; }
    plan.sheets++;
    const d = khDiffSheet(fileId, sh.id, items);
    for (const it of d.adds) (it.guess && !(KH.sure && KH.sure.has(khSureKey(it))) ? plan.guess : plan.adds).push(it);
    plan.changes.push(...d.changes); plan.removes.push(...d.removes); d.gone.forEach(id => plan.gone.add(id));
    for (const it of items) { if (it.err && !it.ignored) plan.errors.push(it); else if (it.unknown && !it.zero) plan.unknown.push(it); }
  });
  // tabs that were deleted: their published entries are cancelled too
  (khMaps().byFile.get(fileId) || []).forEach(e => { if (!liveSheetIds.has(e.src.sheetId) && !e.src.lock) { plan.removes.push(e); plan.gone.add(e.id); } });
  plan.count = plan.adds.length + plan.changes.length + plan.removes.length;
  return plan;
}
const khSureKey = it => (it.party ? it.party.id : '') + '|' + it.guess;                          // "haan, Ram hi hai" – remembered until it is published (then the khata itself knows)
const khOpen = p => p.unknown.length + p.errors.length + p.guess.length;                       // lines that still need a decision
function khScheduleCount() { clearTimeout(KH.countT); KH.countT = setTimeout(khUpdateCount, 350); }
function khUpdateCount() {
  const b = $('#tb-publish'); if (!b) return;
  let n = 0, warn = 0;
  if (khEnabled() && state.fileId && state.calc) { try { const p = khPlan(); n = p.count; warn = khOpen(p); } catch (e) { console.error(e); } }
  let badge = b.querySelector('.tb-count');
  if (!n && !warn) { if (badge) badge.remove(); b.classList.remove('has-count'); return; }
  if (!badge) { badge = el('span', { class: 'tb-count' }); b.append(badge); }
  badge.textContent = n ? String(n > 99 ? '99+' : n) : '!'; badge.classList.toggle('warn', !n && !!warn);
  b.classList.add('has-count');
}

/* ---------------- messages ---------------- */
const khWords = () => KH_LANG[settings.khataLang] || KH_LANG.hinglish;
function khBalanceLine(bal) { const w = khWords(); return Math.abs(bal) < 0.5 ? w.clear : (bal > 0 ? w.get : w.give).replace('{amt}', khMoney(bal)); }
function khEntryLine(x) {
  const w = khWords(); const head = `${khShortDate(x.date)} · ${x.reasonName}: ${x.flip ? '−' : ''}`;
  if (x.kind === 'change') {
    const d = x.oldDate && x.oldDate !== x.date ? `${khShortDate(x.oldDate)} ➜ ${khShortDate(x.date)}` : khShortDate(x.date);
    const r = x.oldReason && x.oldReason !== x.reasonName ? `${x.oldReason} ➜ ${x.reasonName}` : x.reasonName;
    const a = Math.abs((x.old || 0) - x.amount) >= 0.005 ? `${khMoney(x.old)} ➜ ${khMoney(x.amount)}` : khMoney(x.amount);
    return `${d} · ${r}: ${a} (${w.changed})`;
  }
  if (x.kind === 'remove') return head + `${khMoney(x.amount)} (${w.removed})`;
  return head + khMoney(x.amount);
}
function khFill(tpl, vars) {
  const RE = /\{(naam|name|entries|baaki|dukaan|shop|phone|date|upi|link)\}/g;
  const out = [];
  for (const line of String(tpl || '').split('\n')) {
    const had = RE.test(line); RE.lastIndex = 0;
    const r = line.replace(RE, (m, k) => { const al = { name: vars.naam, shop: vars.dukaan }[k], v = al != null ? al : vars[k]; return v == null ? '' : String(v); });
    if (had && /^[\s–\-:·]*$/.test(r)) continue;                    // e.g. "– {dukaan}" with no shop name
    out.push(r);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const khUpiLine = bal => settings.khataUpi && bal > 0.5 ? `UPI: ${settings.khataUpi}` : '';
function khMessage(party, lines) {
  const bal = khBalance(party.id);
  return khFill(settings.khataMsg || khWords().tpl, { naam: party.name, entries: lines.map(khEntryLine).join('\n'), baaki: khBalanceLine(bal), dukaan: settings.khataShop, phone: settings.khataShopPhone, date: khShortDate(khToday()), upi: khUpiLine(bal), link: settings.khataLink ? '{link}' : '' });
}
function khReminder(party) { const bal = khBalance(party.id); return khFill(bal > 0.5 ? khWords().remind : khWords().tpl.split('\n').filter(x => !/\{entries\}/.test(x)).join('\n'), { naam: party.name, baaki: khBalanceLine(bal), dukaan: settings.khataShop, phone: settings.khataShopPhone, upi: khUpiLine(bal), link: settings.khataLink ? '{link}' : '' }); }
const khDupKey = (name, date, amount) => `${khNorm(name)}|${date}|${khRound(amount)}`;
const khChannel = p => (p && p.channel) || settings.khataChannel || 'wa';

/* ---------------- sending (SMS straight from the SIM, WhatsApp with one tap) ---------------- */
function khPlugin() { return Native.on ? Native.p('KhataSender') : null; }
const khNotImpl = e => /not implemented|UNIMPLEMENTED|not available/i.test(String((e && (e.code || '')) + ' ' + (e && e.message || '')));
const khSmsAsk = { denied: false };
async function khWa(phone, text, image) {
  const ks = khPlugin(); const pkg = settings.khataWaApp === 'biz' ? 'com.whatsapp.w4b' : settings.khataWaApp === 'wa' ? 'com.whatsapp' : '';
  if (ks) {
    Lock.trip();
    try { await ks.whatsapp(Object.assign({ phone: khPhone(phone), text, pkg }, image ? { image } : {}, settings.waSplit ? { split: true } : {})); return { ok: true, opened: true }; }
    catch (e) { if (!khNotImpl(e)) return { ok: false, why: (e && e.message) || 'WhatsApp nahi khula' }; }
  }
  openLink('https://wa.me/' + khPhone(phone) + '?text=' + encodeURIComponent(text)); return { ok: true, opened: true };
}
function khLogMsg(ids, ch, ok) {
  const at = new Date().toISOString(); const set = new Set(ids);
  for (const e of KH.data.entries) if (set.has(e.id)) { (e.msgs = e.msgs || []).push({ at, ch, ok }); if (e.msgs.length > 20) e.msgs.splice(0, e.msgs.length - 20); }
}
/* ---------------- PUBLISH ---------------- */
/* things worth a second look before money is written into somebody's khata */
function khHabits() {                                              // what is normal for this shop is not a warning
  if (KH.habit && KH.habit.ver === KH.ver) return KH.habit;
  let multi = 0, modeGave = 0; const list = (KH.data ? KH.data.entries : []).filter(e => e.src && e.src.line && !e.deleted).slice(-400);
  for (const e of list) { if (khNumbers(e.src.line, khMaps().byId.get(e.partyId)).length > 1) multi++; if (e.effect === 'gave' && khModeOf(e.src.line)) modeGave++; }
  return KH.habit = { ver: KH.ver, multi: multi >= 10, modeGave: modeGave >= 5 };
}
function khUsual(pid, effect) {                                    // the usual amount of this customer (middle of the last 30)
  const a = (khMaps().byParty.get(pid) || []).filter(e => e.effect === effect).slice(-30).map(e => e.amount).sort((x, y) => x - y);
  return a.length >= 5 ? { mid: a[a.length >> 1], max: a[a.length - 1] } : null;
}
function khWarnings(it) {
  const out = [], today = khToday(), H = khHabits(); const add = (t, soft) => out.push({ t, ask: !soft });
  const nums = khNumbers(it.raw, it.party);
  if (nums.length > 1) add(`Line mein ${nums.length} alag number hain (${nums.slice(0, 4).join(' , ')}) – khate mein ${khMoney(it.amount)} jaayega`, H.multi && !/\d\/\d/.test(nums.join(' ')));
  if (it.mode && it.effect === 'gave') add(`"${it.mode === 'upi' ? 'UPI / online' : 'cash'}" likha hai, par ye ${it.reasonName} (aapne diye) mein jaa raha hai – paisa mila hai to line ke aakhir mein #jama likhein`, H.modeGave);
  if (it.date > today) add(`Aage ki tareekh hai: ${khLongDate(it.date)}`);
  else { const old = new Date(); old.setDate(old.getDate() - 45); if (it.date < khISODay(old)) add(`Purani tareekh hai: ${khLongDate(it.date)}`); }
  const u = khUsual(it.party.id, it.effect);
  if (u ? it.amount >= 1000 && it.amount > 8 * u.mid && it.amount > 2 * u.max : it.amount >= 100000) add(u ? `Rakam aam se bahut zyada hai (aam taur par ${khMoney(u.mid)}) – ek zero zyada to nahi?` : 'Badi rakam hai – ek baar dekh lein');
  return out;
}
const khAddKey = (fid, it) => [it._fid || fid, it.sheetId, it.raw, it.date, it.party.id, it.amount, it.reason, it.flip ? 1 : 0].join('|');
async function khPublishFlow(multi) {
  await khLoad();
  if (!settings.khataOn) { const ok = await dialogConfirm({ title: 'Khata book band hai', message: 'Settings → Khata book mein ise chalu karein?', okText: 'Chalu karein' }); if (!ok) return; setSetting('khataOn', true); }
  removeEmptyPendingDate(); render();
  const plan = multi || khPlan();
  const again = () => multi ? khPublishAll() : khPublishFlow();
  if (!plan.count && !khOpen(plan)) { toast(multi ? 'Kisi note mein publish baaki nahi hai ✓' : plan.sheets ? 'Sab kuch khata mein publish ho chuka hai ✓' : 'Is note ke kisi tab mein khata chalu nahi hai'); return; }
  // group by party – every line can be ticked on / off before publishing
  const groups = new Map();
  const add = (p, x) => { let g = groups.get(p.id); if (!g) groups.set(p.id, g = { party: p, lines: [] }); g.lines.push(x); };
  const eff = (effect, amt) => effect === 'gave' ? amt : effect === 'got' ? -amt : 0;
  // possible double posting: same person + date + amount already in the khata.  From another note / by hand / kept from this
  // note → shown with a warning;  from another tab of this note (a moved line) too.  Lines being removed now don't count.
  const removing = new Set(plan.removes.map(e => e.id)); const strong = new Set(), weak = new Set(), old = new Set();
  for (const e of KH.data.entries) {
    if (removing.has(e.id) || (e.deleted && !e.delParty)) continue;
    const key = khDupKey(e.delParty || (khParty(e.partyId) || {}).name, e.date, e.amount);
    const sameNote = e.src && !e.src.detached && (plan.fileIds ? plan.fileIds.has(e.src.fileId) : e.src.fileId === plan.fileId) && !e.deleted;
    if (sameNote) { if (plan.adds.some(it => it.sheetId !== e.src.sheetId)) weak.add(key); } else if (e.delParty) old.add(key); else strong.add(key);
  }
  // a khata that was deleted and made again: its old lines are NOT ticked (they were already counted once);
  // the same amount elsewhere (another note / by hand) is ticked – every line goes in – but shown with a warning
  for (const it of plan.adds) { const k = khDupKey(it.party.name, it.date, it.amount); const dup = old.has(k) ? 'old' : strong.has(k) ? 'strong' : weak.has(k) ? 'weak' : ''; add(it.party, { kind: 'add', ref: it, on: dup !== 'old', dup, warn: khWarnings(it), date: it.date, reasonName: it.reasonName, amount: it.amount, flip: it.flip, delta: eff(it.effect, it.amount) }); }
  for (const [it, e] of plan.changes) add(it.party, { kind: 'change', ref: [it, e], on: !it.dateEdit, dateEdit: !!it.dateEdit, warn: khWarnings(it), newDelta: eff(it.effect, it.amount), date: it.date, reasonName: it.reasonName, amount: it.amount, flip: it.flip, old: e.amount, oldDate: e.date, oldReason: khReasonOf(e).name, delta: eff(it.effect, it.amount) - eff(e.effect, e.amount) });
  for (const e of plan.removes) { const p = khParty(e.partyId); if (!p) continue; const gn = plan.gone.has(e.id); add(p, { kind: 'remove', ref: e, on: false, gone: gn, warn: [], date: e.date, reasonName: khReasonOf(e).name, amount: e.amount, delta: -eff(e.effect, e.amount) }); }
  const hotG = g => g.lines.some(x => x.dup === 'strong' || x.warn.some(w => w.ask));
  const G = [...groups.values()].sort((a, b) => (hotG(b) ? 1 : 0) - (hotG(a) ? 1 : 0) || a.party.name.localeCompare(b.party.name));      // what needs a look comes first
  const box = el('div', {});
  if (plan.unknown.length) {
    const names = [...new Map(plan.unknown.map(it => [it.key, it])).values()];
    box.append(el('div', { class: 'kp-warn' }, el('b', { text: `⚠ ${names.length} naam ka khata nahi hai` }), el('span', { text: 'Ye entries publish nahi hongi. Naam pe tap karke khata banayein ya jodein.' }),
      el('div', { class: 'chips' }, ...names.map(it => el('button', { class: 'chip', text: '＋ ' + it.label, onclick: () => khUnknownSheet(it, again) }))),
      names.length > 1 && can('partyAdd') ? el('button', { class: 'btn ok kf-wide', id: 'khMakeAll', text: `＋ Sab ${names.length} naam ke khate ek saath banayein`, onclick: async () => {
        const ok = await dialogConfirm({ title: `${names.length} naye khate banayein?`, message: names.map(it => '• ' + khTitleCase(it.label)).join('\n') + '\n\nMobile number baad mein khate ki setting se jod sakte hain.', okText: 'Banayein' });
        if (!ok) { setTimeout(again, 260); return; }
        for (const it of names) if (!khResolve(it.label)) await khUpsertParty({ name: khTitleCase(it.label) });
        toast(`✓ ${names.length} khate bane`); render(true); setTimeout(again, 300);
      } }) : null));
  }
  if (plan.guess.length) {                                          // "ram kumar" – is it Ram, or somebody new?  Not posted before this is answered.
    const list = [...new Map(plan.guess.map(it => [khSureKey(it), it])).values()];
    box.append(el('div', { class: 'kp-warn kp-guess' }, el('b', { text: `⚠ ${list.length} naam pakka karein` }), el('span', { text: 'Poora naam kisi khate se nahi milta. Jab tak aap na batayein, ye entry khate mein nahi jaayegi.' }),
      ...list.slice(0, 40).map(it => { const full = khTitleCase(it.label.split(/\s+/).filter(w => !KH_FILLER.has(khNorm(w))).join(' ')) || khTitleCase(it.label); const n = plan.guess.filter(x => khSureKey(x) === khSureKey(it)).length;
        return el('div', { class: 'kp-gr', 'data-guess': it.key }, el('div', { class: 'q' }, el('b', { text: `“${it.raw}”` }), n > 1 ? ` + ${n - 1} aur` : '', el('small', { text: it._who ? it._who : '' })),
          el('div', { class: 'chips' }, el('button', { class: 'chip', 'data-yes': it.party.id, text: `✓ Ye ${it.party.name} hi hai`, onclick: () => { (KH.sure = KH.sure || new Set()).add(khSureKey(it)); again(); } }),
            can('partyAdd') ? el('button', { class: 'chip', 'data-new': '1', text: `＋ Naya khata “${full}”`, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khPartyForm(null, () => { render(true); again(); }, { name: full }), 260); } }) : null)); })));
  }
  if (plan.errors.length) box.append(el('div', { class: 'kp-err' }, el('b', { text: '✗ In lines mein galti hai' }), ...plan.errors.slice(0, 8).map(it => el('span', { text: (it._who ? it._who + ' · ' : '') + `Line ${it.i + 1} (${it.sheetName}): ${it.err}` })), plan.errors.length > 8 ? el('span', { text: `…aur ${plan.errors.length - 8}` }) : null));
  const choice = new Map(), edited = new Map(), redraw = [], refresh = [];
  const CH = [['sms', '✉️ SMS'], ['wa', '💬 WhatsApp'], ['both', 'Dono'], ['none', 'Nahi']];
  const msgLines = g => g.lines.filter(x => x.on || x.kind === 'change').map(x => x.on ? x : { kind: 'add', date: x.date, reasonName: x.reasonName, amount: x.amount, flip: x.flip });
  const after = g => khBalance(g.party.id) + g.lines.reduce((a, x) => a + (x.on ? x.delta : x.kind === 'change' ? x.newDelta : 0), 0);
  const cards = el('div', {});
  const withPhone = G.filter(g => khHasPhone(g.party.phone)), noPhone = G.length - withPhone.length;
  const bulkSms = settings.khataBulk === 'sms' && withPhone.length > 3 && !SendQ.wa();                        // "sabko ek click mein": the owner chose SMS for long lists
  for (const g of G) {
    const p = g.party; const ch0 = khChannel(p); choice.set(p.id, khHasPhone(p.phone) && can('messages') ? (bulkSms && !p.channel && ch0 === 'wa' ? 'sms' : ch0) : 'none');
    const chips = el('div', { class: 'kp-ch' });
    const drawChips = () => chips.replaceChildren(...(!can('messages') ? [] : khHasPhone(p.phone) ? CH.map(([v, l]) => el('button', { class: 'chip' + (choice.get(p.id) === v ? ' active' : ''), 'data-ch': v, text: l, onclick: () => { choice.set(p.id, v); drawChips(); refresh.forEach(f => f()); updBtn(); } }))
      : [el('button', { class: 'chip', text: '📵 Number nahi – jodein', onclick: () => khPartyForm(p, again) })]));
    redraw.push(drawChips);
    const ta = el('textarea', { class: 'kp-msg', rows: 5, style: 'display:none' });
    const prev = el('button', { class: 'kp-link', style: can('khataBalance') ? null : 'display:none', text: 'Message dekhein / badlein ▾', onclick: () => {
      if (ta.style.display === 'none') { if (!edited.has(p.id)) ta.value = preview(); ta.style.display = ''; prev.textContent = 'Message chhupayein ▴'; } else { ta.style.display = 'none'; prev.textContent = 'Message dekhein / badlein ▾'; }
    } });
    const preview = () => choice.get(p.id) === 'sms' && settings.smsShort !== false ? khSmsPreview(p, msgLines(g), after(g)) : khPreviewMsg(p, { lines: msgLines(g) }, after(g));
    ta.addEventListener('input', () => edited.set(p.id, ta.value));
    const balEl = el('span', {}), limEl = el('small', { class: 'kp-dup kp-lim' });
    const tot = el('div', { class: 'kp-tot' });
    const drawTot = () => { let gave = 0, got = 0, n = 0; for (const x of g.lines) if (x.on && x.kind !== 'remove') { n++; const v = x.kind === 'add' ? x.amount : x.amount - x.old; const ef = (x.kind === 'add' ? x.ref : x.ref[0]).effect; if (ef === 'gave') gave += v; else if (ef === 'got') got += v; }
      tot.style.display = n > 1 ? '' : 'none'; tot.replaceChildren(el('span', { text: `Is grahak ki ${n} entry ka total` }), el('span', {}, gave ? el('b', { class: 'kk-get', text: 'Diye ' + khMoney(gave) }) : '', gave && got ? ' · ' : '', got ? el('b', { class: 'kk-give', text: 'Mile ' + khMoney(got) }) : '')); };
    refresh.push(drawTot); setTimeout(drawTot, 0);
    const drawBal = () => { const a = after(g); balEl.className = 'kk-' + khCls(a); balEl.textContent = can('khataBalance') ? `Ab baaki: ${khMoney(a)} ${khWord(a)}` : ''; if (ta.style.display !== 'none' && !edited.has(p.id)) ta.value = preview();
      const lim = +p.limit || 0; g.over = lim > 0 && a > lim + 0.5 && a > khBalance(p.id) + 0.5; limEl.textContent = g.over ? `⚠ Udhaar limit ${khMoney(lim)} se zyada ho raha hai` : ''; limEl.style.display = g.over ? '' : 'none'; };
    refresh.push(drawBal); drawBal();
    const lineEl = x => {
      const hot = x.dup === 'strong' || x.warn.some(w => w.ask);
      const row = el('label', { class: 'kp-line ' + x.kind + (x.on ? '' : ' off') + (hot ? ' hot' : '') });
      const cb = el('input', { type: 'checkbox', class: 'kp-cb' }); cb.checked = x.on;
      cb.addEventListener('change', () => { x.on = cb.checked; row.classList.toggle('off', !x.on); refresh.forEach(f => f()); updBtn(); });
      const note = x.dup ? el('small', { class: 'kp-dup', text: x.dup === 'old' ? '⚠ shayad pehle se hai – purane (delete kiye) khate mein thi, isliye tick nahi' : x.dup === 'strong' ? '⚠ aisi hi entry pehle se khate mein hai – double ho to tick hata dein' : '⚠ doosre tab mein bhi thi – line hili hai?' }) : x.dateEdit ? el('small', { class: 'kp-dup', text: 'tick sirf tab karein jab date likhne mein galti thi – warna ye nayi entry banegi' }) : x.kind === 'change' ? el('small', { class: 'kp-dup', text: `Line badli hai – tick = purani ₹${khAmt(x.old)} ki jagah ye. Tick hatayein = purani bhi rahegi, ye nayi judegi.` }) : x.kind === 'remove' ? el('small', { class: 'kp-dup', text: 'Note se line hati – khate mein entry bani rahegi. Khate se bhi hatani ho to tick karein.' }) : null;
      const it = x.kind === 'add' ? x.ref : x.kind === 'change' ? x.ref[0] : null;
      const who = multi ? (x.kind === 'remove' ? (x.ref.src && (khWhoOf(x.ref.src.fileId) || (typeof teamOn === 'function' && teamOn() ? 'Aap' : ''))) : it._who) : '';
      row.append(cb, el('span', { class: 'ic', text: x.kind === 'add' ? '＋' : x.kind === 'change' ? '✎' : '✕' }), el('span', { class: 'tx' }, khEntryLine(x), who ? el('span', { class: 'kp-by', text: who }) : '', it ? el('small', { class: 'kp-raw', text: it.raw + (it.formula && it.formula !== 'x' ? `   (formula ${it.formula})` : '') }) : ''),
        note || '', ...x.warn.map(w => el('small', { class: 'kp-dup' + (w.ask ? ' ask' : ''), text: '⚠ ' + w.t })));
      return row;
    };
    cards.append(el('div', { class: 'kp-card', 'data-pid': p.id },
      el('div', { class: 'kp-head' }, khAvatar(p), el('div', { class: 'kp-nm' }, el('b', { text: p.name }), balEl)),
      limEl, ...g.lines.map(lineEl), tot, chips, prev, ta));
  }
  redraw.forEach(f => f());
  if (!G.length && !khOpen(plan)) return;
  const how = el('div', {});                                      // how the messages go out
  const setAll = v => { withPhone.forEach(g => choice.set(g.party.id, v)); redraw.forEach(f => f()); updBtn(); };
  if (withPhone.length > 1 && can('messages')) {
    box.append(el('div', { class: 'kp-bulk' }, el('span', { text: 'Sabko:' }), ...CH.map(([v, l]) => el('button', { class: 'chip', 'data-all': v, text: l, onclick: () => setAll(v) }))), how);
  }
  if (noPhone && can('messages')) box.append(el('p', { class: 'kp-nophone', text: `📵 ${noPhone} khate mein mobile number nahi hai – unko message nahi jaayega (entry phir bhi judegi). Khata book ⋮ → "Number jodein" se ek saath jod sakte hain.` }));
  const sum = el('div', { class: 'kp-sum' }), hotBox = el('div', {});
  box.append(sum, hotBox, cards);
  const selected = () => { const n = { add: 0, change: 0, remove: 0, gave: 0, got: 0 }; for (const g of G) for (const x of g.lines) if (!x.on && x.kind === 'change') n.add++; else if (x.on) { n[x.kind]++; if (x.kind === 'add') { if (x.ref.effect === 'gave') n.gave += x.amount; else if (x.ref.effect === 'got') n.got += x.amount; } } n.total = n.add + n.change + n.remove; return n; };
  const countMsgs = () => { let sms = 0, wa = 0; for (const g of withPhone) { if (!msgLines(g).length) continue; const c = choice.get(g.party.id); if (c === 'sms' || c === 'both') sms++; if (c === 'wa' || c === 'both') wa++; } return { sms, wa }; };
  const hotLines = () => { const out = []; for (const g of G) { for (const x of g.lines) if (x.on && x.kind !== 'remove' && (x.dup === 'strong' || x.warn.some(w => w.ask))) out.push([g, x]); if (g.over && g.lines.some(x => x.on)) out.push([g, null]); } return out; };
  let seen = 0;                                                    // how many of the marked lines the owner has already been shown
  const btn = el('button', { class: 'btn ok', id: 'khPublishGo', onclick: async () => {
    const n = selected(); const hot = hotLines();
    if (n.total && hot.length > seen) {                             // first tap: show them, second tap: post
      seen = hot.length; hotBox.replaceChildren(el('div', { class: 'kp-hot', id: 'khHot' }, el('b', { text: `⚠ Pehle ye ${hot.length} dekh lein` }),
        ...hot.slice(0, 12).map(([g, x]) => el('span', { text: `${g.party.name} – ` + (x ? `${khMoney(x.amount)}: ` + (x.dup === 'strong' ? 'aisi hi entry pehle se khate mein hai' : (x.warn.find(w => w.ask) || {}).t) : `udhaar limit ${khMoney(g.party.limit)} paar`) })), hot.length > 12 ? el('span', { text: `…aur ${hot.length - 12}` }) : null,
        el('small', { text: 'Sab sahi hai to neeche dobara dabayein. Galat line ka tick hata dein.' })));
      updBtn(); hotBox.scrollIntoView({ block: 'center', behavior: 'smooth' }); return;
    }
    const undone = G.some(g => g.lines.some(x => !x.on && x.kind !== 'add'));
    if (!n.total && !undone) { Sheet.close(); return; }
    if (btn.disabled) return; btn.disabled = true;
    let res;
    try { res = await khCommit(multi, plan, G); }
    catch (e) { console.error(e); btn.disabled = false; toast('Publish nahi hua – khate mein kuch nahi badla. Dobara try karein.', 6000); return; }
    const { done, lost, total } = res; KH.sure = null; KH.pendingNotes = null;
    Sheet.onClose = null; Sheet.close();
    const jobs = [];
    if (can('messages')) for (const g of G) { const d = done.get(g.party.id); const ls = msgLines(g); const p = khParty(g.party.id); if (!d || !p || !ls.length) continue; jobs.push(...khJobsFor(p, edited.get(p.id) || khMessage(p, ls), d, choice.get(p.id), { lines: ls, edited: edited.has(p.id) })); }
    WLog.add('publish', `${multi ? 'Sab notes' : displayTitle()}: ${n.add} nayi, ${n.change} badli, ${n.remove} hatayi`);
    toast((total ? `✓ ${total} badlav khate mein jud gaye` : '✓ Note se saaf entries khate mein rakhi gayi') + (lost ? ` · ${lost} line is beech badal gayi thi (ya doosre phone se publish ho gayi), wo chhod di` : ''), lost ? 8000 : 5000, can('undoPublish') && total ? { label: 'Wapas lo', run: () => khUndoPublish() } : undefined);
    setTimeout(() => Cloud.auto(0.25), 9000);
    if (jobs.length) setTimeout(() => khSendJobs(jobs, '📨 Messages', true), 280);
  } });
  const updBtn = () => {
    const n = selected();
    sum.replaceChildren(el('span', { text: `${n.add} nayi · ${n.change} badli · ${n.remove} hategi` }), n.gave ? el('b', { class: 'kk-get', text: `Diye ${khMoney(n.gave)}` }) : '', n.got ? el('b', { class: 'kk-give', text: `Mile ${khMoney(n.got)}` }) : '');
    if (!plan.count) { btn.textContent = 'Theek hai'; return; }
    const m = countMsgs(); const parts = []; const hot = hotLines().length;
    if (m.sms) parts.push(`${m.sms} SMS`); if (m.wa) parts.push(`${m.wa} WhatsApp`);
    btn.textContent = !n.total ? '✓ Theek hai' : (hot && hot <= seen ? '✓ Dekh liya – ' : '✓ ') + (parts.length ? `${n.total} jodein + ${parts.join(' + ')}` : `${n.total} khate mein jodein`);
    how.replaceChildren(SendQ.hint(m, setAll) || '');
  };
  updBtn();
  Sheet.show(el('div', { class: 'kp' }, el('h3', { text: multi ? `📤 Sab notes ek saath publish (${plan.fileIds.size} notes)` : '📤 Publish – sab khate ek saath' }),
    el('p', { class: 'msg', text: plan.count ? `${plan.count} badlav ${G.length} khate mein. Jo nahi bhejna, uska tick hata dein.` : 'Abhi publish karne ko kuch nahi hai.' }),
    box, el('div', { class: 'sheet-actions kp-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), btn)));
}
/* The list was open for a while: notes and khata may have moved on (typing, another phone, a worker).  So the plan is
   made again now, and only the ticked lines that are still really open are posted – never twice, never a stale copy. */
async function khCommit(multi, plan, G) {
  const fresh = multi ? await khCollect() : khPlan(); let lost = 0, total = 0;
  const pool = new Map(); for (const it of fresh.adds) { const k = khAddKey(fresh.fileId, it); let a = pool.get(k); if (!a) pool.set(k, a = []); a.push(it); }
  const take = it => { const a = pool.get(khAddKey(plan.fileId, it)); return a && a.length ? a.shift() : null; };
  const chg = new Map(fresh.changes.map(c => [c[1].id + '|' + khAddKey(fresh.fileId, c[0]), c])), rem = new Map(fresh.removes.map(e => [e.id, e]));
  const parts = new Map(); const part = f => { let p = parts.get(f); if (!p) parts.set(f, p = { fileId: f, adds: [], changes: [], removes: [], detach: [], left: 0 }); return p; };
  const fidOf = it => it._fid || plan.fileId;
  for (const g of G) for (const x of g.lines) {
    if (x.kind === 'add') { const it = take(x.ref); if (!it) { if (x.on) lost++; } else if (x.on) { part(fidOf(x.ref)).adds.push(it); total++; } else part(fidOf(x.ref)).left++; }
    else if (x.kind === 'change') {
      const c = chg.get(x.ref[1].id + '|' + khAddKey(plan.fileId, x.ref[0])); if (!c) { lost++; continue; } const pt = part(fidOf(x.ref[0])); total++;
      if (x.on) pt.changes.push(c); else { pt.detach.push(c[1]); pt.adds.push(c[0]); }
    } else { const e = rem.get(x.ref.id); if (!e) { if (x.on) lost++; continue; } const pt = part(e.src ? e.src.fileId : plan.fileId); if (x.on) { pt.removes.push(e); total++; } else pt.detach.push(e); }
  }
  // lines left open in each note (not ticked, written meanwhile, no khata yet, a mistake in the line): the note stays on the "publish baaki" list
  for (const it of [...[...pool.values()].flat(), ...fresh.unknown, ...fresh.guess, ...fresh.errors]) { const p = parts.get(it._fid || fresh.fileId); if (p) p.left++; }
  const list = [...parts.values()]; let done = new Map(); if (!list.length) return { done, lost, total };
  if (list.length === 1 && !multi) done = await khApplyPlan(list[0]);
  else {                                                            // several notes: each entry stays tied to its own note and author
    const undo = { at: new Date().toISOString(), title: list.length === 1 ? khTitleOf(list[0].fileId) : `${list.length} notes`, multi: true, prevPubs: {}, ops: [] }; const back = khHold();
    try {
      for (const p of list) { const t = await khApplyPlan(p, { title: khTitleOf(p.fileId), by: khWhoOf(p.fileId), undo, noSave: true }); for (const [k, v] of t) done.set(k, (done.get(k) || []).concat(v)); }
      KH.data.lastPub = undo; await khSave();
    } catch (e) { back(); throw e; }
  }
  return { done, lost, total };
}
/* everything as it was, if something goes wrong half way */
function khHold() { const D = KH.data; const n = JSON.stringify(D); return () => { const o = khNormalize(JSON.parse(n)); for (const k of Object.keys(D)) delete D[k]; Object.assign(D, o); KH.ver++; khAfterChange(); }; }
/* The id of an entry that comes from a note line is worked out from the line itself.  Two owner phones that publish the
   same line at the same moment therefore write ONE entry, not two. */
function khHash(s) { let a = 0xdeadbeef, b = 0x41c6ce57, c = 0x9e3779b1, d = 0x5bd1e995; for (let i = 0; i < s.length; i++) { const x = s.charCodeAt(i); a = Math.imul(a ^ x, 2654435761); b = Math.imul(b ^ x, 1597334677); c = Math.imul(c ^ x, 2246822507); d = Math.imul(d ^ x, 3266489909); } a ^= b >>> 15; b ^= c >>> 13; c ^= d >>> 16; d ^= a >>> 14; return [a, b, c, d].map(v => (v >>> 0).toString(36).padStart(7, '0')).join(''); }
function khLineId(fileId, it, used) { const base = 'ke_n' + khHash([fileId, it.sheetId, it.date, it.party.id, it.amount, it.reason, it.flip ? 1 : 0].join('|')); let id = base, n = 1; while (used.has(id)) id = base + '_' + (++n); used.add(id); return id; }
function khPreviewMsg(p, g, after) {
  const save = khMaps().bal.get(p.id); khMaps().bal.set(p.id, after);
  try { return khMessage(p, g.lines); } finally { khMaps().bal.set(p.id, save); }
}
/* the short SMS as it will go out (one SMS, 160 letters) */
function khSmsPreview(p, lines, after) {
  const M = khMaps().bal, save = M.get(p.id); if (after !== undefined) M.set(p.id, after);
  try { return khSmsText(p, lines, settings.khataLink && settings.khataLinkSms !== false && (Live.on() || p.lid) ? Live.url(p.lid || 'abcdefghjkmnpq') : ''); } finally { M.set(p.id, save); }
}
function khSmsHint(p, lines, ta) {
  if (settings.smsShort === false) return null; const first = ta.value; const box = el('div', { class: 'kp-smsp' });
  const draw = () => { const t = ta.value === first ? khSmsPreview(p, lines) : smsPlain(ta.value.replace(/^.*\{link\}.*$/gm, '')); box.replaceChildren(el('b', { text: ta.value === first ? 'SMS mein chhota message jaayega:' : `SMS mein bhi yahi jaayega (${smsParts(t)} SMS)` }), ta.value === first ? el('span', { text: t }) : ''); };
  ta.addEventListener('input', draw); draw(); return box;
}
async function khApplyPlan(plan, opt = {}) {
  const back = opt.noSave ? null : khHold();
  try { return await khApply(plan, opt); } catch (e) { if (back) back(); throw e; }
}
async function khApply(plan, opt) {
  const now = new Date().toISOString(); const touched = new Map(); const cur = new Map(KH.data.entries.map(e => [e.id, e])), used = new Set(cur.keys());
  const adds = plan.adds.filter(it => khParty(it.party.id)), changes = plan.changes.map(([it, e]) => [it, cur.get(e.id)]).filter(x => x[1] && !x[1].deleted && khParty(x[0].party.id)), alive = l => (l || []).map(e => cur.get(e.id)).filter(e => e && !e.deleted);
  const left = plan.left !== undefined ? plan.left : (plan.unknown || []).length + (plan.errors || []).length + (plan.guess || []).length;
  const wid = typeof teamNoteUid === 'function' ? teamNoteUid(plan.fileId) : '';
  const mark = (pid, id) => { let a = touched.get(pid); if (!a) touched.set(pid, a = []); a.push(id); };
  const title = opt.title || displayTitle();
  const src = it => ({ fileId: plan.fileId, fileTitle: title, sheetId: it.sheetId, sheetName: it.sheetName, line: it.raw, pos: it.i, x: it.x, formula: it.formula, date: it.date });
  const undo = opt.undo || { at: now, fileId: plan.fileId, title, prevPub: KH.data.pub[plan.fileId] || null, ops: [] };
  if (opt.undo) opt.undo.prevPubs[plan.fileId] = KH.data.pub[plan.fileId] || null;
  const by = opt.by !== undefined ? opt.by : khWhoOf(plan.fileId);
  const snap = e => ({ partyId: e.partyId, date: e.date, amount: e.amount, effect: e.effect, flip: e.flip, reason: e.reason, reasonName: e.reasonName, src: e.src ? Object.assign({}, e.src) : null, updatedAt: e.updatedAt, histLen: (e.hist || []).length });
  for (const it of adds) {
    const e = { id: khLineId(plan.fileId, it, used), partyId: it.party.id, date: it.date, amount: it.amount, effect: it.effect, flip: !!it.flip, reason: it.reason, reasonName: it.reasonName, mode: it.mode || '', note: '', src: src(it), createdAt: now, updatedAt: now, hist: [], msgs: [], by: by || workerName() || undefined, wid: wid || undefined };
    KH.data.entries.push(e); mark(e.partyId, e.id); undo.ops.push({ t: 'add', id: e.id });
  }
  for (const [it, e] of changes) {
    undo.ops.push({ t: 'chg', id: e.id, before: snap(e) });
    (e.hist = e.hist || []).push({ at: now, amount: e.amount, effect: e.effect, reasonName: e.reasonName, date: e.date, partyId: e.partyId });
    Object.assign(e, { partyId: it.party.id, date: it.date, amount: it.amount, effect: it.effect, flip: !!it.flip, reason: it.reason, reasonName: it.reasonName, src: src(it), updatedAt: now }); if (it.mode) e.mode = it.mode;
    mark(e.partyId, e.id);
  }
  for (const e of alive(plan.removes)) { undo.ops.push({ t: 'rem', id: e.id, before: snap(e) }); (e.hist = e.hist || []).push({ at: now, kind: 'removed', amount: e.amount, by: workerName() }); e.deleted = now; e.updatedAt = now; mark(e.partyId, e.id); }
  for (const e of alive(plan.detach)) { undo.ops.push({ t: 'det', id: e.id, before: snap(e) }); if (e.src) e.src = Object.assign({}, e.src, { detached: now }); e.updatedAt = now; }
  KH.data.pub[plan.fileId] = left ? '' : now;                        // '' = something in this note is still open, keep it on the list
  if (!opt.undo) KH.data.lastPub = undo;
  if (!opt.noSave) await khSave();
  return touched;
}

/* =====================================================================
   KHATA BOOK SCREENS (look & feel of a khata app)
   ===================================================================== */
const khCls = b => b > 0.5 ? 'get' : b < -0.5 ? 'give' : 'clear';
const khWord = b => b > 0.5 ? 'lena hai' : b < -0.5 ? 'dena hai' : 'barabar';
function khAvatar(p, big) { return el('span', { class: 'kk-av ' + (p.type === 'supplier' ? 'sup' : 'cus') + (big ? ' big' : ''), text: khInitials(p.name) }); }
const KHU = (() => { let u = {}; try { u = JSON.parse(LS.get('cnf_khata_ui', '{}')) || {}; } catch (e) {} return Object.assign({ type: 'all', sort: 'recent', filter: 'all', q: '', pid: null, rep: { pid: null, period: 'month', from: '', to: '', q: '' } }, u, { q: '', pid: null }); })();
const khSaveUi = () => LS.set('cnf_khata_ui', JSON.stringify({ type: KHU.type, sort: KHU.sort }));
function khOpenParty(pid) { KHU.pid = pid; KHU.sel = null; KHU.more = 0; if (pageStack.includes('kparty')) { const pg = $('#pages .page[data-page="kparty"]'); if (pg) renderPage(pg, 'kparty'); } else openPage('kparty'); }
async function openKhata() { closeSidebar(); if (document.activeElement === ED) ED.blur(); await khLoad(); if (pageStack.includes('khata')) return; openPage('khata'); }

/* ---- list of all khata ---- */
function khRenderList(body) {
  const D = KH.data || khNormalize(null); const M = khMaps();
  const wrap = el('div', { class: 'kk' });
  if (!settings.khataOn) wrap.append(el('div', { class: 'kk-off' }, el('b', { text: 'Khata book band hai' }), el('span', { text: 'Chalu karne par note ki entries apne aap khate mein jaa sakti hain.' }), el('button', { class: 'btn ok', text: 'Chalu karein', onclick: () => { setSetting('khataOn', true); refreshKhataPages(); render(true); } })));
  const hasSup = D.parties.some(p => p.type === 'supplier');
  if (!hasSup && KHU.type === 'supplier') KHU.type = 'all';
  if (hasSup) wrap.append(el('div', { class: 'kk-tabs' }, ...[['all', 'Sab'], ['customer', 'Grahak'], ['supplier', 'Supplier']].map(([v, l]) => el('button', { class: KHU.type === v ? 'on' : '', 'data-type': v, text: l, onclick: () => { KHU.type = v; khSaveUi(); refreshKhataPages(); } }))));
  const pool = D.parties.filter(p => KHU.type === 'all' || p.type === KHU.type);
  let get = 0, give = 0; for (const p of pool) { const b = M.bal.get(p.id) || 0; if (b > 0.5) get += b; else if (b < -0.5) give -= b; }
  wrap.append(el('div', { class: 'kk-sum' },
    el('div', { class: 'kk-sum-top' },
      el('button', { class: 'half', onclick: () => { KHU.filter = KHU.filter === 'give' ? 'all' : 'give'; refreshKhataPages(); } }, el('span', { text: 'Aapko dene hain' }), el('b', { class: 'v give', text: khMoney(give) })),
      el('span', { class: 'sep' }),
      el('button', { class: 'half', onclick: () => { KHU.filter = KHU.filter === 'get' ? 'all' : 'get'; refreshKhataPages(); } }, el('span', { text: 'Aapko milenge' }), el('b', { class: 'v get', text: khMoney(get) }))),
    el('div', { class: 'kk-sum-btns' },
      el('button', { class: 'kk-sum-rep', text: '📄 Report', onclick: () => { KHU.rep.pid = null; openPage('kreport'); } }),
      get > 0.5 ? el('button', { class: 'kk-sum-rep', id: 'khRemindAll', text: '📨 Sabko yaad dilayein', onclick: () => khBulkRemind() }) : null)));
  if (D.parties.length && can('khataBalance')) { const vn = khDueList().filter(x => x.d && x.d.n <= 0).length, q = (ic, l, pg, n, id) => el('button', { id, onclick: () => openPage(pg) }, el('span', { text: ic }), l, n ? el('i', { class: 'kk-n', text: String(n) }) : '');
    wrap.append(el('div', { class: 'kk-acts kk-quick' }, q('🏃', 'Vasooli', 'kvasooli', vn, 'khQVas'), q('📅', 'Din ka hisaab', 'kday', 0, 'khQDay'), can('messages') ? q('📨', 'Messages', 'ksent', SendQ.open().length, 'khQMsg') : '', can('khataEdit') ? q('🛡', 'Jaanch', 'khealth', 0, 'khQHealth') : '')); }
  if (typeof teamTroubles === 'function') { const T = teamTroubles().filter(x => x.bad); if (T.length) wrap.append(el('button', { class: 'kk-pend kk-cloud kk-bad', id: 'khTrouble', onclick: () => openPage('team') }, el('span', { text: '⚠' }), el('span', { class: 'm' }, el('b', { text: T[0].t }), el('small', { text: T[0].sub })), el('span', { text: '›' }))); }
  // today at a glance
  const t = khToday(); let tg = 0, tm = 0, tn = 0;
  for (const e of D.entries) if (!e.deleted && e.date === t && (KHU.type === 'all' || (M.byId.get(e.partyId) || {}).type === KHU.type)) { tn++; if (e.effect === 'gave') tg += e.amount; else if (e.effect === 'got') tm += e.amount; }
  if (tn) wrap.append(el('button', { class: 'kk-today', onclick: () => { KHU.day = t; openPage('kday'); } }, el('span', { text: `Aaj ${tn} entry` }), el('b', { class: 'kk-get', text: 'Diye ' + khMoney(tg) }), el('b', { class: 'kk-give', text: 'Mile ' + khMoney(tm) })));
  // unpublished changes in the open note
  if (state.fileId && settings.khataOn) { try { const pl = khPlan(); if (pl.count || khOpen(pl)) wrap.append(el('button', { class: 'kk-pend', onclick: () => { closeAllPages(); setTimeout(khPublishFlow, 300); } }, el('span', { text: '📤' }), el('span', { class: 'm' }, el('b', { text: pl.count ? `"${displayTitle()}" mein ${pl.count} badlav publish baaki` : `"${displayTitle()}" mein ${khOpen(pl)} line pakki karni hain` }), khOpen(pl) ? el('small', { text: [pl.unknown.length ? `${new Set(pl.unknown.map(i => i.key)).size} naam ka khata nahi bana (⚠)` : '', pl.guess.length ? `${pl.guess.length} naam pakka karein (?)` : '', pl.errors.length ? `${pl.errors.length} line mein galti (!)` : ''].filter(Boolean).join(' · ') }) : null), el('span', { text: '›' }))); } catch (e) { console.error(e); } }
  const pend = el('div', { class: 'kk-pend-list' });
  const drawPend = list => pend.replaceChildren(...(list.length ? [el('div', { class: 'kk-pend-h', text: `📤 Doosre notes mein publish baaki (${list.length})` }),
    can('publish') ? el('button', { class: 'kk-pend kk-pall', id: 'khPublishAll', onclick: () => { closeAllPages(); setTimeout(khPublishAll, 250); } }, el('span', { class: 'm' }, el('b', { text: 'Sab notes ek saath publish karein' }), el('small', { text: 'Ek hi list – har grahak ki entries jud kar, har line par likhne wale ka naam' })), el('span', { text: '›' })) : null,
    ...list.slice(0, 8).map(n => el('button', { class: 'kk-pend', 'data-fid': n.id, onclick: () => khOpenAndPublish(n.id) }, el('span', { class: 'm' }, el('b', { text: (khWhoOf(n.id) ? '👤 ' + khWhoOf(n.id) + ' · ' : '') + n.title }), el('small', { text: `${n.n ? n.n + ' badlav · ' : ''}${n.unk ? `⚠ ${n.unk} line pakki karni hain · ` : ''}${khAgo(n.at)}` })), el('span', { text: 'Publish ›' })))] : []));
  if (settings.khataOn) {
    const P = KH.pendingNotes;
    if (P && P.ver === KH.ver && Date.now() - P.at < 60000) drawPend(P.list);
    else khScanNotes().then(drawPend).catch(e => console.error(e));
  }
  wrap.append(pend);
  if (Native.on && GD.on && /^(login|full|empty)$/.test(GD.st.err || '') && GD.allowed()) wrap.append(el('button', { class: 'kk-pend kk-cloud', id: 'khGoogle', onclick: () => openPage('gmail') }, el('span', { text: '⚠' }), el('span', { class: 'm' }, el('b', { text: 'Google par sync ruk gaya hai' }), el('small', { text: GD.errText(GD.st.err) })), el('span', { text: '›' })));
  else if (Native.on && !dataSafe() && GD.allowed()) wrap.append(el('button', { class: 'kk-pend kk-cloud', id: 'khCloud', onclick: () => openPage('gmail') }, el('span', { text: '☁️' }), el('span', { class: 'm' }, el('b', { text: 'Data sirf is phone mein hai' }), el('small', { text: 'Gmail se login karein – phone kho jaaye tab bhi sab bachega' })), el('span', { text: '›' })));
  else if (Native.on && !GD.on && settings.cloudErr === 'lost' && can('backup')) wrap.append(el('button', { class: 'kk-pend kk-cloud', onclick: () => Cloud.setup() }, el('span', { text: '⚠' }), el('span', { class: 'm' }, el('b', { text: 'Drive backup ruk gaya hai' }), el('small', { text: 'Tap karke jagah dobara chunein' })), el('span', { text: '›' })));
  const q = el('input', { type: 'search', class: 'kk-q', placeholder: 'Naam ya number khojein', value: KHU.q, autocomplete: 'off' });
  const listBox = el('div', { class: 'kk-list' });
  const drawList = () => {
    const s = khNorm(KHU.q); const sd = KHU.q.replace(/\D/g, '');
    let arr = pool.filter(p => (!s || khNorm([p.name, ...(p.aliases || [])].join(' ')).includes(s) || (sd.length >= 3 && String(p.phone || '').replace(/\D/g, '').includes(sd))));
    if (KHU.filter !== 'all') arr = arr.filter(p => khCls(M.bal.get(p.id) || 0) === KHU.filter);
    const bal = p => M.bal.get(p.id) || 0;
    const sorts = { recent: (a, b) => (M.last.get(b.id) || '').localeCompare(M.last.get(a.id) || ''), high: (a, b) => Math.abs(bal(b)) - Math.abs(bal(a)), low: (a, b) => Math.abs(bal(a)) - Math.abs(bal(b)), name: (a, b) => a.name.localeCompare(b.name), old: (a, b) => (M.last.get(a.id) || '').localeCompare(M.last.get(b.id) || '') };
    arr.sort(sorts[KHU.sort] || sorts.recent);
    if (!arr.length) { listBox.replaceChildren(el('div', { class: 'kk-empty' }, D.parties.length ? el('span', { text: 'Koi khata nahi mila.' }) : el('div', {}, el('b', { text: 'Abhi koi khata nahi hai' }), el('p', { text: 'Note mein naam ke saath entry likhein, jaise  gopi 12+7.  Answer ke aage ⚠ pe tap karke khata banayein, phir 📤 Publish dabayein.' })))); return; }
    listBox.replaceChildren(...arr.slice(0, 500).map(p => {
      const b = bal(p); const c = khCls(b);
      return el('button', { class: 'kk-row', 'data-pid': p.id, onclick: () => khOpenParty(p.id) }, khAvatar(p),
        el('span', { class: 'mid' }, el('b', { text: p.name }), el('span', { text: [p.type === 'supplier' ? 'Supplier' : '', khAgo(M.last.get(p.id))].filter(Boolean).join(' · ') })),
        el('span', { class: 'kk-amt ' + c }, el('b', { text: khMoney(b) }), c === 'get' && khHasPhone(p.phone) ? el('span', { class: 'kk-rem', text: 'YAAD DILAYEIN ›', onclick: e => { e.stopPropagation(); khRemind(p); } }) : el('span', { text: khWord(b) })));
    }));
  };
  q.addEventListener('input', () => { KHU.q = q.value; drawList(); });
  const showing = KHU.filter !== 'all' ? el('div', { class: 'kk-showing' }, el('span', { text: 'Dikh rahe: ' + { get: 'Aapko milenge', give: 'Aapko dene hain', clear: 'Barabar' }[KHU.filter] }), el('button', { text: '✕', onclick: () => { KHU.filter = 'all'; refreshKhataPages(); } })) : null;
  wrap.append(el('div', { class: 'kk-search' }, q, el('button', { class: 'kk-fbtn', text: '⚙ Filter', onclick: khFilterSheet })), showing || '', listBox);
  if (can('partyAdd')) wrap.append(el('button', { class: 'kk-fab', id: 'khAdd', text: '＋ Naya khata', onclick: () => khPartyForm(null, p => p && khOpenParty(p.id), { type: KHU.type === 'supplier' ? 'supplier' : 'customer' }) }));
  body.replaceChildren(wrap); drawList();
}
function khFilterSheet() {
  const f = el('div', { class: 'chips' }), s = el('div', { class: 'menu-list' });
  const drawF = () => f.replaceChildren(...[['all', 'Sab'], ['get', 'Aapko milenge'], ['give', 'Aapko dene hain'], ['clear', 'Barabar']].map(([v, l]) => el('button', { class: 'chip' + (KHU.filter === v ? ' active' : ''), text: l, onclick: () => { KHU.filter = v; drawF(); } })));
  const drawS = () => s.replaceChildren(...[['recent', 'Sabse naya pehle'], ['high', 'Sabse zyada rakam'], ['name', 'Naam se (A–Z)'], ['old', 'Sabse purana pehle'], ['low', 'Sabse kam rakam']].map(([v, l]) => el('button', { class: 'menu-item' + (KHU.sort === v ? ' on' : ''), onclick: () => { KHU.sort = v; khSaveUi(); drawS(); } }, el('span', { class: 'ic', text: KHU.sort === v ? '◉' : '○' }), el('span', { text: l }))));
  drawF(); drawS();
  Sheet.show(el('div', {}, el('h3', { text: 'Filter aur kram' }), el('label', { class: 'lbl', text: 'Dikhayein' }), f, el('label', { class: 'lbl', text: 'Kram' }), s,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', text: 'Theek hai', onclick: () => Sheet.close() }))), () => refreshKhataPages());
}

/* ---- one party's khata ---- */
function khRenderParty(body, pg) {
  const p = khParty(KHU.pid);
  if (!p) { body.replaceChildren(el('div', { class: 'kk-empty', text: 'Ye khata nahi mila.' })); return; }
  const t = pg && pg.querySelector('.page-title'); if (t) t.textContent = p.name;
  const b = khBalance(p.id), c = khCls(b);
  const wrap = el('div', { class: 'kk' });
  wrap.append(el('div', { class: 'kk-phead' },
    el('div', { class: 'kk-pid' }, khAvatar(p, true), el('div', { class: 'mid' }, el('div', { class: 'nm' }, el('b', { text: p.name }), el('span', { class: 'kk-type', text: p.type === 'supplier' ? 'Supplier' : 'Grahak' })),
      el('button', { class: 'kk-set', text: '⚙ Settings', onclick: () => khPartyMenu(p) })),
      khHasPhone(p.phone) ? el('button', { class: 'kk-call', 'aria-label': 'Call', text: '📞', onclick: () => openLink('tel:' + String(p.phone).replace(/[^\d+]/g, '')) }) : null),
    el('div', { class: 'kk-pbal ' + c }, el('span', {}, c === 'get' ? 'Aapko milenge' : c === 'give' ? 'Aapko dene hain' : 'Hisaab barabar', c === 'get' && can('khataBalance') ? el('small', { text: khAgeText(khAges().get(p.id)) }) : ''), el('b', { text: khMoney(b) }))));
  const due = khDue(p), lim = +p.limit || 0; if (can('khataBalance') && (c === 'get' || lim)) wrap.append(el('div', { class: 'kk-info' },
    c === 'get' ? el('button', { class: 'chip' + (due ? ' ' + due.st : ''), id: 'khDueBtn', text: due ? '📅 ' + khDueText(due) + (due.amt ? ` · ${khMoney(due.amt)}` : '') : '📅 Kab dega? Wada likhein', onclick: () => khDueSheet(p) }) : '',
    lim ? el('button', { class: 'chip' + (b > lim + 0.5 ? ' late' : ''), text: b > lim + 0.5 ? `Limit ${khMoney(lim)} se ${khMoney(b - lim)} zyada` : `Limit ${khMoney(lim)} · ${khMoney(lim - Math.max(0, b))} aur de sakte hain`, onclick: () => can('partyEdit') && khPartyForm(p) }) : ''));
  if (typeof teamWorker === 'function' && teamWorker()) {                    // worker: his own lines still waiting for the owner
    const box = el('div', { class: 'kk-mine' }); wrap.append(box);
    teamMyPending(p.id).then(list => { if (!list.length) return; const sum = list.reduce((a2, x) => a2 + (x.it.effect === 'got' ? -x.it.amount : x.it.effect === 'gave' ? x.it.amount : 0), 0);
      box.replaceChildren(el('b', { text: `⏳ Aapki likhi – owner ke publish ka intezaar (${list.length})` }), ...list.slice(0, 20).map(x => el('div', { class: 'kk-mine-r' }, el('span', { text: `${khShortDate(x.it.date)} · ${x.it.raw}` }), el('small', { text: x.title }))),
        el('div', { class: 'kk-mine-t', text: `Publish ke baad baaki: ${khMoney(khBalance(p.id) + sum)} ${khWord(khBalance(p.id) + sum)}` })); });
  }
  wrap.append(el('div', { class: 'kk-acts' },
    el('button', { onclick: () => { KHU.rep.pid = p.id; openPage('kreport'); } }, el('span', { text: '📄' }), 'Report'),
    el('button', { onclick: () => khRemind(p, 'wa') }, el('span', { text: '💬' }), 'WhatsApp'),
    el('button', { onclick: () => khRemind(p, 'sms') }, el('span', { text: '✉️' }), 'SMS'),
    el('button', { id: 'khLinkBtn', onclick: () => khLinkMenu(p) }, el('span', { text: '🔗' }), 'Link'),
    el('button', { id: 'khCardBtn', onclick: () => khSharePayCard(p) }, el('span', { text: '🖼' }), 'QR photo')));
  const rows = khWithRunning(khPartyEntries(p.id), p.id);
  const sel = KHU.sel && KHU.sel.pid === p.id ? KHU.sel : null;
  if (sel) {
    const ids = sel.ids; const n = ids.size;
    wrap.append(el('div', { class: 'kk-selbar' },
      el('button', { class: 'kk-selx', 'aria-label': 'Cancel', text: '✕', onclick: () => { KHU.sel = null; refreshKhataPages(); } }),
      el('b', { text: n ? `${n} chuni` : 'Entry chunein' }),
      el('button', { class: 'kk-selall', text: n === rows.length ? 'Koi nahi' : 'Sab chunein', onclick: () => { if (n === rows.length) ids.clear(); else rows.forEach(r => ids.add(r.e.id)); refreshKhataPages(); } }),
      el('button', { class: 'kk-seldel', id: 'khSelDel', disabled: !n, text: 'Delete', onclick: async () => { const list = rows.filter(r => ids.has(r.e.id)).map(r => r.e); if (await khDeleteEntries(list)) { KHU.sel = null; refreshKhataPages(); } } })));
  }
  if (Math.abs(+p.opening || 0) >= 0.5) wrap.append(el('div', { class: 'kk-open' }, `Shuru ka baaki: `, el('b', { class: 'kk-' + khCls(+p.opening), text: khMoney(+p.opening) + ' ' + khWord(+p.opening) })));
  if (rows.length) {
    wrap.append(el('div', { class: 'kk-cols' }, el('span', { text: 'ENTRY' }), el('span', { class: 'gave', text: 'AAPNE DIYE' }), el('span', { class: 'got', text: 'AAPKO MILE' })));
    let day = ''; const lim = KHU.more || 300; const list = rows.slice(-lim).reverse();
    const frag = document.createDocumentFragment();
    for (const r of list) {
      if (r.e.date !== day) { day = r.e.date; frag.append(el('div', { class: 'kk-day', text: khDayHead(day) })); }
      frag.append(khEntryRow(r.e, r.run, false, sel));
    }
    wrap.append(frag);
    if (rows.length > lim) wrap.append(el('button', { class: 'kk-more', id: 'khMore', text: `Purani ${Math.min(500, rows.length - lim)} entry aur dikhayein (${rows.length - lim} baaki)`, onclick: () => { KHU.more = lim + 500; refreshKhataPages(); } }));
  } else wrap.append(el('div', { class: 'kk-empty', text: 'Abhi koi entry nahi. Neeche button se entry daalein, ya note mein naam likh kar Publish karein.' }));
  if (can('khataAdd')) wrap.append(el('div', { class: 'kk-btns' },
    el('button', { class: 'btn kk-gave', id: 'khGave', text: 'AAPNE DIYE ₹', onclick: () => khEntryForm({ pid: p.id, effect: 'gave' }) }),
    el('button', { class: 'btn kk-got', id: 'khGot', text: 'AAPKO MILE ₹', onclick: () => khEntryForm({ pid: p.id, effect: 'got' }) })));
  body.replaceChildren(wrap);
}
function khEntryRow(e, run, withName, sel) {
  const r = khReasonOf(e); const p = withName ? khParty(e.partyId) : null;
  const desc = [r.name, e.mode === 'upi' ? 'UPI/Bank' : e.mode === 'cash' ? 'Cash' : '', e.note].filter(Boolean).join(' · ');
  const on = sel && sel.ids.has(e.id);
  const row = el('button', { class: 'kk-e' + (e.effect === 'none' ? ' rec' : '') + (sel ? ' selm' : '') + (on ? ' sel' : ''), 'data-eid': e.id, onclick: () => {
      if (sel) { if (sel.ids.has(e.id)) sel.ids.delete(e.id); else sel.ids.add(e.id); refreshKhataPages(); return; }
      khEntryDetail(e);
    }, oncontextmenu: ev => {                                       // long-press → select many
      ev.preventDefault(); if (withName || sel || !can('khataEdit')) return;
      KHU.sel = { pid: e.partyId, ids: new Set([e.id]) }; if (navigator.vibrate) try { navigator.vibrate(18); } catch (x) {} refreshKhataPages();
    } },
    sel ? el('span', { class: 'kk-ck' + (on ? ' on' : '') }) : null,
    el('span', { class: 'l' },
      el('span', { class: 'when', text: (withName ? khShortDate(e.date) + ' · ' : '') + khTime(e.createdAt) + (e.src ? ' · note' : '') + (e.src && e.src.lock === 'edit' ? ' (badli)' : '') + (e.by && !(typeof teamWorker === 'function' && teamWorker()) ? ' · ' + e.by : '') + (e.msgs && e.msgs.some(m => m.ok) ? ' · msg ✓' : '') }),
      p ? el('b', { class: 'who', text: p.name }) : null,
      el('span', { class: 'what' }, el('i', { class: 'dot', style: `background:${r.color}` }), desc),
      e.effect === 'none' ? el('span', { class: 'kk-bal rec', text: 'Record: ' + khMoney(e.amount) }) : run != null ? el('span', { class: 'kk-bal ' + khCls(run), text: 'Baaki ' + khMoney(run) }) : null),
    el('span', { class: 'c gave', text: e.effect === 'gave' ? khMoney(e.amount) : '' }),
    el('span', { class: 'c got', text: e.effect === 'got' ? khMoney(e.amount) : '' }));
  return row;
}
function khPartyMenu(p) {
  dialogMenu('⚙ ' + p.name, [
    can('partyEdit') ? { key: 'edit', icon: '✏️', label: 'Naam, number, purana baaki badlein' } : null,
    can('messages') ? { key: 'remind', icon: '💬', label: 'Baaki ki yaad dilayein', sub: can('khataBalance') ? khBalanceLine(khBalance(p.id)) : '' } : null,
    can('reports') ? { key: 'report', icon: '📄', label: 'Report / statement' } : null,
    can('khataEdit') && khPartyEntries(p.id).length ? { key: 'select', icon: '☑', label: 'Entry chun kar delete karein', sub: 'Ya kisi entry ko der tak dabayein' } : null,
    can('khataEdit') && khPartyEntries(p.id).length ? { key: 'clear', icon: '🧹', label: 'Is khate ki sab entry hatayein', sub: 'Khata (naam, number) bana rahega', danger: true } : null,
    can('khataEdit') && KH.data.entries.some(e => e.partyId === p.id && e.deleted && !e.reset && !e.undone) ? { key: 'trash', icon: '♻', label: 'Delete ki gayi entries', sub: 'Galti se hati entry wapas laayein' } : null,
    can('khataEdit') && can('partyDelete') && KH.data.parties.length > 1 ? { key: 'merge', icon: '🔗', label: 'Doosra khata isme jodein', sub: 'Ek aadmi ke do khate ban gaye hon to' } : null,
    can('partyDelete') ? { key: 'del', icon: '🗑', label: 'Khata delete karein', sub: 'Khata book ⋮ → Delete kiye khate se wapas aa sakta hai', danger: true } : null
  ]).then(k => {
    if (k === 'merge') { khMergeSheet(p); return; }
    if (k === 'edit') khPartyForm(p);
    else if (k === 'remind') khRemind(p);
    else if (k === 'report') { KHU.rep.pid = p.id; openPage('kreport'); }
    else if (k === 'del') khDeleteParty(p);
    else if (k === 'select') { KHU.sel = { pid: p.id, ids: new Set() }; refreshKhataPages(); }
    else if (k === 'clear') khDeleteEntries(khPartyEntries(p.id), { ask: true });
    else if (k === 'trash') khTrashSheet(p);
  });
}
async function khDeleteParty(p) {
  const n = khPartyEntries(p.id).length;
  const ok = await dialogConfirm({ title: `"${p.name}" ka khata delete karein?`, message: n ? `${n} entry bhi hat jaayengi. Note mein ye naam phir se ⚠ dikhega.` : 'Ye khata hat jaayega.', okText: 'Delete', danger: true });
  if (!ok) return;
  const now = new Date().toISOString();
  const removed = KH.data.entries.filter(e => e.partyId === p.id && !e.deleted);
  for (const e of removed) { e.deleted = now; e.delParty = p.name; e.updatedAt = now; }
  khBin(p); KH.data.parties = KH.data.parties.filter(x => x.id !== p.id);
  await khSave();
  if (pageStack.includes('kparty')) Overlays.remove('page:kparty');
  toast(`"${p.name}" ka khata delete hua`, 5000, { label: 'Undo', run: () => khUnbin(p.id) });
}
/* bring a deleted khata back, with the entries that were deleted together with it */
async function khUnbin(id) {
  const b = (KH.data.bin || []).find(x => x.p.id === id); if (!b) return false; const now = new Date().toISOString();
  if (!khParty(id)) { const clash = khNameTaken([b.p.name, ...(b.p.aliases || [])], id); KH.data.parties.push(Object.assign(JSON.parse(JSON.stringify(b.p)), { updatedAt: now }, clash ? { name: b.p.name + ' (purana)', aliases: [] } : {})); }
  KH.data.bin = KH.data.bin.filter(x => x !== b); let n = 0; for (const e of KH.data.entries) if (e.partyId === id && e.deleted && e.delParty) { delete e.deleted; delete e.delParty; e.updatedAt = now; n++; }
  await khSave(); toast(`"${b.p.name}" wapas aa gaya ✓` + (n ? ` · ${n} entry` : '')); return true;
}
/* delete one or many entries (also ones that came from a note – that note line is then never published again) */
async function khDeleteEntries(list, opts = {}) {
  list = list.filter(e => e && !e.deleted); if (!list.length) return false;
  if (!need('khataEdit')) return false;
  const sum = list.reduce((a, e) => a + (e.effect === 'gave' ? e.amount : e.effect === 'got' ? -e.amount : 0), 0);
  if (!opts.noAsk && (list.length > 1 || opts.ask)) {
    const ok = await dialogConfirm({ title: `${list.length} entry delete karein?`, message: (can('khataBalance') && Math.abs(sum) >= 0.5 ? `Baaki ${khMoney(sum)} ${sum > 0 ? 'kam' : 'zyada'} ho jaayega.\n` : '') + 'Note se aayi entries dobara publish nahi hongi. Turant "Undo" se wapas la sakte hain.', okText: 'Delete', danger: true });
    if (!ok) return false;
  }
  const now = new Date().toISOString(); const before = new Map(list.map(e => [e.id, e.src]));
  for (const e of list) {
    e.deleted = now; e.updatedAt = now; (e.hist = e.hist || []).push({ at: now, kind: 'removed', amount: e.amount, by: workerName() || undefined });
    if (e.src && !e.src.detached) e.src = Object.assign({}, e.src, { lock: 'del', date: e.src.date || e.date });
  }
  WLog.add('khata', `${list.length} entry delete`);
  await khSave();
  toast(list.length > 1 ? `${list.length} entry delete hui` : 'Entry delete hui', 6000, { label: 'Undo', run: async () => { const t2 = new Date().toISOString(); for (const e of KH.data.entries) if (before.has(e.id) && e.deleted) { delete e.deleted; e.src = before.get(e.id); e.updatedAt = t2; if (e.hist && e.hist.length && e.hist[e.hist.length - 1].kind === 'removed') e.hist.pop(); } await khSave(); toast('Wapas aa gayi ✓'); } });
  return true;
}
function khTrashSheet(p) {
  const list = KH.data.entries.filter(e => e.partyId === p.id && e.deleted && !e.reset && !e.undone).sort((a, b) => String(b.deleted).localeCompare(String(a.deleted))).slice(0, 200);
  const box = el('div', { class: 'kb-rlist' });
  const draw = () => box.replaceChildren(...list.filter(e => e.deleted).map(e => el('div', { class: 'kb-rrow' },
    el('span', { class: 'nm' }, `${khShortDate(e.date)} · ${khReasonOf(e).name} · ${khMoney(e.amount)}`, el('small', { style: 'display:block;font-weight:400;color:var(--text-2)', text: `hataya: ${khAgo(e.deleted)}` })),
    el('button', { class: 'chip', text: 'Wapas', onclick: async () => { delete e.deleted; e.updatedAt = new Date().toISOString(); if (e.src && e.src.lock === 'del') { e.src = Object.assign({}, e.src); delete e.src.lock; } if (e.hist && e.hist.length && e.hist[e.hist.length - 1].kind === 'removed') e.hist.pop(); await khSave(); toast('✓ Entry wapas aa gayi'); draw(); } }))));
  draw();
  Sheet.show(el('div', {}, el('h3', { text: '♻ Delete ki gayi entries · ' + p.name }), el('p', { class: 'msg', text: 'Note se aayi entry wapas laane par note ki line phir se khate se jud jaati hai.' }), box,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Band', onclick: () => Sheet.close() }))));
}
/* "Note saaf karke naya likha":  when the published lines of a tab vanish in one go (select-all + delete, paste over
   them) or the tab becomes empty, those khata entries stay exactly as they are (no longer tied to the note) – whatever
   is written next is NEW and gets added.  Before this, the new lines were taken as edits of the old ones
   (Gopi 100 → 30) and the missing ones were deleted.  Undo (↶) right after brings the link back. */
const KHW = { key: '', text: '', undo: null };
function khWatchRewrite() {
  const sh = state.sheets[state.sheetIdx]; if (!sh || !state.fileId || !KH.data) return;
  const key = state.fileId + '|' + sh.id; const text = ED.value;
  if (KHW.key !== key) { KHW.key = key; KHW.text = text; KHW.undo = null; return; }
  const prev = KHW.text; if (prev === text) return; KHW.text = text;
  if (KHW.undo && text === KHW.undo.text) {                          // undo of the clear
    const ids = new Set(KHW.undo.list.map(e => e.id)), t2 = new Date().toISOString();
    for (const e of KH.data.entries) if (ids.has(e.id) && e.src && e.src.detached === KHW.undo.at) { e.src = Object.assign({}, e.src); delete e.src.detached; delete e.src.cleared; e.updatedAt = t2; }
    KHW.undo = null; khSave(); toast('↶ Note wapas aaya – entries phir se note se judi'); return;
  }
  const list = khDetectRewrite(state.fileId, sh.id, prev, text); if (!list) return;
  KHW.undo = { text: prev, at: list.at, list: list.list };
  khSave();
  toast(`Note saaf hua – pichhli ${list.list.length} entry khate mein waise hi rahengi. Ab jo likhenge wo nayi entry banegi.`, 6000);
}
function khDetectRewrite(fileId, sheetId, prev, text) {
  if (!KH.data) return null;
  const pub = (khMaps().byFile.get(fileId) || []).filter(e => e.src.sheetId === sheetId && !e.src.lock);
  if (!pub.length) return null;
  const count = t => { const m = new Map(); for (const l of t.split('\n')) { const k = khNorm(l); if (k) m.set(k, (m.get(k) || 0) + 1); } return m; };
  const now = count(text), before = count(prev);
  const gone = [], justGone = [];
  for (const e of pub) {
    const k = khNorm(e.src.line); const c = now.get(k) || 0;
    if (c) { now.set(k, c - 1); continue; }
    gone.push(e); const b = before.get(k) || 0; if (b) { before.set(k, b - 1); justGone.push(e); }
  }
  if (!gone.length) return null;
  const empty = !text.split('\n').some(l => l.trim() && !parseDateLine(l));
  const big = justGone.length >= 2 && justGone.length >= pub.length * 0.6;
  if (!empty && !big) return null;
  const list = empty ? gone : justGone; const at = new Date().toISOString();
  for (const e of list) { e.src = Object.assign({}, e.src, { detached: at, cleared: true }); e.updatedAt = at; }
  return { list, at };
}
function khRemind(p, ch) {
  if (!khHasPhone(p.phone)) { toast('Pehle mobile number jodein'); khPartyForm(p); return; }
  ch = ch || (khChannel(p) === 'sms' ? 'sms' : 'wa');
  const ta = el('textarea', { class: 'kp-msg', rows: 5 }); const first = ta.value = khReminder(p);
  const send = c => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khSendJobs([{ party: p, ch: c, text: ta.value, ids: [], edited: ta.value !== first }], '📨 ' + p.name, true), 260); };
  Sheet.show(el('div', {}, el('h3', { text: khBalance(p.id) > 0.5 ? `💬 ${p.name} ko yaad dilayein` : `💬 ${p.name} ko hisaab bhejein` }), khCardPreview(p, []), ta, khSmsHint(p, [], ta),
    el('div', { class: 'kf-send' }, el('button', { class: 'btn ' + (ch === 'sms' ? 'ok' : 'cancel'), id: 'khRemSms', text: '✉️ SMS bhejein', onclick: () => send('sms') }), el('button', { class: 'btn ' + (ch === 'wa' ? 'ok' : 'cancel'), id: 'khRemWa', text: '💬 WhatsApp', onclick: () => send('wa') })),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }))));
}

/* ---- party form ---- */
function khPartyForm(p, after, prefill = {}) {
  const isNew = !p; const v = Object.assign({ name: '', phone: '', type: 'customer', aliases: [], opening: 0, channel: '', note: '' }, p || {}, isNew ? prefill : {});
  const name = el('input', { type: 'text', placeholder: 'Jaise: Gopi Kumar', autocomplete: 'off', value: v.name });
  const phone = el('input', { type: 'tel', inputmode: 'tel', placeholder: '10 ank ka mobile number', autocomplete: 'off', value: v.phone });
  let type = v.type, ch = v.channel || '', side = (+v.opening || 0) < 0 ? 'give' : 'get';
  const typeChips = el('div', { class: 'chips' }); const drawType = () => typeChips.replaceChildren(...[['customer', 'Grahak'], ['supplier', 'Supplier']].map(([k, l]) => el('button', { class: 'chip' + (type === k ? ' active' : ''), text: l, onclick: () => { type = k; drawType(); } }))); drawType();
  const opening = el('input', { type: 'text', inputmode: 'decimal', placeholder: '0', value: Math.abs(+v.opening || 0) ? String(Math.abs(+v.opening)) : '' });
  const sideChips = el('div', { class: 'chips' }); const drawSide = () => sideChips.replaceChildren(...[['get', 'Mujhe lena hai'], ['give', 'Mujhe dena hai']].map(([k, l]) => el('button', { class: 'chip' + (side === k ? ' active' : ''), text: l, onclick: () => { side = k; drawSide(); } }))); drawSide();
  const chChips = el('div', { class: 'chips' }); const drawCh = () => chChips.replaceChildren(...[['', 'Default'], ['sms', 'SMS'], ['wa', 'WhatsApp'], ['both', 'Dono'], ['none', 'Koi nahi']].map(([k, l]) => el('button', { class: 'chip' + (ch === k ? ' active' : ''), text: l, onclick: () => { ch = k; drawCh(); } }))); drawCh();
  const aliases = el('input', { type: 'text', placeholder: 'Jaise: gopi, gopi ji, GK', autocomplete: 'off', value: (v.aliases || []).join(', ') });
  const note = el('input', { type: 'text', placeholder: 'Pata / note (zaroori nahi)', autocomplete: 'off', value: v.note || '' });
  const limit = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Koi seema nahi', autocomplete: 'off', value: +v.limit > 0 ? String(v.limit) : '', id: 'khLimit' });
  const err = el('p', { class: 'kf-err' });
  const pick = khPlugin() ? el('button', { class: 'kf-pick', type: 'button', text: '📇 Contacts se', onclick: async () => { Lock.trip(); try { const r = await khPlugin().pickContact(); if (r && !r.cancelled) { if (r.phone) phone.value = r.phone; if (r.name && !name.value.trim()) name.value = r.name; } } catch (e) { toast('Contacts nahi khule'); } } }) : null;
  const save = async () => {
    const n = name.value.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!n) { err.textContent = 'Naam likhein'; name.focus(); return; }
    const al = aliases.value.split(',').map(s => s.trim()).filter(Boolean).filter(a => khNorm(a) !== khNorm(n)).slice(0, 20);
    const clash = khNameTaken([n, ...al], p && p.id); if (clash) { err.textContent = `"${clash.name}" pehle se "${clash.party.name}" ke khate mein hai`; return; }
    const ph = phone.value.trim(); if (ph && !khHasPhone(ph)) { err.textContent = 'Mobile number poora likhein (10 ank)'; phone.focus(); return; }
    let ob = parseFloat(String(opening.value).replace(/[,₹\s]/g, '')) || 0; if (!Number.isFinite(ob)) ob = 0; ob = khRound(Math.abs(ob)) * (side === 'give' ? -1 : 1);
    let lm = parseFloat(String(limit.value).replace(/[,₹\s]/g, '')) || 0; if (!Number.isFinite(lm) || lm < 0) lm = 0;
    const data = { name: n, phone: ph, type, aliases: al, opening: ob, channel: ch, note: note.value.trim() }; if (lm || (p && p.limit)) data.limit = khRound(lm);
    const saved = await khUpsertParty(data, p && p.id);
    Sheet.onClose = null; Sheet.close();
    toast(isNew ? `✓ "${n}" ka khata bana` : '✓ Khata update hua');
    if (after) setTimeout(() => after(saved), 260);
  };
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: isNew ? '＋ Naya khata' : '✏️ Khata badlein' }),
    el('label', { class: 'lbl', text: 'Naam' }), name,
    el('div', { class: 'kf-row' }, el('label', { class: 'lbl', text: 'Mobile (SMS / WhatsApp ke liye)' }), pick), phone,
    el('label', { class: 'lbl', text: 'Kaun hai' }), typeChips,
    el('label', { class: 'lbl', text: 'Purana baaki (app se pehle ka)' }), opening, sideChips,
    el('label', { class: 'lbl', text: 'Udhaar limit (₹) – isse upar jaane par publish se pehle bataya jaayega' }), limit,
    el('label', { class: 'lbl', text: 'Message kaise jaaye' }), chChips,
    el('label', { class: 'lbl', text: 'Doosre naam (note mein aise bhi likhte hain) – comma se alag' }), aliases,
    el('label', { class: 'lbl', text: 'Note' }), note, err,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), el('button', { class: 'btn ok', id: 'khPartySave', text: isNew ? 'Khata banayein' : 'Save', onclick: save }))));
  if (isNew && !v.name) setTimeout(() => name.focus(), 80);
}

/* ---- add / edit a manual entry ---- */
function khEvalAmount(s) {
  s = String(s || '').replace(/[₹,\s]/g, '').replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');
  if (!s) return NaN; if (!/^[\d.+\-*/()%]+$/.test(s)) return NaN;
  try { const v = math.evaluate(s); return typeof v === 'number' ? v : NaN; } catch (e) { return NaN; }
}
function khEntryForm({ pid, effect = 'gave', entry = null }) {
  const p = khParty(pid || (entry && entry.partyId)); if (!p) return;
  const reasons = KH.data.reasons;
  let reason = entry ? entry.reason : (reasons.find(r => r.effect === effect) || reasons[0]).id;
  let mode = entry ? entry.mode || '' : effect === 'got' ? 'cash' : '';
  const amt = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Rakam  (jaise 500 ya 12+7)', autocomplete: 'off', value: entry ? String(entry.amount) : '' });
  const date = el('input', { type: 'date', value: entry ? entry.date : khToday() });
  const note = el('input', { type: 'text', placeholder: 'Note (zaroori nahi)', autocomplete: 'off', value: entry ? entry.note || '' : '' });
  const rChips = el('div', { class: 'chips' }), mChips = el('div', { class: 'chips' }), prev = el('div', { class: 'kf-prev' }), err = el('p', { class: 'kf-err' });
  const cur = () => khReason(reason) || reasons[0];
  const drawR = () => rChips.replaceChildren(...reasons.map(r => el('button', { class: 'chip kr-' + r.effect + (reason === r.id ? ' active' : ''), 'data-r': r.id, onclick: () => { reason = r.id; drawR(); upd(); } }, el('i', { class: 'dot', style: `background:${KH_COLORS[r.color] || '#616161'}` }), r.name)));
  const drawM = () => mChips.replaceChildren(...[['cash', '💵 Cash'], ['upi', '📱 UPI / Bank'], ['', '—']].map(([k, l]) => el('button', { class: 'chip' + (mode === k ? ' active' : ''), text: l, onclick: () => { mode = k; drawM(); } })));
  const upd = () => {
    const v = khEvalAmount(amt.value); const r = cur(); let b = khBalance(p.id);
    if (entry && !entry.deleted) b -= entry.effect === 'gave' ? entry.amount : entry.effect === 'got' ? -entry.amount : 0;
    const after = Number.isFinite(v) ? b + (r.effect === 'gave' ? Math.abs(v) : r.effect === 'got' ? -Math.abs(v) : 0) : b;
    const sumTxt = /[+\-*/]/.test(amt.value.replace(/^-/, '')) && Number.isFinite(v) ? `= ${khMoney(v)} · ` : '';
    prev.replaceChildren(...(can('khataBalance') ? [el('span', { text: sumTxt + 'Iske baad: ' }), el('b', { class: 'kk-' + khCls(after), text: `${khMoney(after)} ${khWord(after)}` })] : [el('span', { text: sumTxt })]), el('small', { text: '  ' + KH_EFFECTS[r.effect] }));
  };
  amt.addEventListener('input', upd); drawR(); drawM(); upd();
  let busy = false;
  const save = async () => {
    if (busy) return; const v = khEvalAmount(amt.value);
    if (!Number.isFinite(v) || Math.abs(v) < 0.005) { err.textContent = 'Sahi rakam likhein'; amt.focus(); return; }
    if (!date.value) { err.textContent = 'Tareekh chunein'; return; }
    const r = cur(); const now = new Date().toISOString();
    let eff = r.effect, a = khRound(v); if (a < 0) { a = -a; eff = eff === 'gave' ? 'got' : eff === 'got' ? 'gave' : 'none'; }
    if (!entry && typeof teamWorker === 'function' && teamWorker()) {
      if (!need('khataAdd')) return; busy = true; Sheet.onClose = null; Sheet.close();
      if (staffDirect()) {                                                      // team worker: straight into the khata, and the customer hears about it at once
        const e = await staffEntry(p, r, a, eff, date.value, mode, note.value), full = can('khataBalance') && can('khataView') && Team.khMode !== 'names', b = khBalance(p.id); WLog.add('khata', `${p.name}: ${r.name} ${khMoney(a)}`);
        const said = `✓ ${p.name}: ${r.name} ${khMoney(a)} – khate mein likh diya` + (full ? ` · ab ${khMoney(b)} ${khWord(b)}` : ''); const msg = can('messages') && khHasPhone(p.phone); if (!msg) toast(said + (can('messages') && Team.khMode !== 'names' ? ' · number nahi hai, owner se judwayein' : ''), 4000); refreshKhataPages(); teamRefreshPage();
        if (msg) setTimeout(() => full ? khOfferSend(p, [e], 'add', said) : staffReceipt(p, r, eff === r.effect ? a : -a, date.value, mode, said), 300); return;
      }                                                                        // the owner's app is still the old one: into his Vasooli note, the owner publishes
 await teamCollect(p, Object.assign({}, r, { name: r.name }), eff === r.effect ? a : -a, date.value, mode, note.value); return;
    }
    let e = entry; if (e && !KH.data.entries.includes(e)) { err.textContent = 'Ye entry is beech doosre phone se hat gayi – form band karke dobara kholein'; return; }
    if (e) { (e.hist = e.hist || []).push({ at: now, amount: e.amount, effect: e.effect, reasonName: e.reasonName, date: e.date, by: workerName() || undefined }); const src = e.src && !e.src.detached && state.files.some(f => f.id === e.src.fileId) ? Object.assign({}, e.src, { lock: 'edit', date: e.src.date || e.date }) : e.src ? Object.assign({}, e.src, { detached: e.src.detached || now }) : null;
      Object.assign(e, { amount: a, effect: eff, flip: false, reason: r.id, reasonName: r.name, date: date.value, mode, note: note.value.trim(), updatedAt: now, src }); }
    else { e = { id: newId('ke_'), partyId: p.id, date: date.value, amount: a, effect: eff, reason: r.id, reasonName: r.name, mode, note: note.value.trim(), src: null, createdAt: now, updatedAt: now, hist: [], msgs: [], by: workerName() || undefined }; KH.data.entries.push(e); }
    WLog.add('khata', `${p.name}: ${entry ? 'entry badli' : r.name} ${khMoney(a)}`);
    busy = true; await khSave();
    Sheet.onClose = null; Sheet.close();
    const said = `✓ ${r.name} ${khMoney(a)}` + (can('khataBalance') ? ` · ab ${khMoney(khBalance(p.id))} ${khWord(khBalance(p.id))}` : '');
    if (khHasPhone(p.phone) && khChannel(p) !== 'none') setTimeout(() => khOfferSend(p, [e], entry ? 'change' : 'add', said), 300); else toast(said, 3000);
  };
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: (entry ? '✏️ Entry badlein · ' : (effect === 'got' ? '⬇️ Aapko mile · ' : '⬆️ Aapne diye · ')) + p.name }),
    el('label', { class: 'lbl', text: 'Reason' }), rChips,
    el('div', { class: 'kf-2' }, el('div', {}, el('label', { class: 'lbl', text: 'Rakam (₹)' }), amt), el('div', {}, el('label', { class: 'lbl', text: 'Tareekh' }), date)),
    prev, el('label', { class: 'lbl', text: 'Kaise' }), mChips, el('label', { class: 'lbl', text: 'Note' }), note, err,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), el('button', { class: 'btn ok', id: 'khEntrySave', text: 'Save', onclick: save }))));
  if (!entry) setTimeout(() => amt.focus(), 80);
}
function khCardPreview(p, ids) {
  if (settings.khataCard === false) return null;
  let src = ''; try { src = khPayCard(p, ids).toDataURL('image/jpeg', .8); } catch (e) { return null; }
  return el('div', { class: 'kp-photo' }, el('img', { src, alt: 'Payment photo' }),
    el('small', { text: settings.khataUpi ? 'WhatsApp par ye photo (QR + UPI) bhi jaayegi' : 'WhatsApp par ye photo bhi jaayegi · QR ke liye Settings → Khata mein UPI ID daalein' }));
}
function khOfferSend(p, entries, kind, said) {
  const lines = entries.map(e => ({ kind, date: e.date, reasonName: e.reasonName, amount: e.amount, old: e.hist && e.hist.length ? e.hist[e.hist.length - 1].amount : 0 }));
  const text = khMessage(p, lines); const ids = entries.map(e => e.id);
  const ta = el('textarea', { class: 'kp-msg', rows: 5 }); ta.value = text;
  const wk = kind === 'add' && typeof teamWorker === 'function' && teamWorker() && khPlugin(); if (wk && settings.autoReceipt) { khSendJobs(khJobsFor(p, text, ids, 'sms', { lines }), '📨 ' + p.name, false).then(() => { Sheet.onClose = null; Sheet.close(); toast(`✓ Hisaab ka SMS ${p.name} ko ja raha hai`); }); return; }
  const auto = el('input', { type: 'checkbox' }), send = ch => { if (auto.checked) setSetting('autoReceipt', true); Sheet.onClose = null; Sheet.close(); setTimeout(() => khSendJobs(khJobsFor(p, ta.value, ids, ch, { lines, edited: ta.value !== text }), '📨 ' + p.name, true), 260); };
  const def = khChannel(p);
  Sheet.show(el('div', {}, el('h3', { text: `📨 ${p.name} ko message bhejein?` }), said ? el('p', { class: 'msg kp-said', text: said }) : null, khCardPreview(p, ids), ta, khSmsHint(p, lines, ta),
    wk ? el('label', { class: 'kq-split' }, auto, el('span', {}, 'Aage se SMS apne aap bhejein', el('small', { text: 'Har entry par – bina pooche' }))) : null,
    el('div', { class: 'kf-send' }, el('button', { class: 'btn ' + (def === 'sms' ? 'ok' : 'cancel'), text: '✉️ SMS', onclick: () => send('sms') }), el('button', { class: 'btn ' + (def !== 'sms' ? 'ok' : 'cancel'), text: '💬 WhatsApp', onclick: () => send('wa') })),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Nahi', onclick: () => Sheet.close() }), el('button', { class: 'btn cancel', text: 'Dono', onclick: () => send('both') }))));
}
function khEntryDetail(e) {
  const p = khParty(e.partyId); const r = khReasonOf(e);
  const kv = (k, v) => v ? el('div', { class: 'kd-kv' }, el('span', { text: k }), el('b', { text: v })) : null;
  const hist = (can('history') ? (e.hist || []) : []).slice(-6).reverse().map(h => el('div', { class: 'kd-h', text: `${khLongDate(String(h.at).slice(0, 10))} ${khTime(h.at)}: ` + (h.kind === 'removed' ? 'hataya gaya' : `pehle ${khMoney(h.amount)} (${h.reasonName || ''}, ${khShortDate(h.date)})`) }));
  const msgs = (can('history') ? (e.msgs || []) : []).slice(-6).reverse().map(m => el('div', { class: 'kd-h', text: `${m.ch === 'sms' ? '✉️ SMS' : '💬 WhatsApp'} · ${khLongDate(String(m.at).slice(0, 10))} ${khTime(m.at)} ${m.ok ? '✓' : '✗'}` }));
  const btns = [];
  const orphan = e.src && (e.src.detached || !state.files.some(f => f.id === e.src.fileId));
  if (e.src && !orphan) btns.push(el('button', { class: 'btn cancel', id: 'khOpenNoteBtn', text: 'Note', onclick: () => { Sheet.close(); khOpenNote(e); } }));
  if (can('khataEdit')) {
    btns.push(el('button', { class: 'btn danger', id: 'khDelEntry', text: 'Delete', onclick: () => { Sheet.onClose = null; Sheet.close(); khDeleteEntries([e]); } }));
    btns.push(el('button', { class: 'btn ok', id: 'khEditEntry', text: 'Badlein', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khEntryForm({ entry: e }), 250); } }));
  }
  Sheet.show(el('div', { class: 'kd' }, el('h3', { text: p ? p.name : 'Entry' }),
    el('div', { class: 'kd-big ' + e.effect }, el('span', { text: e.effect === 'gave' ? 'Aapne diye' : e.effect === 'got' ? 'Aapko mile' : 'Record' }), el('b', { text: khMoney(e.amount) })),
    kv('Tareekh', khLongDate(e.date)), kv('Reason', r.name), kv('Kisne', e.by || ''), kv('Kaise', e.mode === 'upi' ? 'UPI / Bank' : e.mode === 'cash' ? 'Cash' : ''), kv('Note', e.note), e.pend ? el('p', { class: 'msg', text: '✓ Likh liya. Owner ka app khulte hi sabke khate mein dikhega. Galat ho to owner se theek karwayein.' }) : null,
    e.src ? kv('Note se', `${e.src.fileTitle || 'Note'} · ${e.src.sheetName || ''}`) : null, e.src ? kv('Line', e.src.line) : null,
    e.src ? el('p', { class: 'msg', text: orphan ? 'Ye entry ab note se judi nahi hai – yahin se badal ya hata sakte hain.' : e.src.lock ? 'Ye entry note se aayi thi aur khate mein haath se badli gayi – ab khate wali rakam final hai.' : 'Ye entry note se aayi hai. Yahin badal / delete kar sakte hain – note ki line phir dobara publish nahi hogi.' }) : null,
    hist.length ? el('label', { class: 'lbl', text: 'Badlav' }) : null, ...hist, msgs.length ? el('label', { class: 'lbl', text: 'Messages' }) : null, ...msgs,
    p && khHasPhone(p.phone) ? el('button', { class: 'kp-link', text: '📨 Is entry ka message bhejein', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khOfferSend(p, [e], 'add'), 260); } }) : null,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Band', onclick: () => Sheet.close() }), ...btns)));
}
async function khOpenNote(e) {
  const src = e.src; if (!src) return;
  if (!state.files.some(f => f.id === src.fileId)) { toast('Ye note ab nahi hai (delete ho gaya)'); return; }
  if (src.fileId !== state.fileId && !need('openOther')) return;
  closeAllPages();
  setTimeout(async () => {
    if (state.fileId !== src.fileId) await openFile(src.fileId);
    const i = state.sheets.findIndex(s => s.id === src.sheetId); if (i >= 0 && i !== state.sheetIdx) await switchSheet(i, { animate: false });
    const lines = getTexts(); let li = lines.findIndex(t => t.trim() === String(src.line || '').trim());
    if (li < 0 && src.pos != null && src.pos < lines.length) li = src.pos;
    if (li >= 0) { const [s, en] = lineBounds(li); ED.focus({ preventScroll: true }); ED.setSelectionRange(en, en); updateCurLine(); requestAnimationFrame(caretVisible); }
  }, 300);
}

/* ---- report ---- */
function khPeriodRange(per, from, to) {
  const t = khToday(); const d = new Date();
  if (per === 'today') return [t, t];
  if (per === 'week') { const a = new Date(); a.setDate(a.getDate() - 6); return [khISODay(a), t]; }
  if (per === 'month') return [khISODay(new Date(d.getFullYear(), d.getMonth(), 1)), t];
  if (per === 'last') return [khISODay(new Date(d.getFullYear(), d.getMonth() - 1, 1)), khISODay(new Date(d.getFullYear(), d.getMonth(), 0))];
  if (per === 'range') return [from || '0000-00-00', to || '9999-99-99'];
  return ['0000-00-00', '9999-99-99'];
}
function khReportData() {
  const R = KHU.rep; const [a, b] = khPeriodRange(R.period, R.from, R.to); const s = khNorm(R.q);
  const all = (KH.data ? KH.data.entries : []).filter(e => !e.deleted && (!R.pid || e.partyId === R.pid));
  let rows;
  if (R.pid) rows = khWithRunning(all.sort((x, y) => (x.date + (x.createdAt || '')).localeCompare(y.date + (y.createdAt || ''))), R.pid);
  else rows = all.sort((x, y) => (x.date + (x.createdAt || '')).localeCompare(y.date + (y.createdAt || ''))).map(e => ({ e, run: null }));
  const opening = R.pid ? (() => { const before = rows.filter(r => r.e.date < a); return before.length ? before[before.length - 1].run : khRound(+(khParty(R.pid) || {}).opening || 0); })() : null;
  rows = rows.filter(r => r.e.date >= a && r.e.date <= b && (!s || khNorm([khReasonOf(r.e).name, r.e.note, (khParty(r.e.partyId) || {}).name, r.e.src && r.e.src.line].join(' ')).includes(s)));
  let gave = 0, got = 0, rec = 0; for (const r of rows) { if (r.e.effect === 'gave') gave += r.e.amount; else if (r.e.effect === 'got') got += r.e.amount; else rec += r.e.amount; }
  const label = { all: 'Poora', today: 'Aaj', week: 'Pichhle 7 din', month: 'Is mahine', last: 'Pichhle mahine', range: `${a > '0000' ? khLongDate(a) : '…'} – ${b < '9999' ? khLongDate(b) : '…'}` }[R.period] || '';
  return { rows, gave: khRound(gave), got: khRound(got), rec: khRound(rec), opening, a, b, label: label + (s ? ` · "${R.q.trim()}"` : ''), filtered: !!s };
}
function khRenderReport(body, pg) {
  const R = KHU.rep; const p = R.pid ? khParty(R.pid) : null;
  const t = pg && pg.querySelector('.page-title'); if (t) t.textContent = p ? 'Report · ' + p.name : 'Report · Sab khate';
  const D = khReportData();
  const wrap = el('div', { class: 'kk' });
  const from = el('input', { type: 'date', value: R.from }), to = el('input', { type: 'date', value: R.to });
  from.addEventListener('change', () => { R.from = from.value; refreshKhataPages(); }); to.addEventListener('change', () => { R.to = to.value; refreshKhataPages(); });
  wrap.append(el('div', { class: 'chips kk-per' }, ...[['all', 'Sab'], ['today', 'Aaj'], ['week', '7 din'], ['month', 'Is mahine'], ['last', 'Pichhla mahina'], ['range', 'Tareekh se']].map(([v, l]) => el('button', { class: 'chip' + (R.period === v ? ' active' : ''), 'data-per': v, text: l, onclick: () => { R.period = v; refreshKhataPages(); } }))));
  if (R.period === 'range') wrap.append(el('div', { class: 'kf-2 kk-range' }, from, to));
  const q = el('input', { type: 'search', class: 'kk-q', placeholder: 'Entry khojein', value: R.q }); q.addEventListener('change', () => { R.q = q.value; refreshKhataPages(); });
  wrap.append(q);
  const net = D.gave - D.got;
  wrap.append(el('div', { class: 'kk-rsum' },
    p ? el('div', { class: 'r1' }, el('span', { text: 'Shuru ka baaki' }), el('b', { class: 'kk-' + khCls(D.opening), text: khMoney(D.opening) + ' ' + khWord(D.opening) })) : null,
    el('div', { class: 'r2' }, el('div', {}, el('span', { text: `${D.rows.length} entry` }), el('small', { text: D.label })), el('div', { class: 'gave' }, el('span', { text: 'Aapne diye' }), el('b', { text: khMoney(D.gave) })), el('div', { class: 'got' }, el('span', { text: 'Aapko mile' }), el('b', { text: khMoney(D.got) }))),
    D.filtered ? el('div', { class: 'r1' }, el('span', { text: 'Khoj ke hisaab se – baaki poore khate mein dekhein' }), el('b', { text: '' })) : p ? el('div', { class: 'r1' }, el('span', { text: 'Aakhri baaki' }), el('b', { class: 'kk-' + khCls(D.opening + net), text: khMoney(D.opening + net) + ' ' + khWord(D.opening + net) })) : el('div', { class: 'r1' }, el('span', { text: 'Fark (diye − mile)' }), el('b', { class: 'kk-' + khCls(net), text: khMoney(net) })),
    D.rec ? el('div', { class: 'r1' }, el('span', { text: 'Sirf record (nagad / cash sale…)' }), el('b', { text: khMoney(D.rec) })) : null));
  if (D.rows.length) {
    wrap.append(el('div', { class: 'kk-cols' }, el('span', { text: 'ENTRY' }), el('span', { class: 'gave', text: 'AAPNE DIYE' }), el('span', { class: 'got', text: 'AAPKO MILE' })));
    const lim = KHU.repMore || 300; const frag = document.createDocumentFragment();
    D.rows.slice(-lim).reverse().forEach(r => frag.append(khEntryRow(r.e, r.run, !p))); wrap.append(frag);
    if (D.rows.length > lim) wrap.append(el('button', { class: 'kk-more', text: `${D.rows.length - lim} purani entry aur – dikhayein`, onclick: () => { KHU.repMore = lim + 500; refreshKhataPages(); } }));
  } else wrap.append(el('div', { class: 'kk-empty', text: 'Is samay mein koi entry nahi.' }));
  if (!p || can('khataBalance')) wrap.append(el('div', { class: 'kk-btns three' }, el('button', { class: 'btn cancel', text: '📝 Text', onclick: () => khShareReportText(p, D) }), el('button', { class: 'btn cancel', id: 'khRepPdf', text: '📄 PDF', onclick: () => khReportPdf(p, D) }), el('button', { class: 'btn ok', id: 'khRepImg', text: '🖼️ Image', onclick: () => khShareReportImage(p, D) })));
  if (D.rows.length) setTimeout(() => { if (pageStack.includes('kreport')) khPrepareImage(p, D).catch(() => {}); }, 250);
  body.replaceChildren(wrap);
}
function khReportText(p, D) {
  const out = [`*${settings.khataShop || APP.name}* — ${p ? p.name : 'Sab khate'}`, D.label, ''];
  if (p && !D.filtered) out.push(`Shuru ka baaki: ${khMoney(D.opening)} ${khWord(D.opening)}`);
  for (const r of D.rows.slice(-80)) { const n = p ? '' : ((khParty(r.e.partyId) || {}).name || '') + ' · '; out.push(`${khShortDate(r.e.date)} ${n}${khReasonOf(r.e).name}: ${r.e.effect === 'got' ? '−' : r.e.effect === 'gave' ? '+' : ''}${khMoney(r.e.amount)}`); }
  if (D.rows.length > 80) out.push(`…aur ${D.rows.length - 80} entry`);
  out.push('', `Aapne diye: ${khMoney(D.gave)} · Aapko mile: ${khMoney(D.got)}`);
  if (p && !D.filtered) out.push(khBalanceLine(D.opening + D.gave - D.got));
  return out.join('\n');
}
async function khShareReportText(p, D) {
  const text = khReportText(p, D);
  if (Native.on) { try { await Native.shareText('Khata report', text); return; } catch (e) { return; } }
  if (navigator.share) { try { await navigator.share({ title: 'Khata report', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  toast((await copyText(text)) ? 'Report copy hui ✓' : 'Copy nahi hua');
}
function khDrawStatement(p, D) {                                      // the same statement as the PDF, as one long picture
  const spec = khStatementSpec(p, D); if (spec.rows.length > 400) { spec.rows = spec.rows.slice(0, 400); spec.meta += ` (naye 400 dikhaye – poora PDF mein)`; }
  return docPages(spec, { single: true });
}
const khImgCache = { sig: '', job: null };
const khRepSig = (p, D) => [p ? p.id : '', KH.ver, D.rows.length, D.gave, D.got, D.label, settings.khataUpi, settings.khataShop].join('|');
function khPrepareImage(p, D) {                                    // drawn + saved right after the report opens → sharing is instant
  const sig = khRepSig(p, D); if (khImgCache.sig === sig && khImgCache.job) return khImgCache.job;
  khImgCache.sig = sig;
  khImgCache.job = (async () => {
    await new Promise(r => setTimeout(r, 60));
    const c = khDrawStatement(p, D);
    const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('toBlob')), 'image/jpeg', 0.9));
    const name = safeName('Khata ' + (p ? p.name : 'report') + ' ' + khToday()) + '.jpg';
    const uri = Native.on ? Native.write(name, blob, 'CACHE').catch(() => null) : null;
    return { blob, name, uri };
  })();
  khImgCache.job.catch(() => { khImgCache.sig = ''; khImgCache.job = null; });
  return khImgCache.job;
}
async function khShareReportImage(p, D) {
  try {
    const { blob, name, uri } = await khPrepareImage(p, D);
    if (Native.on) { const u = uri && await uri; if (u) await Native.p('Share').share({ title: name, files: [u], dialogTitle: name }); else await Native.shareFile(name, blob, name); return; }
    const file = new File([blob], name, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    await saveBlob(blob, name); toast('Image save hui ✓');
  } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('Image nahi bani'); }
}

/* ---- reasons (Udhaar, Jama, Nagad…) ---- */
function khRenderReasons(body) {
  const D = KH.data || khNormalize(null);
  const used = new Map(); for (const e of D.entries) if (!e.deleted) used.set(e.reason, (used.get(e.reason) || 0) + 1);
  body.replaceChildren(el('div', { class: 'kk' },
    el('p', { class: 'kk-note', text: 'Har entry ka reason aap khud tay karein. Reason batata hai ki baaki badhega, ghatega ya sirf record rahega. Note mein kisi line ke aakhir mein #reason likhkar us line ka reason badal sakte hain (jaise  gopi 500 #jama).' }),
    el('div', { class: 'kk-list' }, ...D.reasons.map(r => el('button', { class: 'kk-row', 'data-rid': r.id, onclick: () => khReasonForm(r) },
      el('span', { class: 'kk-av', style: `background:${KH_COLORS[r.color] || '#616161'};color:#fff`, text: r.name[0].toUpperCase() }),
      el('span', { class: 'mid' }, el('b', { text: r.name }), el('span', { text: KH_EFFECTS[r.effect] + ' · #' + khNorm(r.name).replace(/ /g, '') })),
      el('span', { class: 'kk-amt' }, el('span', { text: (used.get(r.id) || 0) + ' entry' }))))),
    el('button', { class: 'kk-fab', text: '＋ Naya reason', onclick: () => khReasonForm(null) })));
}
function khReasonForm(r) {
  const isNew = !r; let effect = r ? r.effect : 'gave', color = r ? r.color : 'purple';
  const name = el('input', { type: 'text', placeholder: 'Jaise: Advance, Return, Commission', value: r ? r.name : '', autocomplete: 'off' });
  const eff = el('div', { class: 'menu-list' }); const drawE = () => eff.replaceChildren(...Object.entries(KH_EFFECTS).map(([k, l]) => el('button', { class: 'menu-item' + (effect === k ? ' on' : ''), onclick: () => { effect = k; drawE(); } }, el('span', { class: 'ic', text: effect === k ? '◉' : '○' }), el('span', { text: l })))); drawE();
  const sw = el('div', { class: 'kf-sw' }); const drawC = () => sw.replaceChildren(...Object.entries(KH_COLORS).map(([k, v]) => el('button', { class: 'swatch' + (color === k ? ' active' : ''), style: `background:${v}`, 'aria-label': k, onclick: () => { color = k; drawC(); } }))); drawC();
  const err = el('p', { class: 'kf-err' });
  const n = r ? KH.data.entries.filter(e => e.reason === r.id && !e.deleted).length : 0;
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: isNew ? '＋ Naya reason' : '✏️ Reason badlein' }),
    el('label', { class: 'lbl', text: 'Naam' }), name, el('label', { class: 'lbl', text: 'Khate par asar' }), eff, el('label', { class: 'lbl', text: 'Rang' }), sw,
    !isNew && n ? el('p', { class: 'hint', text: `${n} purani entry is reason ki hain – unka hisaab waisa hi rahega, naya asar aage ki entries par lagega.` }) : null, err,
    el('div', { class: 'sheet-actions' },
      !isNew && KH.data.reasons.length > 1 ? el('button', { class: 'btn danger', text: 'Delete', onclick: async () => {
        if (n) { err.textContent = `${n} entry is reason ki hain – pehle unhe badlein`; return; }
        KH.data.reasons = KH.data.reasons.filter(x => x.id !== r.id); if (settings.khataReason === r.id) setSetting('khataReason', KH.data.reasons[0].id);
        await khSave(); Sheet.close(); toast('Reason delete hua');
      } }) : null,
      el('button', { class: 'btn ok', id: 'khReasonSave', text: 'Save', onclick: async () => {
        const nm = name.value.trim().slice(0, 30); if (!nm) { err.textContent = 'Naam likhein'; return; }
        if (KH.data.reasons.some(x => x !== r && khNorm(x.name) === khNorm(nm))) { err.textContent = 'Ye reason pehle se hai'; return; }
        const at = new Date().toISOString(); if (r) Object.assign(r, { name: nm, effect, color, updatedAt: at }); else KH.data.reasons.push({ id: newId('kr_'), name: nm, effect, color, updatedAt: at });
        await khSave(); Sheet.close(); toast('✓ Reason save hua');
      } }))));
}

/* ---- ⚠ new name / tap on a line mark ---- */
function khTitleCase(s) { return String(s).replace(/\s+/g, ' ').trim().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()); }
function khUnknownSheet(it, after) {
  const sug = can('partyEdit') ? khSuggest(it.label) : [];
  const done = () => { Sheet.onClose = null; Sheet.close(); render(true); khScheduleCount(); if (after) setTimeout(after, 280); };
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `⚠ "${it.label}" ka khata nahi hai` }),
    el('p', { class: 'msg', text: `Line: ${it.raw}\nRakam: ${khMoney(it.amount || 0)} · ${it.reasonName || ''}` }),
    el('button', { class: 'btn ok kf-wide', id: 'khMakeParty', text: `＋ "${khTitleCase(it.label)}" ka naya khata banayein`, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khPartyForm(null, () => { render(true); khScheduleCount(); if (after) after(); }, { name: khTitleCase(it.label) }), 260); } }),
    sug.length ? el('label', { class: 'lbl', text: 'Ya kya ye inme se koi hai? (doosra naam jud jaayega)' }) : null,
    ...sug.map(p => el('button', { class: 'menu-item', 'data-pid': p.id, onclick: async () => { p.aliases = [...(p.aliases || []), it.label]; p.updatedAt = new Date().toISOString(); await khSave(); toast(`✓ "${it.label}" ab ${p.name} ka doosra naam hai`); done(); } }, khAvatar(p), el('span', {}, p.name, el('span', { class: 'sub', text: khBalanceLine(khBalance(p.id)) })))),
    !can('khataEdit') ? null : el('button', { class: 'kp-link', id: 'khIgnore', text: 'Ye naam kisi khate ka nahi hai – chhod dein', onclick: async () => { const k = khNorm(it.label); if (!KH.data.ignore.includes(k)) khSetIgnore([...KH.data.ignore, k]); await khSave(); toast(`"${it.label}" ko khata mein nahi bheja jaayega`); done(); } }),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Band', onclick: () => Sheet.close() }))));
}
function khLineSheet(i) {
  const it = KH.last && KH.last.items.find(x => x.i === i); if (!it) return;
  if (it.unknown && !it.err) { khUnknownSheet(it); return; }
  const p = it.party;
  const status = it.err ? ['err', '✗ ' + it.err] : it.zero ? ['zero', 'Rakam 0 hai – khate mein nahi jaayegi'] : it.status === 'deleted' ? ['del', '⊘ Ye entry khate se delete ki gayi thi – dobara publish nahi hogi'] : it.status === 'ok' && it.locked ? ['ok', `✓ Khate mein hai – wahan haath se badli gayi (${khMoney(it.entry.amount)}), wahi final hai`] : it.status === 'ok' ? ['ok', '✓ Khate mein publish ho chuki hai'] : it.status === 'changed' ? ['chg', `✎ Badli hai: ${khMoney(it.entry.amount)} ➜ ${khMoney(it.amount)} – Publish baaki`] : ['new', '↑ Nayi entry – Publish baaki'];
  const kv = (k, v) => el('div', { class: 'kd-kv' }, el('span', { text: k }), el('b', { text: v }));
  const f = khCfg(state.sheets[state.sheetIdx]).formula;
  Sheet.show(el('div', { class: 'kd' }, el('h3', { text: '📒 ' + (p ? p.name : it.label) }),
    el('div', { class: 'kd-st ' + status[0], text: status[1] }),
    kv('Line', it.raw), kv('Line ka total', fmtNum(it.x)), f && f !== 'x' ? kv('Formula', `${f}  →  ${khMoney(it.amount)}`) : kv('Rakam', khMoney(it.amount || 0)),
    kv('Reason', it.reasonName || ''), kv('Tareekh', khLongDate(it.date)), p && can('khataBalance') ? kv('Abhi ka baaki', `${khMoney(khBalance(p.id))} ${khWord(khBalance(p.id))}`) : null,
    el('button', { class: 'kp-link', text: '⚙ Is tab ki khata setting (reason / formula)', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khTabSettings(state.sheetIdx), 260); } }),
    el('div', { class: 'sheet-actions' },
      it.status === 'deleted' && can('khataEdit') ? el('button', { class: 'btn cancel', id: 'khRestoreLine', text: 'Wapas jodein', onclick: async () => { Sheet.close(); const e = it.entry; delete e.deleted; e.updatedAt = new Date().toISOString(); e.src = Object.assign({}, e.src); delete e.src.lock; await khSave(); toast('✓ Entry khate mein wapas aa gayi'); } }) : null,
      p ? el('button', { class: 'btn cancel', text: '📒 Khata', onclick: () => { Sheet.close(); setTimeout(async () => { await openKhata(); khOpenParty(p.id); }, 260); } }) : null,
      el('button', { class: 'btn ok', text: '📤 Publish', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(khPublishFlow, 260); } }))));
}

/* ---- khata setting of one tab: on/off, reason, formula ---- */
function khTabSettings(idx = state.sheetIdx) {
  const sh = state.sheets[idx]; if (!sh) return;
  const c = khCfg(sh); let reason = c.reason;
  const on = el('input', { type: 'checkbox' }); on.checked = !!c.on;
  const formula = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'x', value: c.formula || 'x' });
  const num = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Number', autocomplete: 'off' });
  const round = el('input', { type: 'checkbox' }); round.checked = !!c.round;
  const rChips = el('div', { class: 'chips' }); const drawR = () => rChips.replaceChildren(...KH.data.reasons.map(r => el('button', { class: 'chip kr-' + r.effect + (reason === r.id ? ' active' : ''), 'data-r': r.id, onclick: () => { reason = r.id; drawR(); } }, el('i', { class: 'dot', style: `background:${KH_COLORS[r.color] || '#616161'}` }), r.name)), el('button', { class: 'chip', text: '＋ Naya', onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khReasonForm(null), 260); } })); drawR();
  // example value: the first entry line of this tab
  const texts = (idx === state.sheetIdx ? ED.value : sh.text).split('\n'); const calc = idx === state.sheetIdx ? state.calc : khCalc(sh.text);
  const ex = calc ? calc.lines.findIndex(l => l.kind === 'num' && l.label && !l.agg && !l.assign) : -1;
  const exX = ex >= 0 ? calc.lines[ex].value : 100, exText = ex >= 0 ? texts[ex].trim() : 'naam 100';
  const prev = el('div', { class: 'kf-prev' });
  const upd = () => { const f = formula.value.trim() || 'x'; let v = khApplyFormula(f, exX); if (round.checked && Number.isFinite(v)) v = Math.round(v); prev.className = 'kf-prev' + (Number.isFinite(v) ? '' : ' bad'); prev.textContent = Number.isFinite(v) ? `Jaise: "${exText}" = ${fmtNum(exX)}  →  khate mein ${khMoney(v)}${v < 0 ? ' (ulta: mile/diye badal jaayega)' : ''}` : 'Formula samajh nahi aaya – x ka use karein, jaise x*120'; };
  const ops = el('div', { class: 'chips' }, ...[['=', 'Jaisa hai'], ['*', '× Guna'], ['/', '÷ Bhaag'], ['+', '+ Jodo'], ['-', '− Ghatao']].map(([o, l]) => el('button', { class: 'chip', 'data-op': o, text: l, onclick: () => { if (o === '=') formula.value = 'x'; else { const n = parseFloat(num.value); formula.value = `x ${o} ${Number.isFinite(n) ? n : (o === '*' || o === '/' ? 2 : 10)}`; } upd(); } })));
  formula.addEventListener('input', upd); round.addEventListener('change', upd); num.addEventListener('input', () => { const m = formula.value.match(/^x\s*([*/+\-])\s*[\d.]+$/); if (m && num.value) { formula.value = `x ${m[1]} ${num.value}`; upd(); } }); upd();
  const err = el('p', { class: 'kf-err' });
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `📒 Khata setting · tab "${sh.name}"` }),
    el('label', { class: 'kf-sw-row' }, el('span', { text: 'Is tab ki entries khate mein jaayen' }), el('span', { class: 'switch' }, on, el('span', { class: 'slider' }))),
    el('label', { class: 'lbl', text: 'Entry ka reason (is tab ki har line ka)' }), rChips,
    el('label', { class: 'lbl', text: 'Line ke total ko khate mein kaise jodein' }), ops, el('div', { class: 'kf-2' }, num, formula), prev,
    el('label', { class: 'kf-sw-row' }, el('span', { text: 'Poore rupaye mein round karein' }), el('span', { class: 'switch' }, round, el('span', { class: 'slider' }))),
    el('p', { class: 'hint', text: 'x = line ka total. Jaise  x*120 (rate),  x/2,  x+10,  x-5,  (x*120)+50.  Kisi ek line ka reason alag chahiye to line ke aakhir mein #jama jaisa likhein.' }), err,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), el('button', { class: 'btn ok', id: 'khTabSave', text: 'Save', onclick: () => {
      const f = formula.value.trim() || 'x'; if (!khFormulaOk(f)) { err.textContent = 'Formula galat hai'; return; }
      sh.khata = { on: on.checked, reason, formula: f, round: round.checked };
      Sheet.close(); scheduleSave(); render(true); khScheduleCount(); toast('✓ Tab ki khata setting save hui');
    } }))));
}

/* ---- settings page helpers ---- */
function khIgnoreSheet() {
  const box = el('div', {});
  const draw = () => box.replaceChildren(...(KH.data.ignore.length ? KH.data.ignore.map(k => el('div', { class: 'menu-item' }, el('span', { class: 'ic', text: '🚫' }), el('span', { style: 'flex:1', text: k }), el('button', { class: 'chip', text: 'Hatayein', onclick: async () => { khSetIgnore(KH.data.ignore.filter(x => x !== k)); await khSave(); draw(); } }))) : [el('p', { class: 'msg', text: 'Koi naam chhoda nahi gaya hai.' })]));
  draw();
  Sheet.show(el('div', {}, el('h3', { text: 'Chhode gaye naam' }), el('p', { class: 'msg', text: 'In naamon ki lines khate mein nahi jaati (jaise rent, total, kiraya).' }), box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', text: 'Theek hai', onclick: () => Sheet.close() }))));
}

/* ---------------- backup ---------------- */
async function khMergeBackup(k) {
  await khLoad(); const inc = khNormalize(k); const D = KH.data; let n = 0;
  const idMap = new Map();
  const rMap = new Map();
  for (const r of inc.reasons) { if (D.reasons.some(x => x.id === r.id)) continue; const same = D.reasons.find(x => khNorm(x.name) === khNorm(r.name)); if (same) rMap.set(r.id, same.id); else D.reasons.push(r); }
  for (const p of inc.parties) {
    if (D.parties.some(x => x.id === p.id)) { idMap.set(p.id, p.id); continue; }
    const same = khMaps().names.get(khNorm(p.name));
    if (same) { idMap.set(p.id, same.id); continue; }
    D.parties.push(p); idMap.set(p.id, p.id); n++; KH.ver++;
  }
  const have = new Set(D.entries.map(e => e.id));
  for (const e of inc.entries) if (!have.has(e.id)) D.entries.push(Object.assign({}, e, { partyId: idMap.get(e.partyId) || e.partyId, reason: rMap.get(e.reason) || e.reason }));
  if (inc.ignore.some(x => !D.ignore.includes(x))) khSetIgnore([...D.ignore, ...inc.ignore]);
  for (const [f, t] of Object.entries(inc.pub)) if (!D.pub[f] || D.pub[f] < t) D.pub[f] = t;
  await khSave(); return n;
}

/* ---------------- pages & settings ---------------- */
Object.assign(SETTINGS_PAGES, {
  khata: { title: '📒 Khata book', cls: 'kpage', actions: () => [{ icon: 'publish', label: 'Publish', run: () => { closeAllPages(); setTimeout(khPublishFlow, 300); } }, { icon: 'more', label: 'More', run: () => khMoreMenu() }], render: body => khRenderList(body) },
  kparty: { title: () => (khParty(KHU.pid) || {}).name || 'Khata', cls: 'kpage', render: (body, pg) => khRenderParty(body, pg) },
  kreport: { title: 'Report', cls: 'kpage', render: (body, pg) => khRenderReport(body, pg) },
  kreasons: { title: 'Reasons', cls: 'kpage', render: body => khRenderReasons(body) },
  ksent: { title: '📨 Bheje gaye message', cls: 'kpage', render: body => khRenderSent(body) },
  waset: { title: '💬 WhatsApp apne aap', render: body => renderWaPage(body) },
  khataset: { title: 'Khata book', items: [
    { t: 'switch', key: 'khataOn', icon: '📒', label: 'Khata book chalu', sub: 'Note ki naam wali entries khate mein jaa sakti hain' },
    { t: 'switch', key: 'khataMarks', icon: '✓', label: 'Note mein ✓ / ↑ / ⚠ nishan', sub: '✓ khate mein hai · ↑ publish baaki · ⚠ naya naam' },
    { t: 'action', icon: 'book', label: 'Khata book kholein', run: () => openKhata() },
    { t: 'section', label: 'Ek click mein sabko' },
    { t: 'chips', key: 'khataBulk', icon: '⚡', label: 'Jab 3 se zyada grahak hon', sub: 'SMS SIM se apne aap sabko jaata hai. WhatsApp mein har baar Send dabana padta hai (jab tak neeche wala official WhatsApp set na ho).', options: [opt('', 'Jaisa khate mein hai'), opt('sms', 'Sabko SMS')] },
    { t: 'nav', page: 'waset', icon: '💬', label: 'WhatsApp apne aap (official)', sub: () => settings.waOn ? '✓ Chalu – ek click mein sabko WhatsApp' : 'Ek baar set karein – phir ek click mein sabko WhatsApp' },
    { t: 'nav', page: 'ksent', icon: '📨', label: 'Kisko message gaya, kisko nahi' },
    { t: 'switch', key: 'smsShort', icon: '✉️', label: 'SMS chhota rakhein (1 SMS mein)', sub: 'Naam, entry, baaki aur link – 160 akshar mein. Band = poora message, 2-6 SMS katte hain.' },
    { t: 'switch', key: 'khataLinkSms', icon: '🔗', label: 'SMS mein link', sub: 'Grahak link se hisaab dekhe aur pay kare', when: () => settings.khataLink },
    { t: 'chips', key: 'smsLimit', icon: '🛡', label: 'Ek din mein kitne SMS', sub: () => 'Zyada tar plan mein roz 100 SMS hote hain. Seema poori hone par baaki kal ke liye ruk jaate hain. ' + SMS_CARE, options: [opt(100, '100'), opt(200, '200'), opt(300, '300'), opt(1000, 'Koi seema nahi')] },
    { t: 'section', label: 'Message' },
    { t: 'chips', key: 'khataChannel', icon: '📨', label: 'Message kaise jaaye (default)', sub: 'Har khate mein alag bhi chun sakte hain', options: [opt('sms', 'SMS'), opt('wa', 'WhatsApp'), opt('both', 'Dono'), opt('none', 'Koi nahi')] },
    { t: 'chips', key: 'khataWaApp', icon: '💬', label: 'WhatsApp app', options: [opt('auto', 'Apne aap'), opt('wa', 'WhatsApp'), opt('biz', 'WA Business')] },
    { t: 'text', key: 'khataShop', icon: '🏪', label: 'Dukaan / aapka naam', sub: 'Message aur report mein dikhega', placeholder: 'Jaise: Mahi Traders' },
    { t: 'text', key: 'khataShopPhone', icon: '📞', label: 'Aapka mobile number', sub: 'Message mein {phone} ki jagah', placeholder: '98xxxxxxxx' },
    { t: 'text', key: 'khataUpi', icon: '💳', label: 'Aapki UPI ID', sub: 'Baaki wale message mein apne aap judegi – log seedha pay kar sakein', placeholder: 'jaise: mahi@okaxis' },
    { t: 'switch', key: 'khataCard', icon: '🖼', label: 'WhatsApp par amount + QR wali photo', sub: 'Har entry / reminder ke saath chhoti photo: baaki, entry, UPI QR aur UPI ID' },
    { t: 'switch', key: 'khataLink', icon: '🔗', label: 'Har message ke saath khate ka link', sub: 'Grahak link kholkar poora hisaab dekhe aur PhonePe / GPay se seedha pay kare' },
    { t: 'switch', key: 'khataLive', icon: '⚡', label: 'Chhota link jo hamesha taaza rahe', sub: 'Grahak ka hisaab aapke server par rehta hai – link kholne par aaj ka baaki dikhta hai. Band = lamba link, hisaab link ke andar.', when: () => settings.khataLink && Live.can() },
    { t: 'info', icon: '🌐', label: 'Link page', sub: () => KH.linkState && KH.linkState.ok === false ? '⚠ Link wala page abhi online nahi hai – link nahi bheja jaayega' : Live.can() && settings.khataLive !== false ? 'Har grahak ka apna gupt link – sirf uska hisaab dikhta hai' : 'Link mein hisaab chhupa rehta hai – kisi server pe save nahi hota', when: () => settings.khataLink },
    { t: 'action', icon: '↻', label: 'Link page check karein', run: async () => { const ok = await khCheckLinkPage(true); toast(ok ? '✓ Link page online hai' : '⚠ Link page online nahi hai'); refreshOpenPage(); }, when: () => settings.khataLink },
    { t: 'chips', key: 'khataLang', icon: '🔤', label: 'Message ki bhasha', options: [opt('hinglish', 'Hinglish'), opt('hindi', 'हिंदी'), opt('english', 'English')] },
    { t: 'note', text: 'Apna message format (khali chhodein to bhasha wala format lagega). Jagah: {naam} {entries} {baaki} {dukaan} {phone} {date}' },
    { t: 'textarea', key: 'khataMsg', rows: 6 },
    { t: 'action', icon: '👁', label: 'Message ka namoona dekhein', run: () => { const p = { name: 'Gopi', id: '_demo' }; const t = khFill(settings.khataMsg || khWords().tpl, { naam: 'Gopi', entries: [khEntryLine({ kind: 'add', date: khToday(), reasonName: 'Udhaar', amount: 19 }), khEntryLine({ kind: 'change', date: khToday(), reasonName: 'Udhaar', amount: 15, old: 11 })].join('\n'), baaki: khBalanceLine(2340), dukaan: settings.khataShop, phone: settings.khataShopPhone, date: khShortDate(khToday()) }); void p; docSheet('Message ka namoona', t); } },
    { t: 'section', label: 'Entry' },
    { t: 'nav', page: 'kreasons', icon: '🏷', label: 'Reasons (Udhaar, Jama, Nagad, Kharcha…)', sub: 'Apne reason banayein – baaki badhe, ghate ya sirf record' },
    { t: 'chips', key: 'khataReason', icon: '＋', label: 'Naye tab ka reason', options: () => (KH.data ? KH.data.reasons : KH_DEFAULT_REASONS).map(r => opt(r.id, r.name)) },
    { t: 'section', label: 'Suraksha' },
    { t: 'switch', key: 'autoBackup', icon: '💾', label: 'Roz apne aap backup', sub: 'Phone ke Documents/CalcNote Freedom/Auto-backup mein (aakhri 7 din)' },
    { t: 'action', icon: '💾', label: 'Abhi backup banayein', run: () => Native.on ? khAutoBackup(true) : exportBackup() },
    { t: 'action', icon: '↶', label: 'Pichhla publish wapas lein', run: () => khUndoPublish() },
    { t: 'action', icon: '🚫', label: 'Chhode gaye naam', sub: 'Jo naam khate mein nahi jaate', run: () => khLoad().then(khIgnoreSheet) },
    { t: 'note', text: 'Kaise kaam karta hai:\n1. Note mein naam ke saath entry likhein – jaise  gopi 12+7\n2. Answer ke aage ⚠ dikhe to tap karke khata banayein\n3. Tab ka reason aur formula tab ke menu (tab pe tap) → Khata setting mein\n4. 📤 Publish dabayein – entries khate mein jaayengi aur SMS / WhatsApp chala jaayega\nEdit karte rehne se kuch nahi jaata – sirf Publish par.' }
  ] }
});

/* ---------------- undo the last publish ---------------- */
async function khUndoPublish() {
  await khLoad(); const u = KH.data.lastPub;
  if (!u || !u.ops || !u.ops.length) { toast('Wapas lene ko koi publish nahi hai'); return false; }
  const ok = await dialogConfirm({ title: 'Pichhla publish wapas lein?', message: `"${u.title}" · ${khLongDate(u.at.slice(0, 10))} ${khTime(u.at)}\n${u.ops.length} badlav khate se hata diye jaayenge. Note ki lines phir se ↑ (publish baaki) dikhengi.\n\nJo SMS / WhatsApp chale gaye wo wapas nahi aate.`, okText: 'Wapas lein', danger: true });
  if (!ok) return false;
  try { await KhSnap.put(KH.data, 'publish wapas lene se pehle'); } catch (e) { console.error(e); }
  const byId = new Map(KH.data.entries.map(e => [e.id, e]));
  const at = new Date().toISOString();
  for (const op of u.ops.slice().reverse()) {
    const e = byId.get(op.id); if (!e) continue;
    if (op.t === 'add') { if (e.deleted) continue; e.deleted = at; e.undone = 1; e.updatedAt = at; if (e.src) e.src = Object.assign({}, e.src, { detached: at }); }
    else { const b = Object.assign({}, op.before); e.hist = (e.hist || []).slice(0, b.histLen); delete b.histLen; Object.assign(e, b, { updatedAt: new Date().toISOString() }); if (op.t === 'rem') delete e.deleted; }
  }
  if (u.multi) { for (const [f, v] of Object.entries(u.prevPubs || {})) { if (v) KH.data.pub[f] = v; else delete KH.data.pub[f]; } }
  else if (u.prevPub) KH.data.pub[u.fileId] = u.prevPub; else delete KH.data.pub[u.fileId];
  KH.data.lastPub = null;
  await khSave(); render(true); toast('✓ Pichhla publish wapas liya');
  return true;
}

/* ---------------- notes that still have unpublished entries ---------------- */
async function khScanNotes() {
  await khLoad();
  const out = []; const D = KH.data;
  const files = state.files.filter(f => f.id !== state.fileId && (!D.pub[f.id] || f.updatedAt > D.pub[f.id])).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 300);
  let i = 0;
  for (const f of files) {
    if (++i % 25 === 0) await new Promise(r => setTimeout(r, 0));     // many notes: let the screen breathe
    const rec = await Store.get(f.id); if (!rec) continue;
    const p = khPlanFor(f.id, sheetsFromRecord(rec), null, khNoteDay(rec, f)); const unk = khOpen(p);
    if (p.count || unk) out.push({ id: f.id, title: f.title || 'Untitled', n: p.count, unk, at: f.updatedAt });
    else if (KH.data === D) D.pub[f.id] = f.updatedAt;               // looked at, nothing open → not again until it changes
  }
  KH.pendingNotes = { ver: KH.ver, list: out, at: Date.now() };
  return out;
}
/* the date for lines that stand above the first date line: the day the note was made */
const khNoteDay = (rec, f) => { const d = new Date((rec && rec.createdAt) || (f && f.createdAt) || Date.now()); return khISODay(isNaN(d) ? new Date() : d); };
/* ONE publish list for every note that has something new (the owner's and each worker's): lines of the same
   customer come together with their total, each line shows who wrote it, and the owner ticks + publishes once. */
const khWhoOf = fid => (typeof teamNoteAuthor === 'function' && teamNoteAuthor(fid)) || '';
const khTitleOf = fid => { if (fid === state.fileId) return displayTitle(); const f = state.files.find(x => x.id === fid); return (f && f.title) || 'Untitled'; };
async function khPublishAll() {
  await khLoad(); if (!need('publish')) return;
  await flushSave(); removeEmptyPendingDate(); render();
  return khPublishFlow(await khCollect());
}
async function khCollect() {
  const D = KH.data;
  const plan = { fileId: null, fileIds: new Set(), adds: [], changes: [], removes: [], unknown: [], errors: [], guess: [], sheets: 0, gone: new Set(), count: 0 };
  const files = state.files.filter(f => f.id === state.fileId || !D.pub[f.id] || f.updatedAt > D.pub[f.id] || (khMaps().byFile.get(f.id) || []).length);
  for (const f of files) {
    let p;
    if (f.id === state.fileId) p = khPlan();
    else { const rec = await Store.get(f.id); if (!rec) continue; p = khPlanFor(f.id, sheetsFromRecord(rec), null, khNoteDay(rec, f)); }
    if (!p.count && !khOpen(p)) continue;
    const who = khWhoOf(f.id) || (typeof teamOn === 'function' && teamOn() ? 'Aap' : '');
    const tag = it => { it._fid = f.id; it._who = who; return it; };
    plan.fileIds.add(f.id); plan.sheets += p.sheets;
    p.adds.forEach(it => plan.adds.push(tag(it))); p.changes.forEach(c => { tag(c[0]); plan.changes.push(c); });
    p.removes.forEach(e => plan.removes.push(e)); p.gone.forEach(id => plan.gone.add(id));
    for (const k of ['unknown', 'errors', 'guess']) p[k].forEach(it => plan[k].push(tag(it)));
  }
  plan.count = plan.adds.length + plan.changes.length + plan.removes.length;
  return plan;
}
async function khOpenAndPublish(fileId) { if (fileId !== state.fileId && !need('openOther')) return; closeAllPages(); await new Promise(r => setTimeout(r, 300)); if (state.fileId !== fileId) await openFile(fileId); setTimeout(khPublishFlow, 200); }

/* ---------------- remind everybody who owes money ---------------- */
function khBulkRemind(ids) {
  const only = Array.isArray(ids) ? new Set(ids) : null;
  const due = KH.data.parties.map(p => ({ p, b: khBalance(p.id) })).filter(x => x.b > 0.5 && (!only || only.has(x.p.id))).sort((a, b) => b.b - a.b);
  const withPh = due.filter(x => khHasPhone(x.p.phone));
  if (!due.length) { toast('Kisi par baaki nahi hai ✓'); return; }
  const pick = new Map(withPh.map(x => [x.p.id, true])); let ch = settings.khataChannel === 'sms' || (settings.khataBulk === 'sms' && withPh.length > 3 && !SendQ.wa()) ? 'sms' : settings.khataChannel === 'both' ? 'both' : 'wa';
  const list = el('div', { class: 'kb-rlist' }), chips = el('div', { class: 'chips' }), btn = el('button', { class: 'btn ok', id: 'khBulkSend' });
  const upd = () => { const n = [...pick.values()].filter(Boolean).length; btn.textContent = n ? `📨 ${n} logon ko bhejein` : 'Kisi ko nahi chuna'; btn.disabled = !n; };
  const drawCh = () => chips.replaceChildren(...[['sms', '✉️ SMS'], ['wa', '💬 WhatsApp'], ['both', 'Dono']].map(([v, l]) => el('button', { class: 'chip' + (ch === v ? ' active' : ''), 'data-ch': v, text: l, onclick: () => { ch = v; drawCh(); } })));
  list.replaceChildren(...withPh.map(x => { const cb = el('input', { type: 'checkbox' }); cb.checked = true; cb.addEventListener('change', () => { pick.set(x.p.id, cb.checked); upd(); });
    return el('label', { class: 'kb-rrow' }, cb, khAvatar(x.p), el('span', { class: 'nm', text: x.p.name }), el('b', { class: 'kk-get', text: khMoney(x.b) })); }));
  const how = el('div', {}); const hint = () => { const n = [...pick.values()].filter(Boolean).length; how.replaceChildren(SendQ.hint({ sms: ch === 'wa' ? 0 : n, wa: ch === 'sms' ? 0 : n }, v => { ch = v; drawCh(); hint(); }) || ''); };
  chips.addEventListener('click', () => setTimeout(hint, 0)); list.addEventListener('change', hint); drawCh(); upd(); hint();
  btn.onclick = () => {
    const jobs = []; for (const x of withPh) if (pick.get(x.p.id)) jobs.push(...khJobsFor(x.p, khReminder(x.p), [], ch));
    Sheet.onClose = null; Sheet.close();
    setTimeout(() => khSendJobs(jobs, '📨 Yaad dilayein', true), 260);
  };
  const total = due.reduce((a, x) => a + x.b, 0);
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: '📨 Sabko yaad dilayein' }),
    el('p', { class: 'msg', text: `${due.length} logon par kul ${khMoney(total)} baaki hai.` + (due.length > withPh.length ? ` ${due.length - withPh.length} ka mobile number nahi hai.` : '') }),
    el('label', { class: 'lbl', text: 'Kaise bhejein' }), chips, how, el('label', { class: 'lbl', text: 'Kisko' }), list,
    el('button', { class: 'kp-link', text: 'Message dekhein ▾', onclick: e => { e.currentTarget.replaceWith(el('pre', { class: 'kb-prev', text: withPh[0] ? khReminder(withPh[0].p) : '' })); } }),
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), btn)));
}

/* ---------------- daily automatic backup (phone app) ---------------- */
async function khAutoBackup(force, quiet) {
  if (!Native.on || (!settings.autoBackup && !force)) return null;
  if (typeof teamWorker === 'function' && teamWorker()) { if (force && !quiet) toast('Worker phone par backup nahi banta – dukaan ka data owner ke phone aur server par hai'); return null; }
  const today = khToday(); if (!force && LS.get('cnf_autobk', '') === today) return null;
  try {
    const data = await backupData(true);
    const name = `Auto-backup/CalcNote-${today}.json`;
    await Native.write(name, new Blob([JSON.stringify(data)], { type: 'application/json' }), 'DOCUMENTS');
    LS.set('cnf_autobk', today);
    const fs = Native.p('Filesystem');
    try {                                                           // keep the newest 7
      const r = await fs.readdir({ path: 'CalcNote Freedom/Auto-backup', directory: 'DOCUMENTS' });
      const names = (r.files || []).map(f => typeof f === 'string' ? f : f.name).filter(n => /^CalcNote-\d{4}-\d\d-\d\d\.json$/.test(n)).sort();
      for (const n of names.slice(0, Math.max(0, names.length - 7))) await fs.deleteFile({ path: 'CalcNote Freedom/Auto-backup/' + n, directory: 'DOCUMENTS' });
    } catch (e) {}
    if (force && !quiet) toast('✓ Backup bana: Documents/CalcNote Freedom/Auto-backup');
    return name;
  } catch (e) { if (force && !quiet) toast('Backup nahi bana – Settings → File backup se try karein'); return null; }
}

/* ---------------- help ---------------- */
function khHelp() {
  docSheet('📒 Khata book – kaise use karein', [
    '1. Note mein naam ke saath likhein:  gopi 12+7',
    '2. Answer ke aage nishan:  ⚠ naya naam · ↑ publish baaki · ✎ badla · ✓ khate mein · ⊘ khate se hataya',
    '3. ⚠ pe tap → khata banayein (ya "Sab naam ke khate" ek saath).  ? = naam poora match nahi hua, publish mein batayein kaun hai',
    '4. 📤 Publish → sab khate ek saath + SMS / WhatsApp',
    '   ⚡ "Sabko SMS – ek click": 50-100 logon ko phone khud bhejta hai, aap doosra kaam karte rahein.',
    '   WhatsApp mein Send aapko dabana padta hai (WhatsApp ka niyam) – chat ek ke baad ek khud khulti hai.',
    '5. Galti ho gayi? Khata book → ⋮ → "Pichhla publish wapas lein"',
    '',
    'Entry badalna / hatana:  khate mein entry pe tap → Badlein / Delete',
    '   (note se aayi entry bhi – wo note line phir dobara publish nahi hogi, nishan ⊘)',
    'Kai entry ek saath:  entry ko der tak dabayein → chunein → Delete',
    'Galti se hati entry:  khate ki ⚙ Settings → "Delete ki gayi entries"',
    'Sab naye sire se (sirf owner):  Khata book → ⋮ → "Naye sire se shuru"',
    '',
    'Har tab ka alag reason aur formula:  tab pe tap → Khata setting',
    '   x*120 = rate se,  x/2,  x+10,  x-5 …',
    'Ek line ka reason:  gopi 500 #jama',
    'Paisa mila:  khate mein "AAPKO MILE ₹"  ya note mein  gopi -500',
    '',
    'Vasooli:  Khata book → 🏃 Vasooli – kis par kitne din se baaki, kisne kab ka wada kiya',
    'Din ka hisaab:  Khata book → 📅 – cash, UPI, kisne kitna likha',
    'Khata jaanch:  Khata book → 🛡 – do baar entry, ek naam ke do khate, number, backup',
    'Galti se sab bigad gaya?  Khata book → ⋮ → "Purani copy se wapas"',
    'Cash / UPI likhna:  gopi jama 500 // upi',
    '',
    'Yaad dilana:  khate mein "YAAD DILAYEIN" ya ⋮ → "Sabko yaad dilayein"',
    'UPI ID Settings → Khata book mein daalein – message mein apne aap judegi.'
  ].join('\n'));
}
/* once after the update: what is new */
function khNews() {
  if (!Native.on || LS.get('cnf_news', '') === '51' || !KH.data || (!KH.data.parties.length && !teamOn())) return; if (Sheet.isOpen || pageStack.length || $('#lock').classList.contains('open') || $('#trouble')) { setTimeout(khNews, 4000); return; } const seen5 = LS.get('cnf_news', '') === '5'; LS.set('cnf_news', '51'); if (seen5 && !teamOn()) return;
  const W = teamWorker(); const L = seen5 ? (W ? [['💰', 'Seedha khate mein entry', 'Khata book mein grahak kholein → "Aapne diye" ya "Aapko mile". Entry turant khate mein lag jaati hai.'], ['📨', 'Grahak ko turant hisaab', 'Entry likhte hi WhatsApp ya SMS ka button aata hai – naye baaki ke saath.']]
    : [['💰', 'Worker ab seedha khate mein likhta hai', 'Uski entry apne aap aapke khate mein aati hai, uske naam ke saath. Aapko publish nahi karna.'], ['📨', 'Grahak ko turant hisaab', 'Worker entry likhte hi WhatsApp / SMS bhej sakta hai.'], ['📋', 'Notes ki list mein collection', 'Kisne kitna liya aur kis grahak se – naam par tap karein.'], ['🔐', 'Rokna ho to', 'Settings → Team → worker → "Khate mein entry karna" band karein.']]) : W ? [['👷', 'Mera kaam', 'Upar apne naam par tap karein – aaj kitna liya, kitna cash aapke paas'], ['⬇', 'Paisa mila', 'Grahak chunein, rakam likhein, cash ya UPI – raseed bhi bhej sakte hain'], ['📅', 'Wada', 'Grahak ne kab dene ko kaha – likh dein, owner ko bhi dikhega']]
    : [['⚡', 'Ek click mein sabko message', 'Publish mein "Sabko SMS" – phone khud 50-100 logon ko bhejta hai, aap doosra kaam karte rahein. Kisko gaya, kisko nahi – sab dikhta hai.'], ['🏃', 'Vasooli', 'Kis par kitne din se baaki hai, kisne kab dene ka wada kiya'], ['🛡', 'Khata jaanch', 'Do baar entry, ek naam ke do khate, bina number wale – ek jagah'], ['❓', 'Naam pakka karna', '"ram kumar" likha ho aur khata sirf "Ram" ka ho – ab app pehle poochta hai'], ['👷', 'Staff', 'Aaj kisne kitna liya, kitna cash uske paas hai (Settings → Team)'], ['🔒', 'Suraksha', 'Fingerprint se kholna, screenshot band, emergency code – Settings mein']];
  Sheet.show(el('div', { class: 'kn-news' }, el('h3', { text: seen5 ? '✨ Is update mein' : '✨ Naya version 5' }), ...L.map(([i, t, s]) => el('div', { class: 'kn-n' }, el('span', { class: 'ic', text: i }), el('span', {}, el('b', { text: t }), el('small', { text: s })))), el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', id: 'khNewsOk', text: 'Theek hai', onclick: () => Sheet.close() }))));
}
function khMoreMenu() {
  const u = KH.data && KH.data.lastPub;
  dialogMenu('📒 Khata book', [
    { key: 'remind', icon: '📨', label: 'Sabko yaad dilayein', sub: 'Jin par baaki hai – SMS / WhatsApp' },
    { key: 'undo', icon: '↶', label: 'Pichhla publish wapas lein', sub: u ? `"${u.title}" · ${khAgo(u.at)} · ${u.ops.length} badlav` : 'Abhi kuch nahi' },
    { key: 'pdf', icon: '📄', label: 'Sabka baaki – PDF', sub: 'Saare khate ek list mein' },
    can('khataEdit') ? { key: 'health', icon: '🛡', label: 'Khata jaanch', sub: 'Do baar entry, ek naam ke do khate, number, backup' } : null,
    can('partyEdit') && khNoPhone().length ? { key: 'phones', icon: '📵', label: 'Number jodein', sub: `${khNoPhone().length} khate mein number nahi` } : null,
    can('khataEdit') && (KH.data.bin || []).length ? { key: 'bin', icon: '♻', label: 'Delete kiye khate' } : null,
    can('khataEdit') ? { key: 'snap', icon: '🕘', label: 'Purani copy se wapas', sub: 'Roz ki copy isi phone mein' } : null,
    { key: 'reasons', icon: '🏷', label: 'Reasons (Udhaar, Jama…)' },
    KH.resetSnap || KH.data.resetAt ? { key: 'unreset', icon: '↶', label: 'Reset wapas lein', sub: KH.data.resetAt ? `Pichhla reset: ${khAgo(KH.data.resetAt)}` : '' } : null,
    { key: 'reset', icon: '🧹', label: 'Naye sire se shuru (sab entry saaf)', sub: 'Sirf owner · pehle backup banta hai', danger: true },
    { key: 'settings', icon: '⚙️', label: 'Khata settings' },
    { key: 'help', icon: '❓', label: 'Kaise use karein' }
  ]).then(k => {
    if (k === 'health') openPage('khealth'); else if (k === 'phones') khPhonesSheet(); else if (k === 'bin') openPage('kbin'); else if (k === 'snap') khSnapSheet(); else if (k === 'remind') khBulkRemind(); else if (k === 'pdf') khBalancesPdf(); else if (k === 'undo') khUndoPublish(); else if (k === 'reasons') openPage('kreasons');
    else if (k === 'settings') openPage('khataset'); else if (k === 'help') khHelp();
    else if (k === 'reset') khResetAll(); else if (k === 'unreset') khUndoReset();
  });
}
/* owner only: wipe the whole khata in one go and start fresh.  A full copy is kept (Reset wapas lein) and every
   note line that was published before stays "done", so old notes don't flood the khata again. */
async function khResetAll() {
  await khLoad();
  if (settings.workerOn && !W.owner) { toast('🔒 Ye sirf owner kar sakta hai'); if (!(await ownerUnlock())) return; }
  const D = KH.data; const live = D.entries.filter(e => !e.deleted);
  let mode = 'carry', keepNotes = true;
  const modes = [['carry', 'Naya hisaab – abhi ka baaki "purana baaki" ban jaaye', 'Entries saaf, har khate ka baaki aage chalta rahega (jaise naya saal)'],
    ['zero', 'Sab entry saaf – sabka baaki 0', 'Khate, number, reasons bane rahenge'],
    ['all', 'Sab kuch mita dein – khate bhi', 'Poori khata book khaali ho jaayegi']];
  const box = el('div', { class: 'kr-modes' }); const draw = () => box.replaceChildren(...modes.map(([k, t, sub]) => el('button', { class: 'kr-mode' + (mode === k ? ' on' : ''), 'data-mode': k, onclick: () => { mode = k; draw(); } }, el('span', { class: 'kk-ck' + (mode === k ? ' on' : '') }), el('span', {}, el('b', { text: t }), el('small', { text: sub })))));
  draw();
  const keep = el('input', { type: 'checkbox', id: 'khResetKeep' }); keep.checked = true; keep.addEventListener('change', () => { keepNotes = keep.checked; });
  const word = el('input', { type: 'text', autocomplete: 'off', placeholder: 'DELETE', id: 'khResetWord', autocapitalize: 'characters' });
  const err = el('p', { class: 'kf-err' });
  const go = async () => {
    if (word.value.trim().toUpperCase() !== 'DELETE') { err.textContent = 'Pakka karne ke liye DELETE likhein'; word.focus(); return; }
    Sheet.onClose = null; Sheet.close();
    const now = new Date().toISOString(); const M = khMaps();
    KH.resetSnap = JSON.parse(JSON.stringify(D));
    try { await Store.set('khata_prereset', KH.resetSnap); await KhSnap.put(KH.resetSnap, 'reset se pehle'); } catch (e) { console.error(e); toast('Reset nahi kiya – pehle ki copy nahi ban paayi'); return; }
    if (mode === 'carry') for (const p of D.parties) { p.opening = khRound(M.bal.get(p.id) || 0); p.updatedAt = now; }
    if (mode === 'zero') for (const p of D.parties) { p.opening = 0; p.updatedAt = now; }
    const tombs = [];
    if (keepNotes) for (const e of D.entries) if (e.src && e.src.fileId && !e.src.detached && (!e.deleted || e.src.lock === 'del'))
      tombs.push({ id: e.id, partyId: e.partyId, date: e.date, amount: e.amount, effect: e.effect, reason: e.reason, reasonName: e.reasonName, src: Object.assign({}, e.src, { lock: 'del', date: e.src.date || e.date }), createdAt: e.createdAt, updatedAt: now, deleted: e.deleted || now, reset: now });
    D.entries = tombs;
    if (mode === 'all') D.parties = [];
    D.lastPub = null; D.pub = {}; D.resetAt = now;
    WLog.add('khata', 'Khata reset: ' + mode);
    await khSave(); KHU.sel = null;
    Cloud.auto(0.1);
    toast(`✓ Khata saaf – ${live.length} entry hati`, 8000, { label: 'Undo', run: () => khUndoReset(true) });
  };
  Sheet.show(el('div', { class: 'kf kr' }, el('h3', { text: '🧹 Naye sire se shuru' }),
    el('p', { class: 'msg', text: `${live.length} entry, ${D.parties.length} khate. Reset se pehle poori copy rakhi jaayegi – "Reset wapas lein" se sab wapas aa sakta hai.` }),
    box,
    el('label', { class: 'kr-keep' }, keep, el('span', {}, el('b', { text: 'Purane notes ki entries dobara publish na hon' }), el('small', { text: 'Band karne par purane notes ki lines phir se "publish baaki" dikhengi' }))),
    el('label', { class: 'lbl', text: 'Pakka karne ke liye DELETE likhein' }), word, err,
    el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }), el('button', { class: 'btn danger', id: 'khResetGo', text: 'Sab saaf karein', onclick: go }))));
}
async function khUndoReset(direct) {
  if (settings.workerOn && !W.owner) { toast('🔒 Ye sirf owner kar sakta hai'); if (!(await ownerUnlock())) return; }
  let snap = KH.resetSnap; if (!snap) { try { snap = await Store.get('khata_prereset'); } catch (e) {} }
  if (!snap) { toast('Reset ki copy nahi mili'); return; }
  if (!direct && !(await dialogConfirm({ title: 'Reset wapas lein?', message: 'Reset se pehle ki poori khata book wapas aa jaayegi. Reset ke baad ki entries hat jaayengi.', okText: 'Wapas lein' }))) return;
  const back = khNormalize(JSON.parse(JSON.stringify(snap))), at = new Date().toISOString(); for (const x of [...back.parties, ...back.entries]) x.updatedAt = at; KH.data = back; KH.resetSnap = null;      // newer than the reset, so every phone takes it back
  try { await Store.set('khata_prereset', null); } catch (e) {}
  await khSave(); toast('✓ Khata wapas aa gayi');
}

/* ---------------- khata PDF ---------------- */
/* statement in the bank / Khatabook layout:  Debit (−) = aapne diye (baaki badha), Credit (+) = aapko mile.
   Balance "Dr" = customer ko dena hai (aapko lena hai), "Cr" = aapko dena hai. */
const khAmt = v => fmtNum(khRound(Math.abs(v)));
const khDrCr = v => Math.abs(v) < 0.005 ? '0' : khAmt(v) + (v > 0 ? ' Dr' : ' Cr');
const khDrCol = v => v > 0.5 ? '#C62828' : v < -0.5 ? '#0F7B4F' : '#111';
function khStatementSpec(p, D) {
  const rows = D.rows.slice().reverse();                         // newest first, like a bank statement
  const first = D.rows.length ? D.rows[0].e.date : khToday();
  const a = D.a > '0000-00-00' ? D.a : first, b = D.b < '9999' ? (D.b > khToday() ? khToday() : D.b) : khToday();
  const period = `(${khLongDate(a)} - ${khLongDate(b)})`;
  const det = (e, withName) => { const parts = [withName ? (khParty(e.partyId) || {}).name || e.delParty || '' : '', khReasonOf(e).name, e.mode === 'upi' ? 'UPI/Bank' : e.mode === 'cash' ? 'Cash' : '', e.note].filter(Boolean); if (e.effect === 'none') parts.push(`(record ${khAmt(e.amount)})`); return parts.join(' · ') || '-'; };
  const cell = (t, extra) => Object.assign({ t }, extra || {});
  const base = { band: { left: settings.khataShop || APP.name, right: APP.name }, generated: docGenerated() };
  if (p) {
    const close = D.opening + D.gave - D.got; const od = new Date(khDate(a)); od.setDate(od.getDate() - 1);
    const due = khBalance(p.id);
    const qr = !D.filtered && due > 0.5 && settings.khataUpi ? { canvas: qrCanvas(upiLink(due, p.name), 300), label: `Scan karke ${khMoney(due)} pay karein` + (Math.abs(due - close) >= 0.5 ? ' (aaj tak ka baaki)' : ''), lines: ['PhonePe · Google Pay · Paytm · koi bhi UPI', 'UPI ID: ' + settings.khataUpi] } : null;
    return Object.assign(base, {
      head: [`${p.name} Statement`, khHasPhone(p.phone) ? `Phone Number : ${p.phone}` : (p.type === 'supplier' ? 'Supplier' : 'Customer'), period + (D.filtered ? `  ·  khoj: "${KHU.rep.q.trim()}"` : '')],
      summary: [{ label: 'Opening Balance', value: khDrCr(D.opening), bold: true, sub: `( On ${khLongDate(khISODay(od))} )` }, { label: 'Total Debit (-)', value: khAmt(D.gave) }, { label: 'Total Credit (+)', value: khAmt(D.got) }, { label: 'Net Balance', value: D.filtered ? '-' : khDrCr(close), color: khDrCol(close), bold: true }],
      meta: `No. of Entries: ${rows.length}`,
      cols: [{ label: 'Date', w: 1.35, align: 'center' }, { label: 'Details', w: 3.1 }, { label: 'Debit(-)', w: 1.9, align: 'right', bg: DOC.debitBg }, { label: 'Credit(+)', w: 1.9, align: 'right', bg: DOC.creditBg }, { label: 'Balance', w: 1.9, align: 'right' }],
      rows: rows.map(r => ({ cells: [cell(khLongDate(r.e.date)), cell(det(r.e)), cell(r.e.effect === 'gave' ? khAmt(r.e.amount) : ''), cell(r.e.effect === 'got' ? khAmt(r.e.amount) : ''), cell(r.run != null ? khDrCr(r.run) : '', { color: '#3F4651' })] })),
      total: { label: 'Grand Total', span: 2, cells: [{ t: khAmt(D.gave), bg: DOC.debitBg }, { t: khAmt(D.got), bg: DOC.creditBg }, { t: D.filtered ? '' : khDrCr(close), bold: true, color: khDrCol(close) }] },
      qr
    });
  }
  const net = D.gave - D.got;
  return Object.assign(base, {
    head: ['Khata Report – All Parties', `${KH.data.parties.length} khate`, period + (D.filtered ? `  ·  khoj: "${KHU.rep.q.trim()}"` : '')],
    summary: [{ label: 'No. of Entries', value: String(rows.length), bold: true }, { label: 'Total Debit (-)', value: khAmt(D.gave) }, { label: 'Total Credit (+)', value: khAmt(D.got) }, { label: 'Difference', value: khDrCr(net), color: khDrCol(net), bold: true }],
    meta: D.rec ? `Sirf record (nagad / cash sale…): ${khAmt(D.rec)}` : '',
    cols: [{ label: 'Date', w: 1.35, align: 'center' }, { label: 'Name', w: 2.2 }, { label: 'Details', w: 2.5 }, { label: 'Debit(-)', w: 1.9, align: 'right', bg: DOC.debitBg }, { label: 'Credit(+)', w: 1.9, align: 'right', bg: DOC.creditBg }],
    rows: rows.map(r => ({ cells: [cell(khLongDate(r.e.date)), cell((khParty(r.e.partyId) || {}).name || '-', { color: '#111' }), cell(det(r.e).replace(/^-$/, '')), cell(r.e.effect === 'gave' ? khAmt(r.e.amount) : ''), cell(r.e.effect === 'got' ? khAmt(r.e.amount) : '')] })),
    total: { label: 'Grand Total', span: 3, cells: [{ t: khAmt(D.gave), bg: DOC.debitBg }, { t: khAmt(D.got), bg: DOC.creditBg }] }
  });
}
function khReportPdfPages(p, D) { return docPages(khStatementSpec(p, D)); }
async function khReportPdf(p, D) {
  toast('PDF ban rahi hai…', 1200); await new Promise(r => setTimeout(r, 30));
  try { const blob = pdfFromCanvases(khReportPdfPages(p, D)); await shareBlobFile(blob, safeName('Khata ' + (p ? p.name : 'report') + ' ' + khToday()) + '.pdf', p ? p.name : 'Khata'); }
  catch (e) { console.error(e); toast('PDF nahi bani'); }
}
async function khBalancesPdf() {
  toast('PDF ban rahi hai…', 1200); await new Promise(r => setTimeout(r, 30));
  const M = khMaps(); const list = KH.data.parties.map(p => ({ p, b: M.bal.get(p.id) || 0 })).sort((a, b) => b.b - a.b);
  let get = 0, give = 0; for (const x of list) { if (x.b > 0.5) get += x.b; else if (x.b < -0.5) give -= x.b; }
  const rows = list.map((x, i) => ({ kind: 'row', cells: [{ t: String(i + 1), color: '#777' }, { t: x.p.name }, { t: x.p.phone || '', color: '#555' }, { t: x.b > 0.5 ? khMoney(x.b) : '', color: '#C62828', bold: true }, { t: x.b < -0.5 ? khMoney(x.b) : '', color: '#1B7F4B', bold: true }] }));
  try {
    const pages = docPages({ band: { left: settings.khataShop || APP.name, right: APP.name }, head: ['Balance List – All Parties', `As on ${khLongDate(khToday())}`],
      summary: [{ label: 'Parties', value: String(list.length), bold: true }, { label: 'To Receive (Dr)', value: khAmt(get), color: '#C62828', bold: true }, { label: 'To Pay (Cr)', value: khAmt(give), color: '#0F7B4F', bold: true }, { label: 'Net', value: khDrCr(get - give), color: khDrCol(get - give), bold: true }],
      meta: '', cols: [{ label: 'S.No', w: 0.8, align: 'center' }, { label: 'Name', w: 3.2 }, { label: 'Mobile', w: 2 }, { label: 'To Receive (Dr)', w: 2, align: 'right', bg: DOC.debitBg }, { label: 'To Pay (Cr)', w: 2, align: 'right', bg: DOC.creditBg }],
      rows: list.map((x, i) => ({ cells: [{ t: String(i + 1) }, { t: x.p.name, color: '#111' }, { t: x.p.phone || '-' }, { t: x.b > 0.5 ? khAmt(x.b) : '' }, { t: x.b < -0.5 ? khAmt(x.b) : '' }] })),
      total: { label: 'Grand Total', span: 3, cells: [{ t: khAmt(get), bg: DOC.debitBg, bold: true }, { t: khAmt(give), bg: DOC.creditBg, bold: true }] }, generated: docGenerated() });
    await shareBlobFile(pdfFromCanvases(pages), safeName('Sabka baaki ' + khToday()) + '.pdf', 'Sabka baaki');
  } catch (e) { console.error(e); toast('PDF nahi bani'); }
}

/* ---------------- customer link: their whole hisaab + pay button + QR ----------------
   The data travels inside the link itself (after #), so it is never stored on any server. */
const KH_LINK_BASE = 'https://mahi85180.github.io/calcnote-freedom/k/';
const khLinkBase = () => (settings.khataLinkBase || KH_LINK_BASE).replace(/[#?].*$/, '').replace(/\/?$/, '/');
function khB64url(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function khDeflate(str) {
  const data = new TextEncoder().encode(str);
  for (const [fmt, tag] of [['deflate-raw', 'r'], ['deflate', 'd']]) {
    try { const cs = new CompressionStream(fmt); const out = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(cs)).arrayBuffer()); return tag + khB64url(out); } catch (e) {}
  }
  return 'j' + khB64url(data);
}
function khLinkData(p, max = 30) {
  const rows = khWithRunning(khPartyEntries(p.id), p.id);
  const keep = rows.slice(-max);
  const opening = rows.length > keep.length ? rows[rows.length - keep.length - 1].run : khRound(+p.opening || 0);
  const d0 = keep.length ? keep[0].e.date : khToday(); const base = khDate(d0).getTime();
  const e = keep.map(r => { const a = [Math.round((khDate(r.e.date).getTime() - base) / 864e5), r.e.effect === 'gave' ? 1 : r.e.effect === 'got' ? -1 : 0, r.e.amount, khReasonOf(r.e).name]; if (r.e.note) a.push(String(r.e.note).slice(0, 40)); return a; });
  const now = new Date();
  return { v: 1, s: settings.khataShop || '', sp: settings.khataShopPhone || '', u: (settings.khataUpi || '').trim(), n: p.name, at: `${khToday()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`, d0, o: opening, b: khBalance(p.id), e, m: rows.length - keep.length, l: settings.khataLang || 'hinglish' };
}
async function khLink(p) { return khLinkBase() + '#1' + await khDeflate(JSON.stringify(khLinkData(p))); }
/* is the page that opens the link online? (checked at most every 12 h) */
async function khCheckLinkPage(force) {
  const st = KH.linkState || (KH.linkState = { ok: settings.khataLinkOk, at: 0 });
  if (!force && Date.now() - st.at < 12 * 3600e3 && st.ok !== undefined && st.ok !== '') return st.ok;
  try {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null; const t = ctl ? setTimeout(() => ctl.abort(), 5000) : null;
    const r = await fetch(khLinkBase() + 'ok.txt?t=' + Date.now(), { cache: 'no-store', signal: ctl ? ctl.signal : undefined }); if (t) clearTimeout(t);
    st.ok = r.ok; st.at = Date.now(); setQuiet('khataLinkOk', r.ok);
  } catch (e) { /* offline – keep the last answer */ if (st.ok === undefined || st.ok === '') st.ok = settings.khataLinkOk !== false; }
  return st.ok;
}
/* replaces {link} in a message with the party's link – or drops that line when links are off / the page is not online */
async function khResolveLink(text, p) {
  if (!/\{link\}/.test(text)) return text;
  let link = '';
  if (settings.khataLink && p && p.id && (await khCheckLinkPage())) { try { link = await khLink(p); } catch (e) { link = ''; } }
  return text.split('\n').map(l => /\{link\}/.test(l) ? (link ? l.replace(/\{link\}/g, link) : null) : l).filter(l => l !== null).join('\n');
}

function khLinkMenu(p) {
  dialogMenu('🔗 ' + p.name + ' ka hisaab link', [
    can('khataBalance') ? { key: 'see', icon: '👁', label: 'Link khol kar dekhein', sub: 'Grahak ko aisa dikhega' } : null,
    khHasPhone(p.phone) ? { key: 'wa', icon: '💬', label: 'WhatsApp pe bhejein' } : null,
    khHasPhone(p.phone) ? { key: 'sms', icon: '✉️', label: 'SMS se bhejein' } : null,
    can('khataBalance') ? { key: 'copy', icon: '📋', label: 'Link copy karein' } : null,
    Live.on() && p.lid ? { key: 'new', icon: '🔒', label: 'Purana link band karein, naya banayein', sub: 'Agar link galat aadmi ke paas chala gaya ho' } : null
  ]).then(async k => {
    if (!k) return;
    if (k === 'new') { await Live.renew(p); toast('✓ Naya link bana – purana link ab nahi khulega'); return; }
    const l = (await khLinkFor(p)) || (await khLink(p));
    if (k === 'see') openLink(l);
    else if (k === 'copy') toast((await copyText(l)) ? 'Link copy hua ✓' : 'Copy nahi hua');
    else khSendJobs([{ party: p, ch: k, text: khFill(khWords().tpl.split('\n').filter(x => !/\{entries\}/.test(x)).join('\n'), { naam: p.name, baaki: khBalanceLine(khBalance(p.id)), dukaan: settings.khataShop, phone: settings.khataShopPhone, upi: khUpiLine(khBalance(p.id)), link: '{link}' }), ids: [] }], '🔗 ' + p.name, true);
  });
}

/* a copy of a tab / note: ask whether its lines should go to the khata again */
async function khAskCopy(what) {
  if (!settings.khataOn || !KH.data || !KH.data.parties.length) return true;
  const k = await dialogMenu(`📒 ${what} ki copy – khata?`, [
    { key: 'yes', icon: '✓', label: 'Haan, copy ki entries bhi khate mein jaayengi', sub: 'Jaise roz ke naam dobara use karne ke liye (date badal lena)' },
    { key: 'no', icon: '✕', label: 'Nahi, ye sirf copy hai', sub: 'Is copy ki lines khate mein nahi jaayengi' }
  ]);
  return k !== 'no';
}
