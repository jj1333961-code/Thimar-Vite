import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("worker rejects anonymous /api/push/send", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { ASSETS: { fetch: async () => new Response("asset") } };
  const response = await worker.fetch(
    new Request("https://thimar.test/api/push/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: "victim-1", title: "x", body: "y" }),
    }),
    env,
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "AUTH_REQUIRED");
});

test("worker rejects forged service_role JWT on push send", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { ASSETS: { fetch: async () => new Response("asset") } };
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ role: "service_role", sub: "attacker", scope: "session", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  const response = await worker.fetch(
    new Request("https://thimar.test/api/push/send", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${header}.${payload}.forged` },
      body: JSON.stringify({ accountId: "attacker" }),
    }),
    env,
  );
  // لا يوجد خادم جلسات في الاختبار، فالفشل مغلق برفض الطلب.
  assert.equal(response.status, 401);
});

test("worker hides push health without server secret", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { ASSETS: { fetch: async () => new Response("asset") } };
  const response = await worker.fetch(new Request("https://thimar.test/api/push/health"), env);
  assert.equal(response.status, 404);
});

test("push edge functions never accept unsigned JWT role", () => {
  for (const path of ["supabase/functions/send-push/index.ts", "supabase/functions/send-update-notification/index.ts"]) {
    const text = read(path);
    assert.equal(text.includes("jwtRole("), false, `${path} must not use jwtRole`);
    assert.equal(text.includes('=== "service_role"'), false, `${path} must not trust JWT payload role`);
  }
});

test("send-update-notification restricts metadataUrl to official hosts", () => {
  const text = read("supabase/functions/send-update-notification/index.ts");
  assert.match(text, /INVALID_METADATA_URL/);
  assert.match(text, /allowed\.has\(parsed\.hostname\)/);
  assert.match(text, /parsed\.protocol !== "https:"/);
});

test("arena hardening migration computes elapsed time and name server-side", () => {
  const text = read("supabase/migrations/20261215_01_security_hardening.sql");
  assert.match(text, /coalesce\(v_room\.question_started_at, now\(\)\)/);
  assert.match(text, /from public\.thimar_arena_guest_sessions g where g\.guest_id = v_me/);
  assert.match(text, /revoke all on function public\.thimar_arena_cleanup\(\) from public, anon, authenticated/);
  assert.match(text, /thimar_client_ip\(\)/);
});

test("RLS lockdown remains in place", () => {
  const text = read("supabase/migrations/20261127_03_lockdown_api_only.sql");
  assert.match(text, /revoke all on table public\.%I from public, anon, authenticated/);
  assert.match(text, /alter table public\.%I enable row level security/);
});

test("StudentCard escapes title before document.write", () => {
  const text = read("src/components/StudentCard.tsx");
  assert.match(text, /safeTitle/);
  assert.match(text, /<title>بطاقة \$\{safeTitle\}<\/title>/);
});

test("puzzles page removed from navigation and code", () => {
  const dashboard = read("src/components/Dashboard.tsx");
  assert.equal(dashboard.includes('id: "games"'), false);
  assert.equal(dashboard.includes("ChallengesPage"), false);
});
