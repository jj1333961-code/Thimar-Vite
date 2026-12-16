/**
 * اختبار سلوك دوال الإشعارات (send-push / send-update-notification) محليًا
 * عبر Deno وهمي + fetch وهمي. لا يتصل بأي خدمة ولا يرسل إشعارًا حقيقيًا.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { transform } from "esbuild";

const STUB = `const createClient = () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) });`;

async function loadFunction(path, env, fetchImpl) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const stripped = source.replace(/^import\s+\{[^}]*\}\s+from\s+"https:\/\/esm\.sh\/[^"]+";\s*$/m, STUB);
  const { code } = await transform(stripped, { loader: "ts", format: "esm", target: "es2022" });
  const file = `/tmp/thimar-edge-test-${Math.random().toString(36).slice(2)}.mjs`;
  writeFileSync(file, code);
  let handler = null;
  globalThis.Deno = {
    env: { get: (name) => env[name] ?? "" },
    serve: (fn) => { handler = fn; },
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl ?? (async () => { throw new Error("unexpected fetch"); });
  await import(`${file}?t=${Date.now()}`);
  return {
    async call(request) {
      try { return await handler(request); } finally { globalThis.fetch = prevFetch; }
    },
    restore() { globalThis.fetch = prevFetch; },
  };
}

const forged = (() => {
  const h = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify({ role: "service_role", sub: "attacker", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return `${h}.${p}.forged`;
})();
const SECRET = "test-secret-value-1234567890";

function request(body, headers = {}) {
  return new Request("https://edge.test/function", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("send-push rejects forged service_role JWT", async () => {
  const fn = await loadFunction("supabase/functions/send-push/index.ts", { THIMAR_PUSH_SECRET: SECRET }, null);
  const res = await fn.call(request({ accountIds: ["victim"] }, { Authorization: `Bearer ${forged}` }));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "UNAUTHORIZED");
});

test("send-push accepts only the shared secret and then requires FCM config", async () => {
  const fn = await loadFunction("supabase/functions/send-push/index.ts", { THIMAR_PUSH_SECRET: SECRET }, null);
  const bad = await fn.call(request({ accountIds: ["x"] }, { "X-Push-Secret": "wrong" }));
  assert.equal(bad.status, 401);
  const good = await fn.call(request({ accountIds: ["x"] }, { "X-Push-Secret": SECRET }));
  assert.equal(good.status, 501);
  assert.equal((await good.json()).error, "FCM_SERVICE_ACCOUNT_MISSING");
});

test("send-push fails closed when push secret is not configured", async () => {
  const fn = await loadFunction("supabase/functions/send-push/index.ts", {}, null);
  const res = await fn.call(request({}, { "X-Push-Secret": SECRET }));
  assert.equal(res.status, 501);
  assert.equal((await res.json()).error, "THIMAR_PUSH_SECRET_MISSING");
});

test("send-update-notification rejects forged service_role JWT", async () => {
  const fn = await loadFunction("supabase/functions/send-update-notification/index.ts", { THIMAR_PUSH_SECRET: SECRET }, null);
  const res = await fn.call(request({}, { Authorization: `Bearer ${forged}` }));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "UNAUTHORIZED");
});

test("send-update-notification blocks SSRF metadata URLs before fetching", async () => {
  const urls = [];
  const fn = await loadFunction(
    "supabase/functions/send-update-notification/index.ts",
    { THIMAR_PUSH_SECRET: SECRET, FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: "p", client_email: "a@b.c", private_key: "" }) },
    async (url) => {
    urls.push(String(url));
    throw new Error("fetch must not run");
    },
  );
  for (const metadataUrl of ["http://169.254.169.254/latest/meta-data", "https://evil.example/x", "https://thimar.freebuff.page.evil.example/android.json", "not a url"]) {
    const res = await fn.call(request({ metadataUrl }, { "X-Push-Secret": SECRET }));
    assert.equal(res.status, 400, metadataUrl);
    assert.equal((await res.json()).error, "INVALID_METADATA_URL", metadataUrl);
  }
  assert.deepEqual(urls, []);
});

test("send-update-notification fetches only official metadata host", async () => {
  const urls = [];
  const fn = await loadFunction(
    "supabase/functions/send-update-notification/index.ts",
    { THIMAR_PUSH_SECRET: SECRET, FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: "p", client_email: "a@b.c", private_key: "" }) },
    async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ available: false }), { status: 200, headers: { "content-type": "application/json" } });
    },
  );
  const res = await fn.call(request({ metadataUrl: "https://thimar.freebuff.page/updates/android.json" }, { "X-Push-Secret": SECRET }));
  assert.equal(urls.length, 1);
  assert.equal(urls[0], "https://thimar.freebuff.page/updates/android.json");
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "INVALID_OR_UNPUBLISHED_RELEASE");
});
