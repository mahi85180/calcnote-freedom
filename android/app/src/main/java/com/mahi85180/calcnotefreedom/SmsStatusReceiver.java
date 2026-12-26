package com.mahi85180.calcnotefreedom;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telephony.SmsManager;
import android.telephony.SmsMessage;

/** The phone network tells us here what became of each SMS – also when the app is closed. */
public class SmsStatusReceiver extends BroadcastReceiver {
    static final String SENT = "com.mahi85180.calcnotefreedom.SMS_SENT";
    static final String DELIVERED = "com.mahi85180.calcnotefreedom.SMS_DELIVERED";

    static String why(int code) {
        switch (code) {
            case SmsManager.RESULT_ERROR_NO_SERVICE: return "SIM mein network nahi hai";
            case SmsManager.RESULT_ERROR_RADIO_OFF: return "Flight mode ya SIM band hai";
            case SmsManager.RESULT_ERROR_LIMIT_EXCEEDED: return "Phone ne ek saath itne SMS rok diye";
            case SmsManager.RESULT_ERROR_NULL_PDU: return "Message bhejne layak nahi";
            default: return "Nahi gaya – balance / SMS pack ya number dekhein";
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("id");
        if (id == null) return;
        boolean lively = SendQueue.lively(context);
        if (SENT.equals(intent.getAction())) {
            int code = getResultCode();
            SendQueue.sentPart(context, id, code == Activity.RESULT_OK, why(code));
        } else if (DELIVERED.equals(intent.getAction())) {
            boolean ok = true;
            try {
                byte[] pdu = intent.getByteArrayExtra("pdu");
                if (pdu != null) {
                    SmsMessage m = SmsMessage.createFromPdu(pdu, intent.getStringExtra("format"));
                    if (m != null) ok = m.getStatus() == 0;               // 0 = reached the other phone
                }
            } catch (Exception ignored) { }
            if (ok) SendQueue.delivered(context, id);
        }
        // Android had closed the app in the middle and only this answer woke it up again: the rest of the list goes on
        if (lively && !SendService.running && SendQueue.ready(context)) SendService.start(context.getApplicationContext());
    }
}
