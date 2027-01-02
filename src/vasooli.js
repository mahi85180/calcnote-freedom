/* =====================================================================
   VASOOLI – who has to pay, since when, and what he promised ("wada");
   the day's hisaab; khata check-up; joining two khate; missing numbers.
   ===================================================================== */
const khDaysBetween = (a, b) => Math.round((khDate(b).getTime() - khDate(a).getTime()) / 864e5);
/* how old is the money: payments settle the oldest udhaar first.  { since, days, last: last payment, old: {7, 15, 30: rupees older than …} } */
function khAges() {
  if (KH.ages && KH.ages.ver === KH.ver && KH.ages.day === khToday()) return KH.ages.map;
  const map = new Map(), today = khToday(), M = khMaps();
  for (const p of KH.data ? KH.data.parties : []) {
    const bal = M.bal.get(p.id) || 0; if (bal <= 0.5) continue;
    const list = khPartyEntries(p.id); let paid = 0, last = ''; const due = []; const op = khRound(+p.opening || 0);
    if (op > 0) due.push([String(p.createdAt || '').slice(0, 10) || (list[0] ? list[0].date : today), op]); else paid -= op;
    for (const e of list) { if (e.effect === 'gave') due.push([e.date, e.amount]); else if (e.effect === 'got') { paid += e.amount; if (e.date > last) last = e.date; } }
    if (op > 0 && list.length && list[0].date < due[0][0]) due[0][0] = list[0].date;      // the old balance is at least as old as the first entry
    due.sort((a, b) => a[0].localeCompare(b[0])); let since = ''; const old = { 7: 0, 15: 0, 30: 0 };
    for (const [d, amt] of due) { const cut = Math.min(paid, amt); paid -= cut; const left = amt - cut; if (left < 0.5) continue; if (!since) since = d; const n = khDaysBetween(d, today); for (const k of [7, 15, 30]) if (n >= k) old[k] += left; }
    since = since || today; map.set(p.id, { since, days: Math.max(0, khDaysBetween(since, today)), last, old });
  }
  KH.ages = { ver: KH.ver, day: today, map }; return map;
}
const khAgeText = a => !a ? '' : a.days <= 0 ? 'aaj ka' : a.days === 1 ? 'kal se' : `${a.days} din se`;
/* the promise that counts: still money due and not kept meanwhile */
function khDue(p) { let d = p && p.due; const o = p && typeof staffOwnDue === 'function' ? staffOwnDue(p.id) : null; if (o && (+o.at || 0) > ((d && +d.at) || 0)) d = o; if (!d || !d.date || khBalance(p.id) <= 0.5) return null; const n = khDaysBetween(khToday(), d.date); return { date: d.date, amt: +d.amt || 0, note: d.note || '', by: d.by || '', n, st: n < 0 ? 'late' : n === 0 ? 'today' : 'next' }; }
const khDueText = d => d.st === 'late' ? `Wada toot gaya (${khShortDate(d.date)})` : d.st === 'today' ? 'Aaj dene ka wada' : `Wada: ${khShortDate(d.date)}`;
async function khSetDue(p, due) {
  if (typeof teamWorker === 'function' && teamWorker()) return staffPromise(p, due);           // a worker's promise reaches the owner, who keeps the khata
  p.due = due ? Object.assign({ at: Date.now(), by: workerName() || '' }, due) : { at: Date.now(), date: '' }; p.updatedAt = new Date().toISOString(); await khSave();
}
function khDueSheet(p, after) {
  const cur = p.due && p.due.date ? p.due : {}; const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return khISODay(d); };
  const date = el('input', { type: 'date', value: cur.date || day(1), min: khToday() }), amt = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Poora baaki', value: cur.amt ? String(cur.amt) : '', autocomplete: 'off' }), note = el('input', { type: 'text', placeholder: 'Jaise: tankhwah aane par', value: cur.note || '', autocomplete: 'off' });
  const chips = el('div', { class: 'chips' }), draw = () => chips.replaceChildren(...[[1, 'Kal'], [2, '2 din'], [7, '1 hafta'], [15, '15 din'], [30, '1 mahina']].map(([n, l]) => el('button', { class: 'chip' + (date.value === day(n) ? ' active' : ''), 'data-due': n, text: l, onclick: () => { date.value = day(n); draw(); } }))); date.addEventListener('change', draw); draw();
  const end = async (due, msg) => { Sheet.onClose = null; Sheet.close(); await khSetDue(p, due); toast(msg, 3500); if (after) after(); };
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `📅 ${p.name} ne kab dene ko kaha?` }), el('p', { class: 'msg', text: can('khataBalance') ? khBalanceLine(khBalance(p.id)) + '. Us din ye naam "Vasooli" mein sabse upar aayega.' : 'Us din ye naam "Vasooli" mein sabse upar aayega.' }), chips,
    el('div', { class: 'kf-2' }, el('div', {}, el('label', { class: 'lbl', text: 'Tareekh' }), date), el('div', {}, el('label', { class: 'lbl', text: 'Kitna (₹)' }), amt)), el('label', { class: 'lbl', text: 'Note' }), note,
    el('div', { class: 'sheet-actions' }, cur.date ? el('button', { class: 'btn danger', id: 'khDueDel', text: 'Wada hatayein', onclick: () => end(null, 'Wada hata diya') }) : el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }),
      el('button', { class: 'btn ok', id: 'khDueSave', text: 'Save', onclick: () => { if (!date.value) return; const v = khEvalAmount(amt.value); end({ date: date.value, amt: Number.isFinite(v) && v > 0 ? khRound(v) : 0, note: note.value.trim().slice(0, 80) }, `✓ ${p.name}: ${khShortDate(date.value)} ka wada`); } }))));
}

/* ---------------- the list: whom to call / visit today ---------------- */
const khDueList = () => { const A = khAges(); return KH.data.parties.filter(p => khBalance(p.id) > 0.5).map(p => ({ p, b: khBalance(p.id), a: A.get(p.id), d: khDue(p) })); };
const KH_VF = [['all', 'Sab'], ['wada', 'Aaj ka wada'], ['7', '7+ din'], ['15', '15+ din'], ['30', '30+ din']];
const khVMatch = (x, f) => f === 'all' ? true : f === 'wada' ? !!x.d && x.d.n <= 0 : x.a && x.a.days >= +f;
function khRenderVasooli(body) {
  const all = khDueList(), f = KHU.vf || 'all', wrap = el('div', { class: 'kk' }); const rank = x => x.d ? (x.d.st === 'late' ? 0 : x.d.st === 'today' ? 1 : 3) : 2;
  const list = all.filter(x => khVMatch(x, f)).sort((a, b) => rank(a) - rank(b) || (b.a ? b.a.days : 0) - (a.a ? a.a.days : 0) || b.b - a.b); const sum = l => l.reduce((n, x) => n + x.b, 0);
  wrap.append(el('div', { class: 'kv-top' }, el('div', {}, el('span', { text: f === 'all' ? `${all.length} logon se lena hai` : `${list.length} log` }), el('b', { class: 'kk-get', text: khMoney(sum(list)) })),
    list.length && can('remindAll') ? el('button', { class: 'btn ok', id: 'kvRemind', text: `📨 ${list.length} ko yaad dilayein`, onclick: () => khBulkRemind(list.map(x => x.p.id)) }) : null));
  wrap.append(el('div', { class: 'chips kv-f' }, ...KH_VF.map(([v, l]) => { const n = all.filter(x => khVMatch(x, v)).length; return el('button', { class: 'chip' + (f === v ? ' active' : ''), 'data-vf': v, text: n && v !== 'all' ? `${l} (${n})` : l, onclick: () => { KHU.vf = v; refreshKhataPages(); } }); })));
  if (!list.length) wrap.append(el('div', { class: 'kk-empty', text: all.length ? 'Is list mein koi nahi.' : 'Kisi par baaki nahi hai ✓' }));
  const box = el('div', { class: 'kk-list' });
  for (const x of list.slice(0, 400)) {
    const p = x.p; const btn = (t, l, run, id) => el('button', { class: 'kv-b', 'data-act': id, onclick: e => { e.stopPropagation(); run(); } }, el('span', { text: t }), l);
    box.append(el('div', { class: 'kv-row' + (x.d && x.d.n <= 0 ? ' ' + x.d.st : ''), 'data-pid': p.id },
      el('button', { class: 'kv-main', onclick: () => khOpenParty(p.id) }, khAvatar(p), el('span', { class: 'mid' }, el('b', { text: p.name }), el('span', { text: [khAgeText(x.a), x.a && x.a.last ? `aakhri payment ${khShortDate(x.a.last)}` : 'abhi tak kuch nahi diya'].filter(Boolean).join(' · ') }), x.d ? el('span', { class: 'kv-d ' + x.d.st, text: khDueText(x.d) + (x.d.amt ? ` · ${khMoney(x.d.amt)}` : '') + (x.d.note ? ` · ${x.d.note}` : '') + (x.d.by ? ` · ${x.d.by}` : '') }) : null), el('b', { class: 'kk-get', text: khMoney(x.b) })),
      el('div', { class: 'kv-acts' }, khHasPhone(p.phone) ? btn('📞', 'Call', () => openLink('tel:' + String(p.phone).replace(/[^\d+]/g, '')), 'call') : can('partyEdit') ? btn('📵', 'Number', () => khPartyForm(p), 'num') : null,
        khHasPhone(p.phone) && can('messages') ? btn('💬', 'Yaad', () => khRemind(p), 'rem') : null, can('khataAdd') ? btn('⬇', 'Mile', () => khEntryForm({ pid: p.id, effect: 'got' }), 'got') : null, btn('📅', 'Wada', () => khDueSheet(p), 'due'))));
  }
  if (list.length) wrap.append(box); if (list.length > 400) wrap.append(el('p', { class: 'kk-note', text: `…aur ${list.length - 400}` })); body.replaceChildren(wrap);
}

/* ---------------- one day at a glance ---------------- */
function khDayData(day) {
  const R = { day, gave: 0, got: 0, cash: 0, upi: 0, other: 0, n: 0, rec: new Map(), by: new Map(), rows: [] };
  for (const e of KH.data ? KH.data.entries : []) {
    if (e.deleted || e.date !== day) continue; R.n++; R.rows.push(e); const w = e.by || 'Aap'; let B = R.by.get(w); if (!B) R.by.set(w, B = { gave: 0, got: 0, n: 0 }); B.n++;
    if (e.effect === 'gave') { R.gave += e.amount; B.gave += e.amount; } else if (e.effect === 'got') { R.got += e.amount; B.got += e.amount; if (e.mode === 'upi') R.upi += e.amount; else if (e.mode === 'cash') R.cash += e.amount; else R.other += e.amount; } else { const k = khReasonOf(e).name; R.rec.set(k, (R.rec.get(k) || 0) + e.amount); }
  }
  for (const k of ['gave', 'got', 'cash', 'upi', 'other']) R[k] = khRound(R[k]); R.rows.sort(khByTime); return R;
}
function khDayText(R) {
  const L = [`*${settings.khataShop || APP.name}* – ${khLongDate(R.day)}`, `Udhaar diya: ${khMoney(R.gave)}`, `Paisa mila: ${khMoney(R.got)}` + (R.upi || R.cash ? ` (cash ${khMoney(R.cash + R.other)}, UPI ${khMoney(R.upi)})` : '')];
  for (const [k, v] of R.rec) L.push(`${k}: ${khMoney(v)}`); if (R.by.size > 1) for (const [k, b] of R.by) L.push(`${k}: diye ${khMoney(b.gave)}, mile ${khMoney(b.got)} (${b.n} entry)`);
  L.push(''); for (const e of R.rows.slice(0, 150)) L.push(`${(khParty(e.partyId) || {}).name || '-'} · ${khReasonOf(e).name} ${khMoney(e.amount)}`); if (R.rows.length > 150) L.push(`…aur ${R.rows.length - 150}`); return L.join('\n');
}
function khRenderDay(body) {
  const day = KHU.day || khToday(), R = khDayData(day), wrap = el('div', { class: 'kk' }); const go = n => { const d = khDate(day); d.setDate(d.getDate() + n); KHU.day = khISODay(d); refreshKhataPages(); };
  const pick = el('input', { type: 'date', value: day, 'aria-label': 'Tareekh' }); pick.addEventListener('change', () => { if (pick.value) { KHU.day = pick.value; refreshKhataPages(); } });
  wrap.append(el('div', { class: 'kd-nav' }, el('button', { class: 'kk-fbtn', 'aria-label': 'Pichhla din', text: '‹', onclick: () => go(-1) }), el('label', { class: 'kd-pick' }, el('span', { text: khDayHead(day) }), pick), el('button', { class: 'kk-fbtn', 'aria-label': 'Agla din', text: '›', disabled: day >= khToday(), onclick: () => go(1) })));
  const tile = (l, v, c, sub) => el('div', { class: 'kd-tile ' + (c || '') }, el('span', { text: l }), el('b', { text: khMoney(v) }), sub ? el('small', { text: sub }) : null);
  wrap.append(el('div', { class: 'kd-tiles' }, tile('Udhaar diya', R.gave, 'gave'), tile('Paisa mila', R.got, 'got'), tile('Cash', R.cash + R.other, '', R.other && R.cash ? `${khMoney(R.other)} mein cash/UPI nahi likha` : R.other ? 'cash/UPI likha nahi tha' : ''), tile('UPI / bank', R.upi, '', '')));
  if (R.rec.size) wrap.append(el('div', { class: 'kk-rsum' }, ...[...R.rec].map(([k, v]) => el('div', { class: 'r1' }, el('span', { text: k }), el('b', { text: khMoney(v) })))));
  if (R.by.size > 1 || (R.by.size === 1 && ![...R.by.keys()].includes('Aap'))) wrap.append(el('div', { class: 'kk-rsum' }, ...[...R.by].map(([k, b]) => el('div', { class: 'r1' }, el('span', { text: `${k} · ${b.n} entry` }), el('b', {}, el('span', { class: 'kk-get', text: khMoney(b.gave) }), ' / ', el('span', { class: 'kk-give', text: khMoney(b.got) }))))));
  if (R.rows.length) { const frag = document.createDocumentFragment(); R.rows.slice().reverse().slice(0, 300).forEach(e => frag.append(khEntryRow(e, null, true))); wrap.append(el('div', { class: 'kk-cols' }, el('span', { text: `${R.n} ENTRY` }), el('span', { class: 'gave', text: 'AAPNE DIYE' }), el('span', { class: 'got', text: 'AAPKO MILE' })), frag); }
  else wrap.append(el('div', { class: 'kk-empty', text: 'Is din khate mein koi entry nahi.' }));
  if (R.rows.length && can('reports')) wrap.append(el('button', { class: 'btn ok kf-wide', id: 'kdShare', text: '📤 Din ka hisaab bhejein', onclick: async () => { const t = khDayText(R); if (Native.on) { try { await Native.shareText('Din ka hisaab', t); } catch (e) {} return; } if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } } toast((await copyText(t)) ? 'Copy hua ✓' : 'Copy nahi hua'); } }));
  body.replaceChildren(wrap);
}

/* ---------------- mobile numbers that are missing (without them no message goes out) ---------------- */
const khNoPhone = () => { const A = khMaps(); return KH.data.parties.filter(p => !khHasPhone(p.phone)).sort((a, b) => Math.abs(A.bal.get(b.id) || 0) - Math.abs(A.bal.get(a.id) || 0)); };
function khPhonesSheet() {
  if (!need('partyEdit')) return; const list = khNoPhone(); if (!list.length) { toast('Sabke number hain ✓'); return; } const ks = khPlugin(); const box = el('div', { class: 'kb-rlist kn-list' }); let saved = 0; const head = el('p', { class: 'msg' });
  const say = () => { head.textContent = `${list.length - saved} khate mein number nahi hai. Number likhte hi save hota hai – phir publish ke saath unko bhi message jaayega.`; }; say();
  const put = async (p, v, row) => { const q = khParty(p.id); if (!q || !khHasPhone(v)) return; await khUpsertParty({ phone: v.trim() }, p.id); if (!row.classList.contains('ok')) { saved++; row.classList.add('ok'); say(); } };
  for (const p of list.slice(0, 300)) {
    const inp = el('input', { type: 'tel', inputmode: 'tel', placeholder: '10 ank', autocomplete: 'off', value: p.phone || '' }); const row = el('div', { class: 'kb-rrow', 'data-pid': p.id }, el('span', { class: 'nm', text: p.name }), inp);
    let t; inp.addEventListener('input', () => { clearTimeout(t); if (inp.value.replace(/\D/g, '').length >= 10) t = setTimeout(() => put(p, inp.value, row), 500); }); inp.addEventListener('change', () => { clearTimeout(t); put(p, inp.value, row); });
    if (ks) row.append(el('button', { class: 'chip', 'aria-label': 'Contacts se', text: '📇', onclick: async () => { Lock.trip(); try { const r = await ks.pickContact(); if (r && r.phone) { inp.value = r.phone; put(p, r.phone, row); } } catch (e) { toast('Contacts nahi khule'); } } })); box.append(row);
  }
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: '📵 Number jodein' }), head, box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', text: 'Ho gaya', onclick: () => Sheet.close() }))));
}

/* ---------------- two khate of one person → one ---------------- */
async function khMergeSheet(p) {
  if (!need('khataEdit') || !need('partyDelete')) return; const near = khSuggest(p.name, 8).filter(x => x.id !== p.id), rest = KH.data.parties.filter(x => x.id !== p.id && !near.includes(x)).sort((a, b) => a.name.localeCompare(b.name));
  const q = el('input', { type: 'search', class: 'kk-q', placeholder: 'Naam khojein', autocomplete: 'off' }), box = el('div', { class: 'kk-list km-list' });
  const draw = () => { const s = khNorm(q.value); box.replaceChildren(...[...near, ...rest].filter(x => !s || khNorm([x.name, ...(x.aliases || [])].join(' ')).includes(s)).slice(0, 60).map(x => el('button', { class: 'kk-row', 'data-pid': x.id, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khMerge(p, x), 260); } }, khAvatar(x), el('span', { class: 'mid' }, el('b', { text: x.name }), el('span', { text: `${khPartyEntries(x.id).length} entry` + (x.phone ? ' · ' + x.phone : '') })), el('span', { class: 'kk-amt ' + khCls(khBalance(x.id)) }, el('b', { text: khMoney(khBalance(x.id)) }), el('span', { text: khWord(khBalance(x.id)) }))))); };
  q.addEventListener('input', draw); draw();
  Sheet.show(el('div', { class: 'kf' }, el('h3', { text: `"${p.name}" mein kaunsa khata jodna hai?` }), el('p', { class: 'msg', text: 'Ek hi aadmi ke do khate ban gaye hon to dono ki entry aur baaki ek khate mein aa jaayenge. Doosra naam bhi aage isi khate ka mana jaayega.' }), q, box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Cancel', onclick: () => Sheet.close() }))));
}
async function khMerge(keep, gone, ask = true) {
  const a = khBalance(keep.id), b = khBalance(gone.id), n = khPartyEntries(gone.id).length; const say = v => `${khMoney(v)} ${khWord(v)}`;
  if (ask && !(await dialogConfirm({ title: `"${gone.name}" ko "${keep.name}" mein jodein?`, message: `${keep.name}: ${say(a)}\n${gone.name}: ${say(b)} (${n} entry)\n\nJud kar: ${say(khRound(a + b))}\n"${gone.name}" alag khata nahi rahega.`, okText: 'Jodein' }))) return false;
  try { await KhSnap.put(KH.data, `"${gone.name}" jodne se pehle`); } catch (e) { console.error(e); toast('Nahi jode – pehle ki copy nahi ban paayi'); return false; }
  const now = new Date().toISOString(); keep = khParty(keep.id); gone = khParty(gone.id); if (!keep || !gone) return false;
  for (const e of KH.data.entries) if (e.partyId === gone.id) { e.partyId = keep.id; e.updatedAt = now; }
  keep.opening = khRound((+keep.opening || 0) + (+gone.opening || 0)); if (!khHasPhone(keep.phone) && gone.phone) keep.phone = gone.phone; if (!keep.due && gone.due) keep.due = gone.due; if (!keep.limit && gone.limit) keep.limit = gone.limit;
  const al = keep.aliases || [], have = new Set([keep.name, ...al].map(khNorm)); for (const x of [gone.name, ...(gone.aliases || [])]) if (!have.has(khNorm(x))) { have.add(khNorm(x)); al.push(x); } keep.aliases = al; keep.updatedAt = now;
  khBin(Object.assign({}, gone, { opening: 0 })); KH.data.parties = KH.data.parties.filter(x => x.id !== gone.id); KH.data.lastPub = null; KH.ver++; WLog.add('khata', `"${gone.name}" → "${keep.name}" joda`); await khSave();
  if (Math.abs(khBalance(keep.id) - khRound(a + b)) > 0.01) console.error('merge', a, b, khBalance(keep.id)); render(true); toast(`✓ Jud gaye – ${keep.name}: ${say(khBalance(keep.id))}`, 5000); return true;
}

/* ---------------- deleted khate ---------------- */
function khRenderBin(body) {
  const L = (KH.data.bin || []).filter(b => !khParty(b.p.id)); const wrap = el('div', { class: 'kk' }, el('p', { class: 'kk-note', text: 'Delete kiye gaye khate (aakhri 300). Wapas laane par unki entry bhi wapas aa jaati hai.' }));
  if (!L.length) wrap.append(el('div', { class: 'kk-empty', text: 'Koi delete kiya khata nahi.' }));
  else wrap.append(el('div', { class: 'kk-list' }, ...L.map(b => el('div', { class: 'kk-row', style: 'cursor:default' }, khAvatar(b.p), el('span', { class: 'mid' }, el('b', { text: b.p.name }), el('span', { text: `hataya: ${khAgo(new Date(b.at).toISOString())} · ${KH.data.entries.filter(e => e.partyId === b.p.id && e.deleted && e.delParty).length} entry` })), el('button', { class: 'chip', text: 'Wapas', onclick: () => khUnbin(b.p.id) })))));
  body.replaceChildren(wrap);
}

/* ---------------- older states of the whole khata ---------------- */
async function khSnapSheet() {
  if (!need('khataEdit')) return; if (typeof teamWorker === 'function' && teamWorker()) return; const L = await KhSnap.list(); const box = el('div', { class: 'kb-rlist' }); const WHY = w => w === 'roz' ? 'roz ki copy' : w || '';
  box.replaceChildren(...(L.length ? L.map(x => el('button', { class: 'menu-item', 'data-snap': x.id, onclick: () => { Sheet.onClose = null; Sheet.close(); setTimeout(() => khSnapUse(x), 260); } }, el('span', { class: 'ic', text: '🕘' }), el('span', { style: 'flex:1' }, `${khLongDate(khISODay(new Date(x.at)))} · ${khTime(x.at)}`, el('span', { class: 'sub', text: `${x.p} khate · ${x.n} entry · lena ${khMoney(x.due)}${WHY(x.why) ? ' · ' + WHY(x.why) : ''}` })))) : [el('p', { class: 'msg', text: 'Abhi koi purani copy nahi – pehli copy aaj banegi.' })]));
  Sheet.show(el('div', {}, el('h3', { text: '🕘 Purani copy se wapas' }), el('p', { class: 'msg', text: 'App roz (aur har bade badlav se pehle) poore khate ki copy isi phone mein rakhta hai.' }), box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Band', onclick: () => Sheet.close() }))));
}
async function khSnapUse(x) {
  let old = null; try { old = await KhSnap.get(x.id); } catch (e) { console.error(e); } if (!old) { toast('Ye copy nahi mili'); return; } const S = khNormalize(JSON.parse(JSON.stringify(old))), D = KH.data; const have = new Map(D.entries.map(e => [e.id, e])), pp = new Set(D.parties.map(p => p.id));
  const binned = new Set((D.bin || []).map(b => b.p.id)), lostE = S.entries.filter(e => !e.deleted && !have.has(e.id)), lostP = S.parties.filter(p => !pp.has(p.id) && !binned.has(p.id));      // deleted or joined on purpose is not "lost"
  const k = await dialogMenu(`${khLongDate(khISODay(new Date(x.at)))} ki copy`, [
    { key: 'add', icon: '＋', label: 'Sirf jo kho gaya wo wapas laayein', sub: lostE.length || lostP.length ? `${lostP.length} khate, ${lostE.length} entry – aaj ka baaki sab waise hi rahega` : 'Kuch bhi khoya nahi hai' },
    { key: 'all', icon: '🕘', label: 'Poora khata us din jaisa kar dein', sub: `Uske baad ki entry hat jaayengi · us din: ${S.entries.filter(e => !e.deleted).length} entry`, danger: true }]);
  if (!k) return; if (k === 'add' && !lostE.length && !lostP.length) { toast('Kuch khoya nahi hai ✓'); return; }
  if (k === 'all' && !(await dialogConfirm({ title: 'Pakka?', message: `Khata ${khLongDate(khISODay(new Date(x.at)))} ${khTime(x.at)} jaisa ho jaayega. Aaj ki haalat ki copy bhi rakhi jaayegi, to ye bhi wapas ho sakta hai.`, okText: 'Kar dein', danger: true }))) return;
  try { await KhSnap.put(D, 'purani copy laane se pehle'); } catch (e) { toast('Nahi kiya – abhi ki copy nahi ban paayi'); return; }
  const now = new Date().toISOString();
  for (const p of k === 'add' ? lostP : S.parties) { const c = D.parties.find(q => q.id === p.id); if (!c) D.parties.push(Object.assign(p, { updatedAt: now })); else if (k === 'all' && JSON.stringify(c) !== JSON.stringify(p)) { for (const f of Object.keys(c)) delete c[f]; Object.assign(c, p, { updatedAt: now }); } }
  const put = (c, e) => { for (const f of Object.keys(c)) delete c[f]; Object.assign(c, e, { updatedAt: now }); };
  if (k === 'add') for (const e of lostE) D.entries.push(Object.assign(e, { updatedAt: now }));
  else { const keep = new Map(S.entries.map(e => [e.id, e])); for (const e of D.entries) { const o = keep.get(e.id); if (o) { keep.delete(e.id); if (JSON.stringify(o) !== JSON.stringify(e)) put(e, o); } else if (!e.deleted) { e.deleted = now; e.updatedAt = now; if (e.src && !e.src.detached) e.src = Object.assign({}, e.src, { lock: 'del', date: e.src.date || e.date }); } } for (const e of keep.values()) D.entries.push(Object.assign(e, { updatedAt: now })); D.lastPub = null; }
  D.bin = (D.bin || []).filter(b => !D.parties.some(p => p.id === b.p.id)); KH.ver++; khAdopt(); await khSave(); render(true); toast(k === 'add' ? `✓ ${lostP.length} khate, ${lostE.length} entry wapas` : '✓ Khata us din jaisa ho gaya', 5000);
}

/* ---------------- check-up: what could cost money ---------------- */
function khDoubles() {                                              // same person, day, amount and kind – written in two different places
  const by = new Map(), from = new Date(); from.setDate(from.getDate() - 90); const cut = khISODay(from); const ok = new Set(KH.data.okDup || []);
  for (const e of KH.data.entries) { if (e.deleted || e.date < cut || e.effect === 'none') continue; const k = [e.partyId, e.date, e.amount, e.effect].join('|'); let a = by.get(k); if (!a) by.set(k, a = []); a.push(e); }
  const place = e => e.src ? e.src.fileId + '|' + e.src.sheetId : 'hand'; return [...by.entries()].filter(([k, a]) => a.length > 1 && !ok.has(k) && new Set(a.map(place)).size > 1 && khParty(a[0].partyId)).map(([k, a]) => ({ k, a: a.sort(khByTime) }));
}
async function khRenderHealth(body) {
  const D = KH.data, wrap = el('div', { class: 'kk' }), out = []; const row = (st, t, sub, act, run, id) => out.push(el('button', { class: 'kh-row ' + st, id, disabled: !run, onclick: run || null }, el('span', { class: 'kh-i', text: st === 'ok' ? '✓' : st === 'bad' ? '!' : '•' }), el('span', { class: 'mid' }, el('b', { text: t }), sub ? el('span', { text: sub }) : null), act ? el('span', { class: 'kh-a', text: act + ' ›' }) : null));
  const lost = D.entries.filter(e => !e.deleted && !khParty(e.partyId)).length; if (lost) row('bad', `${lost} entry bina khate ke`, 'Inka naam kho gaya tha – ek tap mein wapas khata banega', 'Theek karein', async () => { khAdopt(); await khSave(); toast('✓ Theek hua'); }, 'khFixLost');
  const tw = khMaps().twins; if (tw.length) row('bad', `${tw.length} naam do khaton mein`, tw.slice(0, 3).map(x => x[0].name).join(', ') + ' – ek mein jod dein, warna baaki do jagah bat jaata hai', 'Jodein', () => khMerge(tw[0][0], tw[0][1]), 'khFixTwin'); else row('ok', 'Kisi naam ke do khate nahi');
  const db = khDoubles(); if (db.length) row('warn', `${db.length} entry shayad do baar`, db.slice(0, 2).map(x => `${khParty(x.a[0].partyId).name} ${khShortDate(x.a[0].date)} ${khMoney(x.a[0].amount)}`).join(' · '), 'Dekhein', khDoublesSheet, 'khFixDouble'); else row('ok', 'Koi entry do baar nahi dikhti', 'Pichhle 90 din, alag-alag notes mein');
  const np = khNoPhone().length; if (np) row('warn', `${np} khate mein mobile number nahi`, 'In logon ko message nahi jaata', 'Jodein', khPhonesSheet, 'khFixPhones'); else if (D.parties.length) row('ok', 'Sabke number hain');
  const late = khDueList().filter(x => x.d && x.d.st === 'late').length; if (late) row('warn', `${late} logon ka wada toot gaya`, 'Vasooli list mein sabse upar', 'Dekhein', () => { KHU.vf = 'wada'; openPage('kvasooli'); });
  const over = D.parties.filter(p => +p.limit > 0 && khBalance(p.id) > +p.limit + 0.5); if (over.length) row('warn', `${over.length} log udhaar limit se upar`, over.slice(0, 3).map(p => `${p.name} ${khMoney(khBalance(p.id))}`).join(' · '), 'Dekhein', () => { KHU.vf = 'all'; openPage('kvasooli'); });
  const slot = el('div', {}); const fails = SendQ.items.filter(x => x.st === 'fail' && Date.now() - x.t < 3 * 864e5).length; if (fails) row('warn', `${fails} message nahi gaye`, 'Pichhle 3 din', 'Dekhein', () => openPage('ksent'));
  if (typeof teamOn === 'function' && teamOn()) { const tr = teamTroubles(); if (tr.length) for (const x of tr) row(x.bad ? 'bad' : 'warn', x.t, x.sub, 'Team', () => openPage('team')); else row('ok', 'Sabhi phone ek jaise', 'Sync chalu'); }
  if (Native.on) { const last = LS.get('cnf_autobk', ''); if (GD.on) row(GD.st.err && GD.st.err !== 'net' ? 'bad' : 'ok', GD.st.err && GD.st.err !== 'net' ? 'Google par sync ruk gaya' : 'Google par surakshit', GD.status(), GD.st.err && GD.st.err !== 'net' ? 'Dekhein' : '', () => openPage('gmail')); else if (Cloud.on && !settings.cloudErr) row('ok', 'Drive backup chalu', settings.cloudAt ? 'aakhri: ' + khAgo(settings.cloudAt) : ''); else row(Cloud.on ? 'bad' : 'warn', Cloud.on ? 'Drive backup ruk gaya' : 'Data sirf is phone mein hai', 'Gmail se login karein – phone kho jaaye to bhi data bachega', 'Login', () => openPage('gmail')); if (last) row('ok', 'Phone mein roz backup', 'aakhri: ' + khLongDate(last)); }
  const sn = await KhSnap.list(); row(sn.length ? 'ok' : 'warn', sn.length ? `${sn.length} purani copy phone mein` : 'Abhi koi purani copy nahi', sn.length ? 'Galti ho jaaye to us din ka khata wapas la sakte hain' : 'Pehli copy aaj banegi', sn.length ? 'Dekhein' : '', sn.length ? khSnapSheet : null);
  const get = D.parties.reduce((a, p) => a + Math.max(0, khBalance(p.id)), 0); wrap.append(el('p', { class: 'kk-note', text: `${D.parties.length} khate · ${D.entries.filter(e => !e.deleted).length} entry · lena ${khMoney(get)}` }), el('div', { class: 'kh-list' }, ...out), slot);
  slot.append(el('p', { class: 'kk-note', text: 'Notes dekhe ja rahe hain…' })); body.replaceChildren(wrap);
  try { const P = await khScanNotes(); let n = 0, u = 0; for (const x of P) { n += x.n; u += x.unk; } if (state.fileId) { const pl = khPlan(); n += pl.count; u += khOpen(pl); } const s = !n && !u ? ['ok', 'Sab notes publish ho chuke hain', ''] : ['warn', `${n} badlav publish baaki` + (u ? `, ${u} line pakki karni hain` : ''), 'Jab tak publish na ho, khate mein nahi judta']; out.length = 0; row(s[0], s[1], s[2], n || u ? 'Publish' : '', n || u ? () => { closeAllPages(); setTimeout(khPublishAll, 300); } : null); slot.replaceChildren(el('div', { class: 'kh-list' }, ...out)); } catch (e) { console.error(e); slot.replaceChildren(); }
}
function khDoublesSheet() {
  const box = el('div', { class: 'kd2' }); const draw = () => { const L = khDoubles(); if (!L.length) { Sheet.close(); toast('✓ Ab koi shak nahi'); return; }
    box.replaceChildren(...L.slice(0, 40).map(({ k, a }) => el('div', { class: 'kp-card' }, el('b', { text: `${khParty(a[0].partyId).name} · ${khShortDate(a[0].date)} · ${khReasonOf(a[0]).name} ${khMoney(a[0].amount)}` }), ...a.map(e => el('div', { class: 'kd2-r' }, el('span', { text: (e.src ? `Note "${e.src.fileTitle || 'Untitled'}"` : 'Haath se') + (e.by ? ` · ${e.by}` : '') + ` · likha ${khShortDate(khISODay(new Date(e.createdAt)))} ${khTime(e.createdAt)}` }), el('button', { class: 'chip', text: '🗑 Ye hatayein', onclick: async () => { if (await khDeleteEntries([e], { noAsk: true })) draw(); } }))), el('button', { class: 'kp-link', text: '✓ Dono sahi hain', onclick: async () => { KH.data.okDup = [...(KH.data.okDup || []), k].slice(-500); await khSave(); draw(); } })))); };
  draw(); if (box.childElementCount) Sheet.show(el('div', {}, el('h3', { text: 'Shayad do baar likhi gayi' }), el('p', { class: 'msg', text: 'Ek hi din, ek hi grahak, ek hi rakam – do alag jagah. Galat ho to ek hata dein.' }), box, el('div', { class: 'sheet-actions' }, el('button', { class: 'btn ok', text: 'Ho gaya', onclick: () => Sheet.close() }))));
}

Object.assign(SETTINGS_PAGES, {
  kvasooli: { title: '🏃 Vasooli', cls: 'kpage', render: body => khRenderVasooli(body) },
  kday: { title: '📅 Din ka hisaab', cls: 'kpage', render: body => khRenderDay(body) },
  khealth: { title: '🛡 Khata jaanch', cls: 'kpage', render: body => { khRenderHealth(body).catch(e => console.error(e)); } },
  kbin: { title: '♻ Delete kiye khate', cls: 'kpage', render: body => khRenderBin(body) }
});
