import { useMemo, useRef, useState } from "react";
import { ayahAudioUrl } from "../../../data/reciters";
import { fetchTafsir } from "../../../lib/quran";
import { ayahRefLabel, globalAyahOf, surahNameOf } from "../../../lib/hifz/quranMeta";
import type { HifzCtl } from "./types";
import type { LevelLaunch } from "./LevelSession";
import { Icon, tr, type HifzLang } from "./ui";

type BoxLaunch = Omit<LevelLaunch, "onExit">;

type ErrorRow = {
  key: string;
  surah: number;
  ayah: number;
  expected: string[];
  spoken: string[];
  kind: string;
  unresolved: boolean;
  retries: number;
  hard: boolean;
  lastAt?: number;
  count: number;
};

const KIND_LABEL_EN: Record<string, string> = {
  substitution: "Different word",
  omission: "Missing word",
  insertion: "Extra word",
  repetition: "Repetition",
  reorder: "Reordered",
  uncertain: "Unclear",
};

export default function ErrorsPanel({
  ctl,
  lang,
  onStartLevels,
}: {
  ctl: HifzCtl;
  lang: HifzLang;
  onStartLevels: (launch: BoxLaunch) => void;
}) {
  const state = ctl.state;
  const [filter, setFilter] = useState<"unresolved" | "all" | "hard">("unresolved");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tafsir, setTafsir] = useState<Record<string, { loading?: boolean; text?: string; error?: string }>>({});
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const reciter = state.settings.reciter;

  const rows = useMemo<ErrorRow[]>(() => {
    const map = new Map<string, ErrorRow>();
    for (const error of state.errors) {
      const key = `${error.surah}:${error.ayah}`;
      let row = map.get(key);
      if (!row) {
        row = {
          key,
          surah: error.surah,
          ayah: error.ayah,
          expected: [],
          spoken: [],
          kind: error.kind,
          unresolved: false,
          retries: 0,
          hard: false,
          lastAt: error.at,
          count: 0,
        };
        map.set(key, row);
      }
      if (error.expected && !row.expected.includes(error.expected)) row.expected.push(error.expected);
      if (error.spoken && !row.spoken.includes(error.spoken)) row.spoken.push(error.spoken);
      row.retries += error.retries ?? 0;
      row.count += 1;
      row.unresolved = row.unresolved || !error.resolved;
      row.kind = error.kind;
      if (!row.lastAt || error.at > row.lastAt) row.lastAt = error.at;
    }
    for (const hard of state.hardAyahs) {
      let row = map.get(hard.key);
      if (!row) {
        row = {
          key: hard.key,
          surah: hard.surah,
          ayah: hard.ayah,
          expected: [],
          spoken: [],
          kind: "uncertain",
          unresolved: !hard.mastered,
          retries: 0,
          hard: true,
          lastAt: hard.addedAt,
          count: 0,
        };
        map.set(hard.key, row);
      }
      row.hard = true;
      row.count += Math.max(1, hard.failCount);
      row.unresolved = row.unresolved || !hard.mastered;
      if (!row.expected.length) row.expected.push(tr(lang, "آية صعبة", "Hard verse"));
      if (hard.addedAt && (!row.lastAt || hard.addedAt > row.lastAt)) row.lastAt = hard.addedAt;
    }
    const list = [...map.values()];
    return list
      .filter((row) => (filter === "unresolved" ? row.unresolved : filter === "hard" ? row.hard : true))
      .sort((a, b) => Number(b.unresolved) - Number(a.unresolved) || b.count + b.retries - (a.count + a.retries) || (b.lastAt ?? 0) - (a.lastAt ?? 0));
  }, [state.errors, state.hardAyahs, filter, lang]);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlaying(null);
  };

  const play = (surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (playing === key) {
      stopAudio();
      return;
    }
    stopAudio();
    const audio = new Audio(ayahAudioUrl(reciter, globalAyahOf(surah, ayah)));
    audioRef.current = audio;
    setPlaying(key);
    audio.onended = () => setPlaying(null);
    audio.onerror = () => {
      setPlaying(null);
      ctl.toast(tr(lang, "تعذّر تشغيل التلاوة الآن.", "Playback is unavailable now."), "error");
    };
    void audio.play().catch(() => {
      setPlaying(null);
      ctl.toast(tr(lang, "تعذّر تشغيل التلاوة الآن.", "Playback is unavailable now."), "error");
    });
  };

  const loadTafsir = async (surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (tafsir[key]?.text || tafsir[key]?.loading) return;
    setTafsir((prev) => ({ ...prev, [key]: { loading: true } }));
    try {
      const entry = await fetchTafsir(surah, ayah);
      setTafsir((prev) => ({ ...prev, [key]: { text: entry.text } }));
    } catch (reason) {
      setTafsir((prev) => ({ ...prev, [key]: { error: reason instanceof Error ? reason.message : tr(lang, "تعذّر تحميل التفسير.", "Could not load tafsir.") } }));
    }
  };

  const togglePick = (key: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const launch = (list: ErrorRow[], title: string) => {
    if (!list.length) return;
    stopAudio();
    onStartLevels({
      units: list.map((row) => ({ surah: row.surah, from: row.ayah, to: row.ayah })),
      title,
      mode: "errors",
      kind: "errors-practice",
      startLevel: 3,
      affectMastery: true,
      reviewKind: "intensive",
    });
  };

  const pickedRows = rows.filter((row) => picked.has(row.key));
  const targetRows = pickedRows.length ? pickedRows : rows.slice(0, 5);
  const unresolvedCount = rows.filter((row) => row.unresolved).length;

  return (
    <div className="hv-page">
      <div className="hv-section-head">
        <div>
          <h2 className="hv-h2">{tr(lang, "الأخطاء", "Errors")}</h2>
          <p className="hv-muted hv-small">
            {unresolvedCount
              ? tr(lang, `${unresolvedCount} موضع يحتاج تدريبًا من أخطائك الحقيقية في التسميع.`, `${unresolvedCount} spots from your real recitation errors need practice.`)
              : tr(lang, "لا أخطاء مفتوحة الآن — حفظك متين.", "No open errors now — your memorization is strong.")}
          </p>
        </div>
        <span className="hv-pill">{unresolvedCount}</span>
      </div>

      <div className="hv-chip-row">
        <button type="button" className={`hv-chip${filter === "unresolved" ? " is-active" : ""}`} onClick={() => setFilter("unresolved")}>
          {tr(lang, "تحتاج تدريبًا", "Needs practice")}
        </button>
        <button type="button" className={`hv-chip${filter === "hard" ? " is-active" : ""}`} onClick={() => setFilter("hard")}>
          {tr(lang, "الآيات الصعبة", "Hard verses")}
        </button>
        <button type="button" className={`hv-chip${filter === "all" ? " is-active" : ""}`} onClick={() => setFilter("all")}>
          {tr(lang, "الكل", "All")}
        </button>
      </div>

      {rows.length ? (
        <div className="hv-actions">
          <button type="button" className="hv-btn hv-btn-primary" onClick={() => launch(targetRows, pickedRows.length ? tr(lang, `تدريب ${pickedRows.length} موضعًا`, `Practice ${pickedRows.length} spots`) : tr(lang, "تدرّب على أهم ٥ مواضع", "Practice top 5 spots"))}>
            <Icon name="mic" size={18} /> {pickedRows.length ? tr(lang, `تدرّب على المحدد (${pickedRows.length})`, `Practice selected (${pickedRows.length})`) : tr(lang, "تدرّب على الأصعب", "Practice hardest")}
          </button>
          {picked.size ? (
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => setPicked(new Set())}>
              {tr(lang, "إلغاء التحديد", "Clear selection")}
            </button>
          ) : null}
        </div>
      ) : null}

      {!rows.length ? (
        <div className="hv-card hv-soft-card">
          <strong>{tr(lang, "لا توجد أخطاء في هذا التصنيف", "No errors in this filter")}</strong>
          <p className="hv-muted hv-small">{tr(lang, "ابدأ التسميع في صفحة الحفظ اليوم، وستُسجَّل أخطاؤك تلقائيًا هنا.", "Start reciting from Today's page; your errors will be recorded here automatically.")}</p>
        </div>
      ) : null}

      <div className="hv-stack">
        {rows.slice(0, 40).map((row) => {
          const key = row.key;
          const isPicked = picked.has(key);
          const tafsirState = tafsir[key];
          return (
            <div key={key} className={`hv-card hv-error-row${row.unresolved ? "" : " is-resolved"}`}>
              <div className="hv-error-head">
                <button type="button" className={`hv-reading-check${isPicked ? " is-on" : ""}`} onClick={() => togglePick(key)} aria-label={tr(lang, "تحديد للتدريب", "Select for practice")} aria-pressed={isPicked}>
                  {isPicked ? <Icon name="check" size={14} /> : null}
                </button>
                <div className="hv-error-main">
                  <strong>{ayahRefLabel(row.surah, row.ayah)}</strong>
                  <div className="hv-word-row" dir="rtl">
                    {row.expected.map((word, index) => (
                      <span key={`${word}-${index}`} className="hv-word is-wrong is-revealed">{word}</span>
                    ))}
                  </div>
                  <small className="hv-muted hv-tiny">
                    {lang === "en" ? KIND_LABEL_EN[row.kind] ?? row.kind : row.kind === "substitution" ? "كلمة مغايرة" : row.kind === "omission" ? "كلمة ناقصة" : row.kind === "insertion" ? "كلمة زائدة" : row.kind === "repetition" ? "تكرار" : row.kind === "reorder" ? "ترتيب مقلوب" : "موضع صعب"}
                    {row.count > 1 ? tr(lang, ` · تكرر ${row.count} مرات`, ` · repeated ${row.count} times`) : ""}
                    {row.hard ? tr(lang, " · آية صعبة", " · hard verse") : ""}
                    {row.unresolved ? "" : tr(lang, " · تمت معالجته", " · resolved")}
                  </small>
                </div>
              </div>
              <div className="hv-actions">
                <button type="button" className="hv-btn hv-btn-ghost hv-btn-sm" onClick={() => play(row.surah, row.ayah)}>
                  <Icon name={playing === key ? "stop" : "volume"} size={16} /> {playing === key ? tr(lang, "إيقاف", "Stop") : tr(lang, "سماع", "Listen")}
                </button>
                <button type="button" className="hv-btn hv-btn-ghost hv-btn-sm" onClick={() => ctl.openMushaf(row.surah, row.ayah)}>
                  <Icon name="book" size={16} /> {tr(lang, "المصحف", "Mushaf")}
                </button>
                <button type="button" className="hv-btn hv-btn-ghost hv-btn-sm" onClick={() => void loadTafsir(row.surah, row.ayah)}>
                  <Icon name="bookOpen" size={16} /> {tr(lang, "التفسير", "Tafsir")}
                </button>
                <button type="button" className="hv-btn hv-btn-primary hv-btn-sm" onClick={() => launch([row], tr(lang, `تدريب ${surahNameOf(row.surah)} ${row.ayah}`, `Practice ${surahNameOf(row.surah)} ${row.ayah}`))}>
                  <Icon name="mic" size={16} /> {tr(lang, "تدرّب", "Practice")}
                </button>
              </div>
              {tafsirState?.loading ? <p className="hv-muted hv-tiny">{tr(lang, "جارٍ تحميل التفسير…", "Loading tafsir…")}</p> : null}
              {tafsirState?.error ? <p className="hv-warn hv-tiny">{tafsirState.error}</p> : null}
              {tafsirState?.text ? (
                <div className="hv-tafsir">
                  <span className="hv-muted hv-tiny">{tr(lang, "التفسير الميسر", "Tafsir Muyassar")}</span>
                  <p>{tafsirState.text}</p>
                </div>
              ) : null}
            </div>
          );
        })}
        {rows.length > 40 ? (
          <p className="hv-muted hv-tiny">{tr(lang, `تُعرض أول ٤٠ موضعًا من ${rows.length}.`, `Showing the first 40 of ${rows.length} spots.`)}</p>
        ) : null}
      </div>
    </div>
  );
}
