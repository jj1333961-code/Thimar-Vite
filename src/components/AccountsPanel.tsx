import { useCallback, useEffect, useState } from "react";
import { SectionCard, EmptyState } from "./dashboard/ui";
import type { Account } from "../lib/auth";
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
  const [form, setForm] = useState({ username: "", password: "" });
  const [signup, setSignup] = useState({
    fullName: "",
    birthDate: "",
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
      if (signup.phone.replace(/\D/g, "").length < 7) throw new Error("FIELDS_PHONE");
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(signup.username)) throw new Error("FIELDS_USERNAME");
      if (signup.password.length < 8) throw new Error("FIELDS_PASSWORD");
      if (signup.password !== signup.confirm) throw new Error("FIELDS_CONFIRM");
      await signUpWithCredentials({
        username: signup.username,
        password: signup.password,
        fullName: signup.fullName.trim(),
        birthDate: signup.birthDate,
        phone: signup.phone.trim(),
      });
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      setSignup({ fullName: "", birthDate: "", phone: "", username: "", password: "", confirm: "" });
      enter(bridged.account);
      return `تم إنشاء الحساب وحفظه على هذا الجهاز باسم ${signup.fullName.trim()}.`;
    });
  }

  async function addWithCredentials() {
    await step("credential", async () => {
      if (!form.username.trim() || !form.password) throw new Error("FIELDS");
      const result = await signInWithUsername(form.username, form.password);
      const bridged = await exchangeLegacySession();
      if (!bridged) throw new Error("SESSION_FAILED");
      setForm({ username: "", password: "" });
      enter(bridged.account);
      return `تم تسجيل الدخول بـ${result.profile.displayName}. صار الحساب محفوظًا في هذه القائمة.`;
    });
  }

  return (
    <SectionCard
      title="الحسابات على هذا الجهاز"
      subtitle="أضف أكثر من حساب وبدّل بينها بضغطة واحدة"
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

      <details style={{ marginTop: 12 }}>
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>إنشاء حساب جديد</summary>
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
          <label>
            <span>رقم الهاتف</span>
            <input inputMode="tel" dir="ltr" autoComplete="tel" value={signup.phone} onChange={(event) => setSignup({ ...signup, phone: event.target.value })} />
          </label>
          <label>
            <span>اسم المستخدم</span>
            <input dir="ltr" autoComplete="username" value={signup.username} onChange={(event) => setSignup({ ...signup, username: event.target.value.toLowerCase() })} />
          </label>
          <label>
            <span>كلمة المرور</span>
            <input type="password" autoComplete="new-password" value={signup.password} onChange={(event) => setSignup({ ...signup, password: event.target.value })} />
          </label>
          <label>
            <span>تأكيد كلمة المرور</span>
            <input type="password" autoComplete="new-password" value={signup.confirm} onChange={(event) => setSignup({ ...signup, confirm: event.target.value })} />
          </label>
          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={Boolean(busy)}>
              إنشاء الحساب وحفظه
            </button>
          </div>
        </form>
      </details>

      <form
        className="stack"
        style={{ marginTop: 12 }}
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
          <input
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
          />
        </label>
        <div className="form-actions">
          <button type="submit" className="primary-button" disabled={Boolean(busy)}>
            إضافة الحساب وتسجيل الدخول
          </button>
        </div>
      </form>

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
  if (raw === "FIELDS_PHONE") return "اكتب رقم هاتف صحيحًا.";
  if (raw === "FIELDS_USERNAME") return "اسم المستخدم من 3 إلى 32 حرفًا لاتينيًا.";
  if (raw === "FIELDS_PASSWORD") return "كلمة المرور 8 أحرف على الأقل.";
  if (raw === "FIELDS_CONFIRM") return "تأكيد كلمة المرور غير مطابق.";
  const map: Record<string, string> = {
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحة.",
    SESSION_MISSING: "انتهت جلسة هذا الحساب. سجّل الدخول بكلمة المرور مرة أخرى.",
    SESSION_FAILED: "تعذّر فتح الجلسة. أعد المحاولة.",
    SESSION_EXCHANGE_FAILED: "تعذّر فتح جلسة التطبيق. أعد المحاولة.",
    PROFILE_MISSING: "لا ملف لهذا الحساب بعد. سجّل الدخول من جديد.",
  };
  if (map[raw]) return map[raw];
  if (/invalid login credentials/i.test(raw)) return "البريد أو كلمة المرور غير صحيحة.";
  return "تعذّر إتمام العملية. تحقق من البيانات والاتصال.";
}
