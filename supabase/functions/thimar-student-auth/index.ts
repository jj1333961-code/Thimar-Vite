// Supabase Edge Function: thimar-student-auth
//
// تسجيل دخول الطالب باسم المستخدم وكلمة المرور عبر Supabase Auth.
//
// لا تُخزَّن كلمات المرور في جداول التطبيق ولا تُعاد للعميل:
//   * كلمة المرور تُدار بواسطة GoTrue (auth.users.password_hash فقط).
//   * thimar_student_credentials تحفظ اسم المستخدم وربطه بمعرّف مستخدم Auth.
//   * الطالب لديه بريد داخلي غير قابل للتسليم: <username>@students.thimar.app
//     فلا يحتاج بريدًا حقيقيًا، ولا يستطيع تسجيل الدخول بالبريد العادي.
//
// العمليات:
//   login      { username, password }                      → جلسة Auth
//   provision  { studentId, username, password } + JWT      → إنشاء/إعادة تعيين
//   revoke     { studentId } + JWT                          → حذف بيانات الدخول
//
// provision/revoke يتحققان من ملكية الطالب بجلسة المستخدم نفسه (لا بالخدمة).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const STUDENT_EMAIL_DOMAIN = "students.thimar.app";
const ALLOWED_ORIGINS = new Set([
  "https://thimar.freebuff.page",
  "https://thimar.eu.org",
  "https://thimar-0xk.pages.dev",
  "http://localhost:3000",
  "http://localhost:5173",
  "capacitor://localhost",
  "https://localhost",
]);

const isAllowedOrigin = (origin: string) =>
  ALLOWED_ORIGINS.has(origin) || /^https:\/\/([a-z0-9-]+\.)*thimar-0xk\.pages\.dev$/.test(origin);

const corsHeaders = (origin: string) => {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    Vary: "Origin",
  };
  if (isAllowedOrigin(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
};

const json = (body: unknown, status: number, origin: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });

const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function studentEmail(username: string): string {
  return `${username}@${STUDENT_EMAIL_DOMAIN}`;
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

async function loginIsLimited(admin: ReturnType<typeof createClient>, key: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("thimar_rate_hit", { p_key: key, p_limit: 10 });
    if (error) return false;
    return data === false;
  } catch {
    return false;
  }
}

async function noteFailure(admin: ReturnType<typeof createClient>, key: string): Promise<void> {
  try {
    await admin.rpc("thimar_rate_fail", { p_key: key });
  } catch {
    /* أفضل جهد */
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, origin);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "INVALID_JSON" }, 400, origin);
  }

  const op = String(body.op ?? "login").toLowerCase();
  const supabaseUrl = requireEnv("SUPABASE_URL");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = requireEnv("SUPABASE_ANON_KEY");
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  /* ---------------- login ---------------- */
  if (op === "login") {
    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (!usernamePattern.test(username) || !password) {
      return json({ error: "MISSING_CREDENTIALS" }, 400, origin);
    }

    const key = `student-login:${username}`;
    if (await loginIsLimited(admin, key)) {
      return json({ error: "TOO_MANY_ATTEMPTS" }, 429, origin);
    }

    const { data: credential } = await admin
      .from("thimar_student_credentials")
      .select("student_id, auth_user_id, username")
      .eq("username", username)
      .maybeSingle();

    /* الرد واحد دائمًا حتى لا يُكشف وجود اسم المستخدم. */
    const invalid = () => json({ error: "INVALID_CREDENTIALS" }, 401, origin);
    if (!credential?.auth_user_id) {
      await noteFailure(admin, key);
      return invalid();
    }

    const { data: student } = await admin
      .from("thimar_students")
      .select("id, full_name, username, level, current_surah, current_juz, photo_url")
      .eq("id", credential.student_id)
      .maybeSingle();
    if (!student) {
      await noteFailure(admin, key);
      return invalid();
    }

    const tokenResponse = await fetch(
      `${supabaseUrl}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: anonKey },
        body: JSON.stringify({ email: studentEmail(credential.username), password }),
      },
    );
    if (!tokenResponse.ok) {
      await noteFailure(admin, key);
      return invalid();
    }
    const session = await tokenResponse.json();
    if (!session?.access_token || !session?.refresh_token) {
      await noteFailure(admin, key);
      return invalid();
    }

    try {
      await admin.from("thimar_auth_rate_limits").delete().eq("key", key);
    } catch {
      /* ignore */
    }
    await admin
      .from("thimar_student_credentials")
      .update({ last_login_at: new Date().toISOString() })
      .eq("student_id", credential.student_id);
    await admin.from("thimar_account_activity").insert({
      profile_id: credential.auth_user_id,
      kind: "login",
      detail: { platform: "student-username", studentId: credential.student_id },
    });
    await admin
      .from("thimar_profiles")
      .update({ last_seen_at: new Date().toISOString(), last_active_at: new Date().toISOString() })
      .eq("id", credential.auth_user_id);

    return json(
      {
        ok: true,
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_in: session.expires_in,
          expires_at: session.expires_at,
          token_type: session.token_type ?? "bearer",
          user: session.user,
        },
        student: {
          id: student.id,
          fullName: student.full_name,
          username: student.username,
          level: student.level,
          currentSurah: student.current_surah,
          currentJuz: student.current_juz,
          photoUrl: student.photo_url,
        },
      },
      200,
      origin,
    );
  }

  /* ---------------- session-exchange (جسر التطبيق) ---------------- */
  /* بعد دخول Supabase Auth نُصدر جلسة التطبيق القديم للحساب المرتبط فقط.
     الربط بالبريد غير مسموح: إن لم يكن هناك legacy_account_id يُنشأ حساب جديد. */
  if (op === "session-exchange") {
    const authHeader = request.headers.get("authorization") ?? "";
    const jwt = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7) : "";
    if (!jwt) return json({ error: "UNAUTHENTICATED" }, 401, origin);
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData?.user) return json({ error: "UNAUTHENTICATED" }, 401, origin);

    const { data: account, error: accountError } = await admin.rpc("thimar_v2_ensure_legacy_account", {
      p_profile_id: userData.user.id,
    });
    if (accountError || !account) return json({ error: "ACCOUNT_LINK_FAILED" }, 500, origin);

    const record = account as Record<string, unknown>;
    if (record.banned === true || record.status === "rejected") {
      return json({ error: "ACCOUNT_NOT_ACTIVE" }, 403, origin);
    }

    const { data: session, error: sessionError } = await admin.rpc("thimar_session_issue", {
      p_account_id: record.id,
      p_device_id: String(body.deviceId ?? "") || null,
      p_platform: String(body.platform ?? "supabase-auth"),
    });
    if (sessionError || !session) return json({ error: "SESSION_FAILED" }, 500, origin);

    return json({ ok: true, account: record, ...(session as Record<string, unknown>) }, 200, origin);
  }

  /* ---------------- provision / revoke (بجلسة المستخدم) ---------------- */
  if (op === "provision" || op === "revoke") {
    const authHeader = request.headers.get("authorization") ?? "";
    const jwt = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7) : "";
    if (!jwt) return json({ error: "UNAUTHENTICATED" }, 401, origin);

    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData?.user) return json({ error: "UNAUTHENTICATED" }, 401, origin);

    /* التحقق من صلاحية المستخدم على الطالب يتم بجلسته هو، لا بمفتاح الخدمة. */
    const asUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const studentId = String(body.studentId ?? "");
    const { data: canManage, error: manageError } = await asUser.rpc("thimar_v2_can_manage_student", {
      p_student: studentId,
    });
    if (manageError || canManage !== true) return json({ error: "FORBIDDEN" }, 403, origin);

    if (op === "revoke") {
      const { data: credential } = await admin
        .from("thimar_student_credentials")
        .select("auth_user_id")
        .eq("student_id", studentId)
        .maybeSingle();
      if (credential?.auth_user_id) {
        await admin.auth.admin.deleteUser(credential.auth_user_id).catch(() => {});
        await admin.from("thimar_student_credentials").delete().eq("student_id", studentId);
      }
      return json({ ok: true }, 200, origin);
    }

    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (!usernamePattern.test(username)) return json({ error: "INVALID_USERNAME" }, 400, origin);
    if (password.length < 8) return json({ error: "WEAK_PASSWORD" }, 400, origin);

    const { data: student } = await admin
      .from("thimar_students")
      .select("id, full_name, username")
      .eq("id", studentId)
      .maybeSingle();
    if (!student) return json({ error: "STUDENT_NOT_FOUND" }, 404, origin);
    if (student.username !== username) return json({ error: "USERNAME_MISMATCH" }, 400, origin);

    const { data: taken } = await admin
      .from("thimar_student_credentials")
      .select("student_id")
      .eq("username", username)
      .maybeSingle();
    if (taken && taken.student_id !== studentId) return json({ error: "USERNAME_TAKEN" }, 409, origin);

    const { data: existing } = await admin
      .from("thimar_student_credentials")
      .select("auth_user_id")
      .eq("student_id", studentId)
      .maybeSingle();

    let authUserId = existing?.auth_user_id ?? null;

    if (authUserId) {
      const { error } = await admin.auth.admin.updateUserById(authUserId, { password });
      if (error) return json({ error: "AUTH_UPDATE_FAILED" }, 500, origin);
    } else {
      const { data: created, error } = await admin.auth.admin.createUser({
        email: studentEmail(username),
        password,
        email_confirm: true,
        app_metadata: { thimar_student: true },
        user_metadata: { full_name: student.full_name, thimar_student_id: studentId },
      });
      if (error || !created?.user) return json({ error: "AUTH_CREATE_FAILED" }, 500, origin);
      authUserId = created.user.id;
    }

    const { error: upsertError } = await admin.from("thimar_student_credentials").upsert(
      {
        student_id: studentId,
        auth_user_id: authUserId,
        username,
        last_login_at: null,
      },
      { onConflict: "student_id" },
    );
    if (upsertError) return json({ error: "CREDENTIAL_SAVE_FAILED" }, 500, origin);

    /* دور الطالب يُمنح لمستخدم Auth نفسه — لكن الصلاحيات تُشتق من العلاقات. */
    await admin.from("thimar_account_roles").upsert(
      { profile_id: authUserId, role: "student", status: "active" },
      { onConflict: "profile_id,role" },
    );

    return json({ ok: true, username }, 200, origin);
  }

  return json({ error: "UNKNOWN_OP" }, 400, origin);
});
