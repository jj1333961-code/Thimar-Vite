import { useMemo } from "react";
import {
  dueReviewItems,
  intensiveReviewItems,
  weeklyReviewItems,
} from "../../../lib/hifz/engine";
import { buildDailyBoxes, suggestReviewPriorities } from "../../../lib/hifz/daily";
import { ayahRefLabel, surahNameOf, unitsLabel } from "../../../lib/hifz/quranMeta";
import type { HifzState, ReviewKind } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";
import type { LevelLaunch } from "./LevelSession";
import { Icon, tr, type HifzLang } from "./ui";

type BoxLaunch = Omit<LevelLaunch, "onExit">;

export default function ReviewPanelV2({
  ctl,
  lang,
  onStartLevels,
}: {
  ctl: HifzCtl;
  lang: HifzLang;
  onStartLevels: (launch: BoxLaunch) => void;
}) {
  const state: HifzState = ctl.state;
  const activePlan = state.plans.find((p) => p.status === "active") ?? null;
  const boxes = useMemo(() => buildDailyBoxes(state, activePlan), [state, activePlan]);
  const due = useMemo(() => dueReviewItems(state), [state]);
  const weekly = useMemo(() => weeklyReviewItems(state), [state]);
  const intensive = useMemo(() => intensiveReviewItems(state), [state]);
  const priorities = useMemo(() => suggestReviewPriorities(state, Date.now(), 8), [state]);
  const weeklyDue = !state.profile.lastWeeklyReviewAt || Date.now() - state.profile.lastWeeklyReviewAt >= 7 * 86_400_000;

  const startGroup = (items: { surah: number; ayah: number }[], title: string, kind: ReviewKind, mode: BoxLaunch["mode"], startLevel: 1 | 2 | 3 | 4 = 2) => {
    if (!items.length) return;
    onStartLevels({
      units: items.map((item) => ({ surah: item.surah, from: item.ayah, to: item.ayah })),
      title,
      mode,
      kind: `review-${kind}`,
      reviewKind: kind,
      startLevel,
      affectMastery: true,
      planId: activePlan?.id,
    });
  };

  const startUnits = (units: { surah: number; from: number; to: number }[], title: string, mode: BoxLaunch["mode"], kind: ReviewKind) => {
    if (!units.length) return;
    onStartLevels({
      units,
      title,
      mode,
      kind: `review-${kind}`,
      reviewKind: kind,
      startLevel: 2,
      affectMastery: true,
      planId: activePlan?.id,
    });
  };

  const hasAnything = due.length || weekly.length || intensive.length || boxes.nearPastBox || boxes.farPastBox || boxes.readingBox || boxes.surahBox;

  return (
    <div className="hv-page">
      <div className="hv-section-head">
        <div>
          <h2 className="hv-h2">{tr(lang, "المراجعة", "Review")}</h2>
          <p className="hv-muted hv-small">
            {tr(lang, "مراجعة ذكية تحدد الأولوية حسب الأخطاء والصعوبة والثبات ومدة البعد عن الحفظ.", "Smart review prioritizes by errors, difficulty, stability and how long since you reviewed.")}
          </p>
        </div>
        <span className="hv-pill">{due.length + intensive.length + weekly.length}</span>
      </div>

      {!hasAnything ? (
        <div className="hv-card hv-soft-card">
          <strong>{tr(lang, "لا توجد مراجعات مستحقة الآن", "No reviews due now")}</strong>
          <p className="hv-muted hv-small">{tr(lang, "بعد حفظ آيات جديدة ستظهر مراجعاتها هنا في مواعيدها.", "After you memorize new verses, their reviews will appear here on time.")}</p>
        </div>
      ) : null}

      {boxes.nearPastBox || boxes.farPastBox ? (
        <div className="hv-stack">
          {boxes.nearPastBox ? (
            <div className="hv-box hv-box-nearPast">
              <div className="hv-box-head">
                <span className="hv-box-icon"><Icon name="review" size={20} /></span>
                <div className="hv-box-title">
                  <strong>{tr(lang, "الماضي القريب", "Near past")}</strong>
                  <small>{tr(lang, `مراجعة ما حفظته قريبًا: ${unitsLabel(boxes.nearPastBox.units)}`, `Review recently memorized: ${unitsLabel(boxes.nearPastBox.units)}`)}</small>
                </div>
              </div>
              <button type="button" className="hv-btn hv-btn-primary" onClick={() => startUnits(boxes.nearPastBox!.units, tr(lang, "الماضي القريب", "Near past"), "nearPast", "smart")}>
                <Icon name="play" size={18} /> {tr(lang, "ابدأ المراجعة", "Start review")}
              </button>
            </div>
          ) : null}
          {boxes.farPastBox ? (
            <div className="hv-box hv-box-farPast">
              <div className="hv-box-head">
                <span className="hv-box-icon"><Icon name="clock" size={20} /></span>
                <div className="hv-box-title">
                  <strong>{tr(lang, "الماضي البعيد", "Far past")}</strong>
                  <small>{tr(lang, `مواضع بعيدة عن حفظك الحالي: ${unitsLabel(boxes.farPastBox.units)}`, `Spots far from your current position: ${unitsLabel(boxes.farPastBox.units)}`)}</small>
                </div>
              </div>
              <button type="button" className="hv-btn hv-btn-primary" onClick={() => startUnits(boxes.farPastBox!.units, tr(lang, "الماضي البعيد", "Far past"), "farPast", "weekly")}>
                <Icon name="play" size={18} /> {tr(lang, "ابدأ المراجعة", "Start review")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {due.length ? (
        <div className="hv-card">
          <div className="hv-card-head">
            <div>
              <h3 className="hv-h3">{tr(lang, "المستحق اليوم", "Due today")}</h3>
              <p className="hv-muted hv-tiny">{tr(lang, `${due.length} آية مستحقة من جدول المراجعة المتباعدة.`, `${due.length} verses due from spaced review.`)}</p>
            </div>
            <button type="button" className="hv-btn hv-btn-primary hv-btn-sm" onClick={() => startGroup(due.slice(0, 8), tr(lang, "المراجعة اليومية", "Daily review"), "daily", "review")}>
              <Icon name="play" size={16} /> {tr(lang, "ابدأ (٨)", "Start (8)")}
            </button>
          </div>
          <div className="hv-review-list">
            {due.slice(0, 8).map((item) => (
              <div key={item.key} className="hv-review-row">
                <div>
                  <strong>{ayahRefLabel(item.surah, item.ayah)}</strong>
                  <small className="hv-muted hv-tiny">
                    {item.errors ? tr(lang, `${item.errors} خطأ · `, `${item.errors} errors · `) : ""}
                    {item.overdueDays > 0 ? tr(lang, `متأخرة ${item.overdueDays} يوم`, `${item.overdueDays}d overdue`) : tr(lang, "مستحقة اليوم", "Due today")}
                  </small>
                </div>
                <div className="hv-row-actions">
                  <button type="button" className="hv-icon-btn" onClick={() => ctl.openMushaf(item.surah, item.ayah)} aria-label={tr(lang, "فتح في المصحف", "Open in Mushaf")} title={tr(lang, "المصحف", "Mushaf")}>
                    <Icon name="book" size={17} />
                  </button>
                  <button type="button" className="hv-btn hv-btn-ghost hv-btn-sm" onClick={() => startGroup([item], tr(lang, `مراجعة ${ayahRefLabel(item.surah, item.ayah)}`, `Review ${ayahRefLabel(item.surah, item.ayah)}`), "daily", "review")}>
                    <Icon name="mic" size={15} /> {tr(lang, "سمّع", "Recite")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {intensive.length ? (
        <div className="hv-card">
          <div className="hv-card-head">
            <div>
              <h3 className="hv-h3">{tr(lang, "مراجعة مكثفة", "Intensive review")}</h3>
              <p className="hv-muted hv-tiny">{tr(lang, `${intensive.length} آية صعبة أو متكررة الأخطاء.`, `${intensive.length} hard or error-repeating verses.`)}</p>
            </div>
            <button type="button" className="hv-btn hv-btn-primary hv-btn-sm" onClick={() => startGroup(intensive.slice(0, 5), tr(lang, "المراجعة المكثفة", "Intensive review"), "intensive", "review", 3)}>
              <Icon name="play" size={16} /> {tr(lang, "ابدأ (٥)", "Start (5)")}
            </button>
          </div>
          <div className="hv-chip-row">
            {intensive.slice(0, 10).map((item) => (
              <button key={item.key} type="button" className="hv-chip" onClick={() => startGroup([item], tr(lang, `مراجعة ${ayahRefLabel(item.surah, item.ayah)}`, `Review ${ayahRefLabel(item.surah, item.ayah)}`), "intensive", "review", 3)}>
                {surahNameOf(item.surah)} {item.ayah}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {weeklyDue || weekly.length ? (
        <div className="hv-card">
          <div className="hv-card-head">
            <div>
              <h3 className="hv-h3">{tr(lang, "المراجعة الأسبوعية", "Weekly review")}</h3>
              <p className="hv-muted hv-tiny">
                {weeklyDue
                  ? tr(lang, `${weekly.length} آية جاهزة للمراجعة الأسبوعية الشاملة.`, `${weekly.length} verses ready for the weekly review.`)
                  : tr(lang, "آيات لم تُراجع منذ أسبوع.", "Verses not reviewed for a week.")}
              </p>
            </div>
            <button type="button" className="hv-btn hv-btn-primary hv-btn-sm" disabled={!weekly.length} onClick={() => startGroup(weekly.slice(0, 10), tr(lang, "المراجعة الأسبوعية", "Weekly review"), "weekly", "review")}>
              <Icon name="play" size={16} /> {tr(lang, "ابدأ (١٠)", "Start (10)")}
            </button>
          </div>
        </div>
      ) : null}

      {priorities.length ? (
        <div className="hv-card">
          <div className="hv-card-head">
            <div>
              <h3 className="hv-h3">{tr(lang, "اقتراحات ذكية", "Smart suggestions")}</h3>
              <p className="hv-muted hv-tiny">{tr(lang, "أولويات مبنية على أخطائك وصعوبة الآيات وثبات حفظك.", "Priorities based on your errors, verse difficulty and retention.")}</p>
            </div>
          </div>
          <div className="hv-review-list">
            {priorities.slice(0, 5).map((item) => (
              <button
                key={item.key}
                type="button"
                className="hv-review-row hv-review-button"
                onClick={() => startGroup([{ surah: item.surah, ayah: item.ayah }], tr(lang, `مراجعة ${ayahRefLabel(item.surah, item.ayah)}`, `Review ${ayahRefLabel(item.surah, item.ayah)}`), "smart", "review", 3)}
              >
                <div>
                  <strong>{ayahRefLabel(item.surah, item.ayah)}</strong>
                  <small className="hv-muted hv-tiny">
                    {lang === "en"
                      ? item.errors > 0 ? "Unmastered errors" : item.overdueDays > 0 ? "Overdue review" : "Spaced consolidation"
                      : item.reason}
                  </small>
                </div>
                <Icon name="arrow" size={18} />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {boxes.readingBox ? (
        <div className="hv-box hv-box-reading">
          <div className="hv-box-head">
            <span className="hv-box-icon"><Icon name="bookOpen" size={20} /></span>
            <div className="hv-box-title">
              <strong>{tr(lang, "مواضع القراءة", "Reading spots")}</strong>
              <small>{tr(lang, `${boxes.readingBox.items.length} موضعًا من أخطائك السابقة.`, `${boxes.readingBox.items.length} spots from your past errors.`)}</small>
            </div>
          </div>
          <button
            type="button"
            className="hv-btn hv-btn-primary"
            onClick={() =>
              onStartLevels({
                units: boxes.readingBox!.units,
                title: tr(lang, "القراءة ومواضع الضعف", "Reading & weak spots"),
                mode: "reading",
                kind: "reading",
                startLevel: 1,
                reviewKind: "smart",
                planId: activePlan?.id,
              })
            }
          >
            <Icon name="headphones" size={18} /> {tr(lang, "اقرأ المواضع", "Read spots")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
