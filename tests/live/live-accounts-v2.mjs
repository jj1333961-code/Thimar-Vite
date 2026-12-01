/**
 * اختبار حيّ شامل لنظام الحسابات v2 على الإنتاج (لا يعمل ضمن npm test).
 * يستخدم /__ops/auth المؤقت لإنشاء مستخدمي اختبار مؤكدين، ثم يتحقق من RLS
 * والعلاقات والدعوات والنقل وQR. يحذف كل ما أنشأه في النهاية.
 */
import { readFileSync } from "node:fs";

const SB = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const SITE = "https://thimar.freebuff.page";
const ANON = (readFileSync(".env", "utf8").match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m) || [])[1].trim();
const OPS = readFileSync(".secrets/ops-token.txt", "utf8").trim();
const stamp = Date.now().toString(36);
const results = [];
let failures = 0;

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function adminCreate(email, password) {
  const res = await fetch(`${SITE}/__ops/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ops-token": OPS },
    body: JSON.stringify({ action: "create", email, password }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`adminCreate ${email}: ${JSON.stringify(body)}`);
  return body.id;
}

async function adminDelete(id) {
  await fetch(`${SITE}/__ops/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ops-token": OPS },
    body: JSON.stringify({ action: "delete", userId: id }),
  }).catch(() => undefined);
}

async function signIn(email, password) {
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  return body.access_token || "";
}

async function rpc(token, fn, args = {}) {
  const res = await fetch(`${SB}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function rest(token, path) {
  const res = await fetch(`${SB}/rest/v1/${path}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${token}` },
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const teacherA = { email: `qa.teacher.a.${stamp}@thimar.test`, password: "Teacher!Qa2026" };
const teacherB = { email: `qa.teacher.b.${stamp}@thimar.test`, password: "Teacher!Qa2026" };
const guardian = { email: `qa.guardian.${stamp}@thimar.test`, password: "Guardian!Qa2026" };
const created = [];
const prefix = `qa${stamp}`;
const studentIds = [];

try {
  // 1) حسابات Auth جديدة (بريد مؤكد) + صفات
  for (const person of [teacherA, teacherB, guardian]) {
    person.id = await adminCreate(person.email, person.password);
    created.push(person.id);
    person.token = await signIn(person.email, person.password);
    check(`دخول ${person.email}`, Boolean(person.token));
  }
  check("صفة معلم فورية A", (await rpc(teacherA.token, "thimar_v2_add_role", { p_role: "teacher" })).status === 200, "200");
  check("صفة معلم فورية B", (await rpc(teacherB.token, "thimar_v2_add_role", { p_role: "teacher" })).status === 200, "200");
  check("صفة ولي أمر فورية", (await rpc(guardian.token, "thimar_v2_add_role", { p_role: "guardian" })).status === 200, "200");

  // 2) إنشاء 120 طالبًا دفعة واحدة لمعلم A
  let bulkOk = 0;
  for (let i = 0; i < 120; i += 1) {
    const res = await rpc(teacherA.token, "thimar_v2_student_upsert", {
      p_data: { fullName: `طالب دفعة ${i}`, username: `${prefix}s${i}`, level: "حلقة 1" },
    });
    if (res.status === 200) bulkOk += 1;
    else if (i === 0) console.log("bulk error", res.status, res.data);
  }
  check("إضافة 120 طالبًا", bulkOk === 120, `${bulkOk}/120`);
  const bootA = (await rpc(teacherA.token, "thimar_v2_bootstrap")).data;
  check("المعلم A يرى كل طلابه", (bootA?.students ?? []).length === 120, `${(bootA?.students ?? []).length}`);
  studentIds.push(...(bootA?.students ?? []).map((s) => s.id));

  // 3) عزل: المعلم B لا يرى طلاب A ولا يستطيع قراءتهم عبر REST
  const bootB = (await rpc(teacherB.token, "thimar_v2_bootstrap")).data;
  check("المعلم B لا يرى طلاب A", (bootB?.students ?? []).length === 0, `${(bootB?.students ?? []).length}`);
  const leak = await rest(teacherB.token, "thimar_students?select=id&limit=5");
  check("REST لا يسرّب طلاب A إلى B", Array.isArray(leak.data) && leak.data.length === 0, JSON.stringify(leak.data)?.slice(0, 80));
  const unauthorized = await rpc(teacherB.token, "thimar_v2_student_upsert", {
    p_data: { id: studentIds[0], fullName: "تلاعب" },
  });
  check("منع تعديل طالب غير مرتبط", unauthorized.status >= 400, String(unauthorized.status));

  // 4) دعوة ولي أمر + موافقة + صلاحيات + إلغاء
  await rpc(teacherA.token, "thimar_v2_link_by_username", {
    p_student: studentIds[0],
    p_username: guardian.email,
    p_role: "guardian",
  });
  const pending = (await rpc(guardian.token, "thimar_v2_pending_relationships")).data;
  check("ولي الأمر يرى طلب الربط", Array.isArray(pending) && pending.length >= 1, `${(pending ?? []).length}`);
  const acceptRes = await rpc(guardian.token, "thimar_v2_relationship_accept", { p_id: pending[0].id });
  check("قبول طلب الربط", acceptRes.status === 200);
  const guardBoot = (await rpc(guardian.token, "thimar_v2_bootstrap")).data;
  check("ولي الأمر يرى ابنه فقط", (guardBoot?.students ?? []).length === 1, `${(guardBoot?.students ?? []).length}`);
  const perm = await rpc(teacherA.token, "thimar_v2_relationship_permissions", {
    p_id: pending[0].id,
    p_permissions: { view_progress: true, edit_progress: false },
  });
  check("إدارة صلاحيات ولي الأمر", perm.status === 200, String(perm.status));
  const otherGuardianAttempt = await rpc(guardian.token, "thimar_v2_relationship_permissions", {
    p_id: pending[0].id,
    p_permissions: { view_progress: false, edit_progress: true },
  });
  check("منع ولي الأمر من توسيع صلاحياته", otherGuardianAttempt.status >= 400, String(otherGuardianAttempt.status));

  // 5) QR: إصدار بحقول محددة، تحقق، منع غير المصرح، إلغاء
  const qr = await rpc(teacherA.token, "thimar_v2_qr_issue", {
    p_student: studentIds[0],
    p_fields: { name: true, level: false, photo: false, surah: true, juz: false },
  });
  check("إصدار QR", qr.status === 200 && typeof qr.data?.token === "string", String(qr.status));
  const resolved = await rpc(teacherA.token, "thimar_v2_qr_resolve", { p_token: qr.data?.token ?? "x" });
  check(
    "مسح QR بالحقول المختارة فقط",
    resolved.data?.ok === true &&
      resolved.data?.student?.fullName === "طالب دفعة 0" &&
      !("level" in (resolved.data?.student ?? {})),
    JSON.stringify(resolved.data)?.slice(0, 140),
  );
  const strangerQr = await rpc(teacherB.token, "thimar_v2_qr_resolve", { p_token: qr.data?.token ?? "x" });
  check("منع غريب من مسح QR", strangerQr.data?.ok === false, JSON.stringify(strangerQr.data));
  await rpc(teacherA.token, "thimar_v2_qr_revoke", { p_student: studentIds[0] });
  const afterRevoke = await rpc(teacherA.token, "thimar_v2_qr_resolve", { p_token: qr.data?.token ?? "x" });
  check("QR ملغى لا يعمل", afterRevoke.data?.ok === false, JSON.stringify(afterRevoke.data));

  // 6) نقل طالب إلى معلم B ثم إرجاعه
  const move = await rpc(teacherA.token, "thimar_v2_student_transfer", {
    p_student: studentIds[1],
    p_from_profile: null,
    p_to_email: teacherB.email,
  });
  check("نقل طالب لمعلم آخر", move.status === 200, String(move.status));
  const bootB2 = (await rpc(teacherB.token, "thimar_v2_bootstrap")).data;
  check("المعلم B يرى الطالب المنقول فقط", (bootB2?.students ?? []).length === 1, `${(bootB2?.students ?? []).length}`);
  const stillA = (await rpc(teacherA.token, "thimar_v2_bootstrap")).data;
  check("الطالب المنقول خرج من قائمة المعلم A", (stillA?.students ?? []).length === 119, `${(stillA?.students ?? []).length}`);
  const guardStill = (await rpc(guardian.token, "thimar_v2_bootstrap")).data;
  check("ولي الأمر بقي مرتبطًا بعد النقل", (guardStill?.students ?? []).length === 1, `${(guardStill?.students ?? []).length}`);

  console.log(`\n${results.length - failures}/${results.length} نجحت، ${failures} فشلت`);
} catch (cause) {
  console.log("ERROR", cause);
  failures += 1;
} finally {
  for (const id of created) await adminDelete(id);
  console.log(JSON.stringify({ cleanupUsers: created.length, prefix, studentIds: studentIds.length }));
}
process.exit(failures ? 1 : 0);
