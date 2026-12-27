import { useMemo, useState } from "react";
import {
  deletePlan,
  pausePlan,
  planProgress,
  updatePlan,
} from "../../../lib/hifz/engine";
import {
  buildDailyBoxes,
  dailyCompletion,
  suggestPlanAdjustment,
  unitsShortLabel,
  type ReadingBox,
  type StudyBox,
} from "../../../lib/hifz/daily";
import { dateKey, surahNameOf, unitsLabel } from "../../../lib/hifz/quranMeta";
import type { AyahUnit, HifzPlan } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";
import type { LevelLaunch } from "./LevelSession";
import { Icon, tr, type HifzLang } from "./ui";

type BoxLaunch = Omit<LevelLaunch, "onExit">;

export default function DailyHome({
  ctl,
  lang,
  onAddPlan,
  onEditPlan,
  onStartLevels,
}: {
  ctl: HifzCtl;
  lang: HifzLang;
  onAddPlan: () => void;
  onEditPlan: (plan: HifzPlan) => void;
  onStartLevels: (launch: BoxLaunch) => void;
}) {
  const state = ctl.state;
  const plans = state.plans;
  const activePlans = plans.filter((p) => p.status === "active");
  const plan = activePlans.find((p) => p.id === ctl.selectedPlanId) ?? activePlans[0] ?? null;
  const boxes = useMemo(() => buildDailyBoxes(state, plan), [state, plan]);
  const completion = useMemo(() => dailyCompletion(state, plan), [state, plan]);
  const adjustment = useMemo(() => (plan ? suggestPlanAdjustment(state, plan) : null), [state, plan]);
  const progress = plan ? planProgress(state, plan.id) : null;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteProgressToo, setDeleteProgressToo] = useState(false);
  const [selectedSurahSegment, setSelectedSurahSegment] = useState(0);
  const [selectedNearSegment, setSelectedNearSegment] = useState(0);
  const [readingPicked, setReadingPicked] = useState<Set<string>>(new Set());

  const startNew = () => {
    if (!boxes.newBox || !plan) return;
    onStartLevels({
      units: boxes.newBox.units,
      title: tr(lang, `الحفظ الجديد — ${unitsLabel(boxes.newBox.units)}`, `New memorization — ${unitsLabel(boxes.newBox.units)}`),
      mode: "new",
      kind: "new-hifz",
      planId: plan.id,
      dayId: boxes.resolution.day?.id,
    });
  };

  const startStudyBox = (box: StudyBox, mode: "surah" | "nearPast" | "farPast", title: string, chosenUnits?: AyahUnit[]) => {
    onStartLevels({
      units: chosenUnits ?? box.units,
      title,
      mode,
      kind: `${mode}-review`,
      planId: plan?.id,
      reviewKind: "smart",
    });
  };

  const startReading = (level: 1 | 2) => {
    if (!boxes.readingBox) return;
    const picked = boxes.readingBox.items.filter((item) => readingPicked.size === 0 || readingPicked.has(`${item.surah}:${item.ayah}`));
    const units = picked.length
      ? picked.map((item) => ({ surah: item.surah, from: item.ayah, to: item.ayah }))
      : boxes.readingBox.units;
    if (!units.length) return;
    onStartLevels({
      units,
      title: tr(lang, "القراءة ومواضع الضعف", "Reading & weak spots"),
      mode: "reading",
      kind: "reading",
      startLevel: level,
      reviewKind: "smart",
      planId: plan?.id,
    });
  };

  const openReadingInMushaf = () => {
    if (!boxes.readingBox) return;
    const picked = boxes.readingBox.items.find((item) => readingPicked.has(`${item.surah}:${item.ayah}`)) ?? boxes.readingBox.items[0];
    if (picked) ctl.openMushaf(picked.surah, picked.ayah);
  };

  const toggleReadingItem = (key: string) => {
    setReadingPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderStudyBox = (box: StudyBox, kind: "new" | "surah" | "nearPast" | "farPast") => {
    const title =
      kind === "new"
        ? tr(lang, "الحفظ الجديد", "New memorization")
        : kind === "surah"
          ? tr(lang, "حفظ السورة", "Surah consolidation")
          : kind === "nearPast"
            ? tr(lang, "الماضي القريب", "Near past")
            : tr(lang, "الماضي البعيد", "Far past");
    const icon = kind === "new" ? "book" : kind === "surah" ? "bookOpen" : kind === "nearPast" ? "review" : "clock";
    const hint =
      kind === "new"
        ? tr(lang, `${box.ayatCount} آية جديدة مقررة اليوم`, `${box.ayatCount} new verses for today`)
        : kind === "surah"
          ? tr(lang, `سدّد ترابط ${surahNameOf(box.surahs[0])} على ${(box.segments?.length ?? 1)} وحدة`, `Review ${surahNameOf(box.surahs[0])} in ${box.segments?.length ?? 1} adaptive units`)
          : kind === "nearPast"
            ? tr(lang, `راجع ما حفظته قريبًا في ${surahNameOf(box.surahs[0])}`, `Review what you recently memorized in ${surahNameOf(box.surahs[0])}`)
            : tr(lang, `${box.surahs.map((s) => surahNameOf(s)).join("، ")} · ${box.ayatCount} آية مختارة`, `${box.surahs.map((s) => surahNameOf(s)).join(", ")} · ${box.ayatCount} selected verses`);

    const segments = box.segments?.length ? box.segments : null;
    const selectorIndex = kind === "surah" ? selectedSurahSegment : selectedNearSegment;
    const selectedUnits = segments ? segments[Math.min(selectorIndex, segments.length - 1)] ?? box.units : box.units;

    return (
      <div key={box.id} className={`hv-box hv-box-${kind}`}>
        <div className="hv-box-head">
          <span className="hv-box-icon"><Icon name={icon} size={20} /></span>
          <div className="hv-box-title">
            <strong>{title}</strong>
            <small>{hint}</small>
          </div>
          {segments ? (
            <span className="hv-pill">
              {segments.length === 1
                ? tr(lang, "وحدة واحدة", "1 unit")
                : tr(lang, `${segments.length} وحدات`, `${segments.length} units`)}
            </span>
          ) : null}
        </div>

        {segments && segments.length > 1 ? (
          <div className="hv-chip-row">
            {segments.map((segment, index) => (
              <button
                key={index}
                type="button"
                className={`hv-chip${selectorIndex === index ? " is-active" : ""}`}
                onClick={() => (kind === "surah" ? setSelectedSurahSegment(index) : setSelectedNearSegment(index))}
              >
                {tr(lang, `الوحدة ${index + 1}: ${unitsShortLabel(segment)}`, `Unit ${index + 1}: ${unitsShortLabel(segment)}`)}
              </button>
            ))}
          </div>
        ) : segments && segments.length === 1 ? (
          <p className="hv-muted hv-tiny">{unitsShortLabel(box.units)}</p>
        ) : null}

        <div className="hv-actions">
          {kind === "new" ? (
            <button type="button" className="hv-btn hv-btn-primary" onClick={startNew}>
              <Icon name="play" size={18} /> {tr(lang, "ابدأ الحفظ", "Start")}
            </button>
          ) : (
            <button
              type="button"
              className="hv-btn hv-btn-primary"
              onClick={() => startStudyBox(box, kind, `${title} — ${unitsLabel(selectedUnits)}`, segments ? selectedUnits : undefined)}
            >
              <Icon name="play" size={18} /> {segments && segments.length > 1 ? tr(lang, "ابدأ هذه الوحدة", "Start this unit") : tr(lang, "ابدأ المراجعة", "Start review")}
            </button>
          )}
          {kind === "new" ? (
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => onStartLevels({ units: box.units, title: tr(lang, "الاستماع للمقرر", "Listen to portion"), mode: "new", kind: "new-listen", planId: plan?.id, startLevel: 1 })}>
              <Icon name="headphones" size={18} /> {tr(lang, "استماع فقط", "Listen only")}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const renderReadingBox = (reading: ReadingBox) => {
    const selectedCount = readingPicked.size;
    return (
      <div key="reading" className="hv-box hv-box-reading">
        <div className="hv-box-head">
          <span className="hv-box-icon"><Icon name="bookOpen" size={20} /></span>
          <div className="hv-box-title">
            <strong>{tr(lang, "القراءة", "Reading")}</strong>
            <small>{tr(lang, `${reading.items.length} موضع من أخطائك السابقة · ${reading.suggestion}`, `${reading.items.length} spots from your past errors · weak-spot suggestions ready`)}</small>
          </div>
        </div>
        <div className="hv-reading-list">
          {reading.items.map((item) => {
            const key = `${item.surah}:${item.ayah}`;
            const picked = readingPicked.has(key);
            return (
              <button
                key={key}
                type="button"
                className={`hv-reading-item${picked ? " is-picked" : ""}`}
                onClick={() => toggleReadingItem(key)}
                aria-pressed={picked}
              >
                <span className="hv-reading-check">{picked ? <Icon name="check" size={14} /> : null}</span>
                <span className="hv-reading-main">
                  <strong>{surahNameOf(item.surah)} {item.ayah}</strong>
                  <small>
                    {item.words.length ? item.words.join("، ") : tr(lang, "موضع متكرر الخطأ", "Repeated error spot")}
                    {" · "}
                    {item.reason === "repeated"
                      ? tr(lang, "تكرر الخطأ", "Repeated error")
                      : item.reason === "overdue"
                        ? tr(lang, "مراجعة متأخرة", "Overdue review")
                        : tr(lang, "موضع صعب", "Hard spot")}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
        <div className="hv-actions">
          <button type="button" className="hv-btn hv-btn-primary" onClick={() => startReading(1)}>
            <Icon name="headphones" size={18} /> {tr(lang, selectedCount ? `اقرأ المحدد (${selectedCount})` : "اقرأ مع القارئ", selectedCount ? `Read selected (${selectedCount})` : "Read with reciter")}
          </button>
          <button type="button" className="hv-btn hv-btn-ghost" onClick={() => startReading(2)}>
            <Icon name="mic" size={18} /> {tr(lang, "سمّع المواضع", "Recite spots")}
          </button>
          <button type="button" className="hv-btn hv-btn-ghost" onClick={openReadingInMushaf}>
            <Icon name="book" size={18} /> {tr(lang, "افتح في المصحف", "Open in Mushaf")}
          </button>
        </div>
      </div>
    );
  };

  const tomorrowKey = dateKey(Date.now() + 86_400_000);

  return (
    <div className="hv-page">
      <button type="button" className="hv-btn hv-btn-ghost hv-tajweed-entry" onClick={() => ctl.go("tasmee")}>
        <Icon name="mic" size={18} /> {tr(lang, "التسميع الذكي — نموذج تجريبي", "Smart recitation — prototype")}
      </button>
      {!plan ? (
        <div className="hv-empty-hero">
          <button type="button" className="hv-add-hero" onClick={onAddPlan} aria-label={tr(lang, "إضافة خطة حفظ جديدة", "Add a new memorization plan")}>
            <span className="hv-add-hero-icon"><Icon name="plus" size={34} /></span>
            <strong>{tr(lang, "أضف خطة حفظ جديدة", "Add a new plan")}</strong>
            <small>{tr(lang, "اضغط لاختيار السورة أو الجزء والمواعيد", "Tap to choose surah, juz, daily amount and time")}</small>
          </button>
          {plans.length ? (
            <div className="hv-card">
              <div className="hv-card-head">
                <div>
                  <strong>{tr(lang, "خططك", "Your plans")}</strong>
                  <p className="hv-muted hv-tiny">{tr(lang, "استأنف خطة موقوفة أو أعد ضبطها.", "Resume a paused plan or adjust it.")}</p>
                </div>
              </div>
              <div className="hv-plan-mini-list">
                {plans.filter((p) => p.status !== "active").map((p) => (
                  <div key={p.id} className="hv-plan-mini">
                    <div>
                      <strong>{p.name}</strong>
                      <small className="hv-muted hv-tiny">
                        {p.status === "paused" ? tr(lang, "موقوفة مؤقتًا", "Paused") : tr(lang, "مكتملة", "Completed")}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="hv-btn hv-btn-ghost hv-btn-sm"
                      onClick={() => {
                        ctl.setSelectedPlanId(p.id);
                        ctl.update((prev) => pausePlan(prev, p.id, false), tr(lang, "استُئنفت الخطة", "Plan resumed"));
                      }}
                    >
                      <Icon name="play" size={16} /> {tr(lang, "استئناف", "Resume")}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="hv-card hv-soft-card">
              <p className="hv-muted hv-small">
                {tr(lang, "لا تملك خطة بعد. اضغط علامة + لتبدأ أول خطة حفظ.", "You have no plan yet. Tap + to start your first plan.")}
              </p>
            </div>
          )}
        </div>
      ) : null}

      {plan ? (
        <>
          {activePlans.length > 1 ? (
            <div className="hv-chip-row hv-plan-switch">
              {activePlans.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`hv-chip${p.id === plan.id ? " is-active" : ""}`}
                  onClick={() => ctl.setSelectedPlanId(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          ) : null}

          <div className="hv-today-card">
            <div className="hv-ring-wrap">
              <div
                className="hv-ring"
                style={{ ["--p" as string]: `${completion.percent}` }}
                role="img"
                aria-label={tr(lang, `نسبة إنجاز الحفظ اليوم ${completion.percent}%`, `Today's memorization progress ${completion.percent}%`)}
              >
                <span className="hv-ring-value">{completion.percent}<small>%</small></span>
              </div>
              <div className="hv-today-info">
                <strong>{tr(lang, "إنجاز الحفظ اليوم", "Today's progress")}</strong>
                <small className="hv-muted hv-tiny">
                  {completion.hasDay
                    ? tr(lang, `${completion.done} من ${completion.total} آية`, `${completion.done} of ${completion.total} verses`)
                    : completion.upcoming
                      ? tr(lang, `تبدأ ${completion.dayDate ?? tomorrowKey}`, `Starts ${completion.dayDate ?? tomorrowKey}`)
                      : completion.percent === 100
                        ? tr(lang, "أتممت الخطة", "Plan completed")
                        : tr(lang, "لا مقرر اليوم", "No portion today")}
                </small>
              </div>
            </div>
            <div className="hv-plan-bar">
              <div className="hv-plan-title">
                <strong>{plan.name}</strong>
                <small className="hv-muted hv-tiny">
                  {plan.dailyAyahs} {tr(lang, "آية يوميًا", "verses/day")} · {plan.dailyMinutes} {tr(lang, "دقيقة", "min")} · {plan.sessionTime ?? state.settings.dailyTime}
                  {progress ? ` · ${progress.percent}%` : ""}
                </small>
              </div>
              <div className="hv-icon-actions">
                <button type="button" className="hv-icon-btn" onClick={() => onEditPlan(plan)} aria-label={tr(lang, "تعديل الخطة", "Edit plan")} title={tr(lang, "تعديل الخطة", "Edit plan")}>
                  <Icon name="edit" size={19} />
                </button>
                <button
                  type="button"
                  className="hv-icon-btn"
                  onClick={() => ctl.update((prev) => pausePlan(prev, plan.id, true), tr(lang, "أُوقفت الخطة مؤقتًا، وتقدمك محفوظ", "Plan paused; your progress is kept"))}
                  aria-label={tr(lang, "إيقاف مؤقت", "Pause")}
                  title={tr(lang, "إيقاف مؤقت", "Pause")}
                >
                  <Icon name="pause" size={19} />
                </button>
                <button type="button" className="hv-icon-btn hv-danger" onClick={() => { setDeleteProgressToo(false); setDeleteOpen(true); }} aria-label={tr(lang, "حذف الخطة", "Delete plan")} title={tr(lang, "حذف الخطة", "Delete plan")}>
                  <Icon name="trash" size={19} />
                </button>
              </div>
            </div>
          </div>

          {boxes.resolution.isFuture ? (
            <div className="hv-banner">
              <Icon name="calendar" size={20} />
              <div>
                <strong>{tr(lang, "خطتك تبدأ غدًا", "Your plan starts tomorrow")}</strong>
                <small>
                  {tr(lang, `أول جلسة: ${boxes.resolution.nextDay?.date ?? tomorrowKey} الساعة ${plan.sessionTime ?? state.settings.dailyTime}. سيصلك إشعار في الموعد.`, `First session: ${boxes.resolution.nextDay?.date ?? tomorrowKey} at ${plan.sessionTime ?? state.settings.dailyTime}. A notification will arrive on time.`)}
                </small>
              </div>
            </div>
          ) : null}

          {adjustment && adjustment.direction !== "keep" ? (
            <div className="hv-smart-hint">
              <Icon name="sparkles" size={16} />
              <span>
                {adjustment.direction === "reduce"
                  ? tr(lang, `اقتراح ذكي: خفّض اليومي من ${adjustment.currentDaily} إلى ${adjustment.suggestedDaily} آية لثبات أفضل.`, `Smart suggestion: lower daily amount from ${adjustment.currentDaily} to ${adjustment.suggestedDaily} for better retention.`)
                  : tr(lang, `اقتراح ذكي: ارفع اليومي من ${adjustment.currentDaily} إلى ${adjustment.suggestedDaily} آية حسب أدائك.`, `Smart suggestion: raise daily amount from ${adjustment.currentDaily} to ${adjustment.suggestedDaily} based on your performance.`)}
                <button
                  type="button"
                  className="hv-link"
                  onClick={() =>
                    ctl.update(
                      (prev) => updatePlan(prev, plan.id, { dailyAyahs: adjustment.suggestedDaily }),
                      tr(lang, "طُبّق الاقتراح الذكي.", "Smart suggestion applied."),
                    )
                  }
                >
                  {tr(lang, "تطبيق", "Apply")}
                </button>
              </span>
            </div>
          ) : null}

          <div className="hv-boxes">
            {boxes.newBox ? renderStudyBox(boxes.newBox, "new") : null}
            {boxes.surahBox ? renderStudyBox(boxes.surahBox, "surah") : null}
            {boxes.nearPastBox ? renderStudyBox(boxes.nearPastBox, "nearPast") : null}
            {boxes.farPastBox ? renderStudyBox(boxes.farPastBox, "farPast") : null}
            {boxes.readingBox ? renderReadingBox(boxes.readingBox) : null}
          </div>

          {!boxes.newBox && !boxes.surahBox && !boxes.nearPastBox && !boxes.farPastBox && !boxes.readingBox && !boxes.resolution.isFuture ? (
            <div className="hv-card hv-soft-card">
              {boxes.resolution.complete ? (
                <>
                  <strong>{tr(lang, "أتممت أيام الخطة كلها", "You completed every day of this plan")}</strong>
                  <p className="hv-muted hv-small">{tr(lang, "يمكنك إنشاء خطة جديدة أو مراجعة محفوظك من قسم المراجعة.", "Create a new plan or review your memorization from the Review section.")}</p>
                  <div className="hv-actions">
                    <button type="button" className="hv-btn hv-btn-primary" onClick={onAddPlan}>
                      <Icon name="plus" size={18} /> {tr(lang, "خطة جديدة", "New plan")}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <strong>{tr(lang, "أنهيت مقرر اليوم", "You finished today's portion")}</strong>
                  <p className="hv-muted hv-small">{tr(lang, "حفظك محفوظ، وستظهر المراجعة في موعدها تلقائيًا.", "Your progress is saved; reviews appear on time automatically.")}</p>
                </>
              )}
            </div>
          ) : null}

          <div className="hv-actions hv-bottom-add">
            <button type="button" className="hv-btn hv-btn-ghost" onClick={onAddPlan}>
              <Icon name="plus" size={18} /> {tr(lang, "خطة حفظ جديدة", "New plan")}
            </button>
          </div>
        </>
      ) : null}

      {deleteOpen && plan ? (
        <div className="hv-modal-backdrop" onClick={() => setDeleteOpen(false)}>
          <div className="hv-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="hv-h3">{tr(lang, "تأكيد حذف الخطة", "Confirm plan deletion")}</h3>
            <p className="hv-muted hv-small">
              {tr(lang, `سيُحذف جدول الخطة «${plan.name}». بياناتك المحفوظة وشاراتك تبقى كما هي.`, `The schedule of “${plan.name}” will be deleted. Your memorized data and badges stay intact.`)}
            </p>
            <label className="hv-toggle">
              <input type="checkbox" checked={deleteProgressToo} onChange={(event) => setDeleteProgressToo(event.target.checked)} />
              <span>
                <strong>{tr(lang, "احذف أيضًا حالة حفظ الآيات المرتبطة", "Also delete related verse progress")}</strong>
                <small className="hv-muted hv-tiny">{tr(lang, "لا يمكن التراجع عن هذا الخيار.", "This option cannot be undone.")}</small>
              </span>
            </label>
            <div className="hv-actions">
              <button
                type="button"
                className="hv-btn hv-btn-danger"
                onClick={() => {
                  ctl.update((prev) => deletePlan(prev, plan.id, { deleteProgress: deleteProgressToo }), tr(lang, "حُذفت الخطة", "Plan deleted"));
                  setDeleteOpen(false);
                }}
              >
                <Icon name="trash" size={18} /> {tr(lang, "تأكيد الحذف", "Delete")}
              </button>
              <button type="button" className="hv-btn hv-btn-ghost" onClick={() => setDeleteOpen(false)}>
                {tr(lang, "إلغاء", "Cancel")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
