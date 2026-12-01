#!/usr/bin/env node
// يملأ بيانات التحديث المنشورة (public/updates/android.json) من ملف APK المبني:
// الاسم والإصدار والبصمة والحجم ورابط التنزيل، ويضيف الإصدار إلى السجل.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    args[key] = next && !next.startsWith("--") ? argv[++i] : "true";
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const apkPath = args.apk;
const versionName = args["version-name"];
const versionCode = Number(args["version-code"] || 0);
const downloadUrl = args["download-url"];
const outPath = args.out || "public/updates/android.json";

if (!apkPath || !versionName || !versionCode || !downloadUrl) {
  console.error("Usage: patch-android-metadata.mjs --apk <path> --version-name <name> --version-code <code> --download-url <url> [--out <file>]");
  process.exit(1);
}

const apk = fs.readFileSync(apkPath);
const sha256 = crypto.createHash("sha256").update(apk).digest("hex");
const fileSize = apk.length;
const today = new Date().toISOString().slice(0, 10);

const metadata = JSON.parse(fs.readFileSync(outPath, "utf8"));
metadata.platform = "android";
metadata.packageName = metadata.packageName || "app.thimar.quran";
metadata.versionName = versionName;
metadata.versionCode = versionCode;
metadata.resourceVersionName = versionName;
metadata.resourceVersionCode = versionCode;
metadata.available = true;
metadata.apkRequired = true;
metadata.assetOnly = false;
metadata.releaseDate = today;
metadata.publishedAt = today;
metadata.fileName = path.basename(apkPath);
metadata.fileSize = fileSize;
metadata.sha256 = sha256;
metadata.downloadUrl = downloadUrl;

const history = Array.isArray(metadata.versionHistory) ? metadata.versionHistory : [];
metadata.versionHistory = [
  ...history.filter((entry) => Number(entry?.versionCode) !== versionCode),
  { versionName, versionCode },
].sort((a, b) => Number(a.versionCode) - Number(b.versionCode));

fs.writeFileSync(outPath, `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`Patched ${outPath}: ${versionName} (${versionCode}), ${fileSize} bytes, sha256=${sha256}`);
