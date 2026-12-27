import { useEffect, useMemo, useRef, useState } from "react";
import { loadHafsPage, type HafsAyah } from "../../lib/mushafText";
import {
  alignTokens,
  loadSurahAyahs,
  saveTasmeeSession,
  scopeLabel,
  tasmeeWords,
  tokensOf,
  type TasmeeIssue,
  type TasmeeScope,
  type TasmeeSession,
  type TasmeeWarning,
  type TasmeeWord,
  type WordStatus,
} from "../../lib/mushafTasmee";
import {
  alignHeardToReference,
  getTajweedV2Snapshot,
  loadTajweedV2Engine,
  loadTajweedV2ModelBytes,
  subscribeTajweedV2,
} from "../../lib/tajweedV2";
import { getArabicVoice, hasSpeechRecognition, hasSpeechSynthesis, recognitionErrorMessage } from "../../lib/speech";
import {
  OfflineAssetsError,
  getTilawaPreloadSnapshot,
  loadTilawa,
  preloadTilawa,
  prepareMicrophone,
  retryTilawaPreload,
  subscribeTilawaPreload,
  type Microphone,
  type TilawaSession,
} from "../../lib/tilawaRecitation";
import type { EngineEvent } from "@tilawa/core";
import {
  TASMEE_CAPTURE_MAX_SECONDS,
  TasmeeOrchestrator,
  modeUsesQuranAsr,
  modeUsesTilawa,
  startTasmeeMicCapture,
  tasmeeAssessmentAyahs,
  type TasmeeAssessmentRun,
  type TasmeeEngineMode,
  type TasmeeMicCapture,
} from "../../lib/tasmeeEngines";
import { adaptiveTasmeePolicy } from "../../lib/tasmeeInsights";
import {
  TASMEE_LEVELS,
  optionsForTasmeeLevel,
  readTasmeeLevel,
  writeTasmeeLevel,
  type TasmeeLevel,
} from "../../lib/tasmeeLevels";
import {
  getTasmeeCoachReply,
  localTasmeeCoachReply,
  type TasmeeCoachContext,
  type TasmeeCoachReply,
} from "../../lib/ai";
import { speakCompanion } from "../../lib/hifz/companion";
import { GeminiLiveSession, isGeminiLiveSupported } from "../../lib/geminiLive";
import { ayahAudioUrl, reciters } from "../../data/reciters";
import { vibrate } from "../../lib/sound";
import { surahs } from "../../data/surahs";
import { arabicNumber, surahNameOfNumber } from "../../lib/ayahImage";

/*
 * جلسة تسميع داخل المصحف: يختار القارئ نطاق التسميع (الصفحة، الآيات المحددة،
 * السورة كاملة) وحدّ الأخطاء، ثم يقرأ. يُستخدم محرك Tilawa المحلي (بدون إنترنت)
 * أولًا، وإن لم يتوفر النموذج يرجع إلى تعرّف المتصفح مع تنبيه واضح.
 *
 * أوضاع العرض:
 * - إخفاء الآيات: تُخفى الآيات وتُكشف كلمةً كلمة أثناء النطق.
 * - عرض الآيات: تظل الآيات ظاهرة كما هي دون اختفاء.
 *
 * أثناء التسميع: مستطيل صغير في الأسفل يحوي ⏺️ (إنهاء) و ⏸️/▶️ (إيقاف/تشغيل
 * الميكروفون مؤقتًا).
 */

type RecognitionResultLike = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEventLike = { resultIndex: number; results: ArrayLike<RecognitionResultLike> };
type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getRecognition(): (new () => RecognitionLike) | null {
  try {
    const scope = window as unknown as {
      SpeechRecognition?: new () => RecognitionLike;
      webkitSpeechRecognition?: new () => RecognitionLike;
    };
    return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
  } catch {
    return null;
  }
}

/** هل التطبيق يعمل داخل نسخة أندرويد المغلّفة؟ */
function isNativeApp(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { ThimarNative?: unknown }).ThimarNative);
}

/** رسالة عربية واضحة لأي خطأ ميكروفون أو إذن. */
function micErrorMessage(error: unknown): string {
  const record = (error ?? {}) as { name?: unknown; code?: unknown; kind?: unknown; message?: unknown };
  const name = String(record.name ?? "");
  const code = String(record.code ?? record.kind ?? "");
  if (code === "insecure-context" || name === "SecurityError") {
    return "الميكروفون يحتاج اتصالًا آمنًا (https) أو تطبيق ثمار. افتح الصفحة على https ثم أعد المحاولة.";
  }
  if (code === "denied" || name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "تم رفض إذن الميكروفون. اسمح بالوصول إلى الميكروفون من إعدادات المتصفح أو الجهاز، ثم اضغط «ابدأ» مرة أخرى.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "لم يُعثر على ميكروفون متصل بهذا الجهاز. وصّل ميكروفونًا ثم أعد المحاولة.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "الميكروفون مستخدم من تطبيق آخر. أغلقه ثم أعد المحاولة.";
  }
  if (code === "unavailable" || name === "TypeError") {
    return "تعذّر الوصول إلى الميكروفون. تأكد من وجوده ومن السماح للمتصفح باستخدامه.";
  }
  if (typeof record.message === "string" && record.message.trim()) return record.message;
  return "تعذّر تشغيل الميكروفون. أعد المحاولة وتأكد من إذن الميكروفون.";
}

type WordRef = { surah: number; ayah: number; word: number };
type Phase = "config" | "reciting" | "result";

const QA_KIND_LABELS: Record<string, string> = {
  omission: "حذف كلمة",
  substitution: "استبدال كلمة",
  insertion: "كلمة زائدة",
  repetition: "تكرار",
  reorder: "إعادة ترتيب",
};

const QA_TRANSITION_LABELS: Record<string, string> = {
  jump: "قفز آيات",
  repeat: "تكرار آية",
  backward: "رجوع لآية سابقة",
  sequential: "تسلسل",
};

export default function MushafTasmeeSheet({
  page,
  pageKeys,
  selection,
  onClose,
  inline = false,
  onAyahsChange,
  onWordsChange,
  onStatusesChange,
  onRevealChange,
  onActiveChange,
}: {
  page: number;
  pageKeys: string[];
  selection: HafsAyah[];
  onClose: () => void;
  inline?: boolean;
  revealVerses?: boolean;
  onRevealVersesChange?: (reveal: boolean) => void;
  onAyahsChange?: (ayahs: HafsAyah[]) => void;
  onWordsChange?: (words: TasmeeWord[]) => void;
  onStatusesChange?: (statuses: WordStatus[], cursor: number) => void;
  onRevealChange?: (reveal: boolean) => void;
  onActiveChange?: (active: boolean) => void;
}) {
  const [phase, setPhase] = useState<Phase>("config");
  const [scope, setScope] = useState<TasmeeScope>(selection.length ? "selection" : "page");
  /* صوت مصري (ar-EG) متوفّر في النظام؟ إن لم يكن، نُخفي «اسمع الرد» (تجنب الصوت الروبوتي). */
  const [hasEgyptianVoice, setHasEgyptianVoice] = useState(false);
  useEffect(() => {
    const check = () => {
      try {
        const v = (window as any).speechSynthesis?.getVoices?.() ?? [];
        setHasEgyptianVoice(v.some((x: any) => /^ar[-_]EG/i.test(x.lang ?? "")));
      } catch { setHasEgyptianVoice(false); }
    };
    check();
    try { (window as any).speechSynthesis?.addEventListener?.("voiceschanged", check); } catch { /* ignore */ }
    return () => { try { (window as any).speechSynthesis?.removeEventListener?.("voiceschanged", check); } catch { /* ignore */ } };
  }, []);
  /* مستويان مستقلان فقط للضبط الدقيق، يختار المستخدم أحدهما قبل بدء التسميع:
     الأول ضبط التشكيل، والثاني التجويد المتقدم (تشكيل + تجويد). */
  const [tasmeeLevel, setTasmeeLevel] = useState<TasmeeLevel>(() => readTasmeeLevel());
  const checkTashkeel = true;
  const checkTajweed = tasmeeLevel === "tajweed";
  const [preparing, setPreparing] = useState<{ label: string; progress: number | null; seconds: number } | null>(null);
  const [barVisible, setBarVisible] = useState(true);
  const [ayahs, setAyahs] = useState<HafsAyah[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [words, setWords] = useState<TasmeeWord[]>([]);
  const [statuses, setStatuses] = useState<WordStatus[]>([]);
  const [preview, setPreview] = useState<WordStatus[] | null>(null);
  const [cursor, setCursor] = useState(0);
  const [interim, setInterim] = useState("");
  const [listening, setListening] = useState(false);
  const [revealAll, setRevealAll] = useState(false);
  const [error, setError] = useState("");
  const [session, setSession] = useState<TasmeeSession | null>(null);
  const [reason, setReason] = useState("");
  const [reciterId, setReciterId] = useState("ar.husary");
  const [usingOffline, setUsingOffline] = useState(false);
  const [offlineNote, setOfflineNote] = useState("");
  const [engineLoading, setEngineLoading] = useState(false);
  const [micPaused, setMicPaused] = useState(false);
  const [coach, setCoach] = useState<TasmeeCoachReply | null>(null);
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachInput, setCoachInput] = useState("");
  const coachCtxRef = useRef<TasmeeCoachContext | null>(null);
  const sourceRef = useRef<"tilawa" | "web">("tilawa");
  const preparedMicRef = useRef<ReturnType<typeof prepareMicrophone> | null>(null);
  const micPausedRef = useRef(false);
  const phaseRef = useRef<Phase>("config");
  const recognitionErrorRef = useRef(false);
  const recognitionRestartsRef = useRef(0);
  const optionsRef = useRef<{ tashkeel: boolean; tajweed: boolean }>({ tashkeel: false, tajweed: false });
  const issuesRef = useRef<Record<number, TasmeeIssue>>({});
  const captureChunksRef = useRef<Float32Array[]>([]);
  const barTimerRef = useRef<number | null>(null);
  const [engineStatus, setEngineStatus] = useState(getTilawaPreloadSnapshot);
  /* وضع واحد ثابت: التتبّع أثناء القراءة (أُزيلت خيارات الأوضاع من الواجهة). */
  const [engineMode] = useState<TasmeeEngineMode>("tilawa");
  const [, setSpeaking] = useState(false);
  const speakTimerRef = useRef<number | null>(null);
  const [qaPhase, setQaPhase] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [qaRun, setQaRun] = useState<TasmeeAssessmentRun | null>(null);
  const [qaError, setQaError] = useState("");
  const [qaNote, setQaNote] = useState("");
  const [geminiLiveActive, setGeminiLiveActive] = useState(false);
  const [geminiLiveText, setGeminiLiveText] = useState("");
  const [geminiAvailable, setGeminiAvailable] = useState(false);
  const geminiLiveRef = useRef<GeminiLiveSession | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/gemini/live?_=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        setGeminiAvailable(Boolean(data && data.available));
      })
      .catch(() => {
        if (!cancelled) setGeminiAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  const resolveAudioUrl = (globalAyah: number) => ayahAudioUrl(reciterId, globalAyah);

  const playWordSlice = async (globalAyah: number, wordIndex: number, totalWords: number, count = 1) => {
    const url = resolveAudioUrl(globalAyah);
    const audio = new Audio(url);
    audio.playbackRate = playbackSpeed;
    const onMeta = () => {
      const dur = audio.duration || 0;
      if (!dur || !isFinite(dur)) { audio.play().catch(() => {}); return; }
      const per = dur / Math.max(1, totalWords);
      const start = Math.max(0, wordIndex * per);
      const len = per * Math.max(1, count);
      audio.currentTime = start;
      audio.play().catch(() => {});
      window.setTimeout(() => { try { audio.pause(); } catch { /* ignore */ } }, Math.max(200, len * 1000));
    };
    if (audio.readyState >= 1) onMeta();
    else audio.addEventListener("loadedmetadata", onMeta, { once: true });
  };
  const orchestratorRef = useRef<TasmeeOrchestrator | null>(null);
  const tajweedWorkerRef = useRef<Worker | null>(null);
  const tajweedWorkerSeqRef = useRef(0);
  const tapUnsubRef = useRef<(() => void) | null>(null);
  const asrMicRef = useRef<TasmeeMicCapture | null>(null);
  const runAyahsRef = useRef<HafsAyah[]>([]);
  const engineModeRef = useRef(engineMode);
  engineModeRef.current = engineMode;

  const recognitionRef = useRef<RecognitionLike | null>(null);
  const micRef = useRef<Microphone | null>(null);
  const sessionRef = useRef<TilawaSession | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const cursorRef = useRef(0);
  const statusesRef = useRef<WordStatus[]>([]);
  const spokenRef = useRef<Record<number, string>>({});
  const processedRef = useRef(0);
  const finalTextRef = useRef("");
  const startedAtRef = useRef(0);
  const finishedRef = useRef(false);
  const autoFinishScheduledRef = useRef(false);
  const wordsRef = useRef<TasmeeWord[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const supported = useMemo(() => hasSpeechRecognition(), []);
  const nativeApp = useMemo(() => isNativeApp(), []);
  const surah = selection[0]?.surah ?? ayahs[0]?.surah ?? 1;
  const [selectedSurah, setSelectedSurah] = useState<number>(surah);
  useEffect(() => { setSelectedSurah(surah); }, [surah]);

  /* حالة المحرك المشترك: جاهز/جارٍ/خطأ، دون بدء تجهيز جديد من هذه الشاشة. */
  useEffect(() => subscribeTilawaPreload(setEngineStatus), []);

  /* على أندرويد يبدأ تجهيز المحرك المحلي فور فتح شاشة التسميع بدل انتظار ضغط الزر. */
  useEffect(() => {
    if (!isNativeApp() && hasSpeechRecognition()) return;
    void preloadTilawa().catch(() => undefined);
  }, []);

  /* كشف النشاط الصوتي: يُخفي شريط التحكم أثناء الكلام ويعيده عند السكون. */
  const bumpSpeaking = () => {
    setSpeaking(true);
    if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
    speakTimerRef.current = window.setTimeout(() => setSpeaking(false), 850);
  };

  /* إبلاغ الصفحة الأم بحالة التسميع (للعرض inline على المصحف). */
  useEffect(() => {
    onAyahsChange?.(ayahs);
  }, [ayahs, onAyahsChange]);
  useEffect(() => {
    onWordsChange?.(words);
  }, [words, onWordsChange]);
  useEffect(() => {
    onStatusesChange?.(statuses, cursor);
  }, [statuses, cursor, onStatusesChange]);
  useEffect(() => {
    onRevealChange?.(revealAll);
  }, [revealAll, onRevealChange]);
  const activeReportedRef = useRef(false);
  useEffect(() => {
    const active = phase === "reciting";
    if (activeReportedRef.current === active) return;
    activeReportedRef.current = active;
    onActiveChange?.(active);
  }, [phase, onActiveChange]);

  /* تحميل آيات النطاق المختار. */
  /* الآيات المحددة فقط: إن وُجد تحديد فهو نطاق التسميع الإلزامي. */
  useEffect(() => {
    if (selection.length) setScope("selection");
  }, [selection]);

  /* مزامنة المراجع مع الحالة حتى لا تعتمد معالجات الأحداث على قيم قديمة. */
  useEffect(() => {
    micPausedRef.current = micPaused;
  }, [micPaused]);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  /* في الوقت الفعلي: تحديث تنبيهات التشكيل/التجويد (warn) أثناء القراءة (كل 6 ث)، إن اختار المستخدم. */
  useEffect(() => {
    if (phase !== "reciting") return;
    if (!optionsRef.current.tashkeel && !optionsRef.current.tajweed) return;
    const id = window.setInterval(() => {
      if (finishedRef.current || phaseRef.current !== "reciting") return;
      if (!captureChunksRef.current.length) return;
      void evaluateIssuesNow()
        .then((issues) => {
          if (finishedRef.current || phaseRef.current !== "reciting") return;
          const next = statusesRef.current.slice();
          let changed = false;
          for (const [key, issue] of Object.entries(issues)) {
            const idx = Number(key);
            if (next[idx] === "ok") {
              next[idx] = "warn";
              issuesRef.current[idx] = issue;
              changed = true;
            }
          }
          if (changed) {
            statusesRef.current = next;
            setStatuses(next);
          }
        })
        .catch(() => { /* تجاهل */ });
    }, 2000);
    return () => window.clearInterval(id);
  }, [phase]);

  /* تحميل آيات النطاق المختار. */
  useEffect(() => {
    if (phase !== "config") return;
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    const load = async (): Promise<HafsAyah[]> => {
      if (scope === "selection" && selection.length) return selection;
      if (scope === "selection") return pageKeys.length ? loadHafsPage(page) : [];
      if (scope === "surah") return loadSurahAyahs(selectedSurah);
      if (pageKeys.length) return loadHafsPage(page);
      return [];
    };
    void load()
      .then((list) => {
        if (cancelled) return;
        setAyahs(list);
        setWords(tasmeeWords(list));
      })
      .catch(() => {
        if (!cancelled) setLoadError("تعذّر تحميل آيات هذا النطاق. تحقّق من الاتصال ثم أعد المحاولة.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
      }, [scope, page, pageKeys.length, selection, selectedSurah]);

  useEffect(
    () => () => {
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.stop();
        } catch {
          /* تجاهل */
        }
      }
      unsubRef.current?.();
      unsubRef.current = null;
      const mic = micRef.current;
      micRef.current = null;
      if (mic) void mic.stop().catch(() => undefined);
      const asrMic = asrMicRef.current;
      asrMicRef.current = null;
      if (asrMic) void asrMic.stop().catch(() => undefined);
      const active = sessionRef.current;
      sessionRef.current = null;
      if (active) {
        try {
          active.dispose();
        } catch {
          /* تجاهل */
        }
      }
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.src = "";
      }
      const worker = tajweedWorkerRef.current;
      tajweedWorkerRef.current = null;
      if (worker) {
        try {
          worker.terminate();
        } catch {
          /* تجاهل */
        }
      }
      const gl = geminiLiveRef.current;
      geminiLiveRef.current = null;
      if (gl) {
        try {
          gl.stop();
        } catch {
          /* تجاهل */
        }
      }
      if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
      if (barTimerRef.current) window.clearTimeout(barTimerRef.current);
    },
    [],
  );

  /* إبقاء الكلمة الحالية في وسط الشاشة. */
  useEffect(() => {
    if (phase !== "reciting") return;
    const list = listRef.current;
    const target = list?.querySelector<HTMLElement>(`[data-word="${Math.min(cursor, words.length - 1)}"]`);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [cursor, phase, words.length]);

  const total = words.length;
  const wrongCount = useMemo(() => statuses.filter((status) => status === "bad").length, [statuses]);

  const resetRun = () => {
    const pending = new Array<WordStatus>(words.length).fill("pending");
    statusesRef.current = pending;
    cursorRef.current = 0;
    spokenRef.current = {};
    processedRef.current = 0;
    finalTextRef.current = "";
    finishedRef.current = false;
    autoFinishScheduledRef.current = false;
    issuesRef.current = {};
    captureChunksRef.current = [];
    setStatuses(pending);
    setPreview(null);
    setCursor(0);
    setInterim("");
    setError("");
    setReason("");
    setSession(null);
    setMicPaused(false);
    setPreparing(null);
  };

  const stopRecognition = () => {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        /* تجاهل */
      }
    }
    recognitionRef.current = null;
    setListening(false);
  };

  const releasePreparedMic = () => {
    const prepared = preparedMicRef.current;
    preparedMicRef.current = null;
    if (prepared) {
      try {
        prepared.release();
      } catch {
        /* تجاهل */
      }
    }
  };

  const stopEngine = () => {
    releasePreparedMic();
    tapUnsubRef.current?.();
    tapUnsubRef.current = null;
    const asrMic = asrMicRef.current;
    asrMicRef.current = null;
    if (asrMic) void asrMic.stop().catch(() => undefined);
    stopRecognition();
    unsubRef.current?.();
    unsubRef.current = null;
    const mic = micRef.current;
    micRef.current = null;
    if (mic) void mic.stop().catch(() => undefined);
    const active = sessionRef.current;
    sessionRef.current = null;
    if (active) {
      try {
        active.dispose();
      } catch {
        /* تجاهل */
      }
    }
    setListening(false);
  };

  /* يشغّل فحص التشكيل/التجويد على الصوت المسجّل حتى الآن ويعيد تنبيهات الكلمات. */
  const getTajweedWorker = (): Worker | null => {
    if (tajweedWorkerRef.current) return tajweedWorkerRef.current;
    if (typeof Worker === "undefined") return null;
    try {
      const worker = new Worker(new URL("../../workers/tajweedWorker.ts", import.meta.url), { type: "module" });
      tajweedWorkerRef.current = worker;
      return worker;
    } catch {
      return null;
    }
  };

  const hearViaWorker = async (samples: Float32Array, sampleRate: number): Promise<{ script: string } | null> => {
    const worker = getTajweedWorker();
    if (!worker) return null;
    const id = ++tajweedWorkerSeqRef.current;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: { script: string } | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        resolve(value);
      };
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { id: number; ok: boolean; result?: { script: string }; error?: string };
        if (data?.id !== id) return;
        if (data.ok && data.result) finish({ script: data.result.script });
        else finish(null);
      };
      const timer = window.setTimeout(() => {
        /* استنتاج عالق: أوقف Worker وأعد إنشاءه (fallback إلى الخيط الرئيسي يتم في evaluateIssuesNow). */
        try {
          worker.terminate();
        } catch {
          /* تجاهل */
        }
        tajweedWorkerRef.current = null;
        finish(null);
      }, 30000);
      worker.addEventListener("message", onMessage);
      const buffer = samples.slice().buffer;
      worker.postMessage({ id, type: "hear", samples: new Float32Array(buffer), sampleRate, riwaya: "hafs" }, [buffer]);
    });
  };

  const evaluateIssuesNow = async (): Promise<Record<number, TasmeeIssue>> => {
    const opts = optionsRef.current;
    if (!opts.tashkeel && !opts.tajweed) return {};
    const chunks = captureChunksRef.current;
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    if (total < 16000) return {};
    const samples = new Float32Array(total);
    let at = 0;
    for (const chunk of chunks) {
      samples.set(chunk, at);
      at += chunk.length;
    }
    let heardScript = "";
    const workerResult = await hearViaWorker(samples, 16000);
    if (workerResult) {
      heardScript = workerResult.script;
    } else {
      /* fallback: main thread */
      try {
        const engine = await loadTajweedV2Engine();
        const heard = await engine.hear(samples, 16000, { riwaya: "hafs" });
        heardScript = heard.script;
      } catch {
        heardScript = "";
      }
    }
    if (!heardScript || !wordsRef.current.length) return {};
    const reference = wordsRef.current.map((word) => ({ text: word.text, ayah: word.ayah }));
    const result = alignHeardToReference(heardScript, reference, {
      checkTashkeel: opts.tashkeel,
      checkTajweed: opts.tajweed,
    });
    const out: Record<number, TasmeeIssue> = {};
    result.words.forEach((word, index) => {
      if (word.issue) out[index] = word.issue;
    });
    return out;
  };

  const buildCoachContext = (data: TasmeeSession, finalStatuses: WordStatus[]): TasmeeCoachContext => ({
    scopeLabel: scopeLabel(data.scope),
    surahName: surahs[data.surah - 1]?.name ?? String(data.surah),
    fromAyah: data.fromAyah,
    toAyah: data.toAyah,
    ok: finalStatuses.filter((status) => status === "ok").length,
    warn: finalStatuses.filter((status) => status === "warn").length,
    wrong: data.mistakes.length,
    total: data.total,
    accuracy: data.accuracy,
    durationSec: data.durationSec,
    mistakes: data.mistakes.slice(0, 12).map((item) => ({ word: item.word, spoken: item.spoken })),
    warnings: (data.warnings ?? []).slice(0, 12).map((item) => ({ word: item.word, issue: item.issue })),
  });

  const askCoach = async (question?: string) => {
    const ctx = coachCtxRef.current;
    if (!ctx || coachLoading) return;
    setCoachLoading(true);
    try {
      const reply = await getTasmeeCoachReply(ctx, question);
      setCoach(reply);
    } catch {
      setCoach({ text: localTasmeeCoachReply(ctx, question), source: "local" });
    } finally {
      setCoachLoading(false);
    }
  };

  const startGeminiLive = async () => {
    if (geminiLiveActive || !isGeminiLiveSupported()) return;
    const ctx = coachCtxRef.current;
    const systemInstruction = ctx
      ? `أنت «رفيق التسميع» في تطبيق ثمار. شجّع المستخدم (لهجة عربية قريبة من أسلوبه، مصرية خفيفة إن كتب بها). النتيجة: ${ctx.accuracy}٪، ${ctx.wrong} أخطاء، ${ctx.warn} تنبيهات. لا تدّع أنك سمعت التلاوة. تحدث بجمل قصيرة.`
      : "أنت «رفيق التسميع» في تطبيق ثمار. شجّع المستخدم بأسلوب دافئ ومختصر.";
    const session = new GeminiLiveSession(
      {
        onOpen: () => setGeminiLiveActive(true),
        onClose: () => { setGeminiLiveActive(false); geminiLiveRef.current = null; },
        onError: (m) => { setGeminiLiveText((prev) => `${prev}\n[خطأ] ${m}`); },
        onText: (t) => setGeminiLiveText((prev) => `${prev}\n${t}`.trim()),
        onAudio: () => { /* تشغيل صوت Gemini (اختياري — يتطلب AudioContext) */ },
        onTurnComplete: () => {},
      },
      { systemInstruction, voiceName: "Aoede" },
    );
    geminiLiveRef.current = session;
    try {
      await session.start();
      // capturer ميكروفون خاص بـ Gemini Live
      const nav = globalThis.navigator as Navigator | undefined;
      if (nav?.mediaDevices?.getUserMedia) {
        const stream = await nav.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        const scope = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
        const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
        if (Ctor) {
          const context = new Ctor({ sampleRate: 16000 });
          const source = context.createMediaStreamSource(stream);
          const processor = context.createScriptProcessor(4096, 1, 1);
          const mute = context.createGain();
          mute.gain.value = 0;
          processor.onaudioprocess = (e) => {
            const samples = e.inputBuffer.getChannelData(0);
            const pcm = new Int16Array(samples.length);
            for (let i = 0; i < samples.length; i += 1) pcm[i] = Math.max(-32768, Math.min(32767, samples[i] * 32767));
            session.sendAudio(pcm);
          };
          source.connect(processor);
          processor.connect(mute);
          mute.connect(context.destination);
        }
      }
    } catch (error) {
      setGeminiLiveText((prev) => `${prev}\n[تعذّر البدء] ${error instanceof Error ? error.message : String(error)}`);
      session.stop();
      geminiLiveRef.current = null;
      setGeminiLiveActive(false);
    }
  };

  const stopGeminiLive = () => {
    const s = geminiLiveRef.current;
    geminiLiveRef.current = null;
    if (s) {
      try { s.stop(); } catch { /* تجاهل */ }
    }
    setGeminiLiveActive(false);
  };

  const finish = (why: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const opts = optionsRef.current;
    stopEngine();
    setMicPaused(false);

    const finalize = (issues: Record<number, TasmeeIssue>) => {
      const finalStatuses = statusesRef.current.slice();
      if (opts.tashkeel || opts.tajweed) {
        for (const [key, issue] of Object.entries(issues)) {
          const index = Number(key);
          if (finalStatuses[index] === "ok") {
            finalStatuses[index] = "warn";
            issuesRef.current[index] = issue;
          }
        }
      }
      const mistakes = finalStatuses
        .map((status, index) => ({ status, index }))
        .filter((item) => item.status === "bad")
        .map(({ index }) => {
          const word = wordsRef.current[index];
          const spoken = spokenRef.current[index];
          return {
            word: word?.text ?? "",
            spoken: spoken || undefined,
            surah: word?.surah ?? surah,
            ayah: word?.ayah ?? 1,
            global: word?.global ?? 1,
          };
        });
      const warnings: TasmeeWarning[] = finalStatuses
        .map((status, index) => ({ status, index }))
        .filter((item) => item.status === "warn")
        .map(({ index }) => {
          const word = wordsRef.current[index];
          return {
            word: word?.text ?? "",
            issue: issuesRef.current[index] ?? "tashkeel",
            surah: word?.surah ?? surah,
            ayah: word?.ayah ?? 1,
            global: word?.global ?? 1,
          };
        });
      const correct = finalStatuses.filter((status) => status === "ok").length;
      const warnCount = finalStatuses.filter((status) => status === "warn").length;
      const sessionData: TasmeeSession = {
        at: Date.now(),
        page,
        scope,
        surah: scope === "surah" ? selectedSurah : surah,
        fromAyah: wordsRef.current[0]?.ayah ?? 1,
        toAyah: wordsRef.current[wordsRef.current.length - 1]?.ayah ?? 1,
        accuracy: wordsRef.current.length ? Math.round(((correct + warnCount * 0.75) / wordsRef.current.length) * 100) : 0,
        correct: correct + warnCount,
        wrong: mistakes.length,
        total: wordsRef.current.length,
        durationSec: Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)),
        maxErrors: null,
        reciterId: "ar.husary",
        mistakes,
        warnings,
      };
      saveTasmeeSession(sessionData);
      setSession(sessionData);
      setStatuses(finalStatuses);
      setPreview(null);
      setReason(why);
      setPhase("result");
      setMicPaused(false);
      setPreparing(null);
      coachCtxRef.current = buildCoachContext(sessionData, finalStatuses);
      setCoach(null);
      setCoachInput("");
      setCoachLoading(true);
      void getTasmeeCoachReply(coachCtxRef.current)
        .then((reply) => setCoach(reply))
        .catch(() => setCoach({ text: localTasmeeCoachReply(coachCtxRef.current!), source: "local" }))
        .finally(() => setCoachLoading(false));

      /* الوضع المشترك/المستقل: Tilawa أُغلق أعلاه، ثم يُقيَّم التسجيل بـ Quran ASR. */
      const mode = engineModeRef.current;
      const orchestrator = orchestratorRef.current;
      if (modeUsesQuranAsr(mode) && orchestrator) {
        const recording = orchestrator.finishRecording();
        if (recording.durationMs < 300) {
          setQaPhase("error");
          setQaError("التسجيل قصير جدًا لتقييمه. أعد التسميع مع قراءة أوضح.");
        } else {
          setQaNote(
            recording.truncated
              ? `قُصّ التسجيل عند ${arabicNumber(TASMEE_CAPTURE_MAX_SECONDS)} ثانية لحماية الذاكرة.`
              : "",
          );
          void evaluateQuranAsr(orchestrator);
        }
      }
    };

    if ((opts.tashkeel || opts.tajweed) && captureChunksRef.current.length) {
      setPreparing({ label: "جارٍ ضبط التشكيل والتجويد…", progress: 1, seconds: 0 });
      void evaluateIssuesNow()
        .then((issues) => {
          setPreparing(null);
          finalize(issues);
        })
        .catch(() => {
          setPreparing(null);
          finalize({});
        });
      return;
    }
    finalize({});
  };

  const evaluateQuranAsr = async (orchestrator: TasmeeOrchestrator) => {
    setQaPhase("loading");
    setQaError("");
    try {
      const run = await orchestrator.assess(tasmeeAssessmentAyahs(runAyahsRef.current));
      setQaRun(run);
      setQaPhase("ready");
    } catch (error) {
      setQaPhase("error");
      setQaError(error instanceof Error ? error.message : "تعذّر تقييم التسميع محليًا.");
    }
  };

  const commitTokens = (tokens: string[]) => {
    if (!tokens.length) return;
    const prev = statusesRef.current;
    const result = alignTokens(wordsRef.current, statusesRef.current, cursorRef.current, tokens);
    let newBad = false;
    for (let i = 0; i < result.statuses.length; i += 1) {
      if (result.statuses[i] === "bad" && prev[i] !== "bad") { newBad = true; break; }
    }
    if (newBad) vibrate(90);
    statusesRef.current = result.statuses;
    cursorRef.current = result.cursor;
    Object.entries(result.spoken).forEach(([index, value]) => {
      if (value) spokenRef.current[Number(index)] = value;
    });
    setStatuses(result.statuses);
    setCursor(result.cursor);
    /* عند اكتمال جميع كلمات النطاق، أغلق الميكروفون وأنهِ التسميع تلقائيًا. */
    if (phaseRef.current === "reciting" && result.cursor >= wordsRef.current.length && wordsRef.current.length > 0 && !autoFinishScheduledRef.current) {
      autoFinishScheduledRef.current = true;
      window.setTimeout(() => {
        if (phaseRef.current === "reciting" && !finishedRef.current) finish("أُنهي التسميع تلقائيًا (اكتملت الآيات).");
      }, 400);
    }
  };

  /* يحوّل مرجع كلمة من محرك Tilawa ({surah, ayah, word}) إلى موضعها في قائمة الكلمات. */
  const wordIndexFor = (ref: WordRef): number => {
    let seen = 0;
    for (let index = 0; index < wordsRef.current.length; index += 1) {
      const word = wordsRef.current[index];
      if (word.surah !== ref.surah || word.ayah !== ref.ayah) continue;
      seen += 1;
      if (seen === ref.word) return index;
    }
    return -1;
  };

  /**
   * إرشاد الخطأ: نطق الكلمة الصحيحة والكلمة التالية لها.
   *
   * يعتمد أولًا على نطق الجهاز (يعمل بلا إنترنت)، ثم على تلاوة القارئ عبر
   * الشبكة إن لم يتوفر نطق محلي — فلا يبقى المستخدم بلا إرشاد أوفلاين.
   */
  const speakGuide = (index: number) => {
    const word = wordsRef.current[index];
    if (!word) return;
    const next = wordsRef.current[index + 1];
    const sameAyah = next && next.surah === word.surah && next.ayah === word.ayah;
    const text = sameAyah ? `${word.text} ${next.text}` : word.text;
    try {
      if (hasSpeechSynthesis()) {
        const utterance = new SpeechSynthesisUtterance(text);
        const voice = getArabicVoice();
        if (voice) utterance.voice = voice;
        utterance.lang = "ar-SA";
        utterance.rate = Math.min(1.15, Math.max(0.6, playbackSpeed));
        utterance.volume = 0.9;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
        return;
      }
    } catch {
      /* لا نطق محلي: نعود إلى تلاوة القارئ */
    }
    const ayahWords = wordsRef.current.filter((item) => item.surah === word.surah && item.ayah === word.ayah);
    const within = ayahWords.indexOf(word);
    const total = ayahWords.length;
    if (within < 0 || !total) return;
    void playWordSlice(word.global, within, total, sameAyah ? 2 : 1);
  };

  /** إعادة الآية الحالية من أولها دون مغادرة التسميع. */
  const repeatCurrentAyah = () => {
    const cursorNow = cursorRef.current;
    const word = wordsRef.current[Math.max(0, cursorNow - 1)] ?? wordsRef.current[cursorNow];
    if (!word) return;
    let start = cursorNow;
    while (start > 0 && (wordsRef.current[start - 1]?.surah !== word.surah || wordsRef.current[start - 1]?.ayah !== word.ayah)) {
      start -= 1;
    }
    const next = statusesRef.current.slice();
    for (let index = start; index < next.length; index += 1) {
      if (wordsRef.current[index]?.surah !== word.surah || wordsRef.current[index]?.ayah !== word.ayah) break;
      next[index] = "pending";
      delete spokenRef.current[index];
    }
    statusesRef.current = next;
    cursorRef.current = start;
    setStatuses(next);
    setPreview(null);
    setCursor(start);
  };

  /** إعادة المقطع المحدد كاملًا (تكرار الفقرة). */
  const repeatPassage = () => {
    const next = statusesRef.current.map(() => "pending" as WordStatus);
    statusesRef.current = next;
    cursorRef.current = 0;
    spokenRef.current = {};
    setStatuses(next);
    setPreview(null);
    setCursor(0);
  };

  /**
   * تنبيه الخطأ: نغمة قصيرة واضحة + اهتزاز، بلا نطق تلقائي كي لا يلتقط
   * الميكروفون صوت الإرشاد ويحسبه قراءة. الضغط على الكلمة يعيد نطقها الصحيح.
   */
  const playErrorFeedback = () => {
    try {
      const scope = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
      const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
      if (Ctor) {
        const ctx = new Ctor();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.setValueAtTime(220, now + 0.12);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.16, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.28);
        window.setTimeout(() => { void ctx.close().catch(() => undefined); }, 500);
      }
    } catch {
      /* الصوت غير متاح */
    }
    vibrate([70, 60, 70]);
  };

  const markFromEngine = (ref: WordRef, ok: boolean) => {
    if (!ref) return;
    let index = wordIndexFor(ref);
    if (index < 0) {
      index = wordsRef.current.findIndex(
        (word, at) => word.surah === ref.surah && word.ayah === ref.ayah && statusesRef.current[at] === "pending",
      );
    }
    if (index < 0) return;
    const next = statusesRef.current.slice();
    const already = next[index];
    if (ok) {
      next[index] = "ok";
      setInterim(wordsRef.current[index]?.text ?? "");
    } else if (already !== "bad") {
      next[index] = "bad";
      spokenRef.current[index] = "";
      playErrorFeedback();
    }
    statusesRef.current = next;
    cursorRef.current = Math.max(cursorRef.current, index + 1);
    setStatuses(next);
    setCursor(cursorRef.current);
    /* عند اكتمال جميع كلمات النطاق، أغلق الميكروفون وأنهِ التسميع تلقائيًا. */
    if (phaseRef.current === "reciting" && cursorRef.current >= wordsRef.current.length && wordsRef.current.length > 0 && !autoFinishScheduledRef.current) {
      autoFinishScheduledRef.current = true;
      window.setTimeout(() => {
        if (phaseRef.current === "reciting" && !finishedRef.current) finish("أُنهي التسميع تلقائيًا (اكتملت الآيات).");
      }, 400);
    }
  };

  const startWebRecognition = () => {
    const Recognition = getRecognition();
    if (!Recognition) {
      setError("هذا المتصفح لا يدعم التعرّف على الكلام. استخدم متصفحًا حديثًا مثل Chrome، أو افتح التطبيق على الهاتف.");
      setListening(false);
      setMicPaused(true);
      return;
    }
    setUsingOffline(false);
    setError("");
    recognitionErrorRef.current = false;
    const recognition = new Recognition();
    recognitionRef.current = recognition;
    recognition.lang = "ar-SA";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      recognitionRestartsRef.current = 0;
      bumpSpeaking();
      let draft = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalTextRef.current = `${finalTextRef.current} ${result[0].transcript}`.trim();
        else draft = `${draft} ${result[0].transcript}`.trim();
      }
      const allTokens = tokensOf(finalTextRef.current);
      if (allTokens.length > processedRef.current) {
        const fresh = allTokens.slice(processedRef.current);
        processedRef.current = allTokens.length;
        commitTokens(fresh);
      }
      setInterim(draft);
      if (draft) {
        const previewTokens = tokensOf(draft);
        if (previewTokens.length) {
          const result = alignTokens(wordsRef.current, statusesRef.current, cursorRef.current, previewTokens);
          setPreview(result.statuses);
        }
      } else {
        setPreview(null);
      }
    };
    recognition.onerror = (event) => {
      if (event.error === "aborted") return;
      /* انقطاع صامت: يُعاد تشغيل التعرّف من onend دون إزعاج المستخدم. */
      if (event.error === "no-speech") return;
      recognitionErrorRef.current = true;
      const message = recognitionErrorMessage(event.error);
      setError(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "لم يُسمح بخدمة التعرّف على الصوت. اسمح بالميكروفون، أو استخدم تطبيق ثمار على الهاتف حيث يعمل المحرك دون إنترنت."
          : event.error === "network"
            ? "تعذّر الوصول إلى خدمة تعرّف المتصفح. تحقّق من الإنترنت، أو استخدم تطبيق ثمار على الهاتف."
            : message || "تعذّر التعرّف على الصوت. أعد المحاولة.",
      );
      setListening(false);
      setMicPaused(true);
    };
    recognition.onend = () => {
      if (finishedRef.current) return;
      recognitionRef.current = null;
      if (recognitionErrorRef.current) {
        setListening(false);
        return;
      }
      if (micPausedRef.current || phaseRef.current !== "reciting") {
        setListening(false);
        return;
      }
      /* Chrome ينهي الجلسة بعد سكتة قصيرة: نعيد التشغيل تلقائيًا حتى ينهي المستخدم بـ ⏺️. */
      if (recognitionRestartsRef.current >= 8) {
        setError("توقّف التعرّف على الصوت بعد سكتة طويلة. اضغط ▶️ لتشغيل الميكروفون من جديد، أو ⏺️ للإنهاء.");
        setListening(false);
        setMicPaused(true);
        return;
      }
      recognitionRestartsRef.current += 1;
      window.setTimeout(() => {
        if (finishedRef.current || micPausedRef.current || phaseRef.current !== "reciting") return;
        if (recognitionRef.current) return;
        startWebRecognition();
      }, 250);
    };
    try {
      recognition.start();
      setListening(true);
      setMicPaused(false);
      /* عند طلب التشكيل/التجويد في المتصفح نلتقط الصوت أيضًا للمقارنة عند الإنهاء. */
      if (optionsRef.current.tashkeel || optionsRef.current.tajweed) {
        void startTasmeeMicCapture((samples) => {
          if (!finishedRef.current && samples.length) captureChunksRef.current.push(samples.slice());
        })
          .then((capture) => {
            if (finishedRef.current || phaseRef.current !== "reciting" || micPausedRef.current) {
              void capture.stop().catch(() => undefined);
              return;
            }
            asrMicRef.current = capture;
          })
          .catch(() => {
            setError("تم تعطيل ضبط التشكيل والتجويد: لم يُسمح بتسجيل الصوت للمقارنة. التسميع يستمر بشكل عادي.");
          });
      }
    } catch {
      setError("تعذّر بدء الاستماع. اضغط «ابدأ» مرة أخرى وتأكد من السماح باستخدام الميكروفون.");
      setListening(false);
      setMicPaused(true);
    }
  };

  /*
   * يبدأ الاستماع:
   * - المتصفح: تعرّف الصوت المدمج (Web Speech) دون تنزيل أي نموذج، وتُحمَّل آيات النطاق فقط.
   * - تطبيق الهاتف (أو متصفح بلا تعرّف مدمج): محرك Tilawa المضمَّن/المحلي مع ميكروفون جاهز من لمسة الزر.
   */
  const beginListening = async (preparedArg?: ReturnType<typeof prepareMicrophone> | null) => {
    if (!wordsRef.current.length) return;
    setError("");
    setOfflineNote("");
    const source = sourceRef.current;
    if (source === "web") {
      startWebRecognition();
      return;
    }
    let prepared = preparedArg ?? preparedMicRef.current ?? undefined;
    preparedMicRef.current = null;
    if (!prepared) {
      try {
        prepared = prepareMicrophone();
      } catch (error) {
        setError(micErrorMessage(error));
        setListening(false);
        setMicPaused(true);
        return;
      }
    }
    const mode = engineModeRef.current;
    /*
     * إيقاف الميكروفون مؤقتًا ثم تشغيله لا يبدأ تسجيلًا جديدًا: يُحتفظ بالمنسّق
     * وبالعيّنات المجمّعة، ويُضاف ما يُسجَّل بعد الاستئناف إلى التسجيل نفسه.
     */
    const existing = orchestratorRef.current;
    const orchestrator =
      existing && existing.mode === mode && existing.state === "recording"
        ? existing
        : new TasmeeOrchestrator(mode);
    if (orchestrator !== existing) {
      existing?.reset();
      orchestratorRef.current = orchestrator;
    }
    if (modeUsesQuranAsr(mode)) {
      setQaPhase("idle");
      setQaRun(null);
      setQaError("");
      setQaNote("");
    }
    /* وضع Quran ASR وحده: ميكروفون خام بلا Tilawa نهائيًا. */
    if (mode === "quran-asr") {
      try {
        setEngineLoading(true);
        const capture = await startTasmeeMicCapture((samples) => {
          orchestrator.tap(samples);
          if (samples.length) {
            let sum = 0;
            for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
            if (Math.sqrt(sum / samples.length) > 0.02) bumpSpeaking();
          }
        });
        asrMicRef.current = capture;
        setUsingOffline(true);
        setListening(true);
        setMicPaused(false);
      } catch (error) {
        setError(error instanceof Error ? error.message : "تعذّر بدء الميكروفون.");
      } finally {
        setEngineLoading(false);
      }
      return;
    }

    try {
      setEngineLoading(true);
      const tilawa = await loadTilawa();
      const scoped = wordsRef.current;
      const scopeSurahs = Array.from(new Set(scoped.map((word) => word.surah)));
      /*
       * أداء تلقائي: تثبيت الخطأ عند بدء الكلمة التالية بأسرع ما يمكن، وعتبة ثقة
       * تتكيّف مع سرعة القراءة المقاسة. لا يختار المستخدم سرعة ولا حدًّا للأخطاء.
       */
      const sampledWords = Math.max(1, wordsRef.current.length);
      const elapsedSec = Math.max(1, (Date.now() - startedAtRef.current) / 1000);
      const policy = adaptiveTasmeePolicy(sampledWords / elapsedSec);
      let active: TilawaSession;
      if (scopeSurahs.length === 1) {
        const ayahNumbers = scoped.filter((word) => word.surah === scopeSurahs[0]).map((word) => word.ayah);
        active = tilawa.startMemorization(
          { surah: scopeSurahs[0], fromAyah: Math.min(...ayahNumbers), toAyah: Math.max(...ayahNumbers) },
          policy,
        );
      } else {
        active = tilawa.startFreeRecitation(policy);
      }
      sessionRef.current = active;
      /*
       * صوت واحد يغذّي كل شيء: مقاطع 16 kHz تُجمع لفحص التشكيل/التجويد عند الحاجة،
       * وتذهب لمنسّق Quran ASR إن كان الوضع يستخدمه.
       */
      tapUnsubRef.current?.();
      tapUnsubRef.current = active.onAudio((chunk) => {
        if (!finishedRef.current) captureChunksRef.current.push(chunk.slice());
        if (modeUsesQuranAsr(mode)) orchestrator.tap(chunk, 16000);
      });
      unsubRef.current = active.subscribe((event: EngineEvent) => {
        if (event.type === "position") {
          const observed = event.observed && event.observed[0] ? event.observed[0].word : null;
          if (observed) markFromEngine(observed, true);
        } else if (event.type === "checker" && event.state === "confirmed") {
          if (/wrong_word|omitted_word|added_word|skipped_passage/.test(String(event.errorClass)) && event.location) {
            markFromEngine(event.location, false);
          }
        }
      });
      const mic = await tilawa.listen(active, {
        prepared,
        onLevel: (db) => {
          if (db > -38) bumpSpeaking();
        },
      });
      micRef.current = mic;
      prepared = undefined;
      setUsingOffline(true);
      setListening(true);
      setMicPaused(false);
    } catch (error) {
      try {
        prepared?.release();
      } catch {
        /* تجاهل */
      }
      const previous = sessionRef.current;
      sessionRef.current = null;
      if (previous) {
        try {
          previous.dispose();
        } catch {
          /* تجاهل */
        }
      }
      const message =
        error instanceof OfflineAssetsError
          ? error.message
          : error instanceof Error && /denied|unavailable|insecure-context|microphone/i.test(`${(error as { code?: string }).code ?? ""} ${error.name} ${error.message}`)
            ? micErrorMessage(error)
            : `تعذّر تجهيز التسميع الصوتي: ${error instanceof Error ? error.message : "خطأ غير معروف"}`;
      setError(message);
      setListening(false);
      setMicPaused(true);
    } finally {
      setEngineLoading(false);
    }
  };

  const start = async () => {
    if (phaseRef.current === "reciting" || preparing || loading) return;
    resetRun();
    setRevealAll(false);
    startedAtRef.current = Date.now();
    wordsRef.current = words;
    runAyahsRef.current = ayahs;
    orchestratorRef.current?.reset();
    orchestratorRef.current = null;
    setQaPhase("idle");
    setQaRun(null);
    setQaError("");
    setQaNote("");
    setError("");
    setCoach(null);
    setCoachInput("");
    coachCtxRef.current = null;
    statusesRef.current = new Array<WordStatus>(words.length).fill("pending");
    const opts = optionsForTasmeeLevel(tasmeeLevel);
    optionsRef.current = opts;

    /*
     * مصدر الصوت:
     * - في المتصفح مع تعرّف مدمج: Web Speech فقط — لا يُنزَّل أي نموذج، وتُحمَّل آيات النطاق المحدد فقط.
     * - في تطبيق الهاتف أو متصفح بلا تعرّف مدمج: محرك Tilawa المحلي.
     */
    /*
     * مصدر الصوت:
     * - في المتصفح مع تعرّف مدمج: Web Speech فوري (بدون تنزيل).
     * - في تطبيق الهاتف أو متصفح بلا تعرّف مدمج: محرك Tilawa المحلي.
     */
    const source: "web" | "tilawa" = (isNativeApp() || !hasSpeechRecognition()) ? "tilawa" : "web";
    sourceRef.current = source;
    releasePreparedMic();
    if (source === "tilawa") {
      /* يجب تجهيز الميكروفون داخل لمسة الزر نفسها (مطلوب على iOS وبعض المتصفحات). */
      try {
        preparedMicRef.current = prepareMicrophone();
        preparedMicRef.current.stream.catch(() => undefined);
      } catch (error) {
        setError(micErrorMessage(error));
        return;
      }
    }
    setPhase("reciting");

    /* محرك محلي (Tilawa): تجهيز النموذج (إن لزم) ثم بدء الاستماع. */

    const prepRef = { label: "استعد للقراءة…", progress: 1 as number | null, seconds: 3 };
    const syncPrep = () => {
      setPreparing({ label: prepRef.label, progress: prepRef.progress, seconds: prepRef.seconds });
    };
    let loadFailed = false;
    const tasks: Promise<void>[] = [];

    /* عند اختيار الضبط الدقيق: يُحمَّل نموذج التشكيل والتجويد فقط عند البدء (في الخلفية). */
    if (opts.tashkeel || opts.tajweed) {
      const initial = getTajweedV2Snapshot();
      prepRef.label =
        initial.state === "ready"
          ? "جارٍ تجهيز نموذج التشكيل والتجويد…"
          : "جارٍ تنزيل نموذج التشكيل والتجويد (٢٣ م.ب) مرة واحدة…";
      prepRef.progress = initial.progress;
      syncPrep();
      const unsub = subscribeTajweedV2((snap) => {
        if (snap.state === "ready") return;
        prepRef.label =
          snap.state === "loading"
            ? "جارٍ تجهيز نموذج التشكيل والتجويد…"
            : "جارٍ تنزيل نموذج التشكيل والتجويد (٢٣ م.ب) مرة واحدة…";
        prepRef.progress = snap.progress;
        syncPrep();
      });
      const tajweedTask = (async () => {
        try {
          await loadTajweedV2ModelBytes();
          await loadTajweedV2Engine();
        } catch {
          /* فشل تنزيل النموذج لا يوقف التسميع. */
        }
        unsub();
      })();
      void tajweedTask;
    }

    /* محرك Tilawa المحلي: يُجهَّز في الخلفية مع إظهار التقدّم الحقيقي. */
    if (source === "tilawa") {
      setEngineLoading(true);
      prepRef.label = "جارٍ تجهيز محرك التسميع…";
      prepRef.progress = 0.02;
      syncPrep();
      const tilawaTask = (async () => {
        try {
          await loadTilawa((p) => {
            const frac = Number.isFinite(p.fraction) ? Math.max(0, Math.min(1, p.fraction)) : 0;
            const done = frac >= 0.999 || Boolean((p as { fromCache?: boolean }).fromCache);
            prepRef.label = done ? "جارٍ تجهيز محرك التسميع…" : "جارٍ تنزيل محرك التسميع مرة واحدة…";
            prepRef.progress = Math.max(0.02, frac);
            syncPrep();
          });
        } catch (error) {
          loadFailed = true;
          releasePreparedMic();
          setEngineLoading(false);
          setPreparing(null);
          setError(
            `تعذّر تجهيز محرك التسميع: ${error instanceof Error ? error.message : "خطأ غير معروف"}`,
          );
          setPhase("config");
          throw error;
        }
        setEngineLoading(false);
      })();
      tasks.push(tilawaTask);
    }

    /* عدّ تنازلي (≈2 ث) يجري بالتوازي مع التحميل. */
    const countdownPromise = (async () => {
      for (let seconds = 3; seconds >= 1; seconds -= 1) {
        prepRef.seconds = seconds;
        if (tasks.length === 0) prepRef.label = "استعد للقراءة…";
        syncPrep();
        await new Promise((resolve) => window.setTimeout(resolve, 650));
      }
      prepRef.seconds = 0;
      syncPrep();
    })();

    try {
      await Promise.all([...tasks, countdownPromise]);
    } catch {
      /* الأخطاء تُعالَج داخل tasks. */
      return;
    }
    if (loadFailed) return;

    setPreparing(null);
    await beginListening();
  };

  /* بديل يدوي إن فشل تعرّف المتصفح: ينتقل إلى محرك Tilawa المحلي مع إبقاء نفس الكلمات والحالة. */
  const fallbackToLocalEngine = () => {
    if (finishedRef.current) return;
    stopEngine();
    sourceRef.current = "tilawa";
    try {
      preparedMicRef.current = prepareMicrophone();
      preparedMicRef.current.stream.catch(() => undefined);
    } catch (error) {
      setError(micErrorMessage(error));
      return;
    }
    setError("");
    setMicPaused(false);
    void beginListening();
  };

  const pauseListening = () => {
    if (finishedRef.current) return;
    stopEngine();
    setMicPaused(true);
  };

  const resumeListening = () => {
    if (finishedRef.current) return;
    setError("");
    if (sourceRef.current === "tilawa") {
      try {
        releasePreparedMic();
        preparedMicRef.current = prepareMicrophone();
        preparedMicRef.current.stream.catch(() => undefined);
      } catch (error) {
        setError(micErrorMessage(error));
        return;
      }
    }
    setMicPaused(false);
    void beginListening();
  };

  const repeatWord = () => {
    const back = Math.max(0, cursorRef.current - 1);
    const next = statusesRef.current.slice();
    next[back] = "pending";
    delete spokenRef.current[back];
    statusesRef.current = next;
    cursorRef.current = back;
    setStatuses(next);
    setPreview(null);
    setCursor(back);
  };

  /* الضغط على الكلمة الخاطئة في صفحة المصحف: نطقها الصحيح (قابل للتكرار). */
  useEffect(() => {
    const onWord = (event: Event) => {
      const detail = (event as CustomEvent<{ index?: number; action?: string } | null>).detail;
      if (!detail || detail.action !== "play" || typeof detail.index !== "number") return;
      speakGuide(detail.index);
    };
    window.addEventListener("thimar:tasmee-word", onWord);
    return () => window.removeEventListener("thimar:tasmee-word", onWord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previousAyah = () => {
    const list = statusesRef.current;
    let at = cursorRef.current - 1;
    while (at > 0 && wordsRef.current[at]?.ayah === wordsRef.current[Math.max(0, cursorRef.current - 1)]?.ayah) at -= 1;
    const ayahNo = wordsRef.current[Math.max(0, at)]?.ayah ?? 1;
    let start = Math.max(0, at);
    while (start > 0 && wordsRef.current[start - 1]?.ayah === ayahNo) start -= 1;
    const next = list.slice();
    for (let index = start; index < next.length; index += 1) next[index] = "pending";
    statusesRef.current = next;
    cursorRef.current = start;
    spokenRef.current = {};
    setStatuses(next);
    setPreview(null);
    setCursor(start);
  };

  const playCorrect = (global: number) => {
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    audio.src = ayahAudioUrl(reciterId, global);
    audio.playbackRate = playbackSpeed;
    audio.currentTime = 0;
    void audio.play().catch(() => setError("تعذّر تشغيل التلاوة. تحقّق من الاتصال."));
  };

  const shown = preview ?? statuses;
  const qaFlagged = qaRun ? qaRun.assessment.items.filter((item) => item.kind !== "match") : [];
  const warnCount = useMemo(() => statuses.filter((status) => status === "warn").length, [statuses]);

  /* يظهر شريط التحكم مؤقتًا عند لمس الكلمة أو الشاشة ثم يختفي تلقائيًا. */
  const showBarTemporarily = () => {
    setBarVisible(true);
    if (barTimerRef.current) window.clearTimeout(barTimerRef.current);
    barTimerRef.current = window.setTimeout(() => setBarVisible(false), 4000);
  };

  useEffect(() => {
    if (phase !== "reciting" || !inline) return;
    const onPointer = () => showBarTemporarily();
    window.addEventListener("pointerdown", onPointer, true);
    showBarTemporarily();
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      if (barTimerRef.current) window.clearTimeout(barTimerRef.current);
    };
  }, [phase, inline]);

  const prepOverlay = preparing ? (
    <div className="tasmee-prep" role="status" aria-live="polite">
      <div className="tasmee-prep-card">
        <span className="tasmee-prep-label">{preparing.label}</span>
        {preparing.seconds > 0 ? <strong className="tasmee-prep-count">{arabicNumber(preparing.seconds)}</strong> : null}
        {preparing.progress !== null ? (
          <span className="tasmee-prep-bar" aria-hidden="true">
            <i style={{ width: `${Math.round(Math.min(1, Math.max(0, preparing.progress)) * 100)}%` }} />
          </span>
        ) : null}
        <small>{preparing.seconds > 1 ? "ثانية تقديرية" : "جارٍ التجهيز…"}</small>
      </div>
    </div>
  ) : null;

  /* أثناء التسميع على المصحف: مستطيل صغير في الأسفل فيه فقط إنهاء ⏺️ وإيقاف/تشغيل ▶️⏸️. */
  if (phase === "reciting" && inline) {
    return (
      <>
        {prepOverlay}
        <div className={`tasmee-recorder-wrap${barVisible ? "" : " is-hidden"}`} role="group" aria-label="تسميع">
          <div className="tasmee-recorder-bar">
            <button
              type="button"
              className={`tasmee-recorder-btn${micPaused ? " is-resume" : ""}`}
              title={micPaused ? "تشغيل الميكروفون" : "إيقاف مؤقت"}
              aria-label={micPaused ? "تشغيل الميكروفون" : "إيقاف مؤقت"}
              disabled={Boolean(preparing)}
              onClick={() => (micPaused ? resumeListening() : pauseListening())}
            >
              {micPaused ? "▶️" : "⏸️"}
            </button>
            <button
              type="button"
              className="tasmee-recorder-btn is-stop"
              title="إنهاء المحاكاة"
              aria-label="إنهاء المحاكاة"
              disabled={Boolean(preparing)}
              onClick={() => finish("أُنهي التسميع يدويًا.")}
            >
              ⏺️
            </button>
          </div>
          {(() => {
            /* الكلمة الصحيحة للتلميح الأخضر: آخر كلمة خاطئة في الموضع الصحيح من المصحف. */
            let lastBad = -1;
            for (let i = statuses.length - 1; i >= 0; i -= 1) {
              if (statuses[i] === "bad") { lastBad = i; break; }
            }
            const fixWord = lastBad >= 0 ? words[lastBad] : undefined;
            if (!fixWord || preparing) return null;
            return (
              <span className="tasmee-recorder-fix" role="status" aria-live="polite">
                الصواب: <strong>{fixWord.text}</strong>
              </span>
            );
          })()}
          {!preparing ? (
            <span className="tasmee-recorder-note" role="status" aria-live="polite">
              {micPaused
                ? "الميكروفون متوقف — اضغط ▶️ للمتابعة"
                : listening
                  ? usingOffline
                    ? "● يستمع الآن — يعمل دون إنترنت"
                    : "● يستمع الآن — تعرّف المتصفح"
                  : engineLoading
                    ? "جارٍ تجهيز التسميع الصوتي…"
                    : "○ جارٍ التشغيل…"}
            </span>
          ) : null}
          {error && !preparing ? (
            <span className="tasmee-recorder-error" role="alert">
              {error}
              {sourceRef.current === "web" ? (
                <button type="button" className="tasmee-error-action" onClick={fallbackToLocalEngine}>
                  تشغيل المحرك المحلي
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
    {prepOverlay}
    <div className={phase === "result" ? "mushaf-tasmee-layer" : (inline ? "mushaf-tasmee-inline" : "mushaf-tasmee-layer")} role={phase === "result" ? "dialog" : (inline ? undefined : "dialog")} aria-modal={phase === "result" ? true : (inline ? undefined : true)} aria-label="تسميع المصحف">
      <div className="mushaf-tasmee-panel">
        <div className="mushaf-tasmee-head">
          <h3>{phase === "result" ? "نتيجة التسميع" : "تسميع"}</h3>
          <button type="button" className="mushaf-tasmee-close" onClick={() => { stopEngine(); onClose(); }} aria-label="إغلاق">
            ×
          </button>
        </div>

        {phase === "config" ? (
          <div className="mushaf-tasmee-config">
            <p className="mushaf-tasmee-hint">
              {"اختر نطاق التسميع ثم ابدأ؛ ستُخفى الآيات وتُكشف كلمةً كلمة أثناء النطق."}
            </p>
            <div className="mushaf-tasmee-scopes" role="group" aria-label="نطاق التسميع">
              {[
                { id: "selection" as TasmeeScope, label: `الآيات المحددة (${arabicNumber(selection.length)})`, disabled: !selection.length },
                { id: "page" as TasmeeScope, label: `الصفحة ${arabicNumber(page)} كاملة`, disabled: false },
                { id: "surah" as TasmeeScope, label: `سورة ${surahs[selectedSurah - 1]?.name ?? selectedSurah} كاملة`, disabled: false },
              ].map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`mushaf-tasmee-scope${scope === option.id ? " is-active" : ""}`}
                  disabled={option.disabled}
                  onClick={() => setScope(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {scope === "surah" ? (
              <label className="mushaf-tasmee-surah-pick">
                <span>اختر السورة</span>
                <select value={selectedSurah} onChange={(e) => setSelectedSurah(Number(e.target.value))}>
                  {surahs.map((s, i) => (
                    <option key={i + 1} value={i + 1}>{`${i + 1}. ${s.name}`}</option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className="mushaf-tasmee-checks" role="radiogroup" aria-label="مستوى الضبط الدقيق">
              {TASMEE_LEVELS.map((level) => (
                <label key={level.id} className="mushaf-tasmee-check">
                  <input
                    type="radio"
                    name="tasmee-level"
                    value={level.id}
                    checked={tasmeeLevel === level.id}
                    onChange={() => {
                      setTasmeeLevel(level.id);
                      writeTasmeeLevel(level.id);
                    }}
                  />
                  <span>
                    <strong>{level.title}</strong>
                    <small>{level.hint}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="mushaf-tasmee-hint">
              الأداء تلقائي على أسرع وتيرة تناسب سرعة قراءتك، والأخطاء تُحسب تلقائيًا بلا حد أقصى.
              {checkTashkeel || checkTajweed
                ? nativeApp
                  ? " نموذج التشكيل والتجويد مضمَّن مع نسخة الهاتف، فلا يُنزَّل شيء."
                  : " في المتصفح يُنزَّل نموذج التشكيل والتجويد (٢٣ م.ب) مرة واحدة عند البدء ويُحفظ محليًا؛ التسميع العادي بدون هذين الخيارين لا ينزّل أي نموذج."
                : ""}
            </p>

            <p className="mushaf-tasmee-summary">
              {loading
                ? "جارٍ تحميل الآيات…"
                : `${arabicNumber(words.length)} كلمة • ${arabicNumber(ayahs.length)} آية • ${scopeLabel(scope)}`}
            </p>
            {loadError ? <p className="mushaf-tasmee-error">{loadError}</p> : null}
            <p className="mushaf-tasmee-hint">
              {!modeUsesTilawa(engineMode)
                ? "في هذا الوضع يُسجَّل التسميع كاملًا ثم يُقيَّم محليًا بعد الإنهاء."
                : nativeApp
                  ? "التسميع يعمل داخل التطبيق مباشرة؛ يبدأ فورًا دون إنترنت ولا ينزّل أي ملف."
                  : supported
                    ? "في المتصفح: التسميع يستخدم تعرّف الصوت المدمج دون تنزيل أي نموذج، ويُحمَّل فقط نص الآيات المحددة. يحتاج اتصالًا بالإنترنت لتعرّف المتصفح."
                    : "متصفحك لا يدعم تعرّف الصوت المدمج؛ سيُجهَّز المحرك المحلي عند البدء (تنزيل مرة واحدة). الأفضل استخدام Chrome أو تطبيق ثمار على الهاتف."}
            </p>
            {error ? (
              <p className="mushaf-tasmee-error" role="alert">
                {error}
              </p>
            ) : null}
            {engineStatus.state === "loading" ? (
              <p className="mushaf-tasmee-summary">
                {`جارٍ تجهيز التسميع الصوتي… ${arabicNumber(Math.round(engineStatus.progress * 100))}%`}
              </p>
            ) : null}
            {engineStatus.state === "ready" ? (
              <p className="mushaf-tasmee-summary" style={{ color: "var(--success)" }}>
                {`التسميع الصوتي جاهز — يبدأ التسميع فورًا.`}
              </p>
            ) : null}
            {engineStatus.state === "error" ? (
              <div>
                <p className="mushaf-tasmee-error">
                  "تعذّر تجهيز التسميع الصوتي. أعد المحاولة، وإن تكرّر فأعد تثبيت التطبيق."
                </p>
                <button type="button" className="ghost-button" onClick={() => void retryTilawaPreload().catch(() => undefined)}>
                  إعادة المحاولة محليًا
                </button>
              </div>
            ) : null}
            <div className="mushaf-tasmee-actions">
              <button type="button" className="primary-button" onClick={() => void start()} disabled={loading || !words.length}>
                ابدأ
              </button>
              <button type="button" className="ghost-button" onClick={onClose}>إلغاء</button>
            </div>
          </div>
        ) : null}

        {phase === "reciting" ? (
          <>
            <div className="mushaf-tasmee-bar">
              <span>{`${scopeLabel(scope)} • ${arabicNumber(Math.min(cursor, total))} / ${arabicNumber(total)} كلمة`}</span>
              <span className="mushaf-tasmee-listening">{micPaused ? "⏸ متوقف" : listening ? "● يستمع" : "○ متوقف"}</span>
              <span className="mushaf-tasmee-counter">
                {`أخطاء: ${arabicNumber(wrongCount)}`}
                {warnCount ? ` • تنبيهات: ${arabicNumber(warnCount)}` : ""}
              </span>
            </div>
            {offlineNote ? <p className="mushaf-tasmee-error">{offlineNote}</p> : null}
            <div className="mushaf-tasmee-words" ref={listRef}>
              {words.map((word, index) => {
                const status = shown[index] ?? "pending";
                const isCurrent = index === cursor && status === "pending";
                const shownText = status === "pending" && revealAll;
                const isNewAyah = index === 0 || words[index - 1]?.ayah !== word.ayah || words[index - 1]?.surah !== word.surah;
                return (
                  <span key={`${word.surah}:${word.ayah}:${index}`} className="mushaf-tasmee-word-wrap">
                    {isNewAyah ? (
                      <span className="mushaf-tasmee-ayah-ref">
                        {`${surahNameOfNumber(word.surah)} ${arabicNumber(word.ayah)}`}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      data-word={index}
                      className={`mushaf-tasmee-word is-${status}${isCurrent ? " is-current" : ""}${shownText ? " is-shown" : ""}`}
                      onClick={() => {
                        if (phase !== "reciting") return;
                        const next = statusesRef.current.slice();
                        next[index] = next[index] === "bad" ? "pending" : "bad";
                        statusesRef.current = next;
                        cursorRef.current = index + 1;
                        setStatuses(next);
                        setCursor(index + 1);
                      }}
                      title={
                        status === "bad"
                          ? "خطأ — اضغط لإلغاء العلامة"
                          : status === "warn"
                            ? "تنبيه تشكيل أو تجويد — اضغط لإلغاء العلامة"
                            : "اضغط لتعليم الخطأ يدويًا"
                      }
                    >
                      {word.text}
                      {status === "ok" ? <span className="mushaf-tasmee-tick" aria-hidden="true">✓</span> : null}
                    </button>
                  </span>
                );
              })}
            </div>
            {interim ? <p className="mushaf-tasmee-live">{`يستمع… ${interim}`}</p> : null}
            {error ? (
              <p className="mushaf-tasmee-error" role="alert">
                {error}
                {sourceRef.current === "web" ? (
                  <button type="button" className="mushaf-tasmee-play" onClick={fallbackToLocalEngine}>
                    تشغيل المحرك المحلي
                  </button>
                ) : null}
              </p>
            ) : null}
            <div className="mushaf-tasmee-actions is-sticky">
              <button type="button" className="ghost-button" onClick={repeatWord}>إعادة الكلمة</button>
              <button type="button" className="ghost-button" onClick={repeatCurrentAyah}>تكرار الآية</button>
              <button type="button" className="ghost-button" onClick={repeatPassage}>تكرار المقطع</button>
              <button type="button" className="ghost-button" onClick={previousAyah}>الآية السابقة</button>
              <button type="button" className="ghost-button" onClick={() => setRevealAll((value) => !value)}>
                {revealAll ? "إخفاء النص" : "كشف النص"}
              </button>
              <button type="button" className="ghost-button" onClick={() => (micPaused ? resumeListening() : pauseListening())}>
                {micPaused ? "▶️ تشغيل الميكروفون" : "⏸️ إيقاف الميكروفون"}
              </button>
              <button type="button" className="primary-button" onClick={() => finish("أُنهي التسميع يدويًا.")}>إنهاء</button>
            </div>
          </>
        ) : null}

        {phase === "result" && session ? (
          <div className="mushaf-tasmee-result">
            <p className="mushaf-tasmee-score">
              {`الأخطاء ${arabicNumber(session.wrong)} من ${arabicNumber(session.total)} كلمة`}
              <strong>{`${arabicNumber(session.accuracy)}%`}</strong>
            </p>
            <p className="mushaf-tasmee-hint">
              {`${scopeLabel(session.scope)} • صفحة ${arabicNumber(session.page)} • ${arabicNumber(session.durationSec)} ثانية`}
            </p>
            {reason ? <p className="mushaf-tasmee-summary">{reason}</p> : null}
            <div className="mushaf-tasmee-coach" aria-live="polite">
              <h4>رفيق التسميع الذكي</h4>
              {coachLoading && !coach ? <p className="mushaf-tasmee-summary">يفكّر معك…</p> : null}
              {coach ? (
                <>
                  <p className="mushaf-tasmee-coach-text">{coach.text}</p>
                  {coachLoading ? <p className="mushaf-tasmee-hint">يفكّر في سؤالك…</p> : null}
                  <div className="mushaf-tasmee-coach-actions">
                    {hasEgyptianVoice ? (
                      <button type="button" className="mushaf-tasmee-play" onClick={() => speakCompanion(coach.text)}>
                        🔊 اسمع الرد
                      </button>
                    ) : null}
                    <small>{coach.source === "ai" ? "رد ذكي عبر خادم ثمار" : "رد محلي دون إنترنت"}</small>
                  </div>
                  {isGeminiLiveSupported() && geminiAvailable ? (
                    <div className="mushaf-tasmee-coach-actions" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className={geminiLiveActive ? "primary-button" : "ghost-button"}
                        onClick={() => (geminiLiveActive ? stopGeminiLive() : void startGeminiLive())}
                      >
                        {geminiLiveActive ? "⏹️ إيقاف المحادثة الصوتية" : "🎙️ محادثة صوتية مع رفيق ثمار (Gemini)"}
                      </button>
                      <small>محادثة صوتية عبر Gemini Live — منفصلة عن تصحيح التلاوة</small>
                      {geminiLiveText ? <p className="mushaf-tasmee-hint" style={{ whiteSpace: "pre-wrap" }}>{geminiLiveText}</p> : null}
                    </div>
                  ) : null}
                </>
              ) : null}
              <form
                className="mushaf-tasmee-coach-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const question = coachInput.trim();
                  if (!question || coachLoading) return;
                  setCoachInput("");
                  void askCoach(question);
                }}
              >
                <input
                  value={coachInput}
                  onChange={(event) => setCoachInput(event.target.value)}
                  placeholder="اسأل رفيق التسميع… كيف أثبّت الآيات؟"
                  aria-label="سؤال لرفيق التسميع"
                />
                <button type="submit" className="ghost-button" disabled={coachLoading || !coachInput.trim()}>
                  إرسال
                </button>
              </form>
            </div>
            <label className="mushaf-tasmee-field">
              <span>الشيخ لنطق الأخطاء</span>
              <select value={reciterId} onChange={(e) => setReciterId(e.target.value)}>
                {reciters.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "8px 0" }}>
              <span className="mushaf-tasmee-hint">سرعة النطق</span>
              <input type="range" min={0.5} max={2} step={0.05} value={playbackSpeed} onChange={(e) => setPlaybackSpeed(Number(e.target.value))} />
              <span className="mushaf-tasmee-hint">{playbackSpeed.toFixed(2)}×</span>
            </div>
            <h4>الكلمات (أحمر: خطأ · أصفر: تشكيل أو تجويد · أخضر: صحيح)</h4>
            <div className="mushaf-tasmee-words">
              {words.map((word, index) => {
                const status = statuses[index] ?? "pending";
                return (
                  <span
                    key={`result-${word.surah}:${word.ayah}:${index}`}
                    className={`mushaf-tasmee-word is-${status}`}
                  >
                    {word.text}
                  </span>
                );
              })}
            </div>
            <h4>الكلمات التي أخطأ فيها</h4>
            {session.mistakes.length ? (
              <ul className="mushaf-tasmee-mistakes">
                {session.mistakes.map((item, index) => (
                  <li key={`${item.word}-${index}`}>
                    <span className="mushaf-tasmee-mistake-word">{item.word}</span>
                    <span className="mushaf-tasmee-mistake-ref">
                      {`${surahNameOfNumber(item.surah)} ${arabicNumber(item.ayah)}`}
                    </span>
                    {item.spoken ? <span className="mushaf-tasmee-mistake-spoken">{`سمعت: ${item.spoken}`}</span> : null}
                    <button type="button" className="mushaf-tasmee-play" onClick={() => {
                      const a = ayahs.find((x) => x.surah === item.surah && x.ayah === item.ayah) || ayahs.find((x) => x.global === item.global);
                      const total = a ? a.text.split(/\s+/).filter(Boolean).length : 1;
                      const words = a ? a.text.split(/\s+/).filter(Boolean) : [];
                      const idx = Math.max(0, words.findIndex((w) => w === item.word));
                      void playWordSlice(item.global, idx >= 0 ? idx : 0, total, 1);
                    }} title="سماع الكلمة وحدها">
                      الكلمة
                    </button>
                    <button type="button" className="mushaf-tasmee-play" onClick={() => {
                      const a = ayahs.find((x) => x.surah === item.surah && x.ayah === item.ayah) || ayahs.find((x) => x.global === item.global);
                      const total = a ? a.text.split(/\s+/).filter(Boolean).length : 1;
                      const words = a ? a.text.split(/\s+/).filter(Boolean) : [];
                      const idx = Math.max(0, words.findIndex((w) => w === item.word));
                      void playWordSlice(item.global, idx >= 0 ? idx : 0, total, 2);
                    }} title="سماع الكلمة مع التي تليها">
                      + التالية
                    </button>
                    <button type="button" className="mushaf-tasmee-play" onClick={() => playCorrect(item.global)} title="سماع الآية كاملة">
                      الآية
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mushaf-tasmee-summary">لا أخطاء — تسميع متقن ما شاء الله.</p>
            )}
            {session.warnings?.length ? (
              <>
                <h4>تنبيهات التشكيل والتجويد (أصفر)</h4>
                <ul className="mushaf-tasmee-mistakes is-warn-list">
                  {session.warnings.map((item, index) => (
                    <li key={`${item.word}-warn-${index}`}>
                      <span className="mushaf-tasmee-mistake-word">{item.word}</span>
                      <span className="mushaf-tasmee-mistake-ref">
                        {`${surahNameOfNumber(item.surah)} ${arabicNumber(item.ayah)}`}
                      </span>
                      <span className="mushaf-tasmee-mistake-spoken">
                        {item.issue === "tashkeel" ? "ضبط التشكيل" : "ضبط التجويد"}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {modeUsesQuranAsr(engineMode) ? (
              <div className="mushaf-tasmee-qa">
                <h4>تقييم التسجيل</h4>
                {qaPhase === "loading" ? (
                  <p className="mushaf-tasmee-summary">جارٍ تقييم التسجيل محليًا…</p>
                ) : null}
                {qaPhase === "error" ? <p className="mushaf-tasmee-error">{qaError}</p> : null}
                {qaPhase === "ready" && qaRun ? (
                  <>
                    <p className="mushaf-tasmee-summary">
                      {`كلمات منطوقة ${arabicNumber(qaRun.transcription.words.length)} • محاذاة ${arabicNumber(Math.round(qaRun.assessment.accuracy * 100))}% • ثقة ${qaRun.assessment.meanConfidence.toFixed(2)}`}
                    </p>
                    <p className="mushaf-tasmee-hint">
                      {`صحيح ${arabicNumber(qaRun.assessment.counts.match)} • استبدال ${arabicNumber(qaRun.assessment.counts.substitution)} • حذف ${arabicNumber(qaRun.assessment.counts.omission)} • تكرار ${arabicNumber(qaRun.assessment.counts.repetition)} • غير مؤكد ${arabicNumber(qaRun.assessment.uncertain)}`}
                    </p>
                    <p className="mushaf-tasmee-hint">
                      {`مؤكد ${arabicNumber(qaRun.assessment.confirmedErrors)} • غير مؤكد ${arabicNumber(qaRun.assessment.uncertain)} • ${arabicNumber(Math.round(qaRun.timing.transcribeMs))} م.ث • نموذج ${arabicNumber(Math.round(qaRun.engine.modelBytes / 1048576))} م.ب`}
                    </p>
                    {qaNote ? <p className="mushaf-tasmee-summary">{qaNote}</p> : null}
                    {qaRun.assessment.transitions.filter((transition) => transition.kind !== "sequential").length ? (
                      <ul className="mushaf-tasmee-mistakes">
                        {qaRun.assessment.transitions
                          .filter((transition) => transition.kind !== "sequential")
                          .map((transition, index) => (
                            <li key={`qa-transition-${index}`}>
                              <span className="mushaf-tasmee-mistake-word">
                                {QA_TRANSITION_LABELS[transition.kind] ?? transition.kind}
                              </span>
                              <span className="mushaf-tasmee-mistake-ref">
                                {`${surahNameOfNumber(transition.from.surah)} ${arabicNumber(transition.from.ayah)} ← ${surahNameOfNumber(transition.to.surah)} ${arabicNumber(transition.to.ayah)}`}
                              </span>
                              <span className="mushaf-tasmee-mistake-spoken">
                                {transition.certain ? "مؤكد" : "غير مؤكد"}
                              </span>
                            </li>
                          ))}
                      </ul>
                    ) : null}
                    {qaFlagged.length ? (
                      <ul className="mushaf-tasmee-mistakes">
                        {qaFlagged.map((item, index) => (
                          <li key={`qa-item-${index}`}>
                            <span className="mushaf-tasmee-mistake-word">
                              {QA_KIND_LABELS[item.kind] ?? item.kind}
                            </span>
                            <span className="mushaf-tasmee-mistake-ref">
                              {item.ref
                                ? `${surahNameOfNumber(item.ref.surah)} ${arabicNumber(item.ref.ayah)} • كلمة ${arabicNumber(item.ref.word)}`
                                : "بلا موضع"}
                            </span>
                            {item.ref ? (
                              <span className="mushaf-tasmee-mistake-word">{item.ref.text}</span>
                            ) : null}
                            {item.spoken ? (
                              <span className="mushaf-tasmee-mistake-spoken">{`سمع: ${item.spoken}`}</span>
                            ) : null}
                            <span className="mushaf-tasmee-mistake-spoken">
                              {item.certain ? "مؤكد" : `غير مؤكد (${item.confidence.toFixed(2)})`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mushaf-tasmee-summary">لا مخالفات في النص المسموع.</p>
                    )}
                    <p className="mushaf-tasmee-live">{qaRun.transcription.text}</p>
                    <p className="mushaf-tasmee-hint">
                      تقييم مستقل عن التتبّع المباشر؛ لا تُدمج نتائجه مع علاماته ولا يُرسل أي صوت خارج الجهاز.
                    </p>
                  </>
                ) : null}
              </div>
            ) : null}
            <p className="mushaf-tasmee-saved">حُفظت النتيجة كاملة في أرشيف المصحف.</p>
            <div className="mushaf-tasmee-actions">
              <button type="button" className="primary-button" onClick={() => { orchestratorRef.current?.reset(); orchestratorRef.current = null; setQaPhase("idle"); setQaRun(null); setQaError(""); setQaNote(""); setCoach(null); setCoachInput(""); setCoachLoading(false); setError(""); setPhase("config"); resetRun(); }}>
                إعادة التسميع
              </button>
              <button type="button" className="ghost-button" onClick={onClose}>إغلاق</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
    </>
  );
}
