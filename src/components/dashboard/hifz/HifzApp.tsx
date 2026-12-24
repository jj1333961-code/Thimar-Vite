import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "../../../lib/auth";
import { LEVELS } from "../../../lib/hifz/engine";
import { runHifzReminderCheck, syncHifzNotifications } from "../../../lib/hifz/notify";
import { adoptGuestState, loadHifzState, saveHifzState } from "../../../lib/hifz/storage";
import {
  deleteRemoteSync,
  disableSync,
  enableSync,
  fingerprintState,
  loadSyncConfig,
  pairSync,
  syncNow,
} from "../../../lib/hifz/cloudSync";
import type { HifzSyncConfig } from "../../../lib/hifz/cloudSync";
import { globalAyahOf } from "../../../lib/hifz/quranMeta";
import type { HifzPlan, HifzState } from "../../../lib/hifz/types";
import { loadHafsPages } from "../../../lib/mushafText";
import AchievementsPanel from "./AchievementsPanel";
import CompanionPanel from "./CompanionPanel";
import HardAyahsPanel from "./HardAyahsPanel";
import HifzSettingsPanel from "./HifzSettingsPanel";
import MushafView from "./MushafView";
import PlacementPanel from "./PlacementPanel";
import ReportsPanel from "./ReportsPanel";
import SmartTasmeePanel from "./SmartTasmeePanel";
import TasmeeRunner from "./TasmeeRunner";
import DailyHome from "./DailyHome";
import ErrorsPanel from "./ErrorsPanel";
import ReviewPanelV2 from "./ReviewPanelV2";
import PlanWizard from "./PlanWizard";
import LevelSession, { type LevelLaunch } from "./LevelSession";
import { Icon, tr, useHifzLang } from "./ui";
import type { HifzCtl, HifzMushafState, HifzSyncUi, HifzView, TasmeeLaunch } from "./types";

type Toast = { id: number; message: string; kind: "success" | "error" | "info" };
type MainView = "today" | "errors" | "review" | "achievements" | "settings";
type LegacyView = "reports" | "placement" | "companion" | "tasmee" | "hard";

const NAV: { id: MainView; icon: string; ar: string; en: string }[] = [
  { id: "today", icon: "book", ar: "الحفظ اليوم", en: "Today's memorization" },
  { id: "errors", icon: "alert", ar: "الأخطاء", en: "Errors" },
  { id: "review", icon: "review", ar: "المراجعة", en: "Review" },
  { id: "achievements", icon: "trophy", ar: "التقييم والإنجازات", en: "Progress & achievements" },
  { id: "settings", icon: "settings", ar: "إعدادات الحفظ", en: "Memorization settings" },
];

const LEGACY_VIEWS: LegacyView[] = ["reports", "placement", "companion", "tasmee", "hard"];

export default function HifzApp({ account }: { account: Account }) {
  const lang = useHifzLang();
  const [state, setState] = useState<HifzState>(() => loadHifzState(account.id));
  const [view, setView] = useState<HifzView>("today");
  const [tasmee, setTasmee] = useState<TasmeeLaunch | null>(null);
  const [levelLaunch, setLevelLaunch] = useState<LevelLaunch | null>(null);
  const [wizard, setWizard] = useState<{ plan: HifzPlan | null } | null>(null);
  const [mushaf, setMushaf] = useState<HifzMushafState>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [syncConfig, setSyncConfig] = useState<HifzSyncConfig | null>(() => loadSyncConfig(account.id));
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState("");
  const stateRef = useRef(state);
  stateRef.current = state;
  const accountIdRef = useRef(account.id);
  const toastSeq = useRef(1);
  const syncBusyRef = useRef(false);
  const lastSyncFpRef = useRef(fingerprintState(state));

  const toast = useCallback((message: string, kind: "success" | "error" | "info" = "success") => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // حفظ محلي تلقائي عند كل تغيير
  useEffect(() => {
    saveHifzState(account.id, state);
  }, [account.id, state]);

  // انتقال الحساب / دمج تقدّم الزائر عند الدخول
  useEffect(() => {
    const prevId = accountIdRef.current;
    if (prevId === account.id) return;
    accountIdRef.current = account.id;
    if (prevId.startsWith("guest-")) {
      const merged = adoptGuestState(prevId, account.id);
      setState(merged);
      if (merged.plans.length || merged.attempts.length) toast(tr(lang, "نُقل تقدّم جلسة الزائر إلى حسابك ودُمج دون تكرار ✓", "Guest progress was merged into your account."));
    } else {
      setState(loadHifzState(account.id));
    }
    setSelectedPlanId(null);
    setTasmee(null);
    setLevelLaunch(null);
    setMushaf(null);
  }, [account.id, toast, lang]);

  const update = useCallback<HifzCtl["update"]>((updater, message) => {
    setState((prev) => updater(prev));
    if (message) {
      if (typeof message === "string") toast(message, "success");
      else toast(message.message, message.kind ?? "success");
    }
  }, [toast]);

  // جدولة إشعارات التذكير اليومي ومواعيد الخطط (بما فيها خطة تبدأ غدًا)
  const planScheduleKey = useMemo(
    () =>
      state.plans
        .filter((p) => p.status === "active")
        .map((p) => `${p.id}:${p.startDate}:${p.sessionTime ?? ""}:${(p.studyDays ?? []).join(",")}`)
        .join("|"),
    [state.plans],
  );
  useEffect(() => {
    if (!state.settings.notificationsEnabled) return;
    void syncHifzNotifications(state.settings, account.id, Date.now(), state.plans).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settings.notificationsEnabled, state.settings.dailyTime, state.settings.weekdays, account.id, planScheduleKey]);

  // فحص دوري للتذكير اليومي وإشعار الانقطاع (ويب + Capacitor)
  useEffect(() => {
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await runHifzReminderCheck(stateRef.current);
        if (result.sent.length) {
          stateRef.current = result.state;
          setState((prev) => ({ ...result.state, updatedAt: Math.max(prev.updatedAt, result.state.updatedAt) }));
          toast(tr(lang, "أُرسل تذكير الحفظ", "Memorization reminder sent"), "info");
        }
      } catch {
        /* ignore */
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void check(), 60_000);
    void check();
    return () => window.clearInterval(timer);
  }, [toast, lang]);

  // ===== المزامنة السحابية: تعمل محليًا أولًا وتُزامن تلقائيًا عند التغيير/العودة للاتصال =====
  const runCloudSync = useCallback(async (manual = true): Promise<boolean> => {
    const accountId = accountIdRef.current;
    const cfg = loadSyncConfig(accountId);
    if (!cfg || !cfg.enabled) {
      if (manual) setSyncNotice(tr(lang, "المزامنة غير مفعّلة على هذا الجهاز.", "Sync is not enabled on this device."));
      return false;
    }
    if (syncBusyRef.current) return false;
    syncBusyRef.current = true;
    setSyncBusy(true);
    try {
      const result = await syncNow(stateRef.current, accountId);
      if (result.state !== stateRef.current) {
        stateRef.current = result.state;
        setState(result.state);
      }
      setSyncConfig(result.config);
      if (result.ok) {
        lastSyncFpRef.current = fingerprintState(result.state);
        setSyncNotice(result.message);
        if (manual) toast(result.message, result.merged ? "info" : "success");
        else if (result.merged) toast(result.message, "info");
      } else {
        setSyncNotice(result.message);
        if (manual) toast(result.message, "error");
      }
      return result.ok;
    } finally {
      syncBusyRef.current = false;
      setSyncBusy(false);
    }
  }, [toast, lang]);

  const enableCloudSync = useCallback(async () => {
    const cfg = enableSync(accountIdRef.current);
    lastSyncFpRef.current = "";
    setSyncConfig(cfg);
    setSyncNotice(tr(lang, "جارٍ رفع تقدمك للسحابة...", "Uploading your progress…"));
    await runCloudSync(true);
  }, [runCloudSync, lang]);

  const pairCloudSync = useCallback(async (key: string): Promise<boolean> => {
    const cfg = pairSync(accountIdRef.current, key);
    if (!cfg) {
      toast(
        tr(
          lang,
          "مفتاح المزامنة غير صالح — يجب أن يكون 43 حرفًا من A-Z وa-z و0-9 و-_ كما نُسخ من الجهاز الآخر.",
          "Invalid sync key — it must be 43 characters copied from the other device.",
        ),
        "error",
      );
      return false;
    }
    lastSyncFpRef.current = "";
    setSyncConfig(cfg);
    setSyncNotice(tr(lang, "جارٍ جلب تقدم جهازك الآخر ودمجه...", "Fetching and merging the other device…"));
    const ok = await runCloudSync(true);
    return ok;
  }, [runCloudSync, toast, lang]);

  const disableCloudSync = useCallback(async (deleteRemote: boolean) => {
    if (deleteRemote) await deleteRemoteSync(accountIdRef.current);
    const cfg = disableSync(accountIdRef.current);
    setSyncConfig(cfg);
    lastSyncFpRef.current = fingerprintState(stateRef.current);
    const message = deleteRemote
      ? tr(lang, "أُوقف الربط وحُذفت النسخة السحابية لهذا المفتاح.", "Sync stopped and the cloud copy was deleted.")
      : tr(lang, "أُوقف الربط على هذا الجهاز؛ بقيت نسختك السحابية كما هي ويمكنك الربط بها لاحقًا.", "Sync stopped on this device; your cloud copy remains.");
    setSyncNotice(message);
    toast(message, "info");
  }, [toast, lang]);

  useEffect(() => {
    setSyncConfig(loadSyncConfig(account.id));
    lastSyncFpRef.current = fingerprintState(stateRef.current);
    setSyncNotice("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id]);

  // مزامنة تلقائية بعد أي تغيير محلي في التقدم (مع مهلة تجميع)
  useEffect(() => {
    if (!syncConfig?.enabled) return;
    if (fingerprintState(state) === lastSyncFpRef.current) return;
    const timer = window.setTimeout(() => {
      void runCloudSync(false);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [state, syncConfig?.enabled, runCloudSync]);

  // مزامنة عند فتح التطبيق/عودة الاتصال/العودة للتطبيق
  useEffect(() => {
    const trySync = () => {
      const cfg = loadSyncConfig(accountIdRef.current);
      if (cfg?.enabled) void runCloudSync(false);
    };
    const onOnline = () => trySync();
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") trySync();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setTimeout(trySync, 2500);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearTimeout(timer);
    };
  }, [account.id, runCloudSync]);

  const syncUi = useMemo<HifzSyncUi>(() => ({
    config: syncConfig,
    busy: syncBusy,
    notice: syncNotice,
    enable: enableCloudSync,
    pair: pairCloudSync,
    syncNow: (manual = true) => runCloudSync(manual),
    disable: disableCloudSync,
    dismissNotice: () => setSyncNotice(""),
  }), [syncConfig, syncBusy, syncNotice, enableCloudSync, pairCloudSync, runCloudSync, disableCloudSync]);

  const runTasmee = useCallback<HifzCtl["runTasmee"]>((launch) => {
    setTasmee(launch);
  }, []);

  const closeTasmee = useCallback(() => setTasmee(null), []);

  const openMushaf = useCallback<HifzCtl["openMushaf"]>((surah, ayah) => {
    const global = globalAyahOf(surah, ayah);
    setMushaf({ page: 1, highlight: global, surah, ayah });
    void loadHafsPages()
      .then((pages) => {
        const foundIndex = pages.findIndex((rows) => rows.some((row) => row[0] === surah && row[1] === ayah));
        const pageNo = foundIndex >= 0 ? foundIndex + 1 : Math.max(1, Math.floor((global - 1) / 20) + 1);
        setMushaf((prev) => (prev && prev.highlight === global ? { ...prev, page: pageNo } : prev));
      })
      .catch(() => {
        /* تبقى الصفحة التقديرية */
      });
  }, []);

  const closeMushaf = useCallback(() => setMushaf(null), []);

  const go = useCallback<HifzCtl["go"]>((next) => {
    setTasmee(null);
    setMushaf(null);
    if (next === "home" || next === "session") setView("today");
    else if (next === "plans") {
      setView("today");
      setWizard({ plan: null });
    } else if (next === "hard") setView("errors");
    else if (next === "tasmee") setView("tasmee");
    else setView(next);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const ctl = useMemo<HifzCtl>(() => ({
    account,
    state,
    update,
    toast,
    view,
    go,
    tasmee,
    runTasmee,
    closeTasmee,
    mushaf,
    openMushaf,
    closeMushaf,
    selectedPlanId,
    setSelectedPlanId,
    sync: syncUi,
  }), [account, state, update, toast, view, go, tasmee, runTasmee, closeTasmee, mushaf, openMushaf, closeMushaf, selectedPlanId, syncUi]);

  const startLevels = useCallback(
    (launch: Omit<LevelLaunch, "onExit">) => {
      setLevelLaunch({ ...launch, onExit: () => setLevelLaunch(null) });
    },
    [],
  );

  const activeMain: MainView | null = (["today", "errors", "review", "achievements", "settings"] as MainView[]).includes(view as MainView)
    ? (view as MainView)
    : null;
  const legacyView = LEGACY_VIEWS.includes(view as LegacyView) ? (view as LegacyView) : null;
  const levelName = LEVELS[Math.max(0, Math.min(5, (state.profile.level || 1) - 1))].name;
  const isGuest = account.id.startsWith("guest-");
  const activePlan = state.plans.find((p) => p.status === "active") ?? null;

  const legacyTitle: Record<LegacyView, { ar: string; en: string }> = {
    reports: { ar: "التقارير والإحصائيات", en: "Reports & stats" },
    placement: { ar: "اختبار تحديد المستوى", en: "Placement test" },
    companion: { ar: "رفيق الحفظ", en: "Memorization companion" },
    tasmee: { ar: "التسميع الذكي", en: "Smart recitation" },
    hard: { ar: "الآيات الصعبة", en: "Hard verses" },
  };

  return (
    <div className="hifz-app hv-app" dir={lang === "en" ? "ltr" : "rtl"}>
      <header className="hv-header">
        <div className="hv-brand">
          <span className="hv-brand-mark" aria-hidden="true"><Icon name="bookOpen" size={22} /></span>
          <div>
            <h1 className="hv-title">{tr(lang, "الحفظ", "Memorization")}</h1>
            <p className="hv-subtitle">
              {activePlan
                ? activePlan.name
                : state.profile.level
                  ? tr(lang, `المستوى ${state.profile.level} · ${levelName}`, `Level ${state.profile.level}`)
                  : tr(lang, "حفظ القرآن الكريم", "Quran memorization")}
            </p>
          </div>
        </div>
        <div className="hv-header-pills">
          {isGuest ? <span className="hv-pill">{tr(lang, "زائر", "Guest")}</span> : null}
          <span className="hv-pill hv-monospace">{tr(lang, `${state.profile.streakDays || 0} يوم`, `${state.profile.streakDays || 0}d`)}</span>
        </div>
      </header>

      <nav className="hv-nav" aria-label={tr(lang, "أقسام نظام الحفظ", "Memorization sections")}>
        <button
          type="button"
          className="hv-nav-btn hv-nav-add"
          onClick={() => setWizard({ plan: null })}
          aria-label={tr(lang, "إضافة خطة حفظ جديدة", "Add a new memorization plan")}
          title={tr(lang, "إضافة خطة حفظ جديدة", "Add a new memorization plan")}
        >
          <Icon name="plus" size={24} strokeWidth={2.1} />
        </button>
        {NAV.map((item) => {
          const active = activeMain === item.id && !legacyView;
          return (
            <button
              key={item.id}
              type="button"
              className={`hv-nav-btn${active ? " is-active" : ""}`}
              onClick={() => {
                setTasmee(null);
                setWizard(null);
                setView(item.id);
                if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              aria-label={tr(lang, item.ar, item.en)}
              title={tr(lang, item.ar, item.en)}
              aria-current={active ? "page" : undefined}
            >
              <Icon name={item.icon} size={23} />
            </button>
          );
        })}
      </nav>

      <main className="hv-main">
        {legacyView ? (
          <div className="hv-legacy">
            <div className="hv-legacy-head">
              <button type="button" className="hv-icon-btn" onClick={() => setView("achievements")} aria-label={tr(lang, "رجوع", "Back")}>
                <Icon name="arrow" size={20} className="hv-back-icon" />
              </button>
              <h2 className="hv-h2">{tr(lang, legacyTitle[legacyView].ar, legacyTitle[legacyView].en)}</h2>
            </div>
            {legacyView === "reports" ? <ReportsPanel ctl={ctl} /> : null}
            {legacyView === "placement" ? <PlacementPanel ctl={ctl} /> : null}
            {legacyView === "companion" ? <CompanionPanel ctl={ctl} /> : null}
            {legacyView === "tasmee" ? <SmartTasmeePanel ctl={ctl} /> : null}
            {legacyView === "hard" ? <HardAyahsPanel ctl={ctl} /> : null}
          </div>
        ) : null}

        {!legacyView && activeMain === "today" ? (
          <DailyHome
            ctl={ctl}
            lang={lang}
            onAddPlan={() => setWizard({ plan: null })}
            onEditPlan={(plan) => setWizard({ plan })}
            onStartLevels={startLevels}
          />
        ) : null}

        {!legacyView && activeMain === "errors" ? <ErrorsPanel ctl={ctl} lang={lang} onStartLevels={startLevels} /> : null}

        {!legacyView && activeMain === "review" ? <ReviewPanelV2 ctl={ctl} lang={lang} onStartLevels={startLevels} /> : null}

        {!legacyView && activeMain === "achievements" ? (
          <div className="hv-legacy hv-achievements">
            <div className="hv-shortcuts">
              <button type="button" className="hv-chip" onClick={() => setView("reports")}>
                <Icon name="star" size={15} /> {tr(lang, "التقارير", "Reports")}
              </button>
              <button type="button" className="hv-chip" onClick={() => setView("placement")}>
                <Icon name="target" size={15} /> {tr(lang, "اختبار المستوى", "Placement test")}
              </button>
              <button type="button" className="hv-chip" onClick={() => setView("companion")}>
                <Icon name="sparkles" size={15} /> {tr(lang, "رفيق الحفظ", "Companion")}
              </button>
            </div>
            <AchievementsPanel ctl={ctl} />
          </div>
        ) : null}

        {!legacyView && activeMain === "settings" ? <HifzSettingsPanel ctl={ctl} /> : null}
      </main>

      {wizard ? (
        <PlanWizard
          ctl={ctl}
          lang={lang}
          initialPlan={wizard.plan}
          onClose={() => setWizard(null)}
          onCreated={(plan) => {
            setSelectedPlanId(plan.id);
            setView("today");
          }}
        />
      ) : null}

      {levelLaunch ? <LevelSession ctl={ctl} launch={levelLaunch} onExit={() => setLevelLaunch(null)} /> : null}

      {tasmee ? (
        <div className="hifz-runner-layer" role="dialog" aria-modal="true" aria-label={tasmee.title}>
          <TasmeeRunner ctl={ctl} launch={tasmee} onExit={closeTasmee} />
        </div>
      ) : null}

      {mushaf ? <MushafView ctl={ctl} /> : null}

      <div className="hifz-toasts" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`hifz-toast is-${item.kind}`}>{item.message}</div>
        ))}
      </div>
    </div>
  );
}
