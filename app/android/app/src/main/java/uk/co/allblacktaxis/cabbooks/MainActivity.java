package uk.co.allblacktaxis.cabbooks;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

// Cab Books Android app (Matt, 13 Dec 2026; copied from Taxi Knowledge).
// Android subscriptions go through Stripe in the in-app browser. Stripe sends the driver back with
// cabbooks://account?billing=…, which is passed to the web app (mobile-runtime.js) as a "nativeAppUrlOpen" event.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        dispatchAppUrl(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchAppUrl(intent);
    }

    private void dispatchAppUrl(Intent intent) {
        if (intent == null || intent.getDataString() == null || getBridge() == null) {
            return;
        }
        String url = JSONObject.quote(intent.getDataString());
        String script = "window.dispatchEvent(new CustomEvent('nativeAppUrlOpen',{detail:{url:" + url + "}}));";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(script, null));
    }
}
