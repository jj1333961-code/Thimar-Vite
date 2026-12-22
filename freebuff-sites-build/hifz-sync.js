/*
 * المزامنة السحابية لنظام الحفظ (hifz) — عامل Cloudflare مع R2.
 *
 * الأمان:
 *  - لا توجد بيانات شخصية ولا حساب مطلوب: مفتاح المزامنة العشوائي (256 بت) يُنشأ على الجهاز
 *    ولا يُرسل إلا في ترويسة X-Hifz-Sync-Key عبر HTTPS. الخادم يحتفظ فقط ببصمة SHA-256 للمفتاح
 *    كمفتاح للتخزين، فلا يمكنه استرجاع المفتاح ولا قراءة نسخ جهاز آخر بلا المفتاح.
 *  - الحجم محدود (1.5MB)، JSON فقط، نسخة v2 صالحة، بلا رسائل محادثة.
 *  - تحكم في الوصول حسب الأصل + حد معدل لكل عنوان IP + منع التخزين المؤقت.
 *  - التخزين في R2 (env.FILES) تحت hifz-sync/v1/<sha256>.json مع رقم نسخة لمنع الكتابة فوق
 *    تحديث أحدث من جهاز آخر (409 → يدمج العميل ثم يعيد المحاولة).
 */

const MAX_BODY_BYTES = 1_500_000;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
const hits = new Map();

function allowedOrigin(origin) {
  return (
    /^https:\/\/([a-z0-9-]+\.)*(thimar-0xk\.pages\.dev|thimar\.freebuff\.page)$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.freebuff\.page$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.(freebuff\.site|agent37\.app)$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)
  );
}

function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  return allowedOrigin(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type, X-Hifz-Sync-Key",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        Vary: "Origin",
      }
    : {};
}

function reply(request, status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
    },
  });
}

function rateLimited(ip) {
  const now = Date.now();
  if (hits.size > 5000) {
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }
  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function validState(state) {
  return (
    state &&
    typeof state === "object" &&
    state.version === 2 &&
    Array.isArray(state.plans) &&
    Array.isArray(state.days) &&
    Array.isArray(state.attempts) &&
    state.ayat &&
    typeof state.ayat === "object" &&
    !Array.isArray(state.ayat)
  );
}

/** Point d'entrée: renvoie null si la requête n'est pas pour /api/hifz/sync. */
export async function handleHifzSync(request, env, url) {
  if (url.pathname !== "/api/hifz/sync") return null;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (!["GET", "POST", "DELETE"].includes(request.method)) {
    return reply(request, 405, { error: "METHOD_NOT_ALLOWED" });
  }
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigin(origin)) {
    return reply(request, 403, { error: "ORIGIN_NOT_ALLOWED" });
  }
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
  if (rateLimited(ip)) return reply(request, 429, { error: "TOO_MANY_REQUESTS" });

  const key = (request.headers.get("x-hifz-sync-key") || "").trim();
  if (!KEY_RE.test(key)) return reply(request, 400, { error: "INVALID_SYNC_KEY" });

  const bucket = env?.FILES;
  if (!bucket || typeof bucket.get !== "function" || typeof bucket.put !== "function") {
    return reply(request, 503, { error: "SYNC_NOT_CONFIGURED" });
  }

  const id = await sha256Hex(key);
  const objectKey = `hifz-sync/v1/${id}.json`;

  async function readDoc() {
    const object = await bucket.get(objectKey);
    if (!object) return null;
    try {
      const text = await object.text();
      const doc = JSON.parse(text);
      if (!doc || typeof doc !== "object" || typeof doc.version !== "number" || !validState(doc.state)) return null;
      return { version: doc.version, updatedAt: Number(doc.updatedAt) || 0, deviceId: String(doc.deviceId || ""), state: doc.state };
    } catch {
      return null;
    }
  }

  try {
    if (request.method === "GET") {
      const doc = await readDoc();
      if (!doc) return reply(request, 200, { exists: false, version: 0 });
      return reply(request, 200, { exists: true, version: doc.version, updatedAt: doc.updatedAt, state: doc.state });
    }

    if (request.method === "DELETE") {
      await bucket.delete(objectKey);
      return reply(request, 200, { ok: true });
    }

    // POST: رفع نسخة مدموجة مع تحقق من رقم النسخة (منع الكتابة فوق أحدث)
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return reply(request, 413, { error: "PAYLOAD_TOO_LARGE" });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return reply(request, 400, { error: "INVALID_JSON" });
    }
    if (!validState(body?.state)) return reply(request, 400, { error: "INVALID_STATE" });
    const baseVersion = Number.isInteger(body?.baseVersion) ? body.baseVersion : 0;
    const existing = await readDoc();
    const currentVersion = existing?.version ?? 0;
    if (baseVersion !== currentVersion) {
      return reply(request, 409, {
        error: "CONFLICT",
        exists: Boolean(existing),
        version: currentVersion,
        updatedAt: existing?.updatedAt ?? 0,
        state: existing?.state ?? null,
      });
    }
    const state = body.state;
    // لا نخزن رسائل المحادثة على الخادم (خصوصية + حجم أصغر).
    if (state.assistant && typeof state.assistant === "object") {
      state.assistant = { messages: [] };
    }
    const doc = {
      version: currentVersion + 1,
      updatedAt: Date.now(),
      deviceId: String(body?.deviceId || "").slice(0, 64),
      state,
    };
    const serialized = JSON.stringify(doc);
    if (serialized.length > MAX_BODY_BYTES) return reply(request, 413, { error: "PAYLOAD_TOO_LARGE" });
    await bucket.put(objectKey, serialized, { httpMetadata: { contentType: "application/json; charset=utf-8" } });
    return reply(request, 200, { ok: true, version: doc.version, updatedAt: doc.updatedAt });
  } catch {
    return reply(request, 500, { error: "SYNC_STORAGE_ERROR" });
  }
}
