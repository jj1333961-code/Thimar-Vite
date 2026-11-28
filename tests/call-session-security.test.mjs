import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("call server derives identity only from the signed session token", () => {
  const calls = read("../supabase/functions/thimar-calls/index.ts");
  assert.ok(calls.includes("const callerId = claims.sub;"));
  assert.equal(calls.includes("body.callerId"), false);
  assert.equal(calls.includes("body.caller_id"), false);
  assert.ok(calls.includes("sessionIsLive"));
  assert.ok(calls.includes("SESSION_SIGNING_SECRET"));
});

test("call and session CORS are origin allowlists, not wildcards", () => {
  const calls = read("../supabase/functions/thimar-calls/index.ts");
  assert.equal(calls.includes('"Access-Control-Allow-Origin": "*"'), false);
  assert.ok(calls.includes("allowedOrigins.has(requestOrigin)"));
  assert.ok(calls.includes("https://thimar.freebuff.page"));
  const session = read("../supabase/functions/thimar-session/index.ts");
  assert.equal(session.includes('origin || "*"'), false);
  assert.ok(session.includes("SESSION_ALLOWED_ORIGINS.has(origin)"));
});

test("a lost or stale call session is recovered from the device authorization", () => {
  const store = read("../src/lib/sessionStore.ts");
  assert.ok(store.includes('action: "device"'));
  assert.ok(store.includes("exchangeDeviceSession"));
  assert.ok(store.includes("clearSessionToken();"));
  assert.ok(store.includes("thimar.deviceSecret."));
  const server = read("../supabase/functions/thimar-session/index.ts");
  assert.ok(server.includes('if (action === "device")'));
  assert.ok(server.includes("bcrypt.compare(deviceSecret"));
  assert.ok(server.includes("authorization.revoked_at"));
  assert.ok(server.includes("authorization.expires_at"));
});

test("client no longer sends callerId as an authorization claim", () => {
  const client = read("../src/lib/call.ts");
  assert.ok(client.includes("Authorization = `Bearer ${token}`"));
  assert.ok(client.includes("ensureSessionToken"));
  assert.equal(client.includes("callerId}),"), false);
});
