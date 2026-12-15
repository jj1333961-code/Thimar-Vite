// freebuff-sites-build/tafsir.mjs
var PLAYLISTS = {
  quran: { id: "PL92HwYx3aJluEiTdotGejIsuoTnnTwXl0", label: "\u062A\u0641\u0633\u064A\u0631 \u0627\u0644\u0642\u0631\u0622\u0646 \u2014 \u0645\u0635\u0637\u0641\u0649 \u0627\u0644\u0639\u062F\u0648\u064A" },
  tuhfa: { id: "PL2KOHInv_fdQGi6DgxfPafS7R87g_6IBQ", label: "\u062A\u062D\u0641\u0629 \u0627\u0644\u0623\u0637\u0641\u0627\u0644 \u0645\u0642\u0633\u0651\u0645\u0629 \u0639\u0644\u0649 \u0627\u0644\u0623\u0628\u064A\u0627\u062A" }
};
var CACHE_TTL_MS = 6 * 60 * 60 * 1e3;
var cache = /* @__PURE__ */ new Map();
var DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
function normalizeAr(value) {
  return String(value ?? "").replace(DIACRITICS, "").replace(/[أإآٱ]/g, "\u0627").replace(/ى/g, "\u064A").replace(/ة/g, "\u0647").replace(/[٠-٩]/g, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d))).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
}
function rangesIn(text) {
  const t = String(text ?? "").replace(/[٠-٩]/g, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d)));
  const out = [];
  const re = /(\d{1,3})\s*(?:[-–—]|إلى|الى|حتي|حتى|ـ)\s*(\d{1,3})/g;
  let m;
  while (m = re.exec(t)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) out.push([Math.min(a, b), Math.max(a, b)]);
  }
  return out;
}
function parseChapters(description) {
  const lines = String(description ?? "").split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/(?:^|\s)(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?=\s|$|[-–—])/);
    if (!m) continue;
    const start = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const label = line.replace(m[0], " ").replace(/^[\s\-–—:|•]+|[\s\-–—:|•]+$/g, "").trim();
    if (!label) continue;
    out.push({ start, label });
  }
  out.sort((a, b) => a.start - b.start);
  return out.filter((c, i) => i === 0 || c.start !== out[i - 1].start);
}
function pickPlaylistItem(items, surahName, from, to) {
  const target = normalizeAr(surahName);
  const targetWords = target.split(" ").filter((w) => w.length > 2);
  let best = null;
  for (const item of items) {
    const title = normalizeAr(item.title);
    let score = 0;
    if (target) {
      if (title.includes(target)) score += 120;
      else {
        const hits = targetWords.filter((w) => title.includes(w)).length;
        if (hits === 0) continue;
        score += hits * 25;
      }
    } else {
      score += 5;
    }
    for (const [lo, hi] of rangesIn(item.title)) {
      const overlap = Math.min(hi, to) - Math.max(lo, from) + 1;
      if (overlap > 0) {
        score += 40 + overlap * 5;
        if (lo <= from && hi >= to) score += 15;
        const excess = hi - lo + 1 - (to - from + 1);
        score += Math.max(0, 20 - Math.min(20, excess));
      } else {
        score += Math.max(0, 12 - Math.min(12, Math.abs(lo - from)));
      }
    }
    if (!best || score > best.score) best = { item, score };
  }
  return best && best.score > 0 ? best.item : null;
}
function pickChapter(chapters, from, to) {
  let hit = null;
  for (const chapter of chapters) {
    for (const [lo, hi] of rangesIn(chapter.label)) {
      if (hi >= from && lo <= to) {
        if (!hit || chapter.start < hit.start) hit = chapter;
      }
    }
  }
  return hit;
}
async function fetchPlaylistItems(key, playlistId, doFetch = fetch) {
  const items = [];
  let pageToken = "";
  for (let page = 0; page < 14; page += 1) {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("playlistId", playlistId);
    url.searchParams.set("maxResults", "50");
    url.searchParams.set("key", key);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await doFetch(url.toString(), { cf: { cacheTtl: 21600 } });
    if (!response.ok) throw Object.assign(new Error(`YOUTUBE_${response.status}`), { status: response.status });
    const data = await response.json();
    for (const item of data.items ?? []) {
      const videoId = item?.snippet?.resourceId?.videoId ?? item?.contentDetails?.videoId;
      if (!videoId) continue;
      items.push({
        videoId,
        title: item?.snippet?.title ?? "",
        channel: item?.snippet?.channelTitle ?? ""
      });
    }
    pageToken = data.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return items;
}
async function fetchDescription(key, videoId, doFetch = fetch) {
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(videoId)}&key=${key}`;
  const response = await doFetch(url, { cf: { cacheTtl: 21600 } });
  if (!response.ok) return "";
  const data = await response.json();
  return data?.items?.[0]?.snippet?.description ?? "";
}
async function resolveTafsir({ key, book, surahName, from, to, doFetch = fetch }) {
  if (!key) return null;
  const playlist = PLAYLISTS[book === "tuhfa" ? "tuhfa" : "quran"];
  if (!playlist) return null;
  let items;
  const cached = cache.get(playlist.id);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    items = cached.items;
  } else {
    items = await fetchPlaylistItems(key, playlist.id, doFetch);
    cache.set(playlist.id, { at: Date.now(), items });
  }
  if (!items.length) return null;
  const item = pickPlaylistItem(items, book === "tuhfa" ? "" : surahName, from, to);
  if (!item) return null;
  let start = 0;
  let end = 0;
  let chapterLabel = null;
  try {
    const description = await fetchDescription(key, item.videoId, doFetch);
    const chapters = parseChapters(description);
    if (chapters.length) {
      const chapter = pickChapter(chapters, from, to);
      if (chapter) {
        start = chapter.start;
        chapterLabel = chapter.label;
        const index = chapters.indexOf(chapter);
        const next = chapters[index + 1];
        if (next && next.start > start) end = next.start;
      }
    }
  } catch {
  }
  return {
    videoId: item.videoId,
    title: item.title,
    channel: item.channel,
    start,
    end,
    chapterLabel,
    source: playlist.label
  };
}

// freebuff-sites-build/push.js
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
  const key = String(env?.SUPABASE_ANON_KEY || SUPABASE_ANON_KEY);
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...init.headers ?? {}
    }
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
  try {
    const filter = `account_id=in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
    subscriptions = await db(env, `${TABLE}?select=*&${encodeURIComponent(filter)}`, {
      method: "GET"
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "DB_ERROR", sent: 0 };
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
  return String(env?.SUPABASE_SERVICE_ROLE_KEY ?? "").trim() || null;
}
function pushSecret(env) {
  return String(env?.THIMAR_PUSH_SECRET ?? "").trim() || null;
}
async function readTokens(env, accountIds) {
  const ids = [...new Set((accountIds ?? []).filter((id) => typeof id === "string" && id))];
  const serviceKey2 = serviceRoleKey(env);
  const secret = pushSecret(env);
  let serviceError = null;
  if (serviceKey2 && (ids.length || !secret)) {
    try {
      const filter = ids.length ? `&account_id=in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})` : "&limit=500";
      const rows2 = await db(env, `thimar_fcm_tokens?select=token${filter}`, {
        method: "GET",
        headers: { apikey: serviceKey2, Authorization: `Bearer ${serviceKey2}` }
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
  const serviceKey2 = serviceRoleKey(env);
  if (serviceKey2) {
    try {
      const filter = `token=in.(${tokens.map((token) => `"${token.replace(/"/g, "")}"`).join(",")})`;
      await db(env, `thimar_fcm_tokens?${filter}`, {
        method: "DELETE",
        headers: { apikey: serviceKey2, Authorization: `Bearer ${serviceKey2}` }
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
  const body = String(pem).replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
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
async function runTick(env) {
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
            const result = await sendToSubscription(env, subscription, {
              title: `\u062D\u0627\u0646 \u0648\u0642\u062A \u0635\u0644\u0627\u0629 ${label}`,
              body: art.phrase,
              url: "/",
              tag: `adhan-${dedupe}`,
              image: `${SITE_ORIGIN}${art.image}`
            });
            if (result.gone) {
              await removeSubscription(env, subscription.id);
              summary.removed += 1;
              break;
            }
            if (result.ok) {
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
        const result = await sendToSubscription(env, subscription, {
          title: "\u062A\u0630\u0643\u064A\u0631 \u062B\u0645\u0627\u0631",
          body: message,
          url: "/",
          tag: `daily-${local.dateKey}`
        });
        if (result.gone) {
          await removeSubscription(env, subscription.id);
          summary.removed += 1;
        } else if (result.ok) {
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
  return { ok: true, ...summary };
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
    const serviceKey2 = serviceRoleKey(env);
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
        serviceRoleKey: serviceKey2 ? "present" : "missing",
        tokenSource: serviceKey2 ? "service_role" : pushSecret(env) ? "secret_rpc" : "none",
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
  if (pathname === "/api/push/tick") {
    if (request.method !== "POST" && request.method !== "GET") {
      return jsonResponse(405, { error: "METHOD_NOT_ALLOWED" });
    }
    const cronSecret = pushSecret(env);
    const provided = request.headers.get("x-thimar-tick") || "";
    if (!cronSecret || provided !== cronSecret) {
      return jsonResponse(403, { error: "FORBIDDEN" });
    }
    const result = await runTick(env);
    return jsonResponse(result.ok ? 200 : 500, result);
  }
  return jsonResponse(404, { error: "NOT_FOUND" });
}

// freebuff-sites-build/fatwa.js
var API = "https://api.quranpedia.net/v1";
function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=600"
    }
  });
}
async function upstream(path) {
  const response = await fetch(`${API}${path}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(9e3)
  });
  const text = await response.text();
  if (!response.ok) return { ok: false, status: response.status, text: text.slice(0, 300) };
  try {
    return { ok: true, status: 200, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 502, text: "INVALID_UPSTREAM" };
  }
}
function normalize(item) {
  return {
    id: item?.id ?? null,
    title: item?.ar_title ?? item?.title ?? "",
    question: item?.question_summary ?? item?.ar_question ?? "",
    answer: item?.ar_answer ?? "",
    mufti: item?.author ?? item?.mufti ?? "",
    category: item?.category?.name ?? item?.category ?? "",
    source: item?.ar_source_url ?? ""
  };
}
async function handleFatwa(request, url) {
  if (!url.pathname.startsWith("/api/fatwa")) return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method !== "GET") return json(405, { error: "METHOD_NOT_ALLOWED" });
  try {
    const id = url.searchParams.get("id");
    if (id) {
      if (!/^\d{1,8}$/.test(id)) return json(400, { error: "INVALID_ID" });
      const result2 = await upstream(`/fatwa/${id}`);
      if (!result2.ok) return json(502, { error: "UPSTREAM_ERROR", status: result2.status });
      return json(200, { fatwa: normalize(result2.data) });
    }
    const category = url.searchParams.get("category");
    if (category) {
      if (!/^\d{1,6}$/.test(category)) return json(400, { error: "INVALID_CATEGORY" });
      const result2 = await upstream(`/category/${category}/fatwas`);
      if (!result2.ok) return json(502, { error: "UPSTREAM_ERROR", status: result2.status });
      const items2 = Array.isArray(result2.data) ? result2.data.map(normalize) : [];
      return json(200, { items: items2, total: items2.length, source: "quranpedia" });
    }
    const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
    if (query.length < 2) return json(400, { error: "QUERY_TOO_SHORT" });
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get("page") ?? 1) || 1));
    const result = await upstream(`/search/${encodeURIComponent(query)}/fatwas?page=${page}`);
    if (!result.ok) return json(502, { error: "UPSTREAM_ERROR", status: result.status });
    const payload = result.data ?? {};
    const items = Array.isArray(payload.items) ? payload.items.map(normalize) : [];
    return json(200, {
      items,
      total: payload.total ?? items.length,
      currentPage: payload.currentPage ?? page,
      lastPage: payload.lastPage ?? page,
      query,
      source: "quranpedia"
    });
  } catch (error) {
    return json(502, { error: "UPSTREAM_UNREACHABLE", detail: String(error).slice(0, 160) });
  }
}

// freebuff-sites-build/auth.js
var SUPABASE_URL2 = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
var ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
var STUDENT_EMAIL_DOMAIN = "students.thimar.app";
var USER_EMAIL_DOMAIN = "users.thimar.app";
var json2 = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});
async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
var cachedServiceKey = "";
async function serviceKey(env) {
  if (cachedServiceKey) return cachedServiceKey;
  const token = env.SUPABASE_ACCESS_TOKEN;
  if (token) {
    try {
      const res = await fetch("https://api.supabase.com/v1/projects/jbsvmpiwdwowizzfzlqr/api-keys", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const keys = await res.json();
        const found = Array.isArray(keys) ? keys.find((item) => item.name === "service_role") : null;
        if (found?.api_key) {
          cachedServiceKey = found.api_key;
          return cachedServiceKey;
        }
      }
    } catch {
    }
  }
  if (env.SUPABASE_SERVICE_ROLE_KEY) cachedServiceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  return cachedServiceKey;
}
async function serviceHeaders(env) {
  const key = await serviceKey(env);
  if (!key) return null;
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}
async function verifiedUser(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const response = await fetch(`${SUPABASE_URL2}/auth/v1/user`, {
    headers: { apikey: env.VITE_SUPABASE_ANON_KEY || ANON_KEY, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  return user?.id ? { user, token } : null;
}
async function rpc(env, fn, args, userToken) {
  const headers = userToken ? {
    apikey: env.VITE_SUPABASE_ANON_KEY || ANON_KEY,
    Authorization: `Bearer ${userToken}`,
    "Content-Type": "application/json"
  } : await serviceHeaders(env);
  if (!headers) return { error: "NO_SERVICE_KEY" };
  const response = await fetch(`${SUPABASE_URL2}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers,
    body: JSON.stringify(args)
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) return { error: body?.message || `HTTP_${response.status}`, status: response.status };
  return { data: body };
}
async function rest(env, path, options = {}) {
  const headers = { ...await serviceHeaders(env), ...options.headers || {} };
  return fetch(`${SUPABASE_URL2}/rest/v1/${path}`, { ...options, headers });
}
async function ensureProfile(env, user) {
  const found = await rest(env, `thimar_profiles?id=eq.${user.id}&select=id&limit=1`);
  const rows = await found.json().catch(() => []);
  if (Array.isArray(rows) && rows[0]?.id) return true;
  const meta = user.user_metadata || {};
  const display = String(
    meta.full_name || meta.name || (user.email || "").split("@")[0] || "\u0645\u0633\u062A\u062E\u062F\u0645 \u062B\u0645\u0627\u0631"
  ).slice(0, 80);
  const avatar = meta.avatar_url || meta.picture || null;
  const made = await rest(env, "thimar_profiles", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({
      id: user.id,
      email: user.email || null,
      display_name: display,
      avatar_url: avatar
    })
  });
  return made.ok;
}
async function handleAuth(request, env, url) {
  if (!url.pathname.startsWith("/api/auth/")) return null;
  if (request.method !== "POST") return json2(405, { error: "METHOD_NOT_ALLOWED" });
  const op = url.pathname.slice("/api/auth/".length);
  if (op === "ensure-profile") {
    const verified = await verifiedUser(request, env);
    if (!verified) return json2(401, { error: "UNAUTHENTICATED" });
    await ensureProfile(env, verified.user);
    const boot = await rpc(env, "thimar_v2_bootstrap", {}, verified.token);
    return json2(200, { ok: true, bootstrap: boot.data ?? null });
  }
  if (op === "session-exchange") {
    const verified = await verifiedUser(request, env);
    if (!verified) return json2(401, { error: "UNAUTHENTICATED" });
    await ensureProfile(env, verified.user);
    const ensured = await rpc(env, "thimar_v2_ensure_legacy_account", { p_profile_id: verified.user.id });
    if (ensured.error) return json2(500, { error: "ACCOUNT_LINK_FAILED" });
    const account = ensured.data;
    if (!account?.id) return json2(500, { error: "ACCOUNT_LINK_FAILED" });
    const issued = await rpc(env, "thimar_session_issue", {
      p_account_id: account.id,
      p_device_id: null,
      p_platform: "supabase-auth"
    });
    if (issued.error || !issued.data?.token) return json2(500, { error: "SESSION_FAILED" });
    return json2(200, {
      ok: true,
      account,
      token: issued.data.token,
      expiresAt: issued.data.expiresAt
    });
  }
  if (op === "student-login") {
    const body = await readJson(request);
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) || !password) {
      return json2(400, { error: "MISSING_CREDENTIALS" });
    }
    const headers = await serviceHeaders(env);
    if (!headers) return json2(500, { error: "NO_SERVICE_KEY" });
    const limit = await rpc(env, "thimar_rate_hit", { p_key: `student-login:${username}`, p_limit: 10 });
    if (limit.data === false) return json2(429, { error: "TOO_MANY_ATTEMPTS" });
    const found = await rest(
      env,
      `thimar_student_credentials?username=eq.${encodeURIComponent(username)}&select=student_id,auth_user_id,username&limit=1`
    );
    const rows = await found.json().catch(() => []);
    const credential = Array.isArray(rows) ? rows[0] : null;
    if (!credential?.auth_user_id) {
      await rpc(env, "thimar_rate_fail", { p_key: `student-login:${username}` });
      return json2(401, { error: "INVALID_CREDENTIALS" });
    }
    const studentRes = await rest(
      env,
      `thimar_students?id=eq.${credential.student_id}&select=id,full_name,username,level,current_surah,current_juz,photo_url&limit=1`
    );
    const student = (await studentRes.json().catch(() => []))[0];
    if (!student) return json2(401, { error: "INVALID_CREDENTIALS" });
    const tokenRes = await fetch(`${SUPABASE_URL2}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: env.VITE_SUPABASE_ANON_KEY || ANON_KEY },
      body: JSON.stringify({ email: `${credential.username}@${STUDENT_EMAIL_DOMAIN}`, password })
    });
    const session = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !session?.access_token) {
      await rpc(env, "thimar_rate_fail", { p_key: `student-login:${username}` });
      return json2(401, { error: "INVALID_CREDENTIALS" });
    }
    await rest(env, `thimar_student_credentials?student_id=eq.${credential.student_id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() })
    });
    await rest(env, "thimar_account_activity", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        profile_id: credential.auth_user_id,
        kind: "login",
        detail: { platform: "student-username", studentId: credential.student_id }
      })
    }).catch(() => null);
    await rest(env, `thimar_profiles?id=eq.${credential.auth_user_id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_seen_at: (/* @__PURE__ */ new Date()).toISOString(), last_active_at: (/* @__PURE__ */ new Date()).toISOString() })
    }).catch(() => null);
    return json2(200, {
      ok: true,
      session: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
        expires_at: session.expires_at,
        token_type: session.token_type || "bearer",
        user: session.user
      },
      student: {
        id: student.id,
        fullName: student.full_name,
        username: student.username,
        level: student.level,
        currentSurah: student.current_surah,
        currentJuz: student.current_juz,
        photoUrl: student.photo_url
      }
    });
  }
  if (op === "student-provision") {
    const verified = await verifiedUser(request, env);
    if (!verified) return json2(401, { error: "UNAUTHENTICATED" });
    const body = await readJson(request);
    const studentId = String(body?.studentId || "");
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return json2(400, { error: "INVALID_USERNAME" });
    if (password.length < 8) return json2(400, { error: "WEAK_PASSWORD" });
    const allowed = await rpc(env, "thimar_v2_can_manage_student", { p_student: studentId }, verified.token);
    if (allowed.data !== true) return json2(403, { error: "FORBIDDEN" });
    const headers = await serviceHeaders(env);
    const studentRes = await rest(env, `thimar_students?id=eq.${studentId}&select=id,full_name,username&limit=1`);
    const student = (await studentRes.json().catch(() => []))[0];
    if (!student) return json2(404, { error: "STUDENT_NOT_FOUND" });
    if (student.username !== username) return json2(400, { error: "USERNAME_MISMATCH" });
    const existingRes = await rest(
      env,
      `thimar_student_credentials?student_id=eq.${studentId}&select=auth_user_id&limit=1`
    );
    const existing = (await existingRes.json().catch(() => []))[0];
    let authUserId = existing?.auth_user_id || null;
    if (authUserId) {
      const update = await fetch(`${SUPABASE_URL2}/auth/v1/admin/users/${authUserId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ password })
      });
      if (!update.ok) return json2(500, { error: "AUTH_UPDATE_FAILED" });
    } else {
      const create = await fetch(`${SUPABASE_URL2}/auth/v1/admin/users`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: `${username}@${STUDENT_EMAIL_DOMAIN}`,
          password,
          email_confirm: true,
          app_metadata: { thimar_student: true },
          user_metadata: { full_name: student.full_name, thimar_student_id: studentId }
        })
      });
      const created = await create.json().catch(() => null);
      if (!create.ok || !created?.id) return json2(500, { error: "AUTH_CREATE_FAILED" });
      authUserId = created.id;
    }
    const upsert = await fetch(`${SUPABASE_URL2}/rest/v1/thimar_student_credentials?on_conflict=student_id`, {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ student_id: studentId, auth_user_id: authUserId, username }])
    });
    if (!upsert.ok) return json2(500, { error: "CREDENTIAL_SAVE_FAILED" });
    await fetch(`${SUPABASE_URL2}/rest/v1/thimar_account_roles?on_conflict=profile_id,role`, {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify([{ profile_id: authUserId, role: "student", status: "active" }])
    }).catch(() => null);
    return json2(200, { ok: true, username });
  }
  if (op === "signup") {
    const body = await readJson(request);
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const fullName = String(body?.fullName || "").trim().slice(0, 80);
    const birthDate = String(body?.birthDate || "").trim();
    const phone = String(body?.phone || "").trim().slice(0, 24);
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return json2(400, { error: "INVALID_USERNAME" });
    if (password.length < 8) return json2(400, { error: "WEAK_PASSWORD" });
    if (fullName.length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || phone.replace(/\D/g, "").length < 7) {
      return json2(400, { error: "INVALID_FIELDS" });
    }
    const limit = await rpc(env, "thimar_rate_hit", { p_key: `signup:${username}`, p_limit: 5 });
    if (limit.data === false) return json2(429, { error: "TOO_MANY_ATTEMPTS" });
    const headers = await serviceHeaders(env);
    if (!headers) return json2(500, { error: "NO_SERVICE_KEY" });
    const takenProfile = await rest(
      env,
      `thimar_profiles?username=eq.${encodeURIComponent(username)}&select=id&limit=1`
    );
    const profileRows = await takenProfile.json().catch(() => []);
    if (Array.isArray(profileRows) && profileRows[0]?.id) return json2(409, { error: "USERNAME_TAKEN" });
    const takenStudent = await rest(
      env,
      `thimar_students?username=eq.${encodeURIComponent(username)}&select=id&limit=1`
    );
    const studentRows = await takenStudent.json().catch(() => []);
    if (Array.isArray(studentRows) && studentRows[0]?.id) return json2(409, { error: "USERNAME_TAKEN" });
    const email = `${username}@${USER_EMAIL_DOMAIN}`;
    const create = await fetch(`${SUPABASE_URL2}/auth/v1/admin/users`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, birth_date: birthDate, phone }
      })
    });
    const created = await create.json().catch(() => null);
    if (!create.ok || !created?.id) {
      if (/already|exists|registered/i.test(String(created?.msg || created?.message || ""))) {
        return json2(409, { error: "USERNAME_TAKEN" });
      }
      return json2(500, { error: "AUTH_CREATE_FAILED" });
    }
    const saved = await fetch(`${SUPABASE_URL2}/rest/v1/thimar_profiles?on_conflict=id`, {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([
        {
          id: created.id,
          email,
          display_name: fullName,
          username,
          phone,
          birth_date: birthDate
        }
      ])
    });
    if (!saved.ok) return json2(500, { error: "PROFILE_SAVE_FAILED" });
    const tokenRes = await fetch(`${SUPABASE_URL2}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: env.VITE_SUPABASE_ANON_KEY || ANON_KEY },
      body: JSON.stringify({ email, password })
    });
    const session = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !session?.access_token) return json2(500, { error: "SESSION_FAILED" });
    return json2(200, {
      ok: true,
      session: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
        expires_at: session.expires_at,
        token_type: session.token_type || "bearer",
        user: session.user
      },
      profile: { id: created.id, username, displayName: fullName }
    });
  }
  if (op === "profile-login") {
    const body = await readJson(request);
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) || !password) {
      return json2(400, { error: "MISSING_CREDENTIALS" });
    }
    const limit = await rpc(env, "thimar_rate_hit", { p_key: `profile-login:${username}`, p_limit: 10 });
    if (limit.data === false) return json2(429, { error: "TOO_MANY_ATTEMPTS" });
    const found = await rest(
      env,
      `thimar_profiles?username=eq.${encodeURIComponent(username)}&select=id,email,status&limit=1`
    );
    const rows = await found.json().catch(() => []);
    const profile = Array.isArray(rows) ? rows[0] : null;
    if (!profile?.email) {
      await rpc(env, "thimar_rate_fail", { p_key: `profile-login:${username}` });
      return json2(401, { error: "INVALID_CREDENTIALS" });
    }
    if (profile.status === "suspended") return json2(403, { error: "ACCOUNT_NOT_ACTIVE" });
    const tokenRes = await fetch(`${SUPABASE_URL2}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: env.VITE_SUPABASE_ANON_KEY || ANON_KEY },
      body: JSON.stringify({ email: profile.email, password })
    });
    const session = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !session?.access_token) {
      await rpc(env, "thimar_rate_fail", { p_key: `profile-login:${username}` });
      return json2(401, { error: "INVALID_CREDENTIALS" });
    }
    await rest(env, `thimar_profiles?id=eq.${profile.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_seen_at: (/* @__PURE__ */ new Date()).toISOString() })
    }).catch(() => null);
    return json2(200, {
      ok: true,
      session: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
        expires_at: session.expires_at,
        token_type: session.token_type || "bearer",
        user: session.user
      }
    });
  }
  if (op === "profile-provision") {
    const verified = await verifiedUser(request, env);
    if (!verified) return json2(401, { error: "UNAUTHENTICATED" });
    const body = await readJson(request);
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return json2(400, { error: "INVALID_USERNAME" });
    if (password.length < 8) return json2(400, { error: "WEAK_PASSWORD" });
    const available = await rpc(env, "thimar_v2_username_available", { p_username: username }, verified.token);
    if (available.data !== true) return json2(409, { error: "USERNAME_TAKEN" });
    const headers = await serviceHeaders(env);
    if (!headers) return json2(500, { error: "NO_SERVICE_KEY" });
    const update = await fetch(`${SUPABASE_URL2}/auth/v1/admin/users/${verified.user.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ password })
    });
    if (!update.ok) return json2(500, { error: "AUTH_UPDATE_FAILED" });
    const saved = await rpc(env, "thimar_v2_profile_username_set", { p_username: username }, verified.token);
    if (saved.error) return json2(409, { error: saved.error });
    return json2(200, { ok: true, username });
  }
  return json2(404, { error: "NOT_FOUND" });
}

// freebuff-sites-build/chat.js
var SUPABASE_URL3 = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
function legacyId(profileId) {
  return profileId ? `acc-v2-${String(profileId).replace(/-/g, "")}` : "";
}
async function rest2(env, path) {
  const key = await serviceKey(env);
  if (!key) return null;
  try {
    const response = await fetch(`${SUPABASE_URL3}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" }
    });
    if (!response.ok) return null;
    return await response.json().catch(() => null);
  } catch {
    return null;
  }
}
async function handleChat(request, env, url) {
  if (url.pathname !== "/api/chat/peers") return null;
  if (request.method !== "POST") return json2(405, { error: "METHOD_NOT_ALLOWED" });
  const verified = await verifiedUser(request, env);
  if (!verified) return json2(401, { error: "UNAUTHENTICATED" });
  const uid = verified.user.id;
  if (!await serviceKey(env)) return json2(503, { error: "PEERS_UNAVAILABLE" });
  const mine = await rest2(env, `thimar_profiles?id=eq.${uid}&select=id,display_name,legacy_account_id`);
  const profile = Array.isArray(mine) ? mine[0] : null;
  const me = {
    profileId: uid,
    fullName: profile?.display_name || verified.user.user_metadata?.full_name || "",
    chatAccountId: profile?.legacy_account_id || legacyId(uid)
  };
  const students = await rest2(env, `thimar_students?owner_profile_id=eq.${uid}&select=id,full_name,username`) || [];
  const studentIds = students.map((student) => student.id).filter(Boolean);
  const credentials = studentIds.length ? await rest2(env, `thimar_student_credentials?student_id=in.(${studentIds.join(",")})&select=student_id,auth_user_id,username`) || [] : [];
  const authIds = credentials.map((row) => row.auth_user_id).filter(Boolean);
  const profiles = authIds.length ? await rest2(env, `thimar_profiles?id=in.(${authIds.join(",")})&select=id,display_name,legacy_account_id`) || [] : [];
  const rows = students.map((student) => {
    const credential = credentials.find((row) => row.student_id === student.id);
    const linked = credential ? profiles.find((row) => row.id === credential.auth_user_id) : null;
    return {
      studentId: student.id,
      role: "student",
      username: student.username,
      fullName: student.full_name,
      hasLogin: Boolean(credential?.auth_user_id),
      chatAccountId: linked ? linked.legacy_account_id || legacyId(linked.id) : ""
    };
  });
  let teacher = null;
  const self = await rest2(env, `thimar_student_credentials?auth_user_id=eq.${uid}&select=student_id`) || [];
  if (self[0]?.student_id) {
    const row = await rest2(env, `thimar_students?id=eq.${self[0].student_id}&select=id,full_name,owner_profile_id`);
    const ownerId = Array.isArray(row) ? row[0]?.owner_profile_id : null;
    if (ownerId) {
      const owner = await rest2(env, `thimar_profiles?id=eq.${ownerId}&select=id,display_name,legacy_account_id`);
      const record = Array.isArray(owner) ? owner[0] : null;
      teacher = {
        profileId: ownerId,
        role: "teacher",
        fullName: record?.display_name || "\u0627\u0644\u0645\u0639\u0644\u0645",
        username: "",
        hasLogin: true,
        chatAccountId: record?.legacy_account_id || legacyId(ownerId)
      };
    }
  }
  return json2(200, { me, students: rows, teacher });
}

// freebuff-sites-build/worker.js
var worker_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    if (pathname === "/.well-known/assetlinks.json") {
      return json3(404, { error: "NOT_FOUND" });
    }
    const authResponse = await handleAuth(request, env, url);
    if (authResponse) return authResponse;
    const chatResponse = await handleChat(request, env, url);
    if (chatResponse) return chatResponse;
    const pushResponse = await handlePush(request, env, url);
    if (pushResponse) return pushResponse;
    const fatwaResponse = await handleFatwa(request, url);
    if (fatwaResponse) return fatwaResponse;
    if (pathname === "/api/tafsir") {
      const key = (env.YOUTUBE_API_KEY ?? "").trim();
      if (!key) return json3(501, { error: "YOUTUBE_NOT_CONFIGURED" });
      const book = url.searchParams.get("book") === "tuhfa" ? "tuhfa" : "quran";
      const from = Math.max(1, Number(url.searchParams.get("from") ?? 1) || 1);
      const to = Math.max(from, Number(url.searchParams.get("to") ?? from) || from);
      const surahName = (url.searchParams.get("surah") ?? "").slice(0, 80);
      try {
        const result = await resolveTafsir({ key, book, surahName, from, to });
        if (!result) return json3(404, { error: "NO_MATCH" });
        return json3(200, result);
      } catch (error) {
        return json3(error?.status === 403 ? 429 : 502, {
          error: "YOUTUBE_ERROR",
          status: error?.status ?? 0
        });
      }
    }
    if (pathname === "/api/ai/health") {
      const apiKey = (env.AI_API_KEY ?? "").trim();
      return json3(200, { configured: Boolean(apiKey), model: aiModels(env)[0], models: aiModels(env) });
    }
    if (pathname === "/api/ai/chat") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
      }
      if (request.method !== "POST") {
        return json3(405, { error: "METHOD_NOT_ALLOWED" });
      }
      const apiKey = (env.AI_API_KEY ?? "").trim();
      const base = ((env.AI_API_BASE ?? "") || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, "");
      const models = aiModels(env);
      if (!apiKey) {
        return json3(501, { error: "AI_NOT_CONFIGURED" });
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return json3(400, { error: "INVALID_JSON" });
      }
      const messages = body?.messages;
      if (!Array.isArray(messages) || messages.length === 0) {
        return json3(400, { error: "MESSAGES_REQUIRED" });
      }
      const temperature = Math.min(1, Math.max(0, body.temperature ?? 0.4));
      const maxTokens = Math.min(1200, Math.max(64, body.max_tokens ?? 500));
      let lastFailure = null;
      for (const model of models) {
        try {
          const upstream2 = await fetch(`${base}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`
            },
            body: JSON.stringify({
              model,
              messages,
              temperature,
              max_tokens: maxTokens
            }),
            signal: AbortSignal.timeout(12e3)
          });
          const text = await upstream2.text();
          if (!upstream2.ok) {
            lastFailure = { status: upstream2.status, detail: text.slice(0, 500), model };
            const retryable = [404, 429, 500, 502, 503].includes(upstream2.status) || /no longer available|not found|NOT_FOUND|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(text);
            if (retryable) continue;
            return json3(502, { error: "UPSTREAM_ERROR", ...lastFailure });
          }
          let data;
          try {
            data = JSON.parse(text);
          } catch {
            lastFailure = { error: "INVALID_UPSTREAM_RESPONSE", model };
            continue;
          }
          const content = data?.choices?.[0]?.message?.content?.trim();
          if (!content) {
            lastFailure = { error: "EMPTY_AI_RESPONSE", model };
            continue;
          }
          return json3(200, { content, model });
        } catch (error) {
          lastFailure = {
            error: "AI_PROXY_ERROR",
            detail: error instanceof Error ? error.message : "unknown",
            model
          };
        }
      }
      return json3(502, { error: "UPSTREAM_ERROR", ...lastFailure ?? {}, tried: models });
    }
    return env.ASSETS.fetch(request);
  }
};
function aiModels(env) {
  const preferred = [
    env.AI_MODEL,
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash"
  ].map((model) => (model ?? "").trim()).filter(Boolean);
  return [...new Set(preferred)].slice(0, 4);
}
function json3(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
export {
  worker_default as default
};
