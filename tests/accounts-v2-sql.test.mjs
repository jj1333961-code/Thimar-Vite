/**
 * اختبارات SQL الحقيقية لنظام الحسابات v2 على PostgreSQL 17 (PGlite).
 *
 * تُطبّق ملفات الترحيل الثلاثة كما هي على مخطط يحاكي Supabase
 * (auth.users + أدوار anon/authenticated/service_role + pgcrypto في extensions)
 * ثم تختبر RLS والصلاحيات ودوال العلاقات وQR وربط الحساب القديم بمحاولات
 * وصول غير مصرّح بها فعليًا (SET ROLE authenticated + JWT sub).
 *
 * التشغيل: node --test tests/accounts-v2-sql.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = [
  "supabase/migrations/20261201_01_thimar_accounts_v2.sql",
  "supabase/migrations/20261201_02_thimar_accounts_v2_api.sql",
  "supabase/migrations/20261201_03_thimar_accounts_v2_backfill.sql",
];

const IDS = {
  owner: "11111111-1111-4111-8111-111111111111",
  teacher: "22222222-2222-4222-8222-222222222222",
  otherTeacher: "33333333-3333-4333-8333-333333333333",
  guardian: "44444444-4444-4444-8444-444444444444",
  student: "55555555-5555-4555-8555-555555555555",
  stranger: "66666666-6666-4666-8666-666666666666",
};

async function createDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    grant usage on schema public to anon, authenticated, service_role;

    create schema auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text,
      raw_user_meta_data jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );

    -- بديل pgcrypto المحلي: نفس التوقيع، تنفيذ حتمي كافٍ للاختبار.
    create schema extensions;
    create function extensions.digest(text, text) returns bytea
      language sql immutable as $$ select decode(md5($1), 'hex') $$;
    create function extensions.gen_random_bytes(int) returns bytea
      language sql volatile as $$
        select decode(substr(md5(random()::text || clock_timestamp()::text || $1::text), 1, $1 * 2), 'hex')
      $$;

    -- جداول/دوال قديمة يعتمد عليها الترحيل (مطابقة أسمائها وأعمدتها المستخدمة).
    create table public.thimar_accounts (
      id text primary key,
      type text not null default 'student',
      full_name text not null default '',
      country_code text not null default 'SA',
      phone text not null default '',
      email text not null default '',
      username text not null unique,
      created_at bigint not null default 0,
      status text not null default 'active',
      student jsonb,
      teacher jsonb,
      guardian jsonb,
      banned boolean not null default false,
      rejection_reason text,
      password_hash text,
      password_salt text,
      password_algo text not null default 'sha256'
    );
    create table public.thimar_tasmee_sessions (
      session_id uuid primary key default gen_random_uuid(),
      account_id text not null,
      created_at timestamptz not null default now()
    );

    create function public.thimar_pw_hash(p_password text) returns text
      language sql volatile as $$ select 'x' || md5(p_password) $$;
    create function public.thimar_pw_verify(p_password text, p_hash text, p_salt text, p_algo text)
      returns boolean language sql immutable
      as $$ select coalesce(p_hash, '') = 'x' || md5(coalesce(p_password, '')) $$;
    create function public.thimar_session_issue(p_account_id text, p_device_id text default null, p_platform text default null)
      returns jsonb language sql volatile
      as $$ select jsonb_build_object('token', 'tok-' || p_account_id, 'expiresAt', now() + interval '30 days') $$;
    create function public.thimar_account_json(p_row public.thimar_accounts) returns jsonb
      language sql immutable as $$
        select jsonb_build_object(
          'id', p_row.id, 'type', p_row.type, 'full_name', p_row.full_name,
          'username', p_row.username, 'status', p_row.status, 'banned', p_row.banned,
          'student', p_row.student, 'teacher', p_row.teacher, 'guardian', p_row.guardian)
      $$;
  `);
  for (const file of MIGRATIONS) {
    await db.exec(readFileSync(file, "utf8"));
  }
  return db;
}

const asUser = async (db, id, fn) => {
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${id}'`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role; reset request.jwt.claim.sub;");
  }
};

const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];

test("نظام الحسابات v2 — RLS والصلاحيات والعلاقات", async (t) => {
  const db = await createDatabase();

  /* ---------------- التهيئة ---------------- */
  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${IDS.owner}', 'owner@example.com', '{"full_name":"مالك الطالب"}'),
      ('${IDS.teacher}', 'teacher@example.com', '{"full_name":"معلم"}'),
      ('${IDS.otherTeacher}', 'other@example.com', '{"full_name":"معلم آخر"}'),
      ('${IDS.guardian}', 'guardian@example.com', '{"full_name":"ولي أمر"}'),
      ('${IDS.student}', 'student@example.com', '{"full_name":"طالب"}'),
      ('${IDS.stranger}', 'stranger@example.com', '{"full_name":"غريب"}');
  `);

  await t.test("المشغّل ينشئ ملفًا شخصيًا لكل مستخدم Auth", async () => {
    const row = await one(db, "select count(*)::int as n from public.thimar_profiles");
    assert.equal(row.n, 6);
  });

  await t.test("لا يوجد ربط تلقائي للحساب القديم بالبريد", async () => {
    const row = await one(db, "select count(*)::int as n from public.thimar_profiles where legacy_account_id is not null");
    assert.equal(row.n, 0);
  });

  const student = await asUser(db, IDS.owner, async () => {
    await db.query("select public.thimar_v2_add_role('teacher')");
    const result = await db.query("select public.thimar_v2_student_upsert($1::jsonb) as r", [
      JSON.stringify({ fullName: "أحمد الحفظ", username: "ahmad.hifz", level: "A2", currentSurah: 2, currentJuz: 1 }),
    ]);
    return result.rows[0].r.student;
  });

  await t.test("المالك يرى طالبه فقط", async () => {
    const rows = await asUser(db, IDS.owner, async () =>
      (await db.query("select id from public.thimar_students")).rows,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, student.id);
  });

  await t.test("طالب آخر لا يرى بيانات طالب ليس له", async () => {
    const rows = await asUser(db, IDS.stranger, async () =>
      (await db.query("select id from public.thimar_students")).rows,
    );
    assert.equal(rows.length, 0);
  });

  await t.test("معلم غير مرتبط لا يصل إلى الطالب", async () => {
    const rows = await asUser(db, IDS.otherTeacher, async () =>
      (await db.query("select id from public.thimar_students where id = $1", [student.id])).rows,
    );
    assert.equal(rows.length, 0);
    const denied = await asUser(db, IDS.otherTeacher, async () =>
      (await db.query("select public.thimar_v2_qr_issue($1) as r", [student.id]).then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(denied, /FORBIDDEN/);
  });

  await t.test("المعلم المرتبط يرى الطالب ولا يستطيع تعديله دون إذن", async () => {
    await db.query(
      `insert into public.thimar_account_relationships (student_id, profile_id, role, status, granted_by, accepted_at)
       values ($1, $2, 'teacher', 'active', $3, now())`,
      [student.id, IDS.teacher, IDS.owner],
    );
    const visible = await asUser(db, IDS.teacher, async () =>
      (await db.query("select id from public.thimar_students where id = $1", [student.id])).rows,
    );
    assert.equal(visible.length, 1);

    const managed = await asUser(db, IDS.teacher, async () =>
      (await db.query("select public.thimar_v2_can_manage_student($1) as ok", [student.id])).rows[0].ok,
    );
    assert.equal(managed, false);

    const noUpdate = await asUser(db, IDS.teacher, async () =>
      (await db.query("update public.thimar_students set level = 'Z9' where id = $1", [student.id])).affectedRows ?? 0,
    );
    assert.equal(noUpdate, 0);
  });

  await t.test("ولي الأمر المرتبط يرى ولا يعدّل افتراضيًا", async () => {
    await db.query(
      `insert into public.thimar_account_relationships (student_id, profile_id, role, status, granted_by, accepted_at)
       values ($1, $2, 'guardian', 'active', $3, now())`,
      [student.id, IDS.guardian, IDS.owner],
    );
    const visible = await asUser(db, IDS.guardian, async () =>
      (await db.query("select id from public.thimar_students where id = $1", [student.id])).rows,
    );
    assert.equal(visible.length, 1);
    const managed = await asUser(db, IDS.guardian, async () =>
      (await db.query("select public.thimar_v2_can_manage_student($1) as ok", [student.id])).rows[0].ok,
    );
    assert.equal(managed, false);
  });

  await t.test("لا يمكن تعديل مالك الطالب أو معرّفه القديم عبر API مباشر", async () => {
    const ownerChange = await asUser(db, IDS.owner, async () =>
      (await db.query("update public.thimar_students set owner_profile_id = $1 where id = $2", [IDS.stranger, student.id]).then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(ownerChange, /permission denied/i);

    const profileStatus = await asUser(db, IDS.owner, async () =>
      (await db.query("update public.thimar_profiles set status = 'suspended' where id = $1", [IDS.owner]).then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(profileStatus, /permission denied/i);
  });

  await t.test("بيانات دخول الطلاب ورموز QR غير قابلة للقراءة المباشرة", async () => {
    for (const table of ["thimar_student_credentials", "thimar_student_qr_tokens"]) {
      const denied = await asUser(db, IDS.owner, async () =>
        (await db.query(`select * from public.${table}`).then(
          () => "allowed",
          (error) => String(error.message),
        )),
      );
      assert.match(denied, /permission denied/i);
    }
  });

  await t.test("رمز QR يعمل للمصرح فقط ويُلغى", async () => {
    const issued = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_qr_issue($1) as r", [student.id])).rows[0].r,
    );
    assert.match(issued.token, /^tq_[0-9a-f]+$/);

    const allowed = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_qr_resolve($1) as r", [issued.token])).rows[0].r,
    );
    assert.equal(allowed.ok, true);
    assert.equal(allowed.student.fullName, "أحمد الحفظ");
    assert.equal(allowed.student.currentSurah, 2);

    const denied = await asUser(db, IDS.stranger, async () =>
      (await db.query("select public.thimar_v2_qr_resolve($1) as r", [issued.token])).rows[0].r,
    );
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, "FORBIDDEN");

    await asUser(db, IDS.owner, async () => db.query("select public.thimar_v2_qr_revoke($1)", [student.id]));
    const afterRevoke = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_qr_resolve($1) as r", [issued.token])).rows[0].r,
    );
    assert.equal(afterRevoke.ok, false);
    assert.equal(afterRevoke.reason, "INVALID_TOKEN");
  });

  await t.test("لا يمكن منح صفة admin من العميل", async () => {
    const result = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_add_role('admin')").then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(result, /INVALID_ROLE/);
  });

  await t.test("إضافة صفة معلم وولي أمر فورية", async () => {
    const roles = await asUser(db, IDS.guardian, async () => {
      await db.query("select public.thimar_v2_add_role('guardian')");
      await db.query("select public.thimar_v2_add_role('teacher')");
      return (await db.query("select role from public.thimar_account_roles where profile_id = $1", [IDS.guardian])).rows;
    });
    assert.deepEqual(roles.map((row) => row.role).sort(), ["guardian", "teacher"]);
  });

  await t.test("قبول دعوة الربط ينشئ علاقة نشطة", async () => {
    const code = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_invite_create('teacher_invite', $1, 'teacher') as r", [student.id])).rows[0].r.code,
    );
    await asUser(db, IDS.otherTeacher, async () => db.query("select public.thimar_v2_invite_accept($1)", [code]));
    const visible = await asUser(db, IDS.otherTeacher, async () =>
      (await db.query("select id from public.thimar_students where id = $1", [student.id])).rows,
    );
    assert.equal(visible.length, 1);
  });

  await t.test("إلغاء العلاقة لا يحذف سجل الطالب", async () => {
    const rel = await one(db, "select id from public.thimar_account_relationships where profile_id = $1 and student_id = $2", [
      IDS.otherTeacher,
      student.id,
    ]);
    await asUser(db, IDS.owner, async () =>
      db.query("select public.thimar_v2_relationship_revoke($1)", [rel.id]),
    );
    const stillThere = await one(db, "select count(*)::int as n from public.thimar_students where id = $1", [student.id]);
    assert.equal(stillThere.n, 1);
    const status = await one(db, "select status from public.thimar_account_relationships where id = $1", [rel.id]);
    assert.equal(status.status, "revoked");
  });

  await t.test("ربط الحساب القديم يتطلب كلمة المرور الصحيحة ولا يدمج بالبريد", async () => {
    await db.query(
      `insert into public.thimar_accounts (id, type, full_name, username, email, password_hash, student)
       values ('acc-legacy-1', 'student', 'طالب قديم', 'legacy.student', 'owner@example.com',
               public.thimar_pw_hash('secret123'),
               '{"level":"B1","birthDate":"2012-01-01","tuhfaLastVerse":40}')`,
    );

    const wrong = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_claim_legacy('legacy.student', 'wrong-pass')").then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(wrong, /INVALID_CREDENTIALS/);

    const linked = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_claim_legacy('legacy.student', 'secret123') as r")).rows[0].r,
    );
    assert.equal(linked.profile.legacyAccountId, "acc-legacy-1");

    const legacyStudent = await one(
      db,
      "select full_name, level, legacy_account_id, owner_profile_id from public.thimar_students where legacy_account_id = 'acc-legacy-1'",
    );
    assert.equal(legacyStudent.level, "B1");
    assert.equal(legacyStudent.owner_profile_id, IDS.owner);

    /* مستخدم آخر بنفس البريد لا يُربط تلقائيًا. */
    const strangerLink = await one(db, "select legacy_account_id from public.thimar_profiles where id = $1", [IDS.stranger]);
    assert.equal(strangerLink.legacy_account_id, null);
  });

  await t.test("تسجيل النشاط يميّز من لم يسجل الدخول بعد", async () => {
    const summary = await asUser(db, IDS.stranger, async () =>
      (await db.query("select public.thimar_v2_activity_summary(30) as r")).rows[0].r,
    );
    assert.equal(summary.status, "never_logged_in");
    assert.equal(summary.loginCount, 0);

    await asUser(db, IDS.stranger, async () => db.query("select public.thimar_v2_activity_touch('login', 'web')"));
    const after = await asUser(db, IDS.stranger, async () =>
      (await db.query("select public.thimar_v2_activity_summary(30) as r")).rows[0].r,
    );
    assert.equal(after.status, "active");
    assert.equal(after.loginCount, 1);
  });

  await t.test("جسر الحساب القديم ينشئ حسابًا واحدًا ولا يكرره", async () => {
    const first = await one(db, "select public.thimar_v2_ensure_legacy_account($1) as r", [IDS.stranger]);
    const second = await one(db, "select public.thimar_v2_ensure_legacy_account($1) as r", [IDS.stranger]);
    assert.equal(first.r.id, second.r.id);
    assert.equal(first.r.type, "student");
    assert.match(first.r.username, /^v2-/);
  });

  await t.test("لا يستطيع العميل استدعاء جسر الحساب القديم", async () => {
    const denied = await asUser(db, IDS.owner, async () =>
      (await db.query("select public.thimar_v2_ensure_legacy_account($1)", [IDS.owner]).then(
        () => "allowed",
        (error) => String(error.message),
      )),
    );
    assert.match(denied, /permission denied/i);
  });

  await t.test("تقرير الترحيل يثبت عدم حذف البيانات القديمة", async () => {
    const report = await one(db, "select public.thimar_v2_migration_report() as r");
    /* حسابان: القديم + حساب الجسر الذي أنشأه الاختبار السابق (لا حذف). */
    assert.equal(report.r.legacyAccounts, 2);
    assert.equal(report.r.legacyStudents, 2);
    assert.equal(report.r.studentsV2 >= 1, true);
    assert.equal(report.r.profiles, 6);
  });
});
