package com.mahi85180.calcnotefreedom;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Meta's official WhatsApp Business Platform. The token is added here and only ever sent to graph.facebook.com. */
final class WaApi {
    static final String HOST = "https://graph.facebook.com/";
    static final String VER = "v23.0";

    static final class Reply { int status; String body = ""; int code; String msg = ""; }

    /** the request went out but no answer came back – it may or may not have been carried out */
    static final class Unsure extends java.io.IOException { Unsure(String m) { super(m); } }

    private WaApi() { }

    static Reply call(Context c, String method, String path, String json) throws Exception {
        if (path == null || !path.matches("v\\d+\\.\\d+/[A-Za-z0-9_/?=&,.%-]+")) throw new Exception("Galat pata");
        String token = SecureStore.get(c, "wa_token");
        if (token.isEmpty()) throw new Exception("Token nahi hai");
        HttpURLConnection con = (HttpURLConnection) new URL(HOST + path).openConnection();
        try {
            con.setRequestMethod("POST".equals(method) ? "POST" : "GET");
            con.setInstanceFollowRedirects(false);
            con.setConnectTimeout(20000);
            con.setReadTimeout(30000);
            con.setRequestProperty("Authorization", "Bearer " + token);
            boolean out = json != null && "POST".equals(method);
            if (out) {
                byte[] data = json.getBytes(StandardCharsets.UTF_8);
                con.setDoOutput(true);
                con.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                con.setRequestProperty("Connection", "close");                       // a fresh connection each time, and
                con.setFixedLengthStreamingMode(data.length);                        // no silent second try by the system: a customer never gets it twice
                OutputStream os = con.getOutputStream();                             // fails here = no connection, nothing was sent
                try { os.write(data); os.close(); } catch (java.io.IOException e) { throw new Unsure(e.getMessage()); }
            }
            Reply r = new Reply();
            try { r.status = con.getResponseCode(); } catch (java.io.IOException e) { if (out) throw new Unsure(e.getMessage()); throw e; }
            try (InputStream in = r.status >= 400 ? con.getErrorStream() : con.getInputStream()) {
                if (in != null) {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] b = new byte[8192];
                    int n;
                    while ((n = in.read(b)) > 0 && bo.size() < 400000) bo.write(b, 0, n);
                    r.body = new String(bo.toByteArray(), StandardCharsets.UTF_8);
                }
            }
            try {
                JSONObject e = new JSONObject(r.body).optJSONObject("error");
                if (e != null) { r.code = e.optInt("code"); r.msg = e.optString("message"); }
            } catch (Exception ignored) { }
            return r;
        } finally { con.disconnect(); }
    }

    static String why(int code, String msg) {
        switch (code) {
            case 190: return "WhatsApp token purana ho gaya – Settings mein naya daalein";
            case 131042: return "Meta account mein payment method jodna baaki hai";
            case 131026: return "Is number par WhatsApp nahi hai";
            case 131030: return "Test number: ye number Meta mein joda nahi gaya";
            case 132001: return "Template abhi pass nahi hua";
            case 131048: case 130429: case 131056: return "WhatsApp ne thodi der ke liye roka hai";
            default: return msg == null || msg.isEmpty() ? "Nahi gaya (" + code + ")" : msg;
        }
    }
}
