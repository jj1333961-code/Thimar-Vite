import { useEffect, useState } from "react";
import { decodeRecording } from "../../lib/hifz/tasmee";
import { ayatInSurah, surahNameOf } from "../../lib/hifz/quranMeta";
import { useRecorder } from "../../lib/recorder";
import { loadHafsText } from "../../lib/mushafText";
import { splitMushafWords } from "../../lib/mushafWords";
import { surahs } from "../../data/surahs";
import {
  alignHeardToReference,
  getTajweedV2Snapshot,
  loadTajweedV2Engine,
  loadTajweedV2ModelBytes,
  renderMushafWordImages,
  subscribeTajweedV2,
  TAJWEED_V2_REVISION,
  type QuranMatchResult,
  type QuranWordMatchStatus,
  type ReferenceWord,
  type TajweedRiwaya,
  type TajweedV2HearResult,
} from "../../lib/tajweedV2";

/**
 * نموذج أولي (prototype / reference only) لـ HisnLabs Tajweed v2 (Apache-2.0).
 * يستمع للتلاوة، ثم يحاذي ما سمعه مع نص المصحف المحفوظ في التطبيق كلمةً كلمة.
 * لا يستبدل محرك التسميع الحالي، ولا يصدر أحكامًا نهائية.
 */

const RIWAYA_LABEL: Record<TajweedRiwaya, string> = {
  hafs: "حفص عن عاصم",
  warsh: "ورش عن نافع",
};

const STATUS_LABEL: Record<QuranWordMatchStatus, string> = {
  ok: "✓",
  review: "≈ مراجعة",
  wrong: "✗ خطأ",
  missing: "— لم تُقرأ",
};

/**
 * كلمات المرجع من نص المصحف المعتمد المحفوظ في التطبيق (مصحف حفص — نسخة
 * الموسوعة القرآنية quranpedia.net/mushaf/2) كما هي حرفيًا بتشكيلها، بلا إعادة
 * كتابة ولا تعديل، وبنفس التقسيم الذي يعرض به المصحف.
 */
async function loadReferenceWords(surah: number, from: number, to: number): Promise<ReferenceWord[]> {
  const texts = await loadHafsText();
  const words: ReferenceWord[] = [];
  for (let ayah = from; ayah <= to; ayah += 1) {
    const text = texts[`${surah}:${ayah}`] ?? "";
    for (const word of splitMushafWords(text)) words.push({ text: word, ayah });
  }
  return words;
}

export default function TajweedV2Prototype() {
  const recorder = useRecorder();
  const [status, setStatus] = useState(getTajweedV2Snapshot);
  const [riwaya, setRiwaya] = useState<TajweedRiwaya>("hafs");
  const [surah, setSurah] = useState(112);
  const [fromAyah, setFromAyah] = useState(1);
  const [toAyah, setToAyah] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TajweedV2HearResult | null>(null);
  const [match, setMatch] = useState<QuranMatchResult | null>(null);
  /* صور كلمات المرجع من رسم المصحف نفسه (null = استعمال النص بخط "Hafs"). */
  const [wordImages, setWordImages] = useState<string[] | null>(null);

  useEffect(() => subscribeTajweedV2(setStatus), []);

  const maxAyah = ayatInSurah(surah);

  const start = async () => {
    setError("");
    setResult(null);
    setMatch(null);
    setWordImages(null);
    // ينزّل النموذج على أجزاء في الخلفية أثناء القراءة بدل انتظار كامل التنزيل بعد التسجيل.
    void loadTajweedV2ModelBytes().catch(() => undefined);
    const ok = await recorder.start();
    if (!ok) setError(recorder.error || "تعذّر تشغيل الميكروفون.");
  };

  const stop = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const recorded = await recorder.stop();
      if (!recorded) {
        setError("التسجيل قصير جدًا أو لم يبدأ. أعد المحاولة.");
        return;
      }
      const startAyah = Math.max(1, Math.min(maxAyah, fromAyah));
      const endAyah = Math.max(startAyah, Math.min(maxAyah, toAyah));
      const [decoded, engine, reference] = await Promise.all([
        decodeRecording(recorded.dataUrl),
        loadTajweedV2Engine(),
        loadReferenceWords(surah, startAyah, endAyah),
      ]);
      const heard = await engine.hear(decoded.samples, decoded.sampleRate, { riwaya });
      setResult(heard);
      if (heard.script && reference.length) {
        const aligned = alignHeardToReference(heard.script, reference);
        const images = await renderMushafWordImages(aligned.words).catch(() => null);
        setWordImages(images);
        setMatch(aligned);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تشغيل النموذج الأولي.");
    } finally {
      setBusy(false);
    }
  };

  const progressPercent = status.progress !== null ? Math.round(status.progress * 100) : null;
  const rangeLabel = `${surahNameOf(surah)} ${Math.max(1, Math.min(maxAyah, fromAyah))}–${Math.max(1, Math.min(maxAyah, fromAyah), Math.min(maxAyah, toAyah))}`;

  return (
    <div className="hifz-card tajweed-v2-card">
      <h3>نموذج HisnLabs Tajweed v2 <span className="hifz-pill">تجريبي</span></h3>
      <p className="hifz-muted">
        نموذج أولي مرجعي (Apache-2.0) يستمع للتلاوة، ثم يطابق ما سمعه مع نص المصحف المعتمد المحفوظ في التطبيق كلمةً كلمة.
        كلمات المصحف تُعرض صورًا من رسم المصحف نفسه بخط KFGQPC العثماني، كما هي بلا إعادة كتابة.
        أداة للمراجعة الذاتية فقط، وقد يخطئ؛ لا تحل محل معلم مجاز ولا تُستخدم لاعتماد القارئ.
      </p>

      <div className="hifz-form-grid">
        <label className="hifz-field">
          <span>الرواية</span>
          <select value={riwaya} onChange={(event) => setRiwaya(event.target.value === "warsh" ? "warsh" : "hafs")} disabled={recorder.recording || busy}>
            <option value="hafs">{RIWAYA_LABEL.hafs}</option>
            <option value="warsh">{RIWAYA_LABEL.warsh}</option>
          </select>
        </label>
        <label className="hifz-field">
          <span>السورة المرجعية</span>
          <select
            value={surah}
            disabled={recorder.recording || busy}
            onChange={(event) => {
              const next = Number(event.target.value) || 112;
              setSurah(next);
              setFromAyah(1);
              setToAyah(1);
              setMatch(null);
              setWordImages(null);
            }}
          >
            {surahs.map((item) => (
              <option key={item.n} value={item.n}>{item.n}. {item.name}</option>
            ))}
          </select>
        </label>
        <label className="hifz-field">
          <span>من الآية</span>
          <input
            type="number"
            min={1}
            max={maxAyah}
            value={fromAyah}
            disabled={recorder.recording || busy}
            onChange={(event) => setFromAyah(Number(event.target.value) || 1)}
          />
        </label>
        <label className="hifz-field">
          <span>إلى الآية</span>
          <input
            type="number"
            min={1}
            max={maxAyah}
            value={toAyah}
            disabled={recorder.recording || busy}
            onChange={(event) => setToAyah(Number(event.target.value) || 1)}
          />
        </label>
      </div>
      <p className="hifz-muted hifz-small">
        سيُقارَن ما تقرؤه مع {rangeLabel} من نص المصحف المعتمد المحفوظ في التطبيق.
      </p>

      <div className="hifz-actions">
        {recorder.recording ? (
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void stop()} disabled={busy}>
            ⏹️ إيقاف وتحليل ({recorder.seconds} ث)
          </button>
        ) : (
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void start()} disabled={busy}>
            🎙️ ابدأ التسجيل للنموذج التجريبي
          </button>
        )}
      </div>

      {recorder.recording ? (
        <p className="hifz-muted hifz-small">يُسجَّل الصوت محليًا فقط. أول تشغيل ينزّل النموذج (23 م.ب) من Hugging Face على أجزاء أثناء القراءة ثم يُحفظ محليًا.</p>
      ) : null}

      {status.state === "downloading" || status.state === "loading" ? (
        <p className="hifz-muted hifz-small" role="status">
          {status.message} {progressPercent !== null ? `(${progressPercent}%)` : ""}
        </p>
      ) : null}

      {error ? <p className="hifz-bad" role="alert">{error}</p> : null}

      {result ? (
        <div style={{ marginTop: 12 }}>
          {match ? (
            <div className="tw-match">
              <div className="tw-match-head">
                <h4>المطابقة مع المصحف — {rangeLabel}</h4>
                <span className="tw-score">{Math.round(match.accuracy * 100)}%</span>
              </div>
              <p className="hifz-muted hifz-small" style={{ margin: "0 0 6px" }}>
                مطابق {match.matched} · مراجعة {match.review} · خطأ {match.wrong} · لم تُقرأ {match.missing} — من {match.total} كلمة
              </p>
              <div className="tw-words" dir="rtl" lang="ar">
                {match.words.map((word, index) => (
                  <span
                    key={`${word.ayah}-${index}-${word.text}`}
                    className={`tw-word is-${word.status}`}
                    title={
                      word.status === "ok"
                        ? `مطابق · ${Math.round(word.similarity * 100)}%`
                        : word.status === "missing"
                          ? "لم تُقرأ هذه الكلمة"
                          : `سُمع: ${word.heard} · ${Math.round(word.similarity * 100)}%`
                    }
                  >
                    {wordImages?.[index] ? (
                      <img
                        src={wordImages[index]}
                        alt={word.text}
                        className="tw-word-img"
                        draggable={false}
                      />
                    ) : (
                      <strong className="tw-word-fallback">{word.text}</strong>
                    )}
                    <small>{word.heard && word.status !== "ok" ? `سُمع: ${word.heard}` : STATUS_LABEL[word.status]}</small>
                  </span>
                ))}
              </div>
              <div className="tw-legend">
                <span>✓ مطابق</span>
                <span>≈ يحتاج مراجعة</span>
                <span>✗ خطأ</span>
                <span>— لم تُقرأ</span>
              </div>
              <p className="hifz-muted hifz-small" style={{ marginTop: 6 }}>
                المرجع: مصحف حفص — نسخة الموسوعة القرآنية (quranpedia.net/mushaf/2) المحفوظة في التطبيق كما هي،
                بخط KFGQPC العثماني (Uthmanic Hafs)، والكلمات معروضة صورًا من رسم المصحف نفسه لا نصًا مكتوبًا
                {riwaya === "warsh" ? " (المرجع برسم حفص؛ قد تختلف بعض كلمات رواية ورش)" : ""}.
                هذه مطابقة تقريبية للحروف والصوت، وليست حكمًا في التجويد.
              </p>
            </div>
          ) : (
            <p className="hifz-muted hifz-small" style={{ marginTop: 4 }}>
              لم يُسمع أي رمز واضح. قرّب الميكروفون وجرّب مرة أخرى.
            </p>
          )}

          <p className="hifz-muted hifz-small" style={{ marginTop: 8 }}>
            المدة {Math.round(result.durationMs)} م.ث · إطارات mel {result.melFrames} · زمن الاستدلال {Math.round(result.inferenceMs)} م.ث
            {result.riwaya ? ` · رواية التسجيل: ${RIWAYA_LABEL[result.riwaya]}` : ""}
          </p>
          {result.symbols.length ? (
            <>
              <p className="hifz-muted hifz-small" style={{ marginTop: 8 }}>
                رموز صوتية التقطها النموذج (بيانات تقنية للتجويد، ليست نص المصحف):
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {result.symbols.map((item, index) => (
                <span
                  key={`${index}-${item.symbol}`}
                  title={`احتمال ${Math.round(item.probability * 100)}% · ${Math.round(item.timeMs)} م.ث`}
                  style={{
                    display: "inline-flex",
                    flexDirection: "column",
                    alignItems: "center",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    padding: "4px 8px",
                    background: "var(--card)",
                    color: "var(--text)",
                    minWidth: 34,
                  }}
                >
                  <strong style={{ fontSize: 18 }}>{item.symbol}</strong>
                  <small style={{ fontSize: 10, color: "var(--muted)" }}>
                    {Math.round(item.probability * 100)}% · {Math.round(item.timeMs)}ms
                  </small>
                </span>
              ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      <p className="hifz-muted hifz-small" style={{ marginTop: 10 }}>
        المصدر: Hisnlabs/tajweed-v2 (Apache-2.0) — الإصدار {TAJWEED_V2_REVISION.slice(0, 8)}. الترخيص في licenses/tajweed-v2-NOTICE.md.
      </p>
    </div>
  );
}
