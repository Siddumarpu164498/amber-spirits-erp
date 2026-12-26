import type { CapacitorConfig } from '@capacitor/cli';

// The app is a thin shell around the deployed site, so every web deploy updates the app too and the
// httpOnly login cookie works exactly as in the browser. Set APP_URL when building another environment.
const appUrl = process.env.APP_URL ?? 'https://amber-spirits-web.onrender.com';

const config: CapacitorConfig = {
  appId: 'com.amberspirits.erp',
  appName: 'Amber ERP',
  webDir: 'www',
  // Dark window behind the WebView so nothing flashes white around the status/navigation bars.
  backgroundColor: '#0a0a0a',
  server: {
    url: appUrl,
    cleartext: false,
    allowNavigation: [new URL(appUrl).hostname],
  },
  android: {
    allowMixedContent: false,
    // Never allow inspecting the app's WebView over USB (it would expose the signed-in session).
    webContentsDebuggingEnabled: false,
    // Android 15+ draws apps edge-to-edge; this keeps the web page below the status bar and above the
    // navigation bar instead of sliding underneath them (which made headers overlap the clock/battery).
    adjustMarginsForEdgeToEdge: 'force',
  },
  ios: {
    webContentsDebuggingEnabled: false,
    // Keep the page clear of the notch and home indicator, like Android's edge-to-edge margins.
    contentInset: 'always',
    backgroundColor: '#0a0a0a',
  },
};

export default config;
