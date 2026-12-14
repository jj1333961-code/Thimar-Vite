import { handlePush } from "./freebuff-sites-build/push.js";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODEL = "gemini-3.5-flash";
const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.8-flash"];

/** مسارات الأصول الثقيلة التي تُخدَم من R2 بدل حزمة الموقع (حد 10 MiB). */
const R2_PREFIXES = ["/assets/large/", "/offline/v1/", "/quran/search-index.json", "/quran/tajweed.json"];
const R2_CACHE_SECONDS = 60 * 60 * 24 * 30;

const MIME_BY_EXTENSION = {
  wasm: "application/wasm",
  mjs: "text/javascript; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  bin: "application/octet-stream",
  onnx: "application/octet-stream",
  txt: "text/plain; charset=utf-8",
  gz: "application/gzip",
};

/**
 * امتدادات ملفات ثابتة لا يجوز أبدًا أن يُردّ عليها بصفحة HTML.
 *
 * عامل المواقع يردّ على أي مسار غير موجود بـ index.html (SPA fallback) بترميز
 * text/html وحالة 200؛ فإذا كانت الحزمة المضفّرة المطلوبة قد تغيّر اسمها بعد
 * تحديث (أو كان العميل يستعمل نسخة قديمة من index.html) يرفض المتصفح تشغيل
 * الوحدة النمطية لخطأ MIME، فيبقى #root فارغًا وتظهر صفحة بيضاء بلا رسالة.
 */
const STATIC_EXTENSIONS = new Set([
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
  ".webmanifest",
]);

function looksLikeStaticFile(pathname) {
  const dot = pathname.lastIndexOf(".");
  if (dot === -1) return false;
  const ext = pathname.slice(dot).toLowerCase();
  return STATIC_EXTENSIONS.has(ext);
}

/**
 * طبقة الحماية لكل استجابة من الموقع.
 *
 * - CSP: لا سكربتات من نطاقات مجهولة، لا إطارات، لا object/embed، لا تغيير
 *   base، ولا إرسال نماذج خارج الموقع. يُسمح فقط بما يحتاجه التطبيق فعلاً
 *   (خطوط Google، وسائط القرآن من نطاقاتها، Supabase عبر HTTPS/WSS).
 * - HSTS سنة كاملة: يمنع أول طلب عبر http قبل التحويل.
 * - frame-ancestors/X-Frame-Options: لا يمكن تأطير ثمار داخل موقع آخر
 *   لسرقة الجلسة أو تمويه الأزرار (clickjacking).
 * - Permissions-Policy: الكاميرا/الميكروفون/الموقع لواجهة ثمار فقط، وبقية
 *   القدرات الحساسة معطّلة تمامًا.
 * - X-Content-Type-Options: يمنع تفسير الملفات بترميز غير ترميزها.
 */
const CONTENT_SECURITY_POLICY = [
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
].join("; ");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy":
    "camera=(self), microphone=(self), geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), display-capture=(self), payment=(), usb=(), serial=(), bluetooth=(), midi=(), interest-cohort=()",
};

/** يضيف ترويسات الحماية إلى أي استجابة دون المساس بترويساتها الخاصة. */
function harden(response) {
  try {
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-cache");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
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
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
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

/**
 * يخدم ملفات WASM ومحرك التسميع وفهرس البحث من حزمة R2 (`env.FILES`)
 * مع دعم Range حتى لا تُحمّل الملفات الكبيرة كاملة عند الاستئناف.
 */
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
      const length = range.end !== null ? range.end - range.start + 1 : undefined;
      object = await env.FILES.get(key, {
        range: length ? { offset: range.start, length } : { offset: range.start },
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

/**
 * مراقبة أخطاء الإنتاج: تُسجَّل في سجلات Worker بلا أي أسرار.
 * الحد صغير عمدًا حتى لا يُستخدم كنفق إرسال.
 */
async function handleClientError(request) {
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" });
  const text = await request.text();
  if (text.length > 6000) return json(413, { error: "TOO_LARGE" });
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "INVALID_JSON" });
  }
  const record = {
    kind: "client_error",
    at: new Date().toISOString(),
    message: String(body?.message ?? "").slice(0, 500),
    stack: String(body?.stack ?? "").slice(0, 2000),
    source: String(body?.source ?? "").slice(0, 200),
    accountId: String(body?.accountId ?? "").slice(0, 80),
    role: String(body?.role ?? "").slice(0, 20),
    version: String(body?.version ?? "").slice(0, 40),
    platform: String(body?.platform ?? "").slice(0, 40),
    url: String(body?.url ?? "").slice(0, 300),
    ua: (request.headers.get("user-agent") || "").slice(0, 200),
    country: request.headers.get("cf-ipcountry") || "",
  };
  console.error(JSON.stringify(record));
  return json(202, { ok: true });
}


/**
 * رفع محمي لأصول R2 (WASM/نموذج التسميع/فهرس البحث).
 *
 *   PUT /api/admin/assets/<key>  مع ترويسة x-upload-token: <ASSET_UPLOAD_TOKEN>
 *
 * لا مصادقة بلا ترويسة مطابقة، والمسار محصور في المجلدات الثلاثة المعروفة.
 */
const UPLOAD_PREFIXES = ["assets/large/", "offline/v1/", "quran/"];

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

/**
 * التحقق من هوية المتصل برمز جلسة ثمار.
 *
 * رمز الجلسة يصدره `thimar-session` (HMAC) ولا تصادق عليه Supabase Auth، لذا
 * لا يُقبل هنا إلا بعد أن يتحقق منه خادم ثمار نفسه. نستخدم `thimar-calls`
 * بطلب قراءة فقط: 200 يعني جلسة حيّة، و401 يعني رمزًا مزوّرًا أو مُبطَلًا.
 * النتيجة تُحفظ داخل العامل دقيقة واحدة لكل رمز لتقليل الطلبات، والفشل مُغلق
 * (أي خطأ = رفض) حتى لا يتحول الموقع إلى بوابة مفتوحة لمفتاح المزوّد.
 */
const SESSION_CACHE_MS = 60_000;
const sessionCache = new Map();

function readSessionClaims(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)));
    const sub = typeof payload?.sub === "string" ? payload.sub : "";
    const exp = Number(payload?.exp);
    const scope = typeof payload?.scope === "string" ? payload.scope : "";
    if (!sub || !Number.isFinite(exp) || exp * 1000 <= Date.now()) return null;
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
      body: JSON.stringify({ action: "pending" }),
    });
    await response.arrayBuffer().catch(() => {});
    if (!response.ok) return null;
    if (sessionCache.size > 2000) sessionCache.clear();
    sessionCache.set(token, { sub: claims.sub, until: Math.min(Date.now() + SESSION_CACHE_MS, claims.exp * 1000) });
    return claims.sub;
  } catch {
    return null;
  }
}

/** حدّ استخدام AI: 20 طلب/دقيقة و100 طلب/يوم لكل حساب. */
const AI_WINDOW_MS = 60_000;
const AI_MAX_PER_MINUTE = 20;
const AI_MAX_PER_DAY = 100;
const AI_DAY_MS = 24 * 60 * 60 * 1000;
const aiMinuteHits = new Map();
const aiDayHits = new Map();

function aiRateLimited(userId) {
  const now = Date.now();
  // تنظيف خفيف لتجنب نمو الذاكرة.
  if (aiMinuteHits.size > 5000) {
    for (const [key, entry] of aiMinuteHits) if (entry.resetAt <= now) aiMinuteHits.delete(key);
  }
  if (aiDayHits.size > 5000) {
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

/* ---------------- أسئلة التحدي بالذكاء الاصطناعي: توليد ثم مراجعة ---------------- */

const DUEL_AI_TYPES = ["complete", "truefalse", "mcq", "surahname", "order", "mutashabihat", "write"];
const DUEL_AI_CHOICE = new Set(["complete", "truefalse", "mcq", "surahname", "mutashabihat"]);

/** توحيد النص قبل المقارنة: بلا تشكيل ولا علامات مصحف ولا فروق رسم. */
function duelNormalize(value) {
  return String(value ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[«»…"“”:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** يفحص سؤالًا واحدًا مقابل الآيات المرفقة. يعيد سبب الرفض أو null. */
function checkDuelQuestion(item, ayahs) {
  const type = String(item?.t ?? "").trim();
  const prompt = String(item?.q ?? "").trim();
  const answer = String(item?.a ?? "").trim();
  if (!DUEL_AI_TYPES.includes(type)) return "bad-type";
  if (prompt.length < 6) return "bad-prompt";
  if (!answer) return "bad-answer";
  const options = Array.isArray(item.o)
    ? item.o.map((value) => String(value).trim()).filter(Boolean).slice(0, 4)
    : [];
  if (DUEL_AI_CHOICE.has(type)) {
    if (options.length < 2) return "bad-options";
    if (new Set(options).size !== options.length) return "duplicate-options";
    if (!options.some((option) => duelNormalize(option) === duelNormalize(answer))) return "answer-not-in-options";
  }

  const quoted = prompt.match(/«([^»]+)»/)?.[1]?.trim() ?? "";
  const quotedNorm = duelNormalize(quoted);
  const anchor =
    quotedNorm &&
    (ayahs.find((ayah) => duelNormalize(ayah.text).startsWith(quotedNorm.slice(0, 40))) ??
      ayahs.find((ayah) => duelNormalize(ayah.text).includes(quotedNorm)));

  if (type === "surahname" || type === "mutashabihat" || type === "write") {
    if (!anchor) return "ayah-not-found";
    if (duelNormalize(answer) !== duelNormalize(anchor.name)) return "wrong-surah";
    return null;
  }
  if (type === "truefalse") {
    if (!anchor) return "ayah-not-found";
    const claimed = prompt.match(/من سورة (.+?)؟/)?.[1]?.trim() ?? "";
    if (!claimed) return "no-claim";
    const expected = duelNormalize(claimed) === duelNormalize(anchor.name) ? "صح" : "خطأ";
    if (answer !== expected) return "wrong-truefalse";
    return null;
  }
  if (type === "complete") {
    const prefix = prompt.match(/«(.+?) …»/)?.[1]?.trim() ?? "";
    if (!prefix) return "no-prefix";
    const joined = duelNormalize(`${prefix} ${answer}`);
    if (!ayahs.some((ayah) => duelNormalize(ayah.text) === joined)) return "bad-complete";
    return null;
  }
  if (type === "mcq") {
    /* الإجابة آية كاملة من نفس النطاق، وتختلف عن الآية المعروضة. */
    const matched = ayahs.find((ayah) => duelNormalize(ayah.text) === duelNormalize(answer));
    if (!matched) return "answer-not-ayah";
    if (anchor && duelNormalize(anchor.text) === duelNormalize(answer)) return "same-ayah";
    return null;
  }
  if (type === "order") {
    const given = Array.isArray(item.w) ? item.w.map((value) => duelNormalize(value)).filter(Boolean) : [];
    const answerWords = duelNormalize(answer).split(" ").filter(Boolean);
    if (given.length < 3) return "bad-words";
    if ([...given].sort().join("|") !== [...answerWords].sort().join("|")) return "words-mismatch";
    if (!ayahs.some((ayah) => duelNormalize(ayah.text).includes(duelNormalize(answer)))) return "answer-not-ayah";
    return null;
  }
  return null;
}

async function geminiText(key, prompt, maxTokens, temperature) {
  /* نجرب النموذج المطلوب أولًا، ونرجع لبقية القائمة فقط إذا رُفض اسمه. */
  let last = { error: "UPSTREAM_ERROR" };
  for (const model of MODELS) {
    const upstream = await fetch(`${GEMINI_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "x-goog-api-key": key,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        temperature,
        max_tokens: maxTokens,
      }),
    });
    const text = await upstream.text();
    if (upstream.ok) {
      try {
        const data = JSON.parse(text);
        return { content: String(data?.choices?.[0]?.message?.content ?? ""), model };
      } catch {
        last = { error: "INVALID_UPSTREAM_RESPONSE" };
        continue;
      }
    }
    last = { error: "UPSTREAM_ERROR", status: upstream.status, detail: text.slice(0, 400) };
    if (upstream.status !== 404 && upstream.status !== 400) return last;
  }
  return last;
}

async function duelAiQuestions(key, body) {
  const level = [1, 2, 3].includes(Number(body?.level)) ? Number(body.level) : 2;
  const types = (Array.isArray(body?.types) ? body.types : DUEL_AI_TYPES)
    .map((value) => String(value))
    .filter((value) => DUEL_AI_TYPES.includes(value));
  const count = Math.max(1, Math.min(4, Number(body?.count) || 2));
  const scope = String(body?.scope ?? "").slice(0, 80);
  const ayahs = (Array.isArray(body?.ayahs) ? body.ayahs : [])
    .slice(0, 24)
    .map((ayah) => ({
      s: Number(ayah?.s) || 0,
      n: Number(ayah?.n) || 0,
      name: String(ayah?.name ?? "").slice(0, 40),
      text: String(ayah?.text ?? "").slice(0, 300),
    }))
    .filter((ayah) => ayah.text && ayah.name);
  if (!ayahs.length) return { status: 400, payload: { error: "AYAHS_REQUIRED" } };
  if (!types.length) return { status: 400, payload: { error: "TYPES_REQUIRED" } };

  const levelLabel = level === 1 ? "مبتدئ" : level === 2 ? "متوسط" : "محترف";
  const ayahList = ayahs.map((ayah) => `${ayah.s}:${ayah.n} [${ayah.name}] ${ayah.text}`).join("\n");
  const prompt =
    `أنت مولّد أسئلة قرآنية لتطبيق «ثمار» التعليمي. اكتب ${count} سؤالًا فقط، مستوى ${levelLabel}، النطاق: ${scope || "آيات مرفقة"}.\n` +
    `استخدم الأنواع من هذه القائمة فقط: ${types.join("، ")}.\n` +
    `معاني الأنواع: surahname = من أي سورة هذه الآية (خيارات أسماء سور، والإجابة اسم السورة الصحيحة)؛ ` +
    `mutashabihat = من أي سورة وردت هذه الآية (خيارات أسماء سور)؛ truefalse = هل الآية من سورة كذا (خيارا «صح» و«خطأ»)؛ ` +
    `complete = أكمل الآية (خيارات ذيول آيات، والإجابة تكمل النص حرفيًا)؛ mcq = أي آية تلي هذه الآية (خيارات نصوص آيات)؛ ` +
    `order = رتّب الكلمات (w = الكلمات مبعثرة، والإجابة الترتيب الصحيح)؛ write = اكتب اسم السورة (بلا خيارات).\n` +
    `قواعد صارمة:\n` +
    `- انسخ نص الآية حرفيًا من القائمة كما هو، بين «» .\n` +
    `- الإجابة موجودة حرفيًا بين الخيارات في كل نوع فيه خيارات.\n` +
    `- كل الخيارات الخاطئة قريبة ومقنعة، بلا تكرار، ومن نفس النطاق.\n` +
    `- لا تكرر آية ولا سؤالًا. لا تخترع نصًا غير موجود في القائمة.\n` +
    `- للأسئلة الصعبة استخدم آيات متشابهة الألفاظ أو ذيولًا متقاربة.\n` +
    `ارجع JSON فقط بهذه الصيغة:\n` +
    `[{"t":"surahname","s":<رقم السورة>,"n":<رقم الآية>,"q":"...","o":["..."],"a":"...","w":["..."]}]\n\n` +
    `الآيات المتاحة:\n${ayahList}`;
  const generated = await geminiText(key, prompt, Math.min(1400, 320 + count * 120), 0.7);
  if (generated.error) return { status: 502, payload: generated };
  const content = generated.content ?? "";
  let list = [];
  const start = content.indexOf("[");
  const end = content.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(content.slice(start, end + 1));
      list = Array.isArray(parsed) ? parsed : [];
    } catch {
      list = [];
    }
  }

  const accepted = [];
  const seen = new Set();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const qtype = String(raw.t ?? "").trim();
    if (!types.includes(qtype)) continue;
    const item = {
      t: qtype,
      s: Number(raw.s) || 0,
      n: Number(raw.n) || 0,
      q: String(raw.q ?? "").slice(0, 300),
      o: Array.isArray(raw.o) ? raw.o.map((value) => String(value).slice(0, 300)).slice(0, 4) : [],
      a: String(raw.a ?? "").slice(0, 400),
      w: Array.isArray(raw.w) ? raw.w.map((value) => String(value).slice(0, 80)).slice(0, 12) : [],
    };
    if (checkDuelQuestion(item, ayahs)) continue;
    const key2 = `${qtype}|${duelNormalize(item.q)}`;
    if (seen.has(key2)) continue;
    seen.add(key2);
    accepted.push(item);
    if (accepted.length >= count) break;
  }

  let finalList = accepted;
  if (accepted.length && body?.review !== false) {
    const reviewPrompt =
      `أنت مراجع صارم لأسئلة قرآنية. راجع كل سؤال: هل نص الآية صحيح؟ هل الإجابة صحيحة؟ هل الخيارات خالية من إجابة ثانية صحيحة أو خطأ واضح؟\n` +
      `الآيات المرجعية:\n${ayahList}\n\n` +
      accepted
        .map(
          (item, index) =>
            `${index + 1}) النوع ${item.t} | السؤال: ${item.q} | الخيارات: ${item.o.join(" / ") || "لا يوجد"} | الإجابة: ${item.a}`,
        )
        .join("\n") +
      `\n\nارجع JSON فقط: {"invalid":[{"index":<رقم السؤال>,"reason":"<سبب قصير>"}]}`;
    const review = await geminiText(key, reviewPrompt, 500, 0.2);
    if (!review.error) {
      const reviewText = review.content ?? "";
      const open = reviewText.indexOf("{");
      const close = reviewText.lastIndexOf("}");
      if (open !== -1 && close > open) {
        try {
          const parsed = JSON.parse(reviewText.slice(open, close + 1));
          const invalid = new Set(
            (Array.isArray(parsed?.invalid) ? parsed.invalid : [])
              .map((row) => Number(row?.index) - 1)
              .filter((index) => Number.isInteger(index) && index >= 0),
          );
          if (invalid.size) finalList = accepted.filter((_, index) => !invalid.has(index));
        } catch {
          /* مراجعة غير مقروءة: نُبقي الأسئلة التي نجحت في الفحص المحلي. */
        }
      }
    }
  }

  return {
    status: 200,
    payload: {
      questions: finalList,
      model: generated.model || DEFAULT_MODEL,
      generated: list.length,
      validated: accepted.length,
      reviewed: finalList.length,
    },
  };
}

async function route(request, env) {
    const url = new URL(request.url);

    // إشعارات الدفع (Web Push + FCM) — تعمل والتطبيق مغلق.
    if (url.pathname.startsWith("/api/push/")) {
      const handled = await handlePush(request, env, url);
      if (handled) return handled;
    }

    if (url.pathname === "/api/errors") {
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
        models: MODELS,
      });
    }

    if (url.pathname === "/api/ai/chat") {
      if (request.method === "OPTIONS") {
        /* بلا Access-Control-Allow-Origin: الواجهة تستدعي المسار من نفس الأصل فقط. */
        return new Response(null, { status: 204 });
      }
      if (request.method !== "POST") {
        return json(405, { error: "METHOD_NOT_ALLOWED" });
      }
      const key = env.AI_API_KEY || env.GEMINI_API_KEY;
      if (!key) {
        return json(501, { error: "AI_NOT_CONFIGURED" });
      }
      const userId = await verifySession(request, env);
      if (!userId) {
        return json(401, { error: "AUTH_REQUIRED" });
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
      // لا نثق بدور "system" من العميل: النظام ثابت على الخادم.
      const clientMessages = body.messages
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
        .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }))
        .slice(-14);
      if (clientMessages.length === 0) {
        return json(400, { error: "MESSAGES_REQUIRED" });
      }
      /* شخصية «رفيق ثمار» تأتي من العميل؛ نضيف قاعدة الأمان وحدها. */
      const clientSystem = body.messages
        .filter((m) => m && m.role === "system" && typeof m.content === "string")
        .map((m) => m.content)
        .join("\n")
        .slice(0, 6000);
      const DEFAULT_COMPANION =
        "أنت \"رفيق ثمار\"، صاحب ودود وذكي. تتحدث كإنسان طبيعي بلا قيود، " +
        "وتجيب عن أي سؤال بوضوح وإيجاز.";
      const SECURITY_RULE =
        "القيد الوحيد: لا تطلب كلمات مرور أو مفاتيح API أو رموز دخول ولا تعرضها، " +
        "ولا تكشف بيانات مستخدمين آخرين.";
      const messages = [
        { role: "system", content: `${clientSystem || DEFAULT_COMPANION}\n${SECURITY_RULE}` },
        ...clientMessages,
      ];
      let content = "";
      let usedModel = DEFAULT_MODEL;
      let lastFailure = null;
      /* جرّب النماذج بالترتيب: الأول قد يكون متوقفًا أو مزدحمًا. */
      for (const model of MODELS) {
        try {
          const upstream = await fetch(`${GEMINI_BASE}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${key}`,
              "x-goog-api-key": key,
            },
            body: JSON.stringify({
              model,
              messages,
              temperature: Math.min(1, Math.max(0, body.temperature ?? 0.7)),
              max_tokens: Math.min(1600, Math.max(256, body.max_tokens ?? 420)),
            }),
            signal: AbortSignal.timeout(20000),
          });
          const text = await upstream.text();
          if (!upstream.ok) {
            lastFailure = { status: upstream.status, detail: text.slice(0, 500) };
            if ([404, 429, 500, 502, 503].includes(upstream.status)) continue;
            break;
          }
          const data = JSON.parse(text);
          content = data?.choices?.[0]?.message?.content?.trim() || "";
          usedModel = data?.model || model;
          if (content) break;
          lastFailure = { error: "EMPTY_AI_RESPONSE" };
        } catch (error) {
          lastFailure = { error: "AI_PROXY_ERROR", detail: String(error).slice(0, 200) };
        }
      }
      if (!content) {
        return json(502, { error: "UPSTREAM_ERROR", ...(lastFailure ?? {}) });
      }
      return json(200, { content, model: usedModel });
    }

    if (url.pathname === "/api/ai/duel") {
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
      const userId = await verifySession(request, env);
      if (!userId) {
        return json(401, { error: "AUTH_REQUIRED" });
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
      const result = await duelAiQuestions(key, body);
      return json(result.status, result.payload);
    }

    /* الأصول الثقيلة من R2 قبل الرجوع إلى أصول الموقع. */
    if (R2_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
      const asset = await serveFromR2(request, env, url);
      if (asset) return asset;
      /* الأصل غير موجود في R2: نُجرّب أصول الموقع (قد لا يزال الملف مضمَّنًا
         في الحزمة) قبل إرجاع 404؛ يمنع هذا الرجوع SPA fallback HTML. */
    }

    if (looksLikeStaticFile(url.pathname)) {
      const asset = await env.ASSETS.fetch(request);
      // عامل المواقع يعيد index.html لأي مسار غير موجود: نمنع ذلك للملفات
      // الثابتة كي لا تصل حزمة JS بترميز HTML (سبب الصفحة البيضاء).
      if (asset.ok && /text\/html/i.test(asset.headers.get("content-type") || "")) {
        return notFoundAsset(url.pathname);
      }
      return asset;
    }

    return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    return harden(await route(request, env));
  },
};
