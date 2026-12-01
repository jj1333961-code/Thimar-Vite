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
import { completeOAuthCallback, exchangeLegacySession } from "./lib/accountsV2";

type View = "login" | "register" | "app" | "pending" | "feedback";

export default function App() {
  // ندخل مباشرةً بالحساب المحفوظ دون انتظار الشبكة؛ التطبيق يعمل دون إنترنت.
  const [view, setView] = useState<View>(() =>
    restoreRememberedAccount() || loadGuestAccount() ? "app" : "login",
  );
  const [account, setAccount] = useState<Account | null>(
    () => restoreRememberedAccount() ?? loadGuestAccount(),
  );
  const [pendingAccount, setPendingAccount] = useState<Account | null>(null);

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
        if (!boot || cancelled) return;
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
      } catch {
        /* يبقى المستخدم في شاشة الدخول؛ لا نُفشل التطبيق بصمت */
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

  function handleLogout() {
    signOut();
    setAccount(null);
    setPendingAccount(null);
    setView("login");
  }

  let content: React.ReactNode;

  if (view === "app" && account) {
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
      <Celebration />
      <UpdatePrompt />
    </>
  );
}
