import type { CapacitorConfig } from '@capacitor/cli';

// The app is a thin shell around the deployed site, so every web deploy updates the app too and the
// httpOnly login cookie works exactly as in the browser. Set APP_URL when building another environment.
const appUrl = process.env.APP_URL ?? 'https://amber-spirits-api.onrender.com';

const config: CapacitorConfig = {
  appId: 'com.amberspirits.erp',
  appName: 'Amber ERP',
  webDir: 'www',
  server: {
    url: appUrl,
    cleartext: false,
    allowNavigation: [new URL(appUrl).hostname],
  },
  android: { allowMixedContent: false },
};

export default config;
