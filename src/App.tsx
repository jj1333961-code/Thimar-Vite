import { useEffect, useState } from "react";
import Celebration from "./components/Celebration";
import Dashboard from "./components/Dashboard";
import FeedbackPage from "./components/FeedbackPage";
import LoginPage from "./components/LoginPage";
import { PendingScreen } from "./components/Portal";
import RegisterPage from "./components/RegisterPage";
import InternetStatusIndicator from "./components/InternetStatusIndicator";
import { loadGuestAccount, restoreRememberedAccount, signOut, startGuestSession, type Account } from "./lib/auth";
import { loadSessionToken, startSessionKeepAlive } from "./lib/sessionStore";
import { preloadMushaf } from "./lib/mushafPreload";
import { celebrate, celebrateOnce } from "./lib/celebrate";
import { pullCloud, startCloudSync } from "./lib/cloud";
import { requestAppPermissions } from "./lib/notify";
import UpdatePrompt from "./components/UpdatePrompt";
import { completeOAuthCallback, exchangeLegacySession, setDisplayName } from "./lib/accountsV2";

type View = "login" | "register" | "app" | "pending" | "feedback" | "loading";

/** عودة OAuth تحمل ?code=… أو ?error=… — ننتظر إكمال الجلسة بدل إظهار الدخول. */
function oauthReturnParams(): { code: boolean; error: boolean } {
  if (typeof window === "undefined") return { code: false, error: false };
  const params = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return {
    code: params.has("code") || hash.has("access_token") || params.has("error") || hash.has("error"),
    error: params.has("error") || hash.has("error"),
  };
}

export default function App() {
  // ندخل مباشرةً بالحساب المحفوظ دون انتظار الشبكة؛ التطبيق يعمل دون إنترنت.
  const [view, setView] = useState<View>(() => {
    const oauth = oauthReturnParams();
    if (oauth.code) return "loading";
    if (restoreRememberedAccount() || loadGuestAccount()) return "app";
    return "login";
  });
  const [account, setAccount] = useState<Account | null>(
    () => restoreRememberedAccount() ?? loadGuestAccount(),
  );
  const [pendingAccount, setPendingAccount] = useState<Account | null>(null);
  const [oauthError, setOauthError] = useState("");
  /* اسم ناقص من مزوّد الهوية: نطلبه مرة واحدة ليظهر في أعلى التطبيق. */
  const [namePrompt, setNamePrompt] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [nameBusy, setNameBusy] = useState(false);

  useEffect(() => {
    // مزامنة السحابة في الخلفية دون تعطيل الدخول المحلي أو انتظار الشبكة.
    void pullCloud().catch(() => undefined);
    const stopSync = startCloudSync();
    const ask = () => { void requestAppPermissions(); window.removeEventListener("pointerdown", ask); window.removeEventListener("keydown", ask); };
    window.addEventListener("pointerdown", ask, { once: true });
    window.addEventListener("keydown", ask, { once: true });
    return () => {
      stopSync();
      window.removeEventListener("pointerdown", ask);
      window.removeEventListener("keydown", ask);
    };
  }, []);

  /* عودة Google/Facebook: نكمل الجلسة ونفتح التطبيق بالحساب المرتبط. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const boot = await completeOAuthCallback();
        if (cancelled) return;
        if (!boot) {
          /* لا رمز عودة: نُبقي الحساب المحفوظ أو شاشة الدخول كما هي. */
          setView((current) => (current === "loading" ? "login" : current));
          return;
        }
        const placeholder = missingDisplayName(boot.profile.displayName, boot.profile.email);
        if (placeholder && !cancelled) {
          setNameValue("");
          setNamePrompt(true);
        }
        try {
          const bridged = await exchangeLegacySession();
          if (bridged && !cancelled) {
            setAccount(bridged.account);
            setView("app");
            return;
          }
        } catch {
          /* الخادم الجديد غير منشور بعد: ندخل كزائر بدل تعطيل الدخول. */
        }
        if (!cancelled) {
          const guest = startGuestSession(boot.profile.displayName || "زائر");
          setAccount(guest);
          setView("app");
        }
      } catch (cause) {
        /* فشل إكمال OAuth: نعود لشاشة الدخول برسالة واضحة بدل البقاء عالقين. */
        if (!cancelled) {
          setOauthError(cause instanceof Error ? cause.message : "OAUTH_FAILED");
          setView("login");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* تبديل الحساب من مركز الحسابات يغيّر جلسة التطبيق كلها. */
  useEffect(() => {
    const onSwitch = (event: Event) => {
      const detail = (event as CustomEvent<Account | undefined>).detail;
      if (!detail?.id) return;
      setAccount(detail);
      setView("app");
    };
    window.addEventListener("thimar:switch-account", onSwitch);
    return () => window.removeEventListener("thimar:switch-account", onSwitch);
  }, []);

  /* تحميل رمز الجلسة من المخزن الآمن قبل أي مكالمة أو إشارة. */
  loadSessionToken();

  /* إبقاء الجلسة حيّة: تجديد دوري قبل الانتهاء وعند العودة للتطبيق،
     فلا تظهر رسالة "انتهت صلاحية الجلسة" أثناء المكالمات. */
  useEffect(() => startSessionKeepAlive(), []);

  /* تحميل المصحف مسبقًا في وقت الخمول ليفتح جاهزًا بلا شاشة انتظار. */
  useEffect(() => {
    preloadMushaf();
  }, []);

  /** يحفظ الاسم الكامل ويعيد فتح جلسة التطبيق بالاسم الجديد. */
  async function saveName() {
    const value = nameValue.trim();
    if (value.length < 3) return;
    setNameBusy(true);
    try {
      await setDisplayName(value);
      const bridged = await exchangeLegacySession();
      if (bridged) setAccount(bridged.account);
      setNamePrompt(false);
    } catch {
      /* الاسم يُبقى في الحقل ليحاول المستخدم مرة أخرى. */
    } finally {
      setNameBusy(false);
    }
  }

  function handleLogout() {
    signOut();
    setAccount(null);
    setPendingAccount(null);
    setView("login");
  }

  let content: React.ReactNode;

  if (view === "loading") {
    content = (
      <div className="login-shell" dir="rtl">
        <div style={{ textAlign: "center", padding: 32 }}>
          <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>ثمار</div>
          <p className="muted">جارٍ إكمال تسجيل الدخول…</p>
        </div>
      </div>
    );
  } else if (view === "app" && account) {
    content = <Dashboard account={account} onLogout={handleLogout} />;
  } else if (view === "pending" && pendingAccount) {
    content = (
      <PendingScreen
        account={pendingAccount}
        onBack={() => {
          setPendingAccount(null);
          setView("login");
        }}
      />
    );
  } else if (view === "register") {
    content = (
      <RegisterPage
        onBack={() => setView("login")}
        onComplete={(created) => {
          if (created.type === "teacher") {
            setPendingAccount(created);
            setView("pending");
            return;
          }
          setAccount(created);
          setView("app");
          // احتفال إنشاء الحساب الجديد.
          celebrate("register", created.fullName);
        }}
      />
    );
  } else if (view === "feedback") {
    content = <FeedbackPage onBack={() => setView("login")} />;
  } else {
    content = (
      <LoginPage
        initialError={oauthError}
        onLoggedIn={(logged) => {
          setAccount(logged);
          setView("app");
          // أول دخول لهذا الحساب: احتفال ترحيبي.
          celebrateOnce(`login.${logged.id}`, "login");
        }}
        onPending={(teacherAccount) => {
          setPendingAccount(teacherAccount);
          setView("pending");
        }}
        onFeedback={() => setView("feedback")}
      />
    );
  }

  return (
    <>
      <InternetStatusIndicator />
      {content}
      {namePrompt ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="الاسم الكامل">
          <div className="modal" style={{ maxWidth: 420 }}>
            <h3>اكتب اسمك الكامل</h3>
            <p className="muted">
              يظهر هذا الاسم في أعلى التطبيق وفي بطاقة الطالب. لن يُطلب منك مرة أخرى.
            </p>
            <label>
              <span>الاسم الكامل</span>
              <input
                autoFocus
                value={nameValue}
                onChange={(event) => setNameValue(event.target.value)}
                placeholder="مثال: عبد الله محمد"
                autoComplete="name"
              />
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                disabled={nameBusy || nameValue.trim().length < 3}
                onClick={() => void saveName()}
              >
                حفظ الاسم
              </button>
              <button
                type="button"
                className="ghost-button"
                disabled={nameBusy}
                onClick={() => setNamePrompt(false)}
              >
                لاحقًا
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <Celebration />
      <UpdatePrompt />
    </>
  );
}

/** هل الاسم المعروض مجرد اسم افتراضي من البريد/المزوّد؟ */
function missingDisplayName(name?: string | null, email?: string | null): boolean {
  const value = (name ?? "").trim();
  if (!value || value === "مستخدم ثمار") return true;
  const local = (email ?? "").split("@")[0]?.trim();
  return Boolean(local) && value.toLowerCase() === local.toLowerCase();
}
