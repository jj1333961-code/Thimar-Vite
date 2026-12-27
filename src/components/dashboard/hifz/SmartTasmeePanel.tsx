import { useMemo, useState } from "react";
import { surahs } from "../../../data/surahs";
import {
  dueReviewItems,
  intensiveReviewItems,
  planDays,
} from "../../../lib/hifz/engine";
import { ayahRefLabel, ayatInSurah, dateKey, surahNameOf } from "../../../lib/hifz/quranMeta";
import type { AyahUnit } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";
import TajweedV2Prototype from "../TajweedV2Prototype";

export default function SmartTasmeePanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const activePlans = state.plans.filter((p) => p.status === "active");
  const plan = activePlans.find((p) => p.id === ctl.selectedPlanId) ?? activePlans[0] ?? null;
  const today = dateKey();
  const todayDay = useMemo(() => {
    if (!plan) return null;
    const days = planDays(state, plan.id).filter((d) => d.status !== "done" && d.date <= today);
    return days[0] ?? null;
  }, [plan, state, today]);
  const due = useMemo(() => dueReviewItems(state), [state]);
  const intensive = useMemo(() => intensiveReviewItems(state), [state]);
  const hard = state.hardAyahs.filter((h) => !h.mastered);

  const [scope, setScope] = useState<"today" | "due" | "intensive" | "hard" | "custom">(todayDay ? "today" : "custom");
  const [surah, setSurah] = useState(1);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(7);

  const recent = useMemo(() => [...state.attempts].reverse().slice(0, 8), [state.attempts]);

  function launch() {
    let units: AyahUnit[] = [];
    let title = "";
    let mode: "session" | "smart" | "review" | "hard" = "smart";
    let reviewKind: "daily" | "smart" | "intensive" | undefined;
    if (scope === "today" && todayDay) {
      units = todayDay.newUnits;
      title = plan ? `مقرر اليوم — ${plan.name}` : "مقرر اليوم";
      mode = "smart";
    } else if (scope === "due") {
      const list = due.slice(0, 5);
      if (!list.length) {
        ctl.toast("لا توجد مراجعات مستحقة الآن.", "info");
        return;
      }
      units = list.map((d) => ({ surah: d.surah, from: d.ayah, to: d.ayah }));
      title = `تسميع ${list.length} مراجعة مستحقة`;
      mode = "review";
      reviewKind = "daily";
    } else if (scope === "intensive") {
      const list = intensive.slice(0, 5);
      if (!list.length) {
        ctl.toast("لا توجد آيات تحتاج مراجعة مكثفة الآن.", "info");
        return;
      }
      units = list.map((d) => ({ surah: d.surah, from: d.ayah, to: d.ayah }));
      title = `مراجعة مكثفة (${list.length} آية)`;
      mode = "review";
      reviewKind = "intensive";
    } else if (scope === "hard") {
      const list = hard.slice(0, 5);
      if (!list.length) {
        ctl.toast("لا توجد آيات صعبة غير متقنة الآن.", "info");
        return;
      }
      units = list.map((h) => ({ surah: h.surah, from: h.ayah, to: h.ayah }));
      title = `تدريب ${list.length} آية صعبة`;
      mode = "hard";
    } else {
      const max = ayatInSurah(surah);
      const start = Math.max(1, Math.min(max, from));
      const end = Math.max(start, Math.min(max, to));
      units = [{ surah, from: start, to: end }];
      title = `${surahNameOf(surah)} ${start}–${end}`;
      mode = "smart";
    }
    ctl.runTasmee({
      units,
      mode,
      kind: `smart-${scope}`,
      title,
      planId: scope === "today" ? plan?.id : undefined,
      dayId: scope === "today" ? todayDay?.id : undefined,
      reviewKind,
      affectMastery: true,
    });
  }

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <h2 className="hifz-h2">التسميع الذكي</h2>
        <p className="hifz-muted">
          يقارن ما تنطقه أو تكتبه بنص المصحف كلمة بكلمة عبر محرك مستقل عن مساعد المحادثة: يحدد الكلمة الخاطئة أو الناقصة أو الزائدة وموضعها وترتيبها، ويعطي نتيجة واضحة.
        </p>
        <ul className="hifz-ticks">
          <li>معيار الإتقان: نسبة الأخطاء 40٪ أو أقل من المقدار.</li>
          <li>بعد 5 محاولات يمكنك الانتقال، وتبقى الآيات غير المتقنة في «تحتاج إلى مراجعة» والمراجعة المكثفة.</li>
          <li>تكرار الخطأ نفسه لا يُحسب أخطاءً متعددة بلا مبرر.</li>
          <li>يعمل محليًا دون إنترنت، ولا يُحفظ أي تسجيل صوتي.</li>
        </ul>
      </div>

      <div className="hifz-card">
        <h3>اختر ما تريد تسميعه</h3>
        <div className="hifz-chips">
          <button type="button" className={`hifz-chip${scope === "today" ? " is-active" : ""}`} onClick={() => setScope("today")} disabled={!todayDay}>مقرر اليوم</button>
          <button type="button" className={`hifz-chip${scope === "due" ? " is-active" : ""}`} onClick={() => setScope("due")}>مراجعة مستحقة ({due.length})</button>
          <button type="button" className={`hifz-chip${scope === "intensive" ? " is-active" : ""}`} onClick={() => setScope("intensive")}>مراجعة مكثفة ({intensive.length})</button>
          <button type="button" className={`hifz-chip${scope === "hard" ? " is-active" : ""}`} onClick={() => setScope("hard")}>آيات صعبة ({hard.length})</button>
          <button type="button" className={`hifz-chip${scope === "custom" ? " is-active" : ""}`} onClick={() => setScope("custom")}>سورة وآيات</button>
        </div>
        {scope === "today" ? (
          <p className="hifz-muted">
            {todayDay && plan ? `${todayDay.date === today ? "اليوم" : `متأخر من ${todayDay.date}`} · ${todayDay.newUnits.map((u) => `${surahNameOf(u.surah)} ${u.from}–${u.to}`).join("، ")}` : "لا يوجد مقرر جديد اليوم في الخطة النشطة."}
          </p>
        ) : null}
        {scope === "custom" ? (
          <div className="hifz-form-grid">
            <label className="hifz-field">
              <span>السورة</span>
              <select value={surah} onChange={(e) => { const s = Number(e.target.value); setSurah(s); setFrom(1); setTo(Math.min(ayatInSurah(s), 7)); }}>
                {surahs.map((s) => <option key={s.n} value={s.n}>{s.n}. {s.name}</option>)}
              </select>
            </label>
            <label className="hifz-field"><span>من الآية</span><input type="number" min={1} max={ayatInSurah(surah)} value={from} onChange={(e) => setFrom(Number(e.target.value) || 1)} /></label>
            <label className="hifz-field"><span>إلى الآية</span><input type="number" min={1} max={ayatInSurah(surah)} value={to} onChange={(e) => setTo(Number(e.target.value) || 1)} /></label>
          </div>
        ) : null}
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={launch}>🎙️ ابدأ التسميع الذكي</button>
        </div>
      </div>

      <TajweedV2Prototype />

      <div className="hifz-card">
        <h3>آخر محاولات التسميع</h3>
        {!recent.length ? (
          <p className="hifz-muted">لم تُسجّل محاولات بعد. ابدأ أول تسميع وسيظهر هنا سجل المحاولات والنتائج.</p>
        ) : (
          <ul className="hifz-log">
            {recent.map((attempt) => (
              <li key={attempt.id}>
                <span className="hifz-log-main">
                  {attempt.units.length ? attempt.units.map((u) => (u.from === u.to ? ayahRefLabel(u.surah, u.from) : `${surahNameOf(u.surah)} ${u.from}–${u.to}`)).join("، ") : attempt.kind}
                </span>
                <span className={attempt.passed ? "hifz-ok" : "hifz-bad"}>
                  أخطاء {Math.round(attempt.errorRate * 100)}٪ · دقة {Math.round(attempt.accuracy * 100)}٪
                </span>
                <span className="hifz-muted hifz-small">{new Date(attempt.at).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

