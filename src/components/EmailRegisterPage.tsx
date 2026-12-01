import { useState, type FormEvent } from "react";
import { cloud } from "../lib/cloud";
import { BrandMark, BackIcon } from "./ui";

export default function EmailRegisterPage({ onBack }: { onBack: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (fullName.trim().length < 3) {
      setError("اكتب اسمك الكامل.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      setError("أدخل بريداً إلكترونياً صحيحاً.");
      return;
    }
    if (password.length < 8) {
      setError("كلمة المرور يجب أن تكون 8 أحرف على الأقل.");
      return;
    }
    if (password !== confirmPassword) {
      setError("تأكيد كلمة المرور غير مطابق.");
      return;
    }

    setBusy(true);
    const { data, error: signUpError } = await cloud.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName.trim() },
        emailRedirectTo: window.location.origin + window.location.pathname,
      },
    });
    setBusy(false);

    if (signUpError) {
      setError(
        signUpError.message.toLowerCase().includes("already registered")
          ? "هذا البريد مسجل بالفعل. سجّل الدخول بدلاً من إنشاء حساب جديد."
          : "تعذّر إنشاء الحساب. تحقق من إعدادات البريد وحاول مرة أخرى.",
      );
      return;
    }

    if (data.session) {
      setMessage("تم إنشاء الحساب. جارٍ إكمال تسجيل الدخول...");
    } else {
      setMessage("تم إرسال رسالة تأكيد إلى بريدك الإلكتروني. افتح الرسالة وأكّد البريد، ثم ارجع إلى ثمار.");
    }
  }

  return (
    <div className="reg-shell">
      <div className="reg-topbar">
        <button type="button" className="link-back" onClick={onBack}>
          <BackIcon />
          <span>العودة إلى تسجيل الدخول</span>
        </button>
        <div className="reg-brand">
          <BrandMark size={34} />
          <span>ثمار</span>
        </div>
      </div>
      <div className="reg-wrap">
        <form className="reg-card" onSubmit={submit} noValidate>
          <div className="reg-head">
            <p className="eyebrow">حساب موحّد</p>
            <h1 className="reg-title">إنشاء حساب جديد</h1>
            <p className="reg-sub">أدخل اسمك الكامل وبريدك الإلكتروني وكلمة المرور، ثم يمكنك الدخول مباشرةً.</p>
          </div>
          <div className="stack">
            <div className="field">
              <label className="field-label" htmlFor="email-register-name">الاسم الكامل</label>
              <input id="email-register-name" className="input" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="الاسم كما سيظهر في ثمار" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="email-register-email">البريد الإلكتروني</label>
              <input id="email-register-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="email-register-password">كلمة المرور</label>
              <input id="email-register-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8 أحرف على الأقل" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="email-register-confirm">تأكيد كلمة المرور</label>
              <input id="email-register-confirm" className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            </div>
            {error ? <div className="alert" role="alert">{error}</div> : null}
            {message ? <div className="alert alert-soft" role="status">{message}</div> : null}
            <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
              {busy ? "جارٍ إنشاء الحساب..." : "إنشاء الحساب"}
            </button>
            <button type="button" className="btn btn-ghost btn-block" onClick={onBack} disabled={busy}>لدي حساب بالفعل</button>
          </div>
        </form>
      </div>
    </div>
  );
}
