import { useMemo, useState } from "react";
import { surahs } from "../../../data/surahs";
import {
  createPlan,
  updatePlan,
  type CreatePlanInput,
} from "../../../lib/hifz/engine";
import {
  addDaysKey,
  ayatInSurah,
  dateKey,
  surahNameOf,
} from "../../../lib/hifz/quranMeta";
import { suggestDailyAyahs } from "../../../lib/hifz/daily";
import { requestHifzNotificationPermission, syncHifzNotifications } from "../../../lib/hifz/notify";
import type { HifzPlan, SplitMode } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";
import { Icon, tr, weekdaysShort, type HifzLang } from "./ui";

type WizardKind = "surah" | "juz" | "group" | "ayahs" | "goal";

const KIND_TABS: { id: WizardKind; ar: string; en: string }[] = [
  { id: "surah", ar: "سورة كاملة", en: "Full surah" },
  { id: "juz", ar: "جزء", en: "Juz" },
  { id: "group", ar: "مجموعة سور", en: "Surah group" },
  { id: "ayahs", ar: "آيات محددة", en: "Selected verses" },
  { id: "goal", ar: "هدف خاص", en: "Custom goal" },
];

const SPLIT_OPTIONS: { id: SplitMode; ar: string; en: string }[] = [
  { id: "single", ar: "دفعة واحدة", en: "One block" },
  { id: "ayah", ar: "آية آية", en: "Verse by verse" },
  { id: "group", ar: "مجموعات آيات", en: "Verse groups" },
];

function cleanNumber(value: string, fallback: number): number {
  const n = Number(value.replace(/[^\d]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export default function PlanWizard({
  ctl,
  lang,
  initialPlan,
  onClose,
  onCreated,
}: {
  ctl: HifzCtl;
  lang: HifzLang;
  initialPlan?: HifzPlan | null;
  onClose: () => void;
  onCreated?: (plan: HifzPlan) => void;
}) {
  const editing = Boolean(initialPlan);
  const state = ctl.state;
  const [kind, setKind] = useState<WizardKind>(() => {
    if (!initialPlan) return "surah";
    if (initialPlan.kind === "juz") return "juz";
    if (initialPlan.kind === "group") return "group";
    if (initialPlan.kind === "deadline" || initialPlan.kind === "ayahs-per-day" || initialPlan.kind === "full-quran") return "goal";
    if (initialPlan.surah && initialPlan.fromAyah && initialPlan.toAyah && (initialPlan.fromAyah > 1 || initialPlan.toAyah < ayatInSurah(initialPlan.surah))) return "ayahs";
    return "surah";
  });
  const [name, setName] = useState(initialPlan?.name ?? "");
  const [surah, setSurah] = useState(initialPlan?.surah ?? 1);
  const [fromAyah, setFromAyah] = useState(initialPlan?.fromAyah ?? 1);
  const [toAyah, setToAyah] = useState(initialPlan?.toAyah ?? ayatInSurah(initialPlan?.surah ?? 1));
  const [juz, setJuz] = useState(initialPlan?.juz ?? 1);
  const [groupSurahs, setGroupSurahs] = useState<number[]>(initialPlan?.surahs ?? []);
  const [groupPick, setGroupPick] = useState(1);
  const [targetDate, setTargetDate] = useState(initialPlan?.targetDate && initialPlan.kind === "deadline" ? initialPlan.targetDate : "");
  const [dailyAyahs, setDailyAyahs] = useState(initialPlan ? String(initialPlan.dailyAyahs) : "");
  const [dailyMinutes, setDailyMinutes] = useState<number>(initialPlan?.dailyMinutes ?? state.settings.sessionMinutes ?? 30);
  const [studyDays, setStudyDays] = useState<number[]>(() => initialPlan?.studyDays?.length ? initialPlan.studyDays : state.settings.weekdays?.length ? state.settings.weekdays : [0, 1, 2, 3, 4, 5, 6]);
  const [sessionTime, setSessionTime] = useState(initialPlan?.sessionTime ?? state.settings.dailyTime ?? "19:00");
  const [splitMode, setSplitMode] = useState<SplitMode>(initialPlan?.splitMode ?? "single");
  const [includeReview, setIncludeReview] = useState(initialPlan?.includeReview ?? true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [startChoice, setStartChoice] = useState<CreatePlanInput | null>(null);

  const weekdays = weekdaysShort(lang);
  const suggestion = useMemo(() => suggestDailyAyahs(state, dailyMinutes), [state, dailyMinutes]);

  const toggleDay = (day: number) => {
    setStudyDays((prev) => {
      const on = prev.includes(day);
      const next = on ? prev.filter((d) => d !== day) : [...prev, day];
      return next.length ? next.sort((a, b) => a - b) : prev;
    });
  };

  const buildInput = (startDate: string): CreatePlanInput => {
    const explicitDaily = dailyAyahs.trim() ? cleanNumber(dailyAyahs, suggestion.ayahs) : undefined;
    const base: CreatePlanInput = {
      kind: "surah",
      mode: explicitDaily ? "manual" : "smart",
      name: name.trim() || undefined,
      startDate,
      dailyAyahs: explicitDaily,
      dailyMinutes,
      studyDays,
      sessionTime,
      splitMode,
      includeReview,
      level: state.profile.level || 1,
    };
    if (kind === "surah") {
      return { ...base, kind: "surah", surah, fromAyah: 1, toAyah: ayatInSurah(surah) };
    }
    if (kind === "ayahs") {
      const from = Math.max(1, Math.min(ayatInSurah(surah), fromAyah));
      const to = Math.max(from, Math.min(ayatInSurah(surah), toAyah));
      return {
        ...base,
        kind: "surah",
        surah,
        fromAyah: from,
        toAyah: to,
        name: base.name || tr(lang, `${surahNameOf(surah)}: الآيات ${from}–${to}`, `${surahNameOf(surah)}: verses ${from}–${to}`),
      };
    }
    if (kind === "juz") return { ...base, kind: "juz", juz };
    if (kind === "group") return { ...base, kind: "group", surahs: groupSurahs };
    if (targetDate) return { ...base, kind: "deadline", targetDate };
    return { ...base, kind: "ayahs-per-day" };
  };

  const validate = (): string => {
    if (kind === "ayahs") {
      const max = ayatInSurah(surah);
      if (fromAyah < 1 || toAyah > max || toAyah < fromAyah) {
        return tr(lang, "نطاق الآيات غير صحيح لهذه السورة.", "Invalid verse range for this surah.");
      }
    }
    if (kind === "group" && !groupSurahs.length) {
      return tr(lang, "أضف سورة واحدة على الأقل إلى المجموعة.", "Add at least one surah to the group.");
    }
    if (kind === "goal" && targetDate && targetDate < dateKey()) {
      return tr(lang, "التاريخ المستهدف قبل اليوم.", "Target date is before today.");
    }
    if (!studyDays.length) {
      return tr(lang, "اختر يومًا واحدًا على الأقل للحفظ.", "Choose at least one study day.");
    }
    return "";
  };

  const submit = () => {
    if (busy) return;
    setError("");
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    if (editing && initialPlan) {
      try {
        const daily = dailyAyahs.trim() ? cleanNumber(dailyAyahs, initialPlan.dailyAyahs) : undefined;
        ctl.update(
          (prev) =>
            updatePlan(prev, initialPlan.id, {
              name: name.trim() || initialPlan.name,
              dailyAyahs: daily,
              dailyMinutes,
              splitMode,
              includeReview,
              studyDays,
              sessionTime,
              targetDate: kind === "goal" && targetDate ? targetDate : undefined,
            }),
          tr(lang, "حُدّثت الخطة دون المساس بما أنجزته.", "Plan updated; your progress is kept."),
        );
        onClose();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : tr(lang, "تعذّر تعديل الخطة.", "Could not update the plan."));
      }
      return;
    }
    setStartChoice(buildInput(dateKey()));
  };

  const createWithStart = (when: "today" | "tomorrow") => {
    if (busy || !startChoice) return;
    setBusy(true);
    setError("");
    try {
      const startDate = when === "today" ? dateKey() : addDaysKey(dateKey(), 1);
      const result = createPlan(state, { ...startChoice, startDate }, Date.now());
      const nextState = result.state;
      // نطلب الإذن ضمن نقرة المستخدم، لكن لا نُعلّق إنشاء الخطة على استجابة نافذة الإذن.
      const permissionPromise: Promise<Awaited<ReturnType<typeof requestHifzNotificationPermission>> | null> =
        when === "tomorrow"
          ? requestHifzNotificationPermission().catch(() => null)
          : Promise.resolve(null);
      ctl.update(
        () => nextState,
        when === "tomorrow"
          ? tr(lang, "أُنشئت الخطة وستبدأ غدًا في موعدها.", "Plan created and will start tomorrow on time.")
          : tr(lang, "أُنشئت الخطة وبدأت اليوم.", "Plan created and starts today."),
      );
      setStartChoice(null);
      onCreated?.(result.plan);
      onClose();
      setBusy(false);
      if (when === "tomorrow") {
        void permissionPromise.then((permission) => {
          if (permission !== "granted") return;
          const settings = { ...nextState.settings, notificationsEnabled: true };
          ctl.update((prev) => ({ ...prev, settings: { ...prev.settings, notificationsEnabled: true } }));
          void syncHifzNotifications(settings, ctl.account.id, Date.now(), nextState.plans).catch(() => undefined);
        });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr(lang, "تعذّر إنشاء الخطة.", "Could not create the plan."));
      setBusy(false);
    }
  };

  if (startChoice) {
    return (
      <div className="hv-modal-backdrop" onClick={() => setStartChoice(null)}>
        <div className="hv-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={tr(lang, "وقت البدء", "Start time")}>
          <h3 className="hv-h3">{tr(lang, "متى تريد البدء في خطة الحفظ؟", "When do you want to start the plan?")}</h3>
          <p className="hv-muted hv-small">
            {tr(lang, `موعد الجلسة: ${sessionTime} · أيام الحفظ: ${studyDays.map((d) => weekdays[d]).join("، ")}`, `Session time: ${sessionTime} · Days: ${studyDays.map((d) => weekdays[d]).join(", ")}`)}
          </p>
          {error ? <p className="hv-error" role="alert">{error}</p> : null}
          <div className="hv-choice-grid">
            <button type="button" className="hv-choice" onClick={() => void createWithStart("today")} disabled={busy}>
              <span className="hv-choice-icon"><Icon name="play" size={22} /></span>
              <strong>{tr(lang, "البدء اليوم", "Start today")}</strong>
              <small>{tr(lang, "تظهر جلسة اليوم فورًا", "Today's session appears now")}</small>
            </button>
            <button type="button" className="hv-choice" onClick={() => void createWithStart("tomorrow")} disabled={busy}>
              <span className="hv-choice-icon"><Icon name="calendar" size={22} /></span>
              <strong>{tr(lang, "البدء غدًا", "Start tomorrow")}</strong>
              <small>{tr(lang, `سجدة الخطة غدًا ويصلك إشعار الساعة ${sessionTime}`, `Scheduled for tomorrow with a ${sessionTime} notification`)}</small>
            </button>
          </div>
          <div className="hv-actions">
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => setStartChoice(null)}>{tr(lang, "رجوع", "Back")}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="hv-modal-backdrop" onClick={onClose}>
      <div className="hv-modal hv-modal-wide" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={tr(lang, editing ? "تعديل الخطة" : "إنشاء خطة جديدة", editing ? "Edit plan" : "New plan")}>
        <div className="hv-modal-head">
          <h3 className="hv-h3">{editing ? tr(lang, "تعديل الخطة", "Edit plan") : tr(lang, "خطة حفظ جديدة", "New memorization plan")}</h3>
          <button type="button" className="hv-icon-btn" onClick={onClose} aria-label={tr(lang, "إغلاق", "Close")}>
            <Icon name="x" size={20} />
          </button>
        </div>

        <div className="hv-wizard">
          <div className="hv-field">
            <span>{tr(lang, "نوع الحفظ", "Plan type")}</span>
            <div className="hv-chip-row">
              {KIND_TABS.map((tab) => (
                <button key={tab.id} type="button" className={`hv-chip${kind === tab.id ? " is-active" : ""}`} onClick={() => setKind(tab.id)} disabled={editing && tab.id !== kind}>
                  {tr(lang, tab.ar, tab.en)}
                </button>
              ))}
            </div>
          </div>

          <label className="hv-field">
            <span>{tr(lang, "اسم الخطة (اختياري)", "Plan name (optional)")}</span>
            <input className="hv-input" value={name} onChange={(event) => setName(event.target.value)} placeholder={tr(lang, "مثلًا: حفظ جزء عمّ", "e.g. Juz Amma")} />
          </label>

          {kind === "surah" || kind === "ayahs" || kind === "goal" ? (
            <div className="hv-form-row">
              <label className="hv-field">
                <span>{tr(lang, "السورة", "Surah")}</span>
                <select
                  className="hv-select"
                  value={surah}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setSurah(next);
                    setFromAyah(1);
                    setToAyah(ayatInSurah(next));
                  }}
                >
                  {surahs.map((s) => (
                    <option key={s.n} value={s.n}>{s.n}. {s.name} ({ayatInSurah(s.n)})</option>
                  ))}
                </select>
              </label>
              {kind === "ayahs" ? (
                <>
                  <label className="hv-field">
                    <span>{tr(lang, "من الآية", "From verse")}</span>
                    <input className="hv-input" type="number" min={1} max={ayatInSurah(surah)} value={fromAyah} onChange={(event) => setFromAyah(Number(event.target.value) || 1)} />
                  </label>
                  <label className="hv-field">
                    <span>{tr(lang, "إلى الآية", "To verse")}</span>
                    <input className="hv-input" type="number" min={1} max={ayatInSurah(surah)} value={toAyah} onChange={(event) => setToAyah(Number(event.target.value) || 1)} />
                  </label>
                </>
              ) : null}
            </div>
          ) : null}

          {kind === "juz" ? (
            <label className="hv-field">
              <span>{tr(lang, "الجزء", "Juz")}</span>
              <select className="hv-select" value={juz} onChange={(event) => setJuz(Number(event.target.value))}>
                {Array.from({ length: 30 }, (_, i) => i + 1).map((j) => (
                  <option key={j} value={j}>{tr(lang, `الجزء ${j}`, `Juz ${j}`)}</option>
                ))}
              </select>
            </label>
          ) : null}

          {kind === "group" ? (
            <div className="hv-field">
              <span>{tr(lang, "سور المجموعة", "Group surahs")}</span>
              <div className="hv-form-row">
                <select className="hv-select" value={groupPick} onChange={(event) => setGroupPick(Number(event.target.value))}>
                  {surahs.map((s) => (
                    <option key={s.n} value={s.n}>{s.n}. {s.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="hv-btn hv-btn-ghost"
                  onClick={() => setGroupSurahs((prev) => (prev.includes(groupPick) ? prev : [...prev, groupPick].sort((a, b) => a - b)))}
                >
                  <Icon name="plus" size={18} /> {tr(lang, "أضف", "Add")}
                </button>
              </div>
              <div className="hv-chip-row">
                {groupSurahs.length ? groupSurahs.map((s) => (
                  <button key={s} type="button" className="hv-chip is-active" onClick={() => setGroupSurahs((prev) => prev.filter((x) => x !== s))} title={tr(lang, "اضغط للإزالة", "Tap to remove")}>
                    {surahNameOf(s)} <Icon name="x" size={14} />
                  </button>
                )) : <span className="hv-muted hv-tiny">{tr(lang, "لم تُضف سور بعد.", "No surahs added yet.")}</span>}
              </div>
            </div>
          ) : null}

          {kind === "goal" ? (
            <label className="hv-field">
              <span>{tr(lang, "تاريخ الختم المستهدف (اختياري)", "Target completion date (optional)")}</span>
              <input className="hv-input" type="date" value={targetDate} min={dateKey()} onChange={(event) => setTargetDate(event.target.value)} />
              <small className="hv-muted hv-tiny">{tr(lang, "اتركه فارغًا لهدف يومي حر، أو حدّد تاريخًا لختم القرآن كاملًا.", "Leave empty for a free daily goal, or set a date to finish the whole Quran.")}</small>
            </label>
          ) : null}

          <div className="hv-form-row">
            <label className="hv-field">
              <span>{tr(lang, "عدد الآيات يوميًا", "Verses per day")}</span>
              <input
                className="hv-input"
                inputMode="numeric"
                value={dailyAyahs}
                onChange={(event) => setDailyAyahs(event.target.value.replace(/[^\d]/g, ""))}
                placeholder={tr(lang, `تلقائي ≈ ${suggestion.ayahs}`, `Auto ≈ ${suggestion.ayahs}`)}
              />
            </label>
            <label className="hv-field">
              <span>{tr(lang, "مدة الجلسة (دقيقة)", "Session length (min)")}</span>
              <select className="hv-select" value={dailyMinutes} onChange={(event) => setDailyMinutes(Number(event.target.value))}>
                {[10, 15, 20, 30, 45, 60, 90].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="hv-field">
              <span>{tr(lang, "وقت الحفظ", "Session time")}</span>
              <input className="hv-input" type="time" value={sessionTime} onChange={(event) => setSessionTime(event.target.value || "19:00")} />
            </label>
          </div>

          <div className="hv-smart-hint">
            <Icon name="sparkles" size={16} />
            <span>
              {tr(
                lang,
                `اقتراح ذكي: ${suggestion.ayahs} آية يوميًا — ${suggestion.reason}`,
                `Smart suggestion: ${suggestion.ayahs} verses/day — based on your level, time and real recitation accuracy`,
              )}
              {!dailyAyahs.trim() ? (
                <button type="button" className="hv-link" onClick={() => setDailyAyahs(String(suggestion.ayahs))}>
                  {tr(lang, "استخدم الاقتراح", "Use suggestion")}
                </button>
              ) : null}
            </span>
          </div>

          <div className="hv-field">
            <span>{tr(lang, "أيام الحفظ خلال الأسبوع", "Study days")}</span>
            <div className="hv-chip-row">
              {weekdays.map((label, index) => (
                <button key={index} type="button" className={`hv-chip${studyDays.includes(index) ? " is-active" : ""}`} onClick={() => toggleDay(index)} aria-pressed={studyDays.includes(index)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="hv-form-row">
            <div className="hv-field">
              <span>{tr(lang, "طريقة تقسيم الحفظ", "Splitting method")}</span>
              <div className="hv-chip-row">
                {SPLIT_OPTIONS.map((option) => (
                  <button key={option.id} type="button" className={`hv-chip${splitMode === option.id ? " is-active" : ""}`} onClick={() => setSplitMode(option.id)}>
                    {tr(lang, option.ar, option.en)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="hv-toggle">
            <input type="checkbox" checked={includeReview} onChange={(event) => setIncludeReview(event.target.checked)} />
            <span>
              <strong>{tr(lang, "تفعيل المراجعة الذكية", "Smart review")}</strong>
              <small className="hv-muted hv-tiny">{tr(lang, "تحدد مواعيد المراجعة حسب الأخطاء والصعوبة والثبات.", "Review dates adapt to your errors, difficulty and stability.")}</small>
            </span>
          </label>

          {error ? <p className="hv-error" role="alert">{error}</p> : null}

          <div className="hv-actions hv-modal-actions">
            <button type="button" className="hv-btn hv-btn-primary" onClick={submit} disabled={busy}>
              <Icon name="check" size={18} /> {editing ? tr(lang, "حفظ التعديلات", "Save changes") : tr(lang, "إنشاء الخطة", "Create plan")}
            </button>
            <button type="button" className="hv-btn hv-btn-ghost" onClick={onClose}>{tr(lang, "إلغاء", "Cancel")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
