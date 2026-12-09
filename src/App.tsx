import { useEffect, useState } from "react";
import Celebration from "./components/Celebration";
import Dashboard from "./components/Dashboard";
import InternetStatusIndicator from "./components/InternetStatusIndicator";
import FloatingToast from "./components/FloatingToast";
import { clearGuestSession, loadGuestAccount, startGuestSession, type Account } from "./lib/auth";
import { preloadMushaf } from "./lib/mushafPreload";
import { requestAppPermissions } from "./lib/notify";
import UpdatePrompt from "./components/UpdatePrompt";
import { setGateAccount } from "./lib/authGate";

/**
 * الوجه الموحّد للتطبيق: جلسة زائر دائمة.
 *
 * لا شاشة دخول، لا تسجيل، لا حساب مسؤول ولا إدارة: التطبيق يفتح دائمًا
 * بجلسة ضيف محلية، وتُحفظ النقاط والتقدّم في الجهاز.
 */
export default function App() {
  /* جلسة الزائر المحفوظة إن وُجدت، وإلا جلسة ضيف جديدة. */
  const [account, setAccount] = useState<Account>(() => loadGuestAccount() ?? startGuestSession());

  useEffect(() => {
    setGateAccount(account);
  }, [account]);

  useEffect(() => {
    /* تحميل المصحف مسبقًا ليفتح جاهزًا بلا شاشة انتظار. */
    preloadMushaf();
    /* طلب الأذونات عند أول تفاعل (مطلوب على الجوال). */
    const ask = () => {
      void requestAppPermissions();
      window.removeEventListener("pointerdown", ask);
      window.removeEventListener("keydown", ask);
    };
    window.addEventListener("pointerdown", ask, { once: true });
    window.addEventListener("keydown", ask, { once: true });
    return () => {
      window.removeEventListener("pointerdown", ask);
      window.removeEventListener("keydown", ask);
    };
  }, []);

  /** إعادة جلسة زائر جديدة بدل أي شاشة دخول. */
  function resetGuest() {
    clearGuestSession();
    setAccount(startGuestSession());
  }

  return (
    <>
      <InternetStatusIndicator />
      <FloatingToast />
      <Dashboard account={account} onLogout={resetGuest} />
      <Celebration />
      <UpdatePrompt />
    </>
  );
}
