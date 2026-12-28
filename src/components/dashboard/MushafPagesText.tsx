import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadPageMap, loadTajweed, tajweedText, type PageMap, type TajweedData } from "../../lib/tajweed";
import { surahs } from "../../data/surahs";
import { useHistoryBack } from "../../lib/useHistoryBack";
import { ayahKey, loadHafsAyahs, loadHafsOrder, type HafsAyah } from "../../lib/mushafText";
import { splitMushafWords } from "../../lib/mushafWords";
import { selectionAfterTap } from "../../lib/ayahSelectionCore";
import { loadSettings } from "../../lib/appStore";
import { useKeepScreenAwake } from "../../lib/useKeepScreenAwake";
import { cachedPageLines, loadPageLines, prefetchPageLines, type PageLines } from "../../lib/quranPageLayout";
import type { TasmeeWord, WordStatus } from "../../lib/mushafTasmee";
import MushafAyahMenu from "./MushafAyahMenu";
import AyahAudioSheet from "./AyahAudioSheet";
const MushafTasmeeSheet = lazy(() => import("./MushafTasmeeSheet"));

/*
 * مصحف التجويد الملوّن برواية حفص — نفس نسخة الموسوعة القرآنية (quranpedia.net)
 * الموجودة في الصورة المرجعية: صفحة بيضاء، إطار رفيع، خط عثماني (Uthmanic Hafs)،
 * أرقام الآيات في زخارف خضراء، وفاصل ذهبي في أسفله زخرفة رقم الصفحة.
 *
 * القراءة هنا بلا تمرير: يُضبط حجم خط الصفحة آليًا حتى تدخل آياتها كلها في الشاشة.
 * النقر يحدّد الآية فقط (ونقرة أبعد تحدّد المدى بينهما)، والضغط المطوّل يفتح
 * الأزرار الدائرية، والسحب يمينًا أو يسارًا يقلّب الصفحات.
 * البسملة واسم السورة يُعرضان منفصلين فوق الآيات ولا يدخلان في التحديد.
 */

const TOTAL_PAGES = 604;
const BASE = import.meta.env.BASE_URL || "/";
const HIDDEN_KEY = "thimar.mushaf.hidden.v1";
const BASMALA = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ";
const LONG_PRESS_MS = 480;

/** كلمات الآية بنفس التقسيم الذي يعتمده تخطيط الصفحة المطبوع (علامة زخرفية
   قائمة بذاتها مثل ۞ ليست كلمة؛ تعدادها ككلمة كان يُزيح فهرس الكلمات). */
function ayahWords(encoded: string): string[] {
  return splitMushafWords(tajweedText(encoded));
}

function arabicNumber(value: number): string {
  return String(value).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

function readHidden(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function writeHidden(keys: Set<string>): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...keys]));
  } catch {
    /* التخزين غير متاح */
  }
}

export default function MushafPagesText({
  onClose,
  initialPage,
  initialHighlight,
}: {
  onClose: () => void;
  initialPage?: number;
  initialHighlight?: number | null;
}) {
  const [keepScreenAwake] = useState(() => {
    const settings = loadSettings();
    return Boolean(settings.keepScreenAwake || settings.mushafScreenAlwaysOn);
  });
  useKeepScreenAwake(keepScreenAwake);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const isSpecialPageRef = useRef(false);
  const pressRef = useRef<{
    key: string | null;
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    long: boolean;
    timer: number | null;
  } | null>(null);

  const [page, setPage] = useState(() => {
    const p = Number(initialPage ?? 1);
    return Number.isFinite(p) ? Math.min(TOTAL_PAGES, Math.max(1, Math.round(p))) : 1;
  });
  const [map, setMap] = useState<PageMap | null>(null);
  const [data, setData] = useState<TajweedData | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const selectionRef = useRef<string[]>([]);
  const [selected, setSelected] = useState<HafsAyah[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [audioCompact, setAudioCompact] = useState(false);
  const [audioAyahs, setAudioAyahs] = useState<HafsAyah[] | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => readHidden());
  const [fontPx, setFontPx] = useState(0);
  /* أسطر الصفحة مرتبطة برقمها: لا يجوز أبدًا رسم أسطر صفحة سابقة فوق صفحة
     جديدة ولو لإطار واحد، فهذا هو الوميض الذي يراه القارئ عند التقليب. */
  const [linesData, setLinesData] = useState<{ page: number; value: PageLines } | null>(null);
  const [tasmeeOpen, setTasmeeOpen] = useState(false);
  const [tasmeeWordsList, setTasmeeWordsList] = useState<TasmeeWord[]>([]);
  const [tasmeeStatuses, setTasmeeStatuses] = useState<WordStatus[]>([]);
  const [tasmeeCursor, setTasmeeCursor] = useState(0);
  const [tasmeeActive, setTasmeeActive] = useState(false);
  const [tasmeeRevealAll, setTasmeeRevealAll] = useState(false);
  const [tasmeeRevealed, setTasmeeRevealed] = useState<Set<number>>(() => new Set());
  const [tasmeeAyahs, setTasmeeAyahs] = useState<HafsAyah[]>([]);
  const [toast, setToast] = useState("");
  /* الكلمة التي ينطقها القارئ الآن في صفحة المصحف. */
  const [recitedWord, setRecitedWord] = useState<{ surah: number; ayah: number; word: number } | null>(null);
  /* متابعة الصفحة تلقائيًا مع القارئ: نخزّن الخريطة والصفحة الحالية في مراجع
     حتى يعمل مستمع الكلمة دون إعادة ربط مع كل تقليب. */
  const mapRef = useRef<PageMap | null>(null);
  const followedPageRef = useRef(page);
  const followedRef = useRef("");
  const closeMushaf = useHistoryBack(true, onClose, "thimarMushaf");

  useEffect(() => {
    mapRef.current = map;
  }, [map]);

  useEffect(() => {
    followedPageRef.current = page;
  }, [page]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
        try {
          const [pages, tajweed] = await Promise.all([loadPageMap(), loadTajweed()]);
          if (cancelled) return;
          setMap(pages);
          setData(tajweed);
          return;
        } catch {
          if (cancelled || attempt === 5) return;
          await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  /* أسطر الصفحة: تُقرأ فورًا من الذاكرة إن كانت حِزمتها محمّلة (بلا شاشة
     تحميل)، ويُحمّل ما حولها مسبقًا حتى يكون التقليب فوريًا. */
  useEffect(() => {
    const cached = cachedPageLines(page);
    if (cached) {
      setLinesData({ page, value: cached });
      for (let offset = -2; offset <= 2; offset += 1) prefetchPageLines(page + offset);
      return;
    }
    let cancelled = false;
    const load = async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
        const value = await loadPageLines(page).catch(() => null);
        if (cancelled) return;
        if (value) {
          setLinesData({ page, value });
          for (let offset = -2; offset <= 2; offset += 1) prefetchPageLines(page + offset);
          return;
        }
        if (attempt < 5) await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [page]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* يصغي لتحديد الكلمة من مشغّل التلاوة، فيُبرز الكلمة المنطوقة فقط. */
  useEffect(() => {
    const onWord = (event: Event) => {
      const detail = (
        event as CustomEvent<{ surah?: number; ayah?: number; word?: number } | null>
      ).detail;
      if (!detail || typeof detail.surah !== "number" || typeof detail.ayah !== "number") {
        setRecitedWord(null);
        followedRef.current = "";
        return;
      }
      setRecitedWord({
        surah: detail.surah,
        ayah: detail.ayah,
        word: Number(detail.word),
      });
    };
    window.addEventListener("thimar:quran-word", onWord);
    return () => window.removeEventListener("thimar:quran-word", onWord);
  }, []);

  /* متابعة القارئ: عند انتقاله إلى آية في صفحة أخرى نقلّب الصفحة تلقائيًا معه. */
  useEffect(() => {
    const onFollow = (event: Event) => {
      const detail = (event as CustomEvent<{ surah?: number; ayah?: number } | null>).detail;
      if (!detail || typeof detail.surah !== "number" || typeof detail.ayah !== "number") {
        followedRef.current = "";
        return;
      }
      const surahNo = detail.surah;
      const ayahNo = detail.ayah;
      const followKey = `${surahNo}:${ayahNo}`;
      if (followKey === followedRef.current) return;
      followedRef.current = followKey;
      const pages = mapRef.current;
      if (!pages) return;
      const target = pages.findIndex((rows) =>
        rows.some((row) => row[0] === surahNo && row[1] === ayahNo),
      );
      if (target >= 0 && target + 1 !== followedPageRef.current) setPage(target + 1);
    };
    window.addEventListener("thimar:quran-follow", onFollow);
    return () => window.removeEventListener("thimar:quran-follow", onFollow);
  }, []);

  /* تقليب الصفحة لا يلغي التحديد: النطاق المتتابع قد يمتد عبر صفحات وسور. */
  useEffect(() => {
    setMenu(null);
    setRecitedWord(null);
  }, [page]);

  /* بعد انتهاء التسميع: إعادة إظهار الآيات (إلغاء الإخفاء). */
  useEffect(() => {
    if (tasmeeActive) return;
    if (!tasmeeAyahs.length) return;
    setHidden((current) => {
      const next = new Set(current);
      tasmeeAyahs.forEach((ayah) => next.delete(ayahKey(ayah.surah, ayah.ayah)));
      writeHidden(next);
      return next;
    });
  }, [tasmeeActive, tasmeeAyahs]);

  useEffect(() => {
    try {
      localStorage.setItem("thimar.lastMushaf", JSON.stringify({ page, at: Date.now() }));
    } catch {
      /* التخزين غير متاح */
    }
  }, [page]);

  const rows = useMemo(() => {
    if (!map || page < 1 || page > map.length) return [] as [number, number][];
    return map[page - 1] ?? [];
  }, [map, page]);

  /* الأسطر المعروضة لهذه الصفحة فقط. القراءة المتزامنة من الذاكرة تمنع ظهور
     أسطر الصفحة السابقة للحظة عند التقليب داخل الجزء نفسه. */
  const pageLines = useMemo(
    () => (linesData?.page === page ? linesData.value : cachedPageLines(page)),
    [linesData, page],
  );

  /* رقم الجزء من أول آية في الصفحة. */
  const juz = useMemo(() => {
    const first = rows[0];
    if (!first) return 1;
    let value = 1;
    const starts: Array<[number, number]> = [
      [1, 1], [2, 142], [2, 253], [3, 93], [4, 24], [4, 148], [5, 82], [6, 111],
      [7, 88], [8, 41], [9, 93], [11, 6], [12, 53], [15, 1], [16, 1], [17, 1],
      [18, 1], [21, 1], [23, 1], [25, 1], [27, 1], [29, 1], [31, 22], [33, 31],
      [36, 28], [39, 32], [41, 47], [46, 1], [51, 31], [58, 1],
    ];
    starts.forEach(([s, a], index) => {
      if (first[0] > s || (first[0] === s && first[1] >= a)) value = index + 1;
    });
    return value;
  }, [rows]);

  const surahNames = useMemo(() => {
    const seen: number[] = [];
    rows.forEach(([s]) => {
      if (!seen.includes(s)) seen.push(s);
    });
    return seen;
  }, [rows]);

  const pageKeys = useMemo(() => rows.map(([s, a]) => ayahKey(s, a)), [rows]);

  /* أول آية في الصفحة التالية: بها نعرف أن آيةً ما زالت مستمرة عبر الصفحة. */
  const nextPageFirstKey = useMemo(() => {
    const first = map?.[page]?.[0];
    return first ? ayahKey(first[0], first[1]) : null;
  }, [map, page]);

  /* كلمات كل آية في الصفحة + آخر سطر تظهر فيه + أكبر فهرس يطلبه التخطيط،
     لكشف الكلمات التي سقطت من بيانات الأسطر واستدراكها في نهايتها. */
  const pageWords = useMemo(() => {
    const tokens = new Map<string, string[]>();
    const maxIndex = new Map<string, number>();
    const lastLine = new Map<string, number>();
    for (const key of pageKeys) {
      const encoded = data?.verses[key];
      tokens.set(key, encoded ? ayahWords(encoded) : []);
    }
    (pageLines?.lines ?? []).forEach((lineWords, lineIndex) => {
      for (const [surah, ayah, wordIndex] of lineWords) {
        const key = ayahKey(surah, ayah);
        maxIndex.set(key, Math.max(maxIndex.get(key) ?? -1, wordIndex));
        lastLine.set(key, lineIndex);
      }
    });
    return { tokens, maxIndex, lastLine };
  }, [data, pageKeys, pageLines]);

  /* فهرس كلمات التسميع: مفتاح "سورة:آية:فهرس الكلمة" → فهرس في tasmeeWordsList. */
  const tasmeeWordIndex = useMemo(() => {
    const map = new Map<string, number>();
    // build by counting per ayah
    const counters = new Map<string, number>();
    tasmeeWordsList.forEach((w, idx) => {
      const k = `${w.surah}:${w.ayah}`;
      const i = counters.get(k) ?? 0;
      counters.set(k, i + 1);
      map.set(`${w.surah}:${w.ayah}:${i}`, idx);
    });
    return map;
  }, [tasmeeWordsList]);

  const highlightGlobal = useMemo(() => {
    if (initialHighlight == null) return null;
    const value = Number(initialHighlight);
    return Number.isFinite(value) ? value : null;
  }, [initialHighlight]);
  /* تظليل نتيجة البحث مؤقّت: يزول بأول لمسة على الآية أو إلغاء التحديد. */
  const [focusGlobal, setFocusGlobal] = useState<number | null>(null);

  useEffect(() => {
    setFocusGlobal(highlightGlobal);
  }, [highlightGlobal]);

  /* ضبط حجم الخط حتى تدخل الصفحة كاملة في الشاشة.
     حجم واحد لكل سطور الصفحة (لا حجم لكل سطر): الحجم المختلف لكل سطر كان
     يجعل كلمة واحدة تملأ الشاشة وأخرى صغيرة في الصفحة نفسها. ثم تُوزّع
     الزيادة المتبقية في عرض السطر على المسافات بين الكلمات (word-spacing)
     فيمتلئ الجانب بالكامل ولا يبقى فراغ بعد نهاية الآية. */
  const fitPage = useCallback(() => {
    const pageEl = pageRef.current;
    const bodyEl = bodyRef.current;
    const stageEl = stageRef.current;
    if (!pageEl || !bodyEl || !stageEl) return;

    /*
     * مقاس الصفحة من صندوق المحتوى لا من clientWidth/clientHeight: هذان يشملان
     * حشو الـstage، فكانت الصفحة تزيد ٨ بكسل عن المساحة المتاحة ويُقتطع آخر
     * سطر عند حد الشاشة.
     */
    const stageStyle = window.getComputedStyle(stageEl);
    const padX = (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0);
    const padY = (parseFloat(stageStyle.paddingTop) || 0) + (parseFloat(stageStyle.paddingBottom) || 0);
    const stageWidth = stageEl.clientWidth - padX;
    const stageHeight = stageEl.clientHeight - padY;
    if (stageWidth < 40 || stageHeight < 40) return;
    /*
     * الصفحة تملأ عرض المساحة المتاحة بالكامل: عرضها = عرض الـstage وارتفاعها =
     * ارتفاعه. تثبيت العرض صراحةً قبل القياس يضمن أن حساب حجم الخط يتم على
     * المساحة الفعلية، فلا يبقى فراغ جانبي غير مستغل.
     */
    const availableWidth = Math.max(220, stageWidth);
    const availableHeight = stageHeight;
    pageEl.style.width = `${availableWidth}px`;
    pageEl.style.height = `${availableHeight}px`;

    const available = bodyEl.clientHeight;
    if (available < 40) return;

    const applyBase = (size: number) => {
      pageEl.style.setProperty("--qp-fs", `${size.toFixed(2)}px`);
    };

    const lines = Array.from(bodyEl.querySelectorAll<HTMLElement>(".qp-line"));
    /* لا أسطر بعد (البيانات في الطريق): لا نضبط حجمًا على صفحة فارغة ونترك
       البحث يصل إلى الحد الأعلى. نعيد الضبط عند وصول الأسطر. */
    if (lines.length === 0 && !isSpecialPageRef.current) return;

    /* الأسطر تُعرض بلا التفاف: كل سطر بيانات المصحف مستقل. إن زاد عرضه عن
       الصفحة نضغطه أفقيًا بقدر بسيط بدل تصغيره وتفويت الفراغ بين الأسطر. */
    for (const line of lines) {
      line.style.whiteSpace = "nowrap";
      line.style.removeProperty("transform");
      line.style.removeProperty("--qp-line-fs");
      line.style.removeProperty("--qp-line-ws");
    }

    /* قياس عرض السطر عبر Range لا عبر scrollWidth: في RTL لا يمدّ النص
       الفائض scrollWidth، فيبدو السطر داخلًا وهو خارج الحدود. */
    const measureLineWidth = (line: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0);
      if (typeof range.detach === "function") range.detach();
      if (rects.length === 0) return 0;
      let left = Infinity;
      let right = -Infinity;
      for (const rect of rects) {
        left = Math.min(left, rect.left);
        right = Math.max(right, rect.right);
      }
      return right - left;
    };

    const setLineHeightRatio = (value: number) => {
      for (const line of lines) line.style.lineHeight = String(value);
    };

    /* ارتفاع المحتوى الحقيقي = مجموع ارتفاع الأبناء. `scrollHeight` لا يصلح
       هنا: جسم الصفحة flex فيساوي ارتفاع الصندوق دائمًا. */
    const contentHeight = () => {
      const children = Array.from(bodyEl.children) as HTMLElement[];
      let total = 0;
      for (const child of children) {
        const style = window.getComputedStyle(child);
        total += (child.offsetHeight || 0) + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
      }
      const gap = parseFloat(window.getComputedStyle(bodyEl).rowGap) || 0;
      if (children.length > 1 && gap > 0) total += gap * (children.length - 1);
      return total;
    };
    const heightOk = () => contentHeight() <= available + 1;

    const resetWordSpacing = () => {
      for (const line of lines) line.style.removeProperty("--qp-line-ws");
    };
    const maxNaturalWidth = () => {
      resetWordSpacing();
      let maxWidth = 0;
      for (const line of lines) maxWidth = Math.max(maxWidth, measureLineWidth(line));
      return maxWidth;
    };

    const boxWidth = Math.max(120, bodyEl.clientWidth);
    /* نسبة الضغط الأفقي المسموحة: تجعل الكلمات أكبر طولًا مع بقاء عرضها مناسبًا
       للسطر، فلا تُترك فراغات كبيرة بين الأسطر. */
    /* الصفحات العادية تسمح بضغط أفقي يصل إلى 0.70 لملء 95% من الارتفاع على الأقل.
       الصفحتان 1 و2 موسّطتان: بلا ضغط أفقي حتى لا يُقصّ النص عند الحواف. */
    const minScale = isSpecialPageRef.current ? 1 : 0.70;
    /* ارتفاع السطر المبدئي 1.65× حجم الخط، ويمكن أن يصل إلى 1.9× لملء المساحة الرأسية. */
    const baseLineHeight = 1.65;
    const maxLineHeight = 1.9;
    setLineHeightRatio(baseLineHeight);

    /* حجم واحد للصفحة: أكبر حجم بحيث:
       - يبقى كل سطر في سطر واحد بعد ضغط أفقي محدود،
       - ومجموع ارتفاع الأسطر يدخل في المساحة المتاحة. */
    let low = 9;
    let high = 180;
    let best = 9;
    for (let step = 0; step < 18; step += 1) {
      const mid = (low + high) / 2;
      applyBase(mid);
      const widest = maxNaturalWidth();
      if (heightOk() && widest * minScale <= boxWidth + 1) {
        best = mid;
        low = mid;
      } else {
        high = mid;
      }
    }
    applyBase(best);

    const naturalWidth = maxNaturalWidth();
    const scale = Math.min(1, boxWidth / Math.max(1, naturalWidth));
    /* عرض الهدف قبل الضغط: إن احتاج السطر الأطول ضغطًا نمدّد باقي الأسطر
       بالمسافات إلى عرضه ثم نضغط الجميع بالنسبة نفسها فيتساوى عرض الخط. */
    const targetWidth = scale < 1 ? naturalWidth : boxWidth;

    /* ملء الارتفاع: نوزّع الفراغ المتبقي على ارتفاع السطر (لا على فراغات
       بين الأسطر)، بسقف يمنع التباعد الكبير. */
    const lineHeightsAtBase = lines.reduce((sum, line) => sum + (line.offsetHeight || 0), 0);
    const fixedHeight = contentHeight() - lineHeightsAtBase;
    const heightRatio = Math.min(
      maxLineHeight,
      Math.max(baseLineHeight, (available - fixedHeight) / Math.max(1, lines.length * best)),
    );
    let lineHeightPx = best * heightRatio;
    const applyLineHeightPx = () => {
      for (const line of lines) line.style.lineHeight = `${lineHeightPx.toFixed(2)}px`;
    };
    applyLineHeightPx();
    /* احتياط لو زاد الارتفاع بفارق تقريب: نصغّر الخط (لا نسبة السطر تحت 1.65). */
    for (let guard = 0; guard < 4 && !heightOk(); guard += 1) {
      best = Math.max(8, best * 0.995);
      applyBase(best);
      lineHeightPx = best * heightRatio;
      applyLineHeightPx();
    }

    /* توزيع الفراغ المتبقي بعد آخر كلمة على المسافات بين الكلمات، بسقف
       يمنع التمدّد القبيح في سطر قصير جدًا. الصفحتان الأولى والثانية موسّطتان. */
    if (!isSpecialPageRef.current) {
      for (const line of lines) {
        line.style.removeProperty("--qp-line-ws");
        const natural = measureLineWidth(line);
        const words = (line.textContent ?? "").trim().split(/\s+/).filter(Boolean).length;
        const gaps = words - 1;
        const extra = targetWidth - natural - 1.5;
        if (gaps <= 0 || extra <= 0.5) continue;
        const fontSize = parseFloat(window.getComputedStyle(line).fontSize) || best;
        line.style.setProperty("--qp-line-ws", `${Math.min(extra / gaps, fontSize * 2.2).toFixed(2)}px`);
      }
    }

    /* الضغط الأفقي الموحّد لكل الأسطر: يحافظ على ترتيب الكلمات والشكل العام
       ويمنع الالتفاف أو القص. */
    for (const line of lines) {
      if (scale < 0.999) {
        line.style.transformOrigin = isSpecialPageRef.current ? "center" : "right center";
        line.style.transform = `scaleX(${scale.toFixed(4)})`;
      } else {
        line.style.removeProperty("transform");
      }
    }

    /* احتياط أخير: لو زاد الارتفاع الفعلي للصفحة (بما فيه الهوامش) نخفض الحجم
       قليلًا حتى لا يُقصّ أعلى الصفحة أو اسم السورة. */
    for (let guard = 0; guard < 5 && (bodyEl.scrollHeight > available + 1 || !heightOk()); guard += 1) {
      best = Math.max(8, best * 0.985);
      applyBase(best);
      lineHeightPx = best * heightRatio;
      applyLineHeightPx();
    }
    setFontPx(best);
  }, []);

  useEffect(() => {
    if (!data || !rows.length) return;
    if (tasmeeOpen) return; // لا تغيير الخط أثناء عرض صفحة التسميع
    let frame = 0;
    const run = () => {
      isSpecialPageRef.current = page === 1 || page === 2;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => fitPage());
    };
    run();
    const settle = window.setTimeout(run, 220);
    const onResize = () => run();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", onResize);
    // ResizeObserver also catches WebView/container changes that do not emit a
    // window resize (for example safe-area and split-screen size changes).
    const stage = stageRef.current;
    const resizeObserver = typeof ResizeObserver !== "undefined" && stage
      ? new ResizeObserver(onResize)
      : null;
    if (stage && resizeObserver) resizeObserver.observe(stage);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => run());
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      visualViewport?.removeEventListener("resize", onResize);
      resizeObserver?.disconnect();
    };
  }, [data, rows, page, fitPage, tasmeeOpen, pageLines]);

  const syncSelected = (keys: string[]) => {
    if (!keys.length) {
      setSelected([]);
      return;
    }
    void loadHafsAyahs(keys)
      .then((value) => setSelected(value))
      .catch(() => setSelected([]));
  };

  const changeSelection = (keys: string[]) => {
    selectionRef.current = keys;
    setSelection(keys);
    syncSelected(keys);
    if (!keys.length) setMenu(null);
  };

  /*
   * النقر: يمدّ النطاق من أول آية محددة، والنقر على آية داخل المجموعة يقصّها
   * قبل الآية المضغوطة. يعتمد النطاق على الرقم العام للآية (سورة:آية)، فيعمل
   * عبر حدود الصفحات والسور ولا يخلط بين أرقام الآيات المتشابهة.
   */
  const tapAyah = (key: string) => {
    setFocusGlobal(null);
    void loadHafsOrder()
      .then(({ keysByGlobal, globalOf }) => {
        changeSelection(
          selectionAfterTap({ keysByGlobal, globalOf, current: selectionRef.current, tapped: key }),
        );
      })
      .catch(() => {
        const current = selectionRef.current;
        changeSelection(current.includes(key) ? current.slice(0, current.indexOf(key)) : [key]);
      });
  };

  /* الضغط المطوّل: فتح الأزرار الدائرية. */
  const openMenuFor = (key: string | null, x: number, y: number) => {
    /*
     * الضغط المطوّل لا يلغي تحديدًا قائمًا: إذا كانت الآية المضغوطة داخل
     * المجموعة المحددة تبقى المجموعة كما هي (وهذا ما يتوقعه المستخدم عند فتح
     * قائمة الخيارات لآيات اختارها). وإن كانت خارجها تُحدَّد وحدها.
     */
    setFocusGlobal(null);
    const current = selectionRef.current;
    const keys = key && !current.includes(key) ? [key] : current;
    if (!keys.length) return;
    if (keys !== current) changeSelection(keys);
    setMenu({ x, y });
  };

  const clearSelection = () => {
    selectionRef.current = [];
    setSelection([]);
    setSelected([]);
    setMenu(null);
    setFocusGlobal(null);
  };

  /* لا نغيّر رقم الصفحة قبل أن تصبح أسطرها جاهزة. بهذا تبقى الصفحة الحالية
     معروضة أثناء تجهيز التالية، بدل عرض أسطر لا تخصّها ولو لأجزاء من الثانية. */
  const openPage = (target: number) => {
    const next = Math.min(TOTAL_PAGES, Math.max(1, Math.round(target)));
    if (next === page) return;
    if (cachedPageLines(next)) {
      setPage(next);
      return;
    }
    void loadPageLines(next).then((value) => {
      if (value) setPage(next);
    });
  };

  const go = (delta: number) => {
    openPage(page + delta);
  };

  const endPress = () => {
    const press = pressRef.current;
    if (press?.timer) window.clearTimeout(press.timer);
    pressRef.current = null;
    return press;
  };

  /*
   * أثناء تشغيل القارئ أو التسميع لا يحدّد لمس الآية شيئًا: الصفحة تتبع القارئ
   * فقط، ولمس الكلمات أثناء التسميع يخصّ التسميع لا التحديد.
   */
  const selectionLocked = audioCompact || tasmeeActive;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    /* منع تحديد النص (نسخ) عند الضغط المطوّل على الأجهزة. */
    event.preventDefault();
    const target = event.target as HTMLElement | null;
    const ayahEl = target?.closest("a.ayah") as HTMLElement | null;
    const key = ayahEl?.dataset.key ?? null;
    const press = {
      key,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      long: false,
      timer: null as number | null,
    };
    pressRef.current = press;
    if (key && !selectionLocked) {
      press.timer = window.setTimeout(() => {
        if (pressRef.current !== press) return;
        press.long = true;
        openMenuFor(key, press.x, press.y);
      }, LONG_PRESS_MS);
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press) return;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (Math.abs(press.lastX - press.x) > 10 || Math.abs(press.lastY - press.y) > 10) {
      press.moved = true;
      if (press.timer) {
        window.clearTimeout(press.timer);
        press.timer = null;
      }
    }
  };

  const onPointerUp = () => {
    const press = endPress();
    if (!press || press.long) return;
    const dx = press.lastX - press.x;
    const dy = press.lastY - press.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      /* اتجاه المصحف من اليمين إلى اليسار: السحب لليمين يقلّب إلى الصفحة التالية. */
      if (dx > 0) go(1);
      else go(-1);
      return;
    }
    if (press.moved) return;
    if (press.key) {
      /* أثناء قراءة القارئ أو التسميع: لا تحديد للآية ولا لأي شيء. */
      if (!selectionLocked) tapAyah(press.key);
      return;
    }
    /* لمس الصفحة أثناء التشغيل المصغّر لا يغلق القائمة حتى لا ينقطع الصوت. */
    if (menu && !audioCompact) setMenu(null);
  };

  const onPointerCancel = () => {
    endPress();
  };

  return (
    <div
      className="mushaf-full qp-reader"
      dir="rtl"
      style={{ position: "fixed", inset: 0, zIndex: 2000, display: "flex", flexDirection: "column" }}
    >
      <div className="qp-reader-bar">
        <span className="qp-reader-juz">الجزء {arabicNumber(juz)}</span>
        <span className="qp-reader-surahs">
          {surahNames.map((n) => `سورة ${surahs[n - 1]?.name ?? n}`).join(" • ") || "المصحف"}
        </span>
        <span className="qp-reader-meta">
          <span className="qp-reader-page">{`${arabicNumber(page)} / ${arabicNumber(TOTAL_PAGES)}`}</span>
          <button type="button" className="qp-reader-close" onClick={closeMushaf} aria-label="إغلاق المصحف">
            ×
          </button>
        </span>
      </div>

      <div
        className="qp-reader-stage"
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div
          className={`qp-page${page === 1 || page === 2 ? " qp-page--special" : ""}`}
          id={`page-${page}`}
          ref={pageRef}
          style={fontPx ? ({ "--qp-fs": `${fontPx.toFixed(2)}px` } as React.CSSProperties) : undefined}
        >
          <div className="qp-page-body" ref={bodyRef}>
            {/* لا شاشة "جارٍ تحميل": بيانات المصحف تُحمّل مسبقًا وتُخزّن،
                والصفحة تظهر مباشرة بدل إظهار رسالة انتظار للمستخدم. */}
            {data && rows.length === 0 ? <p className="qp-page-status">تعذّر عرض هذه الصفحة.</p> : null}

            {pageLines && data ? (
              pageLines.lines.map((lineWords, lineIdx) => {
                  const renderedSurahStarts = (pageLines.surahStarts || []).filter(([idx]) => idx === lineIdx);
                  // group words into ayah runs
                  const runs: { surah: number; ayah: number; wordIndexes: number[] }[] = [];
                  for (const [s, a, widx] of lineWords) {
                    const last = runs[runs.length - 1];
                    if (last && last.surah === s && last.ayah === a) {
                      last.wordIndexes.push(widx);
                    } else {
                      runs.push({ surah: s, ayah: a, wordIndexes: [widx] });
                    }
                  }
                  return (
                    <Fragment key={`line-${lineIdx}`}>
                      {renderedSurahStarts.map(([, surah]) => (
                        <Fragment key={`ss-${surah}`}>
                          <div className="qp-surah-title" aria-label={`سورة ${surahs[surah - 1]?.name ?? surah}`}>
                            {`سورة ${surahs[surah - 1]?.name ?? surah}`}
                          </div>
                          {surah !== 1 && surah !== 9 ? <div className="qp-basmala">{BASMALA}</div> : null}
                        </Fragment>
                      ))}
                      <div className="qp-line">
                        {runs.map((run, runIdx) => {
                          const key = ayahKey(run.surah, run.ayah);
                          const words = pageWords.tokens.get(key) ?? [];
                          const isLastOnPage = pageWords.lastLine.get(key) === lineIdx;
                          const continuesNextPage = nextPageFirstKey === key;
                          /* كلمات سقطت من أواخر بعض الآيات في بيانات الأسطر:
                             تُضاف في نهايتها بدل أن تختفي من الصفحة. */
                          const tailWords = isLastOnPage && !continuesNextPage
                            ? words.slice((pageWords.maxIndex.get(key) ?? -1) + 1)
                            : [];
                          const isSelected = selection.includes(key);
                          const isHidden = hidden.has(key);
                          const inTasmee =
                            tasmeeActive &&
                            tasmeeAyahs.some((a) => a.surah === run.surah && a.ayah === run.ayah);
                          const isActive =
                            focusGlobal != null &&
                            data.chapters.slice(0, run.surah - 1).reduce((n, c) => n + c.verses_count, 0) +
                              run.ayah ===
                              focusGlobal;
                          const showMark = isLastOnPage && !continuesNextPage;
                          /* الكلمة المنطوقة الآن، وتُلغى تلقائيًا عند الانتقال للأخرى. */
                          const reciting =
                            recitedWord &&
                            recitedWord.surah === run.surah &&
                            recitedWord.ayah === run.ayah
                              ? recitedWord.word
                              : -1;
                          return (
                            <a
                              key={`${key}-${runIdx}`}
                              className={`ayah${isSelected || isActive ? " active" : ""}${isHidden ? " is-ayah-hidden" : ""}`}
                              data-key={key}
                              role="button"
                              tabIndex={0}
                              aria-pressed={isSelected}
                              aria-label={`${surahs[run.surah - 1]?.name ?? run.surah} — الآية ${arabicNumber(run.ayah)}`}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  tapAyah(key);
                                }
                              }}
                              onContextMenu={(event) => {
                                event.preventDefault();
                                if (selectionLocked) return;
                                /*
                                 * على أندرويد يصل الضغط المطوّل كحدث contextmenu
                                 * قبل pointerup؛ بدون تعليم الضغطة كـ"طويلة"
                                 * كان pointerup يعتبرها نقرة فيعيد كتابة
                                 * التحديد (وربما يفرغه) لحظة فتح القائمة.
                                 */
                                const press = pressRef.current;
                                if (press) {
                                  press.long = true;
                                  if (press.timer) {
                                    window.clearTimeout(press.timer);
                                    press.timer = null;
                                  }
                                }
                                openMenuFor(key, event.clientX, event.clientY);
                              }}
                            >
                              <span className="qp-ayah-text">
                                {run.wordIndexes.map((widx) => {
                                  const w = words[widx];
                                  if (!w) return null;
                                  /* أثناء التسميع: نفس الكلمات والخط والترتيب تمامًا،
                                     مع خلفية خضراء للصحيحة وحمراء للخطأ فقط. */
                                  const ti = inTasmee
                                    ? tasmeeWordIndex.get(`${run.surah}:${run.ayah}:${widx}`)
                                    : undefined;
                                  if (ti == null) {
                                    if (!inTasmee && widx === reciting) {
                                      return (
                                        <Fragment key={widx}>
                                          <span className="mushaf-recited-word">{w}</span>{" "}
                                        </Fragment>
                                      );
                                    }
                                    return <Fragment key={widx}>{w} </Fragment>;
                                  }
                                  const status = tasmeeStatuses[ti] ?? "pending";
                                  const current = ti === tasmeeCursor && status === "pending";
                                  const revealed = tasmeeRevealAll || tasmeeRevealed.has(ti);
                                  /* كلمات المصحف تظل ظاهرة دائمًا أثناء التسميع؛ لا نُخفيها.
                                     نُلوّنها ونضيف علامة صغيرة بجانب اللون (أخضر ✓، أحمر ✗، أصفر !). */
                                  const mark = status === "ok" ? "✓" : status === "bad" ? "✗" : status === "warn" ? "!" : undefined;
                                  return (
                                    <Fragment key={widx}>
                                      <span
                                        className={`mushaf-tasmee-inline-word is-${status}${current ? " is-current" : ""}${revealed ? " is-revealed" : ""}`}
                                        data-tasmee-index={ti}
                                        data-mark={mark}
                                        onPointerDown={(event) => {
                                          /* لا يصل اللمس إلى مرحلة المصحف فلا يُلغى النقر ولا يتغيّر التحديد. */
                                          event.stopPropagation();
                                        }}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          /* الكلمة المخفية: تظهر مؤقتًا ثم تختفي مرة أخرى. */
                                          if (status === "pending") {
                                            setTasmeeRevealed((prev) => {
                                              const next = new Set(prev);
                                              next.add(ti);
                                              return next;
                                            });
                                            window.setTimeout(() => {
                                              setTasmeeRevealed((prev) => {
                                                if (!prev.has(ti)) return prev;
                                                const next = new Set(prev);
                                                next.delete(ti);
                                                return next;
                                              });
                                            }, 2500);
                                            return;
                                          }
                                          if (status === "ok") return;
                                          /* الكلمة الخاطئة أو المنبَّه عليها: إظهارها ونطق الصحيح (قابل للتكرار). */
                                          setTasmeeRevealed((prev) => {
                                            if (prev.has(ti)) return prev;
                                            const next = new Set(prev);
                                            next.add(ti);
                                            return next;
                                          });
                                          try {
                                            window.dispatchEvent(new CustomEvent("thimar:tasmee-word", { detail: { index: ti, action: "play" } }));
                                          } catch {
                                            /* ignore */
                                          }
                                        }}
                                      >{w}</span>{" "}
                                    </Fragment>
                                  );
                                })}
                                {tailWords.map((word, index) => (
                                  <Fragment key={`tail-${index}`}>{word} </Fragment>
                                ))}
                              </span>
                              {showMark ? (
                                <span className="ayah-mark" data-len={String(arabicNumber(run.ayah)).length} aria-hidden="true">
                                  <img src={`${BASE}images/ayah-mark.svg`} alt="" draggable={false} />
                                  <span className="ayah-mark__n">{arabicNumber(run.ayah)}</span>
                                </span>
                              ) : null}
                            </a>
                          );
                        })}
                      </div>
                    </Fragment>
                  );
                })
              ) : (
                data ? <p className="qp-page-status">تعذّر تحميل أسطر هذه الصفحة.</p> : null
              )}
          </div>
        </div>
      </div>

      {menu && selected.length ? (
        <MushafAyahMenu
          ayahs={selected}
          anchor={menu}
          hidden={hidden}
          onClose={() => setMenu(null)}
          onClearSelection={clearSelection}
          onToggleHidden={toggleHidden}
          onToast={setToast}
          onStartTasmee={() => {
            setMenu(null);
            setTasmeeOpen(true);
          }}
          audioCompact={audioCompact}
          onStartAudio={(items) => setAudioAyahs(items)}
        />
      ) : null}

      {audioAyahs ? (
        <AyahAudioSheet
          ayahs={audioAyahs}
          page={page}
          onCompactChange={setAudioCompact}
          onStart={() => setSelection([])}
          onClose={() => { setAudioAyahs(null); setAudioCompact(false); }}
        />
      ) : null}

      {tasmeeOpen ? (
        <Suspense fallback={null}>
        <MushafTasmeeSheet
          inline
          page={page}
          pageKeys={pageKeys}
          selection={selected}
          onClose={() => { setTasmeeOpen(false); setTasmeeActive(false); }}
          onAyahsChange={setTasmeeAyahs}
          onWordsChange={setTasmeeWordsList}
          onStatusesChange={(s, c) => { setTasmeeStatuses(s); setTasmeeCursor(c); }}
          onRevealChange={setTasmeeRevealAll}
          onActiveChange={(active) => {
            setTasmeeActive(active);
            if (active) {
              /* عند البدء يُزال تحديد الآيات نهائيًا ويُقفل التحديد أثناء المحاكاة. */
              clearSelection();
              setTasmeeRevealed(new Set());
              setTasmeeRevealAll(false);
            } else {
              setTasmeeRevealed(new Set());
              setTasmeeRevealAll(false);
            }
          }}
        />
        </Suspense>
      ) : null}

      {toast ? <p className="mushaf-ayah-toast">{toast}</p> : null}
    </div>
  );

  function toggleHidden(keys: string[]) {
    setHidden((current) => {
      const next = new Set(current);
      const allHidden = keys.every((key) => next.has(key));
      keys.forEach((key) => (allHidden ? next.delete(key) : next.add(key)));
      writeHidden(next);
      return next;
    });
    setToast("أُخفي النص — اضغط الزر نفسه للإظهار");
  }
}
