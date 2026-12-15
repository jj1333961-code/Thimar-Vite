import { useState, type CSSProperties, type FormEvent } from "react";
import { findAccountByUsername, login, type Account } from "../lib/auth";
import { showFloatingToast } from "../lib/floatingToast";
import {
  beginOAuth,
  exchangeLegacySession,
  signInWithEmail,
  signInWithUsername,
  signUpWithEmail,
} from "../lib/accountsV2";
import { requestPasswordReset, resetPasswordWithDevice } from "../lib/cloud";
import { loadSettings, resolveLanguage } from "../lib/appStore";
import { t } from "../lib/i18n";
import { BrandMark, EyeIcon, LockIcon, UserIcon } from "./ui";

export default function LoginPage({
  onLoggedIn,
  onPending,
  onFeedback,
  initialError = "",
}: {
  onLoggedIn: (account: Account) => void;
  onPending: (account: Account) => void;
  onFeedback: () => void;
  initialError?: string;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState(initialError ? oauthErrorText(initialError) : "");
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetUsername, setResetUsername] = useState("");
  const [resetContact, setResetContact] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [v2Open, setV2Open] = useState(false);
  const [v2Mode, setV2Mode] = useState<"email" | "signup" | "username">("email");
  const [v2Email, setV2Email] = useState("");
  const [v2Password, setV2Password] = useState("");
  const [v2FullName, setV2FullName] = useState("");
  const [v2Student, setV2Student] = useState("");
  const [v2Message, setV2Message] = useState("");
  const [v2Busy, setV2Busy] = useState(false);
  const lang = resolveLanguage(loadSettings().language);
  const L = (key: string) => t(lang, key);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError(L("login.errorEmpty"));
      return;
    }
    setBusy(true);
    const result = await login(username, password, remember);
    setBusy(false);
    if (result.status === "error") {
      setError(result.message ?? "");
      return;
    }
    setError("");
    if (result.status === "pending") {
      if (result.account) onPending(result.account);
      return;
    }
    if (result.account) {
      showFloatingToast(`تم تسجيل الدخول — أهلًا ${result.account.fullName}`, "success");
      onLoggedIn(result.account);
    }
  }

  /* جهاز موثوق: السر محفوظ من تفويض سابق على هذا الجهاز نفسه. */
  function trustedDeviceSecret(username: string): { accountId: string; secret: string; deviceId: string } | null {
    const account = findAccountByUsername(username);
    if (!account) return null;
    try {
      const secret = localStorage.getItem(`thimar.deviceSecret.${account.id}`);
      if (!secret) return null;
      const nativeDeviceId = (window as any)?.ThimarNative?.deviceId?.();
      return {
        accountId: account.id,
        secret,
        deviceId: typeof nativeDeviceId === "string" && nativeDeviceId ? nativeDeviceId : `web-${account.id}`,
      };
    } catch {
      return null;
    }
  }

  const circleStyle: CSSProperties = {
    width: 58,
    height: 58,
    borderRadius: "50%",
    border: "1px solid var(--border)",
    background: "var(--card)",
    display: "grid",
    placeItems: "center",
    cursor: "pointer",
    boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
    padding: 0,
  };

  async function finishV2(action: () => Promise<unknown>) {
    setV2Busy(true);
    setV2Message("");
    try {
      const outcome = await action();
      if (outcome === "CONFIRM_EMAIL") {
        setV2Message("تم إنشاء الحساب. أكّد الرابط الذي وصل بريدك ثم سجّل الدخول.");
        return;
      }
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      showFloatingToast(`تم تسجيل الدخول — أهلًا ${bridged.account.fullName}`, "success");
      onLoggedIn(bridged.account);
    } catch (cause) {
      setV2Message(v2Error(cause));
    } finally {
      setV2Busy(false);
    }
  }

  async function handleRequestReset() {
    if (!resetUsername.trim()) {
      setResetMessage("اكتب اسم المستخدم.");
      return;
    }
    if (!resetContact.trim()) {
      setResetMessage("اكتب وسيلة تواصل (جوال أو بريد) ليصلك الرد.");
      return;
    }
    setResetBusy(true);
    await requestPasswordReset(resetUsername.trim(), resetContact.trim());
    setResetBusy(false);
    setResetMessage("تم إرسال الطلب. إن كان الحساب موجودًا فسيصل الرد على وسيلة التواصل التي كتبتها.");
  }

  async function handleDeviceReset() {
    if (resetPassword.length < 8) {
      setResetMessage("كلمة المرور الجديدة 8 أحرف على الأقل.");
      return;
    }
    if (resetPassword !== resetConfirm) {
      setResetMessage("تأكيد كلمة المرور غير مطابق.");
      return;
    }
    const trusted = trustedDeviceSecret(resetUsername.trim());
    if (!trusted) {
      setResetMessage("هذا الجهاز غير موثوق لهذا الحساب. استخدم طلب الاستعادة من المسؤول.");
      return;
    }
    setResetBusy(true);
    const result = await resetPasswordWithDevice({
      username: resetUsername.trim(),
      deviceId: trusted.deviceId,
      deviceSecret: trusted.secret,
      newPassword: resetPassword,
    });
    setResetBusy(false);
    if (!result.ok) {
      setResetMessage(
        result.code === "NETWORK"
          ? "تحتاج اتصالًا بالإنترنت لاستعادة كلمة المرور."
          : "تعذّرت الاستعادة. استخدم طلب الاستعادة من المسؤول.",
      );
      return;
    }
    setResetMessage("تم تعيين كلمة المرور الجديدة. يمكنك تسجيل الدخول الآن.");
    setResetPassword("");
    setResetConfirm("");
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
          <div className="login-veil" aria-hidden="true" />

        <section className="form-pane">
          <div className="brand-row">
            <BrandMark size={44} />
            <div className="brand-row-text">
              <span className="wordmark">{L("app.name")}</span>
            </div>
          </div>

          <div className="form-head login-head">
            <h1 className="login-cta-title">تسجّل الدخول</h1>
          </div>


          <form onSubmit={handleSubmit} className="stack" noValidate>
            <div className="field">
              <label className="field-label" htmlFor="login-username">
                {L("login.username")}
              </label>
              <div className="input-wrap">
                <span className="input-icon">
                  <UserIcon />
                </span>
                <input
                  id="login-username"
                  className="input has-icon"
                  type="text"
                  autoComplete="username"
                  placeholder={L("login.usernamePlaceholder")}
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    setError("");
                  }}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="login-password">
                {L("login.password")}
              </label>
              <div className="input-wrap">
                <span className="input-icon">
                  <LockIcon />
                </span>
                <input
                  id="login-password"
                  className="input has-icon has-action"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError("");
                  }}
                />
                <button
                  type="button"
                  className={`input-action${showPassword ? " is-shown" : ""}`}
                  aria-label={showPassword ? L("login.hidePassword") : L("login.showPassword")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <EyeIcon />
                </button>
              </div>
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              <span className="check-box" aria-hidden="true" />
              <span className="check-text">
                {L("login.remember")}
                <small>{L("login.rememberSub")}</small>
              </span>
            </label>

            {error && (
              <div
                role="alert"
                aria-live="assertive"
                style={{
                  position: "fixed",
                  top: "calc(12px + env(safe-area-inset-top))",
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 10000,
                  width: "max-content",
                  maxWidth: "calc(100vw - 32px)",
                  padding: "12px 20px",
                  borderRadius: 14,
                  background: "rgba(180, 72, 60, 0.96)",
                  color: "#fff",
                  fontSize: 14,
                  fontWeight: 700,
                  lineHeight: 1.6,
                  textAlign: "center",
                  boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
                  direction: "rtl",
                }}
              >
                {error}
              </div>
            )}

            <button
type="submit"
              className="btn btn-primary btn-block btn-lg"
              disabled={busy}
            >
              {L("login.submit")}
            </button>
          </form>


          <div
            className="login-circles"
            style={{
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              gap: 18,
              marginTop: 22,
            }}
          >
            <button
              type="button"
              aria-label="تسجيل الدخول بجوجل"
              title="تسجيل الدخول بجوجل"
              onClick={() => void beginOAuth("google").catch((cause) => setError(v2Error(cause)))}
              style={circleStyle}
            >
              <svg width={26} height={26} viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.6Z" />
                <path fill="#34A853" d="M12 23c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3A11 11 0 0 0 12 23Z" />
                <path fill="#FBBC05" d="M5.6 13.7a6.6 6.6 0 0 1 0-4.2v-3H1.8a11 11 0 0 0 0 10.2l3.8-3Z" />
                <path fill="#EA4335" d="M12 5.4c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11 11 0 0 0 1.8 6.5l3.8 3A6.5 6.5 0 0 1 12 5.4Z" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="تسجيل الدخول بفيسبوك"
              title="تسجيل الدخول بفيسبوك"
              onClick={() => {
                setV2Message("");
                void beginOAuth("facebook").catch((cause) =>
                  setV2Message(
                    /not enabled|provider/i.test(String(cause))
                      ? "فيسبوك غير مفعّل بعد في إعدادات المشروع."
                      : v2Error(cause),
                  ),
                );
              }}
              style={{ ...circleStyle, color: "#1877F2", borderColor: "#1877F2" }}
            >
              <svg width={26} height={26} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.3v7A10 10 0 0 0 22 12Z" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="تسجيل الدخول بالبريد الإلكتروني"
              title="تسجيل الدخول بالبريد الإلكتروني"
              onClick={() => {
                setV2Mode("email");
                setV2Open(true);
                setV2Message("");
              }}
              style={circleStyle}
            >
              <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="3" />
                <path d="m4 7 8 6 8-6" />
              </svg>
            </button>
          </div>

          {!v2Open && v2Message ? <p className="muted" style={{ textAlign: "center", marginTop: 12 }}>{v2Message}</p> : null}

          <p style={{ textAlign: "center", marginTop: 14 }}>
            <button type="button" className="link-mini" onClick={onFeedback}>
              {L("login.feedback")}
            </button>
          </p>
        </section>
      </div>

      {v2Open ? (
        <div className="modal-backdrop" onClick={() => setV2Open(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>الدخول إلى ثمار</h3>
            <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
              <button
                type="button"
                className={v2Mode === "email" ? "primary-button" : "ghost-button"}
                onClick={() => { setV2Mode("email"); setV2Message(""); }}
              >
                دخول بالبريد
              </button>
              <button
                type="button"
                className={v2Mode === "signup" ? "primary-button" : "ghost-button"}
                onClick={() => { setV2Mode("signup"); setV2Message(""); }}
              >
                حساب جديد
              </button>
              <button
                type="button"
                className={v2Mode === "username" ? "primary-button" : "ghost-button"}
                onClick={() => { setV2Mode("username"); setV2Message(""); }}
              >
                اسم المستخدم
              </button>
            </div>

            {v2Mode === "email" ? (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!v2Email.trim() || v2Password.length < 8) {
                    setV2Message("أدخل البريد وكلمة مرور 8 أحرف على الأقل.");
                    return;
                  }
                  void finishV2(() => signInWithEmail(v2Email, v2Password));
                }}
              >
                <label>
                  <span>البريد الإلكتروني</span>
                  <input type="email" autoComplete="email" value={v2Email} onChange={(event) => setV2Email(event.target.value)} />
                </label>
                <label>
                  <span>كلمة المرور</span>
                  <input type="password" autoComplete="current-password" value={v2Password} onChange={(event) => setV2Password(event.target.value)} />
                </label>
                <button type="submit" className="primary-button" disabled={v2Busy}>دخول</button>
              </form>
            ) : v2Mode === "signup" ? (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (v2FullName.trim().length < 3) {
                    setV2Message("اكتب اسمك الكامل ليظهر في أعلى التطبيق.");
                    return;
                  }
                  if (!v2Email.trim() || v2Password.length < 8) {
                    setV2Message("أدخل البريد وكلمة مرور 8 أحرف على الأقل.");
                    return;
                  }
                  void finishV2(async () => {
                    const result = await signUpWithEmail(v2Email, v2Password, v2FullName);
                    return result.needsConfirmation ? "CONFIRM_EMAIL" : undefined;
                  });
                }}
              >
                <label>
                  <span>الاسم الكامل</span>
                  <input
                    autoComplete="name"
                    value={v2FullName}
                    onChange={(event) => setV2FullName(event.target.value)}
                    placeholder="مثال: عبد الله محمد"
                  />
                </label>
                <label>
                  <span>البريد الإلكتروني</span>
                  <input type="email" autoComplete="email" value={v2Email} onChange={(event) => setV2Email(event.target.value)} />
                </label>
                <label>
                  <span>كلمة المرور</span>
                  <input type="password" autoComplete="new-password" value={v2Password} onChange={(event) => setV2Password(event.target.value)} />
                </label>
                <button type="submit" className="primary-button" disabled={v2Busy}>إنشاء الحساب والدخول</button>
              </form>
            ) : (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!v2Student.trim() || !v2Password) {
                    setV2Message("أدخل اسم المستخدم وكلمة المرور.");
                    return;
                  }
                  void finishV2(() => signInWithUsername(v2Student, v2Password));
                }}
              >
                <label>
                  <span>اسم المستخدم</span>
                  <input autoComplete="username" value={v2Student} onChange={(event) => setV2Student(event.target.value.toLowerCase())} />
                </label>
                <label>
                  <span>كلمة المرور</span>
                  <input type="password" autoComplete="current-password" value={v2Password} onChange={(event) => setV2Password(event.target.value)} />
                </label>
                <button type="submit" className="primary-button" disabled={v2Busy}>دخول</button>
              </form>
            )}

            {v2Message ? <p className="muted">{v2Message}</p> : null}

            <p className="muted" style={{ marginTop: 10 }}>
              الدخول مباشر بجوجل أو فيسبوك أو البريد. حساب المعلم يُضيف طلابه من الإعدادات ← الحساب.
            </p>
          </div>
        </div>
      ) : null}


      {resetOpen ? (
        <div className="modal-backdrop" onClick={() => setResetOpen(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>استعادة كلمة المرور</h3>
            <p className="muted">
              من جهاز سبق أن سجّلت الدخول عليه يمكنك تعيين كلمة مرور جديدة فورًا.
              وإلا أرسل طلبًا يصل إلى مسؤول التطبيق.
            </p>
            <label>
              <span>اسم المستخدم</span>
              <input value={resetUsername} onChange={(event) => setResetUsername(event.target.value)} />
            </label>
            <label>
              <span>وسيلة التواصل (لطلب الاستعادة)</span>
              <input
                value={resetContact}
                onChange={(event) => setResetContact(event.target.value)}
                placeholder="جوال أو بريد"
              />
            </label>
            <div className="form-actions">
              <button type="button" className="ghost-button" disabled={resetBusy} onClick={() => void handleRequestReset()}>
                إرسال طلب للمسؤول
              </button>
            </div>
            <hr style={{ opacity: 0.25, margin: "14px 0" }} />
            <p className="muted">أو على هذا الجهاز:</p>
            <label>
              <span>كلمة المرور الجديدة</span>
              <input
                type="password"
                value={resetPassword}
                onChange={(event) => setResetPassword(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            <label>
              <span>تأكيد كلمة المرور</span>
              <input
                type="password"
                value={resetConfirm}
                onChange={(event) => setResetConfirm(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            {resetMessage ? <p className="muted">{resetMessage}</p> : null}
            <div className="form-actions">
              <button type="button" className="primary-button" disabled={resetBusy} onClick={() => void handleDeviceReset()}>
                تعيين كلمة المرور
              </button>
              <button type="button" className="ghost-button" onClick={() => setResetOpen(false)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function oauthErrorText(raw: string): string {
  const value = String(raw || "");
  if (/access_denied|denied/i.test(value)) {
    return "تم إلغاء تسجيل الدخول من مزوّد الهوية. أعد المحاولة واختر حسابك.";
  }
  if (/provider is not enabled/i.test(value)) {
    return "هذه الوسيلة غير مفعّلة في إعدادات المشروع بعد.";
  }
  if (/invalid request|redirect/i.test(value)) {
    return "رابط العودة غير مسجّل لدى المزوّد. أعد المحاولة أو استخدم البريد الإلكتروني.";
  }
  return "تعذّر إكمال تسجيل الدخول عبر المزوّد. أعد المحاولة أو استخدم البريد الإلكتروني.";
}

function v2Error(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  if (raw === "CONFIRM_EMAIL") return "تم إنشاء الحساب. افتح بريدك وأكد الرابط ثم سجّل الدخول.";
  if (raw === "RESET_SENT") return "إن كان البريد مسجلًا فسيصلك رابط استعادة كلمة المرور.";
  const map: Record<string, string> = {
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحة.",
    USERNAME_TAKEN: "اسم المستخدم مستخدم بالفعل — اختر اسمًا آخر.",
    WEAK_PASSWORD: "كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.",
    AUTH_UPDATE_FAILED: "تعذّر حفظ كلمة المرور. أعد المحاولة.",
    TOO_MANY_ATTEMPTS: "محاولات كثيرة. انتظر ربع ساعة ثم أعد المحاولة.",
    UNAUTHENTICATED: "تحتاج تسجيل الدخول أولًا.",
    SESSION_FAILED: "تعذّر إتمام الجلسة. أعد المحاولة.",
    SESSION_EXCHANGE_FAILED: "تعذّر فتح جلسة التطبيق. أعد المحاولة.",
    ACCOUNT_NOT_ACTIVE: "الحساب موقوف أو غير مفعّل.",
    EMAIL_NOT_CONFIRMED: "أكد بريدك الإلكتروني أولًا.",
    Invalid: "بيانات الدخول غير صحيحة.",
  };
  if (map[raw]) return map[raw];
  if (/email not confirmed/i.test(raw)) return "أكد بريدك الإلكتروني أولًا.";
  if (/invalid login credentials/i.test(raw)) return "البريد أو كلمة المرور غير صحيحة.";
  if (/provider is not enabled/i.test(raw)) return "هذه الوسيلة غير مفعّلة في إعدادات المشروع بعد.";
  return "تعذّر تسجيل الدخول. تحقق من البيانات والاتصال.";
}
