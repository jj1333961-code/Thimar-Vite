import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { notifyIncomingCall } from "../_shared/callPush.ts";

/*
 * هوية المتصل لا تُقرأ من جسم الطلب: تُستخرج من رمز جلسة موقّع (HMAC-SHA256)
 * يُصدره الخادم في thimar-session بعد التحقق من كلمة المرور.
 *
 * السر SESSION_SIGNING_SECRET إلزامي: بغيابه تُرفض الطلبات (فشل مُغلق) ولا
 * يُشتق مفتاح من مفتاح الخدمة ولا يُقرأ callerId من العميل في أي حال.
 *
 * كل جلسة مسجّلة في public.thimar_sessions، فيُبطلها تسجيل الخروج أو تغيير
 * كلمة المرور أو حظر الحساب فورًا حتى لو بقي الرمز صالح التوقيع.
 */

const textEncoder = new TextEncoder();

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
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, textEncoder.encode(message)));
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * مفتاح توقيع الجلسة: SESSION_SIGNING_SECRET فقط. لا اشتقاق من مفتاح الخدمة
 * ولا رجوع إليه عند غياب السر — تُرفض الطلبات بفشل مُغلق بدل قبول رمز بمفتاح آخر.
 */
function sessionSigningKey(): string {
  return (Deno.env.get("SESSION_SIGNING_SECRET") ?? "").trim();
}

type SessionClaims = { sub: string; jti: string; exp: number };

/** يتحقق من رمز الجلسة ويعيد حمله، أو null إن كان التوقيع غير صالح. */
async function verifySessionToken(token: string, secret: string): Promise<SessionClaims | null> {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;
  let parsedHeader: { alg?: string };
  let parsedPayload: { sub?: unknown; exp?: unknown; scope?: unknown };
  try {
    parsedHeader = JSON.parse(new TextDecoder().decode(b64urlToBytes(header)));
    parsedPayload = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
  } catch {
    return null;
  }
  if (parsedHeader.alg !== "HS256") return null;
  if (parsedPayload.scope !== "session") return null;
  const expected = await hmacSign(secret, `${header}.${payload}`);
  let provided: Uint8Array;
  try {
    provided = b64urlToBytes(signature);
  } catch {
    return null;
  }
  if (!bytesEqual(expected, provided)) return null;
  const exp = Number(parsedPayload.exp);
  const sub = typeof parsedPayload.sub === "string" ? parsedPayload.sub.trim() : "";
  const jti = typeof parsedPayload.jti === "string" ? parsedPayload.jti.trim() : "";
  if (!Number.isFinite(exp) || !sub || !jti) return null;
  return { sub, jti, exp };
}

/**
 * الجلسة صالحة إن كانت مسجّلة، غير منتهية، وغير مُبطلة.
 *
 * رمز دوّره التجديد (revoked_reason = "rotated") يبقى صالحًا حتى انتهاء عمره
 * الأصلي: التدوير ليس إبطالًا، ومعاملته كإبطال كانت تُفشل مكالمة جهاز تأخر
 * رمزه لحظة عن التجديد فتُظهر رسالة انتهاء الجلسة رغم أن الحساب نشط.
 */
async function sessionIsLive(
  supabase: ReturnType<typeof createClient>,
  claims: SessionClaims,
): Promise<boolean> {
  if (claims.exp * 1000 <= Date.now()) return false;
  const { data: row, error } = await supabase
    .from("thimar_sessions")
    .select("account_id,expires_at,revoked_at,revoked_reason")
    .eq("id", claims.jti)
    .maybeSingle();
  if (error || !row) return false;
  if (row.account_id !== claims.sub) return false;
  if (row.revoked_at && String(row.revoked_reason ?? "") !== "rotated") return false;
  return new Date(row.expires_at).getTime() > Date.now();
}

Deno.serve(async (request) => {
  /*
   * CORS مقيد بالأصل الرسمي فقط. كان `*` يسمح لأي موقع بقراءة ردود دالة
   * المكالمات بجلسة المستخدم إن استطاع إرسال الترويسة، ويخالف مبدأ الأصل نفسه.
   */
  const allowedOrigins = new Set([
    "https://thimar.freebuff.page",
    "https://thimar.freebuff.page:443",
    "https://thimar.eu.org",
    "https://thimar-0xk.pages.dev",
    "http://localhost:3000",
    "http://localhost:5173",
  ]);
  /* نسمح أيضًا بمعاينات Cloudflare Pages الخاصة بالمشروع فقط. */
  const isAllowedOrigin = (origin: string) =>
    allowedOrigins.has(origin) || /^https:\/\/([a-z0-9-]+\.)*thimar-0xk\.pages\.dev$/.test(origin);
  const requestOrigin = request.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version, x-session-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (isAllowedOrigin(requestOrigin)) headers["Access-Control-Allow-Origin"] = requestOrigin;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);
    const body = await request.json().catch(() => ({}));
    const action = String(body.action ?? "");

    /* ---------- الهوية: من الرمز الموقّع فقط ---------- */
    const signingSecret = sessionSigningKey();
    if (!signingSecret) {
      /* بلا سر مستقل لا يمكن التحقق من أي هوية: فشل مُغلق، لا رجوع لمفتاح الخدمة. */
      return new Response(JSON.stringify({ error: "SERVER_MISCONFIGURED" }), { status: 503, headers });
    }
    const fromSessionHeader = (request.headers.get("X-Session-Token") ?? "").trim();
    const authHeader = request.headers.get("Authorization") ?? "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const bearerCandidate = bearerMatch ? bearerMatch[1].trim() : "";
    /* نفضّل X-Session-Token (رمز جلسة مخصص) ونتجنّب اعتبار مفتاح anon JWT. */
    const bearer = fromSessionHeader || (bearerCandidate.split(".").length === 3 ? bearerCandidate : "");
    if (!bearer) return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), { status: 401, headers });

    const claims = await verifySessionToken(bearer, signingSecret);
    if (!claims) return new Response(JSON.stringify({ error: "INVALID_SESSION" }), { status: 401, headers });
    if (claims.exp * 1000 <= Date.now()) {
      return new Response(JSON.stringify({ error: "SESSION_EXPIRED" }), { status: 401, headers });
    }
    if (!(await sessionIsLive(supabase, claims))) {
      return new Response(JSON.stringify({ error: "SESSION_REVOKED" }), { status: 401, headers });
    }
    const callerId = claims.sub;

    if (action === "create") {
      const calleeId = String(body.calleeId ?? "").trim();
      const mode = body.mode === "video" ? "video" : "audio";
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(calleeId) || calleeId === callerId) {
        return new Response(JSON.stringify({ error: "INVALID_PARTICIPANTS" }), { status: 400, headers });
      }
      /* الطرفان يجب أن يكونا حسابين قائمين ونشطَين — لا اتصال بحساب محظور أو وهمي. */
      const { data: participants } = await supabase
        .from("thimar_accounts")
        .select("id,status,banned,full_name")
        .in("id", [callerId, calleeId]);
      const accountOk = (id: string) => {
        const row = (participants ?? []).find((item) => item.id === id);
        return !!row && !row.banned && row.status !== "pending" && row.status !== "rejected";
      };
      if (!accountOk(callerId)) {
        return new Response(JSON.stringify({ error: "CALLER_NOT_ACTIVE" }), { status: 403, headers });
      }
      if (!accountOk(calleeId)) {
        return new Response(JSON.stringify({ error: "CALLEE_UNAVAILABLE" }), { status: 404, headers });
      }
      const ACTIVE = ["initiated", "ringing", "accepted", "connecting", "connected"];
      const now = new Date().toISOString();
      // المكالمة الرنّانة التي انتهت مهلتها كانت تبقى "نشطة" للأبد فيمنع صاحبها من
      // الاتصال مرة أخرى. نُقفلها هنا قبل فحص الانشغال (نفس ما يفعله accept).
      await supabase
        .from("thimar_calls")
        .update({ state: "missed", ended_at: now, end_reason: "expired", updated_at: now })
        .in("state", ["initiated", "ringing"])
        .lt("expires_at", now);
      // المكالمة المتصلة تبقى نشطة مهما مرّ وقت؛ الرنّانة تُحسب نشطة فقط قبل انتهاء مهلتها.
      const isLive = (row: { state: string; expires_at: string }) =>
        ["accepted", "connecting", "connected"].includes(row.state) ||
        new Date(row.expires_at).getTime() > Date.now();
      const { data: callerRows } = await supabase
        .from("thimar_calls")
        .select("id,state,expires_at")
        .eq("caller_id", callerId)
        .in("state", ACTIVE)
        .order("created_at", { ascending: false })
        .limit(5);
      const callerActive = (callerRows ?? []).filter(isLive);
      if (callerActive.length) {
        return new Response(JSON.stringify({ error: "CALLER_BUSY", callId: callerActive[0].id }), { status: 409, headers });
      }
      const { data: calleeRows } = await supabase
        .from("thimar_calls")
        .select("id,state,expires_at")
        .eq("callee_id", calleeId)
        .in("state", ACTIVE)
        .order("created_at", { ascending: false })
        .limit(5);
      const calleeActive = (calleeRows ?? []).filter(isLive);
      if (calleeActive.length) {
        return new Response(JSON.stringify({ error: "CALLEE_BUSY" }), { status: 409, headers });
      }

      /* ---------- تحديد معدّل الإنشاء: يمنع الإزعاج وتكرار الرنات ---------- */
      const since = (ms: number) => new Date(Date.now() - ms).toISOString();
      const tooMany = (error: string, retryAfterSec: number) =>
        new Response(JSON.stringify({ error, retryAfterSec }), {
          status: 429,
          headers: { ...headers, "Retry-After": String(retryAfterSec) },
        });
      const countAll = async (build: (query: any) => any) => {
        const query = build(supabase.from("thimar_calls").select("id", { count: "exact", head: true }));
        const { count, error } = await query;
        if (error) return 0;
        return Number(count ?? 0);
      };
      // 1) فاصل أدنى بين مكالمتين من نفس المستخدم (٨ ثوانٍ).
      const lastGap = await countAll((q) => q.eq("caller_id", callerId).gte("created_at", since(8 * 1000)));
      if (lastGap > 0) return tooMany("RATE_LIMITED", 8);
      // 2) سقف إنشاء لكل مستخدم: ٨ مكالمات في ٥ دقائق.
      const callerBurst = await countAll((q) => q.eq("caller_id", callerId).gte("created_at", since(5 * 60 * 1000)));
      if (callerBurst >= 8) return tooMany("RATE_LIMITED", 120);
      // 3) سقف لكل مستقبل من نفس المتصل: ٤ محاولات في ٣٠ دقيقة (منع الإزعاج).
      const toSameCallee = await countAll((q) =>
        q.eq("caller_id", callerId).eq("callee_id", calleeId).gte("created_at", since(30 * 60 * 1000)),
      );
      if (toSameCallee >= 4) return tooMany("TOO_MANY_REQUESTS_TO_USER", 300);
      // 4) سقف مكالمات واردة لكل مستقبل: ١٠ في ١٠ دقائق من أي متصل.
      const calleeBurst = await countAll((q) => q.eq("callee_id", calleeId).gte("created_at", since(10 * 60 * 1000)));
      if (calleeBurst >= 10) return tooMany("CALLEE_RATE_LIMITED", 120);

      const timeoutSec = Math.min(Math.max(Number(body.timeoutSec ?? 60), 15), 120);
      const expiresAt = new Date(Date.now() + timeoutSec * 1000).toISOString();
      const { data: inserted, error } = await supabase
        .from("thimar_calls")
        .insert({ caller_id: callerId, callee_id: calleeId, mode, state: "ringing", expires_at: expiresAt })
        .select("id, expires_at")
        .single();
      if (error || !inserted) {
        return new Response(JSON.stringify({ error: error?.message ?? "INSERT_FAILED" }), { status: 500, headers });
      }
      /*
       * إشعار الرنين لجهاز المستقبِل: بدونه لا يعلم التطبيق المغلق أو في
       * الخلفية أن هناك مكالمة (Realtime لا يحتفظ بالرسائل ولا يصل إليه وهو
       * نائم). الإرسال أفضل-جهد بمهلة قصيرة: تعذّره لا يُلغي مكالمة قائمة.
       */
      const callerName = String(
        (participants ?? []).find((item) => item.id === callerId)?.full_name ?? "",
      );
      await notifyIncomingCall({
        supabaseUrl,
        secret: (Deno.env.get("THIMAR_PUSH_SECRET") ?? "").trim(),
        calleeId,
        callId: String(inserted.id),
        callerName,
        mode,
      });
      return new Response(
        JSON.stringify({ callId: inserted.id, expiresAt: inserted.expires_at, state: "ringing" }),
        { status: 200, headers },
      );
    }

    /**
     * مكالمة رنين قائمة لهذا المستخدم (المستقبِل).
     *
     * Supabase Realtime يبثّ الدعوة مرة واحدة ولا يحتفظ بها، وسياسات RLS على
     * جدول thimar_calls تمنع عميل المتصفح (anon) من قراءته. لذلك نُعيد للمستقبِل
     * أحدث مكالمة رنين لم ينتهِ وقتها، ليكتمل مسار الاستقبال حتى لو ضاعت الدعوة.
     */
    if (action === "pending") {
      const nowIso = new Date().toISOString();
      const { data: rows, error } = await supabase
        .from("thimar_calls")
        .select("id,mode,caller_id,state,expires_at,created_at")
        .eq("callee_id", callerId)
        .in("state", ["initiated", "ringing"])
        .gt("expires_at", nowIso)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500, headers });
      const row = (rows ?? [])[0];
      if (!row) return new Response(JSON.stringify({ call: null }), { status: 200, headers });
      const { data: callerRow } = await supabase
        .from("thimar_accounts")
        .select("full_name")
        .eq("id", row.caller_id)
        .maybeSingle();
      return new Response(
        JSON.stringify({
          call: {
            callId: row.id,
            from: row.caller_id,
            fromName: callerRow?.full_name ?? "",
            mode: row.mode,
            state: row.state,
            expiresAt: row.expires_at,
          },
        }),
        { status: 200, headers },
      );
    }

    const callId = String(body.callId ?? "").trim();
    if (!/^[0-9a-fA-F-]{36}$/.test(callId)) {
      return new Response(JSON.stringify({ error: "MISSING_CALL_ID" }), { status: 400, headers });
    }

    const { data: call, error: fetchErr } = await supabase
      .from("thimar_calls")
      .select("*")
      .eq("id", callId)
      .maybeSingle();
    if (fetchErr || !call) return new Response(JSON.stringify({ error: "CALL_NOT_FOUND" }), { status: 404, headers });

    const isCaller = call.caller_id === callerId;
    const isCallee = call.callee_id === callerId;
    if (!isCaller && !isCallee) return new Response(JSON.stringify({ error: "FORBIDDEN" }), { status: 403, headers });

    const TERMINAL = ["rejected", "cancelled", "busy", "unavailable", "missed", "ended", "failed"];
    const expired = new Date(call.expires_at).getTime() < Date.now() && !TERMINAL.includes(call.state);

    if (action === "accept") {
      if (!isCallee) return new Response(JSON.stringify({ error: "NOT_CALLEE" }), { status: 403, headers });
      if (expired) {
        await supabase
          .from("thimar_calls")
          .update({ state: "missed", ended_at: new Date().toISOString(), end_reason: "expired" })
          .eq("id", callId);
        return new Response(JSON.stringify({ error: "EXPIRED" }), { status: 409, headers });
      }
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ error: "ALREADY_ENDED", state: call.state }), { status: 409, headers });
      }
      const { data: updated, error: upErr } = await supabase
        .from("thimar_calls")
        .update({ state: "accepted", answered_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", callId)
        .eq("callee_id", callerId)
        .in("state", ["initiated", "ringing"])
        .select("id, state")
        .maybeSingle();
      if (upErr) return new Response(JSON.stringify({ error: upErr.message }), { status: 500, headers });
      if (!updated) {
        return new Response(JSON.stringify({ error: "DUPLICATE_OR_INVALID_ACCEPT" }), { status: 409, headers });
      }
      return new Response(JSON.stringify({ callId, state: "accepted" }), { status: 200, headers });
    }

    if (action === "reject") {
      if (!isCallee) return new Response(JSON.stringify({ error: "NOT_CALLEE" }), { status: 403, headers });
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ callId, state: call.state }), { status: 200, headers });
      }
      await supabase
        .from("thimar_calls")
        .update({
          state: "rejected",
          ended_at: new Date().toISOString(),
          end_reason: "rejected",
          updated_at: new Date().toISOString(),
        })
        .eq("id", callId);
      return new Response(JSON.stringify({ callId, state: "rejected" }), { status: 200, headers });
    }

    if (action === "cancel") {
      if (!isCaller) return new Response(JSON.stringify({ error: "NOT_CALLER" }), { status: 403, headers });
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ callId, state: call.state }), { status: 200, headers });
      }
      await supabase
        .from("thimar_calls")
        .update({
          state: "cancelled",
          ended_at: new Date().toISOString(),
          end_reason: "cancelled",
          updated_at: new Date().toISOString(),
        })
        .eq("id", callId);
      return new Response(JSON.stringify({ callId, state: "cancelled" }), { status: 200, headers });
    }

    if (action === "missed" || action === "timeout") {
      if (!isCaller && !isCallee) return new Response(JSON.stringify({ error: "FORBIDDEN" }), { status: 403, headers });
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ callId, state: call.state }), { status: 200, headers });
      }
      await supabase
        .from("thimar_calls")
        .update({
          state: "missed",
          ended_at: new Date().toISOString(),
          end_reason: "missed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", callId);
      return new Response(JSON.stringify({ callId, state: "missed" }), { status: 200, headers });
    }

    if (action === "end" || action === "hangup") {
      if (!isCaller && !isCallee) return new Response(JSON.stringify({ error: "FORBIDDEN" }), { status: 403, headers });
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ callId, state: call.state }), { status: 200, headers });
      }
      const reason = String(body.reason ?? "ended").slice(0, 80);
      await supabase
        .from("thimar_calls")
        .update({
          state: "ended",
          ended_at: new Date().toISOString(),
          end_reason: reason,
          updated_at: new Date().toISOString(),
        })
        .eq("id", callId);
      return new Response(JSON.stringify({ callId, state: "ended" }), { status: 200, headers });
    }

    if (action === "failed") {
      if (!isCaller && !isCallee) return new Response(JSON.stringify({ error: "FORBIDDEN" }), { status: 403, headers });
      if (TERMINAL.includes(call.state)) {
        return new Response(JSON.stringify({ callId, state: call.state }), { status: 200, headers });
      }
      const reason = String(body.reason ?? "failed").slice(0, 80);
      await supabase
        .from("thimar_calls")
        .update({
          state: "failed",
          ended_at: new Date().toISOString(),
          end_reason: reason,
          updated_at: new Date().toISOString(),
        })
        .eq("id", callId);
      return new Response(JSON.stringify({ callId, state: "failed" }), { status: 200, headers });
    }

    if (action === "get") return new Response(JSON.stringify({ call }), { status: 200, headers });

    return new Response(JSON.stringify({ error: "UNKNOWN_ACTION" }), { status: 400, headers });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers });
  }
});
