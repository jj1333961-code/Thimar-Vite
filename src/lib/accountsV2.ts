/**
 * ثمار — طبقة الحسابات v2 (Supabase Auth).
 *
 * المبادئ:
 *  • الهوية والصلاحيات من Supabase Auth/قاعدة البيانات، لا من user_metadata.
 *  • لا مفاتيح خدمة في الواجهة؛ فقط anon key العام.
 *  • تعدد الحسابات: جلسة مستقلة مخزّنة لكل حساب بمفتاح خاص، ولا تُشارك
 *    رموز الجلسة بين الحسابات. التبديل يستدعي setSession للحساب المطلوب.
 *  • بيانات كل حساب في هذه الطبقة مخزّنة تحت مفتاح يحمل معرّف الملف.
 */
import { createClient, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";

export const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  "https://jbsvmpiwdwowizzfzlqr.supabase.co";

export const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";

const ACTIVE_KEY = "thimar.v2.active";
const ACCOUNTS_KEY = "thimar.v2.accounts";
const SESSION_PREFIX = "thimar.v2.session.";
const CACHE_PREFIX = "thimar.v2.cache.";

export type V2Role = "student" | "guardian" | "teacher" | "admin";
export type SavedProvider = "google" | "facebook" | "email" | "student";

export type SavedAccount = {
  profileId: string;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  provider: SavedProvider;
  savedAt: number;
  lastUsedAt: number;
  expiresAt?: number;
};

export type AccountStatus = "active" | "inactive" | "never_logged_in" | "suspended";

export type V2Student = {
  id: string;
  fullName: string;
  username: string;
  photoUrl?: string | null;
  level?: string | null;
  currentSurah?: number | null;
  currentJuz?: number | null;
  tuhfaEnabled?: boolean;
  tuhfaVerse?: number | null;
  paragraph?: string | null;
  memorizedAmount?: string | null;
  birthDate?: string | null;
  contact?: string | null;
  startedAt?: string | null;
  lastProgressAt?: string | null;
  owner?: boolean;
};

export type V2Profile = {
  id: string;
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  locale?: string;
  phone?: string | null;
  username?: string | null;
  birthDate?: string | null;
  legacyAccountId?: string | null;
  status: AccountStatus;
  lastSeenAt?: string | null;
  createdAt?: string;
};

export type Bootstrap = {
  profile: V2Profile;
  roles: { role: V2Role; status: string }[];
  students: V2Student[];
  teacherStudentCount: number;
};

export type ActivityEvent = { kind: string; detail?: Record<string, unknown>; createdAt: string };

export type ActivitySummary = {
  status: AccountStatus;
  inactiveDays: number;
  lastLoginAt?: string | null;
  lastSeenAt?: string | null;
  lastActiveAt?: string | null;
  loginCount: number;
  lastTasmee?: Record<string, unknown> | null;
  lastProgress?: Record<string, unknown> | null;
  events: ActivityEvent[];
  devices: {
    deviceId: string;
    platform: string;
    label?: string | null;
    lastSeenAt: string;
    revokedAt?: string | null;
  }[];
};

export const INACTIVE_DAYS = 30;

/**
 * مسارات المصادقة تُخدم من عامل الموقع نفسه على النطاق المنشور.
 * خارج ذلك (تطوير محلي) نستخدم دالة Supabase إن وُجدت.
 */
function authEndpoint(path: string): string {
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  const hosted = /(^|\.)(freebuff\.page|freebuff\.site|style\.dev)$/.test(host);
  return hosted ? `/api/auth/${path}` : `${SUPABASE_URL}/functions/v1/thimar-student-auth`;
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, ...extra };
}

/* ---------------------------------------------------------------- client --- */

let client: SupabaseClient | null = null;

export function authClient(): SupabaseClient {
  if (client) return client;
  client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  });
  return client;
}

/** ينشئ ملف الحساب في الخادم لأول دخول (Google/Facebook/بريد/طالب). */
async function ensureProfileRemote(): Promise<void> {
  const session = await currentSession();
  if (!session) return;
  await fetch(authEndpoint("ensure-profile"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${session.access_token}` }),
    body: "{}",
  }).catch(() => undefined);
}

/* --------------------------------------------------------------- storage --- */

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* التخزين ممتلئ أو محجوب */
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** جلسة كل حساب في مفتاح مستقل — لا تُشارك رموز الجلسات بين الحسابات. */
function saveSession(profileId: string, session: Session): void {
  writeJson(`${SESSION_PREFIX}${profileId}`, {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    token_type: session.token_type,
    user: { id: session.user.id, email: session.user.email },
  });
}

function loadSession(profileId: string): {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
} | null {
  const stored = readJson<{ access_token?: string; refresh_token?: string; expires_at?: number } | null>(
    `${SESSION_PREFIX}${profileId}`,
    null,
  );
  if (!stored?.access_token || !stored?.refresh_token) return null;
  return stored as { access_token: string; refresh_token: string; expires_at?: number };
}

export function savedAccounts(): SavedAccount[] {
  return readJson<SavedAccount[]>(ACCOUNTS_KEY, []).sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

export function activeProfileId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

export function activeSavedAccount(): SavedAccount | null {
  const id = activeProfileId();
  if (!id) return null;
  return savedAccounts().find((account) => account.profileId === id) ?? null;
}

function upsertSavedAccount(account: SavedAccount): void {
  const others = savedAccounts().filter((item) => item.profileId !== account.profileId);
  writeJson(ACCOUNTS_KEY, [account, ...others]);
}

function markActive(profileId: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, profileId);
  } catch {
    /* ignore */
  }
  const accounts = savedAccounts();
  const next = accounts.map((account) =>
    account.profileId === profileId ? { ...account, lastUsedAt: Date.now() } : account,
  );
  writeJson(ACCOUNTS_KEY, next);
}

function providerOf(user: User): SavedProvider {
  const raw = (user.app_metadata?.provider ?? user.identities?.[0]?.provider ?? "email") as string;
  if (raw === "google" || raw === "facebook") return raw;
  if (user.app_metadata?.thimar_student === true) return "student";
  return "email";
}

export function isStudentAuthUser(user: User | null | undefined): boolean {
  return Boolean(user?.app_metadata?.thimar_student);
}

/* ------------------------------------------------------------- bootstrap --- */

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await authClient().rpc(fn, args);
  if (error) throw new Error(error.message || error.code || "RPC_FAILED");
  return data as T;
}

export async function bootstrap(): Promise<Bootstrap | null> {
  const { data: sessionData } = await authClient().auth.getSession();
  if (!sessionData.session) return null;
  return rpc<Bootstrap>("thimar_v2_bootstrap");
}

/** يتبنّى جلسة Auth: يخزّنها للحساب، يجعله النشط، ويعيد تمهيد بياناته. */
export async function adoptSession(
  session: Session,
  provider: SavedProvider,
): Promise<Bootstrap> {
  saveSession(session.user.id, session);
  upsertSavedAccount({
    profileId: session.user.id,
    displayName:
      (session.user.user_metadata?.full_name as string | undefined) ||
      (session.user.user_metadata?.name as string | undefined) ||
      session.user.email?.split("@")[0] ||
      "حساب ثمار",
    email: session.user.email ?? "",
    avatarUrl: (session.user.user_metadata?.avatar_url as string | undefined) ?? null,
    provider,
    savedAt: Date.now(),
    lastUsedAt: Date.now(),
    expiresAt: session.expires_at,
  });
  markActive(session.user.id);
  let data: Bootstrap | null = null;
  try {
    data = await bootstrap();
  } catch (cause) {
    /* أول دخول بحساب جديد: لا يوجد ملف بعد — نُنشئه ثم نعيد المحاولة. */
    if (!/PROFILE_MISSING/i.test(String(cause))) throw cause;
    await ensureProfileRemote();
    data = await bootstrap();
  }
  if (!data) {
    await ensureProfileRemote();
    data = await bootstrap();
  }
  if (!data) throw new Error("PROFILE_MISSING");
  await registerDevice().catch(() => undefined);
  await touchActivity("login").catch(() => undefined);
  return data;
}

/**
 * يعيد جلسة الحساب النشط بعد إعادة تحميل الصفحة (الجلسات مخزّنة يدويًا لكل حساب).
 * بلا هذه الخطوة يبدو المستخدم غير مسجل بعد كل تحديث للتطبيق.
 */
export async function restoreActiveSession(): Promise<Bootstrap | null> {
  const profileId = activeProfileId();
  if (!profileId) return null;
  const stored = loadSession(profileId);
  if (!stored) return null;
  try {
    const { data } = await authClient().auth.getSession();
    if (data.session?.user.id !== profileId) {
      const restored = await authClient().auth.setSession({
        access_token: stored.access_token,
        refresh_token: stored.refresh_token,
      });
      if (restored.error || !restored.data.session) return null;
    }
    return await bootstrap();
  } catch {
    return null;
  }
}

export async function currentSession(): Promise<Session | null> {
  const { data } = await authClient().auth.getSession();
  return data.session ?? null;
}

/* ------------------------------------------------------------ registration */

export async function signInWithEmail(email: string, password: string): Promise<Bootstrap> {
  const { data, error } = await authClient().auth.signInWithPassword({ email: email.trim(), password });
  if (error || !data.session) throw new Error(error?.message || "SIGN_IN_FAILED");
  return adoptSession(data.session, "email");
}

export async function signUpWithEmail(
  email: string,
  password: string,
  fullName: string,
): Promise<{ needsConfirmation: boolean; bootstrap?: Bootstrap }> {
  const { data, error } = await authClient().auth.signUp({
    email: email.trim(),
    password,
    options: { data: { full_name: fullName.trim() }, emailRedirectTo: oauthRedirectUrl() },
  });
  if (error) throw new Error(error.message);
  if (!data.session) return { needsConfirmation: true };
  return { needsConfirmation: false, bootstrap: await adoptSession(data.session, "email") };
}

/**
 * إنشاء حساب جديد بكتابة البيانات كاملة: الاسم، تاريخ الميلاد، الهاتف،
 * اسم المستخدم وكلمة المرور. ينشئه العامل بمفتاح الخدمة ثم يعيد جلسة جاهزة.
 */
export async function signUpWithCredentials(input: {
  username: string;
  password: string;
  fullName: string;
  birthDate: string;
  phone: string;
}): Promise<Bootstrap> {
  const response = await fetch(authEndpoint("signup"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${SUPABASE_ANON_KEY}` }),
    body: JSON.stringify({ ...input, username: input.username.trim().toLowerCase() }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.session?.access_token) {
    throw new Error(String(body?.error || "SIGNUP_FAILED"));
  }
  const { data, error } = await authClient().auth.setSession({
    access_token: body.session.access_token,
    refresh_token: body.session.refresh_token,
  });
  if (error || !data.session) throw new Error(error?.message || "SESSION_FAILED");
  return adoptSession(data.session, "email");
}

export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await authClient().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: oauthRedirectUrl(),
  });
  /* لا نكشف وجود الحساب: الخطأ يُسجَّل فقط. */
  if (error && !/not found|invalid/i.test(error.message)) throw new Error(error.message);
}

export async function updatePassword(newPassword: string): Promise<void> {
  const { error } = await authClient().auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

/* ------------------------------------------------------------------ OAuth -- */

export function oauthRedirectUrl(): string {
  const base = typeof window !== "undefined" ? window.location.origin : "https://thimar.freebuff.page";
  return `${base}/`;
}

/**
 * يبدأ تسجيل الدخول بوسيلة خارجية.
 * link=true يربط الوسيلة بالحساب الحالي بعد إثبات ملكيته (لا ينشئ حسابًا).
 */
export async function beginOAuth(
  provider: "google" | "facebook",
  options: { link?: boolean } = {},
): Promise<void> {
  const supabase = authClient();
  if (options.link) {
    const { data, error } = await supabase.auth.linkIdentity({
      provider,
      options: { redirectTo: oauthRedirectUrl() },
    });
    if (error) throw new Error(error.message);
    if (data?.url) window.location.assign(data.url);
    return;
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: oauthRedirectUrl(), queryParams: { prompt: "select_account" } },
  });
  if (error) throw new Error(error.message);
}

/**
 * يكمل عودة OAuth مهما كان شكل الرد:
 * - `?code=...` (PKCE) → exchangeCodeForSession
 * - `#access_token=...&refresh_token=...` (implicit) → setSession
 * - `?error=...` → خطأ واضح بدل البقاء في صفحة الدخول بلا سبب.
 */
export async function completeOAuthCallback(): Promise<Bootstrap | null> {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const code = url.searchParams.get("code");
  const implicitToken = hash.get("access_token");
  const implicitRefresh = hash.get("refresh_token");
  const providerError =
    url.searchParams.get("error_description") ||
    hash.get("error_description") ||
    url.searchParams.get("error") ||
    hash.get("error");

  const cleanUrl = () => {
    url.searchParams.delete("code");
    url.searchParams.delete("state");
    url.searchParams.delete("error");
    url.searchParams.delete("error_description");
    url.hash = "";
    window.history.replaceState({}, "", url.toString());
  };

  if (providerError && !code && !implicitToken) {
    cleanUrl();
    throw new Error(providerError);
  }

  if (code) {
    const { data, error } = await authClient().auth.exchangeCodeForSession(code);
    cleanUrl();
    if (error || !data.session) throw new Error(error?.message || "OAUTH_EXCHANGE_FAILED");
    return adoptSession(data.session, providerOf(data.session.user));
  }

  if (implicitToken && implicitRefresh) {
    const { data, error } = await authClient().auth.setSession({
      access_token: implicitToken,
      refresh_token: implicitRefresh,
    });
    cleanUrl();
    if (error || !data.session) throw new Error(error?.message || "OAUTH_EXCHANGE_FAILED");
    return adoptSession(data.session, providerOf(data.session.user));
  }

  return null;
}

/* --------------------------------------------------- bridge to app session --- */

/**
 * يبادل جلسة Supabase Auth بجلسة التطبيق (thimar_accounts) بعد التحقق من JWT.
 * تُستدعى دائمًا بعد adoptSession/switchToAccount لتفتح الواجهة الحالية.
 */
export async function exchangeLegacySession(): Promise<{
  account: import("./auth").Account;
  token: string;
} | null> {
  const session = await currentSession();
  if (!session) return null;
  const response = await fetch(authEndpoint("session-exchange"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${session.access_token}` }),
    body: JSON.stringify({ op: "session-exchange" }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.account || !body?.token) {
    throw new Error(String(body?.error || "SESSION_EXCHANGE_FAILED"));
  }
  const { adoptExternalSession } = await import("./auth");
  return {
    account: adoptExternalSession(body.account, String(body.token), body.expiresAt),
    token: String(body.token),
  };
}

/* ------------------------------------------------------- student username --- */

export async function signInStudent(username: string, password: string): Promise<Bootstrap> {
  const response = await fetch(authEndpoint("student-login"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${SUPABASE_ANON_KEY}` }),
    body: JSON.stringify({ op: "login", username: username.trim().toLowerCase(), password }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.session) {
    throw new Error(String(body?.error || "INVALID_CREDENTIALS"));
  }
  const { data, error } = await authClient().auth.setSession({
    access_token: body.session.access_token,
    refresh_token: body.session.refresh_token,
  });
  if (error || !data.session) throw new Error(error?.message || "SESSION_FAILED");
  return adoptSession(data.session, "student");
}

/** ينشئ/يعيد تعيين دخول طالب مستقل (يتطلب ملكية الطالب في جلسة المستخدم). */
export async function provisionStudentLogin(input: {
  studentId: string;
  username: string;
  password: string;
}): Promise<void> {
  const session = await currentSession();
  if (!session) throw new Error("UNAUTHENTICATED");
  const response = await fetch(authEndpoint("student-provision"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${session.access_token}` }),
    body: JSON.stringify({ op: "provision", ...input }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(String(body?.error || "PROVISION_FAILED"));
  }
}

/* ------------------------------------------------- ربط اسم المستخدم والدخول -- */

/**
 * يعيّن اسم مستخدم وكلمة مرور للحساب الحالي بعد الترقية.
 * كلمة المرور تُرسل مرة واحدة إلى GoTrue ولا تُخزَّن في جداول التطبيق.
 */
export async function provisionProfileLogin(input: {
  username: string;
  password: string;
}): Promise<void> {
  const session = await currentSession();
  if (!session) throw new Error("UNAUTHENTICATED");
  const response = await fetch(authEndpoint("profile-provision"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${session.access_token}` }),
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(String(body?.error || "PROVISION_FAILED"));
  }
}

export async function signInProfileUsername(username: string, password: string): Promise<Bootstrap> {
  const response = await fetch(authEndpoint("profile-login"), {
    method: "POST",
    headers: authHeaders({ Authorization: `Bearer ${SUPABASE_ANON_KEY}` }),
    body: JSON.stringify({ username: username.trim().toLowerCase(), password }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.session) {
    throw new Error(String(body?.error || "INVALID_CREDENTIALS"));
  }
  const { data, error } = await authClient().auth.setSession({
    access_token: body.session.access_token,
    refresh_token: body.session.refresh_token,
  });
  if (error || !data.session) throw new Error(error?.message || "SESSION_FAILED");
  return adoptSession(data.session, "email");
}

/**
 * دخول موحّد باسم المستخدم: حسابات الملفات المُرَقّاة أولًا، ثم حسابات الطلاب
 * المستقلة. لا يُخزَّن أي سر في جداول التطبيق.
 */
export async function signInWithUsername(username: string, password: string): Promise<Bootstrap> {
  try {
    return await signInProfileUsername(username, password);
  } catch (cause) {
    const raw = cause instanceof Error ? cause.message : String(cause);
    if (!/INVALID_CREDENTIALS|MISSING_CREDENTIALS|TOO_MANY/i.test(raw)) throw cause;
    return signInStudent(username, password);
  }
}

/** هل اسم المستخدم متاح (يُفحص على الخادم فقط)؟ */
export function usernameAvailable(username: string): Promise<boolean> {
  return rpc<boolean>("thimar_v2_username_available", { p_username: username });
}

/* ------------------------------------------------------ upgrade requests --- */

export type RoleRequest = {
  id: string;
  role: "teacher" | "guardian";
  fullName: string;
  username: string;
  phone?: string | null;
  birthDate?: string | null;
  note?: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decisionNote?: string | null;
  createdAt: string;
  decidedAt?: string | null;
};

export type AdminRoleRequest = RoleRequest & {
  profile: {
    id: string;
    displayName: string;
    email?: string | null;
    avatarUrl?: string | null;
    phone?: string | null;
    birthDate?: string | null;
    status: string;
    username?: string | null;
    createdAt?: string;
    lastSeenAt?: string | null;
  };
};

export function requestRoleUpgrade(input: {
  role: "teacher" | "guardian";
  fullName: string;
  username: string;
  phone?: string;
  birthDate?: string;
  note?: string;
}): Promise<RoleRequest> {
  return rpc<RoleRequest>("thimar_v2_role_request", {
    p_role: input.role,
    p_full_name: input.fullName,
    p_username: input.username.toLowerCase(),
    p_phone: input.phone ?? null,
    p_birth_date: input.birthDate || null,
    p_note: input.note ?? null,
  });
}

/** ترقية ذاتية: تُمنح الصفة فورًا ويصل المسؤول إشعار بالبيانات فقط. */
export function upgradeRoleSelfService(input: {
  role: "teacher" | "guardian";
  fullName: string;
  username: string;
  phone?: string;
  birthDate?: string;
  avatarUrl?: string;
  note?: string;
}): Promise<{ ok: boolean; role: string; username: string; status: string }> {
  return rpc("thimar_v2_role_upgrade_self", {
    p_role: input.role,
    p_full_name: input.fullName,
    p_username: input.username.toLowerCase(),
    p_phone: input.phone ?? null,
    p_birth_date: input.birthDate || null,
    p_avatar_url: input.avatarUrl ?? null,
    p_note: input.note ?? null,
  });
}

export function myRoleRequests(): Promise<RoleRequest[]> {
  return rpc<RoleRequest[]>("thimar_v2_my_role_requests");
}

export function adminRoleRequests(status = "pending"): Promise<AdminRoleRequest[]> {
  return rpc<AdminRoleRequest[]>("thimar_v2_role_requests_admin", { p_status: status });
}

export function decideRoleRequest(
  id: string,
  approve: boolean,
  note?: string,
): Promise<{ ok: boolean; status: string }> {
  return rpc("thimar_v2_role_request_decide", {
    p_id: id,
    p_approve: approve,
    p_note: note ?? null,
  });
}

/* --------------------------------------------------------- notifications --- */

export type V2Notification = {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  payload?: Record<string, unknown>;
  read: boolean;
  createdAt: string;
};

export function notificationsList(limit = 50): Promise<V2Notification[]> {
  return rpc<V2Notification[]>("thimar_v2_notifications_list", { p_limit: limit });
}

export function notificationRead(id: string): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_notification_read", { p_id: id });
}

/* ------------------------------------------------------ student activity --- */

export type StudentActivity = {
  hasLogin: boolean;
  status: AccountStatus;
  lastLoginAt?: string | null;
  lastSeenAt?: string | null;
  lastActiveAt?: string | null;
  loginCount?: number;
  lastProgressAt?: string | null;
};

export function studentActivity(studentId: string): Promise<StudentActivity> {
  return rpc<StudentActivity>("thimar_v2_student_activity", { p_student: studentId });
}

/**
 * طلاب المعلم المسجّلون في قاعدة البيانات بصيغة حساب التطبيق، لتظهر أسماؤهم
 * في صفحة المهمات والتقارير مباشرة بعد إضافتهم من الإعدادات.
 */
export async function teacherStudentsAsAccounts(): Promise<import("./auth").Account[]> {
  const boot = await bootstrap().catch(() => null);
  if (!boot) return [];
  const allowed = boot.roles.some(
    (role) => role.status === "active" && (role.role === "teacher" || role.role === "admin"),
  );
  if (!allowed) return [];
  return boot.students.map((student) => ({
    id: student.id,
    type: "student" as const,
    fullName: student.fullName,
    username: student.username,
    countryCode: "SA",
    phone: student.contact ?? "",
    email: "",
    createdAt: student.startedAt ? Date.parse(student.startedAt) : Date.now(),
    status: "active" as const,
    student: {
      track: student.tuhfaEnabled ? ("tuhfa" as const) : ("quran" as const),
      tuhfaLastVerse: student.tuhfaVerse ?? null,
      surahs: student.currentSurah ? [student.currentSurah] : [],
      juz: student.currentJuz ? [student.currentJuz] : [],
      level: student.level ?? "—",
      needsTeacher: false,
      teacherId: null,
      teacherAccountId: boot.profile.id,
      birthDate: student.birthDate ?? null,
    },
  }));
}

/* -------------------------------------------------------- account switch --- */

export async function switchToAccount(profileId: string): Promise<Bootstrap> {
  if (profileId === activeProfileId()) {
    const data = await bootstrap();
    if (data) return data;
  }
  const stored = loadSession(profileId);
  if (!stored) {
    throw new Error("SESSION_MISSING");
  }
  const { data, error } = await authClient().auth.setSession({
    access_token: stored.access_token,
    refresh_token: stored.refresh_token,
  });
  if (error || !data.session) throw new Error(error?.message || "SWITCH_FAILED");
  /* تنظيف ذاكرة الطبقة القديمة للحساب السابق قبل تفعيل الجديد. */
  const previous = activeProfileId();
  if (previous && previous !== profileId) removeKey(`${CACHE_PREFIX}${previous}`);
  markActive(profileId);
  const fresh = await bootstrap();
  if (!fresh) throw new Error("PROFILE_MISSING");
  await registerDevice().catch(() => undefined);
  return fresh;
}

export async function signOutAccount(profileId: string): Promise<void> {
  const active = activeProfileId();
  const stored = loadSession(profileId);
  const supabase = authClient();
  if (active === profileId) {
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      /* الجلسة تُمسح محليًا على أي حال */
    }
  } else if (stored) {
    /* إبطال جلسة حساب غير نشط على الخادم برمزها هي فقط. */
    try {
      await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${stored.access_token}`,
        },
      });
    } catch {
      /* ignore */
    }
  }
  removeKey(`${SESSION_PREFIX}${profileId}`);
  removeKey(`${CACHE_PREFIX}${profileId}`);
  writeJson(
    ACCOUNTS_KEY,
    savedAccounts().filter((account) => account.profileId !== profileId),
  );
  if (active === profileId) {
    removeKey(ACTIVE_KEY);
    const next = savedAccounts()[0];
    if (next) await switchToAccount(next.profileId).catch(() => undefined);
  }
}

export async function signOutAll(): Promise<void> {
  for (const account of savedAccounts()) {
    removeKey(`${SESSION_PREFIX}${account.profileId}`);
    removeKey(`${CACHE_PREFIX}${account.profileId}`);
  }
  writeJson(ACCOUNTS_KEY, []);
  removeKey(ACTIVE_KEY);
  try {
    await authClient().auth.signOut({ scope: "global" });
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------- profile ops -- */

export function addRole(
  role: Exclude<V2Role, "admin">,
  options: { username?: string; fullName?: string } = {},
): Promise<Bootstrap> {
  return rpc<Bootstrap>("thimar_v2_add_role", {
    p_role: role,
    p_username: options.username ?? null,
    p_full_name: options.fullName ?? null,
  });
}

export function updateProfile(patch: {
  displayName?: string;
  avatarUrl?: string;
  locale?: string;
}): Promise<Bootstrap> {
  return rpc<Bootstrap>("thimar_v2_profile_update", {
    p_display_name: patch.displayName ?? null,
    p_avatar_url: patch.avatarUrl ?? null,
    p_locale: patch.locale ?? null,
  });
}

export function setDisplayName(displayName: string): Promise<Bootstrap> {
  return updateProfile({ displayName });
}

/* -------------------------------------------------------------- students --- */

export function saveStudent(student: Partial<V2Student> & { fullName?: string }): Promise<{
  ok: boolean;
  student: { id: string; fullName: string; username: string };
}> {
  return rpc("thimar_v2_student_upsert", { p_data: student });
}

export function recordProgress(input: {
  studentId: string;
  kind?: "memorization" | "revision" | "tasmee" | "tuhfa";
  surah?: number;
  ayahFrom?: number;
  ayahTo?: number;
  juz?: number;
  tuhfaVerse?: number;
  grade?: number;
  notes?: string;
}): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_progress_record", { p_data: input });
}

/* ---------------------------------------------------------- relationships --- */

export function createInvite(
  kind: "teacher_invite" | "guardian_invite" | "student_link",
  options: { studentId?: string; role?: "guardian" | "teacher" } = {},
): Promise<{ code: string; expiresAt: string }> {
  return rpc("thimar_v2_invite_create", {
    p_kind: kind,
    p_student: options.studentId ?? null,
    p_role: options.role ?? null,
  });
}

export function acceptInvite(code: string): Promise<Bootstrap> {
  return rpc<Bootstrap>("thimar_v2_invite_accept", { p_code: code });
}

export function linkByUsername(
  studentId: string,
  account: string,
  role: "guardian" | "teacher" = "teacher",
): Promise<{ ok: boolean; status: string }> {
  return rpc("thimar_v2_link_by_username", {
    p_student: studentId,
    p_username: account,
    p_role: role,
  });
}

export function acceptRelationship(id: string): Promise<Bootstrap> {
  return rpc<Bootstrap>("thimar_v2_relationship_accept", { p_id: id });
}

export type Relationship = {
  id: string;
  profileId: string;
  name: string;
  role: "guardian" | "teacher";
  status: "invited" | "pending" | "active" | "revoked" | "rejected";
  permissions: { view_progress?: boolean; edit_progress?: boolean } | null;
  createdAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
};

export function studentRelationships(studentId: string): Promise<Relationship[]> {
  return rpc<Relationship[]>("thimar_v2_student_relationships", { p_student: studentId });
}

export type PendingInvite = {
  id: string;
  studentId: string;
  studentName: string;
  role: "guardian" | "teacher";
  createdAt: string;
};

export function pendingRelationships(): Promise<PendingInvite[]> {
  return rpc<PendingInvite[]>("thimar_v2_pending_relationships");
}

export function setRelationshipPermissions(
  id: string,
  permissions: { view_progress: boolean; edit_progress: boolean },
): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_relationship_permissions", { p_id: id, p_permissions: permissions });
}

export function revokeRelationship(id: string): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_relationship_revoke", { p_id: id });
}

export function transferStudent(
  studentId: string,
  fromProfileId: string | null,
  toEmail: string,
): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_student_transfer", {
    p_student: studentId,
    p_from_profile: fromProfileId,
    p_to_email: toEmail,
  });
}

/* --------------------------------------------------------------------- QR --- */

export function issueQr(
  studentId: string,
  fields?: Record<string, boolean>,
  ttlDays = 365,
): Promise<{ token: string }> {
  return rpc("thimar_v2_qr_issue", {
    p_student: studentId,
    p_fields: fields ?? null,
    p_ttl_days: ttlDays,
  });
}

export function revokeQr(studentId: string): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_qr_revoke", { p_student: studentId });
}

export function resolveQr(token: string): Promise<{
  ok: boolean;
  reason?: string;
  student?: Partial<V2Student>;
}> {
  return rpc("thimar_v2_qr_resolve", { p_token: token });
}

/* ---------------------------------------------------------- activity/devices - */

export function touchActivity(
  kind: "login" | "logout" | "student_updated" | "progress_recorded" = "login",
  platform = "web",
): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_activity_touch", { p_kind: kind, p_platform: platform });
}

export function activitySummary(inactiveDays = INACTIVE_DAYS): Promise<ActivitySummary> {
  return rpc<ActivitySummary>("thimar_v2_activity_summary", { p_inactive_days: inactiveDays });
}

export function registerDevice(): Promise<{ ok: boolean }> {
  const deviceId =
    (window as unknown as { ThimarNative?: { deviceId?: () => string } })?.ThimarNative?.deviceId?.() ||
    localDeviceId();
  const platform = /Android/i.test(navigator.userAgent)
    ? "android"
    : /iPhone|iPad/i.test(navigator.userAgent)
      ? "ios"
      : "web";
  return rpc("thimar_v2_device_register", {
    p_device_id: deviceId,
    p_platform: platform,
    p_label: navigator.userAgent.slice(0, 80),
  });
}

export function revokeDevice(deviceId: string): Promise<{ ok: boolean }> {
  return rpc("thimar_v2_device_revoke", { p_device_id: deviceId });
}

function localDeviceId(): string {
  const key = "thimar.v2.device";
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return "web-unknown";
  }
}

/* ------------------------------------------------------------ legacy link -- */

export function claimLegacyAccount(username: string, password: string): Promise<Bootstrap> {
  return rpc<Bootstrap>("thimar_v2_claim_legacy", {
    p_username: username,
    p_password: password,
  });
}

/* ------------------------------------------------------------- migration --- */

export type MigrationReport = {
  legacyAccounts: number;
  legacyStudents: number;
  legacyTeachers: number;
  legacyGuardians: number;
  legacyTasmeeSessions: number;
  authUsers: number;
  profiles: number;
  linkedLegacy: number;
  studentsV2: number;
  credentials: number;
  relationships: number;
  progressRows: number;
};

export function migrationReport(): Promise<MigrationReport> {
  return rpc<MigrationReport>("thimar_v2_migration_report");
}

export const ROLE_LABELS: Record<V2Role, string> = {
  student: "طالب",
  guardian: "ولي أمر",
  teacher: "معلم",
  admin: "مسؤول",
};

export const STATUS_LABELS: Record<AccountStatus, string> = {
  active: "نشط",
  inactive: "غير نشط",
  never_logged_in: "لم يسجل الدخول بعد",
  suspended: "موقوف",
};
