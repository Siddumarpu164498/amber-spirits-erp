# Mobile apps (Android + iOS, Capacitor)

Thin native shells that open the deployed ERP (`APP_URL`, default the live Render site in `capacitor.config.ts`).
Every website deploy shows up in the apps immediately; the apps only need rebuilding when this folder
or the app icons change. The native `android/` and `ios/` projects are generated in CI, so neither is committed.

## Android

GitHub Actions → **Build Android APK** runs on every push that changes `apps/mobile/**`, the icons or the
workflow, and can be run by hand (**Run workflow**). Each build is published to the `mobile-latest` release:

**Download on the phone:** `https://github.com/<owner>/<repo>/releases/latest/download/amber-erp.apk`
Open the file and allow "Install unknown apps".

To make each new build install as an update (and to use the Play Store later), add a signing key once
as repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
Create the key with: `keytool -genkeypair -v -keystore amber-erp.jks -alias amber-erp -keyalg RSA -keysize 2048 -validity 10000`
and base64 it (`base64 -w0 amber-erp.jks`). Keep the `.jks` file and passwords safe: Android only accepts
updates signed with the same key. Without these secrets a debug-signed APK is built.

Local build (JDK 21 + Android SDK): `npm install && npx cap add android && npx cap sync android && cd android && ./gradlew assembleDebug`

## iOS (iPhone)

GitHub Actions → **Build iOS app** (macOS runner). Apple only allows signed apps on real iPhones, so:

- **Without Apple secrets:** it compiles a simulator build to check that the project builds.
- **With Apple secrets:** it archives a signed build and uploads it to **TestFlight**. Testers install the
  free TestFlight app and accept the invite.

One-time setup (needs an Apple Developer account, $99/year):
1. App Store Connect → Apps → **+ New App**: bundle ID `com.amberspirits.erp`, name "Amber ERP".
2. App Store Connect → Users and Access → Integrations → **App Store Connect API** → create a key (role
   Admin) and download the `.p8` file.
3. Add repository secrets: `IOS_TEAM_ID` (Membership page), `APPSTORE_API_KEY_ID`,
   `APPSTORE_API_ISSUER_ID`, `APPSTORE_API_PRIVATE_KEY` (the full `.p8` text).
4. Run **Build iOS app**, then add testers in App Store Connect → TestFlight.

Note: Apple usually rejects *public App Store* listings for apps that only show a website. TestFlight
(internal staff) or Apple Business Manager custom apps are the right channels for this ERP.
Free alternative: open the site in Safari → Share → **Add to Home Screen**.

Local build (macOS + Xcode): `npm install && npx cap add ios && npx cap sync ios && npx cap open ios`
