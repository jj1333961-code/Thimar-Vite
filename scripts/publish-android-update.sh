#!/usr/bin/env bash
# ينشر إصدار أندرويد كاملًا ويُرسل إشعار «تحديث جديد» تلقائيًا:
#   1. يميّز APK المبني ويحدّث بيانات التحديث بالبصمة والحجم ورابط التنزيل.
#   2. ينشئ إصدار GitHub ويرفع عليه APK إن لم يكن مرفوعًا.
#   3. يدفع بيانات التحديث إلى المستودع (مصدر الإشعار والنسخة الاحتياطية للتطبيق).
#   4. ينتظر ظهور البيانات ثم يستدعي دالة الإشعار مرة واحدة لكل إصدار.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

GRADLE_FILE="packaging/android/app/build.gradle"
METADATA_FILE="public/updates/android.json"
VERSION_NAME="${VERSION_NAME:-$(grep -oP 'versionName\s+"\K[^"]+' "$GRADLE_FILE" | head -1)}"
VERSION_NAME="${VERSION_NAME#v}"
VERSION_CODE="${VERSION_CODE:-$(grep -oP 'versionCode\s+\K[0-9]+' "$GRADLE_FILE" | head -1)}"
TAG="v${VERSION_NAME}"
APK_NAME="${APK_NAME:-app-release.apk}"

if [[ -z "$VERSION_NAME" || -z "$VERSION_CODE" ]]; then
  echo "Cannot read versionName/versionCode from $GRADLE_FILE" >&2
  exit 1
fi

# المستودع والتوكن
REMOTE_URL="$(git remote get-url origin 2>/dev/null)" || true
REPO="${REPO:-$(printf '%s' "$REMOTE_URL" | sed -E 's#.*github\.com[:/]([^/]+/[^/.]+)(\.git)?#\1#')}"
TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
if [[ -z "$TOKEN" ]]; then
  # actions/checkout يخزّن توكن المهمة في مساعد الاعتماد، لا في رابط origin.
  TOKEN="$(printf 'protocol=https\nhost=github.com\n\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | sed -n 's/^password=//p' | head -1)" || true
fi
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(git config --get-all 'http.https://github.com/.extraheader' 2>/dev/null | head -1 | sed -nE 's/.*[Bb]asic ([A-Za-z0-9+/=]+).*/\1/p' | base64 -d 2>/dev/null | sed -n 's/^[^:]*://p' | head -1)" || true
fi
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(printf '%s' "$REMOTE_URL" | sed -nE 's#https://[^:]+:([^@]+)@github\.com.*#\1#p')" || true
fi
if [[ -z "$TOKEN" ]]; then
  echo "A GitHub token is required (GITHUB_TOKEN, GH_TOKEN, or credentials in the origin URL)" >&2
  exit 1
fi

RAW_METADATA_URL="${RAW_METADATA_URL:-https://raw.githubusercontent.com/${REPO}/main/${METADATA_FILE}}"
# يعتمد الإصدار على نسخة المستودع التي تدفعها هذه الخطوة نفسها،
# فلا يتوقف الإشعار على نشر الموقع (والموقع يبقى المصدر الأسرع داخل التطبيق).
METADATA_URL="$RAW_METADATA_URL"
# دالة الإشعار تقبل فقط نطاق ثمار الرسمي، فتقرأ النسخة المنشورة على الموقع.
NOTIFY_METADATA_URL="${NOTIFY_METADATA_URL:-https://thimar.freebuff.page/updates/android.json}"
FUNCTION_URL="${SUPABASE_FUNCTION_URL:-https://jbsvmpiwdwowizzfzlqr.supabase.co/functions/v1/send-update-notification}"

if [[ -z "${THIMAR_PUSH_SECRET:-}" ]]; then
  echo "THIMAR_PUSH_SECRET is required" >&2
  exit 1
fi

# مفتاح anon عام (ليس سرًا) ليمرّ الطلب من بوابة Supabase؛ السر المخصص يُرسل
# في X-Push-Secret لأن البوابة ترفض غير-JWT في Authorization.
ANON_KEY="${SUPABASE_ANON_KEY:-$(grep -o 'eyJ[A-Za-z0-9_.-]*' src/lib/api.ts | head -1)}"
if [[ -z "$ANON_KEY" ]]; then
  echo "SUPABASE_ANON_KEY not found (set SUPABASE_ANON_KEY)" >&2
  exit 1
fi

if [[ "${NOTIFY_ONLY:-false}" == "true" ]]; then
  # إشعار فقط (عند نشر إصدار GitHub): لا APK ولا دفع بيانات، فقط التحقق من البيانات ثم الإشعار.
  echo "Notify-only mode for ${VERSION_NAME} (${VERSION_CODE}): skipping APK upload and metadata push."
else
# ---------- 1) تحديد ملف APK ----------
APK_PATH="${APK_PATH:-}"
if [[ -z "$APK_PATH" ]]; then
  for candidate in "/tmp/thimar-${VERSION_NAME}-release.apk" "/tmp/${APK_NAME}" \
    "packaging/android/app/build/outputs/apk/release/app-release.apk"; do
    if [[ -f "$candidate" ]]; then APK_PATH="$candidate"; break; fi
  done
fi
if [[ -z "$APK_PATH" ]]; then
  APK_PATH="$(find /tmp packaging/android/app/build/outputs -maxdepth 4 -name '*.apk' -size +1M 2>/dev/null | head -1 || true)"
fi
if [[ -z "$APK_PATH" || ! -f "$APK_PATH" ]]; then
  echo "No built APK found to publish" >&2
  exit 1
fi
APK_NAME="$(basename "$APK_PATH")"
echo "Publishing ${VERSION_NAME} (${VERSION_CODE}) from ${APK_PATH}"

DOWNLOAD_URL="https://github.com/${REPO}/releases/download/${TAG}/${APK_NAME}"
APK_SHA="$(sha256sum "$APK_PATH" | cut -d' ' -f1)"
APK_SIZE="$(stat -c%s "$APK_PATH")"

# ---------- 2) تحديث بيانات التحديث ----------
node scripts/patch-android-metadata.mjs \
  --apk "$APK_PATH" \
  --version-name "$VERSION_NAME" \
  --version-code "$VERSION_CODE" \
  --download-url "$DOWNLOAD_URL" \
  --out "$METADATA_FILE"

# حماية دائمة: لا رفع ولا نشر إن كانت الحزمة نفسها لا تطابق رقم الإصدار
# أو بيانات التحديث (كان المنشور يعلن 1.11.17 والحزمة 1.11.12).
node scripts/verify-android-release.mjs \
  --apk "$APK_PATH" \
  --metadata "$METADATA_FILE" \
  --expect-name "$VERSION_NAME" \
  --expect-code "$VERSION_CODE"

# ---------- 3) إصدار GitHub + رفع APK ----------
api() {
  local method="$1" url="$2"; shift 2
  curl -sS -X "$method" "$url" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$@"
}

RELEASE_JSON="$(api GET "https://api.github.com/repos/${REPO}/releases/tags/${TAG}" || echo '{}')"
RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).id||""))}catch{}})')"

if [[ -z "$RELEASE_ID" ]]; then
  NOTES="$(node -e 'const m=require("./public/updates/android.json");const d=m.shortDescription;process.stdout.write(String(typeof d==="string"?d:(d?.ar||d?.en||"")))')"
  BODY="$(TAG="$TAG" VERSION_NAME="$VERSION_NAME" NOTES="$NOTES" node -e 'const {TAG,VERSION_NAME,NOTES}=process.env;process.stdout.write(JSON.stringify({tag_name:TAG,name:`ثمار ${VERSION_NAME}`,body:NOTES||`تحديث ثمار ${VERSION_NAME}`,make_latest:"true",draft:false,prerelease:false}))')"
  RELEASE_JSON="$(api POST "https://api.github.com/repos/${REPO}/releases" -H "Content-Type: application/json" -d "$BODY")"
  RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).id||""))}catch{}})')"
  if [[ -z "$RELEASE_ID" ]]; then
    echo "Could not create or find release ${TAG}: ${RELEASE_JSON}" >&2
    exit 1
  fi
fi

EXISTING_ASSET="$(api GET "https://api.github.com/repos/${REPO}/releases/${RELEASE_ID}/assets?per_page=100" | \
  APK_NAME="$APK_NAME" node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const list=JSON.parse(s);const arr=Array.isArray(list)?list:(list.assets||[]);const found=arr.find(x=>x&&x.name===process.env.APK_NAME);process.stdout.write(found?String(found.id):"")}catch{}})' || true)"
if [[ -n "$EXISTING_ASSET" ]]; then
  api DELETE "https://api.github.com/repos/${REPO}/releases/assets/${EXISTING_ASSET}" >/dev/null || true
fi
UPLOAD_JSON="$(curl -sS -X POST \
  "https://uploads.github.com/repos/${REPO}/releases/${RELEASE_ID}/assets?name=${APK_NAME}" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/vnd.android.package-archive" \
  --data-binary "@${APK_PATH}")"
printf '%s' "$UPLOAD_JSON" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const d=JSON.parse(s||"{}");if(!d.id){console.error("Asset upload failed:",s);process.exit(1)}console.log("Release asset ready:",d.browser_download_url,d.size,"bytes")})'

# ---------- 4) دفع بيانات التحديث (مصدر الإشعار + نسخة التطبيق الاحتياطية) ----------
if [[ "${SKIP_METADATA_PUSH:-}" != "true" ]]; then
  git config user.name "${GIT_AUTHOR_NAME:-thimar-release-bot}" >/dev/null 2>&1 || true
  git config user.email "${GIT_AUTHOR_EMAIL:-release-bot@users.noreply.github.com}" >/dev/null 2>&1 || true
  git add "$METADATA_FILE"
  if git diff --cached --quiet; then
    echo "Metadata file already up to date."
  else
    git commit -q -m "Publish ${VERSION_NAME} (${VERSION_CODE}) update metadata [skip release]"
    git fetch origin main
    git rebase origin/main >/dev/null 2>&1 || { echo "Could not rebase the metadata commit onto main" >&2; exit 1; }
    git push origin HEAD:main
    echo "Metadata pushed to main."
  fi
fi

fi

# ---------- 5) انتظار ظهور البيانات على المصدر المعتمد ----------
echo "Waiting for ${METADATA_URL} to report ${VERSION_NAME}..."
LIVE=""
for attempt in $(seq 1 40); do
  LIVE="$(curl -fsS "${METADATA_URL}?t=$(date +%s)" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const m=JSON.parse(s);process.stdout.write(String(m.versionName||"")+(m.available===true?"":"|unpublished"))}catch{}})')" || LIVE=""
  if [[ "$LIVE" == "$VERSION_NAME" ]]; then
    echo "Metadata is live for ${VERSION_NAME}."
    break
  fi
  echo "Live metadata is ${LIVE:-unknown} (${attempt}/40)..."
  sleep 15
done
if [[ "$LIVE" != "$VERSION_NAME" ]]; then
  echo "Published metadata never reported ${VERSION_NAME}; refusing to notify." >&2
  exit 1
fi

# ---------- 6) إشعار التحديث ----------
# تأكيد أن مصدر البيانات الذي ستقرأه دالة الإشعار (نطاق ثمار الرسمي) يعرض
# الإصدار الجديد فعلًا، فلا يُرسل إشعار قديم أو عن إصدار غير منشور.
echo "Verifying notification metadata ${NOTIFY_METADATA_URL} reports ${VERSION_NAME}..."
NOTIFY_LIVE="$(curl -fsS "${NOTIFY_METADATA_URL}?t=$(date +%s)" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const m=JSON.parse(s);process.stdout.write(String(m.versionName||"")+(m.available===true?"":"|unpublished"))}catch{}})')" || NOTIFY_LIVE=""
if [[ "$NOTIFY_LIVE" != "$VERSION_NAME" ]]; then
  echo "Notification metadata source reports '${NOTIFY_LIVE:-unreachable}', expected ${VERSION_NAME}; refusing to notify with stale metadata." >&2
  exit 1
fi
# قبول المزوّد (FCM) يُسجَّل كما هو؛ وهو ليس دليلًا على وصول الإشعار إلى الأجهزة.
# الرمز المخصّص لـCI: يُرسل في Authorization (Bearer) ويُتحقق منه كـSHA-256 في
# جدول إعدادات الدفع، فلا يعتمد الإشعار على مطابقة السر المشترك.
PUSH_TOKEN="${THIMAR_UPDATE_TOKEN:-${THIMAR_PUSH_SECRET}}"
RESPONSE_FILE=/tmp/thimar-notify-response.json
HTTP_CODE=$(curl -sS -m 120 -o "$RESPONSE_FILE" -w "%{http_code}" -X POST "${FUNCTION_URL}" \
  -H "apikey: ${ANON_KEY}" \
  -H "Authorization: Bearer ${PUSH_TOKEN}" \
  -H "X-Push-Secret: ${THIMAR_PUSH_SECRET}" \
  -H "Content-Type: application/json" \
  -d "{\"metadataUrl\":\"${NOTIFY_METADATA_URL}\"}" || echo "000")

RESPONSE="$(cat "$RESPONSE_FILE" 2>/dev/null || true)"
echo "Notification response: HTTP ${HTTP_CODE} ${RESPONSE}"

if [[ "${HTTP_CODE}" != "200" && "${HTTP_CODE}" != "202" ]]; then
  echo "Notification function rejected the request (HTTP ${HTTP_CODE})." >&2
  exit 1
fi

# Do not treat HTTP 200 alone as success: inspect the reported campaign counts.
python3 - "$RESPONSE" <<'PY'
import json, sys
raw = sys.argv[1] if len(sys.argv) > 1 else ""
try:
    data = json.loads(raw)
except Exception:
    print("Unparseable notification response:", raw, file=sys.stderr)
    sys.exit(1)
if data.get("note") in ("ALREADY_NOTIFIED", "CAMPAIGN_IN_PROGRESS", "NO_TOKENS"):
    print("Notification campaign status:", data.get("note"))
    sys.exit(0)
failed = int(data.get("failed", 0) or 0)
invalid = int(data.get("invalid", 0) or 0)
sent = int(data.get("sent", data.get("accepted", 0)) or 0)
attempted = int(data.get("attempted", 0) or 0)
status = data.get("status")
# الرموز المنتهية (تطبيق محذوف/أعيد تثبيته) تُحذف من القاعدة، ولا تُعد فشلًا
# ما دام قد وصل الإشعار إلى جهاز واحد على الأقل من الأجهزة المؤهلة.
if status == "failed" or (attempted > 0 and sent == 0):
    print("Notification campaign had failures:", json.dumps(data), file=sys.stderr)
    sys.exit(1)
if failed > invalid:
    print("Notification campaign had non-token failures:", json.dumps(data), file=sys.stderr)
    sys.exit(1)
print("Notification campaign accepted:", json.dumps(data))
PY

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### Android update notification"
    echo ""
    echo "- Release: ${TAG} (${VERSION_CODE})"
    echo "- APK: ${APK_SIZE:-not uploaded} bytes, sha256 ${APK_SHA:-n/a}"
    echo "- Provider acceptance HTTP: ${HTTP_CODE}"
    echo "- Response: \`${RESPONSE}\""
    echo "- Device delivery evidence: not available from this workflow (FCM acceptance only)."
  } >> "$GITHUB_STEP_SUMMARY"
fi
