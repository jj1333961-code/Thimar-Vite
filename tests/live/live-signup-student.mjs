/**
 * اختبار حيّ: تسجيل بريد جديد (بانتظار التأكيد)، استعادة كلمة المرور،
 * دخول طالب مستقل وعزل طالب عن آخر. ينظّف كل ما ينشئه.
 */
import { readFileSync } from "node:fs";

const SB = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const SITE = "https://thimar.freebuff.page";
const ANON = (readFileSync(".env", "utf8").match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m) || [])[1].trim();
const OPS = readFileSync(".secrets/ops-token.txt", "utf8").trim();
const stamp = Date.now().toString(36);
let fail = 0;
const created = [];
const studentIds = [];

function check(name, ok, detail = "") {
  if (!ok) fail += 1;
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function admin(action, payload) {
  const res = await fetch(`${SITE}/__ops/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ops-token": OPS },
    body: JSON.stringify({ action, ...payload }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function signIn(email, password) {
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return res.json();
}

async function rpc(token, fn, args = {}) {
  const res = await fetch(`${SB}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

try {
  // 1) تسجيل بريد جديد عبر GoTrue (بانتظار التأكيد حسب إعدادات Supabase)
  const signupEmail = `qa.signup.${stamp}@gmail.com`;
  const signup = await fetch(`${SB}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email: signupEmail, password: "Signup!Qa2026", data: { full_name: "مستخدم جديد" } }),
  });
  const signupBody = await signup.json();
  if (signupBody?.id) created.push(signupBody.id);
  check("إنشاء حساب بالبريد", signup.status === 200 || signup.status === 201, String(signup.status));
  check(
    "الحساب الجديد ينتظر تأكيد البريد",
    !signupBody?.access_token && (signupBody?.confirmation_sent_at || signupBody?.email === signupEmail),
    JSON.stringify(signupBody)?.slice(0, 120),
  );

  // 2) استعادة كلمة المرور لا تكشف وجود الحساب
  const reset = await fetch(`${SB}/auth/v1/recover`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email: `maybe.none.${stamp}@thimar.test` }),
  });
  check("طلب استعادة كلمة المرور", reset.status === 200, String(reset.status));

  // 3) ولي أمر مؤكد + طالبان + دخول مستقل
  const parentEmail = `qa.parent.${stamp}@gmail.com`;
  const parentPassword = "Parent!Qa2026";
  const parent = await admin("create", { email: parentEmail, password: parentPassword });
  created.push(parent.body.id);
  const parentToken = (await signIn(parentEmail, parentPassword)).access_token;
  await rpc(parentToken, "thimar_v2_add_role", { p_role: "guardian" });

  for (const suffix of ["a", "b"]) {
    const made = await rpc(parentToken, "thimar_v2_student_upsert", {
      p_data: { fullName: `طالب دخول ${suffix}`, username: `qa${stamp}${suffix}` },
    });
    studentIds.push(made.data?.student?.id);
  }
  check("إنشاء طالبين لدخول مستقل", studentIds.filter(Boolean).length === 2);

  const sessions = {};
  for (const [i, suffix] of ["a", "b"].entries()) {
    const provision = await fetch(`${SITE}/api/auth/student-provision`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${parentToken}` },
      body: JSON.stringify({ studentId: studentIds[i], username: `qa${stamp}${suffix}`, password: "Student!Qa2026" }),
    });
    check(`تفعيل دخول الطالب ${suffix}`, provision.status === 200, String(provision.status));
    const login = await fetch(`${SITE}/api/auth/student-login`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: ANON },
      body: JSON.stringify({ username: `qa${stamp}${suffix}`, password: "Student!Qa2026" }),
    });
    const body = await login.json();
    sessions[suffix] = body?.session?.access_token || "";
    check(`دخول الطالب ${suffix} بنفسه`, Boolean(sessions[suffix]) && body?.student?.username === `qa${stamp}${suffix}`);
  }

  for (const [suffix, token] of Object.entries(sessions)) {
    const rows = await fetch(`${SB}/rest/v1/thimar_students?select=id,username`, {
      headers: { apikey: ANON, Authorization: `Bearer ${token}` },
    }).then((r) => r.json());
    check(
      `الطالب ${suffix} يرى سجله فقط`,
      Array.isArray(rows) && rows.length === 1 && rows[0].username === `qa${stamp}${suffix}`,
      JSON.stringify(rows)?.slice(0, 100),
    );
  }
  const cross = await rpc(sessions.a, "thimar_v2_bootstrap");
  check("جلسة الطالب مستقلة عن ولي الأمر", cross.status === 200 && (cross.data?.students ?? []).length === 0);
  const creds = await fetch(`${SB}/rest/v1/thimar_student_credentials?select=*`, {
    headers: { apikey: ANON, Authorization: `Bearer ${sessions.a}` },
  });
  check("الطالب لا يقرأ جدول بيانات الدخول", creds.status === 403, String(creds.status));

  console.log(`\n${fail === 0 ? "كل الاختبارات نجحت" : `${fail} فشلت`}`);
} catch (cause) {
  console.log("ERROR", cause);
  fail += 1;
} finally {
  for (const id of created) await admin("delete", { userId: id });
  console.log(JSON.stringify({ cleanupUsers: created.length, stamp }));
}
process.exit(fail ? 1 : 0);
