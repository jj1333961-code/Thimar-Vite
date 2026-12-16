#!/usr/bin/env node
/**
 * اختبار ترحيل 20261215_01_security_hardening.sql على PostgreSQL 17 محلي (PGlite)
 * بدوال تحمل نفس علامات دوال الإنتاج. لا يتصل بأي قاعدة إنتاجية ولا يعدّل بيانات.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261215_01_security_hardening.sql", "utf8");
const db = new PGlite();
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failed += 1;
};

await db.exec(`create role anon nologin; create role authenticated nologin;`);
await db.exec(`create schema if not exists extensions;`);
await db.exec(`
create table public.thimar_arena_rooms (id int primary key, question_started_at timestamptz);
create table public.thimar_accounts (id text primary key, full_name text, password_algo text);
create table public.thimar_arena_guest_sessions (guest_id text primary key, name text);
create function public.thimar_client_ip() returns text language sql stable as $$ select '203.0.113.10'::text $$;
create function public.thimar_arena_cleanup() returns void language sql as $$ select $$;
create function public.thimar_arena_guest(p_token text, p_op text, p_data jsonb) returns jsonb
language plpgsql as $$
declare v_device text := left(coalesce(p_data->>'device', 'unknown'), 80);
begin
  if not public.thimar_rate_hit('arena-guest:' || v_device, 12, interval '1 hour') then
    raise exception 'TOO_MANY_ATTEMPTS';
  end if;
  return '{}'::jsonb;
end $$;
create function public.thimar_arena_api(p_token text, p_op text, p_data jsonb) returns jsonb
language plpgsql as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_op text := lower(coalesce(p_op, ''));
  v_room public.thimar_arena_rooms;
  v_elapsed int;
  v_name text := left(coalesce(nullif(btrim(p_data->>'name'), ''), 'لاعب'), 40);
begin
  if v_op = '' then raise exception 'UNKNOWN_OP' using errcode = '22023'; end if;
  v_elapsed := greatest(0, least(coalesce((p_data->>'elapsedMs')::int, 0), 120000));
  return jsonb_build_object('elapsed', v_elapsed, 'name', v_name);
end $$;
create function public.thimar_security_status() returns jsonb language sql stable as $$
  select jsonb_build_object('liveSessions', 54, 'accounts', 8);
$$;
grant execute on function public.thimar_arena_cleanup() to anon, authenticated;
`);

const before = (await db.query(`select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) as d`)).rows[0].d;
check("precondition: old elapsed marker exists", before.includes("p_data->>'elapsedMs'"));
check("precondition: anon can execute cleanup", (await db.query(`select has_function_privilege('anon','public.thimar_arena_cleanup()','execute') as ok`)).rows[0].ok === true);

await db.exec(migration);
await db.exec(migration); // يجب أن يكون الترحيل قابلًا للتكرار بلا خطأ

const afterApi = (await db.query(`select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) as d`)).rows[0].d;
const afterGuest = (await db.query(`select pg_get_functiondef('public.thimar_arena_guest(text,text,jsonb)'::regprocedure) as d`)).rows[0].d;
const afterStatus = (await db.query(`select pg_get_functiondef('public.thimar_security_status()'::regprocedure) as d`)).rows[0].d;

check("elapsed computed from question_started_at", afterApi.includes("coalesce(v_room.question_started_at, now())") && !afterApi.includes("p_data->>'elapsedMs'"));
check("name derived from accounts/guest session", afterApi.includes("from public.thimar_accounts a where a.id = v_me") && afterApi.includes("from public.thimar_arena_guest_sessions g where g.guest_id = v_me"));
check("guest rate limit keyed by server IP", afterGuest.includes("arena-guest:' || public.thimar_client_ip()") && !afterGuest.includes("'arena-guest:' || v_device"));
check("anon cannot execute arena cleanup", (await db.query(`select has_function_privilege('anon','public.thimar_arena_cleanup()','execute') as ok`)).rows[0].ok === false);
check("authenticated cannot execute arena cleanup", (await db.query(`select has_function_privilege('authenticated','public.thimar_arena_cleanup()','execute') as ok`)).rows[0].ok === false);
check("security status hides counts", !afterStatus.includes("liveSessions") && afterStatus.includes("lockedAt"));
check("migration is idempotent", (afterApi.match(/question_started_at, now\(\)\)/g) ?? []).length === 1);

const statusValue = (await db.query(`select public.thimar_security_status() as v`)).rows[0].v;
check("security status callable and returns lock state", statusValue?.lockedAt === "2026-11-27" && !("liveSessions" in statusValue));

// اختبار ملف التراجع: يعيد الدوال والصلاحيات السابقة بلا أخطاء.
const rollback = readFileSync("supabase/migrations/20261215_01_security_hardening_rollback.sql", "utf8");
await db.exec(`create table if not exists public.thimar_api_sessions (revoked_at timestamptz, expires_at timestamptz);
create table if not exists public.thimar_password_resets (status text);
create table if not exists public.thimar_client_errors (created_at timestamptz);`);
await db.exec(rollback);
const rbApi = (await db.query(`select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) as d`)).rows[0].d;
const rbGuest = (await db.query(`select pg_get_functiondef('public.thimar_arena_guest(text,text,jsonb)'::regprocedure) as d`)).rows[0].d;
const rbStatus = (await db.query(`select pg_get_functiondef('public.thimar_security_status()'::regprocedure) as d`)).rows[0].d;
check("rollback restores client elapsed marker", rbApi.includes("p_data->>'elapsedMs'") && !rbApi.includes("question_started_at"));
check("rollback restores client name marker", rbApi.includes("coalesce(nullif(btrim(p_data->>'name'), ''), 'لاعب')") && !rbApi.includes("thimar_arena_guest_sessions g where g.guest_id = v_me"));
check("rollback restores guest device rate key", rbGuest.includes("'arena-guest:' || v_device") && !rbGuest.includes("thimar_client_ip()"));
check("rollback restores cleanup grants", (await db.query(`select has_function_privilege('anon','public.thimar_arena_cleanup()','execute') as ok`)).rows[0].ok === true);
check("rollback restores old security status", rbStatus.includes("liveSessions"));

if (failed) {
  console.error(`MIGRATION_TEST_FAILED: ${failed} فحصًا فشل`);
  process.exit(1);
}
console.log("MIGRATION_TEST_OK");
