import { useState } from "react";
import type { Account } from "../lib/auth";
import {
  beginOAuth,
  exchangeLegacySession,
  signInWithEmail,
  signInWithUsername,
  signUpWithEmail,
  updateProfile,
  provisionProfileLogin,
  type Bootstrap,
} from "../lib/accountsV2";

type Mode = "email" | "signup" | "username";

/**
 * نافذة الدخول التي تُعرض عند طلب حفظ تغييرات أو فتح الألغاز والتحديات.
 * الدخول بجوجل أو فيسبوك أو البريد أو باسم المستخدم وكلمة المرور.
 */
export default function AuthGate({
  reason,
  onClose,
  onAuthed,
}: {
  reason: string;
  onClose: () => void;
  onAuthed: (result: { account: Account; bootstrap: Bootstrap }) => void;
}) {
  const [mode, setMode] = useState<Mode>("email");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function finish(action: () => Promise<Bootstrap | "CONFIRM_EMAIL">) {
    setBusy(true);
    setMessage("");
    try {
      const outcome = await action();
      if (outcome === "CONFIRM_EMAIL") {
        setMessage("تم إنشاء الحساب. افتح بريدك وأكّد الرابط ثم سجّل الدخول.");
        return;
      }
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      onAuthed({ account: bridged.account, bootstrap: outcome });
    } catch (cause) {
      setMessage(gateError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تسجيل الدخول">
      <div className="modal" style={{ maxWidth: 460 }}>
        <h3 style={{ marginBottom: 4 }}>سجّل الدخول لحفظ تغييراتك</h3>
        <p className="muted" style={{ marginTop: 0 }}>{reason}</p>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            className="ghost-button"
            disabled={busy}
            onClick={() => void beginOAuth("google").catch((cause) => setMessage(gateError(cause)))}
          >
            الدخول بجوجل
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={busy}
            onClick={() => void beginOAuth("facebook").catch((cause) => setMessage(gateError(cause)))}
          >
            الدخول بفيسبوك
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            className={mode === "email" ? "primary-button" : "ghost-button"}
            onClick={() => { setMode("email"); setMessage(""); }}
          >
            البريد الإلكتروني
          </button>
          <button
            type="button"
            className={mode === "signup" ? "primary-button" : "ghost-button"}
            onClick={() => { setMode("signup"); setMessage(""); }}
          >
            حساب جديد
          </button>
          <button
            type="button"
            className={mode === "username" ? "primary-button" : "ghost-button"}
            onClick={() => { setMode("username"); setMessage(""); }}
          >
            اسم المستخدم
          </button>
        </div>

        {mode === "email" ? (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (!email.trim() || password.length < 8) {
                setMessage("أدخل البريد وكلمة مرور 8 أحرف على الأقل.");
                return;
              }
              void finish(() => signInWithEmail(email, password));
            }}
          >
            <label>
              <span>البريد الإلكتروني</span>
              <input type="email" autoComplete="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label>
              <span>كلمة المرور</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button type="submit" className="primary-button" disabled={busy}>دخول</button>
          </form>
        ) : mode === "signup" ? (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (fullName.trim().length < 3) {
                setMessage("اكتب اسمك الكامل ليظهر في أعلى التطبيق.");
                return;
              }
              if (!email.trim() || password.length < 8) {
                setMessage("أدخل البريد وكلمة مرور 8 أحرف على الأقل.");
                return;
              }
              void finish(async () => {
                const result = await signUpWithEmail(email, password, fullName);
                return result.needsConfirmation ? "CONFIRM_EMAIL" : (result.bootstrap as Bootstrap);
              });
            }}
          >
            <label>
              <span>الاسم الكامل</span>
              <input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="مثال: عبد الله محمد" />
            </label>
            <label>
              <span>البريد الإلكتروني</span>
              <input type="email" autoComplete="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label>
              <span>كلمة المرور</span>
              <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button type="submit" className="primary-button" disabled={busy}>إنشاء الحساب والدخول</button>
          </form>
        ) : (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (!username.trim() || !password) {
                setMessage("أدخل اسم المستخدم وكلمة المرور.");
                return;
              }
              void finish(() => signInWithUsername(username, password));
            }}
          >
            <label>
              <span>اسم المستخدم</span>
              <input autoComplete="username" dir="ltr" value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} />
            </label>
            <label>
              <span>كلمة المرور</span>
              <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button type="submit" className="primary-button" disabled={busy}>دخول</button>
          </form>
        )}

        {message ? <p className="muted" style={{ marginTop: 10 }}>{message}</p> : null}

        <div className="form-actions" style={{ marginTop: 12 }}>
          <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>متابعة كزائر</button>
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
          التطبيق يعمل كاملًا بدون حساب. الدخول مطلوب فقط لربط تقدّمك ونتائجك وتغييراتك بحسابك،
          ويمكنك إضافة أكثر من حساب والتبديل بينها من الإعدادات.
        </p>
      </div>
    </div>
  );
}

/** بعد أول دخول بجوجل/فيسبوك/البريد: اسم المستخدم وكلمة المرور للدخول بهما لاحقًا. */
export function ProfileSetupModal({
  initialName,
  onDone,
  onSkip,
}: {
  initialName: string;
  onDone: () => void;
  onSkip: () => void;
}) {
  const [fullName, setFullName] = useState(initialName === "مستخدم ثمار" ? "" : initialName);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setMessage("");
    if (fullName.trim().length < 3) {
      setMessage("اكتب اسمك الكامل ليظهر في أعلى التطبيق.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
      setMessage("اسم المستخدم من 3 إلى 32 حرفًا لاتينيًا (حروف صغيرة وأرقام و . _ -).");
      return;
    }
    if (password.length < 8) {
      setMessage("كلمة المرور 8 أحرف على الأقل.");
      return;
    }
    if (password !== confirm) {
      setMessage("تأكيد كلمة المرور غير مطابق.");
      return;
    }
    setBusy(true);
    try {
      await provisionProfileLogin({ username, password });
      await updateProfile({ displayName: fullName.trim() });
      onDone();
    } catch (cause) {
      setMessage(gateError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="بيانات الدخول">
      <div className="modal" style={{ maxWidth: 440 }}>
        <h3 style={{ marginBottom: 4 }}>اسم المستخدم وكلمة المرور</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          بعد التسجيل بجوجل أو فيسبوك أو البريد نضيف لك دخولًا باسم المستخدم وكلمة المرور،
          فتستطيع الدخول بهما من أي جهاز. تبقى طريقة التسجيل الأصلية تعمل أيضًا.
        </p>
        <div className="stack">
          <label>
            <span>الاسم الكامل</span>
            <input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="مثال: عبد الله محمد" />
          </label>
          <label>
            <span>اسم المستخدم</span>
            <input dir="ltr" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} placeholder="abdullah_1" />
          </label>
          <label>
            <span>كلمة المرور</span>
            <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <label>
            <span>تأكيد كلمة المرور</span>
            <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
          </label>
          {message ? <p className="muted">{message}</p> : null}
          <div className="form-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>حفظ</button>
            <button type="button" className="ghost-button" disabled={busy} onClick={onSkip}>لاحقًا</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function gateError(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  const map: Record<string, string> = {
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحة.",
    USERNAME_TAKEN: "اسم المستخدم مستخدم بالفعل — اختر اسمًا آخر.",
    INVALID_USERNAME: "اسم المستخدم من 3 إلى 32 حرفًا لاتينيًا.",
    WEAK_PASSWORD: "كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.",
    TOO_MANY_ATTEMPTS: "محاولات كثيرة. انتظر ربع ساعة ثم أعد المحاولة.",
    SESSION_FAILED: "تعذّر فتح الجلسة. أعد المحاولة.",
    SESSION_EXCHANGE_FAILED: "تعذّر فتح جلسة التطبيق. أعد المحاولة.",
    ACCOUNT_NOT_ACTIVE: "الحساب موقوف أو غير مفعّل.",
  };
  if (map[raw]) return map[raw];
  if (/email not confirmed/i.test(raw)) return "أكد بريدك الإلكتروني أولًا.";
  if (/invalid login credentials/i.test(raw)) return "البريد أو كلمة المرور غير صحيحة.";
  if (/provider is not enabled/i.test(raw)) return "هذه الوسيلة غير مفعّلة في إعدادات المشروع بعد.";
  return "تعذّر تسجيل الدخول. تحقق من البيانات والاتصال.";
}
