import { useEffect, useRef, useState } from "react";
import Celebration from "./components/Celebration";
import Dashboard from "./components/Dashboard";
import FeedbackPage from "./components/FeedbackPage";
import LoginPage from "./components/LoginPage";
import { PendingScreen } from "./components/Portal";
import RegisterPage from "./components/RegisterPage";
import InternetStatusIndicator from "./components/InternetStatusIndicator";
import { completeSupabaseSignIn, restoreRememberedAccount, signOut, type Account } from "./lib/auth";
import { cloud } from "./lib/cloud";
import { loadSessionToken, startSessionKeepAlive } from "./lib/sessionStore";
import { preloadMushaf } from "./lib/mushafPreload";
import { celebrate, celebrateOnce } from "./lib/celebrate";
import { pullCloud, startCloudSync } from "./lib/cloud";
import { requestAppPermissions } from "./lib/notify";
import UpdatePrompt from "./components/UpdatePrompt";

type View = "login" | "register" | "app" | "pending" | "feedback";

export default function App() {
  // ندخل مباشرةً بالحساب المحفوظ دون انتظار الشبكة؛ التطبيق يعمل دون إنترنت.
  const [view, setView] = useState<View>(() => (restoreRememberedAccount() ? "app" : "login"));
  const [account, setAccount] = useState<Account | null>(() => restoreRememberedAccount());
  const [pendingAccount, setPendingAccount] = useState<Account | null>(null);
  const oauthExchangeInFlight = useRef(false);

  useEffect(() => {
    // OAuth returns to the same SPA URL. Complete the provider session outside
    // Supabase's auth callback to avoid callback deadlocks.
    const { data } = cloud.auth.onAuthStateChange((event, session) => {
      if (!session?.user || (event !== "SIGNED_IN" && event !== "INITIAL_SESSION")) return;
      if (oauthExchangeInFlight.current) return;
      oauthExchangeInFlight.current = true;
      void Promise.resolve()
        .then(() => completeSupabaseSignIn())
        .then((signedIn) => {
          if (signedIn.type === "teacher" && signedIn.status === "pending") {
            setPendingAccount(signedIn);
            setView("pending");
          } else {
            setAccount(signedIn);
            setView("app");
            celebrateOnce("login." + signedIn.id, "login");
          }
        })
        .catch((error) => {
          console.error("Thimar OAuth completion failed:", error);
          window.dispatchEvent(new CustomEvent("thimar:auth-error", {
            detail: { message: error instanceof Error ? error.message : "تعذّر إكمال تسجيل الدخول." },
          }));
        })
        .finally(() => {
          oauthExchangeInFlight.current = false;
        });
    });
    return () => data.subscription.unsubscribe();
  }, []);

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
    void cloud.auth.signOut();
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
        onCreateAccount={() => setView("register")}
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
