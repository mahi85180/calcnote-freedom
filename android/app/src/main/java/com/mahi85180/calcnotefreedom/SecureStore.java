package com.mahi85180.calcnotefreedom;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Secrets (the WhatsApp access token): encrypted with a key that never leaves the phone's key store. */
final class SecureStore {
    private static final String ALIAS = "cnf_secret_1";

    private SecureStore() { }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("cnf_secure", Context.MODE_PRIVATE); }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry e = ks.getEntry(ALIAS, null);
        if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }

    static void put(Context c, String name, String value) throws Exception {
        Cipher cp = Cipher.getInstance("AES/GCM/NoPadding");
        cp.init(Cipher.ENCRYPT_MODE, key());
        String v = Base64.encodeToString(cp.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(cp.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        prefs(c).edit().putString(name, v).apply();
    }

    static String get(Context c, String name) {
        String v = prefs(c).getString(name, null);
        if (v == null) return "";
        try {
            String[] p = v.split(":");
            Cipher cp = Cipher.getInstance("AES/GCM/NoPadding");
            cp.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(cp.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }

    static void putPlain(Context c, String name, String value) { prefs(c).edit().putString(name, value).apply(); }

    static String plain(Context c, String name) { return prefs(c).getString(name, ""); }

    static void clear(Context c) { prefs(c).edit().clear().apply(); }
}
