import { useCallback, useEffect, useMemo, useState } from "react";
import type { Account } from "../../lib/auth";
import { Icon } from "./ui";
import {
  MEMO_PRESETS,
  createMemoPlan,
  loadMemoState,
  memoDueReviews,
  memoItemsOf,
  memoPlanOf,
  memoStatusLabel,
  memoTotals,
  memoTodayProgress,
  memoTodayTasks,
  saveMemoState,
  setMemoPlanActive,
  updateMemoDaily,
  unresolvedErrors,
  type MemoItem,
  type MemoPath,
  type MemoPlan,
  type MemoState,
} from "../../lib/memo";
import MemoSession from "./MemoSession";

const PATH_META: Record<MemoPath, { title: string; subtitle: string; icon: "book" | "sparkles" }> = {
  quran: { title: "حفظ القرآن الكريم", subtitle: "خطة إتمام الحفظ مع تسميع صوتي وكتابي وتصحيح كلمة بكلمة.", icon: "book" },
  tuhfa: { title: "حفظ تحفة الأطفال", subtitle: "متن التحفة بيتًا بيتًا مع الشرح وأحكام التجويد والتسميع.", icon: "sparkles" },
};

export default function MemoHome({ account }: { account: Account }) {
  const [state, setState] = useState<MemoState>(() => loadMemoState(account.id));
  const [path, setPath] = useState<MemoPath | null>(null);
  const [session, setSession] = useState<{ item: MemoItem; plan: MemoPlan } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dailyDraft, setDailyDraft] = useState("");
  const [customDaily, setCustomDaily] = useState("");

  useEffect(() => {
    setState(loadMemoState(account.id));
    const reload = () => setState(loadMemoState(account.id));
    window.addEventListener("thimar:memo", reload);
    return () => window.removeEventListener("thimar:memo", reload);
  }, [account.id]);

  /* استيراد لطيف لتقدّم الخطة القديمة: عدد الدروس المكتملة فقط، مع الإبقاء على
     البيانات القديمة كما هي في مفتاحها، ولا يُحذف أي سجل تاريخي. */
  useEffect(() => {
    let cancelled = false;
    const migrate = async () => {
      const raw = localStorage.getItem(`thimar.memorize.plans.${account.id}.v1`);
      if (!raw) return;
      const legacy = JSON.parse(raw) as Array<{
        book?: string;
        capacity?: number;
        steps?: Array<{ completed?: boolean }>;
      }>;
      if (!Array.isArray(legacy) || !legacy.length) return;
      const latest = legacy[legacy.length - 1];
      const done = (latest.steps ?? []).filter((step) => step.completed).length;
      const flag = `thimar.memo.migrated.${account.id}.v1`;
      if (!done || localStorage.getItem(flag)) return;
      const path: MemoPath = latest.book === "tuhfa" ? "tuhfa" : "quran";
      const current = loadMemoState(account.id);
      if (current.plans.length) return;
      const capacity = Math.max(1, Math.round(Number(latest.capacity) || 1));
      let next = await createMemoPlan(account.id, path, "custom", capacity);
      if (cancelled) return;
      const plan = memoPlanOf(next, path);
      if (plan) {
        const ordered = memoItemsOf(next, plan.id).slice(0, done);
        const byId = new Map(ordered.map((item) => [item.id, item]));
        const now = Date.now();
        next = {
          ...next,
          items: next.items.map((item) => (byId.has(item.id) ? { ...item, status: "memorized", attempts: 1, bestAccuracy: 0.9, reviewAt: now } : item)),
        };
        saveMemoState(account.id, next);
      }
      localStorage.setItem(flag, "1");
      if (!cancelled) setState(next);
    };
    void migrate().catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id]);

  const toast = useCallback((message: string, kind: "error" | "success" = "success") => {
    setError(message);
    window.dispatchEvent(new CustomEvent("thimar:toast", { detail: { message, kind } }));
  }, []);

  const totals = useMemo(() => memoTotals(state), [state]);
  const today = useMemo(() => memoTodayProgress(state), [state]);
  const tasks = useMemo(() => memoTodayTasks(state), [state]);
  const activePlan = path ? memoPlanOf(state, path) : null;
  const planItems = useMemo(() => (activePlan ? memoItemsOf(state, activePlan.id) : []), [state, activePlan]);
  const due = useMemo(() => memoDueReviews(state), [state]);
  const nextItem = useMemo(() => planItems.find((item) => item.status === "new") ?? null, [planItems]);
  /* مهام المسار الحالي فقط حتى لا تختلط خطة القرآن بخطة التحفة. */
  const planReviews = useMemo(
    () => (activePlan ? tasks.reviews.filter((item) => item.planId === activePlan.id) : []),
    [tasks, activePlan],
  );
  const planNew = activePlan && tasks.newItem && tasks.newItem.planId === activePlan.id ? tasks.newItem : nextItem;
  const recentErrors = useMemo(
    () => state.errors.filter((item) => !item.resolved).slice(-6).reverse(),
    [state.errors],
  );

  const refresh = () => setState(loadMemoState(account.id));

  const startPlan = async (presetId: string) => {
    if (!path || busy) return;
    setBusy(true);
    try {
      const daily = presetId === "custom" ? Number(customDaily) || undefined : undefined;
      if (presetId === "custom" && !daily) {
        toast("اكتب مقدار الحفظ اليومي أولًا.", "error");
        return;
      }
      const next = await createMemoPlan(account.id, path, presetId, daily);
      setState(next);
      setCustomDaily("");
      toast("أُنشئت الخطة، بالتوفيق في رحلتك 📖");
    } catch {
      toast("تعذّر إنشاء الخطة. تحقّق من تحميل نص المصحف ثم أعد المحاولة.", "error");
    } finally {
      setBusy(false);
    }
  };

  const saveDaily = async (plan: MemoPlan, value: string) => {
    const daily = Number(value);
    if (!daily || daily < 1) {
      toast("اكتب مقدارًا يوميًا صحيحًا.", "error");
      return;
    }
    setBusy(true);
    try {
      const next = await updateMemoDaily(account.id, plan.id, daily);
      setState(next);
      setDailyDraft("");
      toast("تعدّلت الخطة، وكل ما حفظته محفوظ كما هو ✓");
    } catch {
      toast("تعذّر تعديل الخطة الآن.", "error");
    } finally {
      setBusy(false);
    }
  };

  if (session) {
    return (
      <MemoSession
        account={account}
        item={session.item}
        onExit={() => {
          setSession(null);
          refresh();
        }}
        onChanged={refresh}
      />
    );
  }

  if (!path) {
    return (
      <div className="page memo-page">
        <div className="memo-hero">
          <span className="memo-eyebrow"><Icon name="sparkles" size={14} /> رحلتك مع الحفظ</span>
          <h2>الحفظ</h2>
          <p>خطة واضحة، تسميع بالصوت أو الكتابة، وتصحيح كلمة بكلمة — يعمل دون إنترنت.</p>
          <div className="memo-hero-stats">
            <div><strong>{totals.progress}٪</strong><span>نسبة التقدم</span></div>
            <div><strong>{totals.mastered + totals.memorized}</strong><span>درسًا محفوظًا</span></div>
            <div><strong>{totals.due}</strong><span>مراجعة مستحقة</span></div>
            <div><strong>{totals.streak}</strong><span>يوم التزام</span></div>
          </div>
        </div>

        <div className="memo-paths">
          {(["quran", "tuhfa"] as const).map((id) => {
            const meta = PATH_META[id];
            const plan = memoPlanOf(state, id);
            const items = plan ? memoItemsOf(state, plan.id) : [];
            const done = items.filter((item) => item.status === "mastered" || item.status === "memorized").length;
            const percent = items.length ? Math.round((done / items.length) * 100) : 0;
            const pathDue = due.filter((item) => item.path === id);
            return (
              <button
                key={id}
                type="button"
                className={`memo-path memo-path-${id}`}
                onClick={() => {
                  setPath(id);
                  setDailyDraft("");
                }}
              >
                <span className="memo-path-icon"><Icon name={meta.icon} size={26} /></span>
                <span className="memo-path-copy">
                  <strong>{meta.title}</strong>
                  <small>{meta.subtitle}</small>
                  {plan ? (
                    <span className="memo-path-meta">
                      <span>{plan.name}</span>
                      <span>{done}/{items.length} درسًا</span>
                      <span>{pathDue.length} مراجعة</span>
                    </span>
                  ) : (
                    <span className="memo-path-meta"><span>لم تبدأ الخطة بعد</span></span>
                  )}
                  <span className="memo-path-bar"><span style={{ width: `${percent}%` }} /></span>
                </span>
                <span className="memo-path-go"><Icon name="arrow-left" size={18} /></span>
              </button>
            );
          })}
        </div>

        <div className="memo-card">
          <div className="memo-card-head">
            <h3>إنجاز اليوم</h3>
            <span className="memo-muted">يتحدّث تلقائيًا مع كل تسميع</span>
          </div>
          <div className="memo-grid-4">
            <div><strong>{today.newDone}</strong><span>حفظ جديد</span></div>
            <div><strong>{today.reviewsDone}</strong><span>مراجعات</span></div>
            <div><strong>{totals.due}</strong><span>مستحق الآن</span></div>
            <div><strong>{totals.streak}</strong><span>أيام متتابعة</span></div>
          </div>
        </div>

        {error ? <p className="memo-note memo-note-error" role="status">{error}</p> : null}
      </div>
    );
  }

  const meta = PATH_META[path];

  return (
    <div className="page memo-page">
      <div className="memo-top">
        <button type="button" className="ghost-button" onClick={() => setPath(null)}>
          <Icon name="arrow-right" size={16} /> الحفظ
        </button>
        <span className="memo-eyebrow"><Icon name={meta.icon} size={14} /> {meta.title}</span>
      </div>

      {!activePlan ? (
        <div className="memo-card">
          <div className="memo-card-head">
            <h3>اختر خطتك</h3>
            <span className="memo-muted">{path === "quran" ? "من أول المصحف إلى آخره" : "متن تحفة الأطفال كاملًا"}</span>
          </div>
          <div className="memo-presets">
            {MEMO_PRESETS[path].map((preset) => (
              <button key={preset.id} type="button" className="memo-preset" disabled={busy} onClick={() => void startPlan(preset.id)}>
                <strong>{preset.label}</strong>
                <small>{preset.hint}</small>
              </button>
            ))}
          </div>
          <div className="memo-custom">
            <label>
              <span>خطة مخصصة — مقدار الحفظ اليومي</span>
              <input
                inputMode="numeric"
                value={customDaily}
                onChange={(event) => setCustomDaily(event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
                placeholder={path === "quran" ? "عدد الآيات في اليوم" : "عدد الأبيات في اليوم"}
                aria-label="مقدار الحفظ اليومي"
              />
            </label>
            <button type="button" className="primary-button" disabled={busy} onClick={() => void startPlan("custom")}>
              {busy ? "جارٍ التجهيز…" : "ابدأ الخطة"}
            </button>
          </div>
          {error ? <p className="memo-note memo-note-error" role="status">{error}</p> : null}
        </div>
      ) : (
        <>
          <div className="memo-plan">
            <div className="memo-plan-copy">
              <span className="memo-eyebrow">الخطة النشطة</span>
              <strong>{activePlan.name}</strong>
              <small>
                {activePlan.perDay} {path === "quran" ? "آية" : "بيتًا"} يوميًا · {activePlan.active ? "سارية" : "موقوفة"}
                {" · "}{activePlan.days} يومًا
              </small>
            </div>
            <div className="memo-plan-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  const next = setMemoPlanActive(account.id, activePlan.id, !activePlan.active);
                  setState(next);
                }}
              >
                <Icon name={activePlan.active ? "pause" : "play"} size={15} /> {activePlan.active ? "إيقاف الخطة" : "استئناف الخطة"}
              </button>
              <label className="memo-inline-edit">
                <input
                  inputMode="numeric"
                  value={dailyDraft}
                  placeholder={String(activePlan.perDay)}
                  onChange={(event) => setDailyDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
                  aria-label="تعديل مقدار الحفظ اليومي"
                />
                <button type="button" className="ghost-button" disabled={busy || !dailyDraft} onClick={() => void saveDaily(activePlan, dailyDraft)}>
                  حفظ المقدار
                </button>
              </label>
            </div>
          </div>

          <div className="memo-card">
            <div className="memo-card-head">
              <h3>مهام اليوم</h3>
              <span className="memo-muted">المراجعة أولًا عند تراكمها</span>
            </div>
            {planReviews.length === 0 && !planNew ? (
              <p className="memo-muted">لا مهام متبقية اليوم — أحسنت! عد غدًا لمتابعة الخطة.</p>
            ) : null}
            <div className="memo-tasks">
              {planReviews.map((item) => (
                <button key={item.id} type="button" className="memo-task memo-task-review" onClick={() => setSession({ item, plan: activePlan })}>
                  <span className="memo-task-badge">مراجعة</span>
                  <strong>{item.label}</strong>
                  <small>
                    {unresolvedErrors(state, item.id)} كلمة تحتاج ضبطًا · {memoStatusLabel(item.status)}
                  </small>
                </button>
              ))}
              {planNew ? (
                <button key={planNew.id} type="button" className="memo-task memo-task-new" onClick={() => setSession({ item: planNew, plan: activePlan })}>
                  <span className="memo-task-badge">حفظ جديد</span>
                  <strong>{planNew.label}</strong>
                  <small>{memoStatusLabel(planNew.status)} · {planNew.path === "quran" ? "آيات جديدة" : "أبيات جديدة"}</small>
                </button>
              ) : null}
            </div>
          </div>

          <div className="memo-card">
            <div className="memo-card-head">
              <h3>لوحة التقدم</h3>
              <span className="memo-muted">{activePlan.name}</span>
            </div>
            <div className="memo-grid-4">
              <div><strong>{planItems.filter((item) => item.status === "mastered").length}</strong><span>متقن</span></div>
              <div><strong>{planItems.filter((item) => item.status === "memorized").length}</strong><span>محفوظ مبدئيًا</span></div>
              <div><strong>{planItems.filter((item) => item.status === "review").length}</strong><span>يحتاج مراجعة</span></div>
              <div><strong>{due.filter((item) => item.planId === activePlan.id).length}</strong><span>مراجعة مستحقة</span></div>
            </div>
            <div className="memo-progress-bar"><span style={{ width: `${planItems.length ? Math.round(((planItems.filter((item) => item.status === "mastered" || item.status === "memorized").length) / planItems.length) * 100) : 0}%` }} /></div>
          </div>

          <div className="memo-card">
            <div className="memo-card-head">
              <h3>سجل الحفظ</h3>
              <span className="memo-muted">آخر المحاولات</span>
            </div>
            {state.attempts.length === 0 ? (
              <p className="memo-muted">لم تُسجّل محاولة بعد — ابدأ أول درس من مهام اليوم.</p>
            ) : (
              <ul className="memo-log">
                {[...state.attempts].reverse().slice(0, 6).map((attempt, index) => {
                  const item = state.items.find((entry) => entry.id === attempt.itemId);
                  return (
                    <li key={`${attempt.at}-${index}`}>
                      <span>{item?.label ?? "درس"}</span>
                      <span className="memo-muted">{attempt.method === "voice" ? "صوتي" : "كتابي"} · {Math.round(attempt.accuracy * 100)}٪ · {attempt.errors} خطأ</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {recentErrors.length ? (
            <div className="memo-card">
              <div className="memo-card-head">
                <h3>أخطاء تحتاج مراجعة</h3>
                <span className="memo-muted">مراجعة أذكى للأخطاء المتكررة</span>
              </div>
              <ul className="memo-errors">
                {recentErrors.map((item) => (
                  <li key={item.id}>
                    <span className="memo-error-word">{item.expected}</span>
                    {item.spoken ? <span className="memo-muted">سمعت: {item.spoken}</span> : null}
                    <span className="memo-muted">{item.kind === "omission" ? "كلمة ناقصة" : item.kind === "insertion" ? "كلمة زائدة" : item.kind === "reorder" ? "ترتيب" : "استبدال"}{item.retries ? ` · ${item.retries} إعادة` : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {nextItem ? null : <p className="memo-note">أكملت دروس الخطة كلها — راجع ما هو مستحق لتبقى متقنًا 🌟</p>}
        </>
      )}

      {error ? <p className="memo-note memo-note-error" role="status">{error}</p> : null}
    </div>
  );
}
