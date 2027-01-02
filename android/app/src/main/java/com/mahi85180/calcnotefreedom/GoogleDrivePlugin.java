package com.mahi85180.calcnotefreedom;

import android.accounts.Account;
import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.AccountPicker;
import com.google.android.gms.common.api.Scope;

import java.util.Collections;

/** Login with a Gmail account of this phone (Google Play services).  The app only ever gets a short-lived key for its own hidden
 *  folder in that person's Google Drive – not for the other files there, and never the password. */
@CapacitorPlugin(name = "GoogleDrive")
public class GoogleDrivePlugin extends Plugin {
    private static final String SCOPE = "https://www.googleapis.com/auth/drive.appdata", PREFS = "cnf_google", ACCOUNT = "account";
    private ActivityResultLauncher<IntentSenderRequest> consent;
    private ActivityResultLauncher<Intent> picker;
    private PluginCall consentCall, pickerCall;
    private String consentEmail = "";

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @Override
    public void load() {
        consent = getActivity().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), r -> {
            PluginCall call = consentCall; consentCall = null;
            if (call == null) return;
            if (r.getResultCode() != Activity.RESULT_OK || r.getData() == null) { call.reject("CANCELLED", "CANCELLED"); return; }
            try { done(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(r.getData()), consentEmail); }
            catch (Exception e) { call.reject("AUTH_FAILED: " + e.getMessage(), "AUTH_FAILED"); }
        });
        picker = getActivity().registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), r -> {
            PluginCall call = pickerCall; pickerCall = null;
            if (call == null) return;
            String name = r.getData() == null ? null : r.getData().getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
            if (r.getResultCode() != Activity.RESULT_OK || name == null || name.isEmpty()) { call.reject("CANCELLED", "CANCELLED"); return; }
            authorize(call, name, true);
        });
    }

    /** the person chooses the Gmail account, then allows the folder */
    @PluginMethod
    public void login(PluginCall call) {
        String again = call.getString("email", "");
        if (again != null && !again.isEmpty()) { authorize(call, again, true); return; }
        try {
            Intent i = AccountPicker.newChooseAccountIntent(new AccountPicker.AccountChooserOptions.Builder()
                .setAllowableAccountsTypes(Collections.singletonList("com.google")).setAlwaysShowAccountPicker(true).build());
            pickerCall = call;
            picker.launch(i);
        } catch (Exception e) { pickerCall = null; call.reject("NO_PLAY: " + e.getMessage(), "NO_PLAY"); }
    }

    /** a fresh key for the account already chosen, without any screen */
    @PluginMethod
    public void token(PluginCall call) {
        String email = prefs().getString(ACCOUNT, "");
        if (email == null || email.isEmpty()) { call.reject("SIGNED_OUT", "SIGNED_OUT"); return; }
        authorize(call, email, false);
    }

    @PluginMethod
    public void logout(PluginCall call) { prefs().edit().remove(ACCOUNT).apply(); call.resolve(); }

    @PluginMethod
    public void device(PluginCall call) {
        String b = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER, m = Build.MODEL == null ? "" : Build.MODEL;
        String id = prefs().getString("id", "");
        if (id == null || id.isEmpty()) { id = java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 14); prefs().edit().putString("id", id).apply(); }
        call.resolve(new JSObject().put("id", id).put("name", m.toLowerCase().startsWith(b.toLowerCase()) ? m : b + " " + m));
    }

    private void authorize(PluginCall call, String email, boolean ask) {
        try {
            AuthorizationRequest q = AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).setAccount(new Account(email, "com.google")).build();
            Identity.getAuthorizationClient(getActivity()).authorize(q).addOnSuccessListener(r -> {
                if (!r.hasResolution()) { done(call, r, email); return; }
                if (!ask || r.getPendingIntent() == null) { call.reject("NEED_LOGIN", "NEED_LOGIN"); return; }
                try { consentCall = call; consentEmail = email; consent.launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build()); }
                catch (Exception e) { consentCall = null; call.reject("AUTH_FAILED: " + e.getMessage(), "AUTH_FAILED"); }
            }).addOnFailureListener(e -> call.reject("AUTH_FAILED: " + e.getMessage(), "AUTH_FAILED"));
        } catch (Exception e) { call.reject("NO_PLAY: " + e.getMessage(), "NO_PLAY"); }
    }

    private void done(PluginCall call, AuthorizationResult r, String email) {
        if (r == null || r.getAccessToken() == null) { call.reject("NO_TOKEN", "AUTH_FAILED"); return; }
        if (!r.getGrantedScopes().contains(SCOPE)) { call.reject("NO_SCOPE", "NO_SCOPE"); return; }
        prefs().edit().putString(ACCOUNT, email).apply();
        call.resolve(new JSObject().put("token", r.getAccessToken()).put("email", email));
    }
}
