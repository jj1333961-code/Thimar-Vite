// thimar-arena-ai: trusted server-side question validation + (optional) generation.
// Inserts into public.thimar_arena_questions. Quran references verified against
// api.alquran.cloud. Only verified Quran questions may be auto-approved; everything
// else is stored as draft for admin review.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const AI_KEY = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("OPENAI_API_KEY") || Deno.env.get("FREEBUFF_API_KEY") || "";
const AI_BASE = Deno.env.get("GEMINI_BASE_URL") || Deno.env.get("AI_BASE_URL") || "https://generativelanguage.googleapis.com/v1beta/openai";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);

const DIFFS = new Set([1, 2, 3, 4, 5]);
const CATS = new Set(["quran", "tuhfa", "islamic", "mutashabihat", "tajweed", "rulings", "vocabulary", "surahjuz"]);
const QTYPES = new Set(["mcq", "truefalse", "complete", "order", "rule", "challenge"]);
const SOURCES = new Set(["quran", "tuhfa", "islamic", "generated", "curated"]);

function normalize(s: string) {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}
function dupKey(q: any) {
  return `${q.category}::${normalize(q.prompt)}::${normalize(q.answer)}`;
}

async function verifyAyah(surah: number, ayah: number): Promise<boolean> {
  try {
    const r = await fetch(`https://api.alquran.cloud/v1/ayah/${surah}:${ayah}`);
    if (!r.ok) return false;
    const j = await r.json();
    return j && j.code === 200 && j.data && j.data.text;
  } catch {
    return false;
  }
}

async function validateOne(q: any): Promise<{ ok: boolean; reason?: string; approved: boolean }> {
  if (!CATS.has(q.category)) return { ok: false, reason: "bad_category" };
  if (!DIFFS.has(Number(q.difficulty))) return { ok: false, reason: "bad_difficulty" };
  if (!QTYPES.has(q.qtype)) return { ok: false, reason: "bad_qtype" };
  if (!SOURCES.has(q.source_kind)) return { ok: false, reason: "bad_source" };
  if (typeof q.prompt !== "string" || q.prompt.length < 3 || q.prompt.length > 2000)
    return { ok: false, reason: "bad_prompt" };
  if (typeof q.answer !== "string" || q.answer.length < 1 || q.answer.length > 500)
    return { ok: false, reason: "bad_answer" };
  if (typeof q.reference !== "string" || q.reference.length < 3 || q.reference.length > 500)
    return { ok: false, reason: "bad_reference" };
  if (typeof q.explanation !== "string" || q.explanation.length < 3 || q.explanation.length > 4000)
    return { ok: false, reason: "bad_explanation" };
  if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8)
    return { ok: false, reason: "bad_options" };
  if (!q.options.includes(q.answer)) return { ok: false, reason: "answer_not_in_options" };
  // duplicate check against approved/verified
  const { data: dup } = await supabase
    .from("thimar_arena_questions")
    .select("id")
    .eq("dup_key", dupKey(q))
    .in("approval", ["verified", "approved"])
    .limit(1);
  if (dup && dup.length) return { ok: false, reason: "duplicate" };

  // Quran reference verification
  let approved = false;
  if (q.category === "quran" && q.surah && q.ayah) {
    const ok = await verifyAyah(Number(q.surah), Number(q.ayah));
    if (ok) approved = true;
    else return { ok: false, reason: "unverified_ayah" };
  }
  return { ok: true, approved };
}

async function insertQuestion(q: any, approved: boolean) {
  const row = {
    category: q.category,
    subcategory: q.subcategory || null,
    difficulty: Number(q.difficulty),
    qtype: q.qtype,
    prompt: q.prompt,
    options: q.options,
    answer: q.answer,
    explanation: q.explanation,
    reference: q.reference,
    source_kind: q.source_kind,
    source_ref: q.source_ref || "ai",
    tags: q.tags || [],
    approval: approved ? "approved" : "draft",
    surah: q.surah || null,
    ayah: q.ayah || null,
    juz: q.juz || null,
  };
  const { error } = await supabase.from("thimar_arena_questions").insert(row);
  return !error;
}

async function handleValidate(body: any) {
  const qs = Array.isArray(body.questions) ? body.questions : [];
  const results: any[] = [];
  let inserted = 0, skipped = 0, approved = 0;
  for (const q of qs) {
    const v = await validateOne(q);
    if (!v.ok) { skipped++; results.push({ ok: false, reason: v.reason, prompt: q.prompt }); continue; }
    const ok = await insertQuestion(q, v.approved);
    if (ok) { inserted++; if (v.approved) approved++; results.push({ ok: true, approved: v.approved, prompt: q.prompt }); }
    else { skipped++; results.push({ ok: false, reason: "insert_failed", prompt: q.prompt }); }
  }
  return { inserted, skipped, approved, results };
}

async function handleGenerate(body: any) {
  if (!AI_KEY) return { error: "AI_KEY_MISSING", hint: "Set GEMINI_API_KEY (or OPENAI_API_KEY/FREEBUFF_API_KEY) as a Supabase secret." };
  const count = Math.min(20, Math.max(1, Number(body.count) || 5));
  const category = body.category || "islamic";
  const difficulty = Number(body.difficulty) || 2;
  const context = body.context || "أسئلة إسلامية عامة";
  const prompt = `أنت مولّد أسئلة لتطبيق ثمار. أنتج ${count} أسئلة من فئة ${category} بمستوى صعوبة ${difficulty} (1-5). أرجع JSON array: [{"category":"${category}","subcategory":"","difficulty":${difficulty},"qtype":"mcq","prompt":"...","options":["...","...","...","..."],"answer":"...","explanation":"...","reference":"...","source_kind":"generated","source_ref":"ai","tags":[],"surah":null,"ayah":null,"juz":null}]. ${context}`;
  try {
    const model = AI_BASE.includes("generativelanguage") ? "gemini-1.5-flash" : "gpt-4o-mini";
    const r = await fetch(`${AI_BASE}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${AI_KEY}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0.7, max_tokens: 2000 }),
    });
    const j = await r.json();
    const rawContent = j?.choices?.[0]?.message?.content || "";
    const content = rawContent.replace(/```json/gi, "").replace(/```/g, "");
    const start = content.indexOf("[");
    const end = content.lastIndexOf("]");
    if (start === -1 || end <= start) return { error: "PARSE_FAIL", detail: rawContent.slice(0, 500) };
    const candidates = JSON.parse(content.slice(start, end + 1));
    return await handleValidate({ questions: candidates });
  } catch (e) {
    return { error: "GENERATE_FAIL", detail: String(e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  try {
    const body = await req.json();
    if (body.action === "generate") return Response.json(await handleGenerate(body));
    return Response.json(await handleValidate(body));
  } catch (e) {
    return Response.json({ error: "BAD_REQUEST", detail: String(e) }, { status: 400 });
  }
});
EOF
echo "written"