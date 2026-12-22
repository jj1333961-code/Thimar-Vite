import { useMemo, useState } from "react";
import {
  dailyAllocation,
  dueReviewItems,
  intensiveReviewItems,
  logReviewCompletion,
  weeklyReviewItems,
  type ReviewPriority,
} from "../../../lib/hifz/engine";
import { ayahRefLabel, surahNameOf } from "../../../lib/hifz/quranMeta";
import type { ReviewKind } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";

type Tab = "daily" | "weekly" | "smart" | "intensive";

const TABS: { id: Tab; label: string }[] = [
  { id: "daily", label: "يومية" },
  { id: "weekly", label: "أسبوعية شاملة" },
  { id: "smart", label: "ذكية" },
  { id: "intensive", label: "مكثفة" },
];

export default function ReviewPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const [tab, setTab] = useState<Tab>("daily");
  const activePlan = state.plans.find((p) => p.id === ctl.selectedPlanId && p.status === "active") ?? state.plans.find((p) => p.status === "active") ?? null;

  const daily = useMemo(() => dueReviewItems(state), [state]);
  const weekly = useMemo(() => weeklyReviewItems(state), [state]);
  const intensive = useMemo(() => intensiveReviewItems(state), [state]);
  const allocation = useMemo(() => (activePlan ? dailyAllocation(state, activePlan) : null), [state, activePlan]);

  const list: ReviewPriority[] = tab === "daily" ? daily : tab === "weekly" ? weekly : tab === "intensive" ? intensive : daily;

  const weeklyDue = !state.profile.lastWeeklyReviewAt || Date.now() - state.profile.lastWeeklyReviewAt >= 7 * 86400000;

  function startSingle(item: ReviewPriority, kind: ReviewKind) {
    ctl.runTasmee({
      units: [{ surah: item.surah, from: item.ayah, to: item.ayah }],
      mode: "review",
      kind: `review-${kind}`,
      title: `مراجعة ${ayahRefLabel(item.surah, item.ayah)}`,
      planId: activePlan?.id,
      reviewKind: kind,
      affectMastery: true,
    });
  }

  function startGroup(items: ReviewPriority[], kind: ReviewKind, label: string) {
    if (!items.length) {
      ctl.toast("لا توجد آيات في هذه القائمة الآن.", "info");
      return;
    }
    ctl.runTasmee({
      units: items.map((item) => ({ surah: item.surah, from: item.ayah, to: item.ayah })),
      mode: "review",
      kind: `review-${kind}`,
      title: label,
      planId: activePlan?.id,
      reviewKind: kind,
      affectMastery: true,
    });
  }

  function skipDaily() {
    if (!list.length) return;
    ctl.update((prev) => logReviewCompletion(prev, "daily", list.map((i) => i.key), true), "سُجّل اكتمال المراجعة اليومية");
  }

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <h2 className="hifz-h2">المراجعة</h2>
        <p className="hifz-muted">
          ثلاثة أنظمة معًا: مراجعة يومية لآيات الأيام السابقة، ومراجعة أسبوعية شاملة، ومراجعة ذكية تحدد الموعد حسب صعوبة الآية وعدد أخطائها ومرات نجاحك ومدة بقائها دون مراجعة وثبات حفظك.
        </p>
        {allocation && activePlan ? (
          <p className="hifz-note">
            تخصيص جلسة اليوم في «{activePlan.name}»: {allocation.reviewFirst ? "المراجعة أولًا" : "الحفظ الجديد أولًا"} — {allocation.reviewCount} مراجعة، و{allocation.newAyahs} آية جديدة.
          </p>
        ) : null}
      </div>

      <div className="hifz-tabs" role="tablist">
        {TABS.map((t) => {
          const count = t.id === "daily" ? daily.length : t.id === "weekly" ? weekly.length : t.id === "intensive" ? intensive.length : daily.length;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`hifz-tab${tab === t.id ? " is-active" : ""}`} onClick={() => setTab(t.id)}>
              {t.label} {count ? <span className="hifz-tab-count">{count}</span> : null}
            </button>
          );
        })}
      </div>

      {tab === "weekly" ? (
        <div className="hifz-card">
          <p className="hifz-muted">
            {weeklyDue
              ? "حان موعد المراجعة الأسبوعية الشاملة. راجع مجموعة من محفوظك اليوم ليثبت."
              : `آخر مراجعة أسبوعية: ${state.profile.lastWeeklyReviewAt ? new Date(state.profile.lastWeeklyReviewAt).toLocaleDateString("ar-EG") : "—"}.`}
          </p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => startGroup(weekly.slice(0, 10), "weekly", "المراجعة الأسبوعية الشاملة")} disabled={!weekly.length}>
              ▶ ابدأ المراجعة الأسبوعية ({Math.min(10, weekly.length)} آية)
            </button>
          </div>
        </div>
      ) : null}

      {tab === "smart" ? (
        <div className="hifz-card">
          <p className="hifz-note">
            ترتيب المراجعة الذكية يمنح الأولوية للآيات المتأخرة، والأكثر أخطاءً وصعوبة، والأقل ثباتًا. أي آية متأخرة تظهر هنا أولًا.
          </p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => startGroup(daily.slice(0, 8), "smart", "المراجعة الذكية")} disabled={!daily.length}>
              ▶ ابدأ المراجعة الذكية ({Math.min(8, daily.length)} آية)
            </button>
          </div>
        </div>
      ) : null}

      {tab === "intensive" ? (
        <div className="hifz-card">
          <p className="hifz-note">
            الآيات التي لم تُتقن أو تكررت أخطاؤها (أكثر من 40٪ أخطاء أو بعد 5 محاولات) تُضاف تلقائيًا هنا. لا تمنح حالة الإتقان حتى تتقنها.
          </p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => startGroup(intensive.slice(0, 5), "intensive", "المراجعة المكثفة")} disabled={!intensive.length}>
              ▶ ابدأ المراجعة المكثفة ({Math.min(5, intensive.length)} آية)
            </button>
          </div>
        </div>
      ) : null}

      {list.length === 0 ? (
        <div className="hifz-card hifz-empty">
          <p>{tab === "daily" ? "لا توجد مراجعات مستحقة الآن — أحسنت!" : tab === "weekly" ? "لا توجد آيات تحتاج مراجعة أسبوعية الآن." : tab === "intensive" ? "لا توجد آيات تحتاج مراجعة مكثفة — حفظك متين." : "لا توجد مراجعات مستحقة الآن."}</p>
          {tab === "daily" ? <p className="hifz-muted">عُد بعد إتمام جلسة حفظ جديدة، وستظهر المراجعة في موعدها تلقائيًا.</p> : null}
        </div>
      ) : (
        <div className="hifz-review-list">
          {list.slice(0, 40).map((item) => (
            <div key={item.key} className="hifz-card hifz-review-item">
              <div>
                <strong>{ayahRefLabel(item.surah, item.ayah)}</strong>
                <p className="hifz-muted hifz-small">
                  {item.errors ? `${item.errors} خطأ غير محلول · ` : ""}
                  صعوبة {Math.round(item.difficulty * 100)}٪
                  {item.overdueDays > 0 ? ` · متأخرة ${item.overdueDays} يوم` : " · مستحقة اليوم"}
                  {" "}· أولوية {item.score}
                </p>
              </div>
              <div className="hifz-row">
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.openMushaf(item.surah, item.ayah)}>📖 المصحف</button>
                <button
                  type="button"
                  className="hifz-btn hifz-btn-primary"
                  onClick={() => startSingle(item, tab === "weekly" ? "weekly" : tab === "intensive" ? "intensive" : tab === "smart" ? "smart" : "daily")}
                >
                  تسميع
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "daily" && list.length ? (
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={skipDaily}>تسجيل اكتمال المراجعة اليومية</button>
        </div>
      ) : null}
      {state.reviews.length ? (
        <div className="hifz-card">
          <h3>آخر المراجعات</h3>
          <ul className="hifz-log">
            {[...state.reviews].reverse().slice(0, 6).map((review) => (
              <li key={review.id}>
                <span className="hifz-log-main">
                  {review.kind === "daily" ? "يومية" : review.kind === "weekly" ? "أسبوعية" : review.kind === "intensive" ? "مكثفة" : "ذكية"} · {review.items.slice(0, 3).map((key) => {
                    const [s, a] = key.split(":").map(Number);
                    return `${surahNameOf(s)} ${a}`;
                  }).join("، ")}{review.items.length > 3 ? ` و${review.items.length - 3} أخرى` : ""}
                </span>
                <span className={review.passed ? "hifz-ok" : "hifz-bad"}>{review.passed ? "تمت" : "تحتاج إعادة"}</span>
                <span className="hifz-muted hifz-small">{new Date(review.at).toLocaleDateString("ar-EG")}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
