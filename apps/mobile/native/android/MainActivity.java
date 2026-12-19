package com.amberspirits.erp;

import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

/**
 * Copied over the generated Capacitor activity in CI (see .github/workflows/android-apk.yml).
 *
 * Android's WebView scales page text by the phone's "Font size" / "Display size" accessibility
 * settings (often 115–130%), which made the ERP's screens overflow and look broken in the app while
 * the same pages fit in Chrome. Pinning the text zoom to 100% renders exactly like the browser; the
 * web app already uses readable sizes and supports pinch-zoom where it matters (maps).
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebSettings settings = getBridge().getWebView().getSettings();
        settings.setTextZoom(100);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
    }
}
