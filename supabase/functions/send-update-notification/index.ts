// Supabase Edge Function: إرسال إشعار "تحديث جديد" عبر FCM HTTP v1
// مرة واحدة لكل إصدار (idempotent by versionCode). Requires secrets:
//   FCM_SERVICE_ACCOUNT, THIMAR_PUSH_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional metadata source can be passed in body.metadataUrl.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

const ALLOWED_ORIGINS = new Set([
  "https://thimar.freebuff.page",
  "https://site-a02c574077ed41d78e9450f109cacfd2.freebuff.page",
]);

const encoder = new TextEncoder();
let cached: { token: string; expiresAt: number } | null = null;

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = atob(body);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.expiresAt > now + 60) return cached.token;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(account.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${b64url(new Uint8Array(signature))}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) throw new Error(`token ${response.status}`);
  const data = await response.json();
  cached = { token: data.access_token, expiresAt: now + Number(data.expires_in ?? 3600) };
  return cached.token;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://thimar.freebuff.page",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function json(status: number, payload: unknown, headers: Record<string, string>) {
  return new Response(JSON.stringify(payload), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

function authorized(request: Request): boolean {
  const expected = (Deno.env.get("THIMAR_PUSH_SECRET") ?? "").trim();
  if (!expected) return false;
  /* السر يُرسل في X-Push-Secret كي تمرّ البوابة عبر Authorization (مفتاح anon).
   * ندعم Authorization Bearer كمسار توافق للطلبات القديمة. */
  const direct = (request.headers.get("X-Push-Secret") ?? "").trim();
  const header = request.headers.get("Authorization") ?? "";
  const authToken = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  /* لا يُقبل أي JWT من العميل: دوره في الحمولة قابل للتزوير بلا تحقق توقيع. */
  const token = direct || authToken;
  if (!token || token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i += 1) diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/**
 * رمز حملة التحديث المخصّص لـCI: قيمة عشوائية لا تُخزَّن إلا كـSHA-256 في
 * `thimar_push_config.update_token_hash`، وتصل من GitHub في ترويسة Authorization
 * (Bearer). لا يحتاج إلى معرفة أو تدوير السر المشترك، فلا يتأثر إرسال المكالمات
 * ولا مسار الموقع.
 */
async function updateTokenAuthorized(request: Request, supabase: any): Promise<boolean> {
  const header = request.headers.get("Authorization") ?? "";
  const provided = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  try {
    const { data } = await supabase
      .from("thimar_push_config")
      .select("update_token_hash")
      .eq("id", true)
      .maybeSingle();
    const expected = String(data?.update_token_hash ?? "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expected)) return false;
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(provided)))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    if (digest.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < digest.length; i += 1) diff |= digest.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SendResult = {
  ok: boolean;
  invalid: boolean;
  attempts: number;
  status: number;
  errorCode: string;
  errorMessage: string;
  messageId: string;
};

async function sendOne(endpoint: string, bearer: string, token: string, payload: unknown, maxAttempts = 3): Promise<SendResult> {
  let attempt = 0;
  let lastStatus = 0;
  let lastErrorCode = "";
  let lastErrorMessage = "";
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.ok) {
        let messageId = "";
        try {
          const data = await response.json();
          messageId = String(data?.name ?? "");
        } catch { /* ignore body parse errors */ }
        return { ok: true, invalid: false, attempts: attempt, status: response.status, errorCode: "", errorMessage: "", messageId };
      }
      lastStatus = response.status;
      const text = await response.text().catch(() => "");
      let errorCode = "";
      let errorMessage = text.slice(0, 240);
      try {
        const parsed = JSON.parse(text);
        const err = parsed?.error ?? {};
        errorCode = String(err?.status ?? err?.details?.[0]?.errorCode ?? "");
        errorMessage = String(err?.message ?? errorMessage).slice(0, 240);
      } catch { /* keep raw text */ }
      // Only a dead/invalid registration token is removed from the database.
      // Other 400 errors can be payload/configuration bugs, so keep the token.
      const tokenInvalid = response.status === 404
        || errorCode === "UNREGISTERED"
        || errorCode === "SENDER_ID_MISMATCH"
        || (errorCode === "INVALID_ARGUMENT" && /registration token|token/i.test(errorMessage));
      if (tokenInvalid) {
        return { ok: false, invalid: true, attempts: attempt, status: response.status, errorCode: errorCode || "INVALID_TOKEN", errorMessage, messageId: "" };
      }
      // Rate limit / server error: retry with backoff.
      if (response.status === 429 || response.status >= 500) {
        lastErrorCode = errorCode || `HTTP_${response.status}`;
        lastErrorMessage = errorMessage;
        if (attempt < maxAttempts) await sleep(Math.min(8000, 1000 * Math.pow(2, attempt - 1)));
        continue;
      }
      return { ok: false, invalid: false, attempts: attempt, status: response.status, errorCode: errorCode || `HTTP_${response.status}`, errorMessage, messageId: "" };
    } catch (err) {
      lastStatus = 0;
      lastErrorCode = "NETWORK_ERROR";
      lastErrorMessage = err instanceof Error ? err.message.slice(0, 240) : "NETWORK_ERROR";
      if (attempt < maxAttempts) await sleep(Math.min(8000, 1000 * Math.pow(2, attempt - 1)));
    }
  }
  return { ok: false, invalid: false, attempts: attempt, status: lastStatus, errorCode: lastErrorCode || `HTTP_${lastStatus}`, errorMessage: lastErrorMessage, messageId: "" };
}

Deno.serve(async (request) => {
  const headers = corsHeaders(request);
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" }, headers);
  /* فشل مُغلق مع تمييز واضح: السر غير مضبوط ≠ سر غير مطابق. لا تُطبع القيمة. */
  if (!(Deno.env.get("THIMAR_PUSH_SECRET") ?? "").trim()) {
    return json(501, { error: "THIMAR_PUSH_SECRET_MISSING" }, headers);
  }
  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  if (!authorized(request) && !(await updateTokenAuthorized(request, supabase))) {
    return json(401, { error: "UNAUTHORIZED" }, headers);
  }

  const rawAccount = Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "";
  if (!rawAccount) return json(501, { error: "FCM_SERVICE_ACCOUNT_MISSING" }, headers);
  const account = JSON.parse(rawAccount) as ServiceAccount;

  const body = await request.json().catch(() => ({}));
  const requestedMetadataUrl = typeof body.metadataUrl === "string" ? body.metadataUrl : "";
  let metadataUrl = "https://thimar.freebuff.page/updates/android.json";
  if (requestedMetadataUrl) {
    /* منع SSRF: لا يُجلب إلا من نطاق ثمار الرسمي. */
    try {
      const parsed = new URL(requestedMetadataUrl);
      const allowed = new Set(["thimar.freebuff.page", "site-a02c574077ed41d78e9450f109cacfd2.freebuff.page"]);
      if (parsed.protocol !== "https:" || !allowed.has(parsed.hostname)) {
        return json(400, { error: "INVALID_METADATA_URL" }, headers);
      }
      metadataUrl = parsed.href;
    } catch {
      return json(400, { error: "INVALID_METADATA_URL" }, headers);
    }
  }
  const metadataResponse = await fetch(metadataUrl, { cache: "no-store" });
  if (!metadataResponse.ok) return json(502, { error: "METADATA_UNAVAILABLE" }, headers);
  const metadata = await metadataResponse.json();
  if (!metadata?.available || !metadata.downloadUrl || !metadata.versionCode || !metadata.sha256) {
    return json(409, { error: "INVALID_OR_UNPUBLISHED_RELEASE" }, headers);
  }

  const versionCode = Number(metadata.versionCode);
  /* إصدارات web-only تحتفظ بنفس versionCode الأصلي (بلا APK جديد)، فمفتاح الحملة
   * يستخدم resourceVersionCode الأكبر لتجنّب قفل "أُرسل سابقًا" الخاطئ. */
  const resourceCode = Number(metadata.resourceVersionCode ?? 0);
  const campaignCode = Number.isFinite(resourceCode) && resourceCode > versionCode ? resourceCode : versionCode;
  const campaignId = `release-${campaignCode}`;
  const versionName = String(metadata.versionName ?? "").trim();
  const summaryText = String((metadata.releaseNotes?.ar?.shortDescription) ?? (metadata.releaseNotes?.en?.shortDescription) ?? metadata.shortDescription?.ar ?? metadata.shortDescription?.en ?? "").trim();
  const tag = `thimar-update-${campaignCode}`;
  const notificationTitle = `🌿 ثمار${versionName ? ` ${versionName}` : ""} متاح الآن`;
  const notificationBody = summaryText
    ? `تحديث جديد لتطبيق ثمار${versionName ? ` ${versionName}` : ""}: ${summaryText}`
    : `يتوفر الآن تحديث جديد لتطبيق ثمار${versionName ? ` ${versionName}` : ""}. اضغط للتحديث الآن.`;
  const notificationUrl = `thimar://settings/updates?update=1&version=${encodeURIComponent(versionName)}&tag=${encodeURIComponent(tag)}`;

  // Idempotency lock: acquire "sending" state. Never run two campaigns for the same release.
  const nowIso = new Date().toISOString();
  let existing: any = null;
  try {
    const result = await supabase.from("thimar_update_notifications").select("*").eq("version_code", campaignCode).maybeSingle();
    existing = result.data;
  } catch (_e) {
    existing = null;
  }

  if (existing && existing.status === "sent") {
    return json(200, {
      sent: existing.sent_count ?? 0,
      accepted: existing.accepted_count ?? existing.sent_count ?? 0,
      failed: existing.failed_count ?? 0,
      invalid: existing.invalid_count ?? 0,
      targetedDevices: existing.attempted_count ?? existing.sent_count ?? 0,
      versionCode,
      campaignCode,
      versionName,
      status: "sent",
      deliveryProof: "NOT_PROVIDED_BY_FCM",
      note: "ALREADY_NOTIFIED",
    }, headers);
  }
  if (existing && existing.status === "sending" && existing.started_at) {
    const started = new Date(existing.started_at).getTime();
    if (Date.now() - started < 5 * 60 * 1000) {
      return json(202, { versionCode, note: "CAMPAIGN_IN_PROGRESS" }, headers);
    }
  }

  // Acquire/refresh the sending lock.
  const lockPayload: any = {
    version_code: campaignCode,
    version_name: metadata.versionName,
    status: "sending",
    campaign_id: campaignId,
    started_at: nowIso,
    updated_at: nowIso,
  };
  if (existing) {
    await supabase.from("thimar_update_notifications").update(lockPayload).eq("version_code", campaignCode);
  } else {
    const { error: insertErr } = await supabase.from("thimar_update_notifications").insert(lockPayload);
    if (insertErr) {
      // Race: another worker acquired it.
      return json(202, { versionCode, note: "CAMPAIGN_IN_PROGRESS" }, headers);
    }
  }

  const audit = (event: string, payload: unknown) => {
    try {
      supabase.from("thimar_notification_audit").insert({ campaign_id: campaignId, version_code: versionCode, version_name: metadata.versionName, event, payload }).then(() => {}).catch(() => {});
    } catch { /* ignore */ }
  };
  audit("started", { metadataUrl, versionCode, versionName, campaignCode, notificationTitle });

  try {
    const { data: tokensRows } = await supabase.from("thimar_fcm_tokens").select("token, account_id, app_version, app_version_code").eq("platform", "android");

    const history = Array.isArray(metadata.versionHistory) ? metadata.versionHistory : [];
    const codeForName = (name: any) => {
      const entry = history.find((item: any) => item?.versionName === name);
      return entry ? Number(entry.versionCode) : null;
    };
    const versionParts = (value: unknown): number[] | null => {
      const text = String(value ?? "").trim().replace(/^v/i, "");
      if (!text) return null;
      const parts = text.split(".").map((part) => Number(part));
      if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
      return parts;
    };
    const compareVersions = (a: number[], b: number[]): number => {
      for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        const diff = (a[i] ?? 0) - (b[i] ?? 0);
        if (diff !== 0) return diff;
      }
      return 0;
    };
    const targetParts = versionParts(metadata.versionName);

    const eligibleRows = (tokensRows ?? []).filter((row: any) => {
      if (typeof row.app_version_code === "number" && Number.isFinite(row.app_version_code)) {
        return row.app_version_code < campaignCode;
      }
      const installedCode = codeForName(row.app_version);
      if (installedCode !== null) return installedCode < campaignCode;
      const installedParts = versionParts(row.app_version);
      if (!installedParts || !targetParts) {
        // لا يمكن تحديد الإصدار المثبّت: نعتبر الجهاز مؤهَّلاً (قد يكون قديمًا)
        // كي لا نفوت أجهزة لم تُبلّغ عن إصدارها.
        return true;
      }
      return compareVersions(installedParts, targetParts) < 0;
    });
    const tokens = [...new Set(eligibleRows.map((row: any) => row.token as string))];
    const rowByToken = new Map(eligibleRows.map((row: any) => [row.token, row]));
    const totalTokens = (tokensRows ?? []).length;

    if (!tokens.length) {
      const counts = {
        targetedDevices: 0,
        tokensInDatabase: totalTokens,
        eligibleDevices: eligibleRows.length,
        skippedUpToDate: Math.max(0, totalTokens - eligibleRows.length),
        attempted: 0,
        acceptedByFcm: 0,
        failed: 0,
        invalidRemoved: 0,
      };
      const deliveryLog = {
        versionName,
        versionCode,
        campaignCode,
        tag,
        generatedAt: new Date().toISOString(),
        notification: { title: notificationTitle, body: notificationBody, clickUrl: notificationUrl },
        counts,
        failuresByCode: {},
        devices: [],
        note: "acceptedByFcm is provider acceptance only; it is not proof of delivery to a device.",
      };
      const finalPayload: any = {
        status: "no_tokens",
        sent_count: 0,
        failed_count: 0,
        invalid_count: 0,
        attempted_count: 0,
        accepted_count: 0,
        finished_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        audit: { ...counts, note: "NO_TOKENS" },
        delivery_log: deliveryLog,
      };
      await supabase.from("thimar_update_notifications").update(finalPayload).eq("version_code", campaignCode);
      audit("finished", { ...counts, note: "NO_TOKENS" });
      return json(200, {
        sent: 0,
        accepted: 0,
        failed: 0,
        invalid: 0,
        attempted: 0,
        targetedDevices: 0,
        tokensInDatabase: totalTokens,
        skippedUpToDate: counts.skippedUpToDate,
        versionCode,
        campaignCode,
        versionName,
        status: "no_tokens",
        deliveryProof: "NOT_PROVIDED_BY_FCM",
        note: "NO_TOKENS",
      }, headers);
    }

    const bearer = await accessToken(account);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;

    let sent = 0;
    let failed = 0;
    const invalid: string[] = [];
    let attempted = 0;

    const CONCURRENCY = 25;
    const queue = [...tokens];
    const deviceResults: Array<Record<string, unknown>> = [];
    const failuresByCode: Record<string, number> = {};
    const runOne = async (token: string) => {
      attempted += 1;
      const row: any = rowByToken.get(token) ?? { token };
      const payload = {
        message: {
          token,
          notification: { title: notificationTitle, body: notificationBody },
          data: {
            title: notificationTitle,
            body: notificationBody,
            url: notificationUrl,
            tag,
            versionName,
            versionCode: String(versionCode),
            campaignCode: String(campaignCode),
            fileSize: String(metadata.fileSize ?? ""),
            downloadUrl: String(metadata.downloadUrl ?? ""),
            summary: summaryText,
            action: "update_now",
          },
          android: {
            priority: "HIGH",
            ttl: "86400s",
            collapse_key: tag,
            notification: {
              channel_id: "thimar_notifications",
              icon: "ic_stat_thimar",
              color: "#0F5F4E",
              sound: "default",
              default_vibrate_timings: true,
              tag,
              visibility: "PUBLIC",
            },
          },
        },
      };
      const result = await sendOne(endpoint, bearer, token, payload);
      if (result.ok) sent += 1;
      else {
        failed += 1;
        const code = result.errorCode || `HTTP_${result.status}`;
        failuresByCode[code] = (failuresByCode[code] ?? 0) + 1;
        if (result.invalid) invalid.push(token);
      }
      deviceResults.push({
        accountId: row.account_id ?? null,
        appVersion: row.app_version ?? null,
        appVersionCode: row.app_version_code ?? null,
        tokenTail: token.slice(-6),
        ok: result.ok,
        attempts: result.attempts,
        status: result.status,
        messageId: result.messageId || null,
        errorCode: result.errorCode || null,
        errorMessage: result.errorMessage || null,
      });
    };
    while (queue.length) {
      const batch = queue.splice(0, CONCURRENCY);
      await Promise.all(batch.map(runOne));
    }

    if (invalid.length) {
      try { await supabase.from("thimar_fcm_tokens").delete().in("token", invalid); } catch (_e) { /* ignore */ }
    }

    deviceResults.sort((a: any, b: any) => String(a.accountId ?? "").localeCompare(String(b.accountId ?? "")));
    const counts = {
      targetedDevices: tokens.length,
      tokensInDatabase: totalTokens,
      eligibleDevices: eligibleRows.length,
      skippedUpToDate: Math.max(0, totalTokens - eligibleRows.length),
      attempted,
      acceptedByFcm: sent,
      failed,
      invalidRemoved: invalid.length,
    };
    const status = failed === 0 ? "sent" : (sent > 0 ? "partial" : "failed");
    const deliveryLog = {
      versionName,
      versionCode,
      campaignCode,
      tag,
      generatedAt: new Date().toISOString(),
      notification: { title: notificationTitle, body: notificationBody, clickUrl: notificationUrl },
      counts,
      failuresByCode,
      devices: deviceResults.slice(0, 500),
      devicesTruncated: deviceResults.length > 500,
      note: "acceptedByFcm is provider acceptance only; it is not proof of delivery to a device. Device receipts are stored in thimar_update_receipts when the app receives or opens the notification.",
    };
    const finalPayload: any = {
      status,
      sent_count: sent,
      failed_count: failed,
      invalid_count: invalid.length,
      attempted_count: attempted,
      accepted_count: sent,
      finished_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error: status === "failed" ? "ALL_SENDS_FAILED" : null,
      audit: { ...counts, failuresByCode },
      delivery_log: deliveryLog,
    };

    await supabase.from("thimar_update_notifications").update(finalPayload).eq("version_code", campaignCode);
    audit("finished", { ...counts, status, failuresByCode, deliveryProof: "NOT_PROVIDED_BY_FCM" });
    audit("delivery_results", { devices: deviceResults.slice(0, 200), devicesTruncated: deviceResults.length > 200 });

    return json(200, {
      status,
      versionCode,
      versionName,
      campaignCode,
      tag,
      targetedDevices: tokens.length,
      tokensInDatabase: totalTokens,
      skippedUpToDate: counts.skippedUpToDate,
      sent,
      accepted: sent,
      failed,
      invalid: invalid.length,
      attempted,
      failuresByCode,
      acceptedByFcm: sent,
      deliveryProof: "NOT_PROVIDED_BY_FCM",
      note: "FCM acceptance is not delivery proof. Receipts are recorded in thimar_update_receipts when the app receives or opens the notification.",
    }, headers);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await supabase.from("thimar_update_notifications").update({
      status: "failed",
      error: message,
      finished_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("version_code", campaignCode);
    audit("error", { message });
    return json(500, { error: "CAMPAIGN_FAILED", message, versionCode }, headers);
  }
});