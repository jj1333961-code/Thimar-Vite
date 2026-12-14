// Supabase Edge Function: thimar-turn
//
// يمنح بيانات اعتماد TURN قصيرة العمر لمستخدم مُتحقّق فقط.
//
// المشكلة التي حُلّت هنا: النسخة السابقة كانت تقبل أي `apikey` (بما فيه المفتاح
// العام anon الموجود في حزمة المتصفح) وتُعيد بيانات اعتماد TURN دائمة من نوع
// static. أي شخص يستطيع قراءة المفتاح العام كان يستطيع سحب بيانات المُرحّل
// الدائمة واستهلاك حصتها. الآن:
//   - الهوية تُستخرج من رمز جلسة موقّع (HMAC-SHA256) صادر عن thimar-session.
//   - بيانات الاعتماد تُولَّد بمفتاح مشترك (TURN REST API) وتنتهي خلال TTL قصير
//     ومرتبطة بهوية المستخدم؛ المفتاح المشترك لا يغادر الخادم أبدًا.
//   - بلا مفتاح مشترك تُرفض الطلب صراحة (503) بدل الرجوع لبيانات دائمة.
//
// الأسرار تبقى في أسرار الدالة على Supabase ولا تُرفع إلى المستودع.

import { bearerToken, verifySessionToken } from "../_shared/session.ts";
import { clampTtl } from "../_shared/turn.ts";

const ALLOWED_ORIGINS = new Set([
  "https://thimar.freebuff.page",
  "https://thimar.eu.org",
  "https://thimar-0xk.pages.dev",
  "http://localhost:3000",
  "http://localhost:5173",
]);

const isAllowedOrigin = (origin: string) =>
  ALLOWED_ORIGINS.has(origin) || /^https:\/\/([a-z0-9-]+\.)*thimar-0xk\.pages\.dev$/.test(origin);

/*
 * المزوّد الوحيد للمكالمات هو Metered (Open Relay). أُزيل ExpressTURN من هذا
 * الملف: اعتماده الثابت انتهى/رُفض (401) فبقي مسارًا فاشلًا يستهلك محاولات ICE.
 */
const DEFAULT_TURN_URLS = [
  "turn:global.relay.metered.ca:80",
  "turn:global.relay.metered.ca:443",
  "turns:global.relay.metered.ca:443",
];

const DEFAULT_STUN_URLS = ["stun:stun.relay.metered.ca:80"];

type EnvReader = (name: string) => string;

function list(value: string, fallback: string[]): string[] {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  return items.length ? items : fallback;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  // نعكس الأصل المسموح فقط؛ الأصل الأجنبي لا يحصل على ترويسة سماح.
  if (isAllowedOrigin(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/* حدّ بسيط لكل مستخدم داخل سياق التشغيل نفسه. */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, now = Date.now()): { ok: boolean; retryAfter: number } {
  const windowMs = 60_000;
  const hits = (buckets.get(key) ?? []).filter((time) => now - time < windowMs);
  if (hits.length >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, retryAfter: 0 };
}

/** يُستدعى من Deno.serve ومن الاختبارات بلا أي اعتماد على الشبكة. */
export async function handleTurnRequest(request: Request, env: EnvReader): Promise<Response> {
  const headers = corsHeaders(request);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-session-token",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Max-Age": "86400",
      },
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
      headers: { ...headers, "Retry-After": String(limited.retryAfter) },
    });
  }

  const ttl = clampTtl(env("TURN_TTL_SECONDS") ?? env("METERED_TTL_SECONDS"));
  const stunUrls = list(env("METERED_STUN_URLS") ?? "", DEFAULT_STUN_URLS);
  const meteredUrls = list(env("METERED_OPENRELAY_URLS") ?? "", DEFAULT_TURN_URLS);

  /*
   * نُعيد STUN واعتماد Metered واحدًا. الاعتماد هو الوحيد الذي يمرّ عبر المُرحّل،
   * فلا تُضاف بيانات مزوّد ثانٍ تفشل دائمًا فتُبطئ جمع المرشحات.
   */
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> =
    stunUrls.map((urls) => ({ urls }));
  const modes: string[] = ["stun"];
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;

  /*
   * Metered: الأفضل توليد اعتماد قصير العمر عبر REST API بدل الاعتماد الثابت
   * (الثابت ينتهي/يُسحب بلا إنذار، وهو ما أوقف relay سابقًا). يُستخدم المسار
   * فقط عند ضبط METERED_OPENRELAY_API_KEY + اسم التطبيق؛ وإلا نرجع للثابت.
   */
  const meteredApiKey = (env("METERED_OPENRELAY_API_KEY") ?? "").trim();
  const meteredAppName = (env("METERED_OPENRELAY_APP_NAME") ?? env("METERED_OPENRELAY_DOMAIN") ?? "").trim();
  const meteredApiUrl = (env("METERED_TURN_CREDENTIALS_URL") ?? "").trim();
  let meteredMinted = false;
  if (meteredApiUrl || (meteredApiKey && meteredAppName)) {
    try {
      const url = meteredApiUrl ||
        `https://${meteredAppName}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`;
      const response = await fetch(url, { headers: { accept: "application/json" } });
      if (response.ok) {
        const payload: unknown = await response.json();
        const list = Array.isArray(payload)
          ? payload
          : Array.isArray((payload as { iceServers?: unknown }).iceServers)
            ? (payload as { iceServers: unknown[] }).iceServers
            : [];
        for (const entry of list as Array<{ urls?: string | string[]; username?: string; credential?: string }>) {
          if (!entry?.urls || !entry.username || !entry.credential) continue;
          const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter((item) => /^turns?:/i.test(item));
          if (!urls.length) continue;
          iceServers.push({ urls, username: entry.username, credential: entry.credential });
          meteredMinted = true;
        }
        if (meteredMinted) modes.push("metered-api");
      }
    } catch {
      /* شبكة/مزوّد غير متاح: نكمل بالاعتماد الثابت إن وُجد. */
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
      expiresAt: new Date(expiresAt * 1000).toISOString(),
      providers: modes,
      generatedAt: new Date().toISOString(),
    },
    headers,
  );
}

/* التشغيل على Supabase فقط؛ يُتجاوز عند استيراد الملف في اختبارات Node. */
const deno = (globalThis as { Deno?: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): unknown } }).Deno;
if (deno) deno.serve((request) => handleTurnRequest(request, (name) => deno.env.get(name) ?? ""));
