import type { RecitationAttempt } from "../../lib/appStore";
import { SectionCard } from "./ui";

export default function GameProgressCard({
  recitations = [],
}: {
  recitations?: RecitationAttempt[];
}) {
  const recitationAverage = recitations.length
    ? Math.round((recitations.reduce((total, attempt) => total + attempt.score, 0) / recitations.length) * 10) / 10
    : 0;
  const latestRecitation = recitations[0];

  return (
    <SectionCard title="تقدم التسميع" subtitle="محاولات التسميع الصوتي المحفوظة على حساب هذا الطالب">
      <div className="stat-row">
        <div className="stat-mini">
          <span>محاولات التسميع</span>
          <strong>{recitations.length}</strong>
        </div>
        <div className="stat-mini">
          <span>متوسط النطق</span>
          <strong>{recitations.length ? `${recitationAverage}/10` : "—"}</strong>
        </div>
      </div>

      <div className="report-recitation">
        <div className="report-recitation-head">
          <div>
            <strong>تسميع صوتي — تقييم النطق</strong>
            <p className="muted">
              {latestRecitation
                ? `آخر محاولة: ${new Date(latestRecitation.at).toLocaleString("ar-SA")} • ${latestRecitation.score}/10`
                : "تُسجَّل كل محاولة مع تاريخها بعد التعرف على الآية من التلاوة."}
            </p>
          </div>
          {recitations.length ? <span className="badge badge-info">{recitations.length} محاولة</span> : null}
        </div>
        {recitations.length ? (
          <div className="history-list report-recitation-list">
            {recitations.slice(0, 8).map((attempt) => (
              <div key={attempt.id} className="recitation-report-row">
                <span className={`recitation-score-badge ${attempt.score >= 6 ? "pass" : "fail"}`}>
                  {attempt.score}/10
                </span>
                <div className="recitation-report-text">
                  <strong>سورة {attempt.surahName} • الآية {attempt.ayah}</strong>
                  <span className="muted">
                    {new Date(attempt.at).toLocaleString("ar-SA")} • تطابق {attempt.matched} من {attempt.total} كلمة
                  </span>
                </div>
                <span className={`confidence-chip confidence-${attempt.confidence}`}>
                  {attempt.confidence === "high" ? "تعرف عالٍ" : attempt.confidence === "medium" ? "تعرف متوسط" : "تعرف منخفض"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted report-game-empty">لم يسجّل الطالب أي محاولة تسميع صوتي بعد.</p>
        )}
      </div>
    </SectionCard>
  );
}
