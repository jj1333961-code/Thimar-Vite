// supabase/functions/_shared/session.ts
var encoder = new TextEncoder();
function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - str.length % 4);
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function hmacVerify(secret, message, signatureB64) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify("HMAC", key, b64urlDecode(signatureB64), encoder.encode(message));
}
async function verifySessionToken(token, secret, nowSeconds = Math.floor(Date.now() / 1e3)) {
  if (!token || !secret) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const ok = await hmacVerify(secret, `${header}.${payload}`, signature);
    if (!ok) return null;
    const decoded = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (!decoded || typeof decoded.sub !== "string" || !decoded.sub) return null;
    if (typeof decoded.exp !== "number" || decoded.exp <= nowSeconds) return null;
    if (decoded.scope !== "session") return null;
    return { sub: String(decoded.sub), exp: decoded.exp, scope: "session" };
  } catch {
    return null;
  }
}
function bearerToken(request) {
  const fromHeader = (request.headers.get("X-Session-Token") ?? "").trim();
  if (fromHeader) return fromHeader;
  const header = request.headers.get("Authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return "";
  const value = header.slice(7).trim();
  if (value.split(".").length !== 3) return "";
  return value;
}

// supabase/functions/_shared/turn.ts
var TURN_MIN_TTL_SECONDS = 300;
var TURN_MAX_TTL_SECONDS = 7200;
var TURN_DEFAULT_TTL_SECONDS = 3600;
var encoder2 = new TextEncoder();
function clampTtl(value) {
  const ttl = Number(value);
  if (!Number.isFinite(ttl) || ttl <= 0) return TURN_DEFAULT_TTL_SECONDS;
  return Math.min(TURN_MAX_TTL_SECONDS, Math.max(TURN_MIN_TTL_SECONDS, Math.floor(ttl)));
}

// supabase/functions/thimar-turn/index.ts
var ALLOWED_ORIGINS = /* @__PURE__ */ new Set([
  "https://thimar.freebuff.page",
  "http://localhost:3000",
  "http://localhost:5173"
]);
var DEFAULT_TURN_URLS = [
  "turn:global.relay.metered.ca:80",
  "turn:global.relay.metered.ca:443",
  "turns:global.relay.metered.ca:443"
];
var DEFAULT_STUN_URLS = ["stun:stun.relay.metered.ca:80"];
function list(value, fallback) {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  return items.length ? items : fallback;
}
function corsHeaders(request) {
  const origin = request.headers.get("Origin") ?? "";
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    Vary: "Origin"
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(status, body, headers) {
  return new Response(JSON.stringify(body), { status, headers });
}
var buckets = /* @__PURE__ */ new Map();
function rateLimit(key, limit, now = Date.now()) {
  const windowMs = 6e4;
  const hits = (buckets.get(key) ?? []).filter((time) => now - time < windowMs);
  if (hits.length >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1e3)) };
  }
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, retryAfter: 0 };
}
async function handleTurnRequest(request, env) {
  const headers = corsHeaders(request);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-session-token",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Max-Age": "86400"
      }
    });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return json(405, { error: "METHOD_NOT_ALLOWED" }, headers);
  }
  const sessionSecret = (env("SESSION_SIGNING_SECRET") ?? "").trim();
  if (!sessionSecret) return json(503, { error: "SESSION_NOT_CONFIGURED" }, headers);
  const token = bearerToken(request);
  if (!token) return json(401, { error: "AUTH_REQUIRED" }, headers);
  const claims = await verifySessionToken(token, sessionSecret);
  if (!claims) return json(401, { error: "INVALID_SESSION" }, headers);
  const limited = rateLimit(`turn:${claims.sub}`, 60);
  if (!limited.ok) {
    return new Response(JSON.stringify({ error: "RATE_LIMITED", retryAfter: limited.retryAfter }), {
      status: 429,
      headers: { ...headers, "Retry-After": String(limited.retryAfter) }
    });
  }
  const ttl = clampTtl(env("TURN_TTL_SECONDS") ?? env("METERED_TTL_SECONDS"));
  const stunUrls = list(env("METERED_STUN_URLS") ?? "", DEFAULT_STUN_URLS);
  const meteredUrls = list(env("METERED_OPENRELAY_URLS") ?? "", DEFAULT_TURN_URLS);
  const iceServers = stunUrls.map((urls) => ({ urls }));
  const modes = ["stun"];
  const expiresAt = Math.floor(Date.now() / 1e3) + ttl;
  const meteredApiKey = (env("METERED_OPENRELAY_API_KEY") ?? "").trim();
  const meteredAppName = (env("METERED_OPENRELAY_APP_NAME") ?? env("METERED_OPENRELAY_DOMAIN") ?? "").trim();
  const meteredApiUrl = (env("METERED_TURN_CREDENTIALS_URL") ?? "").trim();
  let meteredMinted = false;
  if (meteredApiUrl || meteredApiKey && meteredAppName) {
    try {
      const url = meteredApiUrl || `https://${meteredAppName}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`;
      const response = await fetch(url, { headers: { accept: "application/json" } });
      if (response.ok) {
        const payload = await response.json();
        const list2 = Array.isArray(payload) ? payload : Array.isArray(payload.iceServers) ? payload.iceServers : [];
        for (const entry of list2) {
          if (!entry?.urls || !entry.username || !entry.credential) continue;
          const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter((item) => /^turns?:/i.test(item));
          if (!urls.length) continue;
          iceServers.push({ urls, username: entry.username, credential: entry.credential });
          meteredMinted = true;
        }
        if (meteredMinted) modes.push("metered-api");
      }
    } catch {
    }
  }
  if (!meteredMinted) {
    const meteredUser = (env("METERED_OPENRELAY_USERNAME") ?? "").trim();
    const meteredCredential = (env("METERED_OPENRELAY_CREDENTIAL") ?? "").trim();
    if (meteredUser && meteredCredential) {
      iceServers.push({ urls: meteredUrls, username: meteredUser, credential: meteredCredential });
      modes.push("metered-static");
    }
  }
  if (iceServers.length === stunUrls.length) {
    return json(503, { error: "TURN_NOT_CONFIGURED" }, headers);
  }
  return json(
    200,
    {
      iceServers,
      iceTransportPolicy: "all",
      ttl,
      turnMode: modes.join("+"),
      expiresAt: new Date(expiresAt * 1e3).toISOString(),
      providers: modes,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    },
    headers
  );
}
var deno = globalThis.Deno;
if (deno) deno.serve((request) => handleTurnRequest(request, (name) => deno.env.get(name) ?? ""));
export {
  handleTurnRequest,
  rateLimit
};
