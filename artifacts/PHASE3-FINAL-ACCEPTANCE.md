# THIMAR — Phase 3 Final Acceptance

Date: 2026-11-25  
Workspace: `/workspace/chats/d946da0783ff8899ce10bfbb`  
Branch: `main` (changes uncommitted)  
Production APK: **not published, not replaced, not committed, not pushed**.

## Verdict

**NOT PRODUCTION READY.**

Three critical acceptance gates cannot be passed from this workspace:

1. **No physical Android device is connected.** Only an emulator is available, and its UI is blocked by a system ANR. Physical-device results therefore do not exist.
2. **The 231 MB Quran PDF is preserved only as an external rollback artifact.** It is not in the APK, not in Android runtime storage, and the reader does not reference or open it. Offline access to the PDF itself is not provided.
3. **Downloaded Adhan voice/image behavior was not runtime-tested.** The emulator has no network route, so a real remote download and airplane-mode playback could not be performed.

In addition, `USE_EXACT_ALARM` is a Play-restricted permission whose published acceptable use cases are alarm/timer apps and calendar apps. A Quran/prayer app is not explicitly listed, so Play eligibility is not established.

## 1. Physical Android device

### Device inventory

`adb devices -l` returned exactly:

```text
emulator-5554  device product:sdk_phone64_x86_64 model:Android_SDK_built_for_x86_64 device:emu64x
```

No physical device serial, USB device, or wireless-debugging device was present. The emulator is Android 14 / SDK 34, x86_64, running under TCG without KVM. Its UI previously produced `Process system isn't responding`; it cannot substitute for a physical handset.

### Required tests

| Test | Result | Evidence / reason |
| --- | --- | --- |
| Prayer alert with app closed | **NOT TESTED (physical)** | No physical device. Prior Phase 2 evidence is emulator-only. |
| Prayer alert with phone locked | **NOT TESTED (physical)** | No physical device. |
| Screen wake without unlocking | **NOT TESTED (physical)** | No physical device. |
| Actual Adhan audio playback | **NOT TESTED (physical)** | No physical device; no reliable audio-output verification. |
| Offline operation | **NOT TESTED (physical)** | APK contains offline Quran assets, but install/airplane/relaunch was not executed on a physical device. |
| Battery restrictions | **NOT TESTED (physical)** | Emulator only. App is **not** on the battery-optimization allowlist (`dumpsys deviceidle whitelist` has no Thimar entry). |
| Notification permission | **PARTIAL (emulator only)** | Permission declared; `USE_FULL_SCREEN_INTENT: allow` on emulator. Physical runtime not tested. |
| Full-screen intent permission | **PARTIAL (emulator only)** | `USE_FULL_SCREEN_INTENT: allow`; policy eligibility risk below. |
| Overlay permission | **PARTIAL (emulator only)** | `SYSTEM_ALERT_WINDOW: allow` on emulator; this is not evidence of a working floating overlay. |

No row above is recorded as a physical-device pass.

## 2. Quran PDF preservation audit

### The retained file

Only one PDF exists in the workspace:

```text
artifacts/mushaf-rollback/mushaf-original-ffd28237.pdf
```

| Property | Value |
| --- | --- |
| Size | **231,474,048 bytes** |
| SHA-256 | `ffd282370842f94bdc5fd98da05c197b82738a8539f9311615c2c8bb27881859` |
| Format | PDF 1.6, unencrypted |
| Pages | **604** |
| Media box | `382.68 × 547.09 pt` on all 604 pages |
| Page content | one RGB image per page (no extractable text) |
| PDF metadata | `/Producer: pypdf` |

The file was not deleted or overwritten during this audit. Its page count and page boxes are intact.

### What cannot be proven

There is no second copy, source checksum, or independent baseline in the workspace. Therefore **byte-for-byte identity with the pre-removal original cannot be proven from this workspace**. The `/Producer: pypdf` metadata also means the file went through a PDF-writing tool at some point; calling it an untouched byte-for-byte original would be an unsupported claim.

### APK and reader behavior

```text
PDF files inside the current APK: 0
PDF references in src/: none
Reader path: MushafPagesText → loadPageLines → /quran/lines/<start>-<end>.json
```

The current reader is **text-based**, not PDF-based. It does not open the retained PDF at all.

Offline Quran assets in the APK are separately verified:

| Asset | Result |
| --- | --- |
| `assets/www/quran/lines/` | **61 chunks** |
| `assets/www/quran/hafs/text.json` | **1,401,218 bytes** |
| `pages.json` | 604 pages, no empty pages |
| PDF in APK / Android storage | **absent** |

### Audit conclusion

- The PDF is **preserved as an archival rollback file**, not deleted.
- It is **not available to the app offline** and is not the reader's source.
- The reader still works offline from the bundled text/lines assets.
- If the PDF itself must be user-accessible offline, the current build does **not** satisfy that requirement. Bundling it would add roughly 231 MB; providing it as a download would not be offline until downloaded. This needs an explicit product decision.

## 3. Downloaded offline assets

### Runtime test attempt

The emulator reports:

```text
airplane_mode_on = 0
ping 8.8.8.8 → connect: Network is unreachable
```

There is no usable network route, so the requested sequence (online → select/download a different voice → airplane mode → trigger prayer → reboot → repeat) could not be executed.

### Code-path audit

`AdhanAssets.java` implements:

- remote audio URLs downloaded to `filesDir/adhan/`;
- remote prayer images downloaded to `filesDir/adhan/`;
- atomic `.part` file + rename;
- 15 s connect / 30 s read timeouts;
- ETag / HTTP 304 handling;
- 40 MB per-file cap;
- fallback to bundled asset if a remote file is missing;
- local file preferred over bundled asset and remote URL.

This is a sound design, but **design review is not a runtime pass**. No evidence exists that a newly selected voice or image downloads, survives airplane mode, and plays after reboot.

## 4. Exact alarm review

### Current implementation

`AndroidManifest.xml` declares both:

```xml
<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
<uses-permission android:name="android.permission.USE_EXACT_ALARM" />
```

Target SDK is 34. The app schedules with `AlarmManager.setAlarmClock(...)`, the strongest available user-visible alarm API, and catches `SecurityException`.

Emulator state for the installed debug package:

```text
USE_EXACT_ALARM: granted=true
SCHEDULE_EXACT_ALARM: granted=false
USE_FULL_SCREEN_INTENT: allow
SYSTEM_ALERT_WINDOW: allow
battery whitelist: not listed
```

### Policy implication

Google Play restricts `USE_EXACT_ALARM` to apps whose core, user-facing functionality genuinely requires precise timing. The published acceptable examples are:

- an alarm or timer app;
- a calendar app that shows event notifications.

Apps declaring it are subject to review, and apps outside the acceptable use cases can be disallowed from publishing. A Quran/prayer app with education and social features is **not explicitly covered**. Prayer alerts are alarm-like, but that interpretation is not guaranteed.

`USE_FULL_SCREEN_INTENT` is also a special access permission with restricted Play categories (alarm/call use cases). The same review risk applies.

**Production implication:** the app may be rejected or require a policy declaration. The safe fallback is `SCHEDULE_EXACT_ALARM`, granted by the user, while retaining `setAlarmClock`; scheduling reliability should not be weakened merely to make a denial test pass. No permission code was changed in this audit.

## 5. Build and artifact verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** |
| `npm run build` | **exit 0** (`✓ built in 5.99s`; chunk-size warning only) |
| `npm run test:release-targeting` | **7/7 pass** |
| APK package | `app.thimar.quran` |
| APK version | `1.11.5` / versionCode **27** |
| min / target SDK | 23 / 34 |
| APK size | **72,674,862 bytes** |
| APK SHA-256 | `6f289c8cc1e398ea73ad4feda2229d6919e24beeb0fade6f8a41f7a93bd8717e` |
| APK Quran line chunks | **61** |
| APK Hafs text | 1,401,218 bytes |
| APK PDFs | **0** |

The APK is **debug-signed with a compile-only test key**; it is not a production-signed release. It also carries versionCode 27, the same version as the live production metadata, so it cannot be installed over the production build because the signing certificate differs. Do not distribute it as an update.

## 6. Server / website check

### Local dev server

| Path | Result |
| --- | --- |
| `/` | 200, 2,640 B |
| `/api/ai/health` | 200, 44 B |
| `/quran/pages.json` | 200, 97,589 B |
| `/quran/lines/1-10.json` | 200, 11,238 B |
| `/quran/hafs/text.json.gz` | 200, 287,416 B |
| `/quran/tajweed.json` | 200, 3,113,255 B |
| `/manifest.webmanifest` | 200, 919 B |

### Production `https://thimar.freebuff.page`

| Path | Result |
| --- | --- |
| `/api/ai/health` | **200**, configured `gemini-3.5-flash` |
| `/quran/pages.json` | 200, 97,589 B |
| `/quran/lines/1-10.json` | 200, 11,238 B |
| `/quran/hafs/text.json.gz` | 200, 287,416 B |
| `/quran/tajweed.json` | **200 but `text/html` fallback, 2,483 B** — the real 3.1 MB asset is missing from the current deployment |

The production site is serving the SPA fallback for `tajweed.json`; that is not a valid JSON asset. The site build in `dist/` does contain the correct 3,113,255-byte file, so production is **stale/incomplete** relative to this workspace. No production deployment was performed in this phase.

### AI gateway smoke

`npm run gateway:smoke` exited **1**:

```text
cannot reach the app proxy (Not Implemented).
app proxy http://127.0.0.1:3000/api/ai/chat
```

The current dev server exposes `/api/ai/health` but not the chat proxy. Production health is up; full chat-proxy smoke was not completed locally.

## 7. Remaining limitations

1. No physical Android device; all mandatory hardware tests are blocked.
2. No iOS/Safari device.
3. PDF is archival only; reader does not use it and it is not available offline in the app.
4. Download + airplane-mode voice/image test was not executed.
5. Exact-alarm and full-screen-intent Play eligibility is unresolved.
6. Production site is missing the current `tajweed.json`.
7. Local AI gateway smoke cannot pass without starting the chat proxy.
8. Debug APK is not production-signed and shares versionCode 27 with production.

## Required before production approval

- Run the full checklist on at least one physical Android phone (preferably two OEMs) and record model, Android version, battery mode, permission state, and logs.
- Decide the PDF product requirement; if offline PDF access is required, bundle it or provide a verified downloaded copy and test it offline.
- Execute the download/airplane/reboot matrix for a changed voice and prayer image.
- Resolve `USE_EXACT_ALARM` / `USE_FULL_SCREEN_INTENT` Play declarations or switch to the user-granted fallback.
- Deploy and verify the current web build, including `/quran/tajweed.json`.
- Rebuild with the production signing key before any release.
