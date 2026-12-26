/* =====================================================================
   GUARD – small bridge to the phone's own protections (Android):
   fingerprint / screen lock, and "no screenshots, hidden in recent apps".
   ===================================================================== */
const Guard = {
  p() { return Native.on ? Native.p('Guard') : null; },
  async can() { const p = this.p(); if (!p) return false; try { const r = await p.info(); return !!(r && r.secure); } catch (e) { return false; } },
  /* true = the person proved it with the phone's own fingerprint / PIN / pattern */
  async auth(title, sub) { const p = this.p(); if (!p) return false; Lock.trip(60000); try { const r = await p.auth({ title: title || APP.name, sub: sub || '' }); return !!(r && r.ok); } catch (e) { return false; } },
  last: null,
  secure() {
    const on = !!settings.secureScreen || (typeof teamWorker === 'function' && teamWorker() && !can('screenshot')); if (on === this.last) return; this.last = on;
    const p = this.p(); if (p) { try { const r = p.setSecure({ on }); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  }
};
