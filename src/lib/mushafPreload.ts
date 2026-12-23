/**
 * تحميل مسبق لبيانات المصحف كاملًا في وقت الخمول.
 *
 * الهدف: أن يُفتح المصحف جاهزًا بلا شاشة انتظار، وأن تكون كل الصفحات (604)
 * والنص العثماني والتجويد والخطوط محفوظة محليًا للعمل دون إنترنت.
 */
import { loadPageLines, prefetchPageLines } from "./quranPageLayout";
import { loadPageMap, loadTajweed } from "./tajweed";
import { preloadHafsMushaf } from "./mushafText";

const LAST_PAGE_KEY = "thimar.lastMushaf";
export const PRELOAD_TOTAL_PAGES = 604;

function lastPage(): number {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_PAGE_KEY) || "null") as { page?: unknown } | null;
    const page = Number(raw?.page);
    return Number.isFinite(page) ? Math.min(PRELOAD_TOTAL_PAGES, Math.max(1, Math.round(page))) : 1;
  } catch {
    return 1;
  }
}

let started = false;
let donePromise: Promise<void> | null = null;

/** حالة التحميل المسبق الكامل (للواجهات التي تعرض جاهزية المصحف). */
let preloadedPages = 0;
export function getMushafPreloadProgress(): { done: number; total: number } {
  return { done: preloadedPages, total: PRELOAD_TOTAL_PAGES };
}

/**
 * يحمّل المصحف كاملًا: الأسطر المطبوعة لكل الصفحات، وخريطة الصفحات، والنص
 * العثماني، والتجويد، والخطوط. يُنفَّذ على دفعات صغيرة حتى لا يعطّل الواجهة.
 */
export function preloadAllMushaf(): Promise<void> {
  if (donePromise) return donePromise;
  donePromise = (async () => {
    /* الصفحة الحالية والجارتان أولًا حتى يفتح المصحف فورًا. */
    const focus = lastPage();
    prefetchPageLines(focus);
    if (focus + 1 <= PRELOAD_TOTAL_PAGES) prefetchPageLines(focus + 1);
    if (focus - 1 >= 1) prefetchPageLines(focus - 1);

    await Promise.all([
      loadPageMap().catch(() => undefined),
      loadTajweed().catch(() => undefined),
      preloadHafsMushaf().catch(() => undefined),
    ]);

    /* بقية الصفحات: 8 صفحات في كل دفعة لتقليل ضغط الشبكة والذاكرة. */
    const order: number[] = [];
    for (let page = 1; page <= PRELOAD_TOTAL_PAGES; page += 1) {
      if (page !== focus && page !== focus + 1 && page !== focus - 1) order.push(page);
    }
    for (let index = 0; index < order.length; index += 8) {
      const batch = order.slice(index, index + 8);
      await Promise.all(batch.map((page) => loadPageLines(page).catch(() => null)));
      preloadedPages = Math.min(PRELOAD_TOTAL_PAGES, preloadedPages + batch.length);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
    preloadedPages = PRELOAD_TOTAL_PAGES;
  })();
  return donePromise;
}

export function preloadMushaf(): void {
  if (started) return;
  started = true;
  const run = () => {
    /* لا نمنع الإقلاع: يبدأ بعد أول رسم للواجهة. */
    void loadPageMap().catch(() => undefined);
    prefetchPageLines(lastPage());
    prefetchPageLines(lastPage() + 1);
    void preloadAllMushaf().catch(() => undefined);
  };
  const idle = (window as any).requestIdleCallback as
    | undefined
    | ((callback: () => void, options?: { timeout: number }) => number);
  if (typeof idle === "function") idle(run, { timeout: 2000 });
  else window.setTimeout(run, 300);
}
