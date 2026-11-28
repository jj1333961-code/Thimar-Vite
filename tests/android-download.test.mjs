import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("native downloader is a non-exported dataSync foreground service", () => {
  const manifest = read("../packaging/android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:name="\.ThimarDownloadService"[\s\S]*?android:exported="false"/);
  assert.match(manifest, /ThimarDownloadService[\s\S]*?foregroundServiceType="dataSync"/);
  assert.ok(manifest.includes("FOREGROUND_SERVICE_DATA_SYNC"));
});

test("downloader resumes with Range, verifies size and SHA-256, and never installs silently", () => {
  const service = read("../packaging/android/app/src/main/java/app/thimar/quran/ThimarDownloadService.java");
  assert.ok(service.includes('setRequestProperty("Range", "bytes=" + existing + "-")'));
  assert.ok(service.includes("MessageDigest.getInstance(\"SHA-256\")"));
  assert.ok(service.includes("if (length != release.size)"));
  assert.ok(service.includes("!release.sha256.equalsIgnoreCase(actual)"));
  assert.equal(service.includes("PackageInstaller"), false);
  assert.equal(service.includes("ACTION_INSTALL_PACKAGE"), false);
  assert.ok(service.includes("Intent.ACTION_VIEW"));
  assert.ok(service.includes("FLAG_GRANT_READ_URI_PERMISSION"));
  assert.ok(service.includes("canRequestPackageInstalls"));
});

test("download notification exposes pause, resume, cancel and install actions", () => {
  const service = read("../packaging/android/app/src/main/java/app/thimar/quran/ThimarDownloadService.java");
  for (const action of ["ACTION_PAUSE", "ACTION_RESUME", "ACTION_CANCEL", "ACTION_INSTALL"]) {
    assert.ok(service.includes(action), `missing ${action}`);
  }
  assert.ok(service.includes("setProgress(100, percent, total <= 0)"));
  assert.ok(service.includes("humanSize(speed)"));
  assert.ok(service.includes("stopForeground(true)"));
});

test("cancelling only removes the downloaded update, never app data", () => {
  const service = read("../packaging/android/app/src/main/java/app/thimar/quran/ThimarDownloadService.java");
  assert.ok(service.includes("deleteQuietly(new File(downloadDir(), name + \".\" + version + \".part\"))"));
  assert.ok(service.includes("deleteQuietly(new File(downloadDir(), name + \".\" + version + \".apk\"))"));
  assert.equal(service.includes("getDataDirectory"), false);
  assert.equal(service.includes("rm -rf"), false);
  assert.equal(service.includes("clearApplicationUserData"), false);
});

test("file provider exposes only the private downloads directory", () => {
  const paths = read("../packaging/android/app/src/main/res/xml/file_paths.xml");
  assert.ok(paths.includes('external-files-path name="thimar_downloads" path="Download/"'));
  assert.equal(paths.includes('path="."'), false);
  assert.equal(paths.includes("external-path"), false);
});
