import { useMemo, useState } from "react";
import { reciters } from "../../../data/reciters";
import { surahs } from "../../../data/surahs";
import { loadHafsPages } from "../../../lib/mushafText";
import {
  createPlan,
  deletePlan,
  pausePlan,
  planProgress,
  planDays,
  smartDailyAmount,
  updatePlan,
  type CreatePlanInput,
} from "../../../lib/hifz/engine";
import { dateKey, surahNameOf, TOTAL_AYAT, ayatInSurah } from "../../../lib/hifz/quranMeta";
import type { PlanKind, SplitMode } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";

const KIND_OPTIONS: { id: PlanKind; label: string; hint: string }[] = [
  { id: "surah", label: "سورة محددة", hint: "احفظ سورة كاملة أو نطاقًا منها" },
  { id: "juz", label: "جزء محدد", hint: "احفظ جزءًا كاملًا من القرآن" },
  { id: "deadline", label: "هدف زمني لختم القرآن", hint: "حدّد تاريخًا وتوزّع الخطة عليه" },
  { id: "ayahs-per-day", label: "عدد آيات يوميًا", hint: "حدّد مقدارًا ثابتًا كل يوم" },
  { id: "full-quran", label: "ختم القرآن كاملًا", hint: "من الفاتحة إلى الناس" },
  { id: "revision", label: "مراجعة المحفوظ", hint: "مراجعة ما حفظته دون جديد" },
  { id: "intensive-hard", label: "مكثفة للآيات الصعبة", hint: "تدريب مركز على الآيات الصعبة" },
];

const SPLIT_OPTIONS: { id: SplitMode; label: string }[] = [
  { id: "single", label: "على دفعة واحدة" },
  { id: "ayah", label: "آية آية" },
  { id: "group", label: "مجموعات آيات" },
  { id: "page", label: "صفحة كاملة يوميًا" },
  { id: "multi-page", label: "وجهين أو أكثر يوميًا" },
];

export default function PlansPanel({ ctl }: { ctl: HifzCtl }) {
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [kind, setKind] = useState<PlanKind>("surah");
  const [mode, setMode] = useState<"smart" | "manual">("smart");
  const [name, setName] = useState("");
  const [surah, setSurah] = useState(1);
  const [fromAyah, setFromAyah] = useState(1);
  const [toAyah, setToAyah] = useState(ayatInSurah(1));
  const [juz, setJuz] = useState(1);
  const [targetDate, setTargetDate] = useState("");
  const [days, setDays] = useState(30);
  const [dailyAyahs, setDailyAyahs] = useState("");
  const [dailyMinutes, setDailyMinutes] = useState<number>(ctl.state.settings.sessionMinutes || 30);
  const [sessionsPerDay, setSessionsPerDay] = useState(1);
  const [splitMode, setSplitMode] = useState<SplitMode>("single");
  const [pagesPerDay, setPagesPerDay] = useState(2);
  const [reciter, setReciter] = useState(ctl.state.settings.reciter);
  const [speed, setSpeed] = useState(ctl.state.settings.speed);
  const [repeat, setRepeat] = useState(ctl.state.settings.repeat);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDaily, setEditDaily] = useState("");
  const [editMinutes, setEditMinutes] = useState(30);
  const [editDate, setEditDate] = useState("");
  const [editSessions, setEditSessions] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteProgress, setDeleteProgress] = useState(false);
  const [deleteHistory, setDeleteHistory] = useState(false);

  const level = ctl.state.profile.level || 1;
  const smartPreview = useMemo(() => smartDailyAmount(level, dailyMinutes), [level, dailyMinutes]);
  const plans = ctl.state.plans;

  function resetForm() {
    setFormError("");
    setKind("surah");
    setMode("smart");
    setName("");
    setSurah(1);
    setFromAyah(1);
    setToAyah(ayatInSurah(1));
    setJuz(1);
    setTargetDate("");
    setDays(30);
    setDailyAyahs("");
    setSessionsPerDay(1);
    setSplitMode("single");
    setPagesPerDay(2);
  }

  async function submitPlan() {
    if (busy) return;
    setBusy(true);
    setFormError("");
    try {
      if ((splitMode === "page" || splitMode === "multi-page") && kind !== "revision" && kind !== "intensive-hard") {
        // نحتاج فهرس الصفحات لبناء خطة بالصفحات
      }
      let pageRows: number[][][] | undefined;
      if (splitMode === "page" || splitMode === "multi-page") {
        const rows = await loadHafsPages();
        pageRows = rows as unknown as number[][][];
      }
      const input: CreatePlanInput = {
        kind,
        mode,
        name: name.trim() || undefined,
        startDate: dateKey(),
        surah: kind === "surah" ? surah : undefined,
        fromAyah: kind === "surah" ? fromAyah : undefined,
        toAyah: kind === "surah" ? toAyah : undefined,
        juz: kind === "juz" ? juz : undefined,
        targetDate: kind === "deadline" ? targetDate || undefined : undefined,
        days: kind === "full-quran" || kind === "revision" ? days : kind === "deadline" && !targetDate ? days : undefined,
        dailyAyahs: dailyAyahs ? Number(dailyAyahs) : undefined,
        dailyMinutes,
        sessionsPerDay,
        splitMode,
        pagesPerDay,
        pageRows,
        reciter,
        speed,
        repeat,
        level,
        includeReview: true,
        studyDays: ctl.state.settings.weekdays?.length ? ctl.state.settings.weekdays : [0, 1, 2, 3, 4, 5, 6],
      };
      if (kind === "deadline" && !targetDate) {
        setFormError("حدّد التاريخ المستهدف للختم.");
        setBusy(false);
        return;
      }
      if (kind === "surah" && (toAyah < fromAyah || fromAyah < 1 || toAyah > ayatInSurah(surah))) {
        setFormError("نطاق الآيات غير صحيح لهذه السورة.");
        setBusy(false);
        return;
      }
      const result = createPlan(ctl.state, input);
      ctl.update(() => result.state, `أُنشئت الخطة «${result.plan.name}» — ${result.plan.dailyAyahs} آية يوميًا خلال ${result.plan.days} يوم`);
      resetForm();
      setShowForm(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّر إنشاء الخطة.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <div className="hifz-card-head">
          <div>
            <h2 className="hifz-h2">خططي</h2>
            <p className="hifz-muted">أنشئ أكثر من خطة وشغّلها معًا. الخطة الذكية توزّع الحفظ والمراجعة حسب مستواك ووقتك.</p>
          </div>
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "إغلاق" : "＋ خطة جديدة"}
          </button>
        </div>
        {!ctl.state.placements.length ? (
          <p className="hifz-note">
            لم تخضع لاختبار تحديد المستوى بعد. <button type="button" className="hifz-link" onClick={() => ctl.go("placement")}>ابدأ اختبارًا قصيرًا (دقيقتان)</button> لضبط مقدارج اليومي.
          </p>
        ) : null}
      </div>

      {showForm ? (
        <div className="hifz-card">
          <h3>إنشاء خطة جديدة</h3>
          <div className="hifz-field">
            <span>نوع الخطة</span>
            <div className="hifz-chips">
              {KIND_OPTIONS.map((option) => (
                <button key={option.id} type="button" className={`hifz-chip${kind === option.id ? " is-active" : ""}`} title={option.hint} onClick={() => setKind(option.id)}>
                  {option.label}
                </button>
              ))}
            </div>
            <small className="hifz-muted">{KIND_OPTIONS.find((o) => o.id === kind)?.hint}</small>
          </div>

          <div className="hifz-field">
            <span>نمط الإعداد</span>
            <div className="hifz-chips">
              <button type="button" className={`hifz-chip${mode === "smart" ? " is-active" : ""}`} onClick={() => setMode("smart")}>ذكية تلقائية</button>
              <button type="button" className={`hifz-chip${mode === "manual" ? " is-active" : ""}`} onClick={() => setMode("manual")}>يدوية</button>
            </div>
            <small className="hifz-muted">
              {mode === "smart"
                ? `النظام يقترح مقدارًا يناسب مستواك (${level}) ووقتك: نحو ${smartPreview} آية يوميًا عند ${dailyMinutes} دقيقة.`
                : "تحدّد بنفسك السورة/الآيات والمقدار اليومي."}
            </small>
          </div>

          <div className="hifz-form-grid">
            <label className="hifz-field">
              <span>اسم الخطة (اختياري)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلًا: حفظ جزء عمّ" />
            </label>

            {kind === "surah" ? (
              <>
                <label className="hifz-field">
                  <span>السورة</span>
                  <select value={surah} onChange={(e) => { const s = Number(e.target.value); setSurah(s); setFromAyah(1); setToAyah(ayatInSurah(s)); }}>
                    {surahs.map((s) => <option key={s.n} value={s.n}>{s.n}. {s.name} ({ayatInSurah(s.n)} آية)</option>)}
                  </select>
                </label>
                <label className="hifz-field"><span>من الآية</span><input type="number" min={1} max={ayatInSurah(surah)} value={fromAyah} onChange={(e) => setFromAyah(Number(e.target.value) || 1)} /></label>
                <label className="hifz-field"><span>إلى الآية</span><input type="number" min={1} max={ayatInSurah(surah)} value={toAyah} onChange={(e) => setToAyah(Number(e.target.value) || 1)} /></label>
              </>
            ) : null}

            {kind === "juz" ? (
              <label className="hifz-field">
                <span>الجزء</span>
                <select value={juz} onChange={(e) => setJuz(Number(e.target.value))}>
                  {Array.from({ length: 30 }, (_, i) => i + 1).map((j) => <option key={j} value={j}>الجزء {j}</option>)}
                </select>
              </label>
            ) : null}

            {kind === "deadline" ? (
              <label className="hifz-field">
                <span>التاريخ المستهدف للختم</span>
                <input type="date" value={targetDate} min={dateKey()} onChange={(e) => setTargetDate(e.target.value)} />
              </label>
            ) : null}

            {kind === "full-quran" || kind === "revision" ? (
              <label className="hifz-field">
                <span>عدد الأيام المستهدف</span>
                <input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value) || 30)} />
              </label>
            ) : null}

            <label className="hifz-field">
              <span>{mode === "manual" ? "المقدار اليومي (آيات)" : "المقدار اليومي إن أردت تثبيته"}</span>
              <input type="number" min={1} max={TOTAL_AYAT} value={dailyAyahs} onChange={(e) => setDailyAyahs(e.target.value.replace(/[^\d]/g, ""))} placeholder={mode === "smart" ? `تلقائي ≈ ${smartPreview}` : String(smartPreview)} />
            </label>

            <label className="hifz-field">
              <span>مدة الجلسة اليومية (دقيقة)</span>
              <select value={dailyMinutes} onChange={(e) => setDailyMinutes(Number(e.target.value))}>
                {[10, 15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} دقيقة</option>)}
              </select>
            </label>

            <label className="hifz-field">
              <span>جلسات خلال اليوم</span>
              <select value={sessionsPerDay} onChange={(e) => setSessionsPerDay(Number(e.target.value))}>
                <option value={1}>جلسة واحدة</option>
                <option value={2}>جلستان</option>
                <option value={3}>ثلاث جلسات</option>
                <option value={4}>أربع جلسات</option>
              </select>
            </label>

            <label className="hifz-field">
              <span>تقسيم المقرر</span>
              <select value={splitMode} onChange={(e) => setSplitMode(e.target.value as SplitMode)}>
                {SPLIT_OPTIONS.filter((o) => kind !== "ayahs-per-day" || (o.id !== "page" && o.id !== "multi-page")).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </label>
            {splitMode === "multi-page" ? (
              <label className="hifz-field">
                <span>عدد الصفحات يوميًا</span>
                <input type="number" min={2} max={20} value={pagesPerDay} onChange={(e) => setPagesPerDay(Math.max(2, Number(e.target.value) || 2))} />
              </label>
            ) : null}

            <label className="hifz-field">
              <span>القارئ المفضل</span>
              <select value={reciter} onChange={(e) => setReciter(e.target.value)}>
                {reciters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <label className="hifz-field">
              <span>سرعة التلاوة</span>
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {[0.75, 0.9, 1, 1.15, 1.3].map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </label>
            <label className="hifz-field">
              <span>عدد مرات التكرار</span>
              <select value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
                {[1, 2, 3, 5, 7, 10].map((r) => <option key={r} value={r}>{r} مرات</option>)}
              </select>
            </label>
          </div>

          {kind === "deadline" && targetDate && mode === "smart" ? (
            <p className="hifz-note">
              المدة حتى {targetDate}: {Math.max(1, Math.round((new Date(targetDate).getTime() - Date.now()) / 86400000) + 1)} يومًا. الخطة الذكية ستوزّع الحفظ والمراجعة على الأيام المتاحة.
            </p>
          ) : null}

          {formError ? <p className="hifz-error" role="alert">{formError}</p> : null}
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void submitPlan()} disabled={busy}>{busy ? "جارٍ التجهيز…" : "إنشاء الخطة"}</button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { setShowForm(false); resetForm(); }}>إلغاء</button>
          </div>
        </div>
      ) : null}

      {!plans.length ? (
        <div className="hifz-card hifz-empty">
          <p>لا توجد خطط بعد.</p>
          <p className="hifz-muted">أنشئ خطتك الأولى: سورة قصيرة للبداية، أو خطة زمنية لختم القرآن كاملًا.</p>
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => setShowForm(true)}>＋ إنشاء أول خطة</button>
        </div>
      ) : null}

      <div className="hifz-plan-list">
        {plans.map((plan) => {
          const progress = planProgress(ctl.state, plan.id);
          const dayRows = planDays(ctl.state, plan.id);
          const doneDays = dayRows.filter((d) => d.status === "done").length;
          const statusLabel = plan.status === "active" ? "نشطة" : plan.status === "paused" ? "موقوفة مؤقتًا" : "مكتملة";
          return (
            <div key={plan.id} className={`hifz-card hifz-plan-card is-${plan.status}`}>
              <div className="hifz-card-head">
                <div>
                  <h3>{plan.name}</h3>
                  <p className="hifz-muted">
                    {plan.kind === "revision" || plan.kind === "intensive-hard" ? "مراجعة" : `${plan.dailyAyahs} آية يوميًا`} · {plan.dailyMinutes} دقيقة · {plan.sessionsPerDay > 1 ? `${plan.sessionsPerDay} جلسات يوميًا` : "جلسة يومية"} · نمط {plan.mode === "smart" ? "ذكي" : "يدوي"}
                  </p>
                </div>
                <span className={`hifz-badge is-${plan.status}`}>{statusLabel}</span>
              </div>
              <div className="hifz-progress"><span style={{ width: `${progress.percent}%` }} /></div>
              <div className="hifz-plan-meta">
                <span>الإنجاز {progress.percent}٪ ({progress.completed}/{progress.total} آية)</span>
                <span>الأيام {doneDays}/{plan.days}</span>
                {plan.targetDate ? <span>الهدف {plan.targetDate}</span> : null}
              </div>
              <div className="hifz-actions">
                {plan.status !== "completed" ? (
                  <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => { ctl.setSelectedPlanId(plan.id); ctl.go("session"); }}>جلسة اليوم</button>
                ) : null}
                <button
                  type="button"
                  className="hifz-btn hifz-btn-ghost"
                  onClick={() => {
                    const paused = plan.status === "active";
                    ctl.update((prev) => pausePlan(prev, plan.id, paused), paused ? "أُوقفت الخطة مؤقتًا، وتقدّمك محفوظ" : "استُئنفت الخطة");
                  }}
                >
                  {plan.status === "paused" ? "▶ استئناف" : "⏸ إيقاف مؤقت"}
                </button>
                <button
                  type="button"
                  className="hifz-btn hifz-btn-ghost"
                  onClick={() => {
                    setEditingId(editingId === plan.id ? null : plan.id);
                    setEditDaily(String(plan.dailyAyahs));
                    setEditMinutes(plan.dailyMinutes);
                    setEditDate(plan.targetDate ?? "");
                    setEditSessions(plan.sessionsPerDay);
                  }}
                >
                  ✎ تعديل
                </button>
                <button type="button" className="hifz-btn hifz-btn-ghost hifz-danger" onClick={() => { setDeleteTarget(plan.id); setDeleteProgress(false); setDeleteHistory(false); }}>🗑 حذف</button>
              </div>

              {editingId === plan.id ? (
                <div className="hifz-inline-edit">
                  <div className="hifz-form-grid">
                    <label className="hifz-field">
                      <span>المقدار اليومي (آيات)</span>
                      <input type="number" min={1} max={plan.totalAyat} value={editDaily} onChange={(e) => setEditDaily(e.target.value.replace(/[^\d]/g, ""))} />
                    </label>
                    <label className="hifz-field">
                      <span>مدة الجلسة</span>
                      <select value={editMinutes} onChange={(e) => setEditMinutes(Number(e.target.value))}>
                        {[10, 15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} دقيقة</option>)}
                      </select>
                    </label>
                    <label className="hifz-field">
                      <span>الموعد المستهدف</span>
                      <input type="date" value={editDate} min={dateKey()} onChange={(e) => setEditDate(e.target.value)} />
                    </label>
                    <label className="hifz-field">
                      <span>جلسات خلال اليوم</span>
                      <select value={editSessions} onChange={(e) => setEditSessions(Number(e.target.value))}>
                        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="hifz-actions">
                    <button
                      type="button"
                      className="hifz-btn hifz-btn-primary"
                      onClick={() => {
                        try {
                          const daily = Math.max(1, Number(editDaily) || plan.dailyAyahs);
                          ctl.update((prev) => updatePlan(prev, plan.id, {
                            dailyAyahs: daily,
                            dailyMinutes: editMinutes,
                            sessionsPerDay: editSessions,
                            targetDate: editDate || undefined,
                            studyDays: prev.settings.weekdays,
                          }), "عُدّلت الخطة وأُعيد توزيع الأيام المتبقية دون المساس بما أنجزته");
                          setEditingId(null);
                        } catch (error) {
                          ctl.toast(error instanceof Error ? error.message : "تعذّر تعديل الخطة", "error");
                        }
                      }}
                    >
                      حفظ التعديلات
                    </button>
                    <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setEditingId(null)}>إلغاء</button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {deleteTarget ? (
        <div className="hifz-modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <div className="hifz-modal" onClick={(event) => event.stopPropagation()}>
            <h3>تأكيد حذف الخطة</h3>
            <p>
              سيتم حذف الخطة «{plans.find((p) => p.id === deleteTarget)?.name}» وجدول أيامها القادمة. لن تفقد تقدمك في الآيات المحفوظة ولا شاراتك وسجل إنجازاتك ما لم تختر غير ذلك.
            </p>
            <label className="hifz-check">
              <input type="checkbox" checked={deleteProgress} onChange={(e) => setDeleteProgress(e.target.checked)} />
              <span>احذف أيضًا حالة حفظ الآيات المرتبطة بهذه الخطة (لا يمكن التراجع)</span>
            </label>
            <label className="hifz-check">
              <input type="checkbox" checked={deleteHistory} onChange={(e) => setDeleteHistory(e.target.checked)} />
              <span>احذف سجل المحاولات والجلسات والمراجعات المرتبطة بهذه الخطة</span>
            </label>
            <p className="hifz-muted hifz-small">تُحفظ نسخة احتياطية تلقائيًا من بيانات الحفظ قبل أي تعديل، ولم تُحذف بيانات النظام القديم.</p>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-danger"
                onClick={() => {
                  ctl.update((prev) => deletePlan(prev, deleteTarget, { deleteProgress, deleteHistory }), "حُذفت الخطة");
                  setDeleteTarget(null);
                }}
              >
                تأكيد الحذف
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDeleteTarget(null)}>إلغاء</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

void surahNameOf;
