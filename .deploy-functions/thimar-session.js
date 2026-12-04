// supabase/functions/thimar-session/index.ts
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import bcrypt from "https://esm.sh/bcryptjs@2.4.3";
var TTL_SECONDS = (() => {
  const raw = Number(Deno.env.get("SESSION_TTL_SECONDS") ?? 3 * 60 * 60);
  if (!Number.isFinite(raw)) return 3 * 60 * 60;
  return Math.min(Math.max(Math.floor(raw), 900), 12 * 60 * 60);
})();
var REFRESH_GRACE_SECONDS = 30 * 24 * 60 * 60;
var ROTATED_REFRESH_GRACE_SECONDS = 60 * 60;
var LOGIN_WINDOW_MS = 15 * 60 * 1e3;
var LOGIN_MAX_FAILURES = 10;
async function loginIsLimited(supabase, key) {
  try {
    const { data, error } = await supabase.rpc("thimar_rate_hit", {
      p_key: key,
      p_limit: LOGIN_MAX_FAILURES
    });
    if (error) return false;
    return data === false;
  } catch {
    return false;
  }
}
async function noteLoginFailure(supabase, key) {
  try {
    await supabase.rpc("thimar_rate_fail", { p_key: key });
  } catch {
  }
}
async function clearLoginFailures(supabase, key) {
  try {
    await supabase.from("thimar_auth_rate_limits").delete().eq("key", key);
  } catch {
  }
}
var SESSION_ALLOWED_ORIGINS = /* @__PURE__ */ new Set([
  "https://thimar.freebuff.page",
  "http://localhost:3000",
  "http://localhost:5173"
]);
var corsHeaders = (origin) => {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-session-token",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    Vary: "Origin"
  };
  if (SESSION_ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
};
function b64url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlStr(str) {
  return b64url(new TextEncoder().encode(str));
}
function b64urlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
async function hmacSign(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
function sessionSigningKey() {
  return (Deno.env.get("SESSION_SIGNING_SECRET") ?? "").trim();
}
function sha256Hex(input) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)).then(
    (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")
  );
}
async function readToken(token, secret) {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;
  let parsedHeader;
  let parsedPayload;
  try {
    parsedHeader = JSON.parse(new TextDecoder().decode(b64urlToBytes(header)));
    parsedPayload = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
  } catch {
    return null;
  }
  if (parsedHeader.alg !== "HS256" || parsedPayload.scope !== "session") return null;
  const sub = typeof parsedPayload.sub === "string" ? parsedPayload.sub.trim() : "";
  const jti = typeof parsedPayload.jti === "string" ? parsedPayload.jti.trim() : "";
  const exp = Number(parsedPayload.exp);
  const iat = Number(parsedPayload.iat);
  if (!sub || !jti || !Number.isFinite(exp) || !Number.isFinite(iat)) return null;
  const expected = await hmacSign(secret, `${header}.${payload}`);
  let provided;
  try {
    provided = b64urlToBytes(signature);
  } catch {
    return null;
  }
  if (expected.length !== provided.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ provided[i];
  if (diff !== 0) return null;
  return { sub, jti, exp, iat };
}
async function verifyPassword(password, hash, salt, algo) {
  const stored = String(hash ?? "");
  if (!stored) return false;
  if (algo === "bcrypt" || stored.startsWith("$2")) {
    try {
      return await bcrypt.compare(password, stored);
    } catch {
      return false;
    }
  }
  return await sha256Hex(`${salt}:${password}`) === stored;
}
async function issueToken(secret, sub, jti, ttl) {
  const now = Math.floor(Date.now() / 1e3);
  const exp = now + ttl;
  const header = b64urlStr(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64urlStr(JSON.stringify({ sub, jti, iat: now, exp, scope: "session", v: 2 }));
  const signature = b64url(await hmacSign(secret, `${header}.${payload}`));
  return { token: `${header}.${payload}.${signature}`, exp };
}
Deno.serve(async (request) => {
  const origin = request.headers.get("Origin") ?? "";
  const headers = { ...corsHeaders(origin), "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const signingSecret = sessionSigningKey();
    if (!supabaseUrl || !serviceKey || !signingSecret) {
      return new Response(JSON.stringify({ error: "SERVER_MISCONFIGURED" }), { status: 503, headers });
    }
    const supabase = createClient(supabaseUrl, serviceKey);
    const body = await request.json().catch(() => ({}));
    const action = String(body.action ?? "login").toLowerCase();
    const authHeader = request.headers.get("Authorization") ?? "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const bearer = (request.headers.get("X-Session-Token") ?? "").trim() || (bearerMatch ? bearerMatch[1].trim() : "");
    if (action === "logout") {
      const claims = await readToken(bearer, signingSecret);
      if (!claims) return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      const { error: error2 } = await supabase.from("thimar_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString(), revoked_reason: "logout" }).eq("id", claims.jti).eq("account_id", claims.sub).is("revoked_at", null);
      if (error2) return new Response(JSON.stringify({ error: "LOGOUT_FAILED" }), { status: 500, headers });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }
    if (action === "device") {
      const accountId = String(body.accountId ?? "").trim();
      const deviceId = String(body.deviceId ?? "").trim();
      const deviceSecret = String(body.deviceSecret ?? "").trim();
      if (!accountId || !deviceId || !deviceSecret || accountId.length > 80 || deviceId.length > 200) {
        return new Response(JSON.stringify({ error: "INVALID_DEVICE_CREDENTIALS" }), { status: 400, headers });
      }
      const { data: authorization, error: authError } = await supabase.from("thimar_device_authorizations").select("account_id,device_id,secret_hash,expires_at,revoked_at").eq("account_id", accountId).eq("device_id", deviceId).maybeSingle();
      if (authError) return new Response(JSON.stringify({ error: "DEVICE_LOOKUP_FAILED" }), { status: 500, headers });
      if (!authorization || authorization.revoked_at) {
        return new Response(JSON.stringify({ error: "DEVICE_NOT_AUTHORIZED" }), { status: 401, headers });
      }
      if (new Date(authorization.expires_at).getTime() <= Date.now()) {
        return new Response(JSON.stringify({ error: "DEVICE_AUTHORIZATION_EXPIRED" }), { status: 401, headers });
      }
      let secretOk = false;
      try {
        secretOk = await bcrypt.compare(deviceSecret, String(authorization.secret_hash ?? ""));
      } catch {
        secretOk = false;
      }
      if (!secretOk) return new Response(JSON.stringify({ error: "DEVICE_NOT_AUTHORIZED" }), { status: 401, headers });
      const { data: account } = await supabase.from("thimar_accounts").select("id,status,banned").eq("id", accountId).maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti2 = crypto.randomUUID();
      const issued2 = await issueToken(signingSecret, account.id, jti2, TTL_SECONDS);
      const { error: insErr2 } = await supabase.from("thimar_sessions").insert({
        id: jti2,
        account_id: account.id,
        expires_at: new Date(issued2.exp * 1e3).toISOString()
      });
      if (insErr2) {
        return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      }
      await supabase.from("thimar_device_authorizations").update({ last_used_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("account_id", account.id).eq("device_id", deviceId);
      return new Response(
        JSON.stringify({ token: issued2.token, accountId: account.id, expiresAt: issued2.exp, ttl: TTL_SECONDS }),
        { status: 200, headers }
      );
    }
    if (action === "exchange") {
      const apiToken = String(body.apiToken ?? "").trim();
      if (!/^ts_[a-f0-9]{64}$/i.test(apiToken)) {
        return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      }
      const { data: apiSession } = await supabase.from("thimar_api_sessions").select("account_id,expires_at,revoked_at").eq("token_hash", await sha256Hex(apiToken)).maybeSingle();
      if (!apiSession || apiSession.revoked_at || new Date(apiSession.expires_at).getTime() <= Date.now()) {
        return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), { status: 401, headers });
      }
      const { data: account } = await supabase.from("thimar_accounts").select("id,status,banned").eq("id", apiSession.account_id).maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti2 = crypto.randomUUID();
      const issued2 = await issueToken(signingSecret, account.id, jti2, TTL_SECONDS);
      const { error: insErr2 } = await supabase.from("thimar_sessions").insert({
        id: jti2,
        account_id: account.id,
        expires_at: new Date(issued2.exp * 1e3).toISOString()
      });
      if (insErr2) {
        return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      }
      return new Response(
        JSON.stringify({ token: issued2.token, accountId: account.id, expiresAt: issued2.exp, ttl: TTL_SECONDS }),
        { status: 200, headers }
      );
    }
    if (action === "refresh") {
      const claims = await readToken(bearer, signingSecret);
      if (!claims) return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      const { data: row2 } = await supabase.from("thimar_sessions").select("id,account_id,expires_at,revoked_at,revoked_reason").eq("id", claims.jti).maybeSingle();
      if (!row2 || row2.account_id !== claims.sub) {
        return new Response(JSON.stringify({ error: "SESSION_REVOKED" }), { status: 401, headers });
      }
      const revokedAtMs = row2.revoked_at ? Date.parse(String(row2.revoked_at)) : 0;
      const rotatedRecently = Boolean(row2.revoked_at) && String(row2.revoked_reason ?? "") === "rotated" && Number.isFinite(revokedAtMs) && Date.now() - revokedAtMs < ROTATED_REFRESH_GRACE_SECONDS * 1e3;
      if (row2.revoked_at && !rotatedRecently) {
        return new Response(JSON.stringify({ error: "SESSION_REVOKED" }), { status: 401, headers });
      }
      const graceEnds = new Date(row2.expires_at).getTime() / 1e3 + REFRESH_GRACE_SECONDS;
      if (graceEnds < Date.now() / 1e3) {
        return new Response(JSON.stringify({ error: "SESSION_EXPIRED" }), { status: 401, headers });
      }
      const { data: account } = await supabase.from("thimar_accounts").select("id,status,banned").eq("id", claims.sub).maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti2 = crypto.randomUUID();
      const issued2 = await issueToken(signingSecret, claims.sub, jti2, TTL_SECONDS);
      const { error: insErr2 } = await supabase.from("thimar_sessions").insert({
        id: jti2,
        account_id: claims.sub,
        expires_at: new Date(issued2.exp * 1e3).toISOString(),
        rotated_from: claims.jti
      });
      if (insErr2) return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      await supabase.from("thimar_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString(), revoked_reason: "rotated" }).eq("id", claims.jti).is("revoked_at", null);
      return new Response(
        JSON.stringify({ token: issued2.token, accountId: claims.sub, expiresAt: issued2.exp }),
        { status: 200, headers }
      );
    }
    const username = String(body.username ?? "").trim();
    const password = String(body.password ?? "");
    if (!username || !password) {
      return new Response(JSON.stringify({ error: "MISSING_CREDENTIALS" }), { status: 400, headers });
    }
    const loginKey = `login:${username.toLowerCase()}`;
    if (await loginIsLimited(supabase, loginKey)) {
      return new Response(
        JSON.stringify({ error: "TOO_MANY_ATTEMPTS", retryAfter: Math.floor(LOGIN_WINDOW_MS / 1e3) }),
        { status: 429, headers: { ...headers, "Retry-After": String(Math.floor(LOGIN_WINDOW_MS / 1e3)) } }
      );
    }
    const { data: row, error } = await supabase.from("thimar_accounts").select("id,username,password_hash,password_salt,password_algo,status,banned").eq("username", username).maybeSingle();
    if (error || !row) {
      await noteLoginFailure(supabase, loginKey);
      return new Response(JSON.stringify({ error: "INVALID_CREDENTIALS" }), { status: 401, headers });
    }
    if (row.banned || row.status !== "active") {
      return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
    }
    const salt = String(row.password_salt ?? "");
    const hash = String(row.password_hash ?? "");
    const algo = String(row.password_algo ?? "sha256");
    if (!hash || !await verifyPassword(password, hash, salt, algo)) {
      await noteLoginFailure(supabase, loginKey);
      return new Response(JSON.stringify({ error: "INVALID_CREDENTIALS" }), { status: 401, headers });
    }
    await clearLoginFailures(supabase, loginKey);
    const jti = crypto.randomUUID();
    const issued = await issueToken(signingSecret, row.id, jti, TTL_SECONDS);
    const { error: insErr } = await supabase.from("thimar_sessions").insert({
      id: jti,
      account_id: row.id,
      expires_at: new Date(issued.exp * 1e3).toISOString()
    });
    if (insErr) {
      return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
    }
    return new Response(
      JSON.stringify({ token: issued.token, accountId: row.id, expiresAt: issued.exp, ttl: TTL_SECONDS }),
      { status: 200, headers }
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "SERVER_ERROR" }), {
      status: 500,
      headers
    });
  }
});
