import { useCallback, useEffect, useRef, useState } from "react";
import { ayahAudioUrl, reciters, reciterIsSurah, repeatOptions, surahAudioUrl } from "../../data/reciters";
import { getCachedAudioSrc, resolveAudioSrc } from "../../lib/quranAudioDownload";
import QuranAudioDownloads from "./QuranAudioDownloads";
import { Icon } from "./ui";
import { loadSettings } from "../../lib/appStore";
import { ayahKey, loadHafsAyahs, loadHafsPage, loadHafsPages, type HafsAyah } from "../../lib/mushafText";
import { arabicNumber, surahNameOfNumber } from "../../lib/ayahImage";
import {
  loadMp3QuranWordTimings,
  loadQuranComTiming,
  wordAtMp3Quran,
  wordAtQuranCom,
  type Mp3QuranWord,
  type WordSegment,
} from "../../lib/quranWordTiming";

// MP3Quran timing feed supplies ayah boundaries for catalogued full-surah audio files.
type Scope = "selected" | "page" | "surah";
type TimingReciter = { id: number; name: string; rewaya?: string; folder_url: string; soar_count?: number };
type AyahTiming = { ayah: number; start_time: number; end_time: number };
const AYAH_RECITERS = reciters;
/* مفتاح تفضيل تحديد الكلمة المقروءة — يُلغى من صفحة الاستماع والتكرار. */
const WORD_HIGHLIGHT_KEY = "thimar.quran.wordHighlight";

function readWordHighlight(): boolean {
  try {
    return localStorage.getItem(WORD_HIGHLIGHT_KEY) !== "0";
  } catch {
    return true;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export default function AyahAudioSheet({
  ayahs,
  page,
  onClose,
  onCompactChange,
  onStart,
}: {
  ayahs: HafsAyah[];
  page: number;
  onClose: () => void;
  onCompactChange?: (compact: boolean) => void;
  /** يُنادى عند بدء التشغيل لإخفاء تحديد الآيات الأصفر من الصفحة. */
  onStart?: () => void;
}) {
  const [reciterId, setReciterId] = useState(() => {
    const saved = loadSettings().reciter;
    return AYAH_RECITERS.some((reciter) => reciter.id === saved) ? saved : AYAH_RECITERS[0].id;
  });
  const [scope, setScope] = useState<Scope>("selected");
  const [timingReciters, setTimingReciters] = useState<TimingReciter[]>([]);
  const timingCache = useRef(new Map<string, AyahTiming[]>());
  const selectedTimingReciter = timingReciters.find((item) => `timing-${item.id}` === reciterId);
  /* ‎0 = تكرار مستمر حتى يوقفه المستخدم. */
  const [repeat, setRepeat] = useState(2);
  /* تكرار كل آية على حِدة داخل الفقرة (1 = بلا تكرار). */
  const [ayahRepeat, setAyahRepeat] = useState(1);
  /* سرعة التلاوة ثابتة على الأصلية: خانة التغيير أُزيلت من نافذة الاستماع والتكرار. */
  const rate = 1;
  const [scopeAyahs, setScopeAyahs] = useState<HafsAyah[]>(ayahs);
  const [scopeLoading, setScopeLoading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [compact, setCompact] = useState(false);
  const [miniVisible, setMiniVisible] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [reciterQuery, setReciterQuery] = useState("");
  const [error, setError] = useState("");
  const [wordHighlight, setWordHighlight] = useState<boolean>(() => readWordHighlight());
  const wordHighlightRef = useRef(wordHighlight);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rateRef = useRef(1);
  const stopResolverRef = useRef<(() => void) | null>(null);
  const stopRef = useRef(true);
  const pausedRef = useRef(false);
  const surahOnly = !selectedTimingReciter && reciterIsSurah(reciterId);
  const selectedReciterName = selectedTimingReciter
    ? `${selectedTimingReciter.name}${selectedTimingReciter.rewaya ? ` — ${selectedTimingReciter.rewaya}` : ""}`
    : AYAH_RECITERS.find((reciter) => reciter.id === reciterId)?.name ?? "اختر قارئًا";
  const reciterOptions = [
    ...AYAH_RECITERS.map((reciter) => ({ id: reciter.id, name: reciter.name, group: "القراء المضمّنون" })),
    ...timingReciters.map((reciter) => ({
      id: `timing-${reciter.id}`,
      name: `${reciter.name}${reciter.rewaya ? ` — ${reciter.rewaya}` : ""}`,
      group: "كتالوج القراء",
    })),
  ];
  const filteredReciters = reciterOptions.filter((reciter) => {
    const q = reciterQuery.replace(/[\u064B-\u0652]/g, "").trim();
    return !q || reciter.name.includes(q) || reciter.group.includes(q);
  });

  useEffect(() => {
    let cancelled = false;
    fetch("https://mp3quran.net/api/v3/ayat_timing/reads")
      .then((response) => {
        if (!response.ok) throw new Error("reciters unavailable");
        return response.json();
      })
      .then((payload: unknown) => {
        if (cancelled || !Array.isArray(payload)) return;
        const items = payload.filter((item): item is TimingReciter =>
          !!item && typeof item === "object" &&
          typeof (item as TimingReciter).id === "number" &&
          typeof (item as TimingReciter).name === "string" &&
          typeof (item as TimingReciter).folder_url === "string"
        );
        setTimingReciters(items);
      })
      .catch(() => { /* تبقى قائمة القراء المضمّنة متاحة عند تعذر الشبكة */ });
    return () => { cancelled = true; };
  }, []);

  const setCompactMode = (value: boolean) => {
    setCompact(value);
    setMiniVisible(true);
    onCompactChange?.(value);
  };

  useEffect(() => {
    wordHighlightRef.current = wordHighlight;
    try {
      localStorage.setItem(WORD_HIGHLIGHT_KEY, wordHighlight ? "1" : "0");
    } catch {
      /* التخزين غير متاح */
    }
  }, [wordHighlight]);

  /*
   * الصندوق المصغّر مؤقت: يظهر لحظات قليلة ثم يختفي، ولمس الصفحة يعيده.
   * هذا يترك صفحة المصحف مكشوفة أثناء التلاوة.
   */
  useEffect(() => {
    if (!compact || !miniVisible) return;
    const timer = window.setTimeout(() => setMiniVisible(false), 6000);
    return () => window.clearTimeout(timer);
  }, [compact, miniVisible, paused]);

  /* متابعة الصفحة تلقائيًا مع القارئ: حدث منفصل يعمل حتى مع إيقاف تحديد الكلمة. */
  const emitFollow = useCallback((ayah: HafsAyah | null) => {
    try {
      window.dispatchEvent(
        new CustomEvent("thimar:quran-follow", {
          detail: ayah ? { surah: ayah.surah, ayah: ayah.ayah } : null,
        }),
      );
    } catch {
      /* ignore */
    }
  }, []);

  /* يبلّغ صفحة المصحف بالكلمة المنطوقة حاليًا (أو يمسحها عند السكون). */
  const emitWord = useCallback((ayah: HafsAyah | null, word: number) => {
    try {
      window.dispatchEvent(
        new CustomEvent("thimar:quran-word", {
          detail: ayah && word >= 0 ? { surah: ayah.surah, ayah: ayah.ayah, word } : null,
        }),
      );
    } catch {
      /* ignore */
    }
  }, []);

  /*
   * فهرس الكلمة من موضع الصوت داخل مدة الآية، مع تقديم يسير للتحديد (تحديد أسرع
   * من الصوت قليلًا) حتى تنطبع الكلمة قبل سماعها، وحتى القراءة السريعة.
   */
  const wordIndexAt = (audio: HTMLAudioElement, startAt: number, endAt: number, text: string): number => {
    const parts = text.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return -1;
    const span = endAt - startAt;
    if (!Number.isFinite(span) || span <= 0) return -1;
    /* وزن كل كلمة بعدد حروفها: الكلمة الأطول تُقرأ في زمن أطول. يُستخدم فقط
       احتياطًا إذا لم يتوفر توقيت كلمات حقيقي للقارئ. */
    const weights = parts.map((part) => Math.max(1, part.replace(/[^\u0621-\u064A]/g, "").length));
    const total = weights.reduce((sum, value) => sum + value, 0);
    const elapsed = Math.max(0, Math.min(span, audio.currentTime - startAt));
    const position = (elapsed / span) * total;
    let acc = 0;
    for (let index = 0; index < weights.length; index += 1) {
      acc += weights[index];
      if (position < acc) return index;
    }
    return parts.length - 1;
  };

  /*
   * متابعة الكلمة المنطوقة عبر إطارات العرض بدل حدث timeupdate (كل ~250ms):
   * ينتقل التحديد إلى الكلمة فور بدء القارئ بقراءتها بلا بطء أو تأخير.
   */
  const startWordWatch = (
    audio: HTMLAudioElement,
    compute: () => { ayah: HafsAyah; word: number } | null,
  ) => {
    let frame = 0;
    let timer = 0;
    let lastWord = -2;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (!audio.paused && !stopRef.current) {
        const next = compute();
        if (next && next.word !== lastWord) {
          lastWord = next.word;
          if (wordHighlightRef.current) emitWord(next.ayah, next.word);
          emitFollow(next.ayah);
        }
      }
    };
    const loop = () => {
      if (stopped) return;
      tick();
      frame = window.requestAnimationFrame(loop);
    };
    frame = window.requestAnimationFrame(loop);
    /*
     * إطار العرض يتوقف عند إطفاء الشاشة أو إخفاء التبويب، فتتوقف متابعة الكلمة
     * واكتشاف نهاية الآية. مؤقّت احتياطي يعمل في الخلفية لمواصلة القراءة.
     */
    timer = window.setInterval(tick, 160);
    return () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  };

  /* جلسة وسائط النظام: تستمر القراءة عند إغلاق الشاشة أو تصغير المتصفح. */
  useEffect(() => {
    return () => {
      try {
        if ("mediaSession" in navigator) {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = "none";
        }
      } catch {
        /* غير مدعوم */
      }
    };
  }, []);

  const updateMediaSession = (title: string) => {
    try {
      if (!("mediaSession" in navigator)) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: selectedReciterName,
        album: "المصحف — الاستماع والتكرار",
      });
      navigator.mediaSession.playbackState = "playing";
      navigator.mediaSession.setActionHandler("pause", () => {
        pausedRef.current = true;
        setPaused(true);
        audioRef.current?.pause();
      });
      navigator.mediaSession.setActionHandler("play", () => {
        pausedRef.current = false;
        setPaused(false);
        void audioRef.current?.play().catch(() => undefined);
      });
      navigator.mediaSession.setActionHandler("stop", () => {
        stopRef.current = true;
        pausedRef.current = false;
        audioRef.current?.pause();
        stopResolverRef.current?.();
      });
    } catch {
      /* غير مدعوم */
    }
  };

  /*
   * لمس صفحة المصحف يبدّل ظهور الشريط المصغّر. نعتمد على نقرة كاملة (ضغط + إفلات
   * دون سحب) حتى لا يُخفي سحبُ الصفحة الشريطَ أثناء تقليب الصفحات.
   */
  useEffect(() => {
    if (!compact) return;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let active = false;
    const onDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".ayah-audio-mini-player")) {
        active = false;
        return;
      }
      active = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
    };
    const onMove = (event: PointerEvent) => {
      if (!active) return;
      if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) moved = true;
    };
    const onUp = () => {
      if (!active) return;
      active = false;
      if (!moved) setMiniVisible((visible) => !visible);
    };
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [compact]);

  useEffect(() => {
    let cancelled = false;
    setScopeLoading(true);
    const load = async () => {
      if (scope === "selected") return ayahs;
      if (scope === "page") return loadHafsPage(page);
      const pages = await loadHafsPages();
      const keys = pages.flat().filter((row) => row[0] === ayahs[0]?.surah).map((row) => ayahKey(row[0], row[1]));
      return loadHafsAyahs(keys);
    };
    load().then((items) => {
      if (!cancelled) {
        setScopeAyahs(items);
        setScopeLoading(false);
      }
    }).catch(() => {
      if (!cancelled) {
        setScopeAyahs(scope === "selected" ? ayahs : []);
        setScopeLoading(false);
        setError("تعذّر تحميل نطاق الآيات المطلوب.");
      }
    });
    return () => { cancelled = true; };
  }, [scope, ayahs, page]);

  const stop = useCallback(() => {
    stopRef.current = true;
    pausedRef.current = false;
    stopResolverRef.current?.();
    stopResolverRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.onloadedmetadata = null;
      audio.pause();
      audio.currentTime = 0;
    }
    setPaused(false);
    emitWord(null, -1);
    emitFollow(null);
  }, [emitWord, emitFollow]);

  useEffect(() => () => {
    stopRef.current = true;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.src = "";
    }
  }, []);

  /*
   * سرعة التلاوة: تُطبَّق على المشغّل الحالي فورًا (حتى أثناء التشغيل) وعلى كل
   * مقطع يُشغَّل لاحقًا. تثبيت النغمة مفعّل حتى لا يتغيّر صوت القارئ.
   */
  useEffect(() => {
    rateRef.current = rate;
    const audio = audioRef.current;
    if (audio && audio.playbackRate !== rate) {
      audio.playbackRate = rate;
    }
  }, [rate]);

  const applyRate = (audio: HTMLAudioElement) => {
    try {
      audio.defaultPlaybackRate = rateRef.current;
      audio.playbackRate = rateRef.current;
      // الحفاظ على نغمة القارئ عند تغيير السرعة في المتصفحات التي تدعمها.
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    } catch {
      /* بعض المتصفحات القديمة لا تدعم تغيير السرعة */
    }
  };

  const playAyah = async (ayah: HafsAyah): Promise<boolean> => {
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    audio.setAttribute("playsinline", "");
    updateMediaSession(`سورة ${surahNameOfNumber(ayah.surah)} — الآية ${arabicNumber(ayah.ayah)}`);
    applyRate(audio);
    if (!selectedTimingReciter) {
      const resolvedAyahSrc = await resolveAudioSrc(ayahAudioUrl(reciterId, ayah.global));
      return new Promise((resolve) => {
        audio.preload = "auto";
        audio.src = resolvedAyahSrc.src;
        let stopWatch: () => void = () => undefined;
        /* توقيت الكلمات الحقيقي من quran.com (مقاطع كل كلمة داخل ملف الآية). */
        let segments: WordSegment[] | null = null;
        void loadQuranComTiming(reciterId, ayah.surah)
          .then((map) => { segments = map?.get(ayah.ayah) ?? null; })
          .catch(() => { segments = null; });
        const wordCount = ayah.text.trim().split(/\s+/).filter(Boolean).length;
        const finish = (ok: boolean) => {
          stopWatch();
          stopResolverRef.current = null;
          audio.onended = null;
          audio.onerror = null;
          audio.ontimeupdate = null;
          emitWord(null, -1);
          resolve(ok);
        };
        stopResolverRef.current = () => finish(false);
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        stopWatch = startWordWatch(audio, () => {
          const timed = wordAtQuranCom(segments, audio.currentTime * 1000, wordCount);
          return {
            ayah,
            word: timed ?? wordIndexAt(audio, 0, audio.duration, ayah.text),
          };
        });
        void audio.play().then(() => undefined, () => finish(false));
      });
    }
    const cacheKey = `${selectedTimingReciter.id}:${ayah.surah}`;
    let timings = timingCache.current.get(cacheKey);
    if (!timings) {
      try {
        const response = await fetch(
          `https://mp3quran.net/api/v3/ayat_timing?surah=${ayah.surah}&read=${selectedTimingReciter.id}`,
          { signal: AbortSignal.timeout(6000) },
        );
        if (!response.ok) return false;
        const payload = await response.json();
        if (!Array.isArray(payload)) return false;
        timings = payload.filter((item): item is AyahTiming =>
          !!item && typeof item.ayah === "number" &&
          typeof item.start_time === "number" && typeof item.end_time === "number"
        );
        timingCache.current.set(cacheKey, timings);
      } catch {
        return false;
      }
    }
    const timing = timings.find((item) => item.ayah === ayah.ayah);
    if (!timing) return false;
    /* توقيت كلمات السورة الكاملة من mp3quran (زمن مطلق من بداية الملف). */
    let surahWords: Mp3QuranWord[] | null = null;
    void loadMp3QuranWordTimings(selectedTimingReciter.folder_url, ayah.surah)
      .then((words) => { surahWords = words; })
      .catch(() => { surahWords = null; });
    return new Promise((resolve) => {
      let settled = false;
      let stopWatch: () => void = () => undefined;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        stopWatch();
        audio.ontimeupdate = null;
        audio.onended = null;
        audio.onerror = null;
        stopResolverRef.current = null;
        emitWord(null, -1);
        resolve(ok);
      };
      stopResolverRef.current = () => finish(false);
      const startAt = timing.start_time / 1000;
      const endAt = timing.end_time / 1000;
      const remoteSurahSrc = `${selectedTimingReciter.folder_url.replace(/^http:/, "https:")}${String(ayah.surah).padStart(3, "0")}.mp3`;
      void resolveAudioSrc(remoteSurahSrc).then(({ src }) => {
        audio.src = src;
        audio.onloadedmetadata = () => {
          if (stopRef.current) { finish(false); return; }
          applyRate(audio);
          audio.currentTime = startAt;
          /* التحديد ينتقل بإطارات العرض مع الصوت، ونهاية الآية تُكتشف في الإطار نفسه. */
          stopWatch = startWordWatch(audio, () => {
            if (audio.currentTime >= endAt) {
              audio.pause();
              finish(true);
              return null;
            }
            const timed = wordAtMp3Quran(surahWords, ayah.ayah, audio.currentTime * 1000);
            return {
              ayah,
              word: timed ?? wordIndexAt(audio, startAt, endAt, ayah.text),
            };
          });
          void audio.play().catch(() => finish(false));
        };
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        audio.load();
      }).catch(() => finish(false));
    });
  };

  /* رابط ملف السورة الكاملة للقارئ الحالي (إن كان يدعم السور الكاملة). */
  const surahFileUrlOf = (surah: number): string | null => {
    if (selectedTimingReciter) {
      return `${selectedTimingReciter.folder_url.replace(/^http:/, "https:")}${String(surah).padStart(3, "0")}.mp3`;
    }
    if (reciterIsSurah(reciterId)) return surahAudioUrl(reciterId, surah);
    return null;
  };

  /* تشغيل ملف السورة الكاملة المخزّن محليًا بدون الحاجة إلى توقيت الآيات. */
  const playWholeSurahFile = (src: string, surahNo?: number): Promise<boolean> => {
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    audio.setAttribute("playsinline", "");
    updateMediaSession(surahNo ? `سورة ${surahNameOfNumber(surahNo)} كاملة` : "المصحف — الاستماع والتكرار");
    applyRate(audio);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        stopResolverRef.current = null;
        audio.onended = null;
        audio.onerror = null;
        resolve(ok);
      };
      stopResolverRef.current = () => finish(false);
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.preload = "auto";
      audio.src = src;
      void audio.play().then(() => undefined, () => finish(false));
    });
  };

  const start = async () => {
    if (!scopeAyahs.length || scopeLoading) return;
    const firstSurah = ayahs[0]?.surah ?? scopeAyahs[0]?.surah ?? 1;
    const surahFileUrl = surahFileUrlOf(firstSurah);
    const cachedSurahFile = surahFileUrl ? await getCachedAudioSrc(surahFileUrl) : null;
    const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
    /*
     * الملف الكامل المخزّن محليًا يكفي لتشغيل السورة دون إنترنت (وللقراء أصحاب
     * ملف السورة). نشغّله أيضًا للقارئ المحمّل كاملًا حتى لو كان الجهاز متصلًا.
     */
    const useWholeFile = Boolean(cachedSurahFile) && (offlineNow || scope === "surah" || surahOnly);
    if (surahOnly && !useWholeFile) {
      setError(offlineNow
        ? "هذا القارئ غير محمّل على الجهاز. حمّل صوته من زر التحميل 📥 ثم أعد التشغيل دون إنترنت."
        : "هذا القارئ يوفر ملفات السور كاملة فقط، ولا تتوفر له مقاطع آية بآية. اختر قارئًا يدعم الآيات أو اختر قارئًا آخر من قائمة السور.");
      return;
    }
    setError("");
    stopRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    /* التحديد الأصفر للآيات يختفي مع بدء التشغيل. */
    onStart?.();
    setCompactMode(true);
    // التكرار يعمل مع تحديد الكلمة: يُعاد المقطع في كل مرة ويبدأ التحديد من أوله.
    // ‎repeat === 0 يعني تكرارًا مستمرًا حتى الإيقاف.
    const passes = repeat > 0 ? repeat : Number.POSITIVE_INFINITY;
    // تكرار الفقرة يقرأ المجموعة كاملة، وتكرار الآية يعيد كل آية وحدها.
    const perAyah = Math.max(1, Math.round(ayahRepeat) || 1);
    if (useWholeFile && cachedSurahFile) {
      for (let index = 0; index < passes; index += 1) {
        if (stopRef.current) return;
        while (pausedRef.current && !stopRef.current) await sleep(150);
        if (stopRef.current) return;
        const ok = await playWholeSurahFile(cachedSurahFile, firstSurah);
        if (stopRef.current) return;
        if (!ok) {
          stopRef.current = true;
          setError("تعذّر تشغيل التلاوة المحمّلة. أعد تحميل السورة أو تحقّق من التخزين.");
          setCompactMode(false);
          return;
        }
      }
      setPaused(false);
      emitWord(null, -1);
      setCompactMode(false);
      onClose();
      return;
    }
    for (let index = 0; index < passes; index += 1) {
      if (stopRef.current) return;
      for (const ayah of scopeAyahs) {
        for (let ayahPass = 0; ayahPass < perAyah; ayahPass += 1) {
          while (pausedRef.current && !stopRef.current) await sleep(150);
          if (stopRef.current) return;
          const ok = await playAyah(ayah);
          if (stopRef.current) return;
          if (!ok) {
            /* نعود إلى نافذة الإعدادات (لا نغلقها) حتى تظهر الرسالة ويبقى التحديد والإعدادات. */
            stopRef.current = true;
            setError(offlineNow
              ? "تعذّر تشغيل الصوت المحمّل. تأكد من تحميل صوت هذا القارئ كاملًا من زر التحميل 📥."
              : "تعذّر تشغيل التلاوة. تحقّق من الاتصال بالإنترنت أو اختر قارئًا آخر.");
            setCompactMode(false);
            return;
          }
        }
      }
    }
    setPaused(false);
    emitWord(null, -1);
    setCompactMode(false);
    onClose();
  };

  const togglePause = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (pausedRef.current) {
      pausedRef.current = false;
      setPaused(false);
      void audio.play().catch(() => undefined);
    } else {
      pausedRef.current = true;
      setPaused(true);
      audio.pause();
      emitWord(null, -1);
    }
  };

  const stopAndReturnToSettings = () => {
    stop();
    setCompactMode(false);
  };

  if (compact && !miniVisible) return null;

  if (compact) {
    return (
      <div className="ayah-audio-mini-player" role="status" aria-label="التحكم في التلاوة">
        <button type="button" onClick={stopAndReturnToSettings} aria-label="إيقاف التلاوة وفتح الإعدادات" title="إيقاف">
          ⏺️
        </button>
        <button type="button" onClick={togglePause} aria-label={paused ? "استئناف التلاوة" : "إيقاف مؤقت"} title={paused ? "استئناف" : "إيقاف مؤقت"}>
          {paused ? "▶️" : "⏸️"}
        </button>
      </div>
    );
  }

  return (
    <div className="mushaf-ayah-sheet-backdrop" onClick={() => { stop(); onClose(); }}>
      <div className="mushaf-ayah-sheet ayah-audio-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="mushaf-ayah-sheet-head">
          <h3>الاستماع والتكرار</h3>
          <div className="mushaf-ayah-sheet-head-actions">
            <button type="button" onClick={() => setDownloadOpen(true)} aria-label="تحميل أصوات القراء" title="تحميل"><Icon name="download" size={18} /></button>
            <button type="button" onClick={() => { stop(); onClose(); }} aria-label="إغلاق">×</button>
          </div>
        </div>
        <p className="mushaf-ayah-sheet-sub">
          {scope === "selected" ? `الآيات المحددة • ${arabicNumber(ayahs.length)} آيات` : scope === "page" ? `صفحة المصحف • ${arabicNumber(page)}` : `سورة ${surahNameOfNumber(ayahs[0]?.surah ?? 1)} كاملة`}
        </p>
        <label className="ayah-audio-field">
          <span>نطاق التشغيل</span>
          <select value={scope} onChange={(event) => { stop(); setScope(event.target.value as Scope); }}>
            <option value="selected">الآيات المحددة</option>
            <option value="page">الصفحة الحالية</option>
            <option value="surah">السورة كاملة</option>
          </select>
        </label>
        <div className="ayah-audio-field ayah-audio-reciter-field">
          <span>القارئ</span>
          <button
            type="button"
            className="ayah-reciter-picker-btn"
            onClick={() => { setPickerOpen(true); setReciterQuery(""); }}
          >
            <span>{selectedReciterName}</span>
            <small>تغيير ▾</small>
          </button>
        </div>
        {pickerOpen ? (
          <div className="ayah-reciter-picker-backdrop" onClick={() => setPickerOpen(false)}>
            <div className="ayah-reciter-picker" role="dialog" aria-label="اختر القارئ" onClick={(event) => event.stopPropagation()}>
              <div className="ayah-reciter-picker-head">
                <strong>جميع القراء ({reciterOptions.length})</strong>
                <button type="button" onClick={() => setPickerOpen(false)} aria-label="إغلاق">×</button>
              </div>
              <input
                autoFocus
                className="ayah-reciter-search"
                value={reciterQuery}
                onChange={(event) => setReciterQuery(event.target.value)}
                placeholder="ابحث باسم القارئ…"
                aria-label="ابحث باسم القارئ"
              />
              <div className="ayah-reciter-list">
                {filteredReciters.length === 0 ? <p className="ayah-reciter-empty">لا يوجد قارئ بهذا الاسم.</p> : null}
                {filteredReciters.map((reciter, index) => (
                  <button
                    key={reciter.id}
                    type="button"
                    className={reciter.id === reciterId ? "is-active" : ""}
                    onClick={() => { stop(); setReciterId(reciter.id); setPickerOpen(false); }}
                  >
                    <span>{reciter.name}</span>
                    <small>{reciter.group}</small>
                    {(index === 0 || filteredReciters[index - 1].group !== reciter.group) ? <em>{reciter.group}</em> : null}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        <div className="ayah-audio-field ayah-audio-repeat-field">
          <span>تكرار الفقرة</span>
          <div className="ayah-audio-repeat-controls">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              className="ayah-audio-repeat-input"
              aria-label="عدد مرات تكرار الآيات المحددة"
              value={repeat > 0 ? repeat : 1}
              disabled={repeat === 0}
              onChange={(event) => {
                const value = Number(event.target.value);
                setRepeat(Number.isFinite(value) && value > 0 ? Math.min(100, Math.round(value)) : 1);
              }}
            />
            <span className="ayah-audio-repeat-unit">مرة</span>
            <label className="ayah-audio-repeat-endless">
              <input
                type="checkbox"
                checked={repeat === 0}
                onChange={(event) => setRepeat(event.target.checked ? 0 : 2)}
              />
              <span>مستمر</span>
            </label>
          </div>
        </div>
        <div className="ayah-audio-repeat-presets" role="group" aria-label="اختيارات سريعة لعدد التكرار">
          {repeatOptions.map((option) => (
            <button
              key={option}
              type="button"
              className={repeat === option ? "is-active" : undefined}
              onClick={() => setRepeat(option)}
            >
              {arabicNumber(option)}
            </button>
          ))}
        </div>
        <div className="ayah-audio-field ayah-audio-repeat-field ayah-audio-ayah-repeat">
          <span>تكرار الآية</span>
          <div className="ayah-audio-repeat-controls">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={20}
              step={1}
              className="ayah-audio-repeat-input"
              aria-label="عدد مرات تكرار كل آية"
              value={ayahRepeat}
              onChange={(event) => {
                const value = Number(event.target.value);
                setAyahRepeat(Number.isFinite(value) && value > 0 ? Math.min(20, Math.round(value)) : 1);
              }}
            />
            <span className="ayah-audio-repeat-unit">مرة لكل آية</span>
          </div>
        </div>
        <div className="ayah-audio-repeat-presets ayah-audio-ayah-presets" role="group" aria-label="اختيارات سريعة لتكرار كل آية">
          {[1, 2, 3, 5, 7].map((option) => (
            <button
              key={option}
              type="button"
              className={ayahRepeat === option ? "is-active" : undefined}
              onClick={() => setAyahRepeat(option)}
            >
              {arabicNumber(option)}
            </button>
          ))}
        </div>
        <p className="mushaf-ayah-sheet-note ayah-audio-hint">
          {ayahRepeat > 1 && repeat > 0
            ? `تُقرأ كل آية ${arabicNumber(ayahRepeat)} مرات على حِدة، ثم تُكرَّر ${scope === "selected" ? "الآيات المحددة" : scope === "page" ? "الصفحة" : "السورة"} كاملة ${arabicNumber(repeat)} ${repeat === 1 ? "مرة" : repeat === 2 ? "مرتين" : "مرات"}.`
            : ayahRepeat > 1
              ? `تُقرأ كل آية ${arabicNumber(ayahRepeat)} مرات على حِدة قبل الانتقال إلى الآية التالية، ثم يتكرر المقطع بلا توقف.`
              : repeat > 0
                ? `تُكرَّر ${scope === "selected" ? "الآيات المحددة" : scope === "page" ? "الصفحة" : "السورة"} ${arabicNumber(repeat)} ${repeat === 1 ? "مرة" : repeat === 2 ? "مرتين" : "مرات"} ثم يتوقف المشغّل.`
                : "يتكرر المقطع بلا توقف حتى تضغط زر الإيقاف في الشريط المصغّر."}
        </p>
        <label className="ayah-audio-repeat-endless" style={{ marginTop: 4 }}>
          <input
            type="checkbox"
            checked={wordHighlight}
            onChange={(event) => setWordHighlight(event.target.checked)}
          />
          <span>تحديد الكلمة أثناء التلاوة</span>
        </label>
        {surahOnly ? <p className="mushaf-ayah-sheet-note">هذا القارئ متاح بتسجيل السورة كاملة فقط؛ تشغيل نطاق آيات محدد يحتاج قارئًا يدعم ملفات الآيات.</p> : null}
        {scopeLoading ? <p className="mushaf-ayah-sheet-note">جارٍ تجهيز الآيات…</p> : null}
        <div className="ayah-audio-actions">
          <button type="button" className="primary-button" onClick={() => void start()} disabled={scopeLoading || !scopeAyahs.length}>
            تشغيل
          </button>
        </div>
        {error ? <p className="mushaf-ayah-sheet-note">{error}</p> : null}
      </div>
      {downloadOpen ? (
        <div
          className="ayah-downloader-backdrop"
          onClick={(event) => { event.stopPropagation(); setDownloadOpen(false); }}
        >
          <div className="mushaf-ayah-sheet ayah-downloader-sheet" onClick={(event) => event.stopPropagation()}>
            <QuranAudioDownloads timingReciters={timingReciters} onClose={() => setDownloadOpen(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
