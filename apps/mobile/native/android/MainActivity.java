package com.amberspirits.erp;

import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * Copied over the generated Capacitor activity in CI (see .github/workflows/android-apk.yml).
 *
 * - Text zoom pinned to 100%: Android's WebView otherwise scales page text by the phone's
 *   "Font size" / "Display size" settings (often 115–130%), so screens overflowed in the app while
 *   the same pages fit in Chrome.
 * - No over-scroll glow/bounce, which made pages jump.
 * - Back button / back gesture asks the web app first (window.__amberBack, see
 *   apps/web/src/lib/nativeBack.ts): close a dialog or menu, else go back one screen, and only on the
 *   home screen move the app to the background instead of closing it. An accidental edge swipe no
 *   longer throws the user out of a form.
 * - Login cookie saved to disk whenever the app is backgrounded, so Android killing the app in the
 *   background doesn't log the user out.
 */
public class MainActivity extends BridgeActivity {
    private static final String BACK_SCRIPT =
        "(function(){try{return window.__amberBack?window.__amberBack():'none'}catch(e){return 'none'}})()";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge().getWebView();
        WebSettings settings = webView.getSettings();
        settings.setTextZoom(100);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript(BACK_SCRIPT, result -> {
                    String answer = result == null ? "" : result;
                    if (answer.contains("handled")) return;
                    if (answer.contains("none") && webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    moveTaskToBack(true);
                });
            }
        });
    }

    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
