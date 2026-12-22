import { useMemo, useState } from "react";
import { aiChat } from "../../../lib/ai";
import { buildReport, computeStats, newId, reportSummaryText } from "../../../lib/hifz/engine";
import type { PeriodReport } from "../../../lib/hifz/engine";
import { surahNameOf } from "../../../lib/hifz/quranMeta";
import type { HifzCtl } from "./types";

type Period = "daily" | "weekly" | "monthly";

const PERIOD_LABEL: Record<Period, string> = { daily: "يومي", weekly: "أسبوعي", monthly: "شهري" };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
}

function reportHtml(report: PeriodReport, periodLabel: string, metrics: { label: string; value: string }[], statsLine: string): string {
  const date = new Date(report.to).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
  const list = (items: string[]) => items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const rows = report.daily
    .map((d) => `<tr><td>${d.date}</td><td>${d.minutes}</td><td>${d.newAyat}</td><td>${d.reviews}</td></tr>`)
    .join("");
  const errors = report.recurringErrors.length
    ? report.recurringErrors.map((e) => `<li>${escapeHtml(e.word)} — ${escapeHtml(surahNameOf(e.surah))} ${e.ayah} (${e.count} مرة)</li>`).join("")
    : "<li>لا توجد أخطاء متكررة مسجلة في هذه الفترة.</li>";
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>تقرير ثمار ${periodLabel} — ${date}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif; color: #173226; margin: 0; padding: 22px; background: #fff; }
  h1 { color: #1d5b3a; font-size: 26px; margin: 0 0 4px; }
  h2 { color: #b8892f; font-size: 19px; margin: 22px 0 8px; border-bottom: 2px solid #e7d6ab; padding-bottom: 4px; }
  .meta { color: #666; font-size: 13px; margin-bottom: 16px; }
  .cards { display: flex; flex-wrap: wrap; gap: 10px; }
  .card { border: 1px solid #e2d3b0; border-radius: 12px; padding: 10px 14px; min-width: 112px; background: #fbf8ef; }
  .card span { display: block; font-size: 12px; color: #666; }
  .card strong { font-size: 20px; color: #1d5b3a; }
  ul { padding-right: 20px; line-height: 1.9; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
  th, td { border: 1px solid #e2d3b0; padding: 6px 8px; text-align: center; }
  th { background: #f4ecd8; color: #1d5b3a; }
  .foot { margin-top: 26px; font-size: 12px; color: #777; text-align: center; }
</style></head><body>
  <h1>تقرير الثمار — ${escapeHtml(periodLabel)}</h1>
  <div class="meta">التاريخ: ${date} · الفترة: ${new Date(report.from).toLocaleDateString("ar-EG")} — ${new Date(report.to).toLocaleDateString("ar-EG")}</div>
  <div class="cards">${metrics.map((m) => `<div class="card"><span>${escapeHtml(m.label)}</span><strong>${escapeHtml(m.value)}</strong></div>`).join("")}</div>
  <p style="font-size:13px;color:#555">${escapeHtml(statsLine)}</p>
  <h2>نقاط القوة</h2><ul>${list(report.strengths)}</ul>
  <h2>مجالات التحسين</h2><ul>${list(report.improvements)}</ul>
  <h2>التوصيات</h2><ul>${list(report.recommendations)}</ul>
  <h2>الأخطاء المتكررة</h2><ul>${errors}</ul>
  ${report.daily.length > 1 ? `<h2>التفصيل اليومي</h2><table><thead><tr><th>اليوم</th><th>دقائق</th><th>آيات جديدة</th><th>مراجعات</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
  <div class="foot">ثمار — نظام حفظ القرآن الكريم · تقرير من أرقام حقيقية مسجلة محليًا</div>
</body></html>`;
}

export default function ReportsPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const [period, setPeriod] = useState<Period>("weekly");
  const report = useMemo(() => buildReport(state, period), [state, period]);
  const stats = useMemo(() => computeStats(state), [state]);
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState("");
  const saved = useMemo(() => [...state.reports].sort((a, b) => b.at - a.at), [state.reports]);

  const metrics = [
    { label: "دقائق التدريب", value: `${report.minutes}` },
    { label: "آيات جديدة", value: `${report.newAyat}` },
    { label: "مراجعات", value: `${report.reviewCount}` },
    { label: "جلسات", value: `${report.sessions}` },
    { label: "محاولات التسميع", value: `${report.attempts}` },
    { label: "محاولات ناجحة", value: `${report.passedAttempts}` },
    { label: "متوسط الدقة", value: `${Math.round(report.avgAccuracy * 100)}٪` },
    { label: "التحسن عن الفترة السابقة", value: `${report.improvement > 0 ? "+" : ""}${report.improvement}٪` },
    { label: "إجمالي الأخطاء", value: `${report.errorsTotal}` },
    { label: "الالتزام بالخطة", value: `${report.adherence}٪` },
    { label: "آيات أُتقنت", value: `${report.masteredInPeriod}` },
    { label: "آيات صعبة", value: `${report.hardAyat}` },
  ];
  const statsLine = `إجمالي المحفوظ: ${stats.memorized} آية · المتقن: ${stats.mastered} · المستوى: ${stats.levelName} · الأجزاء المكتملة حفظًا: ${stats.juzCompleted}/30 · الأجزاء المجتازة اختبارًا: ${stats.juzPassed}/30`;
  const maxMinutes = Math.max(1, ...report.daily.map((d) => d.minutes));

  function downloadBackupOfReport() {
    const html = reportHtml(report, PERIOD_LABEL[period], metrics, statsLine);
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) {
      ctl.toast("يرجى السماح بالنوافذ المنبثقة لتصدير PDF.", "error");
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    window.setTimeout(() => {
      try {
        win.print();
      } catch {
        /* ignore */
      }
    }, 400);
  }

  async function generateAiReport() {
    if (generating) return;
    setGenerating(true);
    setAiError("");
    const summary = reportSummaryText(report);
    let text = "";
    let source: "ai" | "local" = "local";
    try {
      const reply = await aiChat(
        [
          {
            role: "user",
            content: `أنت مساعد تقارير في تطبيق ثمار لحفظ القرآن. اكتب تقريرًا عربيًا موجزًا (5–9 أسطر) من أرقام الأداء الحقيقية التالية فقط دون اختلاق أرقام، واذكر نقطة قوة وتوصية عملية:\n${summary}`,
          },
        ],
        { task: "general", temperature: 0.4, maxTokens: 450 },
      );
      if (reply && reply.trim()) {
        text = reply.trim();
        source = "ai";
      }
    } catch {
      text = "";
    }
    if (!text) {
      text = [
        `تقرير ${PERIOD_LABEL[period]} (مُولَّد محليًا دون إنترنت من أرقامك الحقيقية):`,
        `قضيت ${report.minutes} دقيقة في ${report.sessions} جلسة، وحفظت ${report.newAyat} آية جديدة، وأنجزت ${report.reviewCount} مراجعة.`,
        `محاولات التسميع: ${report.attempts} (ناجحة: ${report.passedAttempts}) بمتوسط دقة ${Math.round(report.avgAccuracy * 100)}٪ وتحسن ${report.improvement}٪ عن الفترة السابقة.`,
        `نقطة قوة: ${report.strengths[0]}`,
        `تحسين مقترح: ${report.improvements[0]}`,
        `توصية: ${report.recommendations[0]}`,
      ].join("\n");
    }
    const now = Date.now();
    const entry = { id: newId("rep"), period, at: now, from: report.from, to: report.to, text, source } as const;
    ctl.update((prev) => ({ ...prev, reports: [...prev.reports, entry].slice(-30) }), source === "ai" ? "وُلّد التقرير الذكي عبر Gemini ✓" : "وُلّد التقرير محليًا من أرقامك الحقيقية");
    setGenerating(false);
  }

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <div className="hifz-card-head">
          <div>
            <h2 className="hifz-h2">التقارير والإحصائيات</h2>
            <p className="hifz-muted">كل الأرقام هنا محسوبة من محاولاتك وجلساتك الحقيقية المسجلة محليًا — لا أرقام شكلية.</p>
          </div>
          <span className="hifz-pill">{stats.levelName} · المستوى {stats.level}</span>
        </div>
        <div className="hifz-chips">
          {(["daily", "weekly", "monthly"] as Period[]).map((p) => (
            <button key={p} type="button" className={`hifz-chip${period === p ? " is-active" : ""}`} onClick={() => setPeriod(p)}>
              تقرير {PERIOD_LABEL[p]}
            </button>
          ))}
        </div>
        <div className="hifz-grid4">
          {metrics.map((m) => (
            <div key={m.label}><strong>{m.value}</strong><span>{m.label}</span></div>
          ))}
        </div>
      </div>

      <div className="hifz-card">
        <h3>التفصيل اليومي — {PERIOD_LABEL[period]}</h3>
        {report.daily.length <= 1 ? (
          <p className="hifz-muted">تقرير اليوم: {report.minutes} دقيقة · {report.newAyat} آية جديدة · {report.reviewCount} مراجعة.</p>
        ) : (
          <div className="hifz-bars" dir="ltr">
            {report.daily.map((d) => (
              <div key={d.date} className="hifz-bar-col" title={`${d.date}: ${d.minutes} دقيقة، ${d.newAyat} آية جديدة، ${d.reviews} مراجعة`}>
                <div className="hifz-bar" style={{ height: `${Math.max(3, Math.round((d.minutes / maxMinutes) * 100))}%` }} />
                <small>{d.date.slice(5)}</small>
              </div>
            ))}
          </div>
        )}
        <p className="hifz-muted hifz-small">ارتفاع العمود = دقائق التدريب. مرّر المؤشر على العمود لرؤية التفاصيل.</p>
      </div>

      <div className="hifz-grid2">
        <div className="hifz-card">
          <h3>نقاط القوة</h3>
          <ul className="hifz-simple-list">{report.strengths.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="hifz-card">
          <h3>مجالات التحسين</h3>
          <ul className="hifz-simple-list">{report.improvements.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="hifz-card">
          <h3>التوصيات</h3>
          <ul className="hifz-simple-list">{report.recommendations.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="hifz-card">
          <h3>الأخطاء المتكررة</h3>
          {report.recurringErrors.length ? (
            <ul className="hifz-simple-list">
              {report.recurringErrors.map((e) => (
                <li key={`${e.surah}:${e.ayah}:${e.word}`}>{e.word} — {surahNameOf(e.surah)} {e.ayah} · تكرر {e.count} مرة</li>
              ))}
            </ul>
          ) : (
            <p className="hifz-muted">لا توجد أخطاء متكررة في هذه الفترة.</p>
          )}
        </div>
      </div>

      <div className="hifz-card">
        <h3>تصدير وتقرير ذكي</h3>
        <p className="hifz-note">تصدير PDF يتم عبر نافذة الطباعة (اختر «حفظ كـ PDF») بتصميم ثمار وبالعربية. التقرير الذكي يستخدم Gemini عبر خادم ثمار الآمن عند توفر الإنترنت، وإلا يُولَّد محليًا من أرقامك.</p>
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-gold" onClick={downloadBackupOfReport}>🖨️ تصدير التقرير PDF</button>
          <button type="button" className="hifz-btn hifz-btn-primary" disabled={generating} onClick={() => void generateAiReport()}>
            {generating ? "جارٍ التوليد…" : "✨ توليد تقرير ذكي"}
          </button>
        </div>
        {aiError ? <p className="hifz-warn">{aiError}</p> : null}

        {saved.length ? (
          <>
            <h4>التقارير المحفوظة</h4>
            <div className="hifz-saved-reports">
              {saved.map((item) => (
                <details key={item.id} className="hifz-saved-report">
                  <summary>
                    تقرير {PERIOD_LABEL[item.period]} — {new Date(item.at).toLocaleDateString("ar-EG")} · {item.source === "ai" ? "Gemini عبر الخادم" : "محلي دون إنترنت"}
                  </summary>
                  <p style={{ whiteSpace: "pre-wrap" }}>{item.text}</p>
                  <div className="hifz-actions">
                    <button
                      type="button"
                      className="hifz-btn hifz-btn-ghost"
                      onClick={() => {
                        const w = window.open("", "_blank", "width=800,height=600");
                        if (!w) { ctl.toast("يرجى السماح بالنوافذ المنبثقة.", "error"); return; }
                        w.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير ثمار</title><style>body{font-family:"Noto Naskh Arabic",Tahoma,sans-serif;color:#173226;padding:28px;line-height:1.9}h1{color:#1d5b3a;font-size:22px}pre{white-space:pre-wrap;font-family:inherit;font-size:15px}</style></head><body><h1>تقرير ثمار — ${PERIOD_LABEL[item.period]} · ${new Date(item.at).toLocaleDateString("ar-EG")}</h1><pre>${escapeHtml(item.text)}</pre></body></html>`);
                        w.document.close();
                        window.setTimeout(() => { try { w.print(); } catch { /* ignore */ } }, 400);
                      }}
                    >
                      🖨️ طباعة / PDF
                    </button>
                    <button
                      type="button"
                      className="hifz-btn hifz-btn-ghost hifz-danger"
                      onClick={() => ctl.update((prev) => ({ ...prev, reports: prev.reports.filter((r) => r.id !== item.id) }), "حُذف التقرير المحفوظ")}
                    >
                      حذف
                    </button>
                  </div>
                </details>
              ))}
            </div>
          </>
        ) : (
          <p className="hifz-muted hifz-small">لا توجد تقارير محفوظة بعد. اضغط «توليد تقرير ذكي» ليُحفظ التقرير هنا.</p>
        )}
      </div>
    </div>
  );
}
