/**
 * ثمار — طبقة أسئلة التحدي بالذكاء الاصطناعي (Gemini).
 *
 * التوليد والمراجعة يحدثان على الخادم في /api/ai/duel، والمفتاح سرّ لا يصل المتصفح.
 * كل سؤال يعود من الخادم يُفحص هنا مرة أخرى قبل أن يظهر في المباراة،
 * وإن تعذّر الاتصال نكمل ببنك الأسئلة المحلي دون أن تتعطل المباراة.
 */
import { ensureSessionToken } from "./sessionStore";
import type { Ayah } from "./quran";
import type { DuelQuestion, DuelSettings } from "./duel";
import { cleanAyahText, validateUnifiedQuestion } from "./duel";
import { surahs } from "../data/surahs";

const FLAG_KEY = "thimar.duel.ai.v1";

/** الطبقة مفعّلة افتراضيًا، وتُطفأ من الإعدادات المحلية بلا لمس بيانات المباراة. */
export function duelAiEnabled(): boolean {
  try {
    const raw = localStorage.getItem(FLAG_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function setDuelAiEnabled(on: boolean): void {
  try {
    localStorage.setItem(FLAG_KEY, on ? "1" : "0");
  } catch {
    // التخزين محجوب: الميزة تبقى على حالها الافتراضي.
  }
}

const normalize = (value: string) =>
  String(value ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[«»…"“”:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const LEVEL_RANK = (settings: DuelSettings): 1 | 2 | 3 =>
  settings.level === "beginner" ? 1 : settings.level === "intermediate" ? 2 : 3;

type AiItem = {
  t?: unknown;
  s?: unknown;
  n?: unknown;
  q?: unknown;
  o?: unknown;
  a?: unknown;
  w?: unknown;
};

const CHOICE_TYPES = new Set(["complete", "truefalse", "mcq", "surahname", "mutashabihat"]);

/** يبني سؤالًا صالحًا من رد الذكاء الاصطناعي، أو يعيد null. */
function toQuestion(item: AiItem, rank: 1 | 2 | 3, ayahs: Ayah[]): DuelQuestion | null {
  const qtype = String(item.t ?? "").trim();
  if (!CHOICE_TYPES.has(qtype) && qtype !== "order" && qtype !== "write") return null;
  const prompt = String(item.q ?? "").trim().slice(0, 300);
  const answer = String(item.a ?? "").trim().slice(0, 400);
  if (prompt.length < 6 || !answer) return null;
  const options = Array.isArray(item.o)
    ? (item.o as unknown[]).map((value) => String(value).trim()).filter(Boolean).slice(0, 4)
    : [];
  if (CHOICE_TYPES.has(qtype)) {
    if (options.length < 2) return null;
    if (new Set(options).size !== options.length) return null;
    const matching = options.find((option) => normalize(option) === normalize(answer));
    if (!matching) return null;
    options.splice(options.indexOf(matching), 1);
    options.unshift(matching);
  }
  const words = Array.isArray(item.w)
    ? (item.w as unknown[]).map((value) => String(value).trim()).filter(Boolean).slice(0, 12)
    : undefined;
  if (qtype === "order" && (!words || words.length < 3)) return null;

  const ayahNumber = Number(item.n) || 0;
  const surahNumber = Number(item.s) || 0;
  const ayah = ayahs.find((value) => value.surah === surahNumber && value.numberInSurah === ayahNumber);
  const surahName = surahs[surahNumber - 1]?.name ?? "";
  const reference = ayah
    ? `سورة ${ayah.surahName} · الآية ${ayah.numberInSurah}`
    : surahName
      ? `سورة ${surahName}`
      : "";

  const question: DuelQuestion = {
    id: `ai-${qtype}-${surahNumber}-${ayahNumber}-${prompt.slice(0, 12)}`,
    type: qtype === "order" ? "order" : qtype === "write" ? "write" : "choice",
    qtype: qtype as DuelQuestion["qtype"],
    difficulty: rank,
    prompt,
    options,
    answer,
    words,
    reference,
  };
  if (!validateUnifiedQuestion(question).ok) return null;

  /* تحقق نهائي: الإجابة موجودة فعلًا في نص الآيات المرفقة، أو هي اسم سورة. */
  const answerNorm = normalize(answer);
  const grounded =
    surahs.some((surah) => normalize(surah.name) === answerNorm) ||
    ayahs.some((value) => normalize(cleanAyahText(value.text)).includes(answerNorm));
  if (!grounded) return null;
  return question;
}

/** يطلب من الخادم أسئلة جديدة، ويعيد [] عند أي تعذّر. */
export async function aiDuelQuestions(
  settings: DuelSettings,
  ayahs: Ayah[],
  count: number,
): Promise<DuelQuestion[]> {
  const pool = ayahs.slice(0, 24);
  if (pool.length < 2 || count <= 0) return [];
  const rank = LEVEL_RANK(settings);
  const scopeText =
    settings.scope.kind === "full"
      ? "القرآن الكريم كاملًا"
      : settings.scope.kind === "juz"
        ? `الأجزاء ${settings.scope.juzs.join("، ")}`
        : settings.scope.surahs.map((number) => `سورة ${surahs[number - 1]?.name ?? number}`).join("، ");
  const payload = {
    level: rank,
    count: Math.min(4, count),
    scope: scopeText,
    types: ["surahname", "complete", "truefalse", "mcq", "mutashabihat", "order", "write"],
    ayahs: pool.map((ayah) => ({
      s: ayah.surah,
      n: ayah.numberInSurah,
      name: ayah.surahName,
      text: cleanAyahText(ayah.text).slice(0, 300),
    })),
  };
  let token: string | null = null;
  try {
    token = await ensureSessionToken();
  } catch {
    token = null;
  }
  if (!token) return [];
  try {
    const response = await fetch("/api/ai/duel", {
      method: "POST",
      signal: AbortSignal.timeout(12000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { questions?: AiItem[] };
    if (!Array.isArray(data?.questions)) return [];
    const questions: DuelQuestion[] = [];
    for (const item of data.questions) {
      const question = toQuestion(item ?? {}, rank, pool);
      if (!question) continue;
      if (questions.some((value) => value.prompt === question.prompt)) continue;
      questions.push(question);
    }
    return questions;
  } catch {
    return [];
  }
}

/**
 * يضع أسئلة الذكاء الاصطناعي مكان بعض أسئلة البنك دون تغيير العدد،
 * ويحافظ على تنوع الأنواع وعلى عدم تكرار السؤال.
 */
export function mergeAiQuestions(base: DuelQuestion[], ai: DuelQuestion[]): DuelQuestion[] {
  if (!ai.length || !base.length) return base;
  const out = [...base];
  const used = new Set(out.map((question) => `${question.qtype}|${normalize(question.prompt)}`));
  const fresh: DuelQuestion[] = [];
  for (const question of ai) {
    const key = `${question.qtype}|${normalize(question.prompt)}`;
    if (used.has(key)) continue;
    used.add(key);
    fresh.push(question);
  }
  fresh.slice(0, Math.max(1, Math.floor(out.length / 2))).forEach((question, index) => {
    const slot = Math.min(out.length - 1, Math.round(((index + 1) * out.length) / 5));
    out[slot] = question;
  });
  return out;
}
