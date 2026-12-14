// Supabase Edge Function: thimar-session
// Issues a short-lived signed session token after verifying credentials server-side.
// Secrets: SESSION_SIGNING_SECRET (HMAC key), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
//
// كل رمز يحمل معرّف جلسة (jti) مسجّلًا في public.thimar_sessions، فيمكن إبطاله
// فورًا عند تسجيل الخروج أو تغيير كلمة المرور أو حظر الحساب.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import bcrypt from "https://esm.sh/bcryptjs@2.4.3";

const TTL_SECONDS = (() => {
  const raw = Number(Deno.env.get("SESSION_TTL_SECONDS") ?? 3 * 60 * 60);
  if (!Number.isFinite(raw)) return 3 * 60 * 60;
  return Math.min(Math.max(Math.floor(raw), 900), 12 * 60 * 60);
})();

/** يُقبل التجديد بعد انتهاء الرمز ما دام التوقيع صحيحًا ولم تُبطَل الجلسة. */
const REFRESH_GRACE_SECONDS = 30 * 24 * 60 * 60;

/**
 * التجديد يدوّر الرمز (rotated). كان إبطال الرمز الأب فورًا يعني أن أي ردّ
 * تجديد يضيع في الشبكة — أو أي تبويب/جهاز يخسر سباق التدوير — يبقى عالقًا
 * برمز مُبطَل لا يمكن تجديده، فتظهر رسالة «انتهت صلاحية الجلسة» بلا سبب.
 * نسمح للأب المُدوَّر بالتجديد داخل هذه المهلة فقط، ثم يصبح مُبطَلًا نهائيًا.
 */
const ROTATED_REFRESH_GRACE_SECONDS = 60 * 60;

/*
 * حدّ محاولات الدخول: كانت الدالة تتحقق من كلمة المرور بلا أي حدّ، فيمكن
 * تجاوز حدّ قاعدة البيانات (10 محاولات/15 دقيقة) بنداء الدالة مباشرة بمفتاح
 * anon العام. العدّاد يُخزَّن في الجدول نفسه (thimar_auth_rate_limits) لأن
 * نسخ الدالة تعمل في عدة حالات تشغيل ولا يشترك بينها أي ذاكرة، فيبقى الحدّ
 * واحدًا للطريقين: الدالة و`thimar_api_login`.
 */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

async function loginIsLimited(
  supabase: ReturnType<typeof createClient>,
  key: string,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("thimar_rate_hit", {
      p_key: key,
      p_limit: LOGIN_MAX_FAILURES,
    });
    if (error) return false;
    return data === false;
  } catch {
    return false;
  }
}

async function noteLoginFailure(supabase: ReturnType<typeof createClient>, key: string): Promise<void> {
  try {
    await supabase.rpc("thimar_rate_fail", { p_key: key });
  } catch {
    /* أفضل جهد: تعذّر العدّ لا يمنع الردّ الصحيح */
  }
}

async function clearLoginFailures(supabase: ReturnType<typeof createClient>, key: string): Promise<void> {
  try {
    await supabase.from("thimar_auth_rate_limits").delete().eq("key", key);
  } catch {
    /* ignore */
  }
}

const SESSION_ALLOWED_ORIGINS = new Set([
  "https://thimar.freebuff.page",
  "https://thimar.eu.org",
  "https://thimar-0xk.pages.dev",
  "http://localhost:3000",
  "http://localhost:5173",
]);

/* معاينات Cloudflare Pages الخاصة بالمشروع فقط، لا أي أصل أجنبي. */
const isAllowedSessionOrigin = (origin: string) =>
  SESSION_ALLOWED_ORIGINS.has(origin) || /^https:\/\/([a-z0-9-]+\.)*thimar-0xk\.pages\.dev$/.test(origin);

const corsHeaders = (origin: string) => {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-session-token",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    Vary: "Origin",
  };
  /* لا نعكس أي أصل: الأصل غير المعروف لا يحصل على سماح CORS. */
  if (isAllowedSessionOrigin(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
};

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlStr(str: string): string {
  return b64url(new TextEncoder().encode(str));
}

function b64urlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSign(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

/**
 * السر المستقل فقط. لا رجوع إلى مفتاح الخدمة عند غيابه: بلا سر مُعدّ
 * ترفض الدالة إصدار أي جلسة (فشل مُغلق) بدل الاعتماد على مفتاح آخر.
 */
function sessionSigningKey(): string {
  return (Deno.env.get("SESSION_SIGNING_SECRET") ?? "").trim();
}

function sha256Hex(input: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)).then((buf) =>
    [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""),
  );
}

type SessionClaims = { sub: string; jti: string; exp: number; iat: number };

/** يتحقق من التوقيع فقط (بلا فحص الانتهاء) ويعيد الحِمل أو null. */
async function readToken(token: string, secret: string): Promise<SessionClaims | null> {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;
  let parsedHeader: { alg?: string };
  let parsedPayload: { sub?: unknown; exp?: unknown; iat?: unknown; scope?: unknown; jti?: unknown };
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
  let provided: Uint8Array;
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

/**
 * يتحقق من كلمة المرور بالخوارزمية المسجّلة للحساب.
 * الحسابات الحديثة تستخدم bcrypt، والقديمة sha256(salt:password) قبل ترقيتها.
 * هذا الخطأ كان يمنع إصدار رمز المكالمات بعد نجاح تسجيل الدخول.
 */
async function verifyPassword(
  password: string,
  hash: string,
  salt: string,
  algo: string,
): Promise<boolean> {
  const stored = String(hash ?? "");
  if (!stored) return false;
  if (algo === "bcrypt" || stored.startsWith("$2")) {
    try {
      return await bcrypt.compare(password, stored);
    } catch {
      return false;
    }
  }
  return (await sha256Hex(`${salt}:${password}`)) === stored;
}

async function issueToken(secret: string, sub: string, jti: string, ttl: number) {
  const now = Math.floor(Date.now() / 1000);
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
      // لا نُصدر جلسات بلا سر مستقل، ولا نرجع إلى مفتاح الخدمة أبدًا.
      return new Response(JSON.stringify({ error: "SERVER_MISCONFIGURED" }), { status: 503, headers });
    }
    const supabase = createClient(supabaseUrl, serviceKey);

    const body = await request.json().catch(() => ({}));
    const action = String(body.action ?? "login").toLowerCase();
    /* البوابة تستهلك Authorization لمفتاح Supabase، لذا يُرسل رمز الجلسة
       في ترويسة مستقلة عند الخروج/التجديد (مع دعم Authorization للاختبارات). */
    const authHeader = request.headers.get("Authorization") ?? "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const bearer = (request.headers.get("X-Session-Token") ?? "").trim() || (bearerMatch ? bearerMatch[1].trim() : "");

    if (action === "logout") {
      const claims = await readToken(bearer, signingSecret);
      if (!claims) return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      const { error } = await supabase
        .from("thimar_sessions")
        .update({ revoked_at: new Date().toISOString(), revoked_reason: "logout" })
        .eq("id", claims.jti)
        .eq("account_id", claims.sub)
        .is("revoked_at", null);
      if (error) return new Response(JSON.stringify({ error: "LOGOUT_FAILED" }), { status: 500, headers });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    if (action === "device") {
      /*
       * استعادة جلسة المكالمات لجهاز سبق أن أثبت كلمة المرور.
       *
       * المشكلة في الإنتاج: الحساب يُستعاد من الذاكرة المحلية بعد إغلاق
       * التطبيق، لكن رمز جلسة المكالمات لا يُستعاد (أو يكون صادرًا بمفتاح
       * قديم)، فترفع thimar-calls الخطأ SESSION_REQUIRED وتظهر رسالة
       * «تعذّر تجهيز جلسة المكالمة على هذا الجهاز» رغم أن الاتصال سليم.
       *
       * هذا المسار لا يقبل معرّفًا مجردًا: يتحقق من السر عالي العشوائية
       * المخزّن كبصمة bcrypt، ويرفض المنتهي/المُبطَل، ثم يصدر رمزًا قصيرًا.
       */
      const accountId = String(body.accountId ?? "").trim();
      const deviceId = String(body.deviceId ?? "").trim();
      const deviceSecret = String(body.deviceSecret ?? "").trim();
      if (!accountId || !deviceId || !deviceSecret || accountId.length > 80 || deviceId.length > 200) {
        return new Response(JSON.stringify({ error: "INVALID_DEVICE_CREDENTIALS" }), { status: 400, headers });
      }
      const { data: authorization, error: authError } = await supabase
        .from("thimar_device_authorizations")
        .select("account_id,device_id,secret_hash,expires_at,revoked_at")
        .eq("account_id", accountId)
        .eq("device_id", deviceId)
        .maybeSingle();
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
      const { data: account } = await supabase
        .from("thimar_accounts")
        .select("id,status,banned")
        .eq("id", accountId)
        .maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti = crypto.randomUUID();
      const issued = await issueToken(signingSecret, account.id, jti, TTL_SECONDS);
      const { error: insErr } = await supabase.from("thimar_sessions").insert({
        id: jti,
        account_id: account.id,
        expires_at: new Date(issued.exp * 1000).toISOString(),
      });
      if (insErr) {
        return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      }
      await supabase
        .from("thimar_device_authorizations")
        .update({ last_used_at: new Date().toISOString() })
        .eq("account_id", account.id)
        .eq("device_id", deviceId);
      return new Response(
        JSON.stringify({ token: issued.token, accountId: account.id, expiresAt: issued.exp, ttl: TTL_SECONDS }),
        { status: 200, headers },
      );
    }

    if (action === "exchange") {
      /* تبديل جلسة الـAPI الموقّعة (ts_…) برمز مكالمات HMAC.
         يجعل المكالمات تعمل بعد إعادة فتح التطبيق دون كلمة المرور،
         ويعالج الحسابات التي رُقّيت كلمة مرورها إلى bcrypt. */
      const apiToken = String(body.apiToken ?? "").trim();
      if (!/^ts_[a-f0-9]{64}$/i.test(apiToken)) {
        return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      }
      const { data: apiSession } = await supabase
        .from("thimar_api_sessions")
        .select("account_id,expires_at,revoked_at")
        .eq("token_hash", await sha256Hex(apiToken))
        .maybeSingle();
      if (
        !apiSession ||
        apiSession.revoked_at ||
        new Date(apiSession.expires_at).getTime() <= Date.now()
      ) {
        return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), { status: 401, headers });
      }
      const { data: account } = await supabase
        .from("thimar_accounts")
        .select("id,status,banned")
        .eq("id", apiSession.account_id)
        .maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti = crypto.randomUUID();
      const issued = await issueToken(signingSecret, account.id, jti, TTL_SECONDS);
      const { error: insErr } = await supabase.from("thimar_sessions").insert({
        id: jti,
        account_id: account.id,
        expires_at: new Date(issued.exp * 1000).toISOString(),
      });
      if (insErr) {
        return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      }
      return new Response(
        JSON.stringify({ token: issued.token, accountId: account.id, expiresAt: issued.exp, ttl: TTL_SECONDS }),
        { status: 200, headers },
      );
    }

    if (action === "refresh") {
      const claims = await readToken(bearer, signingSecret);
      if (!claims) return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
      const { data: row } = await supabase
        .from("thimar_sessions")
        .select("id,account_id,expires_at,revoked_at,revoked_reason")
        .eq("id", claims.jti)
        .maybeSingle();
      if (!row || row.account_id !== claims.sub) {
        return new Response(JSON.stringify({ error: "SESSION_REVOKED" }), { status: 401, headers });
      }
      const revokedAtMs = row.revoked_at ? Date.parse(String(row.revoked_at)) : 0;
      const rotatedRecently =
        Boolean(row.revoked_at) &&
        String(row.revoked_reason ?? "") === "rotated" &&
        Number.isFinite(revokedAtMs) &&
        Date.now() - revokedAtMs < ROTATED_REFRESH_GRACE_SECONDS * 1000;
      if (row.revoked_at && !rotatedRecently) {
        return new Response(JSON.stringify({ error: "SESSION_REVOKED" }), { status: 401, headers });
      }
      const graceEnds = new Date(row.expires_at).getTime() / 1000 + REFRESH_GRACE_SECONDS;
      if (graceEnds < Date.now() / 1000) {
        return new Response(JSON.stringify({ error: "SESSION_EXPIRED" }), { status: 401, headers });
      }
      const { data: account } = await supabase
        .from("thimar_accounts")
        .select("id,status,banned")
        .eq("id", claims.sub)
        .maybeSingle();
      if (!account || account.banned || account.status !== "active") {
        return new Response(JSON.stringify({ error: "ACCOUNT_NOT_ACTIVE" }), { status: 403, headers });
      }
      const jti = crypto.randomUUID();
      const issued = await issueToken(signingSecret, claims.sub, jti, TTL_SECONDS);
      const { error: insErr } = await supabase.from("thimar_sessions").insert({
        id: jti,
        account_id: claims.sub,
        expires_at: new Date(issued.exp * 1000).toISOString(),
        rotated_from: claims.jti,
      });
      if (insErr) return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
      await supabase
        .from("thimar_sessions")
        .update({ revoked_at: new Date().toISOString(), revoked_reason: "rotated" })
        .eq("id", claims.jti)
        .is("revoked_at", null);
      return new Response(
        JSON.stringify({ token: issued.token, accountId: claims.sub, expiresAt: issued.exp }),
        { status: 200, headers },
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
        JSON.stringify({ error: "TOO_MANY_ATTEMPTS", retryAfter: Math.floor(LOGIN_WINDOW_MS / 1000) }),
        { status: 429, headers: { ...headers, "Retry-After": String(Math.floor(LOGIN_WINDOW_MS / 1000)) } },
      );
    }

    const { data: row, error } = await supabase
      .from("thimar_accounts")
      .select("id,username,password_hash,password_salt,password_algo,status,banned")
      .eq("username", username)
      .maybeSingle();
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
    if (!hash || !(await verifyPassword(password, hash, salt, algo))) {
      await noteLoginFailure(supabase, loginKey);
      return new Response(JSON.stringify({ error: "INVALID_CREDENTIALS" }), { status: 401, headers });
    }
    await clearLoginFailures(supabase, loginKey);

    const jti = crypto.randomUUID();
    const issued = await issueToken(signingSecret, row.id, jti, TTL_SECONDS);
    const { error: insErr } = await supabase.from("thimar_sessions").insert({
      id: jti,
      account_id: row.id,
      expires_at: new Date(issued.exp * 1000).toISOString(),
    });
    if (insErr) {
      return new Response(JSON.stringify({ error: "SESSION_STORE_FAILED" }), { status: 500, headers });
    }

    return new Response(
      JSON.stringify({ token: issued.token, accountId: row.id, expiresAt: issued.exp, ttl: TTL_SECONDS }),
      { status: 200, headers },
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "SERVER_ERROR" }), {
      status: 500,
      headers,
    });
  }
});
