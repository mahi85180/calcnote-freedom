package com.mahi85180.calcnotefreedom;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * The list of messages that still have to go out, kept in a small file inside the app.
 * It survives closing the app and restarting the phone. Every message is taken exactly once:
 * wait → busy → sent → done (delivered) | fail. A message that was "busy" when the app died is
 * never sent again by itself – it is marked so that a person decides.
 * "hold": stopped by the person (or by a problem) and never taken up again without a tap – also not when
 * new messages come in later.
 */
final class SendQueue {
    interface Listener { void changed(); }

    private static final Object LOCK = new Object();
    private static JSONObject mem;
    static volatile Listener listener;

    private SendQueue() { }

    private static File file(Context c) { return new File(c.getFilesDir(), "sendq.json"); }

    private static String today() { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()); }

    private static JSONObject load(Context c) {
        if (mem != null) return mem;
        JSONObject o = null;
        try (FileInputStream in = new FileInputStream(file(c))) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            o = new JSONObject(new String(bo.toByteArray(), StandardCharsets.UTF_8));
        } catch (Exception ignored) { /* first time, or unreadable: start fresh */ }
        try {
            if (o == null) o = new JSONObject();
            if (!o.has("items")) o.put("items", new JSONArray());
        } catch (JSONException ignored) { }
        mem = o;
        return mem;
    }

    private static void save(Context c) {
        try {
            File f = file(c), t = new File(c.getFilesDir(), "sendq.tmp");
            try (FileOutputStream out = new FileOutputStream(t)) {
                out.write(mem.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!t.renameTo(f)) { //noinspection ResultOfMethodCallIgnored
                f.delete(); //noinspection ResultOfMethodCallIgnored
                t.renameTo(f);
            }
        } catch (Exception ignored) { }
        Listener l = listener;
        if (l != null) l.changed();
    }

    static int add(Context c, JSONArray list, long gap, int limit) {
        synchronized (LOCK) {
            JSONObject o = load(c);
            JSONArray items = o.optJSONArray("items");
            Set<String> have = new HashSet<>();
            for (int i = 0; i < items.length(); i++) have.add(items.optJSONObject(i).optString("id"));
            int n = 0;
            try {
                if (!o.optString("paused").isEmpty()) hold(items, null);                    // what was stopped stays stopped, only the new ones go
                for (int i = 0; i < list.length(); i++) {
                    JSONObject x = list.getJSONObject(i);
                    if (!have.add(x.optString("id"))) continue;
                    x.put("st", "wait");
                    x.put("at", System.currentTimeMillis());
                    items.put(x);
                    n++;
                }
                o.put("gap", Math.max(500, gap));
                o.put("limit", limit);
                o.put("paused", "");
            } catch (JSONException ignored) { }
            save(c);
            return n;
        }
    }

    /** waiting ones that are not in "keep" are put on hold */
    private static void hold(JSONArray items, Set<String> keep) throws JSONException {
        for (int i = 0; i < items.length(); i++) {
            JSONObject x = items.optJSONObject(i);
            if ("wait".equals(x.optString("st")) && (keep == null || !keep.contains(x.optString("id")))) x.put("st", "hold");
        }
    }

    /** the person said "go on" – for these messages (null = all) */
    static void resume(Context c, JSONArray ids) {
        synchronized (LOCK) {
            JSONObject o = load(c);
            JSONArray items = o.optJSONArray("items");
            Set<String> want = null;
            if (ids != null) { want = new HashSet<>(); for (int i = 0; i < ids.length(); i++) want.add(ids.optString(i)); }
            try {
                if (want != null && !o.optString("paused").isEmpty()) hold(items, want);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject x = items.optJSONObject(i);
                    if ("hold".equals(x.optString("st")) && (want == null || want.contains(x.optString("id")))) { x.put("st", "wait"); x.put("at", System.currentTimeMillis()); }
                }
                o.put("paused", "");
            } catch (JSONException ignored) { }
            save(c);
        }
    }

    /** is there something to do right now? */
    static boolean ready(Context c) {
        synchronized (LOCK) { return load(c).optString("paused").isEmpty() && count(c, "wait") > 0; }
    }

    /** something happened with this list in the last minutes – it is from now, not left over from yesterday */
    static boolean lively(Context c) {
        synchronized (LOCK) {
            JSONArray items = load(c).optJSONArray("items");
            long last = 0;
            for (int i = 0; i < items.length(); i++) last = Math.max(last, items.optJSONObject(i).optLong("at"));
            return System.currentTimeMillis() - last < 10 * 60 * 1000L;
        }
    }

    /** the next waiting message, already marked busy (null = nothing to do) */
    static JSONObject next(Context c) {
        synchronized (LOCK) {
            JSONObject o = load(c);
            if (!o.optString("paused").isEmpty()) return null;
            JSONArray items = o.optJSONArray("items");
            for (int i = 0; i < items.length(); i++) {
                JSONObject x = items.optJSONObject(i);
                if (!"wait".equals(x.optString("st"))) continue;
                try {
                    x.put("st", "busy");
                    x.put("at", System.currentTimeMillis());
                    JSONObject copy = new JSONObject(x.toString());
                    save(c);
                    return copy;
                } catch (JSONException e) { return null; }
            }
            return null;
        }
    }

    private static JSONObject find(JSONObject o, String id) {
        JSONArray items = o.optJSONArray("items");
        for (int i = 0; i < items.length(); i++) if (id.equals(items.optJSONObject(i).optString("id"))) return items.optJSONObject(i);
        return null;
    }

    static void mark(Context c, String id, String st, String why) {
        synchronized (LOCK) {
            JSONObject x = find(load(c), id);
            if (x == null) return;
            try {
                if ("done".equals(x.optString("st")) && !"done".equals(st)) return;
                x.put("st", st);
                x.put("why", why == null ? "" : why);
                x.put("at", System.currentTimeMillis());
            } catch (JSONException ignored) { }
            save(c);
        }
    }

    static void parts(Context c, String id, int n) {
        synchronized (LOCK) {
            JSONObject o = load(c), x = find(o, id);
            if (x == null) return;
            try {
                x.put("left", n);
                x.put("dleft", n);
                x.put("parts", n);
                String d = today();
                if (!d.equals(o.optString("day"))) { o.put("day", d); o.put("sms", 0); }
                o.put("sms", o.optInt("sms") + n);
            } catch (JSONException ignored) { }
            save(c);
        }
    }

    /** answer of the phone network for one part of an SMS */
    static void sentPart(Context c, String id, boolean ok, String why) {
        synchronized (LOCK) {
            JSONObject x = find(load(c), id);
            if (x == null || "done".equals(x.optString("st"))) return;
            try {
                if (!ok) { x.put("st", "fail"); x.put("why", why); }
                else {
                    int left = x.optInt("left", 1) - 1;
                    x.put("left", left);
                    boolean unsure = "fail".equals(x.optString("st")) && x.optString("why").startsWith("Beech mein");       // the app was closed in between, but here is the answer
                    if (left <= 0 && (unsure || !"fail".equals(x.optString("st")))) { x.put("st", "sent"); x.put("why", ""); }
                }
                x.put("at", System.currentTimeMillis());
            } catch (JSONException ignored) { }
            save(c);
        }
    }

    static void delivered(Context c, String id) {
        synchronized (LOCK) {
            JSONObject x = find(load(c), id);
            if (x == null) return;
            try {
                int left = x.optInt("dleft", 1) - 1;
                x.put("dleft", left);
                if (left <= 0) { x.put("st", "done"); x.put("why", ""); x.put("at", System.currentTimeMillis()); }
            } catch (JSONException ignored) { }
            save(c);
        }
    }

    static String status(Context c, String id) {
        synchronized (LOCK) { JSONObject x = find(load(c), id); return x == null ? "" : x.optString("st"); }
    }

    /** put a message back in the line (used only when it certainly did not leave the phone) */
    static void back(Context c, String id) { mark(c, id, "wait", ""); }

    /** the app or phone was closed in the middle: these may or may not have gone out */
    static void settleBusy(Context c) {
        synchronized (LOCK) {
            JSONArray items = load(c).optJSONArray("items");
            boolean ch = false;
            for (int i = 0; i < items.length(); i++) {
                JSONObject x = items.optJSONObject(i);
                if (!"busy".equals(x.optString("st"))) continue;
                try {
                    if (!x.has("parts") && !"wa".equals(x.optString("ch"))) x.put("st", "wait");       // never handed to the network
                    else { x.put("st", "fail"); x.put("why", "Beech mein ruk gaya – gaya ya nahi, pakka nahi. Dobara bhejne se pehle pooch lein"); }
                    ch = true;
                } catch (JSONException ignored) { }
            }
            if (ch) save(c);
        }
    }

    static void pause(Context c, String why) {
        synchronized (LOCK) { try { load(c).put("paused", why == null ? "" : why); } catch (JSONException ignored) { } save(c); }
    }

    static int count(Context c, String st) {
        synchronized (LOCK) {
            JSONArray items = load(c).optJSONArray("items");
            int n = 0;
            for (int i = 0; i < items.length(); i++) if (st.equals(items.optJSONObject(i).optString("st"))) n++;
            return n;
        }
    }

    static long gap(Context c) { synchronized (LOCK) { return load(c).optLong("gap", 4000); } }

    /** SMS still allowed today by the owner's own daily limit */
    static int leftToday(Context c) {
        synchronized (LOCK) {
            JSONObject o = load(c);
            int used = today().equals(o.optString("day")) ? o.optInt("sms") : 0;
            return Math.max(0, o.optInt("limit", 100) - used);
        }
    }

    static void remove(Context c, JSONArray ids) {
        synchronized (LOCK) {
            Set<String> del = new HashSet<>();
            for (int i = 0; i < ids.length(); i++) del.add(ids.optString(i));
            JSONObject o = load(c);
            JSONArray items = o.optJSONArray("items"), keep = new JSONArray();
            for (int i = 0; i < items.length(); i++) {
                JSONObject x = items.optJSONObject(i);
                if (!del.contains(x.optString("id")) || "busy".equals(x.optString("st"))) keep.put(x);
            }
            try { o.put("items", keep); } catch (JSONException ignored) { }
            save(c);
        }
    }

    /** what the screen needs (without the message texts) */
    static JSONObject state(Context c, boolean running) {
        synchronized (LOCK) {
            JSONObject o = load(c), r = new JSONObject();
            JSONArray items = o.optJSONArray("items"), out = new JSONArray();
            try {
                for (int i = 0; i < items.length(); i++) {
                    JSONObject x = items.optJSONObject(i), y = new JSONObject();
                    y.put("id", x.optString("id"));
                    y.put("st", x.optString("st"));
                    y.put("why", x.optString("why"));
                    y.put("at", x.optLong("at"));
                    out.put(y);
                }
                r.put("items", out);
                r.put("running", running);
                r.put("paused", o.optString("paused"));
                r.put("today", today().equals(o.optString("day")) ? o.optInt("sms") : 0);
            } catch (JSONException ignored) { }
            return r;
        }
    }
}
