#!/usr/bin/env bash
# اختبارات دورة حياة ثمار وتحديث الموارد داخل محاكي Android حقيقي.
# تعمل على GitHub Actions (android-emulator-runner) أو محليًا إن توفر adb/emulator.
#
# ما تختبره:
#  - التثبيت والتشغيل، الخلفية، إطفاء/تشغيل الشاشة، الإغلاق وإعادة الفتح.
#  - عرض إشعار عبر مسار NotificationHelper نفسه، والضغط عليه وفتح التحديثات.
#  - تحديث موارد جزئي (الملفات المتغيّرة فقط) داخل APK.
#  - انقطاع التنزيل ثم إعادة المحاولة دون فقد النسخة الحالية.
#  - رفض ملف تالف، وحفظ بيانات المستخدم بعد كل ذلك.
#
# لا يثبت هذا الاختبار وصول FCM من شبكة Google؛ يثبت معالجة الإشعار داخل
# التطبيق فقط. اختبار FCM الحقيقي يبقى مطلوبًا على هاتف حقيقي.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEST_NAME="${TEST_NAME:-local}"
OUT="${ARTIFACTS_DIR:-$ROOT/artifacts/emulator}/$TEST_NAME"
APK_PATH="${APK_PATH:-$ROOT/packaging/android/app/build/outputs/apk/debug/app-debug.apk}"
ADB="${ADB:-adb}"
PASS=0
FAIL=0
SERVER_PID=""

mkdir -p "$OUT"

pass() { PASS=$((PASS + 1)); echo "PASS: $*"; }
fail() {
  FAIL=$((FAIL + 1))
  echo "FAIL: $*" >&2
  collect
  exit 1
}

shot() {
  "$ADB" exec-out screencap -p > "$OUT/$1.png" 2>/dev/null || true
}

collect() {
  shot "failure"
  "$ADB" logcat -d > "$OUT/logcat.txt" 2>/dev/null || true
  "$ADB" shell run-as app.thimar.quran cat files/launch-log.txt > "$OUT/launch-log.txt" 2>/dev/null || true
  "$ADB" shell run-as app.thimar.quran cat files/webassets/installed-manifest.json > "$OUT/installed-manifest.json" 2>/dev/null || true
  "$ADB" shell dumpsys activity activities > "$OUT/activities.txt" 2>/dev/null || true
  {
    echo "## Android emulator tests: $TEST_NAME"
    echo ""
    echo "- API: ${TEST_API_LEVEL:-unknown}, profile: ${TEST_PROFILE:-unknown}"
    echo "- Passed: $PASS"
    echo "- Failed: $FAIL"
    echo "- Artifacts: \`$OUT\`"
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
}

cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  "$ADB" forward --remove tcp:9222 >/dev/null 2>&1 || true
}
trap cleanup EXIT

cdp() { node "$ROOT/scripts/android-emulator-cdp.mjs" "$@"; }

is_app_resumed() {
  "$ADB" shell dumpsys activity activities 2>/dev/null | grep -qE 'ResumedActivity.*app\.thimar\.quran'
}

wait_activity() {
  for _ in $(seq 1 30); do
    if is_app_resumed; then return 0; fi
    sleep 1
  done
  return 1
}

setup_cdp() {
  local pid
  for _ in $(seq 1 15); do
    "$ADB" forward --remove tcp:9222 >/dev/null 2>&1 || true
    pid="$("$ADB" shell pidof app.thimar.quran 2>/dev/null | tr -d '\r')"
    if [ -n "$pid" ]; then
      if "$ADB" forward tcp:9222 "localabstract:webview_devtools_remote_$pid" >/dev/null 2>&1; then
        if cdp wait >/dev/null 2>&1; then return 0; fi
      fi
    fi
    sleep 2
  done
  fail "WebView DevTools did not become ready"
}

launch_app() {
  "$ADB" shell am force-stop app.thimar.quran >/dev/null 2>&1 || true
  "$ADB" shell am start -W -n app.thimar.quran/.WebFallbackActivity >/dev/null 2>&1 || fail "app did not start"
  sleep 6
  wait_activity || fail "app activity is not resumed"
  setup_cdp
}

installed_version() {
  cdp eval "ThimarAssetUpdater.getInstalledVersion()" 2>/dev/null | tr -d '\r'
}

wait_version() {
  local expected="$1" timeout="${2:-60}" value=""
  for _ in $(seq 1 "$timeout"); do
    value="$(installed_version)"
    if [ "$value" = "$expected" ]; then return 0; fi
    sleep 1
  done
  echo "last installed version: ${value:-<empty>}" >&2
  return 1
}

marker_value() {
  "$ADB" shell run-as app.thimar.quran cat files/webassets/current/emulator-update-marker.txt 2>/dev/null | tr -d '\r'
}

assert_marker() {
  local expected="$1" actual
  actual="$(marker_value)"
  [ "$actual" = "$expected" ] || fail "marker mismatch: expected '$expected', got '$actual'"
}

start_server() {
  local label="$1"; shift
  python3 "$ROOT/scripts/android-emulator-server.py" \
    --directory "$ROOT/dist" --port 8787 --log "$OUT/server-$label.log" "$@" \
    > "$OUT/server-$label.out" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 30); do
    if curl -sf http://127.0.0.1:8787/updates/web-manifest.json >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  fail "test server did not start"
}

stop_server() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=""
  fi
}

set_asset_server() {
  "$ADB" shell am broadcast -a app.thimar.quran.TEST_SET_ASSET_SERVER \
    -n app.thimar.quran/.ThimarTestReceiver \
    --es manifest_url "http://127.0.0.1:8787/updates/web-manifest.json" \
    --es base_url "http://127.0.0.1:8787/" >/dev/null || fail "asset server override broadcast failed"
}

trigger_update() {
  cdp eval "ThimarAssetUpdater.update(); 'triggered'" >/dev/null || fail "asset update trigger failed"
}

# ---------------------------------------------------------------------------
# 1) التثبيت والتشغيل
# ---------------------------------------------------------------------------
[ -f "$APK_PATH" ] || fail "APK not found: $APK_PATH"
"$ADB" wait-for-device
"$ADB" install -r -g "$APK_PATH" >/dev/null || fail "APK install failed"
"$ADB" shell pm grant app.thimar.quran android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
"$ADB" shell settings put global window_animation_scale 0 >/dev/null 2>&1 || true
"$ADB" shell settings put global transition_animation_scale 0 >/dev/null 2>&1 || true
"$ADB" shell settings put global animator_duration_scale 0 >/dev/null 2>&1 || true
"$ADB" logcat -c >/dev/null 2>&1 || true
launch_app
shot "01-launch"
pass "install and first launch"

# بيانات مستخدم ثابتة نتحقق من بقائها بعد التحديث وإعادة التشغيل.
cdp eval "localStorage.setItem('thimar_emulator_keep','keep-v1'); 'saved'" >/dev/null || fail "could not write localStorage"
pass "user data marker written"

# ---------------------------------------------------------------------------
# 2) إطفاء الشاشة، الخلفية، الإغلاق وإعادة الفتح
# ---------------------------------------------------------------------------
# إطفاء الشاشة أثناء بقاء التطبيق في المقدمة ثم إشعالها.
"$ADB" shell input keyevent KEYCODE_POWER >/dev/null 2>&1 || true
sleep 2
"$ADB" shell input keyevent KEYCODE_POWER >/dev/null 2>&1 || true
sleep 3
"$ADB" shell wm dismiss-keyguard >/dev/null 2>&1 || true
sleep 2
if ! is_app_resumed; then
  # شاشة القفل على بعض الإصدارات تحتاج سحبًا للأعلى فقط (بلا رقم سري).
  "$ADB" shell input swipe 540 1800 540 400 200 >/dev/null 2>&1 || true
  sleep 2
fi
wait_activity || fail "app did not resume after screen off/on"
shot "02-screen-on"
pass "screen off/on"

"$ADB" shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 2
if is_app_resumed; then
  fail "app is still resumed after HOME"
fi
pass "app goes to background"

launch_app
[ "$(cdp eval "localStorage.getItem('thimar_emulator_keep')" 2>/dev/null)" = "keep-v1" ] || fail "user data lost after relaunch"
pass "close and reopen keeps user data"

# ---------------------------------------------------------------------------
# 3) إشعار في الخلفية والضغط عليه
# ---------------------------------------------------------------------------
"$ADB" shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 2
"$ADB" shell am broadcast -a app.thimar.quran.TEST_NOTIFICATION \
  -n app.thimar.quran/.ThimarTestReceiver \
  --es title "Thimar-update-test" \
  --es body "Tap-to-open-updates" \
  --es url "thimar://settings/updates?update=1" \
  --es tag emulator-test >/dev/null || fail "notification broadcast failed"
sleep 2
"$ADB" shell dumpsys notification --noredact 2>/dev/null | grep -Fq "Thimar-update-test" || fail "notification was not posted"
shot "03-notification"
pass "background notification posted"

"$ADB" shell cmd statusbar expand-notifications >/dev/null 2>&1 || true
sleep 2
find_notification_coords() {
  "$ADB" shell uiautomator dump /sdcard/window.xml >/dev/null 2>&1 || true
  "$ADB" pull /sdcard/window.xml "$OUT/window.xml" >/dev/null 2>&1 || true
  python3 - "$OUT/window.xml" <<'PY'
import re, sys
import xml.etree.ElementTree as ET
try:
    root = ET.parse(sys.argv[1]).getroot()
except Exception:
    sys.exit(1)

def has_target(node):
    text = (node.get("text") or "") + " " + (node.get("content-desc") or "")
    if "Thimar-update-test" in text:
        return True
    return any(has_target(child) for child in node)

candidates = []
def collect(node):
    if node.get("clickable") == "true" and has_target(node):
        candidates.append(node)
    for child in node:
        collect(child)
collect(root)

def center(node):
    match = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not match:
        return None
    x1, y1, x2, y2 = map(int, match.groups())
    return (x1 + x2) // 2, (y1 + y2) // 2

for node in reversed(candidates):
    point = center(node)
    if point:
        print(*point)
        sys.exit(0)
for node in root.iter("node"):
    text = (node.get("text") or "") + " " + (node.get("content-desc") or "")
    if "Thimar-update-test" in text:
        point = center(node)
        if point:
            print(*point)
            sys.exit(0)
sys.exit(1)
PY
}
coords="$(find_notification_coords)" || true
if [ -z "$coords" ]; then
  "$ADB" shell input swipe 540 200 540 1600 300 >/dev/null 2>&1 || true
  sleep 1
  coords="$(find_notification_coords)" || true
fi
[ -n "$coords" ] || fail "notification text was not found in the shade"
tapped=0
for _ in 1 2 3 4; do
  "$ADB" shell input tap $coords >/dev/null 2>&1 || true
  sleep 4
  if is_app_resumed; then tapped=1; break; fi
  fresh_coords="$(find_notification_coords)" || true
  if [ -n "$fresh_coords" ]; then coords="$fresh_coords"; fi
  sleep 1
done
[ "$tapped" = "1" ] || fail "app did not resume after notification tap"
"$ADB" shell run-as app.thimar.quran cat files/launch-log.txt 2>/dev/null | grep -Fq "فتح من إشعار" || fail "notification deep link was not handled"
shot "04-after-notification-tap"
pass "notification tap opens update deep link"

# ---------------------------------------------------------------------------
# 4) تحديث موارد جزئي + انقطاع تنزيل + إعادة محاولة
# ---------------------------------------------------------------------------
"$ADB" reverse tcp:8787 tcp:8787 >/dev/null || fail "adb reverse failed"
# أولًا: تجهيز طبقة الموارد المحلية بمانيفست أساسي مطابق لـ dist الحالي،
# كما يحدث عند أول تحديث موارد حقيقي. بعدها يصبح كل تغيير لاحق جزئيًا.
start_server baseline --baseline --version-name 1.11.19 --version-code 42
set_asset_server
trigger_update
baseline_ready=0
for _ in $(seq 1 90); do
  if "$ADB" shell run-as app.thimar.quran ls files/webassets/current/index.html >/dev/null 2>&1; then
    baseline_ready=1
    break
  fi
  sleep 1
done
[ "$baseline_ready" = "1" ] || fail "baseline asset overlay was not prepared"
if "$ADB" shell run-as app.thimar.quran ls files/webassets/staging >/dev/null 2>&1; then
  fail "staging directory was not cleaned after baseline update"
fi
pass "baseline asset overlay prepared"

stop_server
start_server 43 --version-name 1.11.20 --version-code 43 --marker marker-v43 --interrupt-once
set_asset_server
trigger_update
sleep 12
[ "$(installed_version)" = "1.11.19 (42)" ] || fail "interrupted update changed the installed version"
assert_marker ""
pass "interrupted download keeps current assets"

# Close the app completely while the partial staging file remains, then reopen it.
# This proves that HTTP Range resume survives an app restart, not only a retry.
"$ADB" shell am force-stop app.thimar.quran >/dev/null 2>&1 || true
sleep 8
launch_app
sleep 3
set_asset_server
pass "app reopened after interrupted download with partial staging file"

trigger_update
wait_version "1.11.20 (43)" 60 || fail "retry did not install version 43"
assert_marker "marker-v43"
payload_size="$("$ADB" shell run-as app.thimar.quran stat -c%s files/webassets/current/emulator-update-payload.bin 2>/dev/null | tr -d '\r')"
[ "$payload_size" = "1048576" ] || fail "payload size mismatch: $payload_size"
python3 - "$OUT/server-43.log" <<'PY' || fail "partial update requested unchanged files"
import json, sys
paths = []
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        paths.append(json.loads(line)["path"])
    except Exception:
        pass
allowed = {"/updates/web-manifest.json", "/emulator-update-marker.txt", "/emulator-update-payload.bin"}
extra = [p for p in paths if p not in allowed]
if extra:
    print("unexpected requests:", extra, file=sys.stderr)
    sys.exit(1)
print("partial update requests:", paths)
PY
python3 - "$OUT/server-43.log" <<'PY' || fail "HTTP Range resume was not used"
import json, sys
entries = []
for line in open(sys.argv[1], encoding="utf-8"):
    line = line.strip()
    if not line:
        continue
    try:
        entries.append(json.loads(line))
    except Exception:
        pass
resumed = [e for e in entries if e.get("path") == "/emulator-update-payload.bin" and e.get("status") == 206]
if not resumed:
    print("no 206 Range response for payload", file=sys.stderr)
    sys.exit(1)
if not all(str(e.get("content_range", "")).startswith("bytes 65536-") for e in resumed):
    print("unexpected Content-Range:", resumed, file=sys.stderr)
    sys.exit(1)
print("HTTP Range resume verified:", resumed)
PY
pass "partial update downloads only changed files"

stop_server
trigger_update
sleep 8
[ "$(installed_version)" = "1.11.20 (43)" ] || fail "offline update changed the installed version"
assert_marker "marker-v43"
pass "offline update fails safely"

start_server 44 --version-name 1.11.21 --version-code 44 --marker marker-v44
trigger_update
wait_version "1.11.21 (44)" 60 || fail "retry after offline did not install version 44"
assert_marker "marker-v44"
pass "retry after offline completes"

# ---------------------------------------------------------------------------
# 5) رفض الملف التالف وحفظ البيانات
# ---------------------------------------------------------------------------
stop_server
start_server 45 --version-name 1.11.22 --version-code 45 --marker marker-v45 --corrupt-marker
trigger_update
sleep 10
[ "$(installed_version)" = "1.11.21 (44)" ] || fail "corrupt update changed the installed version"
assert_marker "marker-v44"
pass "corrupt file is rejected"

[ "$(cdp eval "localStorage.getItem('thimar_emulator_keep')" 2>/dev/null)" = "keep-v1" ] || fail "user data lost after updates"
launch_app
[ "$(cdp eval "localStorage.getItem('thimar_emulator_keep')" 2>/dev/null)" = "keep-v1" ] || fail "user data lost after final relaunch"
shot "05-final"
pass "user data survives updates and relaunch"

# ---------------------------------------------------------------------------
# 6) تشغيل بلا إنترنت (الأصول المحلية)
# ---------------------------------------------------------------------------
"$ADB" shell cmd connectivity airplane-mode enable >/dev/null 2>&1 || true
sleep 2
launch_app
[ "$(cdp eval "localStorage.getItem('thimar_emulator_keep')" 2>/dev/null)" = "keep-v1" ] || fail "offline launch lost user data"
pass "offline launch works from bundled assets"
"$ADB" shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true

stop_server
collect
echo "All emulator checks passed for $TEST_NAME."
