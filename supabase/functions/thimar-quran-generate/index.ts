import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SURAH_NAMES: Record<number, string> = {};

async function loadSurahNames() {
  if (Object.keys(SURAH_NAMES).length) return;
  const { data } = await supabase
    .from("thimar_quran_metadata")
    .select("surah_number, surah_name_ar");
  for (const r of data ?? []) SURAH_NAMES[r.surah_number] = r.surah_name_ar;
}

function surahName(n: number) {
  return SURAH_NAMES[n] ?? `سورة ${n}`;
}

function shuffle<T>(a: T[]): T[] {
  const c = [...a];
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

async function fetchVerses(limit: number) {
  const { data } = await supabase
    .from("thimar_quran_verses")
    .select("surah_number, ayah_number, text_canonical, text_normalized, juz_number")
    .limit(limit);
  // randomize client-side
  return shuffle(data ?? []).slice(0, limit);
}

function wordsOf(v: any): string[] {
  return String(v.text_canonical).split(/\s+/).filter(Boolean);
}

function distractorSurahs(correct: number, count = 3): string[] {
  const nums = Object.keys(SURAH_NAMES).map(Number).filter((n) => n !== correct);
  return shuffle(nums).slice(0, count).map((n) => surahName(n));
}

function makeQuestion(v: any, type: string, allVerses: any[]): any | null {
  const name = surahName(v.surah_number);
  const text = v.text_canonical;
  const ref = `${name} — الآية ${v.ayah_number}`;
  const words = wordsOf(v);
  switch (type) {
    case "mcq": {
      const opts = shuffle([name, ...distractorSurahs(v.surah_number, 3)]);
      return {
        category: "quran",
        subcategory: "verse-surah",
        difficulty: 1 + Math.floor(Math.random() * 5),
        qtype: "mcq",
        prompt: `من أي سورة هذه الآية؟\n«${text}»`,
        options: opts,
        correct_answer: name,
        answer: name,
        explanation: `هذه الآية من ${name} (${ref}).`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "verse-surah"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "complete": {
      if (words.length < 4) return null;
      const cut = Math.max(2, Math.floor(words.length * 0.45));
      const prefix = words.slice(0, cut).join(" ");
      const suffix = words.slice(cut).join(" ");
      return {
        category: "quran",
        subcategory: "verse-completion",
        difficulty: 1 + Math.floor(Math.random() * 5),
        qtype: "complete",
        prompt: `أكمل الآية: «${prefix} …»`,
        options: [],
        correct_answer: suffix,
        answer: suffix,
        explanation: `الآية كاملة: «${text}».`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "verse-completion"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "truefalse": {
      const other = allVerses[Math.floor(Math.random() * allVerses.length)];
      const otherName = surahName(other.surah_number);
      const claimed = Math.random() < 0.5 ? name : otherName;
      const ans = claimed === name ? "صح" : "خطأ";
      return {
        category: "quran",
        subcategory: "verse-surah-tf",
        difficulty: 1 + Math.floor(Math.random() * 5),
        qtype: "truefalse",
        prompt: `هل هذه الآية من سورة ${claimed}؟\n«${text}»`,
        options: ["صح", "خطأ"],
        correct_answer: ans,
        answer: ans,
        explanation: `الآية من ${name} (${ref}).`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "verse-surah-tf"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "write": {
      return {
        category: "quran",
        subcategory: "verse-surah-write",
        difficulty: 2 + Math.floor(Math.random() * 4),
        qtype: "write",
        prompt: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${text}»`,
        options: [],
        correct_answer: name,
        answer: name,
        explanation: `الآية من سورة ${name} (${ref}).`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "verse-surah-write"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "mutashabihat": {
      const opts = shuffle([name, ...distractorSurahs(v.surah_number, 3)]);
      return {
        category: "quran",
        subcategory: "mutashabihat",
        difficulty: 2 + Math.floor(Math.random() * 4),
        qtype: "mutashabihat",
        prompt: `من أي سورة هذه الآية؟\n«${text}»`,
        options: opts,
        correct_answer: name,
        answer: name,
        explanation: `هذه الآية من ${name} (${ref}).`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "mutashabihat"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "error": {
      if (words.length < 5) return null;
      // replace one word with a word from another verse
      const idx = 1 + Math.floor(Math.random() * (words.length - 2));
      const other = allVerses[Math.floor(Math.random() * allVerses.length)];
      const otherWords = wordsOf(other);
      const replacement = otherWords[Math.floor(Math.random() * otherWords.length)];
      if (!replacement || replacement === words[idx]) return null;
      const modified = [...words];
      modified[idx] = replacement;
      const modifiedText = modified.join(" ");
      return {
        category: "quran",
        subcategory: "error-spotting",
        difficulty: 2 + Math.floor(Math.random() * 4),
        qtype: "error",
        // no brackets around modified text so validation uses reference
        prompt: `اكتشف الكلمة الخاطئة في هذه الآية:\n${modifiedText}`,
        options: [],
        correct_answer: replacement,
        answer: replacement,
        explanation: `الكلمة الخاطئة هي «${replacement}»، والآية الصحيحة: «${text}».`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "error"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    case "order": {
      return {
        category: "quran",
        subcategory: "verse-order",
        difficulty: 2 + Math.floor(Math.random() * 4),
        qtype: "order",
        prompt: `رتّب كلمات الآية كما في المصحف:\n«${shuffle(words).join(" ")}»`,
        options: [],
        correct_answer: text,
        answer: text,
        explanation: `ترتيب الآية: «${text}».`,
        reference: ref,
        source_kind: "quran",
        source_ref: `${name}:${v.ayah_number}`,
        tags: ["quran", "generated", "verse-order"],
        surah_number: v.surah_number,
        ayah_start: v.ayah_number,
        ayah_end: v.ayah_number,
        juz_number: v.juz_number,
      };
    }
    default:
      return null;
  }
}

async function validate(q: any): Promise<boolean> {
  const { data, error } = await supabase.rpc("thimar_quran_validate_question", {
    p_question: {
      prompt: q.prompt,
      answer: q.correct_answer,
      reference: q.reference,
      qtype: q.qtype,
      difficulty: q.difficulty,
    },
  });
  if (error) return false;
  return data?.ok === true;
}

async function insertQuestion(q: any): Promise<boolean> {
  const contentHash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(q.prompt + "::" + q.correct_answer),
  );
  const hashHex = [...new Uint8Array(contentHash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const row = {
    category: q.category,
    subcategory: q.subcategory,
    difficulty: q.difficulty,
    qtype: q.qtype,
    prompt: q.prompt,
    correct_answer: q.correct_answer,
    explanation: q.explanation,
    reference: q.reference,
    source_kind: q.source_kind,
    source_ref: q.source_ref,
    tags: q.tags,
    approval: "verified",
    verification_status: "passed",
    content_hash: hashHex,
    surah_number: q.surah_number,
    ayah_start: q.ayah_start,
    ayah_end: q.ayah_end,
    juz_number: q.juz_number,
    generation_method: "ai-engine",
  };
  const { error } = await supabase.from("thimar_quran_questions").insert(row);
  if (error) {
    // duplicate or constraint violation -> skip
    return false;
  }
  // insert options for mcq/truefalse/mutashabihat
  if (Array.isArray(q.options) && q.options.length >= 2) {
    // fetch inserted id
    const { data: inserted } = await supabase
      .from("thimar_quran_questions")
      .select("id")
      .eq("content_hash", hashHex)
      .maybeSingle();
    if (inserted?.id) {
      const opts = q.options.map((t: string, i: number) => ({
        question_id: inserted.id,
        option_key: ["A", "B", "C", "D"][i] ?? "A",
        option_text: t,
        is_correct: t === q.correct_answer,
        display_order: i + 1,
      }));
      await supabase.from("thimar_quran_options").insert(opts);
    }
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = body?.action ?? "generate";
  await loadSurahNames();

  if (action === "validate") {
    const q = body?.question ?? {};
    const ok = await (async () => {
      const { data } = await supabase.rpc("thimar_quran_validate_question", {
        p_question: {
          prompt: q.prompt,
          answer: q.answer ?? q.correct_answer,
          reference: q.reference,
          qtype: q.qtype ?? q.type,
          difficulty: q.difficulty,
        },
      });
      return data;
    })();
    return json({ validation: ok });
  }

  const count = Math.max(1, Math.min(50, Number(body?.count ?? 20)));
  const requestedType = body?.qtype ?? null;
  const types = requestedType
    ? [requestedType]
    : ["mcq", "complete", "truefalse", "write", "mutashabihat", "order", "error"];

  const verses = await fetchVerses(60);
  let generated = 0;
  let validated = 0;
  let inserted = 0;
  let rejected = 0;
  const rejectedReasons: Record<string, number> = {};

  const jobs = [];
  for (let i = 0; i < count; i++) {
    const v = verses[i % verses.length];
    const type = types[i % types.length];
    const q = makeQuestion(v, type, verses);
    if (!q) continue;
    generated++;
    const ok = await validate(q);
    if (!ok) {
      rejected++;
      // reason unknown
      rejectedReasons["validation-failed"] = (rejectedReasons["validation-failed"] ?? 0) + 1;
      continue;
    }
    validated++;
    const ins = await insertQuestion(q);
    if (ins) inserted++;
    else rejectedReasons["insert-failed-or-dup"] = (rejectedReasons["insert-failed-or-dup"] ?? 0) + 1;
  }

  // background job tracking if requested
  if (body?.jobId) {
    await supabase.rpc("thimar_quran_job_update", {
      p_job_id: body.jobId,
      p_status: "completed",
      p_result: { generated, validated, inserted, rejected, rejectedReasons },
    });
  }

  return json({
    action,
    generated,
    validated,
    inserted,
    rejected,
    rejectedReasons,
  });
});
