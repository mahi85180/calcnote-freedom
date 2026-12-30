/* ---------------- notes from the owner of the app: a message for everybody, "please update", new teams on / off ----------------
   Asked at the start, at most every 3 hours, only when "Check for updates automatically" is on.  The app sends its version, whether it is
   the first ask of the day and whether it is a new installation – no name, no number, no id, nothing from the notes or the khata. */
const RC_OLD = !!LS.get('cnf_update_checked', '') || !!LS.get('cnf_news', '') || !!LS.get('cnf_welcome', '');      // read at the start: the app was here before, not a new installation
const Remote = {
  url: 'https://uab.m-singh737475.workers.dev/cn/config', link: 'https://tinyurl.com/CalcNoteFreedom',
  last() { try { return JSON.parse(LS.get('cnf_rc', '')) || {}; } catch (e) { return {}; } },
  teamsOpen() { return this.last().team !== 0; },
  async auto() {
    if (!settings.autoUpdate || !Native.on || Date.now() - (+LS.get('cnf_rc_at', '0')) < 3 * 36e5) return;
    const today = khToday(), first = LS.get('cnf_rc_day', '') !== today, fresh = !LS.get('cnf_rc_day', '') && !RC_OLD; const q = new URLSearchParams({ v: APP.version }); if (first) q.set('d', '1'); if (first && fresh) q.set('n', '1');
    const c = window.AbortController ? new AbortController() : null, t = setTimeout(() => c && c.abort(), 9000); let j;
    try { const r = await fetch(this.url + '?' + q, { cache: 'no-store', credentials: 'omit', signal: c ? c.signal : undefined }); if (!r.ok) return; j = await r.json(); } catch (e) { return; } finally { clearTimeout(t); }
    if (!j || typeof j !== 'object') return; LS.set('cnf_rc_at', String(Date.now())); LS.set('cnf_rc_day', today); LS.set('cnf_rc', JSON.stringify({ team: j.team === 0 ? 0 : 1, minBuild: +j.minBuild || 0 }));
    const cur = await Updater.current(); if (cur.build && +j.minBuild > cur.build && LS.get('cnf_rc_upd', '') !== today) { LS.set('cnf_rc_upd', today); Updater.check(true); return; }
    this.show(j.notice);
  },
  show(n, tries = 0) {
    if (!n || !n.id || (!n.title && !n.text) || LS.get('cnf_rc_seen', '') === String(n.id)) return;
    if (Sheet.isOpen || document.hidden || !document.body || $('#lock').classList.contains('open') || $('#lock').classList.contains('cover') || $('#trouble')) { if (tries < 20) setTimeout(() => this.show(n, tries + 1), 5000); return; }
    LS.set('cnf_rc_seen', String(n.id)); const url = /^https:\/\/[^\s"'<>]+$/.test(String(n.url || '')) ? String(n.url) : '';
    Sheet.show(el('div', { id: 'rcNote' }, el('h3', { text: String(n.title || APP.name).slice(0, 80) }), n.text ? el('p', { class: 'msg', style: 'white-space:pre-line', text: String(n.text).slice(0, 600) }) : null,
      el('div', { class: 'sheet-actions' }, el('button', { class: 'btn cancel', text: 'Theek hai', onclick: () => Sheet.close() }), url ? el('button', { class: 'btn ok', text: String(n.btn || 'Kholein').slice(0, 30), onclick: () => { Sheet.close(); openLink(url); } }) : null)));
  }
};
