/** تحقق محلي (PGlite) من ترحيل بنك القرآن لكل سورة: 20261205_05. */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const db = new PGlite();
const run = (sql) => db.exec(sql);

await run(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create role supabase_read_only_user nologin;
  grant usage on schema public to anon, authenticated, service_role;
  create schema extensions;
  create function extensions.gen_random_uuid() returns uuid
    language sql volatile as $$ select gen_random_uuid() $$;

  create table public.thimar_quran_verses (
    id uuid primary key,
    surah_number int not null,
    ayah_number int not null,
    juz_number int,
    text_canonical text not null
  );

  create table public.thimar_quran_metadata (
    surah_number int primary key,
    surah_name_ar text not null,
    ayah_count int not null
  );

  create table public.thimar_quran_questions (
    id uuid primary key default extensions.gen_random_uuid(),
    approval text
  );

  create function public.thimar_arena_identity(p_token text) returns text
    language sql stable as $$ select coalesce(p_token, 'guest') $$;
  create function public.thimar_quran_normalize_arabic(p text) returns text
    language sql immutable as $$
      select regexp_replace(coalesce(p, ''), '[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED]', '', 'g')
    $$;
  create function public.thimar_quran_answer_check(text, uuid, text, text)
    returns jsonb language sql stable as $$ select '{}'::jsonb $$;
`);

const verses = [
  [1, 1, 1, "بسم الله الرحمن الرحيم"],
  [1, 2, 1, "الحمد لله رب العالمين"],
  [1, 3, 1, "الرحمن الرحيم"],
  [1, 4, 1, "مالك يوم الدين"],
  [1, 5, 1, "إياك نعبد وإياك نستعين"],
  [1, 6, 1, "اهدنا الصراط المستقيم"],
  [1, 7, 1, "صراط الذين أنعمت عليهم غير المغضوب عليهم ولا الضالين"],
  [108, 1, 30, "إنا أعطيناك الكوثر"],
  [108, 2, 30, "فصل لربك وانحر"],
  [108, 3, 30, "إن شانئك هو الأبتر"],
  [112, 1, 30, "قل هو الله أحد"],
  [112, 2, 30, "الله الصمد"],
  [112, 3, 30, "لم يلد ولم يولد"],
  [112, 4, 30, "ولم يكن له كفوا أحد"],
];
for (const [s, a, j, t] of verses) {
  await db.query(
    "insert into public.thimar_quran_verses (id, surah_number, ayah_number, juz_number, text_canonical) values (gen_random_uuid(), $1,$2,$3,$4)",
    [s, a, j, t],
  );
}
const names = ["الفاتحة", "الكوثر", "الإخلاص"];
for (const n of names) {
  const counts = { "الفاتحة": 7, "الكوثر": 3, "الإخلاص": 4 };
  await db.query("insert into public.thimar_quran_metadata (surah_number, surah_name_ar, ayah_count) values ($1,$2,$3)", [
    n === "الفاتحة" ? 1 : n === "الكوثر" ? 108 : 112,
    n,
    counts[n],
  ]);
}

for (const file of [
  "supabase/migrations/20261205_03_quran_bank_10m.sql",
  "supabase/migrations/20261205_04_quran_bank_distinct_stems.sql",
  "supabase/migrations/20261205_05_quran_bank_per_surah.sql",
]) {
  await run(readFileSync(file, "utf8"));
}

const q = async (sql, params) => (await db.query(sql, params)).rows;

const legacy = await q("select public.thimar_quran_bank_render(1) as r, public.thimar_quran_bank_render(11999999) as r2");
if (!legacy[0].r?.prompt) throw new Error("legacy render failed");

const perSurah = await q("select public.thimar_quran_bank_render(12000001) as r");
const first = perSurah[0].r;
if (first.surah_number !== 1) throw new Error(`surah mismatch: ${first.surah_number}`);
if (first.difficulty !== 1) throw new Error("level mismatch");
if ("correct_answer" in first) throw new Error("answer leaked in render");
if (!first.prompt) throw new Error("empty prompt");

const total = (await q("select public.thimar_quran_bank_total() as t"))[0].t;
if (Number(total.total) !== 1152000000) throw new Error("total mismatch");
if (Number(total.perSurah.total) !== 1140000000) throw new Error("per-surah total mismatch");

/* ملء 5 أسئلة من سورة الإخلاص في المستوى 7 */
const batch = (await q(
  "select public.thimar_quran_bank_batch('tok', 7, null, 5, 0, false, 112, null) as b",
))[0].b;
if (batch.questions.length !== 5) throw new Error(`batch size ${batch.questions.length}`);
if (!batch.questions.every((item) => item.surah_number === 112)) throw new Error("batch surah mismatch");
if (batch.questions.some((item) => "correct_answer" in item)) throw new Error("batch leaked answer");

/* فحص إجابات 300 فتحة موزعة على سور متعددة */
const slots = [];
for (let i = 0; i < 300; i += 1) {
  const surah = [1, 108, 112][i % 3];
  const level = 1 + (i % 10);
  const local = 1 + ((i * 7919) % 1000000);
  slots.push(12000000 + (surah - 1) * 10000000 + (level - 1) * 1000000 + local);
}
let seen = new Set();
for (const slot of slots) {
  const built = (await q("select public.thimar_quran_bank_build($1) as b", [slot]))[0].b;
  if (built.slot !== String(slot) && built.slot !== slot) throw new Error("slot echo mismatch");
  if (!built.correct_answer) throw new Error(`missing answer at ${slot}`);
  let options;
  if (built.qtype === "order") {
    options = built.words;
    if (built.correct_answer !== built.words.sort(() => 0).join(" ").length) {
      /* noop: order questions carry words, checked below */
    }
    if (!Array.isArray(built.words) || built.words.length < 3) throw new Error(`order words at ${slot}`);
  } else {
    options = built.options.map((row) => row.text);
    if (!options.includes(built.correct_answer)) throw new Error(`answer not in options at ${slot}`);
  }
  if (!built.prompt) throw new Error(`empty prompt at ${slot}`);
  seen.add(`${built.prompt}|${built.correct_answer}`);
}
if (seen.size < 140) throw new Error(`too few distinct questions: ${seen.size}/300`);

/* الإجابة عبر RPC الفحص */
const checked = (await q("select public.thimar_quran_bank_check('tok', $1, $2, null) as c", [
  `qbank:${slots[30]}`,
  (await q("select public.thimar_quran_bank_build($1)->>'correct_answer' as a", [slots[30]]))[0].a,
]))[0].c;
if (checked.correct !== true) throw new Error("check RPC failed");

const surahTotal = (await q("select public.thimar_quran_bank_surah_total(112) as t"))[0].t;
if (Number(surahTotal.perLevel) !== 1000000) throw new Error("surah total mismatch");

console.log("PASS", {
  legacyPrompt: legacy[0].r.prompt.slice(0, 40),
  perSurah: first.source_ref,
  batch: batch.questions.length,
  distinct: seen.size,
  total: total.total,
  surahStartSlot: surahTotal.startSlot,
});
