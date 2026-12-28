/**
 * تحميل أصوات القرآن للاستماع دون إنترنت.
 *
 * يُخزَّن كل ملف صوتي في Cache Storage، وتُحفظ قائمة السور المحمّلة لكل قارئ
 * مع أحجامها وروابطها في localStorage حتى تظهر حالة «متصل / غير متصل» في صفحة
 * التحميل، وتعمل إزالة التحميل وإعادة التشغيل دون إنترنت بدقة.
 */

import { showSystemNotification } from "./notify";

export const QURAN_AUDIO_CACHE = "thimar-quran-audio-v1";
const STORAGE_KEY = "thimar.quran.audio.downloads.v2";
const LEGACY_KEY = "thimar.quran.audio.downloads.v1";

export type SurahDownloadInfo = {
  bytes: number;
  urls: string[];
  at: number;
};

export type ReciterDownloadInfo = {
  surahs: number[];
  items: Record<string, SurahDownloadInfo>;
  totalBytes: number;
  lastMs: number;
  updatedAt: number;
};

export type DownloadDetails = Record<string, ReciterDownloadInfo>;

/** توافق مع الشكل القديم: مفتاح القارئ ← أرقام السور. */
export type DownloadMap = Record<string, number[]>;

function emptyReciter(): ReciterDownloadInfo {
  return { surahs: [], items: {}, totalBytes: 0, lastMs: 0, updatedAt: 0 };
}

function normalizeInfo(raw: unknown): ReciterDownloadInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<ReciterDownloadInfo>;
  const items: Record<string, SurahDownloadInfo> = {};
  let totalBytes = 0;
  if (value.items && typeof value.items === "object") {
    for (const [surahKey, entry] of Object.entries(value.items)) {
      const surah = Number(surahKey);
      if (!Number.isInteger(surah) || surah < 1 || surah > 114) continue;
      const info = entry as Partial<SurahDownloadInfo> | null;
      const urls = Array.isArray(info?.urls)
        ? info.urls.filter((url): url is string => typeof url === "string")
        : [];
      const bytes = Number(info?.bytes) || 0;
      items[String(surah)] = { bytes, urls, at: Number(info?.at) || 0 };
      totalBytes += bytes;
    }
  }
  const surahs = Object.keys(items)
    .map((key) => Number(key))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 114)
    .sort((a, b) => a - b);
  if (!surahs.length) return null;
  return {
    surahs,
    items,
    totalBytes,
    lastMs: Number(value.lastMs) || 0,
    updatedAt: Number(value.updatedAt) || 0,
  };
}

function loadLegacy(): DownloadDetails {
  const result: DownloadDetails = {};
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as DownloadMap;
    if (!parsed || typeof parsed !== "object") return result;
    for (const [key, list] of Object.entries(parsed)) {
      if (!Array.isArray(list)) continue;
      const info = emptyReciter();
      for (const n of list) {
        if (!Number.isInteger(n) || n < 1 || n > 114) continue;
        info.items[String(n)] = { bytes: 0, urls: [], at: 0 };
      }
      info.surahs = Object.keys(info.items).map(Number).sort((a, b) => a - b);
      if (info.surahs.length) result[key] = info;
    }
  } catch {
    /* التخزين غير متاح */
  }
  return result;
}

export function loadDownloads(): DownloadDetails {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return loadLegacy();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const clean: DownloadDetails = {};
    for (const [key, value] of Object.entries(parsed)) {
      const info = normalizeInfo(value);
      if (info) clean[key] = info;
    }
    return clean;
  } catch {
    return {};
  }
}

function saveDownloads(map: DownloadDetails): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* التخزين غير متاح */
  }
}

export function downloadedSurahs(reciterKey: string): number[] {
  return loadDownloads()[reciterKey]?.surahs ?? [];
}

export function downloadedBytes(reciterKey: string): number {
  return loadDownloads()[reciterKey]?.totalBytes ?? 0;
}

export function reciterDownloadInfo(reciterKey: string): ReciterDownloadInfo | null {
  return loadDownloads()[reciterKey] ?? null;
}

export function isReciterConnected(reciterKey: string): boolean {
  return downloadedSurahs(reciterKey).length > 0;
}

function saveSurahInfo(
  reciterKey: string,
  surah: number,
  info: SurahDownloadInfo,
  elapsedMs?: number,
): void {
  const map = loadDownloads();
  const reciter = map[reciterKey] ?? emptyReciter();
  reciter.items[String(surah)] = info;
  reciter.surahs = Object.keys(reciter.items)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 114)
    .sort((a, b) => a - b);
  reciter.totalBytes = Object.values(reciter.items).reduce((sum, item) => sum + (item.bytes || 0), 0);
  reciter.updatedAt = Date.now();
  if (typeof elapsedMs === "number" && Number.isFinite(elapsedMs)) reciter.lastMs = Math.max(0, elapsedMs);
  map[reciterKey] = reciter;
  saveDownloads(map);
}

/* ---------------- روابط الصوت المخزّنة ---------------- */

const objectUrls = new Map<string, string>();

function revokeUrl(url: string): void {
  const objectUrl = objectUrls.get(url);
  if (!objectUrl) return;
  try {
    URL.revokeObjectURL(objectUrl);
  } catch {
    /* ignore */
  }
  objectUrls.delete(url);
}

/** يعيد رابط blob للملف الصوتي إن كان محمّلًا محليًا، أو null إن لم يكن. */
export async function getCachedAudioSrc(url: string): Promise<string | null> {
  if (typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(QURAN_AUDIO_CACHE);
    const cached = await cache.match(url);
    if (!cached) return null;
    const existing = objectUrls.get(url);
    if (existing) return existing;
    const blob = await cached.blob();
    const objectUrl = URL.createObjectURL(blob);
    objectUrls.set(url, objectUrl);
    return objectUrl;
  } catch {
    return null;
  }
}

/** يعيد رابط التشغيل المحلي إن وُجد، وإلا الرابط الأصلي. */
export async function resolveAudioSrc(url: string): Promise<{ src: string; cached: boolean }> {
  const cached = await getCachedAudioSrc(url);
  return cached ? { src: cached, cached: true } : { src: url, cached: false };
}

export async function hasCachedAudio(url: string): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(QURAN_AUDIO_CACHE);
    return Boolean(await cache.match(url));
  } catch {
    return false;
  }
}

async function deleteUrls(urls: string[]): Promise<void> {
  try {
    if (typeof caches !== "undefined") {
      const cache = await caches.open(QURAN_AUDIO_CACHE);
      await Promise.all(urls.map((url) => cache.delete(url).catch(() => false)));
    }
  } catch {
    /* ignore */
  }
  urls.forEach(revokeUrl);
}

/* ---------------- تنزيل ملفات سورة ---------------- */

export type SurahProgress = {
  loaded: number;
  total: number;
  filesDone: number;
  filesTotal: number;
};

export type CacheResult = { ok: boolean; bytes: number; aborted?: boolean };

export type DownloadErrorCode = "quota" | "network" | "http" | "unknown";

class HttpDownloadError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpDownloadError";
    this.status = status;
  }
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: string; code?: number; message?: string };
  return (
    value.name === "QuotaExceededError" ||
    value.name === "QUOTA_EXCEEDED_ERR" ||
    value.code === 22 ||
    /quota/i.test(value.message ?? "")
  );
}

/** يصنّف خطأ التحميل: امتلاء التخزين المؤقت، أو HTTP، أو انقطاع الشبكة. */
export function classifyDownloadError(error: unknown): DownloadErrorCode {
  if (isQuotaError(error)) return "quota";
  if (error instanceof HttpDownloadError) return "http";
  return "network";
}

/**
 * ينزّل ملفات صوتية لسورة واحدة ويخزّنها في الكاش. يعيد استخدام الملفات
 * الموجودة مسبقًا ولا ينزّلها مرة أخرى.
 */
/** المساحة المتبقية في تخزين المتصفح (بايت)، أو null إن لم تتوفر المعلومة. */
async function remainingStorageBytes(): Promise<number | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate || typeof estimate.quota !== "number" || typeof estimate.usage !== "number") return null;
    return Math.max(0, estimate.quota - estimate.usage);
  } catch {
    return null;
  }
}

/**
 * فحص مبكر للمساحة قبل تنزيل ملف سورة كبيرة: يمنع تنزيل مئات الميجابايت ثم
 * الفشل عند الحفظ. ملفات الآيات الصغيرة تكتفي بالحد الأدنى فقط.
 */
async function assertStorageRoom(urls: string[], signal?: AbortSignal): Promise<void> {
  const remaining = await remainingStorageBytes();
  if (remaining === null) return;
  const safety = 2 * 1024 * 1024;
  if (remaining < safety) {
    throw new DOMException("Storage quota exceeded", "QuotaExceededError");
  }
  if (urls.length !== 1) return;
  try {
    const head = await fetch(urls[0], { method: "HEAD", mode: "cors", signal });
    if (!head.ok) return;
    const length = Number(head.headers.get("content-length") || 0) || 0;
    if (length > 0 && remaining < length + safety) {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    }
  } catch (error) {
    if (isQuotaError(error)) throw error;
    /* HEAD غير مدعوم أو تعذّر: نكمل التنزيل العادي وسيظهر الخطأ عند الحفظ. */
  }
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const RETRY_DELAYS_MS = [450, 1200, 2400];

export async function cacheSurahFiles(
  reciterKey: string,
  surah: number,
  urls: string[],
  onProgress?: (progress: SurahProgress) => void,
  signal?: AbortSignal,
): Promise<CacheResult> {
  if (!urls.length || typeof caches === "undefined") return { ok: false, bytes: 0 };
  const cache = await caches.open(QURAN_AUDIO_CACHE);
  const sizes: number[] = [];
  const missing: string[] = [];
  let cachedBytes = 0;

  for (const url of urls) {
    const existing = await cache.match(url).catch(() => null);
    if (existing) {
      const blob = await existing.blob();
      sizes.push(blob.size);
      cachedBytes += blob.size;
    } else {
      missing.push(url);
    }
  }

  let doneFiles = urls.length - missing.length;
  let loadedMissing = 0;
  let knownTotalMissing = 0;
  if (missing.length) await assertStorageRoom(missing, signal);
  const report = (pendingBytes = 0) => {
    onProgress?.({
      loaded: cachedBytes + loadedMissing + pendingBytes,
      total: cachedBytes + knownTotalMissing,
      filesDone: doneFiles,
      filesTotal: urls.length,
    });
  };
  report();

  for (const url of missing) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    let blob: Blob | null = null;
    let contentType = "audio/mpeg";
    let fileHeaderLen = 0;
    let lastError: unknown = null;

    /* إعادة المحاولة عند انقطاع الشبكة أو خطأ خادم مؤقت: بعض الملفات الكبيرة
       تحتاج أكثر من محاولة على الشبكات المتقطعة. */
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      let fileLoaded = 0;
      try {
        const response = await fetch(url, { mode: "cors", signal });
        if (!response.ok) throw new HttpDownloadError(response.status);
        const headerLen = Number(response.headers.get("content-length") || 0) || 0;
        if (headerLen > 0 && headerLen !== fileHeaderLen) {
          knownTotalMissing += headerLen - fileHeaderLen;
          fileHeaderLen = headerLen;
        }
        report(fileLoaded);

        if (response.body && typeof response.body.getReader === "function") {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          while (true) {
            if (signal?.aborted) {
              try {
                await reader.cancel();
              } catch {
                /* ignore */
              }
              throw new DOMException("Aborted", "AbortError");
            }
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              fileLoaded += value.length;
              report(fileLoaded);
            }
          }
          blob = new Blob(chunks as BlobPart[]);
        } else {
          blob = await response.blob();
          fileLoaded = blob.size;
          report(fileLoaded);
        }
        /* الملف المقطوع (أقل من الحجم المعلن) يُعتبر فشلًا ليعاد تنزيله. */
        if (fileHeaderLen > 0 && blob.size + 1024 < fileHeaderLen) {
          throw new Error("incomplete download");
        }
        if (!blob.size) throw new Error("empty audio file");
        contentType = response.headers.get("content-type") || "audio/mpeg";
        lastError = null;
        break;
      } catch (error) {
        const aborted = signal?.aborted || (error instanceof DOMException && error.name === "AbortError");
        if (aborted) throw new DOMException("Aborted", "AbortError");
        lastError = error;
        const status = error instanceof HttpDownloadError ? error.status : 0;
        const retryable = status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
        if (!retryable || attempt >= RETRY_DELAYS_MS.length) break;
        await waitForRetry(RETRY_DELAYS_MS[attempt], signal);
      }
    }

    if (!blob) throw lastError ?? new Error("download failed");
    loadedMissing += blob.size;
    if (!fileHeaderLen) knownTotalMissing += blob.size;
    report();

    const stored = new Response(blob, {
      status: 200,
      headers: { "Content-Type": contentType, "Content-Length": String(blob.size) },
    });
    await cache.put(url, stored);
    sizes.push(blob.size);
    doneFiles += 1;
    report();
  }

  const bytes = sizes.reduce((sum, value) => sum + value, 0);
  saveSurahInfo(reciterKey, surah, { bytes, urls, at: Date.now() });
  onProgress?.({ loaded: bytes, total: bytes, filesDone: urls.length, filesTotal: urls.length });
  return { ok: true, bytes };
}

/* ---------------- إدارة التحميل النشط والإشعارات ---------------- */

export type ActiveDownload = {
  key: string;
  name: string;
  mode: "surah" | "all";
  currentSurah: number;
  doneSurahs: number;
  totalSurahs: number;
  loadedBytes: number;
  totalBytes: number;
  filesDone: number;
  filesTotal: number;
  startedAt: number;
};

const activeDownloads = new Map<string, ActiveDownload>();
const activeControllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const lastNotifyAt = new Map<string, number>();

function emitActive(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeActiveDownloads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getActiveDownloads(): ActiveDownload[] {
  return [...activeDownloads.values()];
}

export function isDownloading(key: string): boolean {
  return activeDownloads.has(key);
}

export function cancelDownload(key: string): void {
  activeControllers.get(key)?.abort();
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}:${String(m % 60).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function downloadPercent(download: {
  loadedBytes: number;
  totalBytes: number;
  filesDone: number;
  filesTotal: number;
  doneSurahs: number;
  totalSurahs: number;
}): number {
  if (download.totalBytes > 0) {
    return Math.min(100, Math.max(0, Math.round((download.loadedBytes / download.totalBytes) * 100)));
  }
  if (download.filesTotal > 0) {
    return Math.min(100, Math.max(0, Math.round((download.filesDone / download.filesTotal) * 100)));
  }
  if (download.totalSurahs > 0) {
    return Math.min(100, Math.max(0, Math.round((download.doneSurahs / download.totalSurahs) * 100)));
  }
  return 0;
}

export function formatDownloadTime(ms: number): string {
  return formatElapsed(ms);
}

export function formatDownloadSize(bytes: number): string {
  return formatSize(bytes);
}

/**
 * تقدم التحميل يُعرض داخل واجهة التطبيق فقط (شريط التقدم وبطاقة القارئ).
 * لا نُصدر إشعار نظام عند كل تحديث: كان ذلك يُرسل إشعارًا كل ~1.1 ثانية ويُصدر
 * صوت تنبيه متكرر. يبقى إشعار واحد عند الانتهاء أو الفشل أو الإلغاء.
 */
function notifyProgress(download: ActiveDownload, force = false): void {
  void download;
  void force;
}

function updateActive(key: string, patch: Partial<ActiveDownload>, forceNotify = false): void {
  const current = activeDownloads.get(key);
  if (!current) return;
  const next = { ...current, ...patch };
  activeDownloads.set(key, next);
  emitActive();
  notifyProgress(next, forceNotify);
}

function cleanupPartial(urls: string[], alreadyHad: Set<string>): Promise<void> {
  return deleteUrls(urls.filter((url) => !alreadyHad.has(url)));
}

async function existingUrlsOf(reciterKey: string, surah: number): Promise<Set<string>> {
  const info = loadDownloads()[reciterKey]?.items[String(surah)];
  return new Set(info?.urls ?? []);
}

export type DownloadOutcome = {
  ok: boolean;
  failed: number;
  failedSurahs: number[];
  cancelled: boolean;
  error?: string;
  reason?: DownloadErrorCode;
};

/** ينزّل سورة واحدة لقارئ معيّن. */
export async function startSurahDownload(
  key: string,
  name: string,
  surah: number,
  urls: string[],
): Promise<DownloadOutcome> {
  if (activeDownloads.has(key)) return { ok: false, failed: 0, failedSurahs: [], cancelled: false, error: "busy" };
  const controller = new AbortController();
  activeControllers.set(key, controller);
  const startedAt = Date.now();
  const existingSurahs = downloadedSurahs(key).length;
  activeDownloads.set(key, {
    key,
    name,
    mode: "surah",
    currentSurah: surah,
    doneSurahs: existingSurahs,
    totalSurahs: 114,
    loadedBytes: 0,
    totalBytes: 0,
    filesDone: 0,
    filesTotal: urls.length,
    startedAt,
  });
  emitActive();
  notifyProgress(activeDownloads.get(key)!, true);
  const before = await existingUrlsOf(key, surah);
  try {
    const result = await cacheSurahFiles(
      key,
      surah,
      urls,
      (progress) => {
        updateActive(key, {
          loadedBytes: progress.loaded,
          totalBytes: Math.max(progress.total, progress.loaded),
          filesDone: progress.filesDone,
          filesTotal: progress.filesTotal,
        });
      },
      controller.signal,
    );
    const elapsed = Date.now() - startedAt;
    const info = loadDownloads()[key]?.items[String(surah)];
    if (info) saveSurahInfo(key, surah, info, elapsed);
    const active = activeDownloads.get(key);
    if (active) {
      const sizeLine = `${formatSize(result.bytes)} · الوقت ${formatElapsed(elapsed)} · 100%`;
      void showSystemNotification("اكتمل التحميل", `${name} — ${sizeLine}`, { tag: `dl-${key}` });
    }
    activeDownloads.delete(key);
    emitActive();
    return { ok: true, failed: 0, failedSurahs: [], cancelled: false };
  } catch (error) {
    await cleanupPartial(urls, before);
    const aborted = error instanceof DOMException && error.name === "AbortError";
    const reason = aborted ? undefined : classifyDownloadError(error);
    if (!aborted) {
      const notificationBody = reason === "quota"
        ? `امتلأ التخزين المؤقت على الجهاز. احذف بعض التحميلات ثم أعد المحاولة.`
        : `تعذّر تحميل الصوت بصوت ${name}. تحقّق من الاتصال.`;
      void showSystemNotification(reason === "quota" ? "التخزين المؤقت ممتلئ" : "تعذّر التحميل", notificationBody, {
        tag: `dl-${key}`,
      });
    }
    activeDownloads.delete(key);
    emitActive();
    return {
      ok: false,
      failed: 1,
      failedSurahs: aborted ? [] : [surah],
      cancelled: aborted,
      error: aborted ? undefined : reason,
      reason,
    };
  } finally {
    activeControllers.delete(key);
  }
}

/** ينزّل عدة سور (القرآن كاملًا أو السور الناقصة) لقارئ معيّن. */
export async function startMultiSurahDownload(
  key: string,
  name: string,
  surahs: number[],
  urlsFor: (surah: number) => string[],
  mode: "all" | "surah" = "all",
): Promise<DownloadOutcome> {
  if (activeDownloads.has(key)) return { ok: false, failed: 0, failedSurahs: [], cancelled: false, error: "busy" };
  const pending = [...new Set(surahs)].filter((n) => n >= 1 && n <= 114);
  const already = new Set(downloadedSurahs(key));
  const targets = pending.filter((n) => !already.has(n));
  if (!targets.length) return { ok: true, failed: 0, failedSurahs: [], cancelled: false };
  const controller = new AbortController();
  activeControllers.set(key, controller);
  const startedAt = Date.now();
  activeDownloads.set(key, {
    key,
    name,
    mode,
    currentSurah: targets[0],
    doneSurahs: 0,
    totalSurahs: targets.length,
    loadedBytes: 0,
    totalBytes: 0,
    filesDone: 0,
    filesTotal: 0,
    startedAt,
  });
  emitActive();
  notifyProgress(activeDownloads.get(key)!, true);
  let done = 0;
  let failed = 0;
  let baseLoaded = 0;
  let baseTotal = 0;
  let cancelled = false;
  const failedSurahs: number[] = [];
  let failureReason: DownloadErrorCode | undefined;

  for (let targetIndex = 0; targetIndex < targets.length; targetIndex += 1) {
    const surah = targets[targetIndex];
    if (controller.signal.aborted) {
      cancelled = true;
      break;
    }
    const urls = urlsFor(surah);
    const before = await existingUrlsOf(key, surah);
    updateActive(key, {
      currentSurah: surah,
      filesDone: 0,
      filesTotal: urls.length,
      loadedBytes: baseLoaded,
      totalBytes: baseTotal,
    }, true);
    try {
      const result = await cacheSurahFiles(
        key,
        surah,
        urls,
        (progress) => {
          updateActive(key, {
            loadedBytes: baseLoaded + progress.loaded,
            totalBytes: baseTotal + Math.max(progress.total, progress.loaded),
            filesDone: progress.filesDone,
            filesTotal: progress.filesTotal,
          });
        },
        controller.signal,
      );
      done += 1;
      baseLoaded += result.bytes;
      baseTotal = Math.max(baseLoaded, baseTotal + (result.bytes || 0));
      updateActive(key, {
        doneSurahs: done,
        loadedBytes: baseLoaded,
        totalBytes: baseTotal,
        filesDone: urls.length,
        filesTotal: urls.length,
      });
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError";
      await cleanupPartial(urls, before);
      if (aborted) {
        cancelled = true;
        break;
      }
      const reason = classifyDownloadError(error);
      failedSurahs.push(surah);
      failed += 1;
      /* امتلاء التخزين المؤقت لا يُصلحه تكرار المحاولة: نتوقف فورًا ونسجّل الباقي
         ضمن السور الناقصة حتى يعيد المستخدم المحاولة بعد إفراغ مساحة. */
      if (reason === "quota") {
        failureReason = "quota";
        for (let rest = targetIndex + 1; rest < targets.length; rest += 1) {
          failedSurahs.push(targets[rest]);
        }
        failed = failedSurahs.length;
        updateActive(key, { doneSurahs: done + failed });
        break;
      }
      if (!failureReason || failureReason === "unknown" || (failureReason === "network" && reason === "http")) {
        failureReason = reason;
      }
      updateActive(key, { doneSurahs: done + failed });
    }
  }

  const elapsed = Date.now() - startedAt;
  if (done > 0) {
    const map = loadDownloads();
    const reciter = map[key];
    if (reciter) {
      reciter.lastMs = elapsed;
      reciter.updatedAt = Date.now();
      map[key] = reciter;
      saveDownloads(map);
    }
  }
  const active = activeDownloads.get(key);
  if (active) {
    if (cancelled) {
      void showSystemNotification("أُلغي التحميل", `أُلغي تحميل ${name} بعد ${done} سورة.`, { tag: `dl-${key}` });
    } else if (failed === 0) {
      void showSystemNotification(
        "اكتمل التحميل",
        `${name} — ${done} سورة · ${formatSize(active.loadedBytes)} · الوقت ${formatElapsed(elapsed)} · 100%`,
        { tag: `dl-${key}` },
      );
    } else if (failureReason === "quota") {
      void showSystemNotification(
        "توقف التحميل: التخزين ممتلئ",
        `${name} — تم تحميل ${done} سورة، وتعذّر ${failed} سورة. احذف بعض التحميلات ثم أعد المحاولة.`,
        { tag: `dl-${key}` },
      );
    } else {
      void showSystemNotification(
        "اكتمل التحميل جزئيًا",
        `${name} — تعذّر ${failed} سورة. تم تحميل ${done} سورة (${formatSize(active.loadedBytes)}).`,
        { tag: `dl-${key}` },
      );
    }
  }
  activeDownloads.delete(key);
  emitActive();
  activeControllers.delete(key);
  return { ok: failed === 0 && !cancelled, failed, failedSurahs, cancelled, reason: failureReason };
}

/* ---------------- الحذف ---------------- */

export async function removeReciterAudio(reciterKey: string): Promise<void> {
  cancelDownload(reciterKey);
  const map = loadDownloads();
  const info = map[reciterKey];
  if (info) {
    const urls: string[] = [];
    for (const item of Object.values(info.items)) urls.push(...item.urls);
    await deleteUrls(urls);
    delete map[reciterKey];
    saveDownloads(map);
  }
  lastNotifyAt.delete(reciterKey);
}

/** يحذف سورة محدّدة من الكاش والسجل. */
export async function removeSurahAudio(reciterKey: string, surah: number): Promise<void> {
  const map = loadDownloads();
  const info = map[reciterKey];
  if (!info) return;
  const item = info.items[String(surah)];
  if (item) await deleteUrls(item.urls);
  delete info.items[String(surah)];
  info.surahs = Object.keys(info.items).map(Number).sort((a, b) => a - b);
  info.totalBytes = Object.values(info.items).reduce((sum, entry) => sum + (entry.bytes || 0), 0);
  info.updatedAt = Date.now();
  if (info.surahs.length) {
    map[reciterKey] = info;
  } else {
    delete map[reciterKey];
  }
  saveDownloads(map);
}

/** يحذف سورًا محدّدة (وليس القارئ كاملًا) من الكاش والسجل. */
export async function removeSurahsAudio(reciterKey: string, surahs: number[]): Promise<void> {
  for (const surah of surahs) await removeSurahAudio(reciterKey, surah);
}
