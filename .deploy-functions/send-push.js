// supabase/functions/send-push/index.ts
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
var ALLOWED_ORIGINS = /* @__PURE__ */ new Set([
  "https://thimar.freebuff.page",
  "https://site-a02c574077ed41d78e9450f109cacfd2.freebuff.page"
]);
var CHANNEL_ID = "thimar_notifications";
var CLICK_ACTION = "app.thimar.quran.OPEN_NOTIFICATION";
var encoder = new TextEncoder();
var cached = null;
function b64url(input) {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pemToDer(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const raw = atob(body);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}
async function accessToken(account) {
  const now = Math.floor(Date.now() / 1e3);
  if (cached && cached.expiresAt > now + 60) return cached.token;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${b64url(new Uint8Array(signature))}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  if (!response.ok) throw new Error(`token ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const data = await response.json();
  cached = { token: data.access_token, expiresAt: now + Number(data.expires_in ?? 3600) };
  return cached.token;
}
function corsHeaders(request) {
  const origin = request.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://thimar.freebuff.page",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin"
  };
}
function json(status, payload, headers) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
function jwtRole(token) {
  try {
    const part = token.split(".")[1];
    if (!part) return "";
    const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload?.role === "string" ? payload.role : "";
  } catch {
    return "";
  }
}
function authorized(request) {
  const expected = (Deno.env.get("THIMAR_PUSH_SECRET") ?? "").trim();
  if (!expected) return false;
  const direct = (request.headers.get("X-Push-Secret") ?? "").trim();
  const header = request.headers.get("Authorization") ?? "";
  const authToken = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (jwtRole(authToken) === "service_role") return true;
  const token = direct || authToken;
  if (!token || token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i += 1) diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
Deno.serve(async (request) => {
  const headers = corsHeaders(request);
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" }, headers);
  if (!(Deno.env.get("THIMAR_PUSH_SECRET") ?? "").trim()) {
    return json(501, { error: "THIMAR_PUSH_SECRET_MISSING" }, headers);
  }
  if (!authorized(request)) return json(401, { error: "UNAUTHORIZED" }, headers);
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "";
  if (!raw) return json(501, { error: "FCM_SERVICE_ACCOUNT_MISSING" }, headers);
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    return json(500, { error: "FCM_SERVICE_ACCOUNT_INVALID" }, headers);
  }
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
  const body = await request.json().catch(() => ({}));
  const title = String(body.title ?? "\u062B\u0645\u0627\u0631").slice(0, 120);
  const message = String(body.body ?? "").slice(0, 300);
  const url = typeof body.url === "string" && body.url.startsWith("/") ? body.url : "/";
  const tag = String(body.tag ?? "thimar").slice(0, 80);
  const accountIds = Array.isArray(body.accountIds) ? body.accountIds.filter((id) => typeof id === "string").slice(0, 500) : [];
  const directTokens = Array.isArray(body.tokens) ? body.tokens.filter((token) => typeof token === "string").slice(0, 500) : [];
  let tokens = directTokens;
  if (accountIds.length) {
    const { data, error } = await supabase.from("thimar_fcm_tokens").select("token").in("account_id", accountIds);
    if (error) return json(500, { error: error.message }, headers);
    tokens = [.../* @__PURE__ */ new Set([...tokens, ...(data ?? []).map((row) => row.token)])];
  }
  if (!tokens.length) return json(200, { sent: 0, note: "NO_TOKENS" }, headers);
  const bearer = await accessToken(account);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  const results = [];
  const stale = [];
  for (const token of tokens) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body: message },
          data: { title, body: message, url, tag },
          android: {
            priority: "HIGH",
            ttl: "86400s",
            collapse_key: tag,
            notification: {
              channel_id: CHANNEL_ID,
              icon: "ic_stat_thimar",
              color: "#0F5F4E",
              sound: "default",
              default_vibrate_timings: true,
              tag,
              click_action: CLICK_ACTION,
              visibility: "PUBLIC"
            }
          }
        }
      })
    });
    results.push({ token: token.slice(-8), ok: response.ok, status: response.status });
    if (response.status === 404 || response.status === 400) stale.push(token);
  }
  if (stale.length) {
    await supabase.from("thimar_fcm_tokens").delete().in("token", stale);
  }
  return json(
    200,
    { sent: results.filter((item) => item.ok).length, failed: results.filter((item) => !item.ok).length, results },
    headers
  );
});
