#!/usr/bin/env node
/**
 * يتحقق أن إصدار Android المدمج يطابق إصدار الويب/المانيفست المنشور، وأن كل
 * أيقونات Android وPWA المطلوبة موجودة بالمقاسات الصحيحة.
 *
 *   node scripts/verify-android-version.mjs
 *   node scripts/verify-android-version.mjs --require-published
 *
 * --require-published يفشل إن كان public/updates/android.json لم يُحدَّث بعد
 * (يُستخدم بعد النشر فقط، لا قبل اختبارات المحاكي).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const gradle = readFileSync(resolve(root, "packaging/android/app/build.gradle"), "utf8");
const versionCode = Number((gradle.match(/versionCode\s+(\d+)/) || [])[1]);
const versionName = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1];
const web = JSON.parse(readFileSync(resolve(root, "public/updates/web-manifest.json"), "utf8"));
const android = JSON.parse(readFileSync(resolve(root, "public/updates/android.json"), "utf8"));
const problems = [];

if (!Number.isFinite(versionCode) || !versionName) problems.push("build.gradle: versionCode/versionName غير صالحين");
if (web.nativeVersionCode !== versionCode || web.nativeVersionName !== versionName) {
  problems.push(
    `مانيفست الويب nativeVersion=${web.nativeVersionName} (${web.nativeVersionCode}) لا يطابق Android ${versionName} (${versionCode})`,
  );
}
if (web.versionName !== versionName || web.versionCode !== versionCode) {
  problems.push(`مانيفست الويب ${web.versionName} (${web.versionCode}) لا يطابق Android ${versionName} (${versionCode})`);
}
if (android.versionCode > versionCode) {
  problems.push(`android.json أحدث من build.gradle: ${android.versionCode} > ${versionCode}`);
}
if (process.argv.includes("--require-published") && (android.versionCode !== versionCode || android.versionName !== versionName)) {
  problems.push(`android.json لم يُنشر بعد: ${android.versionName} (${android.versionCode})`);
}

const icons = [
  ["public/icons/icon-192.png", 192],
  ["public/icons/icon-512.png", 512],
  ["public/icons/maskable-512.png", 512],
  ["public/icons/apple-touch-icon.png", 180],
  ["public/icons/play-store-512.png", 512],
  ["packaging/android/app/src/main/res/mipmap-mdpi/ic_launcher.png", 48],
  ["packaging/android/app/src/main/res/mipmap-hdpi/ic_launcher.png", 72],
  ["packaging/android/app/src/main/res/mipmap-xhdpi/ic_launcher.png", 96],
  ["packaging/android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png", 144],
  ["packaging/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png", 192],
  ["packaging/android/app/src/main/res/mipmap-mdpi/ic_launcher_foreground.png", 108],
  ["packaging/android/app/src/main/res/mipmap-hdpi/ic_launcher_foreground.png", 162],
  ["packaging/android/app/src/main/res/mipmap-xhdpi/ic_launcher_foreground.png", 216],
  ["packaging/android/app/src/main/res/mipmap-xxhdpi/ic_launcher_foreground.png", 324],
  ["packaging/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png", 432],
];
for (const [path, size] of icons) {
  const full = resolve(root, path);
  if (!existsSync(full)) {
    problems.push(`أيقونة مفقودة: ${path}`);
    continue;
  }
  const bytes = readFileSync(full);
  if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) {
    problems.push(`مقاس أيقونة غير صحيح: ${path} (المتوقع ${size}×${size})`);
  }
}
if (!existsSync(resolve(root, "packaging/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml"))) {
  problems.push("Adaptive icon XML مفقود");
}

if (problems.length) {
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log(`✓ Android ${versionName} (${versionCode}) يطابق مانيفست الويب، وكل الأيقونات موجودة بالمقاسات الصحيحة.`);
if (android.versionCode !== versionCode) {
  console.log(`ℹ android.json ما زال ${android.versionName} (${android.versionCode}) — سيُحدَّث عند النشر بعد نجاح الاختبارات.`);
}
