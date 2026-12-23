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
import type { HifzState } from "../../../lib/hifz/types";
import { loadHafsPages } from "../../../lib/mushafText";
import AchievementsPanel from "./AchievementsPanel";
import CompanionPanel from "./CompanionPanel";
import HardAyahsPanel from "./HardAyahsPanel";
import HifzSettingsPanel from "./HifzSettingsPanel";
import MushafView from "./MushafView";
import PlacementPanel from "./PlacementPanel";
import PlansPanel from "./PlansPanel";
import ReportsPanel from "./ReportsPanel";
import ReviewPanel from "./ReviewPanel";
import SessionPanel from "./SessionPanel";
import SmartTasmeePanel from "./SmartTasmeePanel";
import TasmeeRunner from "./TasmeeRunner";
import type { HifzCtl, HifzMushafState, HifzSyncUi, HifzView, TasmeeLaunch } from "./types";
import { Icon, type IconName } from "../ui";

type Toast = { id: number; message: string; kind: "success" | "error" | "info" };

const TABS: { id: HifzView; label: string; icon: IconName }[] = [
  { id: "plans", label: "خططي", icon: "folder" },
  { id: "session", label: "جلسة اليوم", icon: "book" },
  { id: "tasmee", label: "التسميع الذكي", icon: "mic" },
  { id: "review", label: "المراجعة", icon: "refresh" },
  { id: "hard", label: "الآيات الصعبة", icon: "star" },
  { id: "companion", label: "رفيق الحفظ", icon: "leaf" },
  { id: "achievements", label: "إنجازاتي", icon: "trophy" },
  { id: "reports", label: "التقارير والإحصائيات", icon: "chart" },
];

export default function HifzApp({ account }: { account: Account }) {
  const [state, setState] = useState<HifzState>(() => loadHifzState(account.id));
  const [view, setView] = useState<HifzView>("session");
  const [tasmee, setTasmee] = useState<TasmeeLaunch | null>(null);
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
      if (merged.plans.length || merged.attempts.length) toast("نُقل تقدّم جلسة الزائر إلى حسابك ودُمج دون تكرار");
    } else {
      setState(loadHifzState(account.id));
    }
    setSelectedPlanId(null);
    setTasmee(null);
    setMushaf(null);
  }, [account.id, toast]);

  const update = useCallback<HifzCtl["update"]>((updater, message) => {
    setState((prev) => updater(prev));
    if (message) {
      if (typeof message === "string") toast(message, "success");
      else toast(message.message, message.kind ?? "success");
    }
  }, [toast]);

  // جدولة الإشعارات عند التفعيل
  useEffect(() => {
    if (!state.settings.notificationsEnabled) return;
    void syncHifzNotifications(state.settings, account.id).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settings.notificationsEnabled, state.settings.dailyTime, state.settings.weekdays, account.id]);

  // فحص دوري للتذكير اليومي وإشعار الانقطاع (ويب + Capacitor)
  useEffect(() => {
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await runHifzReminderCheck(stateRef.current);
        if (result.sent.length) {
          setState((prev) => ({ ...result.state, updatedAt: Math.max(prev.updatedAt, result.state.updatedAt) }));
          if (result.sent.length) toast("أُرسل تذكير الحفظ", "info");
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
  }, [toast]);


  // ===== المزامنة السحابية: تعمل محليًا أولًا وتُزامن تلقائيًا عند التغيير/العودة للاتصال =====
  const runCloudSync = useCallback(async (manual = true): Promise<boolean> => {
    const accountId = accountIdRef.current;
    const cfg = loadSyncConfig(accountId);
    if (!cfg || !cfg.enabled) {
      if (manual) setSyncNotice("المزامنة غير مفعّلة على هذا الجهاز.");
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
  }, [toast]);

  const enableCloudSync = useCallback(async () => {
    const cfg = enableSync(accountIdRef.current);
    lastSyncFpRef.current = "";
    setSyncConfig(cfg);
    setSyncNotice("جارٍ رفع تقدمك للسحابة...");
    await runCloudSync(true);
  }, [runCloudSync]);

  const pairCloudSync = useCallback(async (key: string): Promise<boolean> => {
    const cfg = pairSync(accountIdRef.current, key);
    if (!cfg) {
      toast("مفتاح المزامنة غير صالح — يجب أن يكون 43 حرفًا من A-Z وa-z و0-9 و-_ كما نُسخ من الجهاز الآخر.", "error");
      return false;
    }
    lastSyncFpRef.current = "";
    setSyncConfig(cfg);
    setSyncNotice("جارٍ جلب تقدم جهازك الآخر ودمجه...");
    const ok = await runCloudSync(true);
    return ok;
  }, [runCloudSync, toast]);

  const disableCloudSync = useCallback(async (deleteRemote: boolean) => {
    if (deleteRemote) await deleteRemoteSync(accountIdRef.current);
    const cfg = disableSync(accountIdRef.current);
    setSyncConfig(cfg);
    lastSyncFpRef.current = fingerprintState(stateRef.current);
    const message = deleteRemote
      ? "أُوقف الربط وحُذفت النسخة السحابية لهذا المفتاح."
      : "أُوقف الربط على هذا الجهاز؛ بقيت نسختك السحابية كما هي ويمكنك الربط بها لاحقًا.";
    setSyncNotice(message);
    toast(message, "info");
  }, [toast]);

  // إعادة تحميل حالة المزامنة عند تغيير الحساب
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
    setView(next === "home" ? "session" : next);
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

  const activeTab: HifzView = view === "home" || view === "placement" || view === "settings" ? "session" : view;
  const levelName = LEVELS[Math.max(0, Math.min(5, (state.profile.level || 1) - 1))].name;
  const isGuest = account.id.startsWith("guest-");

  return (
    <div className="hifz-app">
      <div className="hifz-topbar">
        <div className="hifz-brand">
          <span className="hifz-brand-icon" aria-hidden="true"><Icon name="leaf" size={22} /></span>
          <div>
            <h1 className="hifz-title">نظام الحفظ</h1>
            <p className="hifz-muted hifz-small">حفظ القرآن الكريم — خطط وتسميع ومراجعة ورفيق ذكي</p>
          </div>
        </div>
        <div className="hifz-top-actions">
          <span className="hifz-pill">المستوى {state.profile.level}: {levelName}</span>
          {isGuest ? <span className="hifz-pill" title="بياناتك محفوظة محليًا على هذا الجهاز">زائر</span> : null}
          <button type="button" className={`hifz-icon-btn${view === "settings" ? " is-active" : ""}`} onClick={() => go("settings")} aria-label="إعدادات الحفظ" title="إعدادات الحفظ"><Icon name="settings" size={19} /></button>
        </div>
      </div>

      <nav className="hifz-tabs" aria-label="أقسام نظام الحفظ">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`hifz-tab${activeTab === tab.id && view !== "settings" ? " is-active" : ""}`}
            onClick={() => go(tab.id)}
            aria-current={activeTab === tab.id && view !== "settings" ? "page" : undefined}
          >
            <span aria-hidden="true"><Icon name={tab.icon} size={17} /></span>
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

      <div className="hifz-content">
        {view === "session" || view === "home" ? <SessionPanel ctl={ctl} /> : null}
        {view === "plans" ? <PlansPanel ctl={ctl} /> : null}
        {view === "placement" ? <PlacementPanel ctl={ctl} /> : null}
        {view === "tasmee" ? <SmartTasmeePanel ctl={ctl} /> : null}
        {view === "review" ? <ReviewPanel ctl={ctl} /> : null}
        {view === "hard" ? <HardAyahsPanel ctl={ctl} /> : null}
        {view === "companion" ? <CompanionPanel ctl={ctl} /> : null}
        {view === "achievements" ? <AchievementsPanel ctl={ctl} /> : null}
        {view === "reports" ? <ReportsPanel ctl={ctl} /> : null}
        {view === "settings" ? <HifzSettingsPanel ctl={ctl} /> : null}
      </div>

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
