import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import AppShell from "./dashboard/AppShell";
const HomePage = lazy(() => import("./dashboard/HomePage"));
const MessagesPage = lazy(() => import("./dashboard/MessagesPage"));
const NotificationsPage = lazy(() => import("./dashboard/NotificationsPage"));
const HomeworkPage = lazy(() => import("./dashboard/HomeworkPage"));
const ReportsPage = lazy(() => import("./dashboard/ReportsPage"));
const ChildrenPage = lazy(() => import("./dashboard/ChildrenPage"));
const ChallengeHub = lazy(() => import("./dashboard/ChallengeHub"));
const SettingsPage = lazy(() => import("./dashboard/SettingsPage"));
const RecitationCoach = lazy(() => import("./dashboard/RecitationCoach"));
const FatwaPage = lazy(() => import("./dashboard/FatwaPage"));
const AdhkarPage = lazy(() => import("./dashboard/AdhkarPage"));
const TasbihPage = lazy(() => import("./dashboard/TasbihPage"));
const Exam = lazy(() => import("./Exam"));
const HadithPage = lazy(() => import("./dashboard/StudyPages").then((m) => ({ default: m.HadithPage })));
const QiblaPage = lazy(() => import("./dashboard/StudyPages").then((m) => ({ default: m.QiblaPage })));
const QuranPage = lazy(() => import("./dashboard/StudyPages").then((m) => ({ default: m.QuranPage })));
const TafsirPage = lazy(() => import("./dashboard/StudyPages").then((m) => ({ default: m.TafsirPage })));
const TuhfaPage = lazy(() => import("./dashboard/StudyPages").then((m) => ({ default: m.TuhfaPage })));
const QuranReadingEntry = lazy(() => import("./dashboard/QuranReadingEntry"));
const AdhanNotifier = lazy(() => import("./dashboard/AdhanNotifier"));
const IncomingCallHost = lazy(() => import("./dashboard/IncomingCallHost"));
const DailyReminder = lazy(() => import("./dashboard/DailyReminder"));
const AdhanLogPage = lazy(() => import("./dashboard/AdhanLogPage"));
const MemoHome = lazy(() => import("./dashboard/MemoHome"));
import { applyLanguage, applyTheme, childrenOfGuardian, loadChats, loadSettings, migrateLegacyGameProgress, recordLoginDay, resolveLanguage, unreadCount, type LanguagePref } from "../lib/appStore";
import { t } from "../lib/i18n";
import { applyVibrationSetting, installVibrationGate, playNotificationSound, primeNotificationSound } from "../lib/sound";
import { showSystemNotification } from "../lib/notify";
import { ensureChatSeeds, ensureHomeworkSeeds, ensureNotificationSeeds, logLogin, sendAbsenceFollowUp } from "../lib/appStore";
import { loadAccounts, isGuestAccount } from "../lib/auth";
import { requireAuth, setGateAccount } from "../lib/authGate";
import { CLOUD_EVENT } from "../lib/cloud";
import { syncPushSubscription } from "../lib/push";
import { registerNativePush, setNativeMessagePreview } from "../lib/nativePush";
import { AI_UNREAD_EVENT, loadAiUnread } from "../lib/aiUnread";


export default function Dashboard({ account, onLogout }: { account: ReturnType<typeof loadAccounts>[number]; onLogout: () => void }) {
  const [active, setActive] = useState("home");
  const [languagePref, setLanguagePref] = useState<LanguagePref>(() => loadSettings().language);
  const [examOpen, setExamOpen] = useState(false);

  useEffect(() => {
    setGateAccount(account);
  }, [account.id]);
  /** محادثة يطلبها إشعار (من الضغط على إشعار الرسائل). */
  const [openConversation, setOpenConversation] = useState<string | null>(null);
  const [openAi, setOpenAi] = useState(false);
  const chatSnapshotRef = useRef<Map<string, string> | null>(null);

  /* كل ما يحتاج حفظًا في الحساب يطلب الدخول أولًا بدل منع الزائر من التطبيق. */
  /* التحديات متاحة للضيف بالكامل: جلسة ضيف خادمية تحفظ النتائج محليًا. */
  const gatedReasons: Record<string, string> = {};

  /* كل صفحة تُفتح تُضاف إلى سجل الهاتف، فرجوع الجهاز يعيد للصفحة السابقة. */
  const navigate = (tab: string) => {
    if (tab === active) return;
    if (tab !== "home" && gatedReasons[tab] && !requireAuth(gatedReasons[tab])) return;
    if (tab === "home") {
      setActive("home");
      if (window.history.state?.thimarTab) window.history.replaceState(null, "");
      return;
    }
    if (tab === "messages") setOpenAi(false);
    window.history.pushState({ thimarTab: tab }, "");
    setActive(tab);
  };

  /* فتح الرسائل/الدردشة أو المساعد الذكي من رابط إشعار (ويب). */
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const path = window.location.pathname;
      const wantsMessages = path.includes("messages") || params.has("c") || params.get("ai") === "1";
      if (!wantsMessages) return;
      setActive("messages");
      if (params.get("ai") === "1") {
        setOpenConversation(null);
        setOpenAi(true);
      } else if (params.get("c")) {
        setOpenAi(false);
        setOpenConversation(params.get("c"));
      }
    } catch { /* ignore */ }
  }, []);

  /* «مراسلة» من بطاقة الطالب أو صفحة الحساب تفتح المحادثة مباشرة. */
  useEffect(() => {
    const openChat = (event: Event) => {
      const conversationId = (event as CustomEvent<{ conversationId?: string }>).detail?.conversationId;
      if (!conversationId) return;
      setOpenAi(false);
      setOpenConversation(conversationId);
      setActive("messages");
    };
    window.addEventListener("thimar:open-chat", openChat);
    return () => window.removeEventListener("thimar:open-chat", openChat);
  }, []);

  /* زر «إعادة جولة الشرح» في الإعدادات يفتح صفحة التحدي لتشغيل الجولة. */
  useEffect(() => {
    const openChallengeTour = () => {
      window.history.pushState({ thimarTab: "challenge" }, "");
      setActive("challenge");
    };
    window.addEventListener("thimar:open-challenge-tour", openChallengeTour);
    return () => window.removeEventListener("thimar:open-challenge-tour", openChallengeTour);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const state = window.history.state as { thimarTab?: string } | null;
      if (state?.thimarTab) setActive(state.thimarTab);
      else if (!state) setActive("home");
      // حالات الطبقات الفرعية (نوافذ/مصحف) لا تغيّر التبويب الحالي.
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const s = loadSettings();
    applyTheme(s);
    applyLanguage(s);
    setNativeMessagePreview(s.messagePreview);
  }, []);
  useEffect(() => {
    setNativeMessagePreview(loadSettings().messagePreview);
  }, [languagePref]);

  /* متابعة تغيير theme النظام في الوضع التلقائي. */
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => { if (loadSettings().theme === "auto") applyTheme(loadSettings()); };
    if (mq.addEventListener) mq.addEventListener("change", handler);
    else mq.addListener(handler);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", handler);
      else mq.removeListener(handler);
    };
  }, []);

  /* متابعة تغيير لغة النظام في الوضع التلقائي. */
  useEffect(() => {
    const handler = () => {
      if (loadSettings().language !== "auto") return;
      setLanguagePref(loadSettings().language);
      applyLanguage(loadSettings());
      window.dispatchEvent(new CustomEvent("thimar:settings"));
    };
    window.addEventListener("languagechange", handler);
    return () => window.removeEventListener("languagechange", handler);
  }, []);

  // مفتاح واحد لكل اهتزازات التطبيق (أخطاء/إشعارات/تسبيح…).
  useEffect(() => {
    installVibrationGate();
    applyVibrationSetting(loadSettings().vibration);
  }, [languagePref]);

  useEffect(() => {
    ensureChatSeeds(account);
    ensureHomeworkSeeds();
    ensureNotificationSeeds(account);
    if (account.type === "student") migrateLegacyGameProgress(account.id);
    logLogin(account);
  }, [account.id]);
  useEffect(() => {
    const handler = () => setLanguagePref(loadSettings().language);
    window.addEventListener("thimar:settings", handler);
    return () => window.removeEventListener("thimar:settings", handler);
  }, []);

  // تحديث اشتراك الإشعارات (الموقع وطريقة الحساب) عند فتح التطبيق أو تغيير الإعدادات.
  useEffect(() => {
    // تطبيق أندرويد: تسجيل رمز FCM ليصل الإشعار والتطبيق مغلق.
    void registerNativePush(account.id, (target) => {
      const normalized = String(target || "").replace(/^thimar:\/\//, "/");
      const [pathPart, queryPart] = normalized.split("?");
      const segments = pathPart.replace(/^\/+/, "").split("/").filter(Boolean);
      const page = segments[0] || "";
      const params = new URLSearchParams(queryPart ?? "");
      const pageAliases: Record<string, string> = {
        hifz: "path",
        memorize: "path",
        revision: "path",
        updates: "settings",
        notification: "notifications",
      };
      const resolvedPage = pageAliases[page] ?? page;
      const wantsUpdates =
        params.get("update") === "1" ||
        (resolvedPage === "settings" && (segments[1] === "updates" || params.get("section") === "updates"));
      const known = [
        "home",
        "quran",
        "quran-circle",
        "tafsir",
        "hadith",
        "qibla",
        "fatwa",
        "adhkar",
        "tasbih",
        "messages",
        "notifications",
        "homework",
        "reports",
        "children",
        "path",
        "challenge",
        "tuhfa",
        "adhan-log",
        "coach",
        "settings",
      ];
      if (wantsUpdates) {
        navigate("settings");
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("thimar:open-updates")), 0);
      } else if (known.includes(resolvedPage)) {
        navigate(resolvedPage);
      }
      const conversationId = params.get("c");
      if (page === "messages" && conversationId) {
        setOpenAi(false);
        setOpenConversation(conversationId);
      } else if (page === "messages" && params.get("ai") === "1") {
        setOpenConversation(null);
        setOpenAi(true);
      }
    });
    const sync = () => {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
      void syncPushSubscription(account.id);
    };
    sync();
    window.addEventListener("thimar:settings", sync);
    return () => window.removeEventListener("thimar:settings", sync);
  }, [account.id]);



  const L = resolveLanguage(languagePref);
  /* الوجه الموحّد للضيف: تنقل واحد بلا أدوار مسؤول/معلم/ولي أمر. */
  const nav = useMemo(
    () => [
      { id: "home", label: t(L, "nav.home"), icon: "home" as const },
      { id: "messages", label: t(L, "nav.messages"), icon: "chat" as const },
      { id: "path", label: t(L, "nav.path"), icon: "book" as const },
      { id: "challenge", label: t(L, "nav.challenge"), icon: "chart" as const },
      { id: "settings", label: t(L, "nav.settings"), icon: "settings" as const },
    ],
    [L],
  );

  const [unreadBadge, setUnreadBadge] = useState(0);
  const [messageBadge, setMessageBadge] = useState(0);
  const lastUnreadRef = useRef<number | null>(null);
  const lastMessagesRef = useRef<number | null>(null);

  // يسجّل يوم الدخول لحساب الأيام المتتالية، ويرسل تنبيه الغياب للطالب المرتبط بمعلم.
  useEffect(() => {
    if (account.type === "student") sendAbsenceFollowUp(account);
    recordLoginDay(account.id);
  }, [account.id]);

  /* ولي الأمر: صفحة المهمات تظهر فقط عند وجود أبناء مرتبطين. */
  const [accountsTick, setAccountsTick] = useState(0);
  useEffect(() => {
    const bump = () => setAccountsTick((value) => value + 1);
    window.addEventListener("focus", bump);
    window.addEventListener("storage", bump);
    window.addEventListener("thimar:settings", bump);
    window.addEventListener(CLOUD_EVENT, bump);
    const timer = window.setInterval(bump, 8000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", bump);
      window.removeEventListener("storage", bump);
      window.removeEventListener("thimar:settings", bump);
      window.removeEventListener(CLOUD_EVENT, bump);
    };
  }, []);

  const guardianHasChildren = useMemo(() => {
    if (account.type !== "guardian") return false;
    const fresh = loadAccounts().find((item) => item.id === account.id) ?? account;
    return childrenOfGuardian(fresh).length > 0;
  }, [account, accountsTick]);

  // المهمات والتقارير تظهر للطالب دائمًا، ولولي الأمر الذي أضاف أبناء.
  const visibleNav = nav.filter((item) => {
    /* الزائر: لا نعرض المهمات والتقارير في الشريط السفلي. */
    if (isGuestAccount(account) && (item.id === "homework" || item.id === "reports")) return false;
    if (item.id !== "homework") return true;
    return account.type !== "guardian" || guardianHasChildren;
  });

  const homeworkHidden = account.type === "guardian" && !guardianHasChildren;

  useEffect(() => {
    if (active === "homework" && homeworkHidden) navigate("home");
  }, [active, homeworkHidden]);

  // يفتح مخرج الصوت عند أول تفاعل (مطلوب على الجوال).
  useEffect(() => {
    const unlock = () => primeNotificationSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    window.addEventListener("touchstart", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchstart", unlock);
    };
  }, []);

  useEffect(() => {
    const messageCount = () => {
      try {
        return loadChats()
          .filter((conversation) => conversation.memberIds.includes(account.id))
          .reduce((total, conversation) => total + conversation.messages.length, 0);
      } catch {
        return 0;
      }
    };
    const refreshBadge = () => {
      const unread = unreadCount(account);
      const messages = messageCount();
      // صوت عند وصول إشعار أو رسالة جديدة.
      const newNotification = lastUnreadRef.current !== null && unread > lastUnreadRef.current;
      const newMessage = lastMessagesRef.current !== null && messages > lastMessagesRef.current;
      if (newNotification || newMessage) {
        playNotificationSound("info");
        if (document.visibilityState === "hidden" && newNotification && !newMessage) {
          void showSystemNotification("إشعار جديد في ثمار", "لديك إشعار جديد، افتح التطبيق للاطلاع عليه.");
        }
      }
      lastUnreadRef.current = unread;
      lastMessagesRef.current = messages;
      setUnreadBadge(unread);

      /* إشعار الرسائل الجديدة في الخلفية باسم المرسل ونص الرسالة. */
      try {
        const conversations = loadChats().filter((conversation) => conversation.memberIds.includes(account.id));
        const snapshot = new Map<string, string>();
        for (const conversation of conversations) {
          const last = conversation.messages[conversation.messages.length - 1];
          if (!last) continue;
          const signature = `${last.id}:${last.createdAt}`;
          snapshot.set(conversation.id, signature);
          const previous = chatSnapshotRef.current?.get(conversation.id);
          const isNew = chatSnapshotRef.current !== null && previous !== signature;
          if (isNew && last.senderId !== account.id && document.visibilityState === "hidden") {
            const sender = loadAccounts().find((item) => item.id === last.senderId);
            const preview =
              last.kind === "audio"
                ? "رسالة صوتية"
                : last.kind === "file"
                  ? `ملف: ${last.fileName ?? "مرفق"}`
                  : String(last.text ?? "").slice(0, 160);
            const title = sender?.fullName ?? (conversation.isGroup ? conversation.title : "ثمار");
            const body = conversation.isGroup && sender
              ? `${sender.fullName}: ${preview}`
              : preview || "رسالة جديدة";
            void showSystemNotification(
              loadSettings().messagePreview === false ? "رسالة جديدة" : title,
              loadSettings().messagePreview === false ? "لديك رسالة جديدة في ثمار" : body,
              { url: `/messages?c=${conversation.id}`, tag: `chat-${conversation.id}` },
            );
          }
        }
        chatSnapshotRef.current = snapshot;
      } catch { /* ignore */ }

      /* عدد الرسائل غير المقروءة (المحادثات + المساعد الذكي) على أيقونة الرسائل. */
      try {
        const unreadMessages = loadChats()
          .filter((conversation) => conversation.memberIds.includes(account.id))
          .reduce(
            (total, conversation) =>
              total +
              conversation.messages.filter(
                (message) => message.senderId !== account.id && !(message.readBy ?? []).includes(account.id),
              ).length,
            0,
          );
        setMessageBadge(unreadMessages + loadAiUnread());
      } catch {
        setMessageBadge(0);
      }
    };
    refreshBadge();
    const timer = window.setInterval(refreshBadge, 4000);
    window.addEventListener("thimar:settings", refreshBadge);
    window.addEventListener("focus", refreshBadge);
    window.addEventListener(CLOUD_EVENT, refreshBadge);
    window.addEventListener(AI_UNREAD_EVENT, refreshBadge);
    window.addEventListener("thimar:ai-unread", refreshBadge);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("thimar:settings", refreshBadge);
      window.removeEventListener("focus", refreshBadge);
      window.removeEventListener(CLOUD_EVENT, refreshBadge);
      window.removeEventListener(AI_UNREAD_EVENT, refreshBadge);
      window.removeEventListener("thimar:ai-unread", refreshBadge);
    };
  }, [account.id]);

  /* الضيف هو الوجه الوحيد: لا أدوار إدارية في التطبيق. */
  const roleLabel = "زائر";

  if (examOpen) {
    return (
      <Exam
        account={account}
        kind={account.type === "teacher" ? "teacher" : "student"}
        onExit={() => setExamOpen(false)}
      />
    );
  }

  const renderPage = useMemo(() => {
    switch (active) {
      case "home":
        return (
          <HomePage
            account={account}
            onNavigate={navigate}
            onOpenExam={() => {
              if (!requireAuth("سجّل الدخول لحفظ نتيجة الاختبار وتقدّمك في حسابك.")) return;
              setExamOpen(true);
            }}
          />
        );
      case "messages":
        return <MessagesPage account={account} initialConversationId={openConversation ?? undefined} initialAiOpen={openAi} />;
      case "notifications":
        return <NotificationsPage account={account} onNavigate={navigate} />;
      case "homework":
        return <HomeworkPage account={account} />;
      case "reports":
        return <ReportsPage account={account} />;
      case "children":
        return <ChildrenPage account={account} />;
      case "path":
        return <MemoHome account={account} />;
      case "challenge":
        return <ChallengeHub account={account} />;
      case "quran":
        return <QuranPage onBack={() => navigate("home")} onOpenSettings={() => navigate("settings")} />;
      case "quran-circle":
        return <QuranReadingEntry onBack={() => navigate("home")} />;
      case "tuhfa":
        return <TuhfaPage onBack={() => navigate("home")} onOpenSettings={() => navigate("settings")} />;
      case "tafsir":
        return <TafsirPage onBack={() => navigate("home")} />;
      case "hadith":
        return <HadithPage onBack={() => navigate("home")} />;
      case "adhan-log":
        return <AdhanLogPage onBack={() => navigate("home")} />;
      case "qibla":
        return <QiblaPage onBack={() => navigate("home")} />;
      case "fatwa":
        return <FatwaPage />;
      case "adhkar":
        return <AdhkarPage />;
      case "tasbih":
        return <TasbihPage />;
      case "coach":
        return <RecitationCoach />;
      case "settings":
        return (
          <SettingsPage
            account={account}
            onOpenAdhanLog={() => navigate("adhan-log")}
          />
        );
      default:
        return null;
    }
  }, [active, account.id, languagePref, openConversation, openAi]);

  return (
    <AppShell
      accountName={account.fullName}
      roleLabel={roleLabel}
      nav={visibleNav.map((item) => {
        if (item.id === "notifications") return { ...item, badge: unreadBadge };
        if (item.id === "messages") return { ...item, badge: messageBadge };
        return item;
      })}
      active={active}
      onNavigate={navigate}
      onLogout={onLogout}
      onOpenSettings={() => navigate("settings")}
    >
      <Suspense fallback={<div className="page"><p className="muted">جارٍ التحميل…</p></div>}>
        {renderPage}
      </Suspense>
      <Suspense fallback={null}>
        <IncomingCallHost account={account} />
        <AdhanNotifier />
        <DailyReminder />
      </Suspense>
    </AppShell>
  );
}
