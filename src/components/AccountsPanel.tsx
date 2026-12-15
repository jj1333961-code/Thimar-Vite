import { useCallback, useEffect, useState } from "react";
import { SectionCard, EmptyState } from "./dashboard/ui";
import { accountTypeLabel, loadAccounts, login, signOut, startGuestSession, type Account } from "../lib/auth";
import PasswordInput from "./PasswordInput";
import PhoneField from "./PhoneField";
import { phoneRule, validateNationalPhone } from "../lib/phone";
import {
  activeSavedAccount,
  exchangeLegacySession,
  signUpWithCredentials,
  savedAccounts,
  signInWithUsername,
  signOutAccount,
  signOutAll,
  switchToAccount,
  type SavedAccount,
} from "../lib/accountsV2";

const PROVIDER_LABEL: Record<SavedAccount["provider"], string> = {
  google: "جوجل",
  facebook: "فيسبوك",
  email: "بريد إلكتروني",
  student: "طالب",
};

/**
 * إدارة حسابات هذا الجهاز: إضافة حساب (جوجل/فيسبوك/بريد/اسم مستخدم وكلمة مرور)،
 * والتبديل بين الحسابات بسهولة، والخروج من حساب واحد أو من الجميع.
 */
export default function AccountsPanel({
  account,
  onChanged,
}: {
  account: Account;
  onChanged?: () => void;
}) {
  const [accounts, setAccounts] = useState<SavedAccount[]>(() => savedAccounts());
  const [current, setCurrent] = useState<SavedAccount | null>(() => activeSavedAccount());
  const [deviceAccounts, setDeviceAccounts] = useState<Account[]>(() => loadAccounts());
  const [form, setForm] = useState({ username: "", password: "" });
  const [signup, setSignup] = useState({
    fullName: "",
    birthDate: "",
    country: "SA",
    phone: "",
    username: "",
    password: "",
    confirm: "",
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshList = useCallback(() => {
    setAccounts(savedAccounts());
    setCurrent(activeSavedAccount());
    setDeviceAccounts(loadAccounts());
  }, []);

  useEffect(() => {
    refreshList();
  }, [account.id, refreshList]);

  function enter(next: Account) {
    window.dispatchEvent(new CustomEvent("thimar:switch-account", { detail: next }));
  }

  async function step(label: string, task: () => Promise<string | void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      const message = await task();
      refreshList();
      onChanged?.();
      if (message) setNotice(message);
    } catch (cause) {
      setError(panelError(cause));
    } finally {
      setBusy("");
    }
  }

  async function createAccount() {
    await step("signup", async () => {
      if (signup.fullName.trim().length < 3) throw new Error("FIELDS_NAME");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(signup.birthDate)) throw new Error("FIELDS_DATE");
      const phoneError = validateNationalPhone(signup.country, signup.phone);
      if (phoneError) throw new Error("FIELDS_PHONE");
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(signup.username)) throw new Error("FIELDS_USERNAME");
      if (signup.password.length < 8) throw new Error("FIELDS_PASSWORD");
      if (signup.password !== signup.confirm) throw new Error("FIELDS_CONFIRM");
      await signUpWithCredentials({
        username: signup.username,
        password: signup.password,
        fullName: signup.fullName.trim(),
        birthDate: signup.birthDate,
        phone: `${phoneRule(signup.country).dial}${signup.phone}`,
      });
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      setSignup({ fullName: "", birthDate: "", country: "SA", phone: "", username: "", password: "", confirm: "" });
      enter(bridged.account);
      return `تم إنشاء الحساب وحفظه على هذا الجهاز باسم ${signup.fullName.trim()}.`;
    });
  }

  async function addWithCredentials() {
    await step("credential", async () => {
      if (!form.username.trim() || !form.password) throw new Error("FIELDS");
      try {
        const result = await signInWithUsername(form.username, form.password);
        const bridged = await exchangeLegacySession();
        if (!bridged) throw new Error("SESSION_FAILED");
        setForm({ username: "", password: "" });
        enter(bridged.account);
        return `تم تسجيل الدخول بـ${result.profile.displayName}. صار الحساب محفوظًا في هذه القائمة.`;
      } catch (cause) {
        // حساب المسؤول أو أي حساب قديم على هذا الجهاز يدخل باسم المستخدم وكلمة المرور نفسيهما.
        const local = await login(form.username, form.password, true);
        if (local.status !== "ok" || !local.account) throw cause;
        setForm({ username: "", password: "" });
        enter(local.account);
        return `تم تسجيل الدخول بـ${local.account.fullName}.`;
      }
    });
  }

  return (
    <SectionCard
      title="الحساب"
      subtitle="أنشئ حسابًا جديدًا أو سجّل الدخول بحسابك على هذا الجهاز"
    >
      {accounts.length === 0 ? (
        <EmptyState
          title="لا حسابات محفوظة بعد"
          body="أنت تستخدم التطبيق كزائر. أضف حسابك الأول ليُحفظ تقدّمك وتغييراتك."
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {accounts.map((saved) => (
            <div
              key={saved.profileId}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "10px 12px",
                border: `1px solid ${saved.profileId === current?.profileId ? "var(--primary)" : "var(--border)"}`,
                borderRadius: 12,
              }}
            >
              <div>
                <strong>{saved.displayName}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {saved.email || "—"} · {PROVIDER_LABEL[saved.provider]}
                  {saved.profileId === current?.profileId ? " · الحساب الحالي" : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {saved.profileId !== current?.profileId ? (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      void step("switch", async () => {
                        await switchToAccount(saved.profileId);
                        const bridged = await exchangeLegacySession();
                        if (bridged) enter(bridged.account);
                        return `تم التبديل إلى ${saved.displayName}.`;
                      })
                    }
                  >
                    تبديل
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ghost-button"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void step("signout", async () => {
                      await signOutAccount(saved.profileId);
                      return "تم تسجيل الخروج من هذا الحساب.";
                    })
                  }
                >
                  خروج
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {deviceAccounts.length > 0 ? (
        <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
          <strong style={{ fontSize: 14 }}>حسابات هذا الجهاز</strong>
          <p className="muted" style={{ fontSize: 12, margin: 0 }}>
            بدّل بين أي حساب محفوظ على هذا الجهاز، أو اخرج من حساب واحد وادخل بغيره — بما فيه
            حساب المسؤول: يمكنك الخروج من وضع المسؤول والدخول بحساب آخر ثم العودة.
          </p>
          {deviceAccounts.map((local) => (
            <div
              key={local.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "10px 12px",
                border: `1px solid ${local.id === account.id ? "var(--primary)" : "var(--border)"}`,
                borderRadius: 12,
              }}
            >
              <div>
                <strong>{local.fullName}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  @{local.username} · {accountTypeLabel(local.type)}
                  {local.id === account.id ? " · الحساب الحالي" : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {local.id !== account.id ? (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setError("");
                      setNotice(`تم التبديل إلى ${local.fullName}.`);
                      enter(local);
                    }}
                  >
                    تبديل
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ghost-button"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void step("device-signout", async () => {
                      signOut();
                      const guest = startGuestSession();
                      enter(guest);
                      return "تم تسجيل الخروج من هذا الحساب. ادخل بحساب آخر من الأسفل أو من صفحة الدخول.";
                    })
                  }
                >
                  خروج
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <details className="account-disclosure" style={{ marginTop: 12 }}>
        <summary>
          <span>إنشاء حساب جديد</span>
          <span className="account-disclosure-arrow" aria-hidden="true">▾</span>
        </summary>
        <form
          className="stack"
          style={{ marginTop: 10 }}
          onSubmit={(event) => {
            event.preventDefault();
            void createAccount();
          }}
        >
          <label>
            <span>الاسم الكامل</span>
            <input autoComplete="name" value={signup.fullName} onChange={(event) => setSignup({ ...signup, fullName: event.target.value })} placeholder="مثال: عبد الله محمد" />
          </label>
          <label>
            <span>تاريخ الميلاد</span>
            <input type="date" value={signup.birthDate} onChange={(event) => setSignup({ ...signup, birthDate: event.target.value })} />
          </label>
          <PhoneField
            country={signup.country}
            phone={signup.phone}
            onCountryChange={(country) =>
              setSignup({ ...signup, country, phone: signup.phone.slice(0, phoneRule(country).length) })
            }
            onPhoneChange={(phone) => setSignup({ ...signup, phone })}
          />
          <label>
            <span>اسم المستخدم</span>
            <input dir="ltr" autoComplete="username" value={signup.username} onChange={(event) => setSignup({ ...signup, username: event.target.value.toLowerCase() })} />
          </label>
          <label>
            <span>كلمة المرور</span>
            <PasswordInput autoComplete="new-password" value={signup.password} onChange={(password) => setSignup({ ...signup, password })} />
          </label>
          <label>
            <span>تأكيد كلمة المرور</span>
            <PasswordInput autoComplete="new-password" value={signup.confirm} onChange={(confirm) => setSignup({ ...signup, confirm })} />
          </label>
          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={Boolean(busy)}>
              إنشاء الحساب وحفظه
            </button>
          </div>
        </form>
      </details>

      <details className="account-disclosure" style={{ marginTop: 10 }}>
        <summary>
          <span>تسجيل الدخول</span>
          <span className="account-disclosure-arrow" aria-hidden="true">▾</span>
        </summary>
        <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>
          يدخل من هنا أي حساب مسجّل — بما فيه حساب المسؤول — باسم المستخدم وكلمة المرور.
        </p>
      <form
        className="stack"
        style={{ marginTop: 10 }}
        onSubmit={(event) => {
          event.preventDefault();
          void addWithCredentials();
        }}
      >
        <label>
          <span>اسم المستخدم</span>
          <input
            dir="ltr"
            autoComplete="username"
            value={form.username}
            onChange={(event) => setForm({ ...form, username: event.target.value.toLowerCase() })}
          />
        </label>
        <label>
          <span>كلمة المرور</span>
          <PasswordInput
            autoComplete="current-password"
            value={form.password}
            onChange={(password) => setForm({ ...form, password })}
          />
        </label>
        <div className="form-actions">
          <button type="submit" className="primary-button" disabled={Boolean(busy)}>
            تسجيل الدخول وحفظ الحساب على هذا الجهاز
          </button>
        </div>
      </form>
      </details>

      {accounts.length > 0 ? (
        <button
          type="button"
          className="ghost-button"
          style={{ marginTop: 10 }}
          disabled={Boolean(busy)}
          onClick={() =>
            void step("signout-all", async () => {
              await signOutAll();
              return "تم تسجيل الخروج من جميع الحسابات على هذا الجهاز.";
            })
          }
        >
          خروج من جميع الحسابات
        </button>
      ) : null}

      {error ? <div className="alert" role="alert" style={{ marginTop: 10 }}>{error}</div> : null}
      {notice ? <div className="alert" role="status" style={{ marginTop: 10 }}>{notice}</div> : null}

      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
        لكل حساب جلسة مستقلة على هذا الجهاز، وتبقى بيانات كل حساب منفصلة عن الآخر.
      </p>
    </SectionCard>
  );
}

function panelError(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  if (raw === "FIELDS") return "أكمل اسم المستخدم وكلمة المرور.";
  if (raw === "FIELDS_NAME") return "اكتب الاسم الكامل.";
  if (raw === "FIELDS_DATE") return "اختر تاريخ الميلاد.";
  if (raw === "FIELDS_PHONE") return "اختر الدولة واكتب رقم الهاتف بعدد أرقامها الصحيح.";
  if (raw === "FIELDS_USERNAME") return "اسم المستخدم من 3 إلى 32 حرفًا لاتينيًا.";
  if (raw === "FIELDS_PASSWORD") return "كلمة المرور 8 أحرف على الأقل.";
  if (raw === "FIELDS_CONFIRM") return "تأكيد كلمة المرور غير مطابق.";
  const map: Record<string, string> = {
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحة.",
    SESSION_MISSING: "انتهت جلسة هذا الحساب. سجّل الدخول بكلمة المرور مرة أخرى.",
    ROLE_ALREADY_ACTIVE: "هذه الصفة مفعّلة لديك بالفعل.",
    NAME_REQUIRED: "اكتب الاسم الكامل (3 أحرف على الأقل).",
    INVALID_PHONE: "اختر الدولة واضبط رقم الهاتف بعدد أرقامها.",
    SESSION_FAILED: "تعذّر فتح الجلسة. أعد المحاولة.",
    SESSION_EXCHANGE_FAILED: "تعذّر فتح جلسة التطبيق. أعد المحاولة.",
    PROFILE_MISSING: "لا ملف لهذا الحساب بعد. سجّل الدخول من جديد.",
  };
  if (map[raw]) return map[raw];
  if (/invalid login credentials/i.test(raw)) return "البريد أو كلمة المرور غير صحيحة.";
  return "تعذّر إتمام العملية. تحقق من البيانات والاتصال.";
}
