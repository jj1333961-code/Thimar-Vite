/**
 * اختبار حيّ لأول دخول (نفس مسار Google/Facebook/البريد الجديد):
 * مستخدم Auth بلا ملف حساب → session-exchange يجب أن ينشئ الملف ويعيد جلسة التطبيق،
 * ثم bootstrap وensure-profile يعملان. يُنظّف المستخدم في النهاية.
 */
import { readFileSync } from "node:fs";

const SB = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const SITE = "https://thimar.freebuff.page";
const ANON = (readFileSync(".env", "utf8").match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m) || [])[1].trim();
const OPS = readFileSync(".secrets/ops-token.txt", "utf8").trim();
const stamp = Date.now().toString(36);
const email = `qa.first.${stamp}@thimar.test`;
const password = "First!Qa2026";
let fail = 0;
let userId = "";

function check(name, ok, detail = "") {
  if (!ok) fail += 1;
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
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
  const made = await fetch(`${SITE}/__ops/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ops-token": OPS },
    body: JSON.stringify({ action: "create", email, password }),
  }).then((r) => r.json());
  userId = made?.id || "";
  check("إنشاء مستخدم Auth جديد", Boolean(userId));

  const token = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  })
    .then((r) => r.json())
    .then((b) => b.access_token || "");
  check("دخول المستخدم الجديد", Boolean(token));

  const before = await rpc(token, "thimar_v2_bootstrap");
  check("قبل المعالجة: لا ملف (PROFILE_MISSING)", before.status >= 400, String(before.status));

  const exchange = await fetch(`${SITE}/api/auth/session-exchange`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ op: "session-exchange" }),
  });
  const body = await exchange.json();
  check(
    "أول دخول يفتح جلسة التطبيق مباشرة",
    exchange.status === 200 && Boolean(body?.account?.id) && Boolean(body?.token),
    `${exchange.status} account=${Boolean(body?.account?.id)}`,
  );

  const boot = await rpc(token, "thimar_v2_bootstrap");
  check("ملف الحساب أُنشئ تلقائيًا", boot.status === 200 && Boolean(boot.data?.profile?.id), String(boot.status));
  check("الاسم الظاهر مأخوذ من الحساب", String(boot.data?.profile?.displayName || "").length > 0, boot.data?.profile?.displayName);
  check("لا صفات إدارية ممنوحة تلقائيًا", (boot.data?.roles ?? []).length === 0, JSON.stringify(boot.data?.roles));

  const ensured = await fetch(`${SITE}/api/auth/ensure-profile`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: "{}",
  });
  check("ensure-profile آمن لإعادة التنفيذ", ensured.status === 200, String(ensured.status));

  console.log(`\n${fail === 0 ? "كل الاختبارات نجحت" : `${fail} فشلت`}`);
} catch (cause) {
  console.log("ERROR", cause);
  fail += 1;
} finally {
  if (userId) {
    await fetch(`${SITE}/__ops/auth`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ops-token": OPS },
      body: JSON.stringify({ action: "delete", userId }),
    }).catch(() => undefined);
  }
  console.log(JSON.stringify({ cleanedUser: userId }));
}
process.exit(fail ? 1 : 0);
