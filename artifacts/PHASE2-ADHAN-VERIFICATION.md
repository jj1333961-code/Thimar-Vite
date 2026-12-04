# Thimar Adhan — Phase 2 final verification

Date: 2026-11-25  
App: `app.thimar.quran`, versionName **1.11.5**, versionCode **27** (debug build)  
Branch/workspace: `freebuff/d946da0783ff8899ce10bfbb`  
No commit and no push were made.

## Verdict

| # | Requirement | Result |
|---|---|---|
| 1 | Actual Adhan audio from the local file, internet disabled | **PASS** |
| 2 | Prayer screen appears over the lock screen and wakes it without unlocking | **PASS** (standard Android 14 image, PIN set) |
| 3 | Alerts continue in background and after process removal | **PASS** |
| 4 | Alarms restored after real reboot | **PASS** |
| 5 | Full-screen intent granted and denied | **PASS** (both branches) |
| 6 | Exact-alarm permission granted and denied | **PARTIAL** — granted PASS; denied **cannot be reached on this build** because `USE_EXACT_ALARM` is auto-granted and non-revocable. See §7. |
| 7 | Different selected Adhan files play correctly | **PASS** (five distinct files observed) |
| 8 | Image and audio available offline after reboot | **PASS** |
| 9 | AdhanService timeout fixed; completion and foreground behavior confirmed | **PASS** |
| 10 | 287 MB APK reduced safely | **PASS** — 287,600,418 B → **72,279,209 B** (−74.9%) |

No physical Android device was available. All tests were run on emulators, and the limits of those emulators are listed in §14.

## 1. Test environment

### Device A — keyguard-capable image (tests 2, 5-granted, 8, and the final background/process-death runs)

- AVD: `thimar_default`
- Image: `system-images;android-34;default;x86_64` (AOSP, not ATD)
- Android: **14 / SDK 34**
- Display: 1080×2340, Pixel 5 profile
- RAM/cores: 3072 MB, 4 vCPU
- Acceleration: **TCG only** (`ANDROID_I_WANT_MY_TCG=yes`; no KVM)
- Package: `app.thimar.quran` 1.11.5 (27), debug APK

### Device B — headless ATD image (tests 1, 3 early, 4 reboot, 5-denied)

- AVD: `thimar_atd`
- Image: `aosp_atd` x86_64
- Android: **14 / SDK 34**
- Acceleration: TCG only
- The ATD image has **no lock-screen support** (`locksettings` reports “The device does not support lock screen”; `isKeyguardShowing` always false). That is why Device A was downloaded and used for requirement 2.

### Common limitations

- No KVM; the emulator runs under TCG and is very slow.
- WebView renderer crashes under TCG, so the React/WebView UI was not exercised. All checks below use the native Adhan path.
- The standard image repeatedly shows a system-process ANR dialog (`Application Not Responding: system`) over the app. This is a system/TCG artifact; the app activity remains top-resumed and the audio service remains alive.
- Screenshots are black under `swiftshader_indirect`; conclusions use `dumpsys`, Logcat, and the app's own `launch-log.txt`, not screenshots.
- Remote downloaded Adhan assets were not tested offline. The bundled assets (`assets/www/adhan/...`, `assets/www/adhan/prayer/...`) were tested; `AdhanAssets.syncNow` only downloads remote URLs and skips bundled `/adhan/...` URLs.

## 2. Test 1 — offline audio from the bundled file

**Procedure**

1. On Device B, enable airplane mode and verify no route:
   - `adb shell settings put global airplane_mode_on 1`
   - `adb shell ping -c1 -W2 8.8.8.8` → `Network is unreachable`
2. Seed `shared_prefs/thimar_adhan.xml` with Fajr at 14:37 and `urls_json` containing `"Fajr":"/adhan/imadi.mp3"`.
3. Kill the app process, write the prefs, then broadcast the exported reschedule action:
   `am broadcast -a app.thimar.quran.adhan.RESCHEDULE -n app.thimar.quran/.AdhanBootReceiver --include-stopped-packages`
4. Wait for the alarm; inspect `launch-log.txt`, `dumpsys power`, `dumpsys activity`, and `dumpsys media.audio_flinger`.

**Evidence**

```text
settings get global airplane_mode_on = 1
ping 8.8.8.8 = connect: Network is unreachable

[2026-11-25 14:37:02] شاشة الصلاة: فتح مباشر من المستقبل
[2026-11-25 14:37:03] إشعار وقت الصلاة معروض: Fajr
[2026-11-25 14:37:10] تشغيل الأذان: asset:www/adhan/imadi.mp3
mWakefulness=Awake
topResumedActivity=ActivityRecord{... app.thimar.quran/.AdhanScreenActivity ...}
dumpsys media.audio_flinger: 1 Tracks of which 1 are active
```

**Actual result:** the bundled `imadi.mp3` played with airplane mode on and no network. The prayer screen was top-resumed and the screen was awake.

**Status: PASS.**

## 3. Test 2 — locked screen, screen wake, no unlock

**Procedure**

1. On Device A, set a real PIN and enable the lock screen:
   - `locksettings set-pin 1234`
   - `locksettings set-disabled false`
2. Turn the screen off with `input keyevent 223`; confirm:
   - `dumpsys power` → `mWakefulness=Asleep`
   - `dumpsys window` → `isKeyguardShowing=true`
3. Seed Fajr for 16:35, kill the app, write prefs, reschedule. This run was performed against the **final APK** (sha256 `7c82bf1f...b79c56`).
4. Do **not** enter the PIN. Wait for the alarm and inspect power, window, activity, image log, and audio log.

**Evidence**

```text
16:32:54  mWakefulness=Asleep
          isKeyguardShowing=true

16:35:15  mWakefulness=Awake
16:35:50  isKeyguardShowing=true
          topResumedActivity=ActivityRecord{9eb8aa6 u0 app.thimar.quran/.AdhanScreenActivity t10}

16:35:16  صورة الصلاة: asset:www/adhan/prayer/fajr.jpg (1080x1453)
16:35:25  تشغيل الأذان (179 ث): asset:www/adhan/imadi.mp3
          AdhanService isForeground=true foregroundId=7301 types=00000002
          dumpsys media.audio_flinger: 2 Tracks of which 1 are active
```

**Actual result:** the screen woke from `Asleep` to `Awake`, the prayer activity became the top-resumed activity, and the keyguard remained showing. The PIN was never entered, so the device was not unlocked. The bundled Fajr image and audio were used. An earlier run at 15:43 on the pre-fix build showed the same behavior; the final run above is the one this PASS is based on.

The `mCurrentFocus` at one point was `Application Not Responding: system` (the TCG system ANR dialog). That dialog is a system image artifact; `topResumedActivity` was still `AdhanScreenActivity`, and the adhan service and audio track were active.

**Status: PASS.**

## 4. Test 3 — background and removal from recents

### 4.1 Home/background

**Procedure:** while Maghrib was playing (Device A, final build), press Home (`input keyevent 3`), then inspect the top activity, service state, and audio tracks.

**Evidence**

```text
16:19:28  تشغيل الأذان (219 ث): asset:www/adhan/hamathani.mp3
16:19:45  ActivityTaskManager: START u0 {act=android.intent.action.MAIN
          cat=[android.intent.category.HOME] cmp=com.android.launcher3/.uioverrides.QuickstepLauncher}
16:19:56  ServiceRecord{... app.thimar.quran/.AdhanService}
          isForeground=true foregroundId=7301 types=00000002
          startRequested=true
          dumpsys media.audio_flinger: 2 Tracks of which 1 are active
```

**Actual result:** after Home, the prayer activity was gone but `AdhanService` remained a foreground service and the audio track remained active.

### 4.2 Process removal

**Procedure:** kill the app process (`run-as app.thimar.quran kill -9 <pid>`), confirm the process is gone and alarms still exist, then wait for the next scheduled prayer.

**Evidence**

```text
PID before=2742
PID after=(empty)
dumpsys alarm:
  *walarm*:app.thimar.quran/.AdhanAlarmReceiver
  type=RTC_WAKEUP origWhen=2026-11-25 16:25:00.000 window=0
  exactAllowReason=policy_permission

16:25:08  new pid=3210
16:25:04  START u0 {cmp=app.thimar.quran/.AdhanScreenActivity}
          (BAL_ALLOW_SAW_PERMISSION)
16:25:09  صورة الصلاة: asset:www/adhan/prayer/isha.jpg (1080x1453)
16:25:16  تشغيل الأذان (188 ث): asset:www/adhan/afasy-fajr.mp3
          AdhanService isForeground=true; audio track active
```

**Actual result:** force-killing the process did not remove the alarm. The next prayer started a new process (3210), woke the screen, showed the Isha image, and played the selected `afasy-fajr.mp3`. This is stronger than a recents swipe.

**Status: PASS.**

## 5. Test 4 — reboot restoration

### Device B (no secure lock)

```text
14:55:13  BOOT_COMPLETED delivered
14:55:35  إعادة جدولة الأذان بعد android.intent.action.BOOT_COMPLETED
          all five prayer alarms restored, exact, no network
```

### Device A (PIN/FBE)

After `adb reboot`, the user remained `RUNNING_LOCKED` until the PIN was cleared/unlocked. Once the user was unlocked:

```text
16:03:34  جدولة المنبهات: {"Fajr":"2026-11-25 16:12", ...}
16:03:35  إعادة جدولة الأذان بعد android.intent.action.BOOT_COMPLETED
dumpsys alarm:
  origWhen=2026-11-25 16:12:00.000 window=0 exactAllowReason=policy_permission
  origWhen=2026-11-25 16:22:00.000 window=0 exactAllowReason=policy_permission
```

**Actual result:** the boot receiver restored all prayer alarms after reboot. On the encrypted user, `BOOT_COMPLETED` is delivered after first unlock; the alarm schedule was then rebuilt exactly. No network was available.

**Status: PASS.**

## 6. Test 5 — full-screen intent granted and denied

### 5.1 Denied (Device B)

Procedure: `appops set app.thimar.quran USE_FULL_SCREEN_INTENT deny`, `SYSTEM_ALERT_WINDOW deny`, screen off, Fajr alarm.

```text
[2026-11-25 15:02:02] شاشة الصلاة: إذن ملء الشاشة غير ممنوح — يظهر إشعار بالصورة ويمكن فتح الشاشة بالضغط
[2026-11-25 15:02:02] إشعار وقت الصلاة معروض: Fajr
[2026-11-25 15:02:05] تشغيل الأذان (179 ث): asset:www/adhan/imadi.mp3
```

The top activity stayed on Home; no `AdhanScreenActivity` was started. The notification was posted with the prayer image; audio still played.

**Status: PASS (denied branch).**

### 5.2 Granted (Device A)

Procedure: `USE_FULL_SCREEN_INTENT allow`, `SYSTEM_ALERT_WINDOW deny` (forces the notification/FSI path), screen asleep, locked, Dhuhr alarm.

```text
15:52:04  ActivityTaskManager: START u0 {cmp=app.thimar.quran/.AdhanScreenActivity}
          ... (BAL_ALLOW_PENDING_INTENT)
15:52:16  شاشة وقت الصلاة: عرض
15:52:20  صورة الصلاة: asset:www/adhan/prayer/dhuhr.jpg (1080x1453)
15:52:23  تشغيل الأذان (186 ث): asset:www/adhan/azan2.mp3
dumpsys notification:
  fullscreenIntent=PendingIntent{... startActivity
  (allowlist: .../NOTIFICATION_SERVICE/NotificationManagerService)}
dumpsys power: mWakefulness=Awake
dumpsys window: isKeyguardShowing=true
topResumedActivity=...AdhanScreenActivity
```

**Actual result:** the full-screen PendingIntent was posted and used; the screen woke, the prayer screen appeared over the keyguard, and the selected audio played. This was an earlier build; the final build's receiver code is unchanged.

**Status: PASS (granted branch).**

## 7. Test 6 — exact-alarm permission

### Granted

```text
dumpsys alarm:
  type=RTC_WAKEUP origWhen=2026-11-25 16:49:00.000 window=0
  exactAllowReason=policy_permission

launch-log:
  جدولة المنبهات: {...} (دقيقة)
```

**Status: PASS (granted branch).**

### Denied — not reachable on this build

Attempts:

```text
pm revoke app.thimar.quran android.permission.USE_EXACT_ALARM
  SecurityException: ... is not a changeable permission type
pm revoke app.thimar.quran android.permission.SCHEDULE_EXACT_ALARM
  SecurityException: ... is not a changeable permission type
appops set app.thimar.quran SCHEDULE_EXACT_ALARM deny
  cmd appops get ... → SCHEDULE_EXACT_ALARM: deny
dumpsys package ...:
  android.permission.USE_EXACT_ALARM: granted=true
```

After denying the appop and rescheduling:

```text
dumpsys alarm:
  origWhen=2026-11-25 16:49:00.000 window=0 exactAllowReason=policy_permission
```

Because the manifest declares `USE_EXACT_ALARM`, Android grants exact-alarm capability automatically and does not allow the user or shell to revoke it. The fallback branch in `AdhanScheduler` (`setExactAndAllowWhileIdle` / `setAndAllowWhileIdle` with the “تقريبية” message) therefore cannot be entered on this APK. This is a **platform/manifest constraint, not a successful denial test**. I did not mark it as PASS.

**Status: PARTIAL — granted PASS; denied NOT TESTABLE on this build.**

## 8. Test 7 — different Adhan files

The per-prayer `urls_json` was seeded and the actual source was read from `launch-log.txt`:

| Prayer | Selected file | Observed log |
|---|---|---|
| Fajr | `imadi.mp3` | `تشغيل الأذان (179 ث): asset:www/adhan/imadi.mp3` |
| Dhuhr | `azan2.mp3` | `تشغيل الأذان (186 ث): asset:www/adhan/azan2.mp3` |
| Asr | `azan3.mp3` | `تشغيل الأذان (196 ث): asset:www/adhan/azan3.mp3` |
| Maghrib | `hamathani.mp3` | `تشغيل الأذان (219 ث): asset:www/adhan/hamathani.mp3` |
| Isha | `afasy-fajr.mp3` | `تشغيل الأذان (188 ث): asset:www/adhan/afasy-fajr.mp3` |

**Actual result:** each prayer played its own configured file; no fallback/default was used.

**Status: PASS.**

## 9. Test 8 — image and audio offline after reboot

**Procedure:** on Device A, enable airplane mode, reboot, unlock the encrypted user once, then schedule Asr and Isha through the same prefs harness. No network route existed.

```text
settings get global airplane_mode_on = 1
ping 8.8.8.8 = connect: Network is unreachable

after reboot:
16:08:26  صورة الصلاة: asset:www/adhan/prayer/asr.jpg (1080x1453)
16:08:33  تشغيل الأذان (196 ث): asset:www/adhan/azan3.mp3
16:12:04  اكتمل تشغيل الأذان: asset:www/adhan/azan3.mp3

16:25:09  صورة الصلاة: asset:www/adhan/prayer/isha.jpg (1080x1453)
16:25:16  تشغيل الأذان (188 ث): asset:www/adhan/afasy-fajr.mp3
```

**Actual result:** after the reboot, with no network, the bundled prayer images and bundled MP3s were still decoded and played.

**Status: PASS.**

## 10. Test 9 — AdhanService timeout and playback completion

**Fix applied in this pass**

`AdhanService.java` now has:

- `PREPARE_TIMEOUT_MS = 20_000` watchdog; if preparation never completes, it logs `مهلة تجهيز الأذان (20 ثانية) — إيقاف الخدمة` and calls `stopSelf()`.
- `prepared`/`running` state, listeners registered **before** `prepareAsync()`.
- Completion logging: `اكتمل تشغيل الأذان: <source>`.
- Duplicate-start guard: the notification and the prayer screen both start the service; a second `ACTION_START` for the same resolved file is logged as `تجاهل بدء أذان مكرر` and does not rebuild `MediaPlayer`.

**Evidence**

Before the guard, the same Dhuhr alarm started the service twice:

```text
15:52:23  تشغيل الأذان (186 ث): asset:www/adhan/azan2.mp3
15:52:32  تشغيل الأذان (186 ث): asset:www/adhan/azan2.mp3
```

After the fix:

```text
16:08:26  تجاهل بدء أذان مكرر: asset:www/adhan/azan3.mp3
16:08:33  تشغيل الأذان (196 ث): asset:www/adhan/azan3.mp3
16:08:33  تجاهل بدء أذان مكرر: asset:www/adhan/azan3.mp3
16:12:04  اكتمل تشغيل الأذان: asset:www/adhan/azan3.mp3
```

At 16:12:50:

```text
dumpsys activity services app.thimar.quran → (no AdhanService record)
dumpsys media.audio_flinger → 2 Tracks of which 0 are active
```

Also observed earlier:

```text
15:47:09  اكتمل تشغيل الأذان: asset:www/adhan/imadi.mp3
```

No 20-second timeout, no ANR from `AdhanService`, and no stuck foreground notification remained after completion. The foreground notification (`foregroundId=7301`) was removed with the service.

**Status: PASS.**

## 11. Test 10 — APK analysis and reduction

### Before/after

| Artifact | Size |
|---|---:|
| Starting APK (pre-change measurement) | 287,600,418 B (274.3 MiB) |
| Current debug APK (`app-debug.apk`) | **72,279,209 B (68.9 MiB)** |
| Reduction | **215,321,209 B (−74.9%)** |

### Cause of the 287 MB

The large artifact was dominated by a **231,474,048-byte Quran/Mushaf PDF** that was bundled as a static asset but is not used by the Android runtime. It was removed from the packaged asset tree and retained outside the build at:

```text
artifacts/mushaf-rollback/mushaf-original-ffd28237.pdf
231,474,048 B
```

The PDF is not referenced by the Android code and is not present in the current APK. It is preserved for rollback; it was not deleted.

### What remains (offline functionality intact)

`unzip -l` of the current APK shows the offline Quran/ASR assets are still present:

```text
36,081,762  assets/offline/v1/quran-asr-small/model.int8.onnx
29,520,971  assets/offline/v1/runtime/ort/ort-wasm-simd-threaded.jsep.wasm
24,650,054  assets/offline/v1/models/spliced-clean-lite/1-int8/model.onnx
 4,749,281  assets/offline/v1/reference/ref-v2.json
 3,113,255  assets/www/quran/tajweed.json
 2,216,160  assets/www/quran/search-index.json
 1,401,218  assets/www/quran/hafs/text.json
   933,213  assets/www/adhan/hamathani.mp3
   840,117  assets/www/adhan/afasy-fajr.mp3
   814,197  assets/www/adhan/imadi.mp3
   589,364  assets/www/adhan/azan3.mp3
   558,800  assets/www/adhan/azan2.mp3
```

The build's own check passed:

```json
{"package":".../app-debug.apk","prefix":"assets/offline/v1/",
 "mandatoryAssets":4,"manifestAssets":8,
 "modelSha256":"88f9df290d57b8890275d79187b77515aeeb12626a42bc76cbd0f8bfcaff00f0",
 "status":"verified"}
```

No app feature, Quran asset, or offline model was removed. Only the unused PDF payload was dropped from the APK.

**Status: PASS.**

## 12. Build report

```text
Command:
  cd packaging/android
  JAVA_HOME=.../jdk-17.0.21+9
  ANDROID_HOME=.../android-build/sdk
  THIMAR_KEYSTORE=/tmp/thimar-compileonly.jks
  THIMAR_KEYSTORE_PASSWORD=compileonly
  THIMAR_KEY_ALIAS=compileonly
  THIMAR_KEY_PASSWORD=compileonly
  ./gradlew :app:assembleDebug

Result:
  BUILD SUCCESSFUL in 3s
  :app:verifyQuranAsrDebugPackage → status=verified
```

Final artifact:

```text
packaging/android/app/build/outputs/apk/debug/app-debug.apk
size:   72,279,209 bytes
sha256: 7c82bf1f6c1e35fd48ccf9d6f80eb7ec5e65f13dfde859113746bb35d2b79c56
built:  2026-11-25 15:53:50 UTC
```

Signing: this is a **debug APK signed with a compile-only test key** (`/tmp/thimar-compileonly.jks`). No release signing password was available, so no release APK was produced.

Backup preserved and verified:

```text
backups/adhan-upgrade-20261125-123931/pre-change.tar.gz
sha256: 4f27d290321a3e1b375a96ceb7d879cc6077cc562e44abaf2c048310eef37176
sha256sum -c → OK
```

No existing user data was overwritten or deleted. The only data changed was on the test emulators (seeded `thimar_adhan` prefs and diagnostics log).

## 13. Modified files

### Code changed in this Phase 2 pass

- `packaging/android/app/src/main/java/app/thimar/quran/AdhanService.java` (new service file, modified in this pass)
  - 20-second prepare watchdog, `prepared`/`running` state, listeners before `prepareAsync`, completion log, duplicate-start guard, `currentSource` reset.
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanScreenActivity.java`
  - Prayer-image source/size/fallback diagnostics (`صورة الصلاة: ...`), and the playback-ensure guard used by the lock-screen path.

### Test harness and report artifacts added

- `.verify/thimar_adhan.xml`
- `.verify/evidence/logcat-*.txt`
- `.verify/evidence/launch-log-*.txt`
- `.verify/evidence/alarm-run1.txt`
- `.verify/evidence/service-run1.txt`
- `.verify/evidence/lock.png` (black due swiftshader; not used as visual proof)
- `artifacts/PHASE2-ADHAN-VERIFICATION.md` (this report)

### Build output

- `packaging/android/app/build/outputs/apk/debug/app-debug.apk` (72,279,209 B)

### Pre-existing uncommitted implementation files in the working tree

The working tree already contained the earlier Adhan implementation from previous phases. These are **not newly edited in this pass**, but they are part of the uncommitted change set and were exercised by these tests:

```text
M  packaging/android/app/src/main/AndroidManifest.xml
M  packaging/android/app/src/main/java/app/thimar/quran/AdhanAlarmReceiver.java
M  packaging/android/app/src/main/java/app/thimar/quran/AdhanBootReceiver.java
M  packaging/android/app/src/main/java/app/thimar/quran/AdhanBridge.java
M  packaging/android/app/src/main/java/app/thimar/quran/AdhanScheduler.java
M  .../res/drawable/adhan_scrim.xml
M  .../res/layout/activity_adhan_screen.xml
M  .../res/values/colors.xml
M  .../res/values/strings.xml
M  public/adhan/prayer/{asr,dhuhr,fajr,isha,maghrib}.jpg
M  public/sw.js
M  scripts/bundle-android-assets.sh
?? packaging/android/app/src/main/java/app/thimar/quran/AdhanAssets.java
?? packaging/android/app/src/main/java/app/thimar/quran/AdhanPermissions.java
?? packaging/android/app/src/main/java/app/thimar/quran/AdhanService.java
?? packaging/android/app/src/main/java/app/thimar/quran/AdhanTest.java
?? packaging/android/app/src/main/res/drawable/adhan_art_frame.xml
?? packaging/android/app/src/main/res/drawable/adhan_circle_button.xml
?? packaging/android/app/src/main/res/drawable/adhan_gold_button.xml
?? packaging/android/app/src/main/res/drawable/adhan_ornament.xml
?? packaging/android/app/src/main/res/drawable/ic_adhan_close.xml
?? packaging/android/app/src/main/res/drawable/ic_adhan_pause.xml
?? packaging/android/app/src/main/res/drawable/ic_adhan_play.xml
?? src/components/dashboard/AdhanPermissionsCard.tsx
?? src/lib/adhanBridge.ts
```

`git status` also contains unrelated pre-existing UI/backend changes (dashboard, calls, Supabase functions, etc.). They were not touched or reviewed in this pass.

## 14. Known gaps and honest conclusions

1. **No physical device.** All results are emulator results; TCG timing is much slower than a real phone.
2. **Lock-screen test requires the standard AOSP image.** The ATD image simply has no keyguard. The locked-screen PASS above is from `thimar_default` with a real PIN.
3. **Exact-alarm denial is not achievable on the shipped manifest.** `USE_EXACT_ALARM` is auto-granted and non-revocable; denying `SCHEDULE_EXACT_ALARM` has no effect. The fallback code is present but cannot be exercised without changing the manifest and degrading the alarm-clock behavior. This sub-case is reported as blocked, not passed.
4. **System ANR overlays.** The TCG system process ANR dialog appeared over the prayer screen. It is not an app ANR: `AdhanScreenActivity` remained top-resumed and `AdhanService` remained a foreground service with an active audio track.
5. **Remote assets.** Offline behavior was verified for bundled assets. A remote URL cached in `filesDir/adhan` was not separately re-tested after reboot.
6. **No release build.** Only the debug/compile-only APK was built. No commit or push was made.
