# Thimar — Android overlay release and update report

**Date:** 25 November 2026  
**Package:** `app.thimar.quran`  
**Status:** **BLOCKED — NOT COMPLETE.** No release APK was produced. No production data, hosting, Supabase, Cloudflare, DNS or installed application was modified.

---

## 1. Signing identity of the published application

| Item | Verified value |
|---|---|
| Package | `app.thimar.quran` |
| Latest public APK | GitHub release `v1.11.5`, `app-release.apk`, 282,369,502 bytes |
| Public APK SHA-256 | `c6567bbb0bfe38633805498c7dcc059182651be0dfb7714d2f453b76ff969ef7` |
| Certificate DN | `CN=Thimar, OU=Thimar, O=Thimar, L=Riyadh, ST=Riyadh, C=SA` |
| Certificate SHA-256 | `9D:70:99:E4:13:04:21:E5:79:11:88:B8:EB:74:83:13:71:EA:7A:64:83:E2:C9:89:DF:AE:5D:78:5A:7C:49:F9` |
| Certificate SHA-1 | `E8:EC:AD:1E:33:C5:8A:50:7F:24:7B:12:D5:4B:D8:17:58:70:9A:83` |
| Version | `versionCode 27`, `versionName 1.11.5` |
| v1.10.0, v1.10.1, v1.10.2, v1.11.1, v1.11.5 | All five release APKs have the identical certificate |

This is the authorized identity required for an in-place update. A different key produces `INSTALL_FAILED_UPDATE_INCOMPATIBLE`; it cannot update the existing installation.

### The published APK does **not** contain the overlay

The public v1.11.5 APK:

- declares `REQUEST_INSTALL_PACKAGES`;
- **does not** declare `SYSTEM_ALERT_WINDOW`;
- has no `FloatingOverlayService` service entry;
- has no `FloatingOverlayService` or `OverlayBridge` class in its DEX files.

The overlay work exists only in the debug build. Installing it over the published app is impossible because it is signed by `CN=Android Debug`, not by Thimar.

---

## 2. Why the release could not be signed

The original keystore file is present:

- `packaging/android/thimar-release.jks` (2,728 bytes);
- also present in the local Android build keys directory;
- it is a PKCS#12 container, not a JKS file;
- the alias documented by the project is `thimar`.

But:

1. `packaging/android/SIGNING.txt` explicitly says the store and key passwords were removed and must be supplied through environment variables or GitHub Secrets.
2. No `THIMAR_KEYSTORE_PASSWORD`, `THIMAR_KEY_PASSWORD`, `THIMAR_KEY_ALIAS`, or `THIMAR_KEYSTORE_BASE64` is present in the environment.
3. The repository's GitHub Actions secrets are only:
   - `THIMAR_DEPLOY_TOKEN`
   - `THIMAR_PUSH_SECRET`
   
   There is no keystore secret, so the signed-APK workflow cannot build either.
4. `build-signed-apk.yml` has **0 workflow runs**; the Android release workflow has only failed runs and no downloadable artifact.
5. Opening the PKCS#12 container with an empty password fails with `Mac verify error: invalid password?` / `keystore password was incorrect`.

The signing **key material** exists, but without its password it is unusable for signing. This is treated as **original signing key unavailable**, exactly the condition in the task that requires stopping.

I did not generate a new key, did not sign with the debug key, and did not claim any such package can update the installed app.

---

## 3. Build and manifest verification

| Check | Result | Evidence |
|---|---|---|
| Debug APK integrity | **PASS** | `unzip -t`: no errors |
| Debug APK package/version | **PASS** | `aapt2`: `app.thimar.quran`, 27, 1.11.5 |
| `SYSTEM_ALERT_WINDOW` in merged manifest | **PASS** | `aapt2 dump badging` |
| `FloatingOverlayService` exported=false | **PASS** | `aapt2 dump xmltree` |
| Overlay classes present in DEX | **PASS** | `FloatingOverlayService` in `classes3.dex` |
| `REQUEST_INSTALL_PACKAGES` | **PASS** | merged manifest |
| Debug signer | Android Debug only | SHA-256 `32b7…c32a3` |
| Release APK signed with Thimar identity | **FAIL / BLOCKED** | no password |
| Final release merged manifest | **NOT TESTED** | no release build could be produced |
| Release APK SHA-256 | **NOT AVAILABLE** | no release APK |

Debug APK (test only, **cannot update** the published app):

- Path: `artifacts/Thimar-overlay-debug-1.11.5.apk`
- SHA-256: `29f05fbdbb45300c22c97752dc1ac40945cbe650c4b126d61fb9d14716b25dcb`
- Signer: `CN=Android Debug`

---

## 4. Device tests

`adb devices -l` returns an empty list. No real Android device is attached. The emulator cannot start because its QEMU binary requires `libpulse.so.0`, which is absent, and the session is not in the `kvm` group.

| Test | Result |
|---|---|
| Install release over existing app | **NOT TESTED** — no release APK |
| Grant overlay permission | **NOT TESTED** |
| Show overlay above another app | **NOT TESTED** |
| Move overlay | **NOT TESTED** |
| Close overlay | **NOT TESTED** |
| Revoke permission and confirm stop | **NOT TESTED** |
| Existing user data preserved after update | **NOT TESTED** |

The static checks prove the code and manifest entries are packaged. They do not prove runtime behaviour.

---

## 5. Why the phone does not receive the overlay update

The live metadata at `https://thimar.freebuff.page/updates/android.json` currently says:

```json
{
  "versionName": "1.11.6",
  "versionCode": 28,
  "available": true,
  "assetOnly": true,
  "apkRequired": false,
  "resourceVersionCode": 28,
  "downloadUrl": "https://github.com/jj1333961-code/Thimar-Vite/releases/download/v1.11.5/app-release.apk"
}
```

This has two consequences:

1. **No APK is offered.** The updater treats the release as a web-resource-only update. Native overlay code cannot arrive through a resource update.
2. **The advertised APK is the old v1.11.5 (code 27)**. Its version is lower than metadata code 28, and it contains no overlay. Even a forced APK download would not deliver the feature and could be rejected as a downgrade.

The resource manifest is served correctly (`versionCode 28`, 106 files, about 11 MB), and a sample asset returns HTTP 200. The failure is not a missing resource file; it is the **asset-only release model plus the absent signed overlay APK**.

The correct release requires:

- a new signed APK, versionCode **29** (or any code greater than 28);
- `assetOnly: false`, `apkRequired: true`;
- matching `fileSize`, `sha256`, `downloadUrl`, and `fileName`;
- the APK uploaded to the official distribution URL;
- only then a notification campaign targeted at devices with code < 29.

The task also says **do not modify Cloudflare, Supabase, DNS, or production hosting**, so I did not change the live metadata, upload an APK, or send any push campaign. Automatically pushing all old devices would violate that restriction and would currently push an update that cannot deliver the overlay.

---

## 6. Safe options

### Option A — recover the original signing password (only fully safe in-place update)

Provide the original store/key password through a secret/environment variable, never in chat. Then:

1. build `versionCode 29`, `versionName 1.11.6` (or later) from the current overlay source;
2. verify the signer SHA-256 equals `9D:70:99:E4…49:F9`;
3. verify the merged manifest, overlay classes, APK integrity, and SHA-256;
4. test install-over-install on a real device and confirm app data/login survive;
5. publish with `assetOnly:false` and the new APK hash;
6. only then notify devices with code < 29.

### Option B — key is permanently lost

An in-place update of the existing installation is cryptographically impossible. Safe migration choices are limited:

- **Google Play App Signing key reset/upgrade**, if this package is managed in Play Console; this is the supported exception and requires Play support/account action, not a locally generated key.
- **New package ID with a data-export/import migration**, installed alongside or after user consent; it does not preserve the installed app's private data automatically.
- **User-assisted reinstall**, with an explicit export/backup first; this still cannot preserve all WebView/local data without user action.

Generating a new key, changing only the keystore, or using the debug key does **not** update the existing app and must not be presented as a fix.

---

## 7. Required inputs to finish

1. Original keystore password (and key password, if different) via environment/secret, or confirmation that the key is lost.
2. A real Android device with USB debugging, or approval to treat emulator testing as non-device evidence (it is not a real-device PASS).
3. Explicit authorization to publish the APK/metadata and send the FCM campaign; this overrides the current “do not modify production hosting” restriction.
4. The exact production distribution URL to use for the new APK (GitHub release asset or site asset).

Until then, the task remains **BLOCKED**, not complete. No existing app, account, or user data was deleted or reset.

---

## 8. Test summary

| Area | Result |
|---|---|
| Certificate identity | **PASS** |
| Public APK signature match across releases | **PASS** |
| Debug APK structure/manifest | **PASS** |
| Release APK production signature | **FAIL / BLOCKED** |
| Final release manifest | **NOT TESTED** |
| Overlay permission/display/move/close/revoke | **NOT TESTED** |
| In-place update preserving data | **NOT TESTED** |
| Server update metadata delivery of overlay | **FAIL** — asset-only and old APK |
| Production changes | **NONE** |
