import { useEffect, useMemo, useRef, useState } from "react";
import { surahs } from "../../../data/surahs";
import { ayahAudioUrl } from "../../../data/reciters";
import { loadHafsAyahs } from "../../../lib/mushafText";
import { normalizeQuranAsrWord } from "../../../lib/quranAsrAssessment";
import {
  addHardAyah,
  hardAyahImprovement,
  removeHardAyah,
} from "../../../lib/hifz/engine";
import { ayahRefLabel, ayatInSurah, globalAyahOf } from "../../../lib/hifz/quranMeta";
import type { HardAyah } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";

type DrillType = "repeat" | "next-word" | "middle" | "neighbor" | "random";

const DRILL_LABEL: Record<DrillType, string> = {
  repeat: "تكرار الآية",
  "next-word": "إكمال الكلمة التالية",
  middle: "الإكمال من منتصف الآية",
  neighbor: "ربط الآية بالمجاورة",
  random: "اختبار عشوائي متكرر",
};

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function DrillModal({ ctl, entry, type, onClose }: { ctl: HifzCtl; entry: HardAyah; type: DrillType; onClose: () => void }) {
  const [actualType] = useState<DrillType>(() => (type === "random" ? (["next-word", "middle", "neighbor", "repeat"] as DrillType[])[Math.floor(Math.random() * 4)] : type));
  const [texts, setTexts] = useState<{ current: string; prev?: string; next?: string; pool: string[] } | null>(null);
  const [error, setError] = useState("");
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState("");
  const [repeats, setRepeats] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const reciter = ctl.state.settings.reciter;

  useEffect(() => {
    let cancelled = false;
    const count = ayatInSurah(entry.surah);
    const keys = [`${entry.surah}:${entry.ayah}`];
    if (entry.ayah > 1) keys.push(`${entry.surah}:${entry.ayah - 1}`);
    if (entry.ayah < count) keys.push(`${entry.surah}:${entry.ayah + 1}`);
    // نضيف آيات من سور قصيرة كخيارات خاطئة
    const extra = [112, 113, 114].flatMap((s) => [`${s}:1`, `${s}:2`]);
    loadHafsAyahs([...keys, ...extra])
      .then((list) => {
        if (cancelled) return;
        const find = (s: number, a: number) => list.find((x) => x.surah === s && x.ayah === a)?.text;
        const current = find(entry.surah, entry.ayah);
        if (!current) {
          setError("تعذّر تحميل نص الآية.");
          return;
        }
        setTexts({
          current,
          prev: entry.ayah > 1 ? find(entry.surah, entry.ayah - 1) : undefined,
          next: entry.ayah < count ? find(entry.surah, entry.ayah + 1) : undefined,
          pool: list.map((x) => x.text),
        });
      })
      .catch(() => {
        if (!cancelled) setError("تعذّر تحميل نص الآية من المصحف المحلي.");
      });
    return () => {
      cancelled = true;
      audioRef.current?.pause();
    };
  }, [entry.surah, entry.ayah]);

  const playAyah = (surah: number, ayah: number, rate = 1) => {
    audioRef.current?.pause();
    const audio = new Audio(ayahAudioUrl(reciter, globalAyahOf(surah, ayah)));
    audioRef.current = audio;
    audio.playbackRate = rate;
    void audio.play().catch(() => setFeedback("تعذّر تشغيل الصوت. تحقق من الاتصال أو التحميل المحلي."));
  };

  const words = useMemo(() => (texts?.current ?? "").split(/\s+/).filter(Boolean), [texts]);

  return (
    <div className="hifz-modal-backdrop" onClick={onClose}>
      <div className="hifz-modal hifz-drill-modal" onClick={(event) => event.stopPropagation()}>
        <div className="hifz-card-head">
          <h3>{DRILL_LABEL[actualType]} — {ayahRefLabel(entry.surah, entry.ayah)}</h3>
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={onClose}>إغلاق</button>
        </div>
        {error ? <p className="hifz-error">{error}</p> : null}
        {!texts && !error ? <p className="hifz-muted">جارٍ تحميل الآية…</p> : null}

        {texts && actualType === "repeat" ? (
          <div className="hifz-step-body">
            <p className="hifz-ayah-text" dir="rtl" style={{ textAlign: "right" }}>{texts.current}</p>
            <div className="hifz-actions">
              <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => playAyah(entry.surah, entry.ayah)}>▶ استمع للقارئ</button>
              <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => setRepeats((n) => n + 1)}>🔁 كررت الآية</button>
            </div>
            <p className="hifz-note">كررت الآية {repeats} مرة. الهدف 5 مرات على الأقل مع النظر ثم غيبًا.</p>
            {repeats >= 5 ? <p className="hifz-success">أحسنت! الآن أعد التسميع غيبًا من زر «إعادة التسميع».</p> : null}
          </div>
        ) : null}

        {texts && actualType === "next-word" ? (() => {
          const cut = Math.max(1, Math.floor(words.length * 0.5));
          const answer = words[cut];
          if (!answer) return <p className="hifz-muted">الآية قصيرة جدًا لهذا التمرين.</p>;
          const pool = [...new Set([...words, ...texts.pool.flatMap((t) => t.split(/\s+/))].filter((w) => w.length > 2 && w !== answer))];
          const options = shuffle([answer, ...shuffle(pool).slice(0, 3)]);
          return (
            <div className="hifz-step-body">
              <p className="hifz-question">توقفنا عند: «{words.slice(0, cut).join(" ")} …» — اختر الكلمة التالية:</p>
              <div className="hifz-options">
                {options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`hifz-option${selected ? (option === answer ? " is-right" : option === selected ? " is-wrong" : "") : ""}`}
                    disabled={Boolean(selected)}
                    onClick={() => setSelected(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
              {selected ? (
                <div className="hifz-actions">
                  <span className={selected === answer ? "hifz-ok" : "hifz-bad"}>{selected === answer ? "إجابة صحيحة ✓" : `الصحيح: ${answer}`}</span>
                  <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { setSelected(null); }}>إعادة</button>
                  <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => playAyah(entry.surah, entry.ayah)}>▶ استمع للآية</button>
                </div>
              ) : null}
            </div>
          );
        })() : null}

        {texts && actualType === "middle" ? (() => {
          const half = Math.max(1, Math.floor(words.length / 2));
          const firstHalf = words.slice(0, half);
          const secondHalf = words.slice(half);
          if (!firstHalf.length || !secondHalf.length) return <p className="hifz-muted">الآية قصيرة جدًا لهذا التمرين.</p>;
          const check = () => {
            const entered = normalizeQuranAsrWord(input).split(/\s+/).filter(Boolean);
            // normalizeQuranAsrWord removes internal alif; split words manually instead
            const enteredWords = input.split(/\s+/).filter(Boolean).map((w) => normalizeQuranAsrWord(w));
            const expected = firstHalf.map((w) => normalizeQuranAsrWord(w));
            const ok = enteredWords.length === expected.length && enteredWords.every((w, i) => w === expected[i]);
            void entered;
            setFeedback(ok ? "إجابة صحيحة ✓ أكملت بداية الآية من منتصفها." : `ليست مطابقة تمامًا. البداية الصحيحة: ${firstHalf.join(" ")}`);
          };
          return (
            <div className="hifz-step-body">
              <p className="hifz-question" dir="rtl">أكمل بداية الآية: «……… {secondHalf.join(" ")}»</p>
              <textarea className="hifz-textarea" rows={3} dir="rtl" value={input} onChange={(e) => setInput(e.target.value)} placeholder="اكتب بداية الآية الناقصة هنا…" aria-label="إكمال من منتصف الآية" />
              <div className="hifz-actions">
                <button type="button" className="hifz-btn hifz-btn-primary" onClick={check} disabled={!input.trim()}>تحقق</button>
                <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => playAyah(entry.surah, entry.ayah)}>▶ استمع للآية</button>
              </div>
              {feedback ? <p className={feedback.startsWith("إجابة") ? "hifz-success" : "hifz-warn"}>{feedback}</p> : null}
            </div>
          );
        })() : null}

        {texts && actualType === "neighbor" ? (() => {
          const nextText = texts.next;
          const prevText = texts.prev;
          if (!nextText && !prevText) return <p className="hifz-muted">لا توجد آية مجاورة في هذه السورة.</p>;
          const askNext = Boolean(nextText);
          const target = (askNext ? nextText : prevText) as string;
          const targetWords = target.split(/\s+/).filter(Boolean).slice(0, 3).join(" ");
          const pool = texts.pool.filter((t) => t !== target && t !== texts.current);
          const options = shuffle([targetWords, ...shuffle(pool).slice(0, 3).map((t) => t.split(/\s+/).filter(Boolean).slice(0, 3).join(" "))]);
          return (
            <div className="hifz-step-body">
              <p className="hifz-question">هذه الآية: «{texts.current}»</p>
              <p className="hifz-question">{askNext ? "ما الآية التي تليها؟" : "ما الآية التي تسبقها؟"}</p>
              <div className="hifz-options" dir="rtl">
                {options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`hifz-option${selected ? (option === targetWords ? " is-right" : option === selected ? " is-wrong" : "") : ""}`}
                    disabled={Boolean(selected)}
                    onClick={() => setSelected(option)}
                  >
                    {option} …
                  </button>
                ))}
              </div>
              {selected ? (
                <p className={selected === targetWords ? "hifz-success" : "hifz-warn"}>
                  {selected === targetWords ? "إجابة صحيحة ✓" : `الصحيح: ${targetWords} …`}
                </p>
              ) : null}
              <div className="hifz-actions">
                <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => playAyah(entry.surah, askNext ? entry.ayah + 1 : entry.ayah - 1)}>▶ استمع للآية المجاورة</button>
              </div>
            </div>
          );
        })() : null}
      </div>
    </div>
  );
}

export default function HardAyahsPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const active = state.hardAyahs.filter((h) => !h.mastered);
  const mastered = state.hardAyahs.filter((h) => h.mastered);
  const [addSurah, setAddSurah] = useState(1);
  const [addAyah, setAddAyah] = useState(1);
  const [drill, setDrill] = useState<{ entry: HardAyah; type: DrillType } | null>(null);

  const add = () => {
    const max = ayatInSurah(addSurah);
    const ayah = Math.max(1, Math.min(max, addAyah));
    if (state.hardAyahs.some((h) => h.surah === addSurah && h.ayah === ayah)) {
      ctl.toast("هذه الآية موجودة بالفعل في قائمة الآيات الصعبة.", "info");
      return;
    }
    ctl.update((prev) => addHardAyah(prev, addSurah, ayah, { source: "user" }), `أُضيفت ${surahName(addSurah)} ${ayah} إلى الآيات الصعبة`);
  };

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <h2 className="hifz-h2">الآيات الصعبة</h2>
        <p className="hifz-muted">
          تُضاف الآيات تلقائيًا هنا عند تكرر الأخطاء أو تجاوز نسبة الأخطاء 40٪ أو بعد 5 محاولات دون إتقان، ويمكنك إضافة أي آية يدويًا. تدرب عليها حتى تتقنها (3 تسميعات نظيفة متتالية).
        </p>
        <div className="hifz-grid4">
          <div><strong>{active.length}</strong><span>صعبة تحتاج تدريبًا</span></div>
          <div><strong>{mastered.length}</strong><span>أُتقنت بعد التدريب</span></div>
          <div><strong>{state.hardAyahs.reduce((sum, h) => sum + h.failCount, 0)}</strong><span>مجموع الأخطاء</span></div>
          <div><strong>{Math.round((state.hardAyahs.length ? state.hardAyahs.reduce((s, h) => s + hardAyahImprovement(h), 0) / state.hardAyahs.length : 0) * 100)}٪</strong><span>متوسط التحسن</span></div>
        </div>
      </div>

      <div className="hifz-card">
        <h3>إضافة آية صعبة يدويًا</h3>
        <div className="hifz-form-grid">
          <label className="hifz-field">
            <span>السورة</span>
            <select value={addSurah} onChange={(e) => { setAddSurah(Number(e.target.value)); setAddAyah(1); }}>
              {surahs.map((s) => <option key={s.n} value={s.n}>{s.n}. {s.name}</option>)}
            </select>
          </label>
          <label className="hifz-field">
            <span>الآية</span>
            <input type="number" min={1} max={ayatInSurah(addSurah)} value={addAyah} onChange={(e) => setAddAyah(Number(e.target.value) || 1)} />
          </label>
          <div className="hifz-field hifz-field-btn">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={add}>＋ أضف إلى الآيات الصعبة</button>
          </div>
        </div>
      </div>

      {!active.length ? (
        <div className="hifz-card hifz-empty"><p>لا توجد آيات صعبة غير متقنة الآن — ما شاء الله!</p></div>
      ) : (
        <div className="hifz-hard-list">
          {active.map((entry) => (
            <div key={entry.key} className="hifz-card hifz-hard-card">
              <div className="hifz-card-head">
                <div>
                  <h3>{ayahRefLabel(entry.surah, entry.ayah)}</h3>
                  <p className="hifz-muted hifz-small">
                    {entry.source === "auto" ? "أُضيفت تلقائيًا" : "أضفتها يدويًا"} · {entry.reason} · أخطاء {entry.failCount} · نجاحات {entry.successes}/3
                    {hardAyahImprovement(entry) > 0 ? ` · تحسن ${Math.round(hardAyahImprovement(entry) * 100)}٪` : ""}
                  </p>
                </div>
                <span className="hifz-badge is-paused">تحتاج تدريبًا</span>
              </div>
              <div className="hifz-actions">
                <button
                  type="button"
                  className="hifz-btn hifz-btn-primary"
                  onClick={() => ctl.runTasmee({
                    units: [{ surah: entry.surah, from: entry.ayah, to: entry.ayah }],
                    mode: "hard",
                    kind: "hard-tasmee",
                    title: `إعادة تسميع ${ayahRefLabel(entry.surah, entry.ayah)}`,
                    planId: entry.planId,
                    affectMastery: true,
                  })}
                >
                  🎙️ إعادة التسميع حتى الإتقان
                </button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDrill({ entry, type: "repeat" })}>🔁 تكرار</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDrill({ entry, type: "next-word" })}>الكلمة التالية</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDrill({ entry, type: "middle" })}>إكمال من المنتصف</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDrill({ entry, type: "neighbor" })}>ربط بالمجاورة</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setDrill({ entry, type: "random" })}>🎲 اختبار عشوائي</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.openMushaf(entry.surah, entry.ayah)}>📖 المصحف</button>
                <button type="button" className="hifz-btn hifz-btn-ghost hifz-danger" onClick={() => ctl.update((prev) => removeHardAyah(prev, entry.key), "أُزيلت الآية من قائمة الآيات الصعبة")}>إزالة</button>
              </div>
              {entry.lastErrorRate !== undefined ? (
                <p className="hifz-muted hifz-small">آخر نسبة أخطاء: {Math.round(entry.lastErrorRate * 100)}٪ · أفضل نسبة: {Math.round((entry.bestErrorRate ?? 0) * 100)}٪</p>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {mastered.length ? (
        <div className="hifz-card">
          <h3>آيات صعبة أُتقنت ✓ ({mastered.length})</h3>
          <ul className="hifz-simple-list">
            {mastered.map((entry) => (
              <li key={entry.key}>
                {ayahRefLabel(entry.surah, entry.ayah)} — تحسن {Math.round(hardAyahImprovement(entry) * 100)}٪
                {entry.masteredAt ? ` · ${new Date(entry.masteredAt).toLocaleDateString("ar-EG")}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {drill ? <DrillModal ctl={ctl} entry={drill.entry} type={drill.type} onClose={() => setDrill(null)} /> : null}
    </div>
  );
}

function surahName(n: number): string {
  return surahs[n - 1]?.name ?? `سورة ${n}`;
}
