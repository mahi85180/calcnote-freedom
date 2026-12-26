package com.mahi85180.calcnotefreedom;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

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

    /* ---- the phone's own bars: the strip behind the clock and the one behind the navigation buttons ---- */
    private static final class Halves extends Drawable {
        private final int top, bottom;
        private final Paint paint = new Paint();
        Halves(int top, int bottom) { this.top = top; this.bottom = bottom; }
        @Override public void draw(Canvas c) {
            Rect b = getBounds();
            int mid = b.top + b.height() / 2;
            paint.setColor(top);
            c.drawRect(b.left, b.top, b.right, mid, paint);
            paint.setColor(bottom);
            c.drawRect(b.left, mid, b.right, b.bottom, paint);
        }
        @Override public void setAlpha(int a) { }
        @Override public void setColorFilter(ColorFilter f) { }
        @Override public int getOpacity() { return PixelFormat.OPAQUE; }
    }

    private int barTop, barBottom;
    private boolean barDarkTop, barDarkBottom, barSet = false;

    private void paintBars() {
        if (!barSet || getActivity() == null) return;
        Window w = getActivity().getWindow();
        View d = w.getDecorView();
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, d);
        c.setAppearanceLightStatusBars(barDarkTop);
        c.setAppearanceLightNavigationBars(barDarkBottom);
        d.setBackground(new Halves(barTop, barBottom));
    }

    /** { top: "#2F5BEA", bottom: "#FFFFFF", darkTop: false, darkBottom: true } – dark… = dark icons on a light colour */
    @PluginMethod
    public void bars(PluginCall call) {
        try {
            barTop = Color.parseColor(call.getString("top", "#000000"));
            barBottom = Color.parseColor(call.getString("bottom", "#000000"));
            barDarkTop = Boolean.TRUE.equals(call.getBoolean("darkTop", false));
            barDarkBottom = Boolean.TRUE.equals(call.getBoolean("darkBottom", false));
            barSet = true;
        } catch (Exception e) { call.reject("colour"); return; }
        getActivity().runOnUiThread(() -> { try { paintBars(); } catch (Exception ignored) { } call.resolve(); });
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration c) {            // Capacitor paints its own colours again after a rotation
        super.handleOnConfigurationChanged(c);
        if (barSet) getBridge().getWebView().post(() -> { try { paintBars(); } catch (Exception ignored) { } });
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
