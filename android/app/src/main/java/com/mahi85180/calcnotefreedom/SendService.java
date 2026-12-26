package com.mahi85180.calcnotefreedom;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.util.ArrayList;

/**
 * Works off the send list in the background, with a small notification ("34 / 50") and a stop button.
 * Android lets an app send at most 30 SMS a minute, so there is a pause after each one.
 */
public class SendService extends Service {
    static final String STOP = "com.mahi85180.calcnotefreedom.SEND_STOP";
    private static final String CHANNEL = "khata_send";
    private static final int NOTE = 71;
    static volatile boolean running = false;
    private static volatile boolean stop = false;
    private Thread worker;
    private PowerManager.WakeLock wake;

    static void start(Context c) {
        stop = false;
        Intent i = new Intent(c, SendService.class);
        try { ContextCompat.startForegroundService(c, i); }
        catch (Exception e) {                                       // not allowed right now (app in the background): work without the notification
            final Context app = c.getApplicationContext();
            synchronized (SendService.class) { if (!running) { running = true; new Thread(() -> { try { work(app, null); } finally { running = false; SendQueue.Listener l = SendQueue.listener; if (l != null) l.changed(); } }).start(); } }
        }
    }

    static void halt(Context c) { stop = true; SendQueue.pause(c, SendQueue.count(c, "wait") > 0 ? "Aapne roka" : ""); }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            Notification n = note(progress());
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTE, n);
        } catch (Exception ignored) { /* no notification possible – the work goes on */ }
        if (intent != null && STOP.equals(intent.getAction())) { halt(this); if (worker == null) finish(); return START_NOT_STICKY; }
        synchronized (SendService.class) {
            if (running) return START_NOT_STICKY;
            running = true;
        }
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "calcnote:send"); wake.setReferenceCounted(false); wake.acquire(60 * 60 * 1000L); }
        worker = new Thread(() -> { try { work(this, this); } finally { running = false; finish(); } });
        worker.start();
        return START_NOT_STICKY;
    }

    private void finish() {
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception ignored) { }
        SendQueue.Listener l = SendQueue.listener;
        if (l != null) l.changed();
        stopForeground(true);
        int wait = SendQueue.count(this, "wait"), fail = SendQueue.count(this, "fail");
        if (wait > 0 || fail > 0) {                                   // something needs a person
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTE + 1, base().setContentTitle(wait > 0 ? wait + " message baaki hain" : fail + " message nahi gaye").setContentText("Tap karke dekhein").setAutoCancel(true).build());
            } catch (Exception ignored) { }
        }
        stopSelf();
    }

    /** Android 15+: background work of this kind may run 6 hours a day – far more than ever needed, but be polite */
    @Override public void onTimeout(int startId, int fgsType) { stop = true; stopSelf(); }

    private String progress() {
        int left = SendQueue.count(this, "wait") + SendQueue.count(this, "busy");
        return left == 0 ? "Message ja rahe hain…" : left + " message baaki";
    }

    private NotificationCompat.Builder base() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Message bhejna", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_upload).setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    private Notification note(String text) {
        PendingIntent st = PendingIntent.getService(this, 2, new Intent(this, SendService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return base().setContentTitle("CalcNote – message bhej raha hai").setContentText(text).setOngoing(true).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).addAction(0, "Roko", st).build();
    }

    private void show() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTE, note(progress()));
        } catch (Exception ignored) { }
    }

    private static void nap(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }

    /* ---------------- the work itself ---------------- */
    private static void work(Context c, SendService s) {
        SendQueue.settleBusy(c);
        int bad = 0;
        while (!stop) {
            JSONObject it = SendQueue.next(c);
            if (it == null) break;
            if (s != null) s.show();
            String id = it.optString("id");
            if ("wa".equals(it.optString("ch"))) {
                String pause = whatsapp(c, id, it);
                if (pause != null) { SendQueue.pause(c, pause); break; }
                nap(350);
                continue;
            }
            int parts = sms(c, id, it.optString("to"), it.optString("text"));
            if (parts == -1) { SendQueue.back(c, id); SendQueue.pause(c, "SMS ki permission nahi hai"); break; }
            if (parts == -2) { SendQueue.back(c, id); SendQueue.pause(c, "Aaj ki SMS seema poori ho gayi – baaki kal bhejein, ya WhatsApp se"); break; }
            if (parts < 0) { bad++; }
            else {
                for (int i = 0; i < 130 && "busy".equals(SendQueue.status(c, id)); i++) nap(300);     // up to ~40 s for the network's answer
                String st = SendQueue.status(c, id);
                if ("busy".equals(st)) { SendQueue.mark(c, id, "sent", "Network ne jawab nahi diya – shayad der se jaaye"); bad = 0; }
                else if ("fail".equals(st)) bad++;
                else bad = 0;
            }
            if (bad >= 3) { SendQueue.pause(c, "Lagatar 3 SMS nahi gaye – balance / SMS pack ya network dekhein"); break; }
            nap(SendQueue.gap(c) * Math.max(1, parts));
        }
    }

    /** @return null = go on, otherwise the reason to stop the whole list */
    private static String whatsapp(Context c, String id, JSONObject it) {
        String phoneId = SecureStore.plain(c, "wa_phone");
        for (int t = 0; ; t++) {
            try {
                WaApi.Reply r = WaApi.call(c, "POST", WaApi.VER + "/" + phoneId + "/messages", it.optJSONObject("body") == null ? it.optString("body") : it.optJSONObject("body").toString());
                if (r.status < 300 && r.code == 0) { SendQueue.mark(c, id, "sent", ""); return null; }
                boolean later = r.status == 429 || r.status >= 500 || r.code == 130429 || r.code == 131056;
                if (later && t < 3) { nap(1500L * (t + 1) * (t + 1)); continue; }
                String why = WaApi.why(r.code, r.msg);
                if (r.code == 190 || r.code == 131042 || r.code == 131048 || r.code == 132001) { SendQueue.back(c, id); return why; }
                SendQueue.mark(c, id, "fail", why);
                return null;
            } catch (java.io.IOException e) {
                if (t < 3) { nap(2000L * (t + 1)); continue; }
                SendQueue.back(c, id);
                return "Internet nahi hai";
            } catch (Exception e) {
                SendQueue.mark(c, id, "fail", String.valueOf(e.getMessage()));
                return null;
            }
        }
    }

    @SuppressWarnings("deprecation")
    static SmsManager smsManager(Context c) {                          // the SIM chosen for SMS in the phone settings, else the default SIM
        int sub = SubscriptionManager.INVALID_SUBSCRIPTION_ID;
        try {
            sub = SubscriptionManager.getDefaultSmsSubscriptionId();
            if (sub == SubscriptionManager.INVALID_SUBSCRIPTION_ID) sub = SubscriptionManager.getDefaultSubscriptionId();
        } catch (Exception ignored) { }
        if (Build.VERSION.SDK_INT >= 31) {
            SmsManager m = c.getSystemService(SmsManager.class);
            if (m != null) return sub != SubscriptionManager.INVALID_SUBSCRIPTION_ID ? m.createForSubscriptionId(sub) : m;
        }
        if (sub != SubscriptionManager.INVALID_SUBSCRIPTION_ID) return SmsManager.getSmsManagerForSubscriptionId(sub);
        return SmsManager.getDefault();
    }

    /** @return number of parts handed to the network, -1 no permission, -2 daily limit, -3 failed at once */
    private static int sms(Context c, String id, String to, String text) {
        if (ContextCompat.checkSelfPermission(c, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) return -1;
        try {
            SmsManager m = smsManager(c);
            ArrayList<String> parts = m.divideMessage(text);
            int n = parts.size();
            if (n > SendQueue.leftToday(c)) return -2;
            ArrayList<PendingIntent> sent = new ArrayList<>(), dlv = new ArrayList<>();
            int once = PendingIntent.FLAG_ONE_SHOT, fix = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0, open = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            for (int i = 0; i < n; i++) {
                Uri u = Uri.parse("cnfsms://" + id + "/" + i);          // makes every one of them different
                sent.add(PendingIntent.getBroadcast(c, 0, new Intent(c, SmsStatusReceiver.class).setAction(SmsStatusReceiver.SENT).setData(u).putExtra("id", id), once | fix));
                dlv.add(PendingIntent.getBroadcast(c, 0, new Intent(c, SmsStatusReceiver.class).setAction(SmsStatusReceiver.DELIVERED).setData(u).putExtra("id", id), once | open));
            }
            SendQueue.parts(c, id, n);
            if (n > 1) m.sendMultipartTextMessage(to, null, parts, sent, dlv);
            else m.sendTextMessage(to, null, text, sent.get(0), dlv.get(0));
            return n;
        } catch (Exception e) {
            SendQueue.mark(c, id, "fail", "SMS nahi gaya: " + e.getMessage());
            return -3;
        }
    }
}
