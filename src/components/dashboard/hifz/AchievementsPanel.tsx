import { useMemo, useState } from "react";
import {
  BADGE_DEFS,
  LEVELS,
  completionStatus,
  computeStats,
  finalTestSamples,
  issueCertificate,
  juzCompletedCount,
  juzTestSamples,
  verifyCertificate,
} from "../../../lib/hifz/engine";
import { TOTAL_AYAT, juzUnits, unitsAyahKeys } from "../../../lib/hifz/quranMeta";
import type { HifzCtl } from "./types";
import { Icon } from "../ui";

const REPORT_PERIOD_LABEL = { daily: "يومي", weekly: "أسبوعي", monthly: "شهري" } as const;

function isJuzMemorized(ayat: Record<string, { status: string }>, juz: number): boolean {
  return unitsAyahKeys(juzUnits(juz)).every((key) => {
    const status = ayat[key]?.status;
    return status === "memorized" || status === "mastered";
  });
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
}

function printCertificateHtml(html: string): boolean {
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return false;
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
  return true;
}

function certificateHtml(cert: { code: string; holderName: string; issuedAt: number; ayat: number; finalScore: number; juzPassed: number; hash: string }): string {
  const date = new Date(cert.issuedAt).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>شهادة ثمار — ${escapeHtml(cert.code)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: "Noto Naskh Arabic", "Amiri", "Segoe UI", Tahoma, serif; margin: 0; padding: 24px; background: #fff; color: #173226; }
  .cert { border: 6px double #b8892f; border-radius: 18px; padding: 36px 44px; background: linear-gradient(135deg, #fffdf6, #f4faf4); text-align: center; position: relative; }
  .cert::before { content: "﷽"; display: block; font-size: 26px; color: #b8892f; margin-bottom: 10px; }
  h1 { font-size: 40px; margin: 6px 0; color: #1d5b3a; }
  h2 { font-size: 30px; margin: 14px 0 6px; color: #b8892f; }
  p { font-size: 19px; line-height: 1.9; margin: 6px 0; }
  .name { font-size: 38px; font-weight: 800; color: #1d5b3a; margin: 14px 0; }
  .grid { display: flex; justify-content: center; gap: 28px; flex-wrap: wrap; margin: 18px 0; }
  .box { border: 1px solid #d9c08a; border-radius: 12px; padding: 10px 20px; min-width: 150px; background: #fff; }
  .box strong { display: block; font-size: 24px; color: #1d5b3a; }
  .hash { font-family: monospace; font-size: 11px; direction: ltr; word-break: break-all; color: #555; margin-top: 12px; }
  .foot { display: flex; justify-content: space-between; margin-top: 26px; font-size: 16px; color: #444; }
</style></head><body>
<div class="cert">
  <p>بسم الله الرحمن الرحيم</p>
  <h1>شهادة إتمام حفظ القرآن الكريم</h1>
  <p>تشهد منصة «ثمار» بأن</p>
  <div class="name">${escapeHtml(cert.holderName)}</div>
  <p>قد أتمّ حفظ القرآن الكريم كاملًا (${cert.ayat} آية)، واجتاز اختبارات الأجزاء الثلاثين (${cert.juzPassed}/30)، والاختبار النهائي الشامل الصوتي بدرجة ${Math.round(cert.finalScore * 100)}٪.</p>
  <div class="grid">
    <div class="box"><span>تاريخ الإصدار</span><strong style="font-size:17px">${date}</strong></div>
    <div class="box"><span>رمز الشهادة</span><strong style="font-size:19px;direction:ltr">${escapeHtml(cert.code)}</strong></div>
  </div>
  <p>نسأل الله أن يجعل القرآن ربيع قلبك ونور دربك.</p>
  <div class="foot"><span>منصة ثمار — نظام الحفظ</span><span>تحقق محلي عبر رمز الشهادة وبصمة التحقق</span></div>
  <div class="hash">SHA-256: ${escapeHtml(cert.hash)}</div>
</div>
</body></html>`;
}

export default function AchievementsPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const stats = useMemo(() => computeStats(state), [state]);
  const completion = useMemo(() => completionStatus(state), [state]);
  const juzDone = useMemo(() => juzCompletedCount(state), [state]);
  const owned = useMemo(() => new Set(state.badges.map((b) => b.id)), [state.badges]);
  const [holderName, setHolderName] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [verifyCode, setVerifyCode] = useState(completion.certificate?.code ?? "");
  const [verifyHash, setVerifyHash] = useState(completion.certificate?.hash ?? "");
  const [verifyResult, setVerifyResult] = useState("");
  const [juzTab, setJuzTab] = useState<"tests" | "badges" | "levels">("tests");

  const cert = completion.certificate;

  async function issue() {
    if (issuing) return;
    setIssuing(true);
    try {
      const result = await issueCertificate(ctl.state, holderName.trim() || "حافظ القرآن");
      if (result.certificate) {
        ctl.update(() => result.state, "صدرت شهادة إتمام حفظ القرآن");
        setVerifyCode(result.certificate.code);
        setVerifyHash(result.certificate.hash);
      } else {
        ctl.toast("الشهادة لا تُمنح إلا بعد اكتمال الحفظ واجتياز اختبارات الأجزاء الثلاثين والاختبار النهائي.", "error");
      }
    } finally {
      setIssuing(false);
    }
  }

  async function verify() {
    const result = await verifyCertificate(ctl.state, verifyCode, verifyHash);
    setVerifyResult(result.valid ? `الشهادة صحيحة — ${result.certificate?.holderName} — ${result.certificate?.code}` : "رمز الشهادة أو بصمة التحقق غير مطابقة. تأكد من نسخهما كما هما.");
  }

  function printCert() {
    if (!cert) return;
    const ok = printCertificateHtml(certificateHtml(cert));
    if (!ok) ctl.toast("يرجى السماح بالنوافذ المنبثقة لطباعة الشهادة.", "error");
  }

  function startJuzTest(juz: number) {
    const samples = juzTestSamples(juz, 3);
    ctl.runTasmee({
      units: samples.map((s) => ({ surah: s.surah, from: s.ayah, to: s.ayah })),
      mode: "juz-test",
      kind: "juz-test",
      title: `اختبار الجزء ${juz} — ${samples.length} آيات عشوائية`,
      juz,
      affectMastery: false,
    });
  }

  function startFinalTest() {
    if (!completion.allMemorized || !completion.juzAllPassed) return;
    const samples = finalTestSamples(8);
    ctl.runTasmee({
      units: samples.map((s) => ({ surah: s.surah, from: s.ayah, to: s.ayah })),
      mode: "final-test",
      kind: "final-test",
      title: "الاختبار النهائي الشامل — 8 آيات عشوائية من القرآن كله",
      requireVoice: true,
      affectMastery: false,
    });
  }

  const percent = (value: number) => `${Math.round(value * 100)}٪`;

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <div className="hifz-card-head">
          <div>
            <h2 className="hifz-h2">إنجازاتي</h2>
            <p className="hifz-muted">مستواك الحالي: <strong>{LEVELS[stats.level - 1]?.name}</strong> — يعتمد المستوى على جودة الإتقان والدقة والالتزام لا على عدد الآيات وحده.</p>
          </div>
          <span className="hifz-level-badge">المستوى {stats.level}</span>
        </div>
        <div className="hifz-grid4">
          <div><strong>{stats.memorized}</strong><span>آية محفوظة</span></div>
          <div><strong>{stats.mastered}</strong><span>آية متقنة</span></div>
          <div><strong>{stats.needsReview}</strong><span>تحتاج إلى مراجعة</span></div>
          <div><strong>{percent(stats.avgAccuracy)}</strong><span>متوسط الدقة</span></div>
          <div><strong>{stats.juzCompleted}</strong><span>جزء مكتمل الحفظ</span></div>
          <div><strong>{stats.surahsCompleted}</strong><span>سورة مكتملة</span></div>
          <div><strong>{stats.streakDays}</strong><span>يوم متتالي</span></div>
          <div><strong>{stats.totalMinutes}</strong><span>دقيقة تدريب</span></div>
          <div><strong>{stats.sessionsCount}</strong><span>جلسة</span></div>
          <div><strong>{stats.adherence}٪</strong><span>الالتزام بالخطة</span></div>
          <div><strong>{stats.hardCount}</strong><span>آية صعبة</span></div>
          <div><strong>{stats.juzPassed}/30</strong><span>اختبار جزء ناجح</span></div>
        </div>
        <div className="hifz-progress"><span style={{ width: `${Math.min(100, Math.round((stats.memorized / TOTAL_AYAT) * 100))}%` }} /></div>
        <p className="hifz-muted hifz-small">تقدم الحفظ الكلي: {stats.memorized} من {TOTAL_AYAT} آية ({((stats.memorized / TOTAL_AYAT) * 100).toFixed(2)}٪).</p>
      </div>

      <div className="hifz-chips">
        <button type="button" className={`hifz-chip${juzTab === "tests" ? " is-active" : ""}`} onClick={() => setJuzTab("tests")}>الاختبارات والشهادة</button>
        <button type="button" className={`hifz-chip${juzTab === "levels" ? " is-active" : ""}`} onClick={() => setJuzTab("levels")}>المستويات</button>
        <button type="button" className={`hifz-chip${juzTab === "badges" ? " is-active" : ""}`} onClick={() => setJuzTab("badges")}>الشارات ({owned.size}/{BADGE_DEFS.length})</button>
      </div>

      {juzTab === "levels" ? (
        <div className="hifz-card">
          <h3>المستويات الستة</h3>
          <div className="hifz-levels">
            {LEVELS.map((level) => {
              const isCurrent = level.index === stats.level;
              const reached = level.index <= stats.level;
              return (
                <div key={level.index} className={`hifz-level-row${isCurrent ? " is-current" : ""}${reached ? " is-reached" : ""}`}>
                  <div className="hifz-level-num">{level.index}</div>
                  <div>
                    <strong>{level.name} {isCurrent ? "← مستواك الحالي" : reached ? "" : ""}</strong>
                    <p className="hifz-muted hifz-small">{level.hint}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="hifz-muted hifz-small">
            المستوى 6 «حافظ القرآن كاملًا» لا يُمنح إلا باكتمال حفظ القرآن (6236 آية) واجتياز اختبارات الأجزاء الثلاثين والاختبار النهائي الشامل الصوتي وإصدار الشهادة. المستويات قد ترتفع وتنخفض بحسب جودة الأداء الحقيقي، ويؤثر اختبار تحديد المستوى فيها.
          </p>
        </div>
      ) : null}

      {juzTab === "badges" ? (
        <div className="hifz-card">
          <h3>الشارات والإنجازات</h3>
          <div className="hifz-badges">
            {BADGE_DEFS.map((badge) => {
              const has = owned.has(badge.id);
              const earned = state.badges.find((b) => b.id === badge.id);
              return (
                <div key={badge.id} className={`hifz-badge-card${has ? " is-earned" : ""}`}>
                  <span className="hifz-badge-icon" aria-hidden="true"><Icon name={has ? "award" : "lock"} size={22} /></span>
                  <strong>{badge.title}</strong>
                  <small>{badge.description}</small>
                  {earned ? <small className="hifz-ok">نُلت {new Date(earned.earnedAt).toLocaleDateString("ar-EG")}</small> : <small className="hifz-muted">لم تُنل بعد</small>}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {juzTab === "tests" ? (
        <>
          <div className="hifz-card">
            <div className="hifz-card-head">
              <div>
                <h3>اختبارات الأجزاء (30 جزءًا)</h3>
                <p className="hifz-muted hifz-small">لكل جزء اختبار من 3 آيات عشوائية منه. يشترط إكمال حفظ الجزء قبل اختباره، ويُقبل التسميع الكتابي عند تعذر الصوت. درجة النجاح: أخطاء 40٪ أو أقل.</p>
              </div>
              <span className="hifz-pill">ناجح {stats.juzPassed} / 30 · محفوظ {juzDone} / 30</span>
            </div>
            <div className="hifz-juz-grid">
              {Array.from({ length: 30 }, (_, i) => i + 1).map((juz) => {
                const result = state.juzTests.find((t) => t.juz === juz);
                const memorized = isJuzMemorized(state.ayat, juz);
                return (
                  <button
                    key={juz}
                    type="button"
                    className={`hifz-juz-cell${result?.passed ? " is-passed" : result ? " is-failed" : memorized ? " is-ready" : " is-locked"}`}
                    onClick={() => startJuzTest(juz)}
                    title={result?.passed ? `ناجح ${Math.round(result.score * 100)}٪ — إعادة الاختبار` : memorized ? "ابدأ اختبار الجزء" : "أكمل حفظ هذا الجزء أولًا"}
                  >
                    <span>الجزء {juz}</span>
                    <small>{result?.passed ? `${Math.round(result.score * 100)}٪` : result ? `أعد المحاولة (${Math.round(result.score * 100)}٪)` : memorized ? "ابدأ الاختبار" : "🔒 غير مكتمل الحفظ"}</small>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hifz-card">
            <div className="hifz-card-head">
              <div>
                <h3>الاختبار النهائي الشامل</h3>
                <p className="hifz-muted hifz-small">8 آيات عشوائية من أجزاء مختلفة من القرآن كله، صوتي فقط وبآلية تحقق محلية (محرك تقييم مستقل). لا يُسمح بالتسميع الكتابي في الاختبار النهائي.</p>
              </div>
              <span className={`hifz-badge${state.finalTest?.passed ? " is-active" : " is-paused"}`}>{state.finalTest?.passed ? `ناجح ${Math.round(state.finalTest.score * 100)}٪` : state.finalTest ? "لم يُجتز بعد" : "لم يُؤدَّ بعد"}</span>
            </div>
            {!completion.allMemorized || !completion.juzAllPassed ? (
              <ul className="hifz-simple-list">
                {completion.reasons.filter((r) => !r.includes("الاختبار النهائي")).map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            ) : null}
            <div className="hifz-actions">
              <button type="button" className="hifz-btn hifz-btn-primary" disabled={!completion.allMemorized || !completion.juzAllPassed} onClick={startFinalTest}>
                {state.finalTest?.attempts ? "إعادة الاختبار النهائي الشامل" : "ابدأ الاختبار النهائي الشامل"}
              </button>
              {state.finalTest ? (
                <span className="hifz-muted hifz-small">المحاولات: {state.finalTest.attempts} · آخر نتيجة: {Math.round(state.finalTest.score * 100)}٪</span>
              ) : null}
            </div>
          </div>

          <div className="hifz-card">
            <h3>الشهادة</h3>
            {cert ? (
              <div className="hifz-cert">
                <p>شهادة إتمام حفظ القرآن الكريم صادرة باسم <strong>{cert.holderName}</strong>.</p>
                <p className="hifz-muted hifz-small">رمز الشهادة: <code dir="ltr">{cert.code}</code> · تاريخ الإصدار: {new Date(cert.issuedAt).toLocaleDateString("ar-EG")} · الدرجة النهائية: {Math.round(cert.finalScore * 100)}٪ · الأجزاء: {cert.juzPassed}/30</p>
                <p className="hifz-muted hifz-small" style={{ wordBreak: "break-all" }}>بصمة التحقق SHA-256: <code dir="ltr">{cert.hash}</code></p>
                <div className="hifz-actions">
                  <button type="button" className="hifz-btn hifz-btn-gold" onClick={printCert}>طباعة الشهادة / حفظ PDF</button>
                </div>
              </div>
            ) : (
              <>
                <p className="hifz-note">الشهادة لا تُمنح بمجرد اكتمال الخطة أو حفظ الآيات؛ شروطها:</p>
                <ul className="hifz-simple-list">
                  <li className={completion.allMemorized ? "hifz-ok" : ""}>{completion.allMemorized ? "" : "○"} حفظ القرآن كاملًا ({stats.memorized} / {TOTAL_AYAT})</li>
                  <li className={completion.juzAllPassed ? "hifz-ok" : ""}>{completion.juzAllPassed ? "" : "○"} اجتياز اختبارات الأجزاء الثلاثين ({completion.juzPassed} / 30)</li>
                  <li className={completion.finalPassed ? "hifz-ok" : ""}>{completion.finalPassed ? "" : "○"} اجتياز الاختبار النهائي الشامل الصوتي</li>
                </ul>
                <div className="hifz-actions">
                  <input className="hifz-input" value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="الاسم كما يُكتب في الشهادة" aria-label="اسم صاحب الشهادة" style={{ maxWidth: 280 }} />
                  <button type="button" className="hifz-btn hifz-btn-primary" disabled={!completion.eligible || issuing} onClick={() => void issue()}>
                    {issuing ? "جارٍ الإصدار…" : "إصدار الشهادة"}
                  </button>
                </div>
              </>
            )}

            <div className="hifz-verify">
              <h4>التحقق من صحة شهادة</h4>
              <div className="hifz-form-grid">
                <label className="hifz-field">
                  <span>رمز الشهادة</span>
                  <input value={verifyCode} onChange={(e) => setVerifyCode(e.target.value)} placeholder="THM-XXX-XXX" dir="ltr" />
                </label>
                <label className="hifz-field">
                  <span>بصمة التحقق SHA-256</span>
                  <input value={verifyHash} onChange={(e) => setVerifyHash(e.target.value)} placeholder="الصق البصمة هنا" dir="ltr" />
                </label>
                <div className="hifz-field hifz-field-btn">
                  <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => void verify()}>تحقق</button>
                </div>
              </div>
              {verifyResult ? <p className={verifyResult.startsWith("الشهادة صحيحة") ? "hifz-success" : "hifz-warn"}>{verifyResult}</p> : null}
              <p className="hifz-muted hifz-small">التحقق يجري محليًا على سجل الشهادات في هذا الجهاز بمقارنة SHA-256 لبيانات الشهادة.</p>
            </div>
          </div>
        </>
      ) : null}

      <div className="hifz-card">
        <h3>ملخص سريع</h3>
        <p className="hifz-muted">
          {REPORT_PERIOD_LABEL.daily} — آخر {state.attempts.length} محاولة مسجلة. {stats.expectedFinishDate ? `متوقع إنهاء الخطة النشطة في ${stats.expectedFinishDate}.` : "لا توجد خطة نشطة ذات تاريخ متوقع."}
        </p>
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.go("reports")}>عرض التقارير الكاملة</button>
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.go("placement")}>إعادة اختبار تحديد المستوى</button>
        </div>
      </div>
    </div>
  );
}

