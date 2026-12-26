package com.mahi85180.calcnotefreedom;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The phone's own protections: its screen lock / fingerprint, and "no screenshots, nothing in recent apps". */
@CapacitorPlugin(name = "Guard")
public class GuardPlugin extends Plugin {

    private KeyguardManager km() { return (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE); }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        KeyguardManager k = km();
        r.put("secure", k != null && k.isDeviceSecure());
        call.resolve(r);
    }

    @PluginMethod
    public void setSecure(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void auth(PluginCall call) {
        KeyguardManager k = km();
        Intent i = k == null || !k.isDeviceSecure() ? null : k.createConfirmDeviceCredentialIntent(call.getString("title", ""), call.getString("sub", ""));
        if (i == null) { JSObject r = new JSObject(); r.put("ok", false); r.put("none", true); call.resolve(r); return; }
        startActivityForResult(call, i, "authDone");
    }

    @ActivityCallback
    private void authDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        r.put("ok", result.getResultCode() == Activity.RESULT_OK);
        call.resolve(r);
    }
}
