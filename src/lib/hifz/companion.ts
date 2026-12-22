/*
 * «رفيق الحفظ» — مساعد ذكي داخل نظام الحفظ.
 * - المحادثة النصية تعمل دائمًا (محليًا دون إنترنت، ومع Gemini عبر الخادم الآمن).
 * - الصوت عبر Web Speech API (كلام مسموع)، ومتى توفر التعرف الصوتي للإدخال.
 * - لا يرسل أي بيانات شخصية: أرقام أداء مجمّعة فقط، والمفتاح يبقى على الخادم.
 * - لا يُستخدم نموذج المحادثة للحكم على صحة القرآن؛ التسميع يقيمه محرك مستقل.
 */

import { aiChat, checkAiAvailability } from "../ai";
import type { HifzState, HifzPlan } from "./types";
import {
  computeStats,
  dueReviewItems,
  ERROR_THRESHOLD,
  intensiveReviewItems,
  updatePlan,
  addAudit,
  newId,
} from "./engine";
import { dateKey, daysBetweenKeys, surahNameOf } from "./quranMeta";

export type CompanionMood = "enthusiastic" | "tired" | "struggling" | "progress" | "frustrated" | "neutral";

const MOOD_LABEL: Record<CompanionMood, string> = {
  enthusiastic: "متحمس",
  tired: "متعب",
  struggling: "يجد صعوبة",
  progress: "يتقدم",
  frustrated: "محبط",
  neutral: "عادي",
};

/** يستنتج الأسلوب من كلام المستخدم وأدائه فقط — دون ادعاء تشخيص الحالة النفسية. */
export function detectMood(text: string, state: HifzState): CompanionMood {
  const t = text || "";
  if (/(تعبت|تعبان|مرهق|نعسان|مو قادر|ما أقدر|مش قادر|مليت|زهقت|مللت)/.test(t)) return "tired";
  if (/(فشلت|ما حفظت|ما أقدر أحفظ|صعب|صعبة|ما أثبت|أنسى|انسى|مش فاهم|ما فهمت|زفت|تعبان نفسيًا)/.test(t)) return "struggling";
  if (/(محبط|زعلان|ضايق|حزين|ما في فايدة|مافي فائدة|يئست|تحطمت|فقدت الأمل)/.test(t)) return "frustrated";
  if (/(حماس|متحمس|جاهز|يلا|هيا|ابدأ|أبي أحفظ|ودي أحفظ|مستعد|أنجز|إنجاز)/.test(t)) return "enthusiastic";
  if (/(أتقنت|خلصت|حفظت|أنهيت|راجعت|أنجزت|خلص|تقدمت|وصلت)/.test(t)) return "progress";
  const recent = state.attempts.slice(-4);
  if (recent.length >= 3) {
    const failed = recent.filter((a) => a.errorRate > ERROR_THRESHOLD).length;
    if (failed >= 2) return "struggling";
    if (recent.every((a) => a.passed)) return "progress";
  }
  return "neutral";
}

const MOOD_INSTRUCTIONS: Record<CompanionMood, string> = {
  enthusiastic: "المستخدم متحمس: كن مشجعًا ومليئًا بالطاقة الإيجابية، واقترح خطوة عملية واحدة للتقدم.",
  tired: "المستخدم يبدو متعبًا: كن هادئًا ولطيفًا، واقترح جلسة قصيرة أو راحة قصيرة ثم آية واحدة.",
  struggling: "المستخدم يجد صعوبة: كن صبورًا واشرح خطوة بخطوة، وقدّم طريقة حفظ مبسطة ومثالًا عمليًا.",
  progress: "المستخدم يتقدم: اعترف بتقدمه بلطف وكن أكثر احترافية، واقترح الخطوة التالية المناسبة.",
  frustrated: "المستخدم يشعر بالإحباط: قدّم دعمًا دافئًا دون لوم أو ضغط، وذكّره بأن التقدم يحتاج وقتًا وأنه يستطيع البدء بخطوة صغيرة.",
  neutral: "كن رفيقًا دافئًا عمليًا مختصرًا، واذكر له خطوة واحدة مفيدة.",
};

export function companionStatsText(state: HifzState, now = Date.now()): string {
  const stats = computeStats(state, now);
  const due = dueReviewItems(state, now);
  const hard = state.hardAyahs.filter((h) => !h.mastered);
  const recent = state.attempts.slice(-5);
  const avg = recent.length ? Math.round((recent.reduce((s, a) => s + a.accuracy, 0) / recent.length) * 100) : null;
  const lines = [
    `المستوى الحالي: ${stats.levelName} (${stats.level} من 6)`,
    `آيات محفوظة: ${stats.memorized}، متقنة: ${stats.mastered}، تحتاج مراجعة: ${stats.needsReview}`,
    `مراجعات مستحقة اليوم: ${due.length}، آيات صعبة: ${hard.length}`,
    `أيام متتالية: ${stats.streakDays}، جلسات: ${stats.sessionsCount}، دقائق فعلية: ${stats.totalMinutes}`,
    stats.avgAccuracy ? `متوسط دقة التسميع: ${Math.round(stats.avgAccuracy * 100)}٪` : "",
    avg !== null ? `متوسط آخر ${recent.length} محاولات: ${avg}٪` : "",
    state.plans
      .filter((p) => p.status === "active")
      .slice(0, 3)
      .map((p) => `خطة نشطة: ${p.name} — ${p.dailyAyahs} آية يوميًا`)
      .join("\n"),
    stats.expectedFinishDate ? `الموعد المتوقع للخاتمة: ${stats.expectedFinishDate}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

export function greetingText(state: HifzState, now = Date.now()): string {
  const stats = computeStats(state, now);
  const hour = new Date(now).getHours();
  const salaam = hour < 12 ? "صباح الخير" : hour < 17 ? "طاب يومك" : "مساء الخير";
  const absence = absenceInfo(state, now);
  if (absence.days >= 2) {
    return `${salaam} 🌿 وحشتنا! مضى ${absence.days} أيام منذ آخر جلسة. لا تقلق، حفظك السابق محفوظ كما هو. ما رأيك بجلسة قصيرة اليوم للمراجعة فقط؟`;
  }
  if (stats.dueReviews > 0) {
    return `${salaam} 🌿 عندك ${stats.dueReviews} آية مستحقة للمراجعة اليوم${stats.hardCount ? ` و${stats.hardCount} آية صعبة` : ""}. نبدأ بالمراجعة ثم الحفظ الجديد؟`;
  }
  if (stats.memorized === 0) {
    return `${salaam} 🌿 أنا رفيقك في الحفظ. ابدأ بخطة صغيرة، وأنا معك خطوة بخطوة. اسألني عن أي شيء يخص حفظك.`;
  }
  return `${salaam} 🌿 مستواك الآن «${stats.levelName}» ولديك ${stats.memorized} آية محفوظة. جاهز لجلسة اليوم؟`;
}

export function absenceInfo(state: HifzState, now = Date.now()): { days: number; lastActive?: string; missedDays: number; dueReviews: number } {
  const last = state.profile.lastActiveDate;
  if (!last) return { days: 0, missedDays: 0, dueReviews: dueReviewItems(state, now).length };
  const days = Math.max(0, daysBetweenKeys(last, dateKey(now)));
  const missedDays = state.days.filter((d) => d.date > last && d.date <= dateKey(now) && d.status !== "done").length;
  return { days, lastActive: last, missedDays, dueReviews: dueReviewItems(state, now).length };
}

/** اقتراح إعادة توزيع الخطة بعد انقطاع (اختياري ولا يُنفّذ إلا بموافقة المستخدم). */
export function suggestPlanAdjustment(state: HifzState, now = Date.now()): { plan: HifzPlan; newDaily: number; reason: string; extraReview: number } | null {
  const active = state.plans.filter((p) => p.status === "active");
  if (!active.length) return null;
  const plan = active.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  const absence = absenceInfo(state, now);
  const due = dueReviewItems(state, now).length;
  const weak = state.attempts.slice(-5).filter((a) => a.errorRate > ERROR_THRESHOLD).length >= 2;
  const newDaily = Math.max(1, Math.floor(plan.dailyAyahs * 0.6));
  return {
    plan,
    newDaily,
    reason: absence.days >= 2 ? `بعد انقطاع ${absence.days} أيام، جلسة أقصر ومراجعة أولًا أفضل للعودة بثبات.` : weak ? "تسميعك الأخير يحتاج تقوية، فتقليل الجديد وزيادة المراجعة أنفع مؤقتًا." : due >= 10 ? "تراكمت مراجعات كثيرة، فالأفضل تهدئة الحفظ الجديد قليلًا." : "يمكنك الحفاظ على خطتك الحالية كما هي.",
    extraReview: Math.max(due, plan.dailyAyahs),
  };
}

/** تطبيق اقتراح إعادة التوزيع بعد موافقة المستخدم الصريحة. */
export function applyPlanAdjustment(state: HifzState, planId: string, newDaily: number, now = Date.now()): HifzState {
  const next = updatePlan(state, planId, { dailyAyahs: newDaily }, now);
  return addAudit(next, "companion.adjust", `وافق المستخدم على تعديل الخطة إلى ${newDaily} آية يوميًا مع زيادة المراجعة`, now);
}

export function organizeTimeAdvice(state: HifzState, now = Date.now()): string {
  const due = dueReviewItems(state, now).length;
  if (due >= 10) return "قسّم وقتك: 10 دقائق مراجعة مستحقة، 5 دقائق للآيات الصعبة، ثم 10 دقائق حفظ جديد. الأفضل جلسة قصيرة ثابتة يوميًا على جلسة طويلة متقطعة.";
  return "قسّم اليوم إلى جلستين: جلسة قصيرة 15–20 دقيقة للمراجعة، وجلسة أخرى للحفظ الجديد. اختر وقتًا ثابتًا بعد صلاة أو في الصباح الباكر، ونفس الوقت كل يوم.";
}

function offlineReplyFor(question: string, state: HifzState, now: number): string {
  const q = question.toLowerCase();
  const stats = computeStats(state, now);
  const due = dueReviewItems(state, now);
  const intensive = intensiveReviewItems(state, now);
  const hard = state.hardAyahs.filter((h) => !h.mastered);
  if (/^(سلام|السلام|مرحبا|مرحبًا|أهلا|هاي|هلا|صباح|مساء)/.test(question.trim())) {
    return "وعليكم السلام ورحمة الله 🌿 أنا رفيق الحفظ. اسألني عن طريقتك في الحفظ، أو قل «راجع لي اليوم» أو «نظّم وقتي».";
  }
  if (/(كيف.*(أحفظ|احفظ|أثبت|اثبت)|طريقة الحفظ|أحفظ آية|حفظ جديد)/.test(q)) {
    const ayahCount = state.plans.find((p) => p.status === "active")?.dailyAyahs ?? 3;
    return `طريقة عملية لحفظ ${ayahCount} آية اليوم:\n1) استمع لكل آية من القارئ المختار 3 مرات وأنت تنظر للنص.\n2) اقرأها بصوت واضح 3 مرات.\n3) غطِّ النص وسمّعها، وإن أخطأت كرر الآية خلف القارئ.\n4) قبل النوم راجعها مرة، واجعلها في مراجعة الغد.\nالتكرار المتباعد أهم من السرعة. أنت في مستوى ${stats.levelName} وهذا يناسبك.`;
  }
  if (/(راجع|مراجعة|مستحق|اليوم)/.test(q)) {
    if (!due.length && !hard.length) return "ما شاء الله، لا توجد مراجعات مستحقة ولا آيات صعبة الآن. ابدأ الحفظ الجديد من جلسة اليوم.";
    const list = due.slice(0, 5).map((d) => `${surahNameOf(d.surah)} ${d.ayah}`).join("، ");
    return `لديك ${due.length} مراجعة مستحقة${due.length ? ` أهمها: ${list}` : ""}${hard.length ? `، و${hard.length} آية صعبة` : ""}.\nابدأ بمراجعة الآيات الأصعب أولًا من قسم المراجعة، ثم الآيات الصعبة، ثم الحفظ الجديد.`;
  }
  if (/(فات|فاتني|مضى|مرت أيام|انقطعت|ابتعدت|تركت)/.test(q)) {
    const absence = absenceInfo(state, now);
    if (absence.days < 2) return "لم تنقطع، أنت في المسار الصحيح ✅ لا تقلق بشأن المراجعات، سنرتبها معًا.";
    return `غبت ${absence.days} أيام منذ آخر جلسة (${absence.lastActive}). حفظك السابق محفوظ ولم تفقد شيئًا.\nاقتراحي: جلسة قصيرة اليوم 10–15 دقيقة للمراجعة فقط (${due.length} آية مستحقة${intensive.length ? ` و${intensive.length} آية تحتاج تدريبًا` : ""})، وبعدها نعود للحفظ الجديد تدريجيًا.`;
  }
  if (/(وقت|تنظيم|جدول|أقسام|أقسم|اقسم|ضيق)/.test(q)) return organizeTimeAdvice(state);
  if (/(أخطاء|أخطائي|خطأ|صعب|آية صعبة|صعبة)/.test(q)) {
    if (!state.errors.filter((e) => !e.resolved).length && !hard.length) return "لا توجد أخطاء غير محلولة الآن. استمر، وعند أي خطأ سأوضح لك الكلمة الصحيحة لتكررها خلف القارئ.";
    const openErrors = state.errors.filter((e) => !e.resolved).slice(-5).reverse();
    const words = openErrors.map((e) => `${e.expected} (${surahNameOf(e.surah)} ${e.ayah})`).join("، ");
    return `أخطاؤك المتكررة الأبرز: ${words || "لا يوجد"}. الطريقة: اسمع الآية من القارئ، ثم كرر الكلمة الصحيحة خلفه 3 مرات، ثم أعد تسميع الآية كاملة. الآيات الصعبة ستجدها في قسم «الآيات الصعبة» مع تمارين لها.`;
  }
  if (/(تقدمي|مستواي|إنجاز|خلصت|حفظت|كم حفظت|نتائجي)/.test(q)) {
    return `إليك ملخص تقدمك:\n- آيات محفوظة: ${stats.memorized} (منها ${stats.mastered} متقنة)\n- المستوى: ${stats.levelName}\n- أيام متتالية: ${stats.streakDays}\n- مراجعات مستحقة: ${stats.dueReviews}\n- آيات صعبة: ${stats.hardCount}\n- متوسط الدقة: ${Math.round(stats.avgAccuracy * 100)}٪\n${stats.expectedFinishDate ? `الموعد المتوقع لإنهاء الخطة: ${stats.expectedFinishDate}` : ""}`;
  }
  if (/(تحفيز|تشجيع|محبط|ما أقدر|تعبت|زهقت|مللت|صعب علي)/.test(question)) {
    return "أنت تبذل جهدًا حقيقيًا وهذا بحد ذاته إنجاز 🌿 لا تقارن نفسك بغيرك، ولا بسرعة أحد. اليوم يكفي أن تحفظ آية واحدة وتتقنها. القرآن يثبت بالمداومة اللطيفة لا بالضغط. خذ نفسًا، وابدأ بأقصر جلسة، وأنا معك.";
  }
  if (/(خطة|خطط|أريد أبدأ|ابدأ|كيف أبدأ)/.test(q)) {
    return "ابدأ من قسم «خططي»: اختر نوع الخطة (سورة، جزء، موعد ختم، آيات يوميًا، القرآن كاملًا، مراجعة، أو مكثفة للآيات الصعبة). الخطة الذكية توزّع المقدار حسب مستواك ووقتك. يمكنك تشغيل أكثر من خطة معًا.";
  }
  if (/(إتقان|متقن|40|أخطاء نسبة|تسميع)/.test(q)) {
    return "معيار الإتقان في ثمار: إذا تجاوزت نسبة الأخطاء 40٪ من المقدار فلا تُعتبر الآيات متقنة وتُضاف تلقائيًا إلى المراجعة المكثفة والآيات الصعبة. بعد 5 محاولات يمكنك الانتقال مع بقاء الآية في «تحتاج إلى مراجعة» دون منحها حالة الإتقان. التكرار نفسه لا يُحسب أخطاءً متعددة.";
  }
  return `أنا رفيق الحفظ 🌿 ${stats.memorized ? `لديك ${stats.memorized} آية محفوظة و${stats.dueReviews} مراجعة مستحقة.` : "ابدأ أول خطة من «خططي»."} اسألني: كيف أحفظ؟ راجع لي اليوم؟ نظّم وقتي؟ ما هي أخطائي؟ أو أخبرني أنك تعبت لأقترح جلسة أخف.`;
}

export type CompanionReply = { text: string; source: "ai" | "local" };

export async function askCompanion(
  state: HifzState,
  question: string,
  history: { role: "user" | "assistant"; text: string }[] = [],
  now = Date.now(),
): Promise<CompanionReply> {
  const local = offlineReplyFor(question, state, now);
  let online = false;
  try {
    const availability = await checkAiAvailability();
    online = availability.mode === "proxy";
  } catch {
    online = false;
  }
  if (!online) return { text: local, source: "local" };
  const mood = detectMood(question, state);
  const instruction = [
    "أنت «رفيق الحفظ» في تطبيق ثمار، مساعد لطيف يحفظ القرآن.",
    "لا تشخّص الحالة النفسية للمستخدم ولا تدّع معرفة ما لا تعرفه؛ اعتمد على كلامه وأدائه فقط.",
    "لا تُفتِ في صحة القرآن من نفسك؛ إن سأل عن صحة تلاوة وجّهه إلى التسميع الذكي في التطبيق.",
    "أجب بالعربية الفصحى المبسطة أو Egyption Arabic الخفيف حسب أسلوب المستخدم، وبالإنجليزية إن كتب بها.",
    "كن موجزًا (3–6 أسطر) وعمليًا.",
    MOOD_INSTRUCTIONS[mood],
    `مزاج المستخدم المستنتج من كلامه: ${MOOD_LABEL[mood]}.`,
    "بيانات أداء المستخدم الحقيقية (أرقام مجمّعة بلا اسم أو بيانات شخصية):",
    companionStatsText(state, now),
  ].join("\n");
  const messages = [
    ...history.slice(-6).map((m) => ({ role: m.role, content: m.text.slice(0, 800) })),
    { role: "user" as const, content: `${question}\n\n[تعليمات الرفيق: ${instruction}]` },
  ];
  try {
    const text = await aiChat(messages, { task: "general", temperature: 0.6, maxTokens: 450 });
    if (text && text.trim()) return { text: text.trim(), source: "ai" };
    return { text: local, source: "local" };
  } catch {
    return { text: local, source: "local" };
  }
}

/* ----------------------------- الصوت ----------------------------- */

export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

const MALE_HINTS = /(maged|majed|tariq|tareq|hazem|bassel|youssef|naayf|shakir|ayman|adel|ahmed|muhammad|mohamed|guy|david|daniel|alex|mark|ryan|george|male)/i;

/** يختار صوتًا عربيًا هادئًا (يفضّل صوتًا ذكريًا إن وُجد) وإلا صوتًا إنجليزيًا مناسبًا. */
export function pickVoice(lang: "ar" | "en"): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (lang === "en") {
    const en = voices.filter((v) => /^en/i.test(v.lang));
    return (
      en.find((v) => MALE_HINTS.test(v.name) && /en-GB|en-US/i.test(v.lang)) ??
      en.find((v) => /TTS|Google US English|English/i.test(v.name) && MALE_HINTS.test(v.name)) ??
      en.find((v) => MALE_HINTS.test(v.name)) ??
      en[0] ??
      null
    );
  }
  const ar = voices.filter((v) => /^ar/i.test(v.lang));
  const egyptian = ar.filter((v) => /ar[-_]EG/i.test(v.lang));
  return (
    egyptian.find((v) => MALE_HINTS.test(v.name)) ??
    ar.find((v) => MALE_HINTS.test(v.name)) ??
    egyptian[0] ??
    ar.find((v) => /ar[-_]SA/i.test(v.lang)) ??
    ar[0] ??
    null
  );
}

/** نطق نص عربي/إنجليزي بصوت هادئ. لا يُشغَّل تلقائيًا إلا إذا كانت الكتابة الصوتية مفعّلة. */
export function speakCompanion(text: string, preferred: "ar" | "en" = "ar"): boolean {
  if (!isSpeechSupported() || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const cleaned = text
      .replace(/[🌿✅🌱🍇✨🌟🏅🏆👑💎💠📗📘📙🕌🔥🚀🌙🔁🧠🥈🥇🏵️📝🎓📜🧭]/g, "")
      .replace(/[*_#`]/g, "")
      .slice(0, 900);
    const utterance = new SpeechSynthesisUtterance(cleaned);
    const isArabic = /[\u0600-\u06FF]/.test(cleaned);
    const lang = isArabic ? "ar" : "en";
    void preferred;
    const voice = pickVoice(lang);
    if (voice) utterance.voice = voice;
    utterance.lang = isArabic ? (voice?.lang?.startsWith("ar") ? voice.lang : "ar-EG") : voice?.lang ?? "en-US";
    utterance.rate = 0.95;
    utterance.pitch = 0.88;
    utterance.volume = 1;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

/** إدخال صوتي اختياري للمحادثة — يعمل فقط بعد ضغط المستخدم على زر الميكروفون. */
export function startVoiceInput(
  onText: (text: string) => void,
  onEnd: (error?: string) => void,
): { stop: () => void } | null {
  const scope = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  const Ctor = scope.SpeechRecognition || scope.webkitSpeechRecognition;
  if (!Ctor) return null;
  try {
    const recognition = new Ctor();
    recognition.lang = "ar-EG";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      let text = "";
      for (let i = 0; i < event.results.length; i += 1) text += ` ${event.results[i][0]?.transcript ?? ""}`;
      if (text.trim()) onText(text.trim());
    };
    recognition.onerror = (event) => onEnd(event.error || "error");
    recognition.onend = () => onEnd();
    recognition.start();
    return { stop: () => recognition.stop() };
  } catch {
    return null;
  }
}

export function makeCompanionMessage(role: "user" | "assistant", text: string, source: "ai" | "local" | "system" = "local") {
  return { id: newId("msg"), role, text, at: Date.now(), source };
}
