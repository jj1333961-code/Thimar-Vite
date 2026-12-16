#!/usr/bin/env node
/**
 * فحوص ثابتة تضمن عدم عودة الثغرات التي أُصلحت في 2026-12-15.
 * كل فحص يقرأ الملفات فقط ولا يتصل بأي خدمة.
 */
import { existsSync, readFileSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (path) => readFileSync(ROOT + path, "utf8");
const failures = [];
const checks = [];

function check(name, condition, fix) {
  checks.push(name);
  if (!condition) failures.push({ name, fix });
}
function fileHas(path, needle) {
  if (!existsSync(ROOT + path)) return false;
  return read(path).includes(needle);
}

// 1) لا قبول JWT غير موقّع في دوال الإشعارات.
for (const path of ["supabase/functions/send-push/index.ts", "supabase/functions/send-update-notification/index.ts"]) {
  const text = read(path);
  check(`${path}: no unsigned jwtRole acceptance`, !text.includes("jwtRole(") && !text.includes('=== "service_role"'), "احذف مسار jwtRole واعتمد X-Push-Secret أو رمز الحملة الموقّع.");
  check(`${path}: constant-time secret compare`, text.includes("diff |="), "قارن الأسرار بزمن ثابت.");
}
check("send-update-notification: metadata URL allowlist", fileHas("supabase/functions/send-update-notification/index.ts", "INVALID_METADATA_URL"), "اقصر metadataUrl على نطاق ثمار الرسمي.");

// 2) Worker: إرسال الإشعارات لا يكون مجهولًا.
const worker = read("worker.js");
check("worker: push send requires auth", worker.includes('"/api/push/send"') && worker.includes("AUTH_REQUIRED") && worker.includes("verifySession(request, env)"), "أضف تحقق جلسة/سر قبل handlePush.");
check("worker: push recipient restricted", worker.includes("RECIPIENT_NOT_ALLOWED"), "اقصر الإرسال بجلسة المستخدم على حسابه.");
check("worker: push health requires secret", worker.includes('"/api/push/health"') && worker.includes("x-push-secret"), "احمِ /api/push/health بالسر.");
check("worker: AI system prompt fixed server-side", worker.includes("FIXED_SYSTEM_PROMPT") && worker.includes('m.role === "user" || m.role === "assistant"'), "لا تقبل رسائل system من العميل.");

// 3) قاعدة البيانات: ترحيل التقوية موجود ويغطي البنود.
const mig = "supabase/migrations/20261215_01_security_hardening.sql";
check("migration: hardening file exists", existsSync(ROOT + mig), "أضف ترحيل التقوية.");
if (existsSync(ROOT + mig)) {
  const text = read(mig);
  check("migration: revoke arena cleanup from anon", text.includes("revoke all on function public.thimar_arena_cleanup() from public, anon, authenticated"), "اسحب execute من anon/authenticated.");
  check("migration: server-side elapsed time", text.includes("v_room.question_started_at"), "احسب الزمن من question_started_at.");
  check("migration: server-side player name", text.includes("thimar_arena_guest_sessions g where g.guest_id = v_me"), "اشتق الاسم من الحساب/الضيف.");
  check("migration: guest rate limit by client IP", text.includes("public.thimar_client_ip()"), "حدّ إنشاء جلسات الضيوف بعنوان IP.");
  check("migration: security status minimized", text.includes("'lockedAt', '2026-11-27'") && !text.includes("'liveSessions',"), "أزل الأعداد الحساسة من thimar_security_status.");
}
const lockdown = read("supabase/migrations/20261127_03_lockdown_api_only.sql");
check("rls: lockdown revokes thimar tables", lockdown.includes("revoke all on table public.%I from public, anon, authenticated") && lockdown.includes("enable row level security"), "أبقِ RLS وسحب الأذونات.");
check("rls: arena tables revoked", fileHas("supabase/migrations/20261204_01_arena_api.sql", "revoke all on table public.thimar_arena_answers from public, anon, authenticated"), "أبقِ سحب أذونات جداول Arena.");

// 4) المصادقة والجلسات في المكالمات والـ TURN.
check("calls: hmac session verification", fileHas("supabase/functions/thimar-calls/index.ts", "parsedHeader.alg !== \"HS256\"") && fileHas("supabase/functions/thimar-calls/index.ts", "sessionIsLive"), "تحقق من التوقيع والجلسة الحية.");
check("turn: signed session required", fileHas("supabase/functions/thimar-turn/index.ts", "verifySessionToken(token, sessionSecret)"), "لا تُصدر TURN بلا جلسة موقّعة.");
check("notify: bound FCM token check", fileHas("supabase/functions/thimar-notify/index.ts", 'tokenRow.account_id !== senderId'), "تحقق من ربط رمز المرسل بالحساب.");

// 5) XSS/كود خطير في الواجهة.
check("frontend: no dangerouslySetInnerHTML", !/dangerouslySetInnerHTML/.test(read("src/components/StudentCard.tsx")), "لا تستخدم HTML خامًا.");
check("StudentCard: escaped print title", fileHas("src/components/StudentCard.tsx", "safeTitle"), "اهرّب اسم الطالب قبل document.write.");

// 6) الألغاز أُزيلت من الواجهة والتنقل.
const dashboard = read("src/components/Dashboard.tsx");
check("puzzles: removed from nav", !dashboard.includes('id: "games"') && !dashboard.includes("ChallengesPage"), "أزل تبويب الألغاز من التنقل.");
check("puzzles: page files removed", !existsSync(ROOT + "src/components/dashboard/GamesPage.tsx") && !existsSync(ROOT + "src/components/dashboard/ChallengesPage.tsx") && !existsSync(ROOT + "src/lib/challenges.ts"), "احذف ملفات صفحة الألغاز.");

// 7) سبيل الإشعارات في الواجهة يرسل رمز الجلسة.
const push = read("src/lib/push.ts");
check("client push: sends Authorization on send", push.includes("Authorization: `Bearer ${currentToken()}`") && push.includes('"/api/push/send"'), "أرفق رمز الجلسة مع طلب الإرسال.");

if (failures.length) {
  console.error(`HARDENING_FAILED: ${failures.length} من ${checks.length} فحصًا فشل:`);
  for (const item of failures) console.error(`  - ${item.name}\n    الإصلاح: ${item.fix}`);
  process.exit(1);
}
console.log(`HARDENING_OK: ${checks.length} فحصًا ناجحًا.`);
