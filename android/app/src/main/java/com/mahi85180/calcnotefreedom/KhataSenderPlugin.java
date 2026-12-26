package com.mahi85180.calcnotefreedom;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.ContactsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;


/**
 * Khata book messages:
 *  - q…: a whole list of messages goes out in the background (SendQueue / SendService), one result per customer
 *  - wa…: Meta's official WhatsApp Business Platform (WaApi); the token stays in SecureStore
 *  - whatsapp: opens WhatsApp / WhatsApp Business on the party's chat with the message typed in
 *  - pickContact: lets the user pick a name + number from the phone book (no contacts permission needed)
 */
@CapacitorPlugin(
    name = "KhataSender",
    permissions = { @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sms"), @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notify") }
)
public class KhataSenderPlugin extends Plugin {
    private static final String WA = "com.whatsapp";
    private static final String WA_BIZ = "com.whatsapp.w4b";

    private boolean installed(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @PluginMethod
    public void apps(PluginCall call) {
        JSObject r = new JSObject();
        r.put("wa", installed(WA));
        r.put("biz", installed(WA_BIZ));
        r.put("sms", getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY));
        r.put("smsPermission", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(r);
    }

    /** this app's page in the phone settings (permissions, "allow restricted settings") */
    @PluginMethod
    public void appSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)));
            call.resolve();
        } catch (Exception e) { call.reject("Settings nahi khuli"); }
    }

    @PluginMethod
    public void requestSms(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermissionDone");
    }

    @PermissionCallback
    private void smsPermissionDone(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(r);
    }

    @Override
    public void load() {
        SendQueue.listener = () -> { try { notifyListeners("queue", new JSObject()); } catch (Exception ignored) { } };
    }

    @Override
    protected void handleOnDestroy() { SendQueue.listener = null; }

    /** Android 13+: may we show "34 / 50 sent"?  The messages go out either way. */
    @PluginMethod
    public void askNotify(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notify") == PermissionState.GRANTED || getPermissionState("notify") == PermissionState.DENIED) { call.resolve(); return; }
        requestPermissionForAlias("notify", call, "notifyDone");
    }

    @PermissionCallback
    private void notifyDone(PluginCall call) { call.resolve(); }

    /** { items: [{ id, to, name, ch: "sms" | "wa", text | body }], gap (ms after each SMS part), limit (SMS a day) } */
    @PluginMethod
    public void qAdd(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items == null) { call.reject("items missing"); return; }
        int n = SendQueue.add(getContext(), items, call.getInt("gap", 2300), call.getInt("limit", 100));
        SendService.start(getContext());
        JSObject r = new JSObject();
        r.put("added", n);
        call.resolve(r);
    }

    @PluginMethod
    public void qState(PluginCall call) {
        try { call.resolve(JSObject.fromJSONObject(SendQueue.state(getContext(), SendService.running))); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void qStop(PluginCall call) { SendService.halt(getContext()); call.resolve(); }

    @PluginMethod
    public void qStart(PluginCall call) {
        SendQueue.resume(getContext(), call.getArray("ids"));
        if (SendQueue.count(getContext(), "wait") + SendQueue.count(getContext(), "busy") > 0) SendService.start(getContext());
        call.resolve();
    }

    @PluginMethod
    public void qRemove(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids != null) SendQueue.remove(getContext(), ids);
        call.resolve();
    }

    /* ---- official WhatsApp ---- */
    @PluginMethod
    public void waSet(PluginCall call) {
        try {
            String t = call.getString("token", "");
            if (t != null && !t.trim().isEmpty()) SecureStore.put(getContext(), "wa_token", t.trim());
            SecureStore.putPlain(getContext(), "wa_phone", String.valueOf(call.getString("phoneId", "")).replaceAll("[^0-9]", ""));
            SecureStore.putPlain(getContext(), "wa_waba", String.valueOf(call.getString("wabaId", "")).replaceAll("[^0-9]", ""));
            call.resolve();
        } catch (Exception e) { call.reject("Token save nahi hua: " + e.getMessage()); }
    }

    @PluginMethod
    public void waInfo(PluginCall call) {
        JSObject r = new JSObject();
        r.put("phoneId", SecureStore.plain(getContext(), "wa_phone"));
        r.put("wabaId", SecureStore.plain(getContext(), "wa_waba"));
        r.put("token", !SecureStore.get(getContext(), "wa_token").isEmpty());
        call.resolve(r);
    }

    @PluginMethod
    public void waClear(PluginCall call) { SecureStore.clear(getContext()); call.resolve(); }

    /** one call to graph.facebook.com (check, templates, test message) */
    @PluginMethod
    public void waCall(PluginCall call) {
        final String method = call.getString("method", "GET"), path = call.getString("path", "");
        final JSObject body = call.getObject("body");
        final android.content.Context ctx = getContext();
        new Thread(() -> {
            try {
                WaApi.Reply a = WaApi.call(ctx, method, path, body == null ? null : body.toString());
                JSObject r = new JSObject();
                r.put("status", a.status);
                r.put("body", a.body);
                call.resolve(r);
            } catch (java.io.IOException e) { call.reject("Internet nahi hai"); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }).start();
    }

    @PluginMethod
    public void whatsapp(PluginCall call) {
        String phone = call.getString("phone", "");
        String text = call.getString("text", "");
        String pkg = call.getString("pkg", "");
        if (phone == null) phone = "";
        phone = phone.replaceAll("[^0-9]", "");
        if (pkg == null || pkg.isEmpty()) pkg = installed(WA) ? WA : (installed(WA_BIZ) ? WA_BIZ : "");
        try {
            String image = call.getString("image", "");
            Uri pic = null;
            if (image != null && !image.isEmpty() && !pkg.isEmpty() && installed(pkg)) {
                try {   // the amount + QR card goes with the message as a picture with caption
                    java.io.File dir = new java.io.File(getContext().getCacheDir(), "paycard");
                    dir.mkdirs();
                    java.io.File[] old = dir.listFiles();
                    if (old != null) for (java.io.File f : old) if (System.currentTimeMillis() - f.lastModified() > 3600000L) f.delete();
                    java.io.File f = new java.io.File(dir, "payment_" + System.currentTimeMillis() + ".png");
                    java.io.FileOutputStream out = new java.io.FileOutputStream(f);
                    out.write(android.util.Base64.decode(image, android.util.Base64.DEFAULT));
                    out.close();
                    pic = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                } catch (Exception ignored) { pic = null; }
            }
            if (!pkg.isEmpty() && installed(pkg)) {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType(pic != null ? "image/png" : "text/plain");
                i.setPackage(pkg);
                i.putExtra(Intent.EXTRA_TEXT, text);
                if (pic != null) {
                    i.putExtra(Intent.EXTRA_STREAM, pic);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    i.setClipData(android.content.ClipData.newRawUri("payment", pic));
                }
                if (!phone.isEmpty()) i.putExtra("jid", phone + "@s.whatsapp.net");
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (Boolean.TRUE.equals(call.getBoolean("split", false)) && Build.VERSION.SDK_INT >= 24) i.addFlags(Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT);   // half screen, where the phone can do it
                getContext().startActivity(i);
            } else {
                Uri u = Uri.parse("https://wa.me/" + phone + "?text=" + Uri.encode(text));
                Intent v = new Intent(Intent.ACTION_VIEW, u);
                v.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(v);
            }
            JSObject r = new JSObject();
            r.put("opened", true);
            r.put("pkg", pkg);
            r.put("image", pic != null);
            call.resolve(r);
        } catch (ActivityNotFoundException e) {
            call.reject("WhatsApp is not installed", "NO_WHATSAPP");
        } catch (Exception e) {
            call.reject("Could not open WhatsApp: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pickContact(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
            startActivityForResult(call, i, "contactPicked");
        } catch (Exception e) {
            call.reject("Contacts app not available");
        }
    }

    @ActivityCallback
    private void contactPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        Uri uri = result.getData().getData();
        String[] cols = { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER };
        try (Cursor c = getContext().getContentResolver().query(uri, cols, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                r.put("name", c.getString(0));
                r.put("phone", c.getString(1));
            } else r.put("cancelled", true);
        } catch (Exception e) {
            r.put("cancelled", true);
        }
        call.resolve(r);
    }
}
