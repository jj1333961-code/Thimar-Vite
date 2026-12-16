import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin; create role supabase_read_only_user nologin;
create schema extensions; create function extensions.gen_random_uuid() returns uuid language sql volatile as $$ select gen_random_uuid() $$;
create table public.thimar_quran_verses (id uuid primary key, surah_number int, ayah_number int, juz_number int, text_canonical text);
create table public.thimar_quran_metadata (surah_number int primary key, surah_name_ar text, ayah_count int);
create table public.thimar_quran_questions (id uuid primary key default extensions.gen_random_uuid(), approval text);
create function public.thimar_arena_identity(p text) returns text language sql stable as $$ select p $$;
create function public.thimar_quran_normalize_arabic(p text) returns text language sql immutable as $$ select p $$;
create function public.thimar_quran_answer_check(text, uuid, text, text) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
`);
const vs = [
 [1,1,"بسم الله الرحمن الرحيم"],[1,2,"الحمد لله رب العالمين"],[1,3,"الرحمن الرحيم"],[1,4,"مالك يوم الدين"],[1,5,"إياك نعبد وإياك نستعين"],[1,6,"اهدنا الصراط المستقيم"],[1,7,"صراط الذين أنعمت عليهم غير المغضوب عليهم ولا الضالين"],
 [108,1,"إنا أعطيناك الكوثر"],[108,2,"فصل لربك وانحر"],[108,3,"إن شانئك هو الأبتر"],
 [112,1,"قل هو الله أحد"],[112,2,"الله الصمد"],[112,3,"لم يلد ولم يولد"],[112,4,"ولم يكن له كفوا أحد"]];
for (const [s,a,t] of vs) await db.query("insert into public.thimar_quran_verses values (gen_random_uuid(),$1,$2,1,$3)",[s,a,t]);
await db.query("insert into public.thimar_quran_metadata values (1,'الفاتحة',7),(108,'الكوثر',3),(112,'الإخلاص',4)");
for (const f of ["supabase/migrations/20261205_03_quran_bank_10m.sql","supabase/migrations/20261205_04_quran_bank_distinct_stems.sql","supabase/migrations/20261205_05_quran_bank_per_surah.sql"]) await db.exec(readFileSync(f,"utf8"));
const r = (await db.query("select public.thimar_quran_bank_build(17118786) as b")).rows[0].b;
console.log(JSON.stringify(r, null, 2).slice(0, 1200));
