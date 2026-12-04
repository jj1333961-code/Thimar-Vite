import { useState } from "react";
import type { Account } from "../lib/auth";
import { login } from "../lib/auth";
import {
  exchangeLegacySession,
  signInWithUsername,
  signUpWithCredentials,
  updateProfile,
  provisionProfileLogin,
  type Bootstrap,
} from "../lib/accountsV2";
import PasswordInput from "./PasswordInput";
import PhoneField from "./PhoneField";
import { phoneRule, validateNationalPhone } from "../lib/phone";

type Mode = "signup" | "username";

/**
 * نافذة الدخول/إنشاء الحساب التي تُعرض عند طلب حفظ تغييرات أو فتح الألغاز
 * والتحديات. التسجيل بكتابة البيانات كاملة واسم مستخدم وكلمة مرور فقط،
 * وبالدولة وكود الاتصال ورقم الهاتف المضبوط لكل بلد.
 */
export default function AuthGate({
  reason,
  onClose,
  onAuthed,
}: {
  reason: string;
  onClose: () => void;
  onAuthed: (result: { account: Account; bootstrap?: Bootstrap }) => void;
}) {
  const [mode, setMode] = useState<Mode>("signup");
  const [fullName, setFullName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [country, setCountry] = useState("SA");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function finish(action: () => Promise<{ account: Account; bootstrap?: Bootstrap }>) {
    setBusy(true);
    setMessage("");
    try {
      const outcome = await action();
      onAuthed(outcome);
    } catch (cause) {
      setMessage(gateError(cause));
    } finally {
      setBusy(false);
    }
  }

  /** يفتح جلسة التطبيق لحساب أنشأه المسؤول (اسم مستخدم وكلمة مرور). */
  async function signInByPassword(): Promise<{ account: Account; bootstrap?: Bootstrap }> {
    try {
      const boot = await signInWithUsername(username.trim(), password);
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      return { account: bridged.account, bootstrap: boot };
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      if (!/INVALID_CREDENTIALS|MISSING_CREDENTIALS|TOO_MANY|ACCOUNT_NOT_ACTIVE|SESSION_FAILED/i.test(raw)) {
        throw cause;
      }
      /* حساب أُنشئ من لوحة المسؤول: ندخله عبر حساب الخادم بنفس اسم المستخدم. */
      const local = await login(username.trim(), password, true);
      if (local.status !== "ok" || !local.account) {
        throw new Error(local.status === "pending" ? "ACCOUNT_NOT_ACTIVE" : local.message || "INVALID_CREDENTIALS");
      }
      return { account: local.account };
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تسجيل الدخول">
      <div className="modal" style={{ maxWidth: 480 }}>
        <h3 style={{ marginBottom: 4 }}>سجّل الدخول لحفظ تغييراتك</h3>
        <p className="muted" style={{ marginTop: 0 }}>{reason}</p>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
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
            لدي حساب
          </button>
        </div>

        {mode === "signup" ? (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (fullName.trim().length < 3) {
                setMessage("اكتب اسمك الكامل ليظهر في أعلى التطبيق.");
                return;
              }
              if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
                setMessage("اختر تاريخ الميلاد.");
                return;
              }
              const phoneError = validateNationalPhone(country, phone);
              if (phoneError) {
                setMessage(phoneError);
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
              void finish(async () => {
                const boot = await signUpWithCredentials({
                  username,
                  password,
                  fullName: fullName.trim(),
                  birthDate,
                  phone: `${phoneRule(country).dial}${phone}`,
                });
                const bridged = await exchangeLegacySession();
                if (!bridged) throw new Error("SESSION_FAILED");
                return { account: bridged.account, bootstrap: boot };
              });
            }}
          >
            <label>
              <span>الاسم الكامل</span>
              <input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="مثال: عبد الله محمد" />
            </label>
            <label>
              <span>تاريخ الميلاد</span>
              <input type="date" max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={(event) => setBirthDate(event.target.value)} />
            </label>
            <PhoneField country={country} phone={phone} onCountryChange={setCountry} onPhoneChange={setPhone} />
            <label>
              <span>اسم المستخدم</span>
              <input dir="ltr" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} placeholder="abdullah_1" />
            </label>
            <label>
              <span>كلمة المرور</span>
              <PasswordInput autoComplete="new-password" value={password} onChange={setPassword} />
            </label>
            <label>
              <span>تأكيد كلمة المرور</span>
              <PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} />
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
              void finish(signInByPassword);
            }}
          >
            <label>
              <span>اسم المستخدم</span>
              <input autoComplete="username" dir="ltr" value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} />
            </label>
            <label>
              <span>كلمة المرور</span>
              <PasswordInput autoComplete="current-password" value={password} onChange={setPassword} />
            </label>
            <button type="submit" className="primary-button" disabled={busy}>دخول</button>
          </form>
        )}

        {message ? <p className="muted" style={{ marginTop: 10 }}>{message}</p> : null}

        <div className="form-actions" style={{ marginTop: 12 }}>
          <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>متابعة كزائر</button>
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
          التطبيق يعمل كاملًا بدون حساب. الدخول مطلوب فقط لربط تقدّمك ونتائجك
          وتغييراتك بحسابك، ويتيح لك مراسلة معلمك ومتابعة مهماتك وتقاريرك.
        </p>
      </div>
    </div>
  );
}

/** لحساب قديم بلا اسم مستخدم: نضيف له الدخول باسم المستخدم وكلمة المرور. */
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
          أضف لحسابك دخولًا باسم المستخدم وكلمة المرور لتستخدمه من أي جهاز.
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
            <PasswordInput autoComplete="new-password" value={password} onChange={setPassword} />
          </label>
          <label>
            <span>تأكيد كلمة المرور</span>
            <PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} />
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
    INVALID_FIELDS: "أكمل الاسم وتاريخ الميلاد ورقم الهاتف.",
    INVALID_PHONE: "رقم الهاتف غير صحيح للدولة المختارة.",
    TOO_MANY_ATTEMPTS: "محاولات كثيرة. انتظر ربع ساعة ثم أعد المحاولة.",
    AUTH_CREATE_FAILED: "تعذّر إنشاء الحساب. أعد المحاولة.",
    SESSION_FAILED: "تعذّر فتح الجلسة. أعد المحاولة.",
    SESSION_EXCHANGE_FAILED: "تعذّر فتح جلسة التطبيق. أعد المحاولة.",
    ACCOUNT_NOT_ACTIVE: "الحساب موقوف أو غير مفعّل.",
  };
  if (map[raw]) return map[raw];
  return "تعذّر إتمام العملية. تحقق من البيانات والاتصال.";
}
