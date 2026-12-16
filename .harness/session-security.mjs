// فحص عملي لحماية الدخول والجلسات:
// 1) هل يوجد حد لمحاولات كلمة المرور على دالة thimar-session؟
// 2) هل إبطال الجلسة عند تسجيل الخروج يمنع استخدام الرمز القديم؟
import fs from "node:fs";

const api = fs.readFileSync("/workspace/chats/d946da0783ff8899ce10bfbb/src/lib/api.ts", "utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup = "https://jbsvmpiwdwowizzfzlqr.supabase.co";

const login = async (username, password) => {
  const r = await fetch(`${sup}/functions/v1/thimar-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anon, Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ username, password }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// 1) مستخدم غير موجود: 15 محاولة خاطئة متتالية
const statuses = [];
for (let i = 0; i < 15; i += 1) {
  const r = await login("qa-rate-probe-does-not-exist", `wrong-pass-${i}`);
  statuses.push(r.status);
}
console.log("thimar-session brute-force statuses:", statuses.join(","));

// 2) جلسة QA: دخول ثم خروج ثم اختبار الرمز القديم
const ok = await login("qa1113twssha", "Qa1113pass!");
console.log("login:", ok.status, "token:", ok.body.token ? `len=${ok.body.token.length}` : "none");
const token = ok.body.token;

const pending = async (tok) => {
  const r = await fetch(`${sup}/functions/v1/thimar-calls`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anon,
      Authorization: `Bearer ${anon}`,
      "X-Session-Token": tok,
    },
    body: JSON.stringify({ action: "pending" }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

console.log("pending with fresh token:", JSON.stringify(await pending(token)));

const logout = await fetch(`${sup}/functions/v1/thimar-session`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    apikey: anon,
    Authorization: `Bearer ${anon}`,
    "X-Session-Token": token,
  },
  body: JSON.stringify({ action: "logout" }),
});
console.log("logout:", logout.status, JSON.stringify(await logout.json().catch(() => ({}))));

console.log("pending after logout:", JSON.stringify(await pending(token)));

// 3) رمز عشوائي غير موقّع
console.log("pending with forged token:", JSON.stringify(await pending("aaa.bbb.ccc")));
