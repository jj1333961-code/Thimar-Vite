import { useEffect, useRef, useState } from "react";
import { getInstalledVersionCode } from "../lib/nativePush";
import { playNotificationSound } from "../lib/sound";

function NotesList({ label, items }: { label: string; items?: string[] }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <section className="release-notes-section">
      <h4>{label}</h4>
      <ul>
        {items.map((item, index) => (
          <li key={`${index}-${item}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function ReleaseNotesBody({ notes }: { notes?: NotesSection }) {
  if (!notes) return null;
  return (
    <>
      <NotesList label="الميزات الجديدة" items={notes.features} />
      <NotesList label="التحسينات" items={notes.improvements} />
      <NotesList label="الإصلاحات" items={notes.bugFixes} />
      <NotesList label="تحديثات الأمان" items={notes.securityUpdates} />
    </>
  );
}

/** يجمع ملاحظات كل الإصدارات بين إصدار المستخدم والأحدث في قوائم موحّدة. */
function mergeReleaseNotes(entries: ReleaseNoteEntry[]): NotesSection {
  const merged: NotesSection = {
    features: [],
    improvements: [],
    bugFixes: [],
    securityUpdates: [],
  };
  const seen = new Set<string>();
  const keys = ["features", "improvements", "bugFixes", "securityUpdates"] as const;
  for (const entry of entries) {
    const notes = entry.releaseNotes?.ar || entry.releaseNotes?.en;
    if (!notes) continue;
    for (const key of keys) {
      const items = notes[key];
      if (!Array.isArray(items)) continue;
      const target = merged[key] as string[];
      for (const item of items) {
        const text = String(item).trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        target.push(text);
      }
    }
  }
  return merged;
}

/** اسم الإصدار المثبّت حاليًا لعرض «من → إلى». */
function installedVersionLabel(meta: AndroidMetadata | null): string {
  try {
    const native = (window as any).ThimarNative;
    const raw = typeof native?.appVersion === "function" ? String(native.appVersion() || "") : "";
    if (raw.trim()) return raw.trim();
  } catch {
    /* ignore */
  }
  const code = getInstalledVersionCode();
  if (code === null) return "غير معروف";
  const entry = (meta?.versionHistory || []).find((item) => Number(item?.versionCode) === code);
  return entry?.versionName || String(code);
}

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)} س ${minutes % 60} د`;
  if (minutes > 0) return `${minutes} د ${rest} ث`;
  return `${Math.max(1, rest)} ث`;
}

export const ANDROID_UPDATE_METADATA_URL =
  (import.meta as any).env?.VITE_UPDATE_METADATA_URL || "/updates/android.json";
export const IOS_UPDATE_METADATA_URL =
  (import.meta as any).env?.VITE_IOS_UPDATE_METADATA_URL || "/updates/ios.json";
const METADATA_URL = ANDROID_UPDATE_METADATA_URL;
const RELEASE_NOTES_URL =
  (import.meta as any).env?.VITE_RELEASE_NOTES_URL || "/updates/release-notes.json";

/**
 * العنوان المطلق لبيانات التحديث. الجسر الأصلي (ThimarUpdater) لا يقبل إلا
 * مسار /updates/android.json على نطاق ثمار الرسمي، وكان تمرير المسار النسبي
 * يجعل كل محاولة تحديث تُرفض برسالة «مصدر بيانات التحديث غير موثوق».
 */
export function androidMetadataUrl(): string {
  try {
    return new URL(METADATA_URL, window.location.origin).href;
  } catch {
    return METADATA_URL;
  }
}

type Platform = "ios" | "android" | "electron" | "web";

type AndroidMetadata = {
  platform?: string;
  packageName?: string;
  versionName?: string;
  versionCode?: number;
  available?: boolean;
  downloadUrl?: string;
  assetOnly?: boolean;
  apkRequired?: boolean;
  fileName?: string;
  fileSize?: number;
  sha256?: string;
  resourceVersionCode?: number;
  resourceSize?: number;
  releaseNotes?: { ar?: NotesSection; en?: NotesSection };
  shortDescription?: { ar?: string; en?: string } | string;
  versionHistory?: { versionName?: string; versionCode?: number }[];
};

type IOSMetadata = {
  available?: boolean;
  url?: string;
};

type NotesSection = {
  features?: string[];
  improvements?: string[];
  bugFixes?: string[];
  securityUpdates?: string[];
  [key: string]: unknown;
};

type ReleaseNoteEntry = {
  versionName?: string;
  versionCode?: number;
  releaseDate?: string;
  shortDescription?: { ar?: string; en?: string } | string;
  releaseNotes?: { ar?: NotesSection; en?: NotesSection };
};

/** إصدار موارد الويب المثبت حالياً (0 إن لم يُثبّت تحديث موارد بعد). */
/**
 * مصدر احتياطي لبيانات التحديث: نسخة المستودع العامة، تُحدَّث تلقائيًا مع كل إصدار.
 * يمنع ظهور «تعذر التحقق من وجود تحديث» إذا لم يكن مسار /updates منشورًا على الموقع.
 */
export const ANDROID_UPDATE_METADATA_FALLBACK_URL =
  (import.meta as any).env?.VITE_UPDATE_METADATA_FALLBACK_URL ||
  "https://raw.githubusercontent.com/jj1333961-code/Thimar-Vite/main/public/updates/android.json";

/** يقرأ بيانات تحديث أندرويد من الموقع، ويعود إلى النسخة الاحتياطية عند فشل المصدر الأول. */
export async function fetchAndroidMetadata(): Promise<AndroidMetadata> {
  const targets = [METADATA_URL, ANDROID_UPDATE_METADATA_FALLBACK_URL];
  let lastError: Error = new Error("metadata");
  for (const target of targets) {
    try {
      const response = await fetch(target, { cache: "no-store" });
      if (!response.ok) {
        lastError = new Error(`metadata HTTP ${response.status}`);
        continue;
      }
      const metadata = (await response.json()) as AndroidMetadata;
      if (Number(metadata?.versionCode) > 0) return metadata;
      lastError = new Error("invalid metadata");
    } catch (error) {
      lastError = error instanceof Error ? error : lastError;
    }
  }
  throw lastError;
}

export function installedResourceVersion(): number | null {
  try {
    const updater = (window as any).ThimarAssetUpdater;
    if (!updater || typeof updater.getInstalledVersion !== "function") return null;
    const raw = String(updater.getInstalledVersion() || "");
    const match = raw.match(/\((\d+)\)\s*$/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** Reject incomplete, stale, or off-site APK metadata before starting a native update. */
function isValidAndroidRelease(meta: AndroidMetadata | null | undefined): meta is AndroidMetadata {
  if (!meta || meta.available !== true || meta.packageName !== "app.thimar.quran") return false;
  if (!Number.isSafeInteger(meta.versionCode) || Number(meta.versionCode) < 1) return false;
  if (typeof meta.versionName !== "string" || !meta.versionName.trim()) return false;
  const assetOnly = meta.assetOnly === true || meta.apkRequired === false;
  if (assetOnly) {
    // تحديث موارد فقط: لا يوجد APK ولا حاجة إلى حجم/بصمة/رابط تنزيل.
    return Number.isSafeInteger(meta.resourceVersionCode ?? meta.versionCode);
  }
  if (typeof meta.fileName !== "string" || !/^[a-zA-Z0-9._-]+\.apk$/i.test(meta.fileName)) return false;
  if (!Number.isSafeInteger(meta.fileSize) || Number(meta.fileSize) < 1024 * 1024) return false;
  if (typeof meta.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(meta.sha256)) return false;
  if (typeof meta.downloadUrl !== "string") return false;
  try {
    const url = new URL(meta.downloadUrl);
    if (url.protocol !== "https:") return false;
    const lastSegment = url.pathname.split("/").pop();
    if (lastSegment !== meta.fileName) return false;
    // APKs are published as GitHub release assets (too large for the site).
    const allowedHost =
      url.hostname === "thimar.freebuff.page" ||
      url.hostname === "github.com" ||
      url.hostname.endsWith(".github.com");
    return allowedHost;
  } catch {
    return false;
  }
}

export function detectPlatform(): Platform {
  const ua = (typeof navigator !== "undefined" ? navigator.userAgent : "").toLowerCase();
  const w = typeof window !== "undefined" ? (window as any) : {};
  if (w.electron || w.electronAPI) return "electron";

  // User-agent identifies the operating system, not an installed native app.
  // Only the native bridge marks this runtime as an updatable Android/iOS app.
  const nativeBridge = w.ThimarNative;
  let updaterBridge = w.ThimarUpdater;
  if (typeof updaterBridge === "function") {
    try {
      updaterBridge = updaterBridge();
    } catch {
      updaterBridge = null;
    }
  }
  const hasNativeBridge = Boolean(
    nativeBridge ||
    (updaterBridge &&
      (typeof updaterBridge.downloadUpdate === "function" ||
        typeof updaterBridge.getInstalledVersionCode === "function")),
  );
  if (!hasNativeBridge) return "web";

  let nativePlatform = "";
  try {
    if (typeof nativeBridge?.platform === "function") {
      nativePlatform = String(nativeBridge.platform()).toLowerCase();
    }
  } catch {
    // A broken optional bridge must not prevent the website from opening.
  }
  if (nativePlatform.includes("ios") || /iphone|ipad|ipod/.test(ua)) return "ios";
  return "android";
}

export default function UpdatePrompt() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [availableVersion, setAvailableVersion] = useState<number>(0);
  const [availableSize, setAvailableSize] = useState<number>(0);
  const [availableNotes, setAvailableNotes] = useState<string>("");
  const [availableMeta, setAvailableMeta] = useState<any>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [releaseHistory, setReleaseHistory] = useState<ReleaseNoteEntry[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [download, setDownload] = useState<{
    state: string;
    percent: number;
    etaSeconds: number;
    done: number;
    total: number;
    speed: number;
    error?: string;
    verified?: boolean;
  } | null>(null);
  /* سحب الصفحة العائمة للأسفل يُلغيها، كضغطة ×. */
  const [dragOffset, setDragOffset] = useState(0);
  const dragRef = useRef<{ startY: number; active: boolean }>({ startY: 0, active: false });
  const retryRef = useRef(0);
  const completedRef = useRef(false);

  /* صوت في الإشعارات تلقائيًا عند اكتمال تنزيل التحديث. */
  useEffect(() => {
    if (download?.state === "complete") {
      if (completedRef.current) return;
      completedRef.current = true;
      playNotificationSound("success");
      setStatus("اكتمل تنزيل التحديث — افتح إشعار «تحديث ثمار جاهز للتثبيت» واضغط عليه للتثبيت.");
    } else if (!download || download.state === "idle") {
      completedRef.current = false;
    }
  }, [download?.state]);

  /*
   * فشل التنزيل على الهاتف: نعيد البدء تلقائيًا (حتى مرتين) بدل مطالبة
   * المستخدم ب«حاول مرة أخرى»، ويُستكمل من حيث توقف إن أمكن.
   */
  useEffect(() => {
    if (download?.state !== "failed") return;
    if (retryRef.current >= 2) return;
    retryRef.current += 1;
    const timer = window.setTimeout(() => {
      try {
        const bridge = (window as any).ThimarUpdater;
        if (bridge && typeof bridge.resumeDownload === "function") {
          setStatus("انقطع التنزيل — أُعيد بدءه تلقائيًا…");
          bridge.resumeDownload();
        } else if (bridge && typeof bridge.startApkDownload === "function") {
          setStatus("انقطع التنزيل — أُعيد بدءه تلقائيًا…");
          bridge.startApkDownload(androidMetadataUrl());
        }
      } catch {
        /* يبقى زر «إعادة التنزيل» متاحًا */
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [download?.state, download?.percent]);

  useEffect(() => {
    // Do not auto-open based on a stale localStorage version comparison.
    // The modal should only open via an explicit trigger (push notification,
    // update=1 URL param, or a detected newer release).
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("update") === "1") setOpen(true);
    } catch {
      /* ignore */
    }
    const w = window as any;
    w.__thimarUpdateStatus = (message: string) => setStatus(message);
    const installed = getInstalledVersionCode();
    // Automatic update detection: on Android, check for a newer release and
    // surface the banner without requiring the user to open Settings.
    if (detectPlatform() === "android") {
      (async () => {
        try {
          const meta = await fetchAndroidMetadata();
          if (!isValidAndroidRelease(meta)) return;
          const latest = Number(meta.versionCode);
          const current = installed ?? null;
          const assetOnly = meta.assetOnly === true || meta.apkRequired === false;
          const latestResource = Number(meta.resourceVersionCode ?? latest);
          const currentResource = installedResourceVersion();
          // For asset-only (resource) updates the prompt must depend on the
          // resource version, not the native APK versionCode — otherwise the
          // prompt reappears after every successful resource update because
          // the native version never changes.
          const needsUpdate = assetOnly
            ? (currentResource === null || latestResource > currentResource)
            : (current !== null && latest > current);
          if (needsUpdate) {
            setAvailableVersion(latest);
            const displaySize = assetOnly ? meta.resourceSize : meta.fileSize;
            if (typeof displaySize === "number") setAvailableSize(displaySize);
            const sd =
              (meta as any)?.shortDescription ??
              (meta as any)?.releaseNotes?.ar?.shortDescription ??
              (meta as any)?.releaseNotes?.en?.shortDescription;
            const note = (typeof sd === "string" ? sd : (sd?.ar || sd?.en || ""));
            if (note) setAvailableNotes(String(note));
            setAvailableMeta(meta);
            setOpen(true);
          }
        } catch {
          /* ignore — network may be unavailable */
        }
      })();
    }
    const handlePushOpen = (event: Event) => {
      const url = (event as CustomEvent)?.detail?.url;
      if (typeof url === "string" && url.includes("update=1")) setOpen(true);
    };
    window.addEventListener("thimar:push-open", handlePushOpen);
    return () => {
      window.removeEventListener("thimar:push-open", handlePushOpen);
      delete w.__thimarUpdateStatus;
    };
  }, []);

  useEffect(() => {
    if (!detailsOpen) return;
    let cancelled = false;
    setNotesLoading(true);
    fetch(RELEASE_NOTES_URL, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: unknown) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const releases = (payload as { releases?: unknown }).releases;
        if (Array.isArray(releases)) setReleaseHistory(releases as ReleaseNoteEntry[]);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailsOpen]);

  /* إغلاق صفحة التفاصيل بمفتاح Escape ومنع تمرير الخلفية أثناءها. */
  useEffect(() => {
    if (!detailsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetailsOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [detailsOpen]);

  const platform = detectPlatform();

  /* تقدم التنزيل الأصلي: النسبة والوقت المتبقي داخل التطبيق أيضًا، لا في
     إشعار النظام فقط. */
  useEffect(() => {
    if (!open || platform !== "android") return;
    const read = () => {
      try {
        const bridge = (window as any).ThimarUpdater;
        if (!bridge || typeof bridge.downloadState !== "function") return;
        const raw = bridge.downloadState();
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!parsed || typeof parsed !== "object") return;
        setDownload({
          state: String(parsed.state || "idle"),
          percent: Number(parsed.percent) || 0,
          etaSeconds: Number(parsed.etaSeconds) || 0,
          done: Number(parsed.done) || 0,
          total: Number(parsed.total) || Number(parsed.expectedSize) || 0,
          speed: Number(parsed.speed) || 0,
          error: String(parsed.error || ""),
          verified: parsed.verified === true,
        });
      } catch {
        /* ignore */
      }
    };
    read();
    const timer = window.setInterval(read, 1200);
    return () => window.clearInterval(timer);
  }, [open, platform]);

  const handleLater = () => {
    setDetailsOpen(false);
    setDragOffset(0);
    setOpen(false);
  };

  const handleDownload = async () => {
    setBusy(true);
    setStatus("جارٍ بدء التحديث…");
    try {
      if (platform === "ios") {
        let url = "";
        try {
          const response = await fetch(IOS_UPDATE_METADATA_URL, { cache: "no-store" });
          if (response.ok) {
            const meta = (await response.json()) as IOSMetadata;
            if (meta.available && meta.url) url = meta.url;
          }
        } catch {
          /* ignore */
        }
        if (!url) {
          setStatus("رابط تحديث iOS غير مُعدّ. أعد المحاولة لاحقًا.");
          setBusy(false);
          return;
        }
        window.open(url, "_blank", "noopener,noreferrer");
        setStatus("تم فتح متجر التطبيقات/تست فلايت. أكمل التحديث من النظام.");
      } else if (platform === "android") {
        let metadata: AndroidMetadata | null = null;
        try {
          const response = await fetch(METADATA_URL, { cache: "no-store" });
          if (response.ok) {
            metadata = (await response.json()) as AndroidMetadata;
            if (metadata?.versionCode) setAvailableVersion(metadata.versionCode);
            const displaySize = metadata?.assetOnly === true || metadata?.apkRequired === false
              ? metadata?.resourceSize
              : metadata?.fileSize;
            if (typeof displaySize === "number") setAvailableSize(displaySize);
            const sd = (metadata as any)?.shortDescription;
            const note = (typeof sd === "string" ? sd : (sd?.ar || sd?.en || ""));
            if (note) setAvailableNotes(String(note));
            setAvailableMeta(metadata);
          }
        } catch {
          metadata = null;
        }
        // تحديث الموارد (asset-only): لا تنزيل APK — استخدم محدّث Java (تفاضلي).
        const assetOnly = metadata?.assetOnly === true || metadata?.apkRequired === false;
        if (assetOnly) {
          const updater = (window as any).ThimarAssetUpdater;
          if (updater && typeof updater.update === "function") {
            setStatus("جارٍ تحديث الموارد (تفاضلي)…");
            const latestResource = Number(metadata?.resourceVersionCode ?? metadata?.versionCode ?? 0);
            try { updater.update(); } catch (e) { setStatus(`تعذّر بدء التحديث: ${String(e)}`); setBusy(false); return; }
            setBusy(false);
            // أبلغ المستخدم بالنتيجة: راقب إصدار الموارد المثبّت (يُحدَّث عند الانتهاء) ثم أعد تحميل الواجهة.
            const parseResource = (raw: unknown): number | null => {
              try {
                const text = String(raw || "");
                const match = text.match(/\((\d+)\)\s*$/);
                return match ? Number(match[1]) : null;
              } catch { return null; }
            };
            const initialCode = parseResource((typeof updater.getInstalledVersion === "function") ? updater.getInstalledVersion() : null);
            const startedAt = Date.now();
            let reloaded = false;
            const doReload = (msg: string) => {
              if (reloaded) return;
              reloaded = true;
              window.clearInterval(timer);
              setStatus(msg);
              window.setTimeout(() => { try { window.location.reload(); } catch { /* ignore */ } }, 1200);
            };
            const timer = window.setInterval(() => {
              try {
                const installed = (typeof updater.getInstalledVersion === "function") ? updater.getInstalledVersion() : null;
                const code = parseResource(installed);
                if (code !== null && latestResource > 0 && code >= latestResource) {
                  if (initialCode !== null && code > initialCode) {
                    doReload("تم تحديث الموارد بنجاح. سيُعاد تحميل التطبيق…");
                  } else {
                    // لا تغيير (أنت تستخدم أحدث إصدار) — أعد التحميل لعرض الموارد على القرص وتفريغ الكاش.
                    doReload("أنت تستخدم أحدث إصدار من الموارد. سيُعاد تحميل التطبيق…");
                  }
                  return;
                }
                if (Date.now() - startedAt > 120000) {
                  window.clearInterval(timer);
                  setStatus("لم يكتمل تحديث الموارد بعد. تحقق من الاتصال ثم اضغط «تحديث الآن» مرة أخرى.");
                }
              } catch { /* ignore transient bridge errors */ }
            }, 2000);
            return;
          }
          // نسخة قديمة جداً بلا محدّث موارد: لا نُنزّل APK غير موجود في بيانات الموارد.
          setStatus("هذا الإصدار يحتاج تحديث التطبيق مرة واحدة من المتجر/الرابط الرسمي.");
          setBusy(false);
          return;
        }
        // Download the complete APK, not a separate/incremental resource patch.
        // Its bundled assets always belong to the same release as the installed binary.
        if (!isValidAndroidRelease(metadata)) {
          setStatus("بيانات التحديث أو رابط ملف APK غير مكتملة أو غير موثوقة. لم يبدأ التنزيل.");
          setBusy(false);
          return;
        }
        let installed = getInstalledVersionCode();
        if (installed === null) {
          const installedName = (window as any).ThimarNative?.appVersion?.();
          const entry = (metadata.versionHistory || []).find((item) => item?.versionName === installedName);
          if (entry && Number.isFinite(Number(entry.versionCode))) installed = Number(entry.versionCode);
        }
        if (installed !== null && Number(metadata.versionCode) <= installed) {
          setStatus("أنت تستخدم أحدث إصدار من تطبيق ثمار.");
          setBusy(false);
          return;
        }
        const nativeUpdater = (window as any).ThimarUpdater;
        /*
         * المسار المعتمد: خدمة أندرويد أمامية تنزّل APK مع إشعار تقدم
         * وإيقاف/استئناف/إلغاء، ثم تتحقق من الحجم وSHA-256 قبل فتح مُثبّت
         * النظام. لا يوجد تثبيت صامت ولا Bookmark لتجاوز موافقة المستخدم.
         */
        if (nativeUpdater && typeof nativeUpdater.startApkDownload === "function") {
          setStatus("بدأ تنزيل التحديث داخل التطبيق… ستجد التقدم في شريط الإشعارات. اضغط على الإشعار عند الاكتمال للتثبيت.");
          let started = false;
          try {
            started = nativeUpdater.startApkDownload(androidMetadataUrl()) !== false;
          } catch {
            started = false;
          }
          if (started) {
            setBusy(false);
            return;
          }
          setStatus("تعذّر بدء التنزيل الأصلي. سأفتح صفحة التحديث الرسمية في المتصفح.");
        }
        if (nativeUpdater && typeof nativeUpdater.openUpdatePage === "function") {
          setStatus(
            "جارٍ فتح صفحة التحديث في المتصفح. نزّل الملف من هناك ثم اضغط «تثبيت» — سيحافظ النظام على بياناتك.",
          );
          nativeUpdater.openUpdatePage(androidMetadataUrl());
          setBusy(false);
          return;
        }
        if (nativeUpdater && typeof nativeUpdater.downloadUpdate === "function") {
          /* تثبيت APK خارج المتجر يحتاج إذن «تثبيت تطبيقات غير معروفة»؛
             بدون فتحه للمستخدم تفشل كل محاولة تحديث بلا سبب واضح. */
          let allowedToInstall = true;
          try {
            if (typeof nativeUpdater.canInstallPackages === "function") {
              allowedToInstall = nativeUpdater.canInstallPackages() !== false;
            }
          } catch {
            allowedToInstall = true;
          }
          if (!allowedToInstall) {
            setStatus(
              "يحتاج تطبيق ثمار إلى إذن تثبيت التحديث: فعّل «السماح من هذا المصدر» لثمار ثم اضغط «تحديث الآن» مرة أخرى.",
            );
            try {
              if (typeof nativeUpdater.openInstallPermissionSettings === "function") {
                nativeUpdater.openInstallPermissionSettings();
              }
            } catch {
              /* الإعدادات قد تكون محظورة على بعض الأجهزة */
            }
            setBusy(false);
            return;
          }
          setStatus("بدأ تنزيل التحديث داخل ثمار. عند انقطاع الإنترنت سيُحفظ التقدم ويُستكمل تلقائيًا عند عودة الاتصال.");
          nativeUpdater.downloadUpdate(androidMetadataUrl());
          setBusy(false);
          return;
        }
        /*
         * التطبيق لا يملك محدّث APK داخليًا (التثبيت الداخلي أُزيل لأسباب أمنية).
         * نفتح رابط التنزيل الرسمي في متصفح النظام: مدير تنزيل النظام يدعم
         * الاستئناف، ثم يضغط المستخدم الملف المتنزّل لتثبيت التحديث.
         */
        const officialUrl = typeof metadata?.downloadUrl === "string" ? metadata.downloadUrl : "";
        if (/^https:\/\//i.test(officialUrl)) {
          setStatus("جارٍ فتح رابط التحديث في المتصفح. نزّل الملف ثم اضغط عليه لتثبيت التحديث — ستبقى بياناتك.");
          try {
            window.location.href = officialUrl;
            setBusy(false);
            return;
          } catch {
            /* نكمل بالرسالة الاحتياطية */
          }
        }
        setStatus("هذا الإصدار لا يدعم التنزيل المستأنف. حدّث التطبيق من قناة التوزيع الرسمية.");
        setBusy(false);
        return;
      } else if (platform === "electron") {
        const api = (window as any).electronUpdater || (window as any).electronAPI;
        if (api?.downloadUpdate) {
          await api.downloadUpdate();
          setStatus("تم تنزيل التحديث. سيتم التثبيت وإعادة التشغيل.");
        } else if (api?.checkForUpdates) {
          await api.checkForUpdates();
          setStatus("تم طلب التحديث من محدّث Electron.");
        } else {
          setStatus("محدّث Electron غير مُعدّ. أعد المحاولة لاحقًا.");
          setBusy(false);
          return;
        }
      } else if (platform === "web") {
        // A browser is already served from the latest website release.
        // This action downloads the native app; it never upgrades the browser/PWA shell.
        const ua = (navigator.userAgent || "").toLowerCase();
        if (/iphone|ipad|ipod/.test(ua)) {
          const response = await fetch(IOS_UPDATE_METADATA_URL, { cache: "no-store" });
          if (!response.ok) throw new Error(`iOS metadata HTTP ${response.status}`);
          const meta = (await response.json()) as IOSMetadata;
          if (!meta.available || !meta.url) {
            setStatus("تطبيق iOS غير متاح للتنزيل حاليًا.");
            setBusy(false);
            return;
          }
          window.open(meta.url, "_blank", "noopener,noreferrer");
          setStatus("تم فتح رابط تطبيق iOS.");
        } else {
          const meta = await fetchAndroidMetadata();
          if (!meta.available || !meta.downloadUrl) {
            setStatus("ملف تنزيل تطبيق Android غير متاح حاليًا.");
            setBusy(false);
            return;
          }
          setStatus("جارٍ تنزيل تطبيق ثمار. لا يحتاج المتصفح إلى تحديث.");
          /*
           * التنزيل على الهاتف: نمرّ عبر مجسر أندرويد إن وُجد، وإلا فبرابط
           * تنزيل مباشر. الانتقال بـwindow.location كان يقطع الصفحة ويفشل
           * على بعض متصفحات الهاتف فيطلب «حاول مرة أخرى».
           */
          const openNative =
            (window as any).ThimarUpdater?.openDownloadUrl ??
            (window as any).ThimarNative?.openUrl;
          if (typeof openNative === "function") {
            try {
              openNative(meta.downloadUrl);
              setStatus("بدأ تنزيل ملف التحديث في مدير التنزيل.");
              setBusy(false);
              return;
            } catch {
              /* نكمل بالرابط المباشر */
            }
          }
          const link = document.createElement("a");
          link.href = meta.downloadUrl;
          link.rel = "noopener";
          link.target = "_blank";
          if (meta.fileName) link.download = meta.fileName;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setStatus("بدأ تنزيل ملف التحديث. إن لم يظهر التنزيل فأعد الضغط على «تحديث الآن».");
        }
      } else {
        setStatus("التحديث غير متاح على هذه المنصة.");
        setBusy(false);
        return;
      }
    } catch (error) {
      setStatus(`تعذّر التحديث: ${error instanceof Error ? error.message : "خطأ غير معروف"}. حاول مرة أخرى.`);
    } finally {
      setBusy(false);
    }
  };

  const windowAny = window as any;
  windowAny.__thimarOpenUpdatePrompt = () => setOpen(true);
  windowAny.__thimarStartUpdateDownload = () => {
    setOpen(true);
    void handleDownload();
  };

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div
        className="modal update-floating-sheet"
        style={
          dragOffset > 0
            ? { transform: `translateY(${dragOffset}px)`, transition: "none" }
            : { transition: "transform 160ms ease" }
        }
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest("button, input, select, a")) return;
          dragRef.current = { startY: event.clientY, active: true };
        }}
        onPointerMove={(event) => {
          if (!dragRef.current.active) return;
          setDragOffset(Math.max(0, event.clientY - dragRef.current.startY));
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
          if (dragOffset > 70) handleLater();
          else setDragOffset(0);
        }}
        onPointerCancel={() => {
          dragRef.current.active = false;
          setDragOffset(0);
        }}
      >
        <button
          type="button"
          className="release-details-close"
          aria-label="إغلاق صفحة التحديث"
          title="إغلاق"
          style={{ position: "absolute", top: 8, insetInlineEnd: 10 }}
          onClick={handleLater}
        >
          ×
        </button>
        <div aria-hidden="true" style={{ width: 42, height: 4, borderRadius: 2, background: "var(--border)", margin: "0 auto 10px" }} />
        <h3>هناك تحديث جديد — Thimar</h3>
        <p className="muted">يتوفر إصدار جديد من تطبيق ثمار. يمكنك تنزيله الآن أو تأجيله.</p>
        <p className="muted" style={{ fontSize: 13 }}>
          {availableMeta?.assetOnly === true || availableMeta?.apkRequired === false
            ? "تحديث موارد (جزئي): تُنزَّل الملفات المتغيرة فقط (≈ " + (availableSize ? (availableSize / (1024 * 1024)).toFixed(1) + " MB" : "") + ")، ويبقى التطبيق مثبّتًا — لا حاجة إلى تنزيل التطبيق كاملًا."
            : "التحديث تراكمي: ملف واحد كامل يتضمّن جميع التحديثات والإصلاحات التي صدرت بعد إصدارك\n          الحالي، فلا حاجة إلى تثبيتها واحدة واحدة."}
        </p>
        <p className="muted">
          الإصدار المثبّت: <strong>{installedVersionLabel(availableMeta)}</strong>
          {" ← "}
          أحدث إصدار: <strong>{availableMeta?.versionName || String(availableVersion || "")}</strong>
        </p>
        {availableVersion ? (
          <p className="muted">
            {availableMeta?.releaseDate ? `تاريخ الإصدار: ${availableMeta.releaseDate}` : ""}
            {availableSize
              ? ` — ${availableSize >= 1024 * 1024 * 1024
                  ? (availableSize / (1024 * 1024 * 1024)).toFixed(2) + " GB"
                  : (availableSize / (1024 * 1024)).toFixed(1) + " MB"}`
              : ""}
            {(availableMeta?.minSupportedVersionCode && getInstalledVersionCode() !== null && (getInstalledVersionCode() as number) < availableMeta.minSupportedVersionCode)
              ? " — إلزامي" : " — اختياري"}
          </p>
        ) : null}
        {(() => {
          const current = getInstalledVersionCode();
          if (current === null || !availableVersion) return null;
          const skipped = (availableMeta?.versionHistory || []).filter(
            (item: { versionCode?: number; versionName?: string }) => {
            const code = Number(item?.versionCode);
              return Number.isFinite(code) && code > current && code < availableVersion;
            },
          ).length;
          if (skipped <= 0) return null;
          return (
            <p className="muted" style={{ fontSize: 13 }}>
              سيضمّن هذا التحديث كل تغييرات {skipped + 1} إصدارًا فاتتك، مجمّعة في تنزيل واحد.
            </p>
          );
        })()}
        {availableNotes ? <p className="muted" style={{ fontSize: 13 }}>{availableNotes}</p> : null}
        {status ? <p className="muted">{status}</p> : null}
        {download && download.state !== "idle" ? (
          <div className="update-progress" dir="rtl">
            <div className="update-progress-track">
              <div className="update-progress-fill" style={{ width: `${Math.min(100, Math.max(0, download.percent))}%` }} />
            </div>
            <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {download.state === "complete"
                ? "اكتمل تنزيل التحديث — افتح إشعار «تحديث ثمار جاهز للتثبيت» في شريط الإشعارات واضغط عليه للتثبيت."
                : download.state === "failed"
                  ? `فشل التحديث: ${download.error || "تعذّر إكمال التنزيل"} — اضغط «إعادة التنزيل»؛ سيُستكمل من حيث توقف إن كان الملف صالحًا.`
                  : download.state === "waiting"
                  ? `بانتظار عودة الإنترنت… التقدم محفوظ (${Math.round(download.percent)}%). سيُستكمل تلقائيًا.`
                  : download.state === "paused"
                    ? `التنزيل متوقف مؤقتًا (${Math.round(download.percent)}%). يمكنك استئنافه من الإشعار.`
                    : `${Math.round(download.percent)}%${download.total > 0 ? ` • ${(download.done / (1024 * 1024)).toFixed(1)} من ${(download.total / (1024 * 1024)).toFixed(1)} MB` : ""}${download.etaSeconds > 0 ? ` • متبقٍ ${formatEta(download.etaSeconds)}` : ""}${download.speed > 0 ? ` • ${(download.speed / (1024 * 1024)).toFixed(1)} MB/ث` : ""}`}
            </p>
          </div>
        ) : null}
        {busy ? (
          <div style={{ width: "100%", height: 6, background: "var(--border)", borderRadius: 3, overflow: "hidden", margin: "8px 0" }}>
            <div style={{ width: "100%", height: "100%", background: "var(--primary)", animation: "thimar-progress 1.2s ease-in-out infinite" }} />
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" className="ghost-button" onClick={() => setDetailsOpen(true)} disabled={busy}>
            عرض تفاصيل الإصدار
          </button>
          {download?.state === "complete" &&
          typeof (window as any).ThimarUpdater?.installDownloadedUpdate === "function" ? (
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => {
                try {
                  const bridge = (window as any).ThimarUpdater;
                  if (bridge && typeof bridge.installDownloadedUpdate === "function") {
                    setStatus("جارٍ فتح مُثبّت أندرويد… قد يطلب السماح بالتثبيت من هذا المصدر.");
                    bridge.installDownloadedUpdate();
                  } else {
                    setStatus("افتح إشعار «تحديث ثمار جاهز للتثبيت» لتثبيت التحديث.");
                  }
                } catch {
                  setStatus("تعذّر فتح المُثبّت. استخدم إشعار النظام.");
                }
              }}
            >
              تثبيت التحديث
            </button>
          ) : null}
          {download &&
          (download.state === "complete" || download.state === "failed") &&
          typeof (window as any).ThimarUpdater?.verifyDownloadedUpdate === "function" ? (
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                try {
                  const bridge = (window as any).ThimarUpdater;
                  if (!bridge || typeof bridge.verifyDownloadedUpdate !== "function") {
                    setStatus("فحص الملف متاح داخل تطبيق أندرويد فقط.");
                    return;
                  }
                  const raw = bridge.verifyDownloadedUpdate();
                  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
                  setStatus(parsed?.ok ? "تم فحص الملف: الحزمة سليمة وتوقيعها مطابق وجاهزة للتثبيت." : `الملف غير صالح: ${String(parsed?.message || "سبب غير معروف")} — اضغط «إعادة التنزيل».`);
                } catch {
                  setStatus("تعذّر فحص ملف التحديث. أعد التنزيل.");
                }
              }}
            >
              فحص ملف التحديث وبدء التثبيت
            </button>
          ) : null}
        </div>
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={handleLater} disabled={busy}>
            لاحقاً
          </button>
          <button type="button" className="primary-button" onClick={handleDownload} disabled={busy}>
            {busy ? "جارٍ…" : download?.state === "failed" ? "إعادة التنزيل" : "تحديث الآن"}
          </button>
        </div>
      </div>
      {detailsOpen ? (() => {
        const installedCode = getInstalledVersionCode();
        const latestCode = availableVersion || Number(availableMeta?.versionCode) || 0;
        const latestName = availableMeta?.versionName || String(latestCode || "");
        const visible = releaseHistory
          .filter((entry) => Number.isFinite(Number(entry.versionCode)))
          .filter((entry) => !latestCode || Number(entry.versionCode) <= latestCode)
          .filter((entry) => installedCode === null || Number(entry.versionCode) > installedCode)
          .sort((a, b) => Number(b.versionCode) - Number(a.versionCode));
        const fallback: ReleaseNoteEntry[] = !visible.length && availableMeta?.releaseNotes
          ? [{
              versionName: latestName,
              versionCode: latestCode,
              releaseDate: availableMeta.releaseDate,
              releaseNotes: availableMeta.releaseNotes,
            }]
          : [];
        const entries = visible.length ? visible : fallback;
        const merged = mergeReleaseNotes(entries);
        const mergedCount =
          (merged.features?.length || 0) +
          (merged.improvements?.length || 0) +
          (merged.bugFixes?.length || 0) +
          (merged.securityUpdates?.length || 0);
        return (
          <div className="release-details-overlay" role="presentation" onClick={() => setDetailsOpen(false)}>
            <section
              className="release-details-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="release-details-title"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="release-details-head">
                <div>
                  <span className="release-details-kicker">تفاصيل الإصدار</span>
                  <h3 id="release-details-title">
                    {latestName ? `ما الجديد في ${latestName}` : "ما الجديد في تحديث ثمار"}
                  </h3>
                </div>
                <button
                  type="button"
                  className="release-details-close"
                  aria-label="إغلاق تفاصيل الإصدار"
                  title="إغلاق"
                  onClick={() => setDetailsOpen(false)}
                >
                  ×
                </button>
              </header>
              <div className="release-details-body">
                {notesLoading ? <p className="release-details-state">جارٍ تحميل تفاصيل الإصدار…</p> : null}
                {!notesLoading && entries.length > 1 ? (
                  <p className="release-details-summary">
                    يشمل هذا التحديث كل الميزات والتحسينات والإصلاحات في {entries.length} إصدارات
                    {installedCode !== null ? " لم تثبّتها بعد" : ""}، مرتّبة من الأحدث إلى الأقدم.
                  </p>
                ) : null}
                {!notesLoading && entries.length === 0 ? (
                  <p className="release-details-state">لا توجد تفاصيل منشورة لهذا الإصدار بعد.</p>
                ) : null}
                {!notesLoading && mergedCount > 0 ? (
                  <section className="release-version release-cumulative">
                    <div className="release-version-head">
                      <strong>كل ما سيصلك في هذا التحديث</strong>
                      {entries.length > 1 ? <em>{entries.length} إصدارات مدمجة</em> : null}
                    </div>
                    <ReleaseNotesBody notes={merged} />
                  </section>
                ) : null}
                {entries.map((entry) => {
                  const notes = entry.releaseNotes?.ar || entry.releaseNotes?.en;
                  const description =
                    (typeof entry.shortDescription === "string"
                      ? entry.shortDescription
                      : entry.shortDescription?.ar || entry.shortDescription?.en) || "";
                  return (
                    <article className="release-version" key={`${entry.versionCode}-${entry.versionName}`}>
                      <div className="release-version-head">
                        <strong>{entry.versionName || entry.versionCode}</strong>
                        {entry.releaseDate ? <span>{entry.releaseDate}</span> : null}
                        {installedCode !== null && Number(entry.versionCode) === latestCode ? (
                          <em>الأحدث</em>
                        ) : null}
                      </div>
                      {description ? <p className="release-version-desc">{description}</p> : null}
                      {notes ? <ReleaseNotesBody notes={notes} /> : null}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        );
      })() : null}
    </div>
  );
}
