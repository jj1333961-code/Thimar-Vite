set -euo pipefail
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | sed -n 's/^password=//p' | head -1)
[ -n "$TOKEN" ] || { echo "NO_TOKEN"; exit 1; }
REPO=jj1333961-code/Thimar-Vite
APK=packaging/android/app/build/outputs/apk/release/app-release.apk
api() { curl -sS -X "$1" "$2" -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" "${@:3}"; }
REL=$(api GET "https://api.github.com/repos/$REPO/releases/tags/v1.11.17")
ID=$(printf '%s' "$REL" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{console.log(JSON.parse(s).id||"")}catch{console.log("")}})')
[ -n "$ID" ] || { echo "NO_RELEASE"; exit 1; }
echo "release_id=$ID"
ASSET=$(api GET "https://api.github.com/repos/$REPO/releases/$ID/assets?per_page=100")
AID=$(printf '%s' "$ASSET" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const l=JSON.parse(s);const a=(Array.isArray(l)?l:l.assets||[]).find(x=>x.name==="app-release.apk");console.log(a?a.id:"")}catch{console.log("")}})')
if [ -n "$AID" ]; then echo "deleting old asset $AID"; api DELETE "https://api.github.com/repos/$REPO/releases/assets/$AID" -o /dev/null -w "delete_http=%{http_code}\n"; fi
echo "uploading $(stat -c%s "$APK") bytes..."
curl -sS -X POST "https://uploads.github.com/repos/$REPO/releases/$ID/assets?name=app-release.apk" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/vnd.android.package-archive" \
  --data-binary "@$APK" -o .tmp/upload-result.json -w "upload_http=%{http_code}\n"
node -e 'const d=require("./.tmp/upload-result.json");console.log("asset",d.name,d.size,d.digest,d.state)'
