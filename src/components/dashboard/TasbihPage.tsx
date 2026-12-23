import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { adhkarLibrary } from "../../data/adhkarLibrary";
import { Icon } from "./ui";

const KEY = "thimar.tasbih.v3";

type Dhikr = { id: string; text: string; target: number; custom?: boolean };
type TasbihSettings = { sound: boolean; vibration: boolean };

const BASE_DHIKR: Dhikr[] = [
  { id: "subhan", text: "سُبْحَانَ اللَّه", target: 33 },
  { id: "hamd", text: "الْحَمْدُ لِلَّه", target: 33 },
  { id: "akbar", text: "اللَّهُ أَكْبَر", target: 34 },
  { id: "tahlil", text: "لَا إِلَهَ إِلَّا اللَّه", target: 100 },
  { id: "istighfar", text: "أَسْتَغْفِرُ اللَّه", target: 100 },
  { id: "hawqala", text: "لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّه", target: 100 },
  { id: "salawat", text: "اللَّهُمَّ صَلِّ عَلَى مُحَمَّد", target: 100 },
];

const PRESET_TARGETS = [33, 100, 1000];
const BEADS = 33;

type Saved = {
  activeId: string;
  counts: Record<string, number>;
  rounds: Record<string, number>;
  targets: Record<string, number>;
  custom: Dhikr[];
  settings: TasbihSettings;
};

const DEFAULT_SETTINGS: TasbihSettings = { sound: true, vibration: true };

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem("thimar.tasbih.v2");
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Saved>;
      const custom = Array.isArray(parsed.custom) ? parsed.custom.filter((item) => item?.text) : [];
      const activeId = [...BASE_DHIKR, ...custom].some((item) => item.id === parsed.activeId)
        ? String(parsed.activeId)
        : BASE_DHIKR[0].id;
      const settings: TasbihSettings = {
        sound: parsed.settings?.sound !== false,
        vibration: parsed.settings?.vibration !== false,
      };
      return {
        activeId,
        counts: parsed.counts ?? {},
        rounds: parsed.rounds ?? {},
        targets: parsed.targets ?? {},
        custom: custom.map((item) => ({ ...item, target: Number(item.target) || 33, custom: true })),
        settings,
      };
    }
  } catch {
    /* ignore */
  }
  return { activeId: BASE_DHIKR[0].id, counts: {}, rounds: {}, targets: {}, custom: [], settings: DEFAULT_SETTINGS };
}

function shortText(text: string, limit = 34) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

function normalize(text: string) {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}

type Float = { id: number; left: number; top: number };

/* ------------------------- أصوات السبحة ------------------------- */

let audioCtx: AudioContext | null = null;

function playBeadClick() {
  try {
    const Ctx =
      (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    void audioCtx.resume().catch(() => undefined);
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.075, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  } catch {
    /* ignore */
  }
}

export default function TasbihPage() {
  const [state, setState] = useState<Saved>(load);
  const [floats, setFloats] = useState<Float[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [draftTarget, setDraftTarget] = useState("33");
  const [customTarget, setCustomTarget] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const floatId = useRef(0);

  const all = useMemo(() => [...BASE_DHIKR, ...state.custom], [state.custom]);
  const current = all.find((item) => item.id === state.activeId) ?? BASE_DHIKR[0];
  const count = state.counts[current.id] ?? 0;
  const rounds = state.rounds[current.id] ?? 0;
  const target = state.targets[current.id] ?? current.target;
  const progress = Math.min(1, count / Math.max(1, target));
  const activeBead = count % BEADS;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const libraryResults = useMemo(() => {
    const q = normalize(libraryQuery);
    const source = q
      ? adhkarLibrary.filter((item) =>
          normalize(`${item.text} ${item.category} ${item.reference}`).includes(q),
        )
      : adhkarLibrary;
    return source.slice(0, 80);
  }, [libraryQuery]);

  const setTarget = (value: number) => {
    const clean = Math.max(1, Math.min(100000, Math.round(value) || 1));
    setState((prev) => ({ ...prev, targets: { ...prev.targets, [current.id]: clean } }));
  };

  const toggleSetting = (key: keyof TasbihSettings) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, [key]: !prev.settings[key] } }));
  };

  const tap = () => {
    if (state.settings.vibration) navigator.vibrate?.(10);
    if (state.settings.sound) playBeadClick();
    const id = (floatId.current += 1);
    setFloats((prev) => [...prev.slice(-6), { id, left: 50 + (Math.random() * 22 - 11), top: 42 + (Math.random() * 12 - 6) }]);
    window.setTimeout(() => setFloats((prev) => prev.filter((item) => item.id !== id)), 900);
    setState((prev) => {
      const value = (prev.counts[current.id] ?? 0) + 1;
      if (value >= target) {
        return {
          ...prev,
          counts: { ...prev.counts, [current.id]: 0 },
          rounds: { ...prev.rounds, [current.id]: (prev.rounds[current.id] ?? 0) + 1 },
        };
      }
      return { ...prev, counts: { ...prev.counts, [current.id]: value } };
    });
  };

  const resetRounds = () => {
    setState((prev) => ({ ...prev, rounds: { ...prev.rounds, [current.id]: 0 } }));
  };

  const addCustom = () => {
    const text = draftText.trim();
    if (!text) return;
    const value = Math.max(1, Math.min(100000, Number(draftTarget) || 33));
    const id = `custom-${Date.now()}`;
    setState((prev) => ({
      ...prev,
      activeId: id,
      custom: [...prev.custom, { id, text, target: value, custom: true }],
    }));
    setDraftText("");
    setDraftTarget("33");
    setComposerOpen(false);
  };

  const pickFromLibrary = (id: string, text: string, repeat: number) => {
    setState((prev) => {
      const exists = prev.custom.some((item) => item.id === id);
      const custom = exists
        ? prev.custom
        : [
            ...prev.custom,
            { id, text, target: Math.max(1, Math.min(1000, repeat || 33)), custom: true as const },
          ];
      return { ...prev, activeId: id, custom };
    });
    setLibraryOpen(false);
    setLibraryQuery("");
  };

  const removeCustom = (id: string) => {
    setState((prev) => {
      const custom = prev.custom.filter((item) => item.id !== id);
      const counts = { ...prev.counts };
      const roundsMap = { ...prev.rounds };
      const targets = { ...prev.targets };
      delete counts[id];
      delete roundsMap[id];
      delete targets[id];
      return {
        ...prev,
        custom,
        counts,
        rounds: roundsMap,
        targets,
        activeId: prev.activeId === id ? BASE_DHIKR[0].id : prev.activeId,
      };
    });
  };

  return (
    <div className="tasbih-page">
      <div className="tasbih-head">
        <button
          type="button"
          className={`tasbih-gear${settingsOpen ? " active" : ""}`}
          onClick={() => setSettingsOpen((value) => !value)}
          aria-label="إعدادات التسبيح"
          aria-expanded={settingsOpen}
          title="إعدادات التسبيح"
        >
          <Icon name="settings" size={19} />
        </button>
        <span className="tasbih-eyebrow"><Icon name="sparkles" size={14} /> ذكر وطمأنينة</span>
        <h2>التسبيح</h2>
      </div>

      {settingsOpen ? (
        <div className="tasbih-settings" role="dialog" aria-label="إعدادات التسبيح">
          <div className="tasbih-settings-head">
            <strong>إعدادات التسبيح</strong>
            <button type="button" className="icon-button" onClick={() => setSettingsOpen(false)} aria-label="إغلاق">
              <Icon name="x" size={16} />
            </button>
          </div>
          <label className="tasbih-setting-row">
            <span>
              <strong>صوت النقر</strong>
              <small>نغمة خفيفة عند الضغط على السبحة</small>
            </span>
            <input type="checkbox" checked={state.settings.sound} onChange={() => toggleSetting("sound")} />
          </label>
          <label className="tasbih-setting-row">
            <span>
              <strong>الاهتزاز</strong>
              <small>اهتزاز قصير مع كل تسبيحة</small>
            </span>
            <input type="checkbox" checked={state.settings.vibration} onChange={() => toggleSetting("vibration")} />
          </label>
        </div>
      ) : null}

      <div className="tasbih-top">
        <div className="tasbih-dhikr-list">
          {all.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chip ${state.activeId === item.id ? "active" : ""}`}
              onClick={() => setState((prev) => ({ ...prev, activeId: item.id }))}
              title={item.text}
            >
              {shortText(item.text)}
              {item.custom ? (
                <span
                  role="button"
                  tabIndex={0}
                  className="tasbih-remove"
                  aria-label="حذف"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeCustom(item.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") removeCustom(item.id);
                  }}
                >
                  ×
                </span>
              ) : null}
            </button>
          ))}
          <button type="button" className="chip tasbih-add" onClick={() => setComposerOpen((v) => !v)}>
            <Icon name="plus" size={14} /> أضف ذكرك
          </button>
          <button
            type="button"
            className={`chip tasbih-add${libraryOpen ? " active" : ""}`}
            onClick={() => setLibraryOpen((v) => !v)}
            aria-expanded={libraryOpen}
          >
            <Icon name="book" size={14} /> المكتبة ({adhkarLibrary.length})
          </button>
        </div>

        {/* ضبط عدد التكرار: 33 أو 100 أو 1000 أو أي عدد يكتبه المستخدم. */}
        <div className="tasbih-targets">
          <span className="tasbih-targets-label">العدد</span>
          {PRESET_TARGETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`chip ${target === preset ? "active" : ""}`}
              onClick={() => setTarget(preset)}
            >
              {preset}
            </button>
          ))}
          <input
            className="tasbih-target-input"
            value={customTarget}
            onChange={(event) => {
              const digits = event.target.value.replace(/[^\d]/g, "").slice(0, 6);
              setCustomTarget(digits);
              if (digits) setTarget(Number(digits));
            }}
            placeholder="عدد آخر"
            inputMode="numeric"
            aria-label="عدد مخصص"
          />
        </div>
      </div>

      {composerOpen ? (
        <div className="tasbih-composer">
          <input
            value={draftText}
            onChange={(event) => setDraftText(event.target.value)}
            placeholder="اكتب الذكر أو الدعاء…"
            aria-label="نص الذكر"
          />
          <input
            value={draftTarget}
            onChange={(event) => setDraftTarget(event.target.value.replace(/[^\d]/g, ""))}
            placeholder="العدد"
            inputMode="numeric"
            aria-label="عدد التكرار"
          />
          <button type="button" className="primary-button" onClick={addCustom}>
            إضافة
          </button>
        </div>
      ) : null}

      {libraryOpen ? (
        <div className="tasbih-library">
          <div className="tasbih-library-head">
            <strong>أذكار وأدعية للتسبيح</strong>
            <span className="muted">{adhkarLibrary.length} نصًا من حصن المسلم — دون إنترنت</span>
          </div>
          <input
            className="tasbih-library-search"
            value={libraryQuery}
            onChange={(event) => setLibraryQuery(event.target.value)}
            placeholder="ابحث في الأذكار والأدعية…"
            aria-label="بحث في المكتبة"
          />
          <div className="tasbih-library-list">
            {libraryResults.length === 0 ? <p className="muted">لا توجد نتائج مطابقة.</p> : null}
            {libraryResults.map((item) => (
              <button
                key={item.id}
                type="button"
                className="tasbih-library-item"
                onClick={() => pickFromLibrary(item.id, item.text, item.repeat)}
              >
                <span className="tasbih-library-text">{item.text}</span>
                <small className="muted">
                  {[item.reference, item.category].filter(Boolean).join(" — ")}
                </small>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* الذكر المختار خارج السبحة ودائرة العدّ. */}
      <div className="tasbih-current" aria-live="polite">
        <span className="tasbih-current-label">الذكر المختار</span>
        <p>{current.text}</p>
        <div className="tasbih-selected-meta">
          <span>{count} / {target}</span>
          <span>{rounds} دورة</span>
        </div>
      </div>

      {/* السبحة: 33 خرزة على خيط دائري مع قرص العدّ المتوهج في المركز. */}
      <div className="tasbih-stage">
        <button type="button" className="tasbih-touch" onClick={tap} aria-label={`عدّ ${current.text}`}>
          <span className="tasbih-misbaha">
            <span className="tasbih-cord" aria-hidden="true" />
            <span className="tasbih-progress-glow" style={{ ["--progress" as string]: `${progress * 360}deg` }} aria-hidden="true" />
            <span className="tasbih-beads" aria-hidden="true">
              {Array.from({ length: BEADS }, (_, index) => (
                <span
                  key={index}
                  className={`bead${index < Math.round(progress * BEADS) ? " lit" : ""}${index === activeBead ? " is-current" : ""}${index % 11 === 10 ? " is-marker" : ""}`}
                  style={{ ["--angle" as string]: `${(index / BEADS) * 360}deg` } as CSSProperties}
                />
              ))}
            </span>
            <span className="tasbih-imame" aria-hidden="true" />
            <span className="tasbih-tassel" aria-hidden="true" />
            <span className="tasbih-glow-disc">
              <span className="tasbih-halo" aria-hidden="true" />
              <span className="tasbih-inner">
                <strong className="tasbih-count">{count}</strong>
                <span className="tasbih-target">من {target}</span>
                <span className="tasbih-percent">{Math.round(progress * 100)}٪</span>
              </span>
            </span>
          </span>
        </button>

        {floats.map((item) => (
          <span key={item.id} className="tasbih-plus" style={{ left: `${item.left}%`, top: `${item.top}%` }}>
            +1
          </span>
        ))}
      </div>

      <div className="tasbih-actions">
        <span className="muted tasbih-rounds">
          <Icon name="refresh" size={14} /> {rounds} دورة مكتملة
          <button
            type="button"
            className="tasbih-round-reset"
            onClick={resetRounds}
            disabled={rounds === 0}
            aria-label="حذف عدد الدورات المكتملة"
            title="حذف عدد الدورات المكتملة"
          >
            <Icon name="down" size={12} />
          </button>
        </span>
        <button
          type="button"
          className="ghost-button"
          onClick={() => setState((prev) => ({ ...prev, counts: { ...prev.counts, [current.id]: 0 } }))}
        >
          تصفير العدّاد
        </button>
      </div>
    </div>
  );
}
