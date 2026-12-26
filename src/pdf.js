/* =====================================================================
   PDF – pages are drawn on a canvas (so Hindi and every font works) and
   packed as JPEG pages into a small PDF file. No library needed.
   ===================================================================== */
const PDF_W = 1240, PDF_H = 1754;                                  // A4 at 150 dpi
const PDF_FONT = '"Roboto","Segoe UI",system-ui,"Noto Sans","Noto Sans Devanagari",Arial,sans-serif';
function b64ToBytes(b64) { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
function pdfFromCanvases(canvases, quality = 0.86) {
  const enc = new TextEncoder(); const parts = []; const offsets = []; let len = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  push('%PDF-1.4\n'); push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
  const n = canvases.length; const pageIds = canvases.map((_, i) => 3 + i * 3);
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pageIds.map(id => id + ' 0 R').join(' ')}] >>`);
  const PW = 595.28, PH = 841.89;
  canvases.forEach((c, i) => {
    const pid = pageIds[i], iid = pid + 1, cid = pid + 2;
    const jpg = c.jpg || b64ToBytes(c.toDataURL('image/jpeg', quality).split(',')[1]);
    const h = PW * c.height / c.width;                              // keep the canvas shape (normally A4)
    const ph = Math.max(PH, h);
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${ph.toFixed(2)}] /Resources << /XObject << /Im${i} ${iid} 0 R >> >> /Contents ${cid} 0 R >>`);
    obj(iid, [`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
    const cs = `q ${PW} 0 0 ${h.toFixed(2)} 0 ${(ph - h).toFixed(2)} cm /Im${i} Do Q`;
    obj(cid, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
  });
  const xref = len; const total = 3 + n * 3;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i] || 0).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
/* QR code on a canvas (qrcode-generator, MIT) */
function qrCanvas(text, px = 360) {
  if (typeof qrcode !== 'function') return null;
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(), quiet = 3, cell = Math.max(2, Math.floor(px / (n + quiet * 2)));
  const size = cell * (n + quiet * 2); const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, size, size); x.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + quiet) * cell, (r + quiet) * cell, cell, cell);
  return c;
}
const upiLink = (amount, note) => settings.khataUpi ? `upi://pay?pa=${encodeURIComponent(settings.khataUpi.trim())}&pn=${encodeURIComponent(settings.khataShop || APP.name)}${amount > 0 ? `&am=${(Math.round(amount * 100) / 100).toFixed(2)}` : ''}&cu=INR${note ? `&tn=${encodeURIComponent(note.slice(0, 40))}` : ''}` : '';

/* =====================================================================
   STATEMENT LAYOUT (bank / Khatabook style) – used by every PDF and report image.
   spec = {
     band: { left, right },                      dark header strip (shop name · app name)
     head: ['Gopi Statement', 'Phone : …', '(01 Jul 2026 - 31 Dec 2026)'],
     summary: [{ label, value, sub, color, bold }],  boxed figures with dividers
     meta: 'No. of Entries: 12',
     cols: [{ label, w (fraction), align, bg }],
     rows: [{ cells: [{ t, color, bold }] } | { kind: 'band', t, bg, color } | { kind: 'sum', cells }],
     total: { label, span, cells: [{ t, color }] },   Grand Total line under the table
     qr: { canvas, label, lines }, generated: 'Report Generated : …'
   }
   opts.single → one tall image (share as picture) instead of A4 pages.
   ===================================================================== */
const DOC = { ink: '#1F2937', ink2: '#4B5563', ink3: '#6B7280', line: '#D5DAE1', headBg: '#F1F4F7', band: '#0B3A82', red: '#C62828', green: '#0F7B4F', debitBg: '#FFF4F2', creditBg: '#E9F6F1' };
let docLogo = null;
setTimeout(() => docLogoImg(), 500);
function docLogoImg() {
  if (docLogo) return docLogo;
  if (typeof APP_ICON !== 'string' || !APP_ICON) return null;
  const im = new Image(); im.src = APP_ICON; docLogo = im; return im;
}
function docPages(spec, opts = {}) {
  const single = !!opts.single;
  const W = single ? 1080 : 1550, PH = Math.round(1550 * 297 / 210);       // A4 ≈ 188 dpi
  const k = W / 1240 * (single ? 1.15 : 1);                             // sizes below are written for a 1240 px page (picture: a bit bigger for phones)
  const M = Math.round(20 * k), ROW = Math.round(42 * k), COLH = Math.round(44 * k), FS = Math.round(19 * k), BAND = Math.round(78 * k), FOOT = Math.round(70 * k);
  const TW = W - 2 * M; const cols = spec.cols || []; const fr = cols.reduce((a, c) => a + (c.w || 1), 0);
  const colW = cols.map(c => Math.round(TW * (c.w || 1) / fr)); const colX = []; { let cx = M; colW.forEach(w => { colX.push(cx); cx += w; }); }
  const rows = (spec.rows || []).length > 6000 ? spec.rows.slice(0, 6000) : (spec.rows || []);
  const rowH = r => r.kind === 'band' ? Math.round(ROW * 0.95) : ROW;
  // height of the parts above / below the table
  const headH = Math.round(36 * k) + (spec.head || []).length * Math.round(34 * k) + Math.round(8 * k);
  const sumH = spec.summary && spec.summary.length ? Math.round(124 * k) : 0;
  const metaH = spec.meta ? Math.round(44 * k) : Math.round(14 * k);
  const totH = spec.total ? Math.round(ROW + 30 * k) : 0;
  const qrH = spec.qr && spec.qr.canvas ? Math.round(300 * k) : 0;
  const genH = Math.round(54 * k) + FOOT;
  const firstTop = BAND + headH + sumH + metaH;
  const H = single ? firstTop + COLH + rows.reduce((a, r) => a + rowH(r), 0) + totH + qrH + genH + Math.round(10 * k) : PH;
  const pages = []; let c, x, y;
  const font = (w, s) => `${w} ${Math.round(s * k)}px ${PDF_FONT}`;
  const fit = (s, w) => { s = String(s == null ? '' : s); if (x.measureText(s).width <= w) return s; while (s.length > 1 && x.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  const hline = (x1, x2, yy) => { x.fillRect(x1, Math.round(yy), x2 - x1, Math.max(1, Math.round(k))); };
  const vline = (xx, y1, y2) => { x.fillRect(Math.round(xx), y1, Math.max(1, Math.round(k)), y2 - y1); };
  const drawBand = () => {
    x.fillStyle = DOC.band; x.fillRect(0, 0, W, BAND);
    x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.textAlign = 'left'; x.font = font(600, 22); x.fillText(fit((spec.band || {}).left || '', W * 0.55), M + Math.round(28 * k), BAND / 2);
    const lg = docLogoImg(); const rt = (spec.band || {}).right || APP.name; x.font = font(800, 24); x.textAlign = 'right';
    const tw = x.measureText(rt).width; x.fillText(rt, W - M - Math.round(10 * k), BAND / 2);
    if (lg && lg.complete && lg.naturalWidth) { const s = Math.round(40 * k); x.drawImage(lg, W - M - Math.round(10 * k) - tw - s - Math.round(10 * k), BAND / 2 - s / 2, s, s); }
  };
  const drawColHead = () => {
    x.fillStyle = DOC.headBg; x.fillRect(M, y, TW, COLH);
    x.fillStyle = DOC.ink2; x.font = font(500, 18); x.textBaseline = 'middle';
    cols.forEach((col, i) => { x.textAlign = 'center'; x.fillText(fit(col.label, colW[i] - 10), colX[i] + colW[i] / 2, y + COLH / 2); });
    x.fillStyle = DOC.line; hline(M, M + TW, y); hline(M, M + TW, y + COLH); colX.forEach(cx => vline(cx, y, y + COLH)); vline(M + TW, y, y + COLH);
    y += COLH;
  };
  const seal = (last) => {
    if (!c) return; const i = pages.length - 1;
    x.textBaseline = 'middle';
    if (last) {
      const gy = H - FOOT - Math.round(30 * k);
      x.textAlign = 'left'; x.fillStyle = DOC.band; x.font = font(500, 15); x.fillText(spec.generated || '', M, gy);
      x.fillStyle = DOC.band; x.fillRect(0, H - FOOT, W, FOOT);
      x.fillStyle = '#fff'; x.font = font(600, 17); x.fillText('Made with ' + APP.name + ' – notes + khata book, offline', M + Math.round(8 * k), H - FOOT / 2);
      if (!single) { x.textAlign = 'right'; x.fillText(`Page ${i + 1}`, W - M - Math.round(8 * k), H - FOOT / 2); }
    } else { x.textAlign = 'right'; x.fillStyle = '#9AA1AB'; x.font = font(500, 15); x.fillText(`Page ${i + 1}`, W - M, H - Math.round(28 * k)); x.textAlign = 'left'; x.fillText(fit((spec.band || {}).left || '', W / 2), M, H - Math.round(28 * k)); }
    if (single) return;
    pages[i] = { width: c.width, height: c.height, jpg: b64ToBytes(c.toDataURL('image/jpeg', pages.length > 40 ? 0.8 : 0.88).split(',')[1]) };
    c.width = c.height = 1;
  };
  const newPage = first => {
    seal(false);
    c = document.createElement('canvas'); c.width = W; c.height = H; x = c.getContext('2d'); pages.push(c);
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    if (first) {
      drawBand(); y = BAND + Math.round(36 * k);
      x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = DOC.ink;
      (spec.head || []).forEach((t, j) => { x.font = j === 0 ? font(500, 28) : font(400, 21); x.fillStyle = j === 0 ? '#111' : DOC.ink; x.fillText(fit(t, TW), W / 2, y + Math.round(10 * k)); y += Math.round(34 * k); });
      y += Math.round(8 * k);
      if (sumH) {
        const bx = M + Math.round(2 * k), bw = TW - Math.round(4 * k), bh = sumH - Math.round(18 * k), n = spec.summary.length, cw = bw / n;
        x.fillStyle = '#fff'; x.strokeStyle = DOC.line; x.lineWidth = Math.max(1, 1.5 * k); x.beginPath(); x.roundRect ? x.roundRect(bx, y, bw, bh, 8 * k) : x.rect(bx, y, bw, bh); x.stroke();
        spec.summary.forEach((s, j) => {
          const cx0 = bx + j * cw; const al = j === 0 ? 'left' : j === n - 1 ? 'right' : 'left'; const tx = j === 0 ? cx0 + 18 * k : j === n - 1 ? cx0 + cw - 26 * k : cx0 + cw * 0.3;
          if (j) { x.fillStyle = '#C9CED6'; x.fillRect(cx0, y + 16 * k, Math.max(2, 3 * k), bh - 32 * k); }
          x.textAlign = al; x.textBaseline = 'middle';
          x.fillStyle = '#111'; x.font = font(400, 20); x.fillText(fit(s.label, cw - 30 * k), tx, y + 32 * k);
          x.fillStyle = s.color || '#111'; x.font = font(s.bold ? 800 : 500, 21); x.fillText(fit(s.value, cw - 30 * k), tx, y + 63 * k);
          if (s.sub) { x.fillStyle = '#111'; x.font = font(400, 19); x.fillText(fit(s.sub, cw - 30 * k), tx, y + 93 * k); }
        });
        y += sumH;
      }
      if (spec.meta) { x.textAlign = 'left'; x.fillStyle = '#111'; x.font = font(400, 15); x.fillText(spec.meta, M, y + Math.round(8 * k)); y += metaH; } else y += metaH;
    } else y = M + Math.round(10 * k);
    drawColHead();
  };
  newPage(true);
  const bottom = () => H - (single ? genH : Math.round(70 * k));
  for (const r of rows) {
    const h = rowH(r);
    if (!single && y + h > bottom()) newPage(false);
    if (r.kind === 'band') {
      x.fillStyle = r.bg || '#EEF2FF'; x.fillRect(M, y, TW, h);
      x.fillStyle = r.color || DOC.band; x.font = font(700, 18); x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(fit(r.t, TW - 30 * k), M + 14 * k, y + h / 2);
      x.fillStyle = DOC.line; hline(M, M + TW, y + h); vline(M, y, y + h); vline(M + TW, y, y + h); y += h; continue;
    }
    cols.forEach((col, i) => { const bg = r.kind === 'sum' ? '#EEF2F7' : col.bg; if (bg) { x.fillStyle = bg; x.fillRect(colX[i], y, colW[i], h); } });
    x.textBaseline = 'middle';
    cols.forEach((col, i) => {
      const cell = r.cells[i]; if (!cell || cell.t == null || cell.t === '') return;
      x.fillStyle = cell.color || (r.kind === 'sum' ? '#111' : '#3F4651'); x.font = font(cell.bold || r.kind === 'sum' ? 700 : 400, cell.size || 18);
      const al = col.align || 'left'; x.textAlign = al;
      const tx = al === 'right' ? colX[i] + colW[i] - 12 * k : al === 'center' ? colX[i] + colW[i] / 2 : colX[i] + 12 * k;
      x.fillText(fit(cell.t, colW[i] - 22 * k), tx, y + h / 2);
    });
    x.fillStyle = DOC.line; hline(M, M + TW, y); hline(M, M + TW, y + h); colX.forEach(cx => vline(cx, y, y + h)); vline(M + TW, y, y + h);
    y += h;
  }
  if (spec.total) {
    if (!single && y + totH > bottom()) newPage(false);
    y += Math.round(26 * k); const span = spec.total.span || 2; const lw = colX[span] - M; const rest = cols.length - span; const vw = (TW - lw) / Math.max(1, spec.total.cells.length);
    x.fillStyle = DOC.headBg; x.fillRect(M, y, lw, ROW);
    x.fillStyle = DOC.ink2; x.font = font(500, 18); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(spec.total.label || 'Grand Total', M + lw / 2, y + ROW / 2);
    const aligned = spec.total.cells.length === rest; const cx = j => aligned ? colX[span + j] : M + lw + j * vw, cw = j => aligned ? colW[span + j] : vw;
    spec.total.cells.forEach((cl, j) => { const xx = cx(j); if (cl.bg) { x.fillStyle = cl.bg; x.fillRect(xx, y, cw(j), ROW); } x.fillStyle = cl.color || '#3F4651'; x.font = font(cl.bold ? 700 : 500, 18); x.textAlign = 'right'; x.fillText(fit(cl.t, cw(j) - 20 * k), xx + cw(j) - 12 * k, y + ROW / 2); });
    x.fillStyle = DOC.line; hline(M, M + TW, y); hline(M, M + TW, y + ROW); vline(M, y, y + ROW); vline(M + lw, y, y + ROW); spec.total.cells.forEach((_, j) => vline(cx(j) + cw(j), y, y + ROW));
    y += ROW;
  }
  if (qrH) {
    if (!single && y + qrH + 20 > bottom()) newPage(false);
    y += Math.round(30 * k); const s = Math.round(240 * k);
    x.strokeStyle = DOC.line; x.lineWidth = Math.max(1, 1.5 * k); x.beginPath(); x.roundRect ? x.roundRect(M, y - 10 * k, TW, s + 20 * k, 8 * k) : x.rect(M, y - 10 * k, TW, s + 20 * k); x.stroke();
    x.drawImage(spec.qr.canvas, M + 14 * k, y, s, s);
    x.fillStyle = '#111'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = font(700, 26); x.fillText(spec.qr.label || 'Scan to pay', M + s + 44 * k, y + 70 * k);
    x.font = font(400, 20); x.fillStyle = DOC.ink2; (spec.qr.lines || []).forEach((l, i) => x.fillText(l, M + s + 44 * k, y + 120 * k + i * 36 * k));
    y += qrH - Math.round(30 * k);
  }
  if (!single && y > H - genH) newPage(false);
  seal(true);
  return single ? c : pages;
}
function color(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; }
async function shareBlobFile(blob, name, title) {
  if (Native.on) { try { await Native.shareFile(name, blob, title || name); } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('Share nahi hua'); } return; }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: title || name }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  await saveBlob(blob, name); toast('PDF save hua ✓');
}

/* ---- note → PDF (this tab or all tabs) ---- */
function sheetRows(sh, isCur) {
  const texts = (isCur ? ED.value : sh.text).split('\n');
  const calc = isCur && state.calc ? state.calc : Engine.run(texts, engineOpts({ total: sh.total }));
  const amtCol = (AMOUNTS[settings.amountColor] || AMOUNTS.blue)[0];
  const rows = []; let n = 0;
  texts.forEach((t, i) => {
    const l = calc.lines[i] || {}; const text = t.trim();
    if (!text) { if (rows.length && rows[rows.length - 1].kind !== 'gap') rows.push({ kind: 'gap' }); return; }
    if (l.kind === 'date') { rows.push({ kind: 'date', cells: [{ t: text.replace(/📅/g, '').replace(/:$/, '') }], bg: HILITES[settings.dateHl] && settings.dateHl !== 'none' ? HILITES[settings.dateHl] : '#FFF176' }); n = 0; return; }
    if (l.kind === 'comment') { rows.push({ kind: 'row', cells: [{ t: '' }, { t: text.replace(/^(\/\/|#)\s*/, ''), color: '#777' }, { t: '' }] }); return; }
    const res = l.kind === 'num' ? fmtNum(l.value) : l.kind === 'other' ? l.display : '';
    rows.push({ kind: l.agg ? 'sum' : 'row', cells: [{ t: l.kind === 'num' && l.countable ? String(++n) : '', color: '#777' }, { t: text.replace(/\s#[^\s#\d][^\s#]*/g, '') }, { t: res, color: l.kind === 'num' && l.value < 0 ? '#C62828' : amtCol, bold: true }] });
  });
  while (rows.length && rows[rows.length - 1].kind === 'gap') rows.pop();
  const total = isCur ? totalString() : (sh.total.mode === 'count' ? String(sheetValue(sh)) : fmtNum(sheetValue(sh)));
  return { rows, total, label: sh.total.label || 'Total' };
}
function notePdfPages(all) {
  const cols = [{ label: 'S.No', w: 1, align: 'center' }, { label: 'Item', w: 6.4 }, { label: 'Amount', w: 2.6, align: 'right', bg: '#F3F6FF' }];
  const sheets = all ? state.sheets.map((sh, i) => [sh, i === state.sheetIdx]) : [[state.sheets[state.sheetIdx], true]];
  const rows = []; const summary = []; let total = null;
  for (const [sh, cur] of sheets) {
    const r = sheetRows(sh, cur);
    if (all && state.sheets.length > 1) rows.push({ kind: 'band', t: sh.name, bg: '#E8EEFF' });
    for (const x of r.rows) {
      if (x.kind === 'gap') continue;
      if (x.kind === 'date') { rows.push({ kind: 'band', t: x.cells[0].t, bg: '#FFF7D6', color: '#5B4300' }); continue; }
      rows.push(x);
    }
    if (all && state.sheets.length > 1) { rows.push({ kind: 'sum', cells: [{ t: '' }, { t: `${r.label} · ${sh.name}` }, { t: r.total }] }); summary.push({ label: sh.name, value: r.total }); }
    else total = { label: r.label, span: 2, cells: [{ t: r.total, bold: true, color: '#111', bg: '#E8EEFF' }] };
  }
  if (all && state.sheets.length > 1) total = { label: 'Sab tabs ka total', span: 2, cells: [{ t: fmtNum(grandTotal()), bold: true, color: '#111', bg: '#E8EEFF' }] };
  const sub = [state.folder ? 'Folder: ' + folderName(state.folder) : '', !all && state.sheets.length > 1 ? 'Tab: ' + state.sheets[state.sheetIdx].name : '', all && state.sheets.length > 1 ? `${state.sheets.length} tabs` : ''].filter(Boolean).join('  ·  ');
  const n = rows.filter(r => !r.kind || r.kind === 'row').length;
  return docPages({ band: { left: settings.khataShop || APP.name }, head: [displayTitle(), sub, fmtDate()].filter(Boolean), summary: summary.length > 1 && summary.length <= 5 ? summary : null, meta: `No. of lines: ${n}`, cols, rows, total, generated: docGenerated() });
}
function docGenerated() { const d = new Date(); let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `Report Generated : ${String(h).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${ap} | ${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; }
async function sharePdf(all) {
  toast('PDF ban rahi hai…', 1200);
  await new Promise(r => setTimeout(r, 30));
  try {
    const pages = notePdfPages(all); const blob = pdfFromCanvases(pages);
    await shareBlobFile(blob, safeName(displayTitle() + (all ? ' (sab tabs)' : '')) + '.pdf', displayTitle());
  } catch (e) { console.error(e); toast('PDF nahi bani'); }
}
function pdfMenu() {
  if (state.sheets.length < 2) return sharePdf(false);
  dialogMenu('📄 PDF', [
    { key: 'one', icon: '📄', label: 'Is tab ka PDF', sub: state.sheets[state.sheetIdx].name },
    { key: 'all', icon: '📚', label: `Sab ${state.sheets.length} tabs ek PDF mein`, sub: 'Har tab alag hisse mein + sabka total' }
  ]).then(k => { if (k) sharePdf(k === 'all'); });
}

/* =====================================================================
   Payment card – a small picture that goes with every WhatsApp message:
   amount (baaki), the entries just written, UPI QR + UPI ID, shop name.
   ===================================================================== */
const KH_CARD = {
  hinglish: { remind: '{naam} ji ke liye payment reminder', entry: '{naam} ji ka hisaab', due: 'Kul baaki', adv: 'Aapke jama', clear: 'Hisaab barabar ✓', upto: '{date} tak', by: '{dukaan} ne bheja', scan: 'Scan karke pay karein', any: 'PhonePe · Google Pay · Paytm · BHIM', more: '+{n} aur entry' },
  hindi: { remind: '{naam} जी के लिए पेमेंट रिमाइंडर', entry: '{naam} जी का हिसाब', due: 'कुल बाकी', adv: 'आपके जमा', clear: 'हिसाब बराबर ✓', upto: '{date} तक', by: '{dukaan} ने भेजा', scan: 'स्कैन करके पेमेंट करें', any: 'PhonePe · Google Pay · Paytm · BHIM', more: '+{n} और एंट्री' },
  english: { remind: 'Payment reminder for {naam}', entry: 'Statement for {naam}', due: 'Balance due', adv: 'Your advance', clear: 'All settled ✓', upto: 'as on {date}', by: 'Sent by {dukaan}', scan: 'Scan to pay', any: 'PhonePe · Google Pay · Paytm · BHIM', more: '+{n} more' }
};
function khCardOrnament(x, cx, cy, R) {                          // simple line-art flower in the corner
  x.save(); x.strokeStyle = '#C9CCD3'; x.lineWidth = 3; x.lineCap = 'round';
  for (let ring = 0; ring < 3; ring++) {
    const r0 = R * (0.22 + ring * 0.26), r1 = r0 + R * 0.24, n = 10 + ring * 6;
    for (let i = 0; i < n; i++) {
      const a = (i + (ring % 2) * 0.5) / n * Math.PI * 2, w = Math.PI / n * 0.92;
      x.beginPath(); x.moveTo(cx + Math.cos(a - w) * r0, cy + Math.sin(a - w) * r0);
      x.quadraticCurveTo(cx + Math.cos(a) * (r1 + R * 0.06), cy + Math.sin(a) * (r1 + R * 0.06), cx + Math.cos(a + w) * r0, cy + Math.sin(a + w) * r0); x.stroke();
      if (ring === 2) { x.beginPath(); x.arc(cx + Math.cos(a) * (r0 + R * 0.12), cy + Math.sin(a) * (r0 + R * 0.12), R * 0.025, 0, Math.PI * 2); x.stroke(); }
    }
    x.beginPath(); x.arc(cx, cy, r0, 0, Math.PI * 2); x.stroke();
  }
  x.beginPath(); x.arc(cx, cy, R * 0.1, 0, Math.PI * 2); x.stroke(); x.restore();
}
/* party + the entry ids this message is about (none → reminder) → canvas */
function khPayCard(p, ids) {
  const W0 = KH_CARD[settings.khataLang] || KH_CARD.hinglish; const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] == null ? '' : v[k]);
  const bal = khBalance(p.id); const due = bal > 0.5; const upi = (settings.khataUpi || '').trim(); const withQr = !!(due && upi && typeof qrcode === 'function');
  const shop = settings.khataShop || ''; const ents = (ids || []).map(id => KH.data.entries.find(e => e.id === id)).filter(e => e && !e.deleted);
  const W = 1200, H = 680, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const SERIF = '"Noto Serif", Georgia, "Times New Roman", serif', SANS = 'Roboto, "Noto Sans", "Segoe UI", sans-serif';
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  khCardOrnament(x, W - 40, 40, 300);
  x.fillStyle = 'rgba(255,255,255,.55)'; x.fillRect(W - 340, 0, 340, 330);   // keep text readable over the flower
  const L = withQr ? 60 : 150, R = withQr ? 770 : W - 150, mid = (L + R) / 2;
  const text = (s, y, font, color, max = R - L, align = 'center') => {
    let size = +font.match(/(\d+)px/)[1]; x.font = font; while (x.measureText(s).width > max && size > 16) { size -= 2; x.font = font.replace(/\d+px/, size + 'px'); }
    x.fillStyle = color; x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillText(s, align === 'center' ? mid : L, y);
  };
  let y = 74;
  if (shop) { x.save(); text(shop.toUpperCase(), y, `700 24px ${SANS}`, '#6B7280'); x.restore(); y += 62; } else y += 30;
  text(fill(ents.length || !due ? W0.entry : W0.remind, { naam: p.name }), y, `700 46px ${SERIF}`, '#111827'); y += 22;
  if (ents.length) {
    const show = ents.slice(0, 3);
    for (const e of show) {
      y += 42; const got = e.effect === 'got'; const r = khReasonOf(e);
      text(`${khShortDate(e.date)} · ${r.name}  ${got ? '−' : e.effect === 'gave' ? '+' : ''}${khMoney(e.amount)}`, y, `500 30px ${SANS}`, got ? '#15803D' : e.effect === 'gave' ? '#B91C1C' : '#374151');
    }
    if (ents.length > 3) { y += 34; text(fill(W0.more, { n: ents.length - 3 }), y, `500 24px ${SANS}`, '#6B7280'); }
    y += 18;
  }
  const big = Math.abs(bal) < 0.5;
  y += 54; text(big ? W0.clear : due ? W0.due : W0.adv, y, `600 30px ${SANS}`, '#4B5563');
  if (!big) { y += 112; text(khMoney(bal), y, `700 112px ${SERIF}`, due ? '#DC2638' : '#15803D'); }
  y += 50; text(fill(W0.upto, { date: khLongDate(khToday()) }), y, `400 30px ${SERIF}`, '#6B7280');
  const fy = Math.max(y + 70, H - 92);
  if (shop) text(fill(W0.by, { dukaan: shop }), Math.min(fy, H - 80), `500 40px ${SERIF}`, '#111827');
  if (settings.khataShopPhone) text(String(settings.khataShopPhone), Math.min(fy, H - 80) + 48, `400 30px ${SERIF}`, '#6B7280');
  if (withQr) {                                                    // QR box on the right
    const bx = 810, by = 96, bw = 340, bh = 520;
    x.fillStyle = '#fff'; x.strokeStyle = '#E5E7EB'; x.lineWidth = 3; x.beginPath(); x.roundRect ? x.roundRect(bx, by, bw, bh, 26) : x.rect(bx, by, bw, bh); x.fill(); x.stroke();
    x.fillStyle = '#5F259F'; x.font = `700 26px ${SANS}`; x.textAlign = 'center'; x.fillText(W0.scan, bx + bw / 2, by + 48);
    const q = qrCanvas(upiLink(bal, ('Khata ' + p.name).slice(0, 40)), 290);
    if (q) { const s = 280; x.imageSmoothingEnabled = false; x.drawImage(q, bx + (bw - s) / 2, by + 70, s, s); }
    x.fillStyle = '#111827'; let fs = 24; x.font = `700 ${fs}px ${SANS}`; while (x.measureText('UPI: ' + upi).width > bw - 30 && fs > 14) { fs -= 1; x.font = `700 ${fs}px ${SANS}`; }
    x.fillText('UPI: ' + upi, bx + bw / 2, by + 396);
    x.fillStyle = '#DC2638'; x.font = `700 30px ${SANS}`; x.fillText(khMoney(bal), bx + bw / 2, by + 440);
    x.fillStyle = '#6B7280'; x.font = `500 17px ${SANS}`; x.fillText(W0.any, bx + bw / 2, by + 484);
  }
  return c;
}
const khPayCardB64 = (p, ids) => { try { return khPayCard(p, ids).toDataURL('image/png').split(',')[1]; } catch (e) { return ''; } };
async function khSharePayCard(p) {
  const c = khPayCard(p, []); const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  await shareBlobFile(blob, `payment-${khNorm(p.name).replace(/\W+/g, '-') || 'grahak'}.png`, p.name);
}
