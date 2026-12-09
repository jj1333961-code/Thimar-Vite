#!/usr/bin/env node
// يحمي منشور التحديث من الحزم القديمة: يقرأ هوية APK الفعلية (aapt2) ويقارنها
// بملف public/updates/android.json قبل أي رفع أو نشر. كان المنشور يعلن
// 1.11.17 (39) بينما الرابط يحمل حزمة 1.11.12 (34)، فيرفض التطبيق التحديث
// برسالة «الحزمة أقدم من النسخة المثبّتة».
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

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

export function findAapt2(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.AAPT2) candidates.push(process.env.AAPT2);
  for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, "/usr/local/lib/android/sdk"]) {
    if (!root) continue;
    const buildTools = path.join(root, "build-tools");
    if (fs.existsSync(buildTools)) {
      for (const version of fs.readdirSync(buildTools).sort().reverse()) {
        candidates.push(path.join(buildTools, version, "aapt2"));
      }
    }
  }
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    return execFileSync("bash", ["-lc", "command -v aapt2"], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

export function readApkIdentity(apkPath, aapt2Path) {
  const aapt2 = aapt2Path || findAapt2();
  if (!aapt2) throw new Error("aapt2 غير موجود — عيّن AAPT2 أو ANDROID_HOME");
  const badging = execFileSync(aapt2, ["dump", "badging", apkPath], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const line = badging.split("\n").find((entry) => entry.startsWith("package:")) || "";
  const pick = (key) => {
    const match = line.match(new RegExp(`${key}='([^']*)'`));
    return match ? match[1] : null;
  };
  return {
    packageName: pick("name"),
    versionCode: Number(pick("versionCode")) || null,
    versionName: pick("versionName"),
  };
}

function fail(message) {
  console.error(`خطأ: ${message}`);
  process.exit(1);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (invokedDirectly) {
  const args = parseArgs(process.argv.slice(2));
  const apkPath = args.apk;
  const metadataPath = args.metadata || "public/updates/android.json";
  const expectedName = args["expect-name"];
  const expectedCode = args["expect-code"] ? Number(args["expect-code"]) : null;

  if (!apkPath) fail("استخدم --apk <path> [--metadata <file>] [--expect-name <name>] [--expect-code <code>]");
  if (!fs.existsSync(apkPath)) fail(`لا يوجد ملف APK: ${apkPath}`);
  if (!fs.existsSync(metadataPath)) fail(`لا يوجد ملف بيانات: ${metadataPath}`);

  const identity = readApkIdentity(apkPath, args.aapt2);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(apkPath)).digest("hex");
  const fileSize = fs.statSync(apkPath).size;
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));

  const problems = [];
  if (identity.packageName !== "app.thimar.quran") problems.push(`اسم الحزمة ${identity.packageName}`);
  if (!Number.isInteger(identity.versionCode) || identity.versionCode < 1) problems.push("رقم الإصدار داخل الحزمة غير صالح");
  if (expectedName && identity.versionName !== expectedName) problems.push(`اسم الإصدار داخل الحزمة ${identity.versionName} بدل ${expectedName}`);
  if (expectedCode && identity.versionCode !== expectedCode) problems.push(`رقم الإصدار داخل الحزمة ${identity.versionCode} بدل ${expectedCode}`);
  if (Number(metadata.versionCode) !== identity.versionCode) problems.push(`بيانات التحديث تعلن ${metadata.versionCode} والحزمة ${identity.versionCode}`);
  if (String(metadata.versionName) !== String(identity.versionName)) problems.push(`بيانات التحديث تعلن ${metadata.versionName} والحزمة ${identity.versionName}`);
  if (Number(metadata.fileSize) !== fileSize) problems.push(`الحجم في البيانات ${metadata.fileSize} والحقيقي ${fileSize}`);
  if (String(metadata.sha256 || "").toLowerCase() !== sha256) problems.push("بصمة SHA-256 في البيانات لا تطابق الحزمة");
  if (metadata.available !== true) problems.push("بيانات التحديث ليست متاحة");
  if (metadata.downloadUrl && !String(metadata.downloadUrl).endsWith(`/${metadata.fileName}`)) problems.push("رابط التنزيل لا ينتهي باسم الملف");

  console.log(`الحزمة: ${identity.packageName} ${identity.versionName} (${identity.versionCode})`);
  console.log(`الحجم: ${fileSize} بايت · SHA-256: ${sha256}`);
  if (problems.length) fail(`البيانات لا تطابق الحزمة:\n - ${problems.join("\n - ")}`);
  console.log("التحقق ناجح: بيانات التحديث تطابق الحزمة تمامًا.");
}
