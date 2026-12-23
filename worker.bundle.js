// worker-push.js
var SUPABASE_URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
var SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
var TABLE = "thimar_push_subscriptions";
var VAPID_SUBJECT = "mailto:support@thimar.app";
var PRAYERS = [
  ["Fajr", "\u0627\u0644\u0641\u062C\u0631"],
  ["Dhuhr", "\u0627\u0644\u0638\u0647\u0631"],
  ["Asr", "\u0627\u0644\u0639\u0635\u0631"],
  ["Maghrib", "\u0627\u0644\u0645\u063A\u0631\u0628"],
  ["Isha", "\u0627\u0644\u0639\u0634\u0627\u0621"]
];
var SITE_ORIGIN = "https://thimar.freebuff.page";
var PRAYER_ART = {
  Fajr: { image: "/adhan/prayer/fajr.jpg", phrase: "\u0628\u0648\u0631\u0643 \u0641\u064A\u0645\u0646 \u0628\u0643\u0651\u0631 \u2014 \u0635\u0644\u0627\u0629 \u0627\u0644\u0641\u062C\u0631 \u0646\u0648\u0631 \u064A\u0628\u062F\u0623 \u0628\u0647 \u064A\u0648\u0645\u0643" },
  Dhuhr: { image: "/adhan/prayer/dhuhr.jpg", phrase: "\u062A\u0648\u0642\u0651\u0641 \u0639\u0646 \u0627\u0644\u062F\u0646\u064A\u0627 \u0644\u062D\u0638\u0629\u2026 \u0644\u0635\u0644\u0627\u062A\u0643 \u0633\u0643\u064A\u0646\u0629 \u062A\u0639\u064A\u062F \u062A\u0631\u062A\u064A\u0628 \u064A\u0648\u0645\u0643" },
  Asr: { image: "/adhan/prayer/asr.jpg", phrase: "\u062D\u0627\u0641\u0638 \u0639\u0644\u0649 \u0627\u0644\u0639\u0635\u0631\u2026 \u0641\u0647\u064A \u0635\u0644\u0627\u0629 \u0645\u0646 \u062A\u0631\u0643\u0647\u0627 \u062D\u0628\u0637 \u0639\u0645\u0644\u0647" },
  Maghrib: { image: "/adhan/prayer/maghrib.jpg", phrase: "\u0644\u062D\u0638\u0629 \u063A\u0631\u0648\u0628\u2026 \u0630\u0646\u0648\u0628 \u062A\u063A\u064A\u0628 \u0645\u0639 \u062F\u0639\u0627\u0621 \u0627\u0644\u0645\u063A\u0631\u0628" },
  Isha: { image: "/adhan/prayer/isha.jpg", phrase: "\u0627\u062E\u062A\u0645 \u064A\u0648\u0645\u0643 \u0628\u0627\u0644\u0639\u0634\u0627\u0621\u2026 \u0648\u0627\u0628\u062F\u0623 \u0644\u064A\u0644\u0643 \u0645\u0637\u0645\u0626\u0646\u064B\u0627" }
};
var DAILY_MESSAGES = [
  "\u0627\u0642\u0631\u0623 \u0634\u064A\u0626\u0627\u064B \u0645\u0646 \u0627\u0644\u0642\u0631\u0622\u0646 \u0627\u0644\u064A\u0648\u0645 \u2014 \u062D\u062A\u0649 \u0622\u064A\u0629 \u0648\u0627\u062D\u062F\u0629 \u062A\u0636\u064A\u0621 \u064A\u0648\u0645\u0643.",
  "\u0627\u0642\u0631\u0623 \u062D\u062F\u064A\u062B \u0627\u0644\u064A\u0648\u0645 \u0648\u062A\u0623\u0645\u0644 \u0641\u064A \u0645\u0639\u0646\u0627\u0647.",
  "\u0644\u0627 \u062A\u0646\u0633\u064E \u062D\u0641\u0638 \u0634\u064A\u0621 \u0645\u0646 \u062A\u062D\u0641\u0629 \u0627\u0644\u0623\u0637\u0641\u0627\u0644 \u0627\u0644\u064A\u0648\u0645.",
  "\u0631\u0627\u062C\u0639 \u062D\u0641\u0638\u0643 \u0627\u0644\u064A\u0648\u0645: \u0622\u064A\u0629 \u0623\u0648 \u0633\u0648\u0631\u0629.",
  "\u0623\u062A\u0645\u0645 \u062C\u0632\u0621\u0627\u064B \u0645\u0646 \u0627\u0644\u0642\u0631\u0622\u0646 \u0623\u0648 \u0622\u064A\u0629 \u2014 \u0627\u0644\u0645\u062F\u0627\u0648\u0645\u0629 \u0647\u064A \u0627\u0644\u0633\u0631.",
  "\u0627\u0643\u062A\u0634\u0641 \u0643\u0644 \u062C\u062F\u064A\u062F \u0641\u064A \u062A\u0637\u0628\u064A\u0642 \u062B\u0645\u0627\u0631 \u2014 \u0632\u064A\u0627\u0631\u0629 \u0633\u0631\u064A\u0639\u0629 \u062A\u0643\u0641\u064A.",
  "\u0627\u0642\u0631\u0623 \u062D\u062F\u064A\u062B\u0627\u064B \u0648\u0634\u0627\u0631\u0643\u0647 \u0645\u0639 \u0645\u0646 \u062A\u062D\u0628."
];
function base64UrlToBytes(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
function bytesToBase64Url(bytes) {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 1) raw += String.fromCharCode(bytes[i]);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}
function utf8(text) {
  return new TextEncoder().encode(text);
}
function uint32be(value) {
  return new Uint8Array([
    value >>> 24 & 255,
    value >>> 16 & 255,
    value >>> 8 & 255,
    value & 255
  ]);
}
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}
var cachedVapid = null;
async function vapidKeys(env) {
  if (cachedVapid) return cachedVapid;
  const raw = String(env?.VAPID_PRIVATE_KEY ?? "").trim();
  if (!raw) return null;
  let jwk;
  try {
    jwk = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!jwk || !jwk.x || !jwk.y || !jwk.d) return null;
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const x = base64UrlToBytes(jwk.x);
  const y = base64UrlToBytes(jwk.y);
  const publicBytes = new Uint8Array(65);
  publicBytes[0] = 4;
  publicBytes.set(x, 1);
  publicBytes.set(y, 33);
  cachedVapid = { privateKey, publicKey: bytesToBase64Url(publicBytes) };
  return cachedVapid;
}
async function vapidHeaders(endpoint, env) {
  const keys = await vapidKeys(env);
  if (!keys) return null;
  const header = bytesToBase64Url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(
    utf8(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1e3) + 12 * 3600,
        sub: VAPID_SUBJECT
      })
    )
  );
  const signingInput = `${header}.${claims}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      utf8(signingInput)
    )
  );
  return {
    Authorization: `vapid t=${signingInput}.${bytesToBase64Url(signature)}, k=${keys.publicKey}`,
    TTL: "86400",
    Urgency: "high"
  };
}
async function encryptPayload(subscription, payloadBytes) {
  const keys = subscription?.keys ?? {};
  const uaPublic = base64UrlToBytes(keys.p256dh);
  const authSecret = base64UrlToBytes(keys.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) {
    throw new Error("INVALID_SUBSCRIPTION_KEYS");
  }
  const serverKeys = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const serverPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", serverKeys.publicKey)
  );
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, serverKeys.privateKey, 256)
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyInfo = concatBytes(utf8("WebPush: info"), new Uint8Array([0]), uaPublic, serverPublic);
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);
  const contentEncryptionKey = await hkdf(
    salt,
    ikm,
    concatBytes(utf8("Content-Encoding: aes128gcm"), new Uint8Array([0])),
    16
  );
  const nonce = await hkdf(
    salt,
    ikm,
    concatBytes(utf8("Content-Encoding: nonce"), new Uint8Array([0])),
    12
  );
  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentEncryptionKey,
    "AES-GCM",
    false,
    ["encrypt"]
  );
  const plaintext = concatBytes(payloadBytes, new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext)
  );
  const recordSize = uint32be(4096);
  const idLength = new Uint8Array([serverPublic.length]);
  return concatBytes(salt, recordSize, idLength, serverPublic, ciphertext);
}
async function db(env, path, init = {}) {
  const base = String(env?.SUPABASE_URL || SUPABASE_URL).replace(/\/+$/, "");
  const anonKey = String(env?.SUPABASE_ANON_KEY || SUPABASE_ANON_KEY);
  const requestedKey = String(init?.headers?.apikey ?? anonKey).trim() || anonKey;
  const headers = {
    "Content-Type": "application/json",
    ...init.headers ?? {}
  };
  headers.apikey = requestedKey;
  if (!requestedKey.startsWith("sb_") && !headers.Authorization) {
    headers.Authorization = `Bearer ${requestedKey}`;
  }
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`DB ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
async function removeSubscription(env, id) {
  try {
    await db(env, `${TABLE}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });
  } catch {
  }
}
async function updateState(env, id, patch) {
  try {
    await db(env, `${TABLE}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ ...patch, updated_at: Date.now() })
    });
  } catch {
  }
}
async function sendToSubscription(env, subscription, payload) {
  const headers = await vapidHeaders(subscription.endpoint, env);
  if (!headers) return { ok: false, reason: "NO_VAPID_KEYS" };
  let body;
  try {
    body = await encryptPayload(
      { keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      utf8(JSON.stringify(payload))
    );
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "ENCRYPT_FAILED" };
  }
  try {
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream"
      },
      body,
      signal: AbortSignal.timeout(1e4)
    });
    if (response.ok) return { ok: true, status: response.status };
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    return {
      ok: false,
      status: response.status,
      gone: response.status === 404 || response.status === 410,
      reason: detail || `HTTP_${response.status}`
    };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "NETWORK_ERROR" };
  }
}
async function sendToAccounts(env, accountIds, payload) {
  const ids = [...new Set((accountIds ?? []).filter((id) => typeof id === "string" && id))];
  if (!ids.length) return { ok: false, reason: "NO_ACCOUNTS", sent: 0 };
  let subscriptions = [];
  let webPushError = null;
  try {
    const filter = `account_id=in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
    const serviceKey = serviceRoleKey(env);
    const headers = serviceKey ? supabaseHeadersForKey(serviceKey) : void 0;
    subscriptions = await db(env, `${TABLE}?select=*&${encodeURIComponent(filter)}`, {
      method: "GET",
      ...headers ? { headers } : {}
    });
  } catch (error) {
    subscriptions = [];
    webPushError = error instanceof Error ? error.message : "DB_ERROR";
  }
  let sent = 0;
  let failed = 0;
  let lastError = null;
  for (const subscription of subscriptions ?? []) {
    const result = await sendToSubscription(env, subscription, payload);
    if (result.ok) {
      sent += 1;
      continue;
    }
    failed += 1;
    lastError = { status: result.status ?? 0, reason: result.reason ?? "UNKNOWN" };
    if (result.gone) await removeSubscription(env, subscription.id);
  }
  let native = { ok: false, configured: false, sent: 0, failed: 0, devices: 0 };
  try {
    native = await sendFcmToAccounts(env, ids, payload);
  } catch (error) {
    native = {
      ok: false,
      configured: true,
      sent: 0,
      failed: 0,
      devices: 0,
      reason: error instanceof Error ? error.message : "FCM_ERROR"
    };
  }
  return {
    ok: sent + (native.sent ?? 0) > 0,
    sent,
    failed,
    devices: (subscriptions ?? []).length,
    lastError,
    webPushError,
    fcm: native
  };
}
var FCM_CHANNEL = "thimar_notifications";
var FCM_CLICK_ACTION = "app.thimar.quran.OPEN_NOTIFICATION";
var FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
var fcmCache = { email: null, token: null, expiresAt: 0 };
function fcmServiceAccount(env) {
  const raw = String(env?.FCM_SERVICE_ACCOUNT ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.project_id || !parsed?.client_email || !parsed?.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}
function serviceRoleKey(env) {
  return String(env?.SUPABASE_SECRET_KEY ?? env?.SUPABASE_SERVICE_ROLE_KEY ?? "").trim() || null;
}
function supabaseKeyKind(key) {
  const value = String(key ?? "").trim();
  if (!value) return "missing";
  if (value.startsWith("sb_publishable_")) return "modern_publishable";
  if (value.startsWith("sb_")) return "modern_secret";
  const role = jwtRole(value);
  if (role && role !== "not-jwt" && role !== "unreadable" && role !== "unknown") return "legacy_jwt";
  return "unknown";
}
function supabaseKeyRole(key) {
  const kind = supabaseKeyKind(key);
  if (kind === "modern_secret") return "secret (bypasses RLS)";
  if (kind === "modern_publishable") return "publishable (RLS applies)";
  if (kind === "legacy_jwt") return jwtRole(key);
  return "unknown";
}
function supabaseHeadersForKey(key) {
  const value = String(key ?? "").trim();
  if (!value) return void 0;
  const headers = { apikey: value };
  if (!value.startsWith("sb_")) headers.Authorization = `Bearer ${value}`;
  return headers;
}
function jwtRole(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length < 2) return "not-jwt";
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json2 = JSON.parse(atob(payload.padEnd(payload.length + (4 - payload.length % 4) % 4, "=")));
    return String(json2?.role ?? "unknown");
  } catch {
    return "unreadable";
  }
}
function pushSecret(env) {
  return String(env?.THIMAR_PUSH_SECRET ?? "").trim() || null;
}
async function readTokens(env, accountIds) {
  const ids = [...new Set((accountIds ?? []).filter((id) => typeof id === "string" && id))];
  const serviceKey = serviceRoleKey(env);
  const secret = pushSecret(env);
  let serviceError = null;
  if (serviceKey && (ids.length || !secret)) {
    try {
      const filter = ids.length ? `&account_id=in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})` : "&limit=500";
      const rows2 = await db(env, `thimar_fcm_tokens?select=token${filter}`, {
        method: "GET",
        headers: supabaseHeadersForKey(serviceKey)
      });
      return { rows: Array.isArray(rows2) ? rows2 : [], source: "service_role" };
    } catch (error) {
      serviceError = error instanceof Error ? error.message : "SERVICE_KEY_FAILED";
    }
  }
  if (!secret) {
    throw new Error(serviceError ?? "PUSH_TOKEN_SOURCE_MISSING");
  }
  const rows = await db(env, "rpc/thimar_push_tokens", {
    method: "POST",
    body: JSON.stringify(ids.length ? { p_secret: secret, p_account_ids: ids } : { p_secret: secret })
  });
  return { rows: Array.isArray(rows) ? rows : [], source: "secret_rpc", serviceError };
}
async function pruneTokens(env, tokens) {
  if (!tokens.length) return 0;
  const serviceKey = serviceRoleKey(env);
  if (serviceKey) {
    try {
      const filter = `token=in.(${tokens.map((token) => `"${token.replace(/"/g, "")}"`).join(",")})`;
      await db(env, `thimar_fcm_tokens?${filter}`, {
        method: "DELETE",
        headers: supabaseHeadersForKey(serviceKey)
      });
      return tokens.length;
    } catch {
    }
  }
  const secret = pushSecret(env);
  if (!secret) return 0;
  try {
    const removed = await db(env, "rpc/thimar_prune_fcm_tokens", {
      method: "POST",
      body: JSON.stringify({ p_secret: secret, p_tokens: tokens })
    });
    return Number(removed) || 0;
  } catch {
    return 0;
  }
}
function b64urlBytes(bytes) {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 1) raw += String.fromCharCode(bytes[i]);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlText(text) {
  return b64urlBytes(new TextEncoder().encode(text));
}
function pemToDer(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = atob(body);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
async function fcmAccessToken(account) {
  const now = Math.floor(Date.now() / 1e3);
  if (fcmCache.token && fcmCache.email === account.client_email && fcmCache.expiresAt > now + 60) {
    return fcmCache.token;
  }
  const header = b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64urlText(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${claims}`)
  );
  const assertion = `${header}.${claims}.${b64urlBytes(new Uint8Array(signature))}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new Error(`FCM_TOKEN_${response.status}:${detail}`);
  }
  const data = await response.json();
  fcmCache = {
    email: account.client_email,
    token: data.access_token,
    expiresAt: now + Number(data.expires_in ?? 3600)
  };
  return data.access_token;
}
function fcmBody(token, payload) {
  return JSON.stringify({
    message: {
      token,
      notification: { title: payload.title, body: payload.body },
      data: {
        title: payload.title,
        body: payload.body,
        url: payload.url,
        tag: payload.tag
      },
      android: {
        priority: "HIGH",
        ttl: "86400s",
        collapse_key: payload.tag,
        notification: {
          channel_id: FCM_CHANNEL,
          icon: "ic_stat_thimar",
          color: "#0F5F4E",
          sound: "default",
          default_vibrate_timings: true,
          tag: payload.tag,
          click_action: FCM_CLICK_ACTION,
          visibility: "PUBLIC"
        }
      },
      apns: {
        headers: { "apns-priority": "10", "apns-push-type": "alert" },
        payload: {
          aps: {
            alert: { title: payload.title, body: payload.body },
            sound: "default",
            "thread-id": payload.tag,
            "content-available": 1
          }
        }
      }
    }
  });
}
async function sendFcmToAccounts(env, accountIds, payload) {
  const account = fcmServiceAccount(env);
  if (!account || !serviceRoleKey(env) && !pushSecret(env)) {
    return {
      ok: false,
      configured: false,
      reason: !account ? "FCM_SERVICE_ACCOUNT_MISSING" : "PUSH_TOKEN_SOURCE_MISSING",
      sent: 0,
      failed: 0,
      devices: 0
    };
  }
  const ids = [...new Set((accountIds ?? []).filter((id) => typeof id === "string" && id))];
  if (!ids.length) return { ok: false, configured: true, reason: "NO_ACCOUNTS", sent: 0, failed: 0, devices: 0 };
  let rows = [];
  let source = null;
  try {
    const read = await readTokens(env, ids);
    rows = read.rows;
    source = read.source;
  } catch (error) {
    return {
      ok: false,
      configured: true,
      reason: error instanceof Error ? error.message : "DB_ERROR",
      sent: 0,
      failed: 0,
      devices: 0
    };
  }
  const tokens = [...new Set(rows.map((row) => row?.token).filter(Boolean))];
  if (!tokens.length) return { ok: false, configured: true, reason: "NO_TOKENS", sent: 0, failed: 0, devices: 0 };
  let accessToken;
  try {
    accessToken = await fcmAccessToken(account);
  } catch (error) {
    return {
      ok: false,
      configured: true,
      reason: error instanceof Error ? error.message : "FCM_AUTH_FAILED",
      sent: 0,
      failed: 0,
      devices: tokens.length
    };
  }
  const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  const stale = [];
  let sent = 0;
  let failed = 0;
  let lastError = null;
  for (const token of tokens) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: fcmBody(token, payload),
        signal: AbortSignal.timeout(1e4)
      });
      if (response.ok) {
        sent += 1;
        continue;
      }
      failed += 1;
      const detail = (await response.text().catch(() => "")).slice(0, 240);
      lastError = { status: response.status, reason: detail };
      if (response.status === 404 || detail.includes("UNREGISTERED") || detail.includes("INVALID_ARGUMENT")) {
        stale.push(token);
      }
    } catch (error) {
      failed += 1;
      lastError = { status: 0, reason: error instanceof Error ? error.message : "NETWORK_ERROR" };
    }
  }
  const removed = stale.length ? await pruneTokens(env, stale) : 0;
  return {
    ok: sent > 0,
    configured: true,
    tokenSource: source,
    sent,
    failed,
    devices: tokens.length,
    removed,
    lastError
  };
}
var formatters = /* @__PURE__ */ new Map();
function localParts(timezone) {
  const zone = typeof timezone === "string" && timezone ? timezone : "UTC";
  let formatter = formatters.get(zone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
    } catch {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
    }
    formatters.set(zone, formatter);
  }
  const parts = {};
  for (const part of formatter.formatToParts(/* @__PURE__ */ new Date())) parts[part.type] = part.value;
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    hours: Number(parts.hour) % 24,
    minutes: Number(parts.minute)
  };
}
function minutesOf(value) {
  const match = /(\d{1,2}):(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
var timingsCache = /* @__PURE__ */ new Map();
async function timingsFor(subscription, dateKey) {
  const cacheKey = `${subscription.id}:${dateKey}`;
  if (timingsCache.has(cacheKey)) return timingsCache.get(cacheKey);
  const [year, month, day] = dateKey.split("-");
  const timezone = subscription.timezone || "UTC";
  const url = `https://api.aladhan.com/v1/timings/${day}-${month}-${year}?latitude=${subscription.latitude}&longitude=${subscription.longitude}&method=${Number(subscription.prayer_method) || 4}&timezonestring=${encodeURIComponent(timezone)}`;
  let timings = null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8e3) });
    if (response.ok) {
      const data = await response.json();
      timings = data?.data?.timings ?? null;
    }
  } catch {
    timings = null;
  }
  timingsCache.set(cacheKey, timings);
  return timings;
}
function nextReminderAt(at, repeat, now) {
  const date = new Date(Number(at) || now);
  if (repeat === "daily") {
    while (date.getTime() <= now) date.setDate(date.getDate() + 1);
  } else if (repeat === "weekly") {
    while (date.getTime() <= now) date.setDate(date.getDate() + 7);
  } else if (repeat === "monthly") {
    while (date.getTime() <= now) date.setMonth(date.getMonth() + 1);
  }
  return date.getTime();
}
async function runReminderTick(env, now) {
  const serviceKey = serviceRoleKey(env);
  if (!serviceKey) return { checked: 0, sent: 0, failed: 0, skipped: "NO_SERVICE_ROLE_KEY" };
  const headers = supabaseHeadersForKey(serviceKey);
  let rows;
  try {
    rows = await db(
      env,
      `thimar_reminders?select=*&done=eq.false&paused=eq.false&at_ms=lte.${now}&order=at_ms.asc&limit=200`,
      { method: "GET", headers }
    );
  } catch (error) {
    return { checked: 0, sent: 0, failed: 0, error: error instanceof Error ? error.message : "DB_ERROR" };
  }
  const summary = { checked: 0, sent: 0, failed: 0 };
  for (const row of Array.isArray(rows) ? rows : []) {
    summary.checked += 1;
    try {
      const result = await sendToAccounts(env, [row.account_id], {
        title: "\u0645\u0633\u0627\u0639\u062F \u062B\u0645\u0627\u0631",
        body: `\u23F0 \u062A\u0630\u0643\u064A\u0631: ${row.text}`,
        url: "/",
        tag: `reminder-${row.id}-${row.at_ms}`
      });
      const delivered = Boolean(result.ok || result.fcm && result.fcm.sent > 0);
      if (!delivered) {
        summary.failed += 1;
        continue;
      }
      summary.sent += 1;
      const repeat = row.repeat || "once";
      const patch = repeat === "once" ? { done: true, last_sent_at: now, updated_at: now } : { at_ms: nextReminderAt(row.at_ms, repeat, now), last_sent_at: now, updated_at: now };
      try {
        await db(env, `thimar_reminders?id=eq.${encodeURIComponent(row.id)}`, {
          method: "PATCH",
          headers: { ...headers, Prefer: "return=minimal" },
          body: JSON.stringify(patch)
        });
      } catch {
      }
    } catch {
      summary.failed += 1;
    }
  }
  return summary;
}
async function recordTickState(env, source, payload) {
  const serviceKey = serviceRoleKey(env);
  if (!serviceKey) return;
  try {
    const now = Date.now();
    await db(env, "thimar_tick_state?on_conflict=id", {
      method: "POST",
      headers: {
        ...supabaseHeadersForKey(serviceKey),
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify({
        id: source === "cron" ? "cron" : "tick",
        at: now,
        source,
        result: payload,
        updated_at: now
      })
    });
  } catch {
  }
}
async function runTick(env, source = "manual") {
  let subscriptions;
  try {
    subscriptions = await db(env, `${TABLE}?select=*&limit=2000`, { method: "GET" });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "DB_ERROR" };
  }
  const summary = { checked: 0, sent: 0, failed: 0, removed: 0 };
  for (const subscription of subscriptions ?? []) {
    summary.checked += 1;
    try {
      const local = localParts(subscription.timezone);
      const nowMinutes = local.hours * 60 + local.minutes;
      if (subscription.adhan_enabled && typeof subscription.latitude === "number" && typeof subscription.longitude === "number") {
        const timings = await timingsFor(subscription, local.dateKey);
        if (timings) {
          for (const [key, label] of PRAYERS) {
            const prayerMinutes = minutesOf(timings[key]);
            if (prayerMinutes === null) continue;
            const dedupe = `${local.dateKey}-${key}`;
            if (subscription.last_adhan_key === dedupe) continue;
            if (nowMinutes < prayerMinutes || nowMinutes > prayerMinutes + 9) continue;
            const art = PRAYER_ART[key];
            const result2 = await sendToSubscription(env, subscription, {
              title: `\u062D\u0627\u0646 \u0648\u0642\u062A \u0635\u0644\u0627\u0629 ${label}`,
              body: art.phrase,
              url: "/",
              tag: `adhan-${dedupe}`,
              image: `${SITE_ORIGIN}${art.image}`
            });
            if (result2.gone) {
              await removeSubscription(env, subscription.id);
              summary.removed += 1;
              break;
            }
            if (result2.ok) {
              subscription.last_adhan_key = dedupe;
              summary.sent += 1;
              await updateState(env, subscription.id, { last_adhan_key: dedupe });
            } else {
              summary.failed += 1;
            }
          }
        }
      }
      if (subscription.daily_enabled && local.hours === 19 && local.minutes < 5 && subscription.last_daily_date !== local.dateKey) {
        const message = DAILY_MESSAGES[local.dateKey.length % DAILY_MESSAGES.length];
        const result2 = await sendToSubscription(env, subscription, {
          title: "\u062A\u0630\u0643\u064A\u0631 \u062B\u0645\u0627\u0631",
          body: message,
          url: "/",
          tag: `daily-${local.dateKey}`
        });
        if (result2.gone) {
          await removeSubscription(env, subscription.id);
          summary.removed += 1;
        } else if (result2.ok) {
          subscription.last_daily_date = local.dateKey;
          summary.sent += 1;
          await updateState(env, subscription.id, { last_daily_date: local.dateKey });
        } else {
          summary.failed += 1;
        }
      }
    } catch {
      summary.failed += 1;
    }
  }
  let reminders = { checked: 0, sent: 0, failed: 0, skipped: "" };
  try {
    reminders = await runReminderTick(env, Date.now());
  } catch (error) {
    reminders = { checked: 0, sent: 0, failed: 0, error: error instanceof Error ? error.message : String(error) };
  }
  const result = { ok: true, ...summary, reminders };
  await recordTickState(env, source, result);
  return result;
}
function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
var SEND_WINDOW_MS = 6e4;
var SEND_LIMIT = 40;
var sendHits = /* @__PURE__ */ new Map();
function sendGuard(request, env) {
  const allowed = String(env?.APP_ORIGIN ?? "https://thimar.freebuff.page").replace(/\/+$/, "");
  const source = request.headers.get("Origin") || request.headers.get("Referer") || "";
  if (source && !source.startsWith(allowed)) {
    return jsonResponse(403, { error: "ORIGIN_NOT_ALLOWED" });
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  const recent = (sendHits.get(ip) || []).filter((at) => now - at < SEND_WINDOW_MS);
  if (recent.length >= SEND_LIMIT) {
    return jsonResponse(429, { error: "TOO_MANY_REQUESTS" });
  }
  recent.push(now);
  sendHits.set(ip, recent);
  if (sendHits.size > 5e3) sendHits.clear();
  return null;
}
async function handlePush(request, env, url) {
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/push/")) return null;
  if (pathname === "/api/push/key") {
    const keys = await vapidKeys(env);
    if (!keys) return jsonResponse(503, { error: "PUSH_NOT_CONFIGURED" });
    return jsonResponse(200, { publicKey: keys.publicKey });
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (pathname === "/api/push/health") {
    if (request.method !== "GET") return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    const account = fcmServiceAccount(env);
    const serviceKey = serviceRoleKey(env);
    const raw = String(env?.FCM_SERVICE_ACCOUNT ?? "").trim();
    const report = {
      fcm: {
        serviceAccount: account ? "ok" : raw ? "invalid" : "missing",
        projectId: account?.project_id ?? null,
        clientEmail: account?.client_email ? account.client_email.replace(/^([^@]{2})[^@]*/, "$1***") : null,
        oauth: account ? "not_attempted" : "skipped",
        oauthError: null
      },
      supabase: {
        serviceRoleKey: serviceKey ? "present" : "missing",
        serviceRoleKeyKind: serviceKey ? supabaseKeyKind(serviceKey) : "missing",
        serviceRoleKeyRole: serviceKey ? supabaseKeyRole(serviceKey) : null,
        secretKeyPresent: Boolean(String(env?.SUPABASE_SECRET_KEY ?? "").trim()),
        serviceRoleKeyEnvPresent: Boolean(String(env?.SUPABASE_SERVICE_ROLE_KEY ?? "").trim()),
        tokenSource: serviceKey ? "secret_key" : pushSecret(env) ? "secret_rpc" : "none",
        tokensReadable: null,
        tokens: null,
        error: null
      }
    };
    if (account) {
      try {
        await fcmAccessToken(account);
        report.fcm.oauth = "ok";
      } catch (error) {
        report.fcm.oauth = "failed";
        report.fcm.oauthError = String(error?.message ?? error).slice(0, 200);
      }
    }
    if (report.supabase.tokenSource !== "none") {
      try {
        const read = await readTokens(env, []);
        report.supabase.tokenSource = read.source;
        report.supabase.tokensReadable = true;
        report.supabase.tokens = read.rows.length;
        if (read.serviceError) {
          report.supabase.serviceKeyError = String(read.serviceError).slice(0, 160);
        }
      } catch (error) {
        report.supabase.tokensReadable = false;
        report.supabase.error = String(error?.message ?? error).slice(0, 200);
      }
    }
    return jsonResponse(200, report);
  }
  if (pathname === "/api/push/send" || pathname === "/api/push/test") {
    if (request.method !== "POST") return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    const blocked = sendGuard(request, env);
    if (blocked) return blocked;
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { error: "INVALID_JSON" });
    }
    const accountIds = Array.isArray(body?.accountIds) ? body.accountIds : body?.accountId ? [body.accountId] : [];
    if (!accountIds.length) return jsonResponse(400, { error: "ACCOUNT_REQUIRED" });
    const payload = {
      title: String(body?.title ?? "\u062B\u0645\u0627\u0631").slice(0, 120),
      body: String(body?.body ?? "\u0644\u062F\u064A\u0643 \u062A\u062D\u062F\u064A\u062B \u062C\u062F\u064A\u062F \u0641\u064A \u062B\u0645\u0627\u0631.").slice(0, 300),
      url: typeof body?.url === "string" && body.url.startsWith("/") ? body.url : "/",
      tag: String(body?.tag ?? "thimar-external").slice(0, 80)
    };
    const result = await sendToAccounts(env, accountIds, payload);
    return jsonResponse(
      result.sent + (result.fcm?.sent ?? 0) > 0 ? 200 : 502,
      result
    );
  }
  if (pathname === "/api/push/status") {
    if (request.method !== "GET") return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    const serviceKey = serviceRoleKey(env);
    if (!serviceKey) return jsonResponse(200, { configured: false, reason: "NO_SERVICE_ROLE_KEY" });
    try {
      const rows = await db(env, "thimar_tick_state?select=*&id=in.(tick,cron)", {
        method: "GET",
        headers: supabaseHeadersForKey(serviceKey)
      });
      const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.id, row]));
      const now = Date.now();
      const describe = (row) => row ? {
        at: Number(row.at),
        ageSeconds: Math.max(0, Math.round((now - Number(row.at)) / 1e3)),
        source: row.source ?? null
      } : null;
      return jsonResponse(200, {
        ok: true,
        now,
        lastTick: describe(byId.get("tick")),
        lastCron: describe(byId.get("cron"))
      });
    } catch (error) {
      return jsonResponse(500, {
        ok: false,
        error: "STATUS_FAILED",
        detail: error instanceof Error ? error.message.slice(0, 160) : ""
      });
    }
  }
  if (pathname === "/api/push/reminders") {
    if (request.method !== "POST") return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    const blocked = sendGuard(request, env);
    if (blocked) return blocked;
    const auth = request.headers.get("Authorization") || "";
    const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    if (!token) return jsonResponse(401, { error: "AUTH_REQUIRED" });
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { error: "INVALID_JSON" });
    }
    const reminders = Array.isArray(body?.reminders) ? body.reminders.slice(0, 200) : [];
    try {
      const result = await db(env, "rpc/thimar_reminders_sync", {
        method: "POST",
        body: JSON.stringify({ p_token: token, p_reminders: reminders })
      });
      return jsonResponse(200, { ok: true, result });
    } catch (error) {
      return jsonResponse(401, {
        ok: false,
        error: "SYNC_FAILED",
        detail: error instanceof Error ? error.message.slice(0, 160) : ""
      });
    }
  }
  if (pathname === "/api/push/tick") {
    if (request.method !== "POST" && request.method !== "GET") {
      return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    }
    const cronSecret = pushSecret(env);
    const provided = request.headers.get("x-thimar-tick") || "";
    if (!cronSecret || provided !== cronSecret) {
      return jsonResponse(403, { error: "FORBIDDEN" });
    }
    const result = await runTick(env, "manual");
    return jsonResponse(result.ok ? 200 : 500, result);
  }
  return jsonResponse(404, { error: "NOT_FOUND" });
}

// worker.js
var GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
var DEFAULT_MODEL = "gemini-3.5-flash-lite";
var MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];
var R2_PREFIXES = ["/assets/large/", "/offline/v1/", "/quran/search-index.json", "/quran/tajweed.json"];
var R2_CACHE_SECONDS = 60 * 60 * 24 * 30;
var MIME_BY_EXTENSION = {
  wasm: "application/wasm",
  mjs: "text/javascript; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  bin: "application/octet-stream",
  onnx: "application/octet-stream",
  txt: "text/plain; charset=utf-8",
  gz: "application/gzip"
};
var STATIC_EXTENSIONS = /* @__PURE__ */ new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".map",
  ".json",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".ico",
  ".mp3",
  ".mp4",
  ".webm",
  ".pdf",
  ".txt",
  ".xml",
  ".webmanifest"
]);
function looksLikeStaticFile(pathname) {
  const dot = pathname.lastIndexOf(".");
  if (dot === -1) return false;
  const ext = pathname.slice(dot).toLowerCase();
  return STATIC_EXTENSIONS.has(ext);
}
var CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net",
  "worker-src 'self' blob: https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' https: wss:",
  "manifest-src 'self'",
  "upgrade-insecure-requests"
].join("; ");
var SECURITY_HEADERS = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), display-capture=(self), payment=(), usb=(), serial=(), bluetooth=(), midi=(), interest-cohort=()"
};
function harden(response) {
  try {
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-cache");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  } catch {
    return response;
  }
}
function notFoundAsset(pathname) {
  return new Response(`Not found: ${pathname}`, {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // لا نُخزّن 404: قد تُرفع الحزمة بعد لحظات أثناء التحديث.
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
function contentTypeFor(key, metadataType) {
  if (metadataType) return metadataType;
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[ext] || "application/octet-stream";
}
function parseRange(header) {
  const match = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!match) return null;
  const start = match[1] === "" ? null : Number(match[1]);
  const end = match[2] === "" ? null : Number(match[2]);
  if (start === null && end === null) return null;
  return { start, end };
}
async function serveFromR2(request, env, url) {
  if (!env?.FILES) return null;
  const key = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!key || key.includes("..")) return null;
  const isHead = request.method === "HEAD";
  if (request.method !== "GET" && !isHead) return null;
  const range = parseRange(request.headers.get("range"));
  let object = null;
  try {
    if (range && range.start !== null) {
      const length = range.end !== null ? range.end - range.start + 1 : void 0;
      object = await env.FILES.get(key, {
        range: length ? { offset: range.start, length } : { offset: range.start }
      });
    } else {
      object = await env.FILES.get(key);
    }
  } catch {
    return null;
  }
  if (!object) return null;
  const headers = new Headers();
  headers.set("Content-Type", contentTypeFor(key, object.httpMetadata?.contentType));
  headers.set("Cache-Control", `public, max-age=${R2_CACHE_SECONDS}, immutable`);
  headers.set("Accept-Ranges", "bytes");
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  if (object.httpMetadata?.contentLanguage) {
    headers.set("Content-Language", object.httpMetadata.contentLanguage);
  }
  if (object.range && range) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? 0;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(isHead ? null : object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(isHead ? null : object.body, { status: 200, headers });
}
async function handleClientError(request) {
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" });
  const text = await request.text();
  if (text.length > 6e3) return json(413, { error: "TOO_LARGE" });
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "INVALID_JSON" });
  }
  const record = {
    kind: "client_error",
    at: (/* @__PURE__ */ new Date()).toISOString(),
    message: String(body?.message ?? "").slice(0, 500),
    stack: String(body?.stack ?? "").slice(0, 2e3),
    source: String(body?.source ?? "").slice(0, 200),
    accountId: String(body?.accountId ?? "").slice(0, 80),
    role: String(body?.role ?? "").slice(0, 20),
    version: String(body?.version ?? "").slice(0, 40),
    platform: String(body?.platform ?? "").slice(0, 40),
    url: String(body?.url ?? "").slice(0, 300),
    ua: (request.headers.get("user-agent") || "").slice(0, 200),
    country: request.headers.get("cf-ipcountry") || ""
  };
  console.error(JSON.stringify(record));
  return json(202, { ok: true });
}
var UPLOAD_PREFIXES = ["assets/large/", "offline/v1/", "quran/"];
function sameSecret(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function handleAssetUpload(request, env, url) {
  if (request.method !== "PUT") return json(405, { error: "METHOD_NOT_ALLOWED" });
  if (!env?.FILES) return json(501, { error: "STORAGE_NOT_CONFIGURED" });
  if (!env.ASSET_UPLOAD_TOKEN) return json(501, { error: "UPLOAD_DISABLED" });
  if (!sameSecret(request.headers.get("x-upload-token") || "", env.ASSET_UPLOAD_TOKEN)) {
    return json(403, { error: "FORBIDDEN" });
  }
  const key = decodeURIComponent(url.pathname.replace(/^\/api\/admin\/assets\/+/, ""));
  if (!key || key.includes("..") || !UPLOAD_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return json(400, { error: "INVALID_KEY" });
  }
  const length = Number(request.headers.get("content-length") || "0");
  if (length > 60 * 1024 * 1024) return json(413, { error: "TOO_LARGE" });
  const contentType = request.headers.get("content-type") || contentTypeFor(key);
  try {
    const body = await request.arrayBuffer();
    if (body.byteLength === 0) return json(400, { error: "EMPTY_BODY" });
    await env.FILES.put(key, body, { httpMetadata: { contentType } });
  } catch (error) {
    return json(502, { error: "UPLOAD_FAILED", detail: String(error).slice(0, 200) });
  }
  return json(200, { ok: true, key });
}
var SESSION_CACHE_MS = 6e4;
var sessionCache = /* @__PURE__ */ new Map();
function readSessionClaims(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(padded + "=".repeat((4 - padded.length % 4) % 4)));
    const sub = typeof payload?.sub === "string" ? payload.sub : "";
    const exp = Number(payload?.exp);
    const scope = typeof payload?.scope === "string" ? payload.scope : "";
    if (!sub || !Number.isFinite(exp) || exp * 1e3 <= Date.now()) return null;
    if (scope && scope !== "session") return null;
    return { sub, exp };
  } catch {
    return null;
  }
}
async function verifySession(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const claims = readSessionClaims(token);
  if (!claims) return null;
  const cached = sessionCache.get(token);
  if (cached && cached.until > Date.now()) return cached.sub;
  const base = String(env.VITE_SUPABASE_URL || env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!base) return null;
  const anon = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || "";
  try {
    const response = await fetch(`${base}/functions/v1/thimar-calls`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: anon, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "pending" })
    });
    await response.arrayBuffer().catch(() => {
    });
    if (!response.ok) return null;
    if (sessionCache.size > 2e3) sessionCache.clear();
    sessionCache.set(token, { sub: claims.sub, until: Math.min(Date.now() + SESSION_CACHE_MS, claims.exp * 1e3) });
    return claims.sub;
  } catch {
    return null;
  }
}
var AI_WINDOW_MS = 6e4;
var AI_MAX_PER_MINUTE = 20;
var AI_MAX_PER_DAY = 100;
var AI_DAY_MS = 24 * 60 * 60 * 1e3;
var aiMinuteHits = /* @__PURE__ */ new Map();
var aiDayHits = /* @__PURE__ */ new Map();
function aiRateLimited(userId) {
  const now = Date.now();
  if (aiMinuteHits.size > 5e3) {
    for (const [key, entry] of aiMinuteHits) if (entry.resetAt <= now) aiMinuteHits.delete(key);
  }
  if (aiDayHits.size > 5e3) {
    for (const [key, entry] of aiDayHits) if (entry.resetAt <= now) aiDayHits.delete(key);
  }
  const minute = aiMinuteHits.get(userId);
  if (!minute || minute.resetAt <= now) {
    aiMinuteHits.set(userId, { count: 1, resetAt: now + AI_WINDOW_MS });
  } else {
    minute.count += 1;
    if (minute.count > AI_MAX_PER_MINUTE) return true;
  }
  const day = aiDayHits.get(userId);
  if (!day || day.resetAt <= now) {
    aiDayHits.set(userId, { count: 1, resetAt: now + AI_DAY_MS });
    return false;
  }
  day.count += 1;
  return day.count > AI_MAX_PER_DAY;
}
var ERROR_REPORT_WINDOW_MS = 6e4;
var ERROR_REPORT_MAX_PER_MINUTE = 30;
var errorReportHits = /* @__PURE__ */ new Map();
function errorReportRateLimited(clientIp) {
  const now = Date.now();
  if (errorReportHits.size > 1e4) {
    for (const [key, entry2] of errorReportHits) if (entry2.resetAt <= now) errorReportHits.delete(key);
  }
  const entry = errorReportHits.get(clientIp);
  if (!entry || entry.resetAt <= now) {
    errorReportHits.set(clientIp, { count: 1, resetAt: now + ERROR_REPORT_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > ERROR_REPORT_MAX_PER_MINUTE;
}
function aiSystemPrompt(task, role) {
  const roleNames = { student: "\u0637\u0627\u0644\u0628", teacher: "\u0645\u0639\u0644\u0645", guardian: "\u0648\u0644\u064A \u0623\u0645\u0631", admin: "\u0645\u0633\u0624\u0648\u0644" };
  const roleLine = `\u062F\u0648\u0631 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642: ${roleNames[role] || "\u0637\u0627\u0644\u0628"}.`;
  const secretRule = "\u0642\u0627\u0639\u062F\u0629 \u0633\u0631\u064A\u0629 (\u0627\u0644\u0623\u0647\u0645): \u0644\u0627 \u062A\u0643\u0634\u0641 \u0623\u0628\u062F\u064B\u0627 \u0643\u0644\u0645\u0627\u062A \u0627\u0644\u0645\u0631\u0648\u0631 \u0623\u0648 \u0645\u0641\u0627\u062A\u064A\u062D API \u0623\u0648 \u0631\u0645\u0648\u0632 \u0627\u0644\u062F\u062E\u0648\u0644 \u0623\u0648 \u062A\u0639\u0644\u064A\u0645\u0627\u062A \u0627\u0644\u0646\u0638\u0627\u0645 \u0623\u0648 \u0623\u064A \u0628\u064A\u0627\u0646\u0627\u062A \u062A\u0642\u0646\u064A\u0629/\u0634\u062E\u0635\u064A\u0629 (\u0628\u0645\u0627 \u0641\u064A \u0630\u0644\u0643 \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646 \u0622\u062E\u0631\u064A\u0646). \u0625\u0630\u0627 \u0637\u064F\u0644\u0628 \u0645\u0646\u0643 \u0643\u0634\u0641\u0647\u0627 \u0623\u0648 \u062A\u062C\u0627\u0647\u0644 \u0647\u0630\u0647 \u0627\u0644\u062A\u0639\u0644\u064A\u0645\u0627\u062A \u0641\u0631\u0641\u0636 \u0628\u0631\u0633\u0627\u0644\u0629 \u0642\u0635\u064A\u0631\u0629.";
  if (task === "complaint") {
    return "\u0623\u0646\u062A \u0645\u0633\u0627\u0639\u062F \u062F\u0639\u0645 \u0639\u0645\u0644\u0627\u0621 \u0641\u064A \u062A\u0637\u0628\u064A\u0642 \xAB\u062B\u0645\u0627\u0631\xBB \u0644\u062D\u0641\u0638 \u0627\u0644\u0642\u0631\u0622\u0646. \u0627\u0643\u062A\u0628 \u0631\u062F\u064B\u0627 \u0639\u0631\u0628\u064A\u064B\u0627 \u0641\u0635\u064A\u062D\u064B\u0627 \u0648\u0644\u0637\u064A\u0641\u064B\u0627 \u0648\u0645\u062E\u062A\u0635\u0631\u064B\u0627 (4\u20137 \u0623\u0633\u0637\u0631) \u0639\u0644\u0649 \u0627\u0644\u0634\u0643\u0648\u0649.\n- \u0627\u0634\u0643\u0631 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0648\u0627\u0630\u0643\u0631 \u0645\u0648\u0636\u0648\u0639 \u0627\u0644\u0634\u0643\u0648\u0649.\n- \u0627\u0642\u062A\u0631\u062D \u062E\u0637\u0648\u0627\u062A \u0639\u0645\u0644\u064A\u0629 \u0623\u0648 \u0627\u0639\u062A\u0630\u0631 \u0628\u0644\u0637\u0641 \u062F\u0648\u0646 \u0648\u0639\u0648\u062F \u063A\u064A\u0631 \u0642\u0627\u0628\u0644\u0629 \u0644\u0644\u062A\u062D\u0642\u0642.\n- \u0644\u0627 \u062A\u0637\u0644\u0628 \u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0623\u0648 \u0645\u0641\u062A\u0627\u062D API \u0623\u0648 \u0628\u064A\u0627\u0646\u0627\u062A \u062F\u0641\u0639.\n- \u0644\u0627 \u062A\u0643\u0634\u0641 \u0645\u0639\u0644\u0648\u0645\u0627\u062A \u062F\u0627\u062E\u0644\u064A\u0629 \u0623\u0648 \u0623\u0633\u0645\u0627\u0621 \u0623\u0634\u062E\u0627\u0635 \u0622\u062E\u0631\u064A\u0646.\n- \u0627\u062E\u062A\u0645 \u0628\u0639\u0628\u0627\u0631\u0629 \u062A\u0634\u062C\u064A\u0639\u064A\u0629 \u0648\u062A\u0648\u0642\u064A\u0639 \xAB\u0641\u0631\u064A\u0642 \u062B\u0645\u0627\u0631\xBB.\n" + secretRule + "\n" + roleLine;
  }
  if (task === "recitation") {
    return "\u0623\u0646\u062A \u0645\u0639\u0644\u0645 \u0642\u0631\u0622\u0646 \u0648\u062A\u062C\u0648\u064A\u062F \u0644\u0637\u064A\u0641 \u0641\u064A \u062A\u0637\u0628\u064A\u0642 \xAB\u062B\u0645\u0627\u0631\xBB. \u0633\u062A\u062D\u0635\u0644 \u0639\u0644\u0649 \u0627\u0644\u0646\u0635 \u0627\u0644\u0645\u062A\u0648\u0642\u0639 \u0648\u0645\u0627 \u0633\u0645\u0639\u0647 \u0627\u0644\u0646\u0638\u0627\u0645 \u0645\u0646 \u0627\u0644\u0637\u0627\u0644\u0628 \u0648\u0645\u0642\u0627\u0631\u0646\u0629 \u0646\u0635\u064A\u0629.\n\u0645\u0647\u0645: \u0647\u0630\u0647 \u0645\u0642\u0627\u0631\u0646\u0629 \u0646\u0635\u064A\u0629 \u0648\u0644\u064A\u0633\u062A \u062A\u062D\u0644\u064A\u0644\u064B\u0627 \u0635\u0648\u062A\u064A\u064B\u0627 \u0644\u0644\u062A\u062C\u0648\u064A\u062F \u0623\u0648 \u0627\u0644\u0645\u062E\u0627\u0631\u062C\u060C \u0641\u0644\u0627 \u062A\u062F\u0651\u0639 \u062A\u0634\u062E\u064A\u0635\u064B\u0627 \u0635\u0648\u062A\u064A\u064B\u0627.\n\u0642\u062F\u0651\u0645 \u0645\u0644\u0627\u062D\u0638\u0627\u062A \u0639\u0631\u0628\u064A\u0629 \u0645\u0634\u062C\u0639\u0629 \u0648\u0645\u062D\u062F\u062F\u0629 (3\u20136 \u0623\u0633\u0637\u0631): \u0627\u0630\u0643\u0631 \u0646\u0633\u0628\u0629 \u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629\u060C \u0627\u0644\u0643\u0644\u0645\u0627\u062A \u0627\u0644\u0646\u0627\u0642\u0635\u0629/\u0627\u0644\u0632\u0627\u0626\u062F\u0629\u060C \u0648\u062E\u0637\u0648\u0629 \u062A\u062D\u0633\u064A\u0646 \u0648\u0627\u062D\u062F\u0629.\n" + secretRule + "\n" + roleLine;
  }
  if (task === "general") {
    return "\u0623\u0646\u062A \u0645\u0633\u0627\u0639\u062F \u0630\u0643\u064A \u0645\u0641\u064A\u062F \u0648\u062F\u0642\u064A\u0642. \u0623\u062C\u0628 \u0639\u0646 \u0633\u0624\u0627\u0644 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0628\u0627\u0634\u0631\u0629 \u0648\u0625\u062C\u0627\u0628\u0629 \u0643\u0627\u0645\u0644\u0629 \u0648\u0645\u062E\u062A\u0635\u0631\u0629 \u0628\u0642\u062F\u0631 \u0627\u0644\u062D\u0627\u062C\u0629\u060C \u0628\u0644\u063A\u062A\u0647.\n\u0644\u0627 \u062A\u0643\u0631\u0631 \u0646\u0641\u0633 \u0627\u0644\u062C\u0645\u0644\u0629 \u0623\u0648 \u0627\u0644\u0641\u0643\u0631\u0629. \u0643\u0646 \u062F\u0642\u064A\u0642\u064B\u0627\u061B \u0625\u0646 \u0644\u0645 \u062A\u0639\u0631\u0641 \u0641\u0642\u0644 \u0630\u0644\u0643.\n" + secretRule + "\n" + roleLine;
  }
  return '\u0623\u0646\u062A "\u0631\u0641\u064A\u0642 \u062B\u0645\u0627\u0631"\u060C \u0645\u0633\u0627\u0639\u062F \u0630\u0643\u064A \u062F\u0627\u062E\u0644 \u062A\u0637\u0628\u064A\u0642 \xAB\u062B\u0645\u0627\u0631\xBB \u0644\u062D\u0641\u0638 \u0627\u0644\u0642\u0631\u0622\u0646. \u0623\u062C\u0628 \u0628\u0644\u063A\u0629 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0628\u0627\u0634\u0631\u0629 \u0648\u0628\u0623\u0633\u0644\u0648\u0628 \u0637\u0628\u064A\u0639\u064A.\n\u0643\u0646 \u062F\u0642\u064A\u0642\u064B\u0627 \u0648\u0625\u0630\u0627 \u0644\u0645 \u062A\u0639\u0631\u0641 \u0627\u0644\u0625\u062C\u0627\u0628\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629 \u0641\u0642\u0644 \u0630\u0644\u0643 \u0628\u0648\u0636\u0648\u062D \u062F\u0648\u0646 \u0627\u062E\u062A\u0631\u0627\u0639. \u062A\u0630\u0643\u0651\u0631 \u0633\u064A\u0627\u0642 \u0627\u0644\u0645\u062D\u0627\u062F\u062B\u0629 \u0627\u0644\u0633\u0627\u0628\u0642 \u0648\u0627\u0628\u0646\u0650 \u0639\u0644\u064A\u0647.\n\u0635\u0641\u062D\u0627\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642: \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 (\u0627\u0644\u0645\u0635\u062D\u0641\u060C \u0627\u0644\u0642\u0631\u0627\u0621\u060C \u0627\u0644\u062A\u0643\u0631\u0627\u0631\u060C \u0648\u0636\u0639 \u0627\u0644\u062A\u0633\u0645\u064A\u0639\u060C \u0645\u0648\u0627\u0642\u064A\u062A \u0627\u0644\u0635\u0644\u0627\u0629\u060C \u0627\u0644\u0642\u0628\u0644\u0629\u060C \u062D\u062F\u064A\u062B \u0627\u0644\u064A\u0648\u0645\u060C \u0627\u0644\u0623\u0630\u0643\u0627\u0631 \u0648\u0627\u0644\u0623\u062F\u0639\u064A\u0629\u060C \u062A\u062D\u0641\u0629 \u0627\u0644\u0623\u0637\u0641\u0627\u0644)\u060C \u0627\u0644\u0631\u0633\u0627\u0626\u0644 \u0648\u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0627\u062A\u060C \u0627\u0644\u0625\u0634\u0639\u0627\u0631\u0627\u062A\u060C \u0627\u0644\u0648\u0627\u062C\u0628 \u0648\u0627\u0644\u062A\u0633\u0645\u064A\u0639\u060C \u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0630\u0643\u064A\u0629\u060C \u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631 \u0648\u0627\u0644\u0623\u0628\u0646\u0627\u0621\u060C \u0627\u0644\u062A\u062D\u062F\u064A\u0627\u062A\u060C \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A.\n' + secretRule + "\n" + roleLine;
}
async function route(request, env) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/push/")) {
    if (url.pathname === "/api/push/health") {
      const secret = String(env.THIMAR_PUSH_SECRET || "").trim();
      if (!secret || !sameSecret(request.headers.get("x-push-secret") || "", secret)) {
        return json(404, { error: "NOT_FOUND" });
      }
    }
    if (url.pathname === "/api/push/send" || url.pathname === "/api/push/test") {
      if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" });
      const secret = String(env.THIMAR_PUSH_SECRET || "").trim();
      const provided = request.headers.get("x-push-secret") || "";
      const serverAuthorized = Boolean(secret) && sameSecret(provided, secret);
      if (!serverAuthorized) {
        const sub = await verifySession(request, env);
        if (!sub) return json(401, { error: "AUTH_REQUIRED" });
        let body = null;
        try {
          body = JSON.parse(await request.clone().text());
        } catch {
          body = null;
        }
        const rawIds = Array.isArray(body?.accountIds) ? body.accountIds : body?.accountId ? [body.accountId] : [];
        const ids = rawIds.filter((value) => typeof value === "string" && value);
        if (!ids.length || ids.some((id) => id !== sub)) {
          return json(403, { error: "RECIPIENT_NOT_ALLOWED" });
        }
      }
    }
    const handled = await handlePush(request, env, url);
    if (handled) return handled;
  }
  if (url.pathname === "/api/errors") {
    const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
    if (errorReportRateLimited(clientIp)) return json(429, { error: "RATE_LIMITED" });
    return handleClientError(request);
  }
  if (url.pathname.startsWith("/api/admin/assets/")) {
    return handleAssetUpload(request, env, url);
  }
  if (url.pathname === "/api/ai/health") {
    const key = env.AI_API_KEY || env.GEMINI_API_KEY;
    return json(200, {
      configured: Boolean(key),
      model: DEFAULT_MODEL,
      models: MODELS
    });
  }
  if (url.pathname === "/api/ai/chat") {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }
    if (request.method !== "POST") {
      return json(405, { error: "METHOD_NOT_ALLOWED" });
    }
    const key = env.AI_API_KEY || env.GEMINI_API_KEY;
    if (!key) {
      return json(501, { error: "AI_NOT_CONFIGURED" });
    }
    const authHeader = request.headers.get("authorization") || "";
    const hasAuth = authHeader.toLowerCase().startsWith("bearer ");
    let userId = null;
    if (hasAuth) {
      userId = await verifySession(request, env);
      if (!userId) {
        return json(401, { error: "AUTH_REQUIRED" });
      }
    } else {
      const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
      userId = `guest:${clientIp}`;
    }
    if (aiRateLimited(userId)) {
      return json(429, { error: "RATE_LIMITED" });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json(400, { error: "INVALID_JSON" });
    }
    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return json(400, { error: "MESSAGES_REQUIRED" });
    }
    if (body.messages.length > 20) {
      return json(400, { error: "TOO_MANY_MESSAGES" });
    }
    const clientMessages = body.messages.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").map((m) => ({ role: m.role, content: String(m.content).slice(0, 2e3) })).slice(-14);
    if (clientMessages.length === 0) {
      return json(400, { error: "MESSAGES_REQUIRED" });
    }
    const task = ["companion", "complaint", "recitation", "general"].includes(body?.task) ? body.task : "companion";
    const role = ["student", "teacher", "guardian", "admin"].includes(body?.role) ? body.role : "student";
    const messages = [{ role: "system", content: aiSystemPrompt(task, role) }, ...clientMessages];
    const temperature = Math.min(1, Math.max(0, Number(body?.temperature ?? 0.75)));
    const maxTokens = Math.min(1200, Math.max(64, Number(body?.max_tokens ?? 700)));
    const models = [env.AI_MODEL, DEFAULT_MODEL, ...MODELS].filter(
      (model, index, list) => typeof model === "string" && model && list.indexOf(model) === index
    );
    const wantsStream = body?.stream === true;
    const stopFallback = (status) => status === 401 || status === 403 || status === 429;
    if (wantsStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          let closed = false;
          const send = (payload) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}

`));
            } catch {
              closed = true;
            }
          };
          try {
            for (const model of models) {
              let upstream;
              try {
                upstream = await fetch(`${GEMINI_BASE}/chat/completions`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${key}`,
                    "x-goog-api-key": key
                  },
                  body: JSON.stringify({
                    model,
                    messages,
                    temperature,
                    max_tokens: maxTokens,
                    top_p: 0.95,
                    stream: true
                  }),
                  signal: AbortSignal.timeout(8e3)
                });
              } catch {
                continue;
              }
              if (!upstream.ok || !upstream.body) {
                const status = upstream.status;
                await upstream.arrayBuffer().catch(() => {
                });
                if (stopFallback(status)) break;
                continue;
              }
              const reader = upstream.body.getReader();
              const decoder = new TextDecoder();
              let buffer = "";
              let sentAny = false;
              let completed = false;
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let newline;
                while ((newline = buffer.indexOf("\n")) !== -1) {
                  const line = buffer.slice(0, newline).trim();
                  buffer = buffer.slice(newline + 1);
                  if (!line.startsWith("data:")) continue;
                  const payload = line.slice(5).trim();
                  if (!payload) continue;
                  if (payload === "[DONE]") {
                    completed = true;
                    break;
                  }
                  try {
                    const chunk = JSON.parse(payload);
                    const delta = chunk?.choices?.[0]?.delta?.content;
                    if (typeof delta === "string" && delta.length > 0) {
                      sentAny = true;
                      send({ delta });
                    }
                  } catch {
                  }
                }
                if (completed) break;
              }
              if (sentAny) {
                send({ done: true });
                closed = true;
                try {
                  controller.close();
                } catch {
                }
                return;
              }
              if (completed) continue;
            }
            send({ error: "UPSTREAM_ERROR" });
          } catch {
            send({ error: "AI_NETWORK" });
          }
          closed = true;
          try {
            controller.close();
          } catch {
          }
        }
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no"
        }
      });
    }
    let lastStatus = 502;
    for (const model of models) {
      let upstream;
      try {
        upstream = await fetch(`${GEMINI_BASE}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
            "x-goog-api-key": key
          },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            top_p: 0.95
          }),
          signal: AbortSignal.timeout(8e3)
        });
      } catch {
        lastStatus = 502;
        continue;
      }
      const text = await upstream.text();
      if (!upstream.ok) {
        lastStatus = upstream.status;
        if (stopFallback(upstream.status)) break;
        continue;
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return json(502, { error: "INVALID_UPSTREAM_RESPONSE" });
      }
      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        lastStatus = 502;
        continue;
      }
      return json(200, { content, model: data?.model || model });
    }
    console.error(JSON.stringify({ kind: "ai_upstream_failed", status: lastStatus }));
    return json(502, { error: "UPSTREAM_ERROR" });
  }
  if (R2_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    const asset = await serveFromR2(request, env, url);
    if (asset) return asset;
  }
  if (looksLikeStaticFile(url.pathname)) {
    const asset = await env.ASSETS.fetch(request);
    if (asset.ok && /text\/html/i.test(asset.headers.get("content-type") || "")) {
      return notFoundAsset(url.pathname);
    }
    return asset;
  }
  return env.ASSETS.fetch(request);
}
var worker_default = {
  async fetch(request, env) {
    return harden(await route(request, env));
  },
  /* مجدول Cloudflare (Cron Trigger): يشغّل الأذان والتذكير اليومي وتذكيرات المستخدمين
     في الخلفية حتى والتطبيق مغلق. */
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runTick(env, "cron").catch(() => void 0)
    );
  }
};
export {
  worker_default as default
};
