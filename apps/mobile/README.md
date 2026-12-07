# Android app (Capacitor)

A thin Android shell that opens the deployed site (`APP_URL`, default the Render URL in `capacitor.config.ts`).
The Android project is generated in CI, so no `android/` folder is committed.

Build the APK on GitHub: **Actions → Build Android APK → Run workflow**, then download the `amber-erp-debug-apk`
artifact from the finished run. Enable "install unknown apps" on the phone and open the `.apk`.

Local build (needs JDK 21 + Android SDK): `npm ci && npx cap add android && npx cap sync android && cd android && ./gradlew assembleDebug`
