// Phones whose WebView is older: "inset" is written out, and for colours made with color-mix() (Chrome 111) there is a plain
// colour inside "@supports not (…)".  Newer phones never look at that part.
function args(s, i) { // the comma separated parts of the bracket that opens at s[i]
  let d = 0, a = i + 1; const out = [];
  for (let k = i; k < s.length; k++) {
    if (s[k] === '(') d++; else if (s[k] === ')') { d--; if (!d) { out.push(s.slice(a, k).trim()); return { out, end: k + 1 }; } } else if (s[k] === ',' && d === 1) { out.push(s.slice(a, k).trim()); a = k + 1; }
  }
  throw new Error('bracket not closed: ' + s.slice(i, i + 80));
}
function plain(v) { // color-mix(in srgb, A 14%, B) → the colour that makes up most of it
  for (let i = v.indexOf('color-mix('); i >= 0; i = v.indexOf('color-mix(')) {
    const { out, end } = args(v, i + 9); const part = x => { const m = /^([\s\S]*?)\s+([\d.]+)%$/.exec(x); return m ? [m[1].trim(), +m[2]] : [x, null]; };
    const [a, pa] = part(out[1]), [b, pb] = part(out[2]); const wa = pa != null ? pa : pb != null ? 100 - pb : 50; v = v.slice(0, i) + (wa >= 50 ? a : b) + v.slice(end);
  }
  return v;
}
function decls(body) { const out = []; let d = 0, a = 0; for (let k = 0; k <= body.length; k++) { const c = body[k]; if (c === '(') d++; else if (c === ')') d--; else if ((c === ';' && !d) || k === body.length) { const x = body.slice(a, k).trim(); if (x) out.push(x); a = k + 1; } } return out; }
function fallback(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, ''); const out = [];
  (function walk(s, wrap) {
    for (let i = 0; i < s.length;) {
      const o = s.indexOf('{', i); if (o < 0) break; const sel = s.slice(i, o).replace(/^[\s;}]+/, '').trim(); let d = 1, k = o + 1; while (k < s.length && d) { if (s[k] === '{') d++; else if (s[k] === '}') d--; k++; }
      const body = s.slice(o + 1, k - 1);
      if (/^@(media|supports)/.test(sel)) walk(body, wrap.concat(sel));
      else if (sel[0] !== '@') { const l = decls(body).filter(x => x.includes('color-mix(')).map(plain).map(x => /::selection/.test(sel) ? x.replace('transparent', 'rgba(90,130,240,.35)') : x); if (l.length) out.push(wrap.map(w => w + '{').join('') + `${sel}{${l.join(';')}}` + '}'.repeat(wrap.length)); }
      i = k;
    }
  })(css, []);
  return out.length ? `\n@supports not (color:color-mix(in srgb,red,blue)){\n${out.join('\n')}\n}\n` : '';
}
const inset = css => css.replace(/([;{\s])inset:\s*([^;}]+)/g, (m, p, v) => { const a = v.trim().split(/\s+/); const t = a[0], r = a[1] || t, b = a[2] || t, l = a[3] || r; return `${p}top:${t};right:${r};bottom:${b};left:${l}`; });
exports.oldCss = html => html.replace(/<style>([\s\S]*?)<\/style>/g, (m, css) => { const c = inset(css); return `<style>${c}${fallback(c)}</style>`; });
exports.plain = plain;
