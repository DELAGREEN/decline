# Decline for Android

A thin WebView client for the Decline desktop's mobile web page
(*Settings → Mobile access* on the desktop gives a pairing link).

- Remembers the last pairing link; paste from the clipboard, send a link with
  *Share → Decline* from a browser, or scan the QR code from
  *Settings → Mobile access* with the built-in scanner.
- Keeps the agent on the desktop — the phone is a control surface, same as a
  phone browser.
- File inputs (attachments) open the system picker; links to other hosts open
  in the browser; Back walks the WebView history.
- Self-signed HTTPS listener: a confirmation dialog on the certificate
  warning, or install the Decline CA once
  (`https://<desktop>:<tls port>/ca.crt`, then Android → Settings → Security →
  Encryption & credentials → Install a certificate → CA certificate) and get no
  dialog at all.
- Notifications: the page's standard `Notification` API (turn finished, approval
  needed, agent question) is shimmed to Android system notifications — the app
  asks for the notification permission, posts the notification and removes it
  when the page closes it.

## Build

No Gradle needed — the SDK build-tools do the work
(`aapt2` → `javac` → `d8` → `zipalign` → `apksigner`):

```bash
./scripts/build-apk.sh            # -> build/decline-android.apk (debug-signed)
./scripts/build-apk.sh --install  # same, then `adb install -r`
```

Requirements: `ANDROID_HOME` (or `~/Android/Sdk`) with build-tools and a
platform, and a JDK (`JAVA_HOME`, `~/.local/opt/jdk-*`, `~/.jdks/*`, or
`javac` on PATH). No network access is needed.

The project also opens in Android Studio (`settings.gradle.kts`, AGP 8.7,
Java sources only, no AndroidX).

## Layout

| Path | Purpose |
|---|---|
| `app/src/main/java/bot/decline/app/MainActivity.java` | pairing screen + WebView, notification JS shim |
| `app/src/main/java/bot/decline/app/QrScanActivity.java` | QR scanner (camera preview + ZXing decode) |
| `app/src/main/java/bot/decline/app/NotificationBridge.java` | `@JavascriptInterface` bridge to Android notifications |
| `app/libs/zxing-core-3.5.3.jar` | bundled ZXing core (Apache-2.0) for QR decoding |
| `app/src/main/AndroidManifest.xml` | `INTERNET`, cleartext allowed (LAN http), launcher + *Share* intent |
| `app/src/main/res/values*/strings.xml` | Russian (default) + English UI strings |
| `scripts/build-apk.sh` | Gradle-free build |
