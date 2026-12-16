import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create role supabase_read_only_user nologin;
  create schema extensions;
  create function extensions.gen_random_uuid() returns uuid language sql volatile as $$ select gen_random_uuid() $$;
  create table public.thimar_quran_verses (id uuid primary key, surah_number int, ayah_number int, juz_number int, text_canonical text);
  create table public.thimar_quran_metadata (surah_number int primary key, surah_name_ar text, ayah_count int);
  create table public.thimar_quran_questions (id uuid primary key default extensions.gen_random_uuid(), approval text);
  create function public.thimar_arena_identity(p text) returns text language sql stable as $$ select p $$;
  create function public.thimar_quran_normalize_arabic(p text) returns text language sql immutable as $$ select p $$;
  create function public.thimar_quran_answer_check(text, uuid, text, text) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
`);
const verses = [
  [108, 1, "إنا أعطيناك الكوثر"], [108, 2, "فصل لربك وانحر"], [108, 3, "إن شانئك هو الأبتر"],
  [1, 2, "الحمد لله رب العالمين"], [1, 3, "الرحمن الرحيم"], [1, 4, "مالك يوم الدين"],
];
for (const [s, a, t] of verses) await db.query("insert into public.thimar_quran_verses values (gen_random_uuid(),$1,$2,30,$3)", [s, a, t]);
await db.query("insert into public.thimar_quran_metadata values (108,'الكوثر',3),(1,'الفاتحة',7)");
for (const f of ["supabase/migrations/20261205_03_quran_bank_10m.sql","supabase/migrations/20261205_04_quran_bank_distinct_stems.sql","supabase/migrations/20261205_05_quran_bank_per_surah.sql"]) {
  await db.exec(readFileSync(f, "utf8"));
}
const slots = [];
for (let i = 0; i < 200; i += 1) {
  slots.push(12000000 + (108 - 1) * 10000000 + (2 - 1) * 1000000 + 1 + i);
}
let fails = 0;
let firstFail = null;
for (const slot of slots) {
  try {
    const r = (await db.query("select public.thimar_quran_bank_build($1) as b", [slot])).rows[0].b;
    if (r.correct_answer === null || r.correct_answer === undefined) throw new Error("null answer");
    if (r.qtype !== "order" && !r.options.some((o) => o.text === r.correct_answer)) throw new Error("not in options");
  } catch (e) {
    fails += 1;
    firstFail = firstFail ?? { slot, msg: e.message };
  }
}
console.log({ fails, firstFail });
if (firstFail) {
  const info = await db.query(`
    select public.thimar_quran_bank_rand($1,3,10) as tpl,
           public.thimar_quran_bank_rand($1,7,thimar_quran_bank_surah_verse_count(108)) as vidx,
           (select jsonb_build_object('ayah', ayah_number, 'words', words, 'wc', word_count) from thimar_quran_bank_verse_index where surah_number=108 order by ayah_number offset public.thimar_quran_bank_rand($1,7,thimar_quran_bank_surah_verse_count(108)) limit 1) as v
  `, [firstFail.slot]);
  console.log(JSON.stringify(info.rows[0], null, 2));
}
