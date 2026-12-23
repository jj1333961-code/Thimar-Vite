import { useEffect, useMemo, useRef, useState } from "react";
import { adhkar, type AdhkarCategory } from "../../data/adhkar";
import { adhkarLibrary } from "../../data/adhkarLibrary";
import { Icon } from "./ui";

const STORAGE_KEY = "thimar.adhkar.counts.v1";
const PAGE_SIZE = 40;

const DUA_CATEGORIES = new Set(["duas", "quranic", "distress", "healing", "knowledge", "parents", "children"]);

function isDuaCategory(item: AdhkarCategory) {
  return item.kind ? item.kind === "dua" : DUA_CATEGORIES.has(item.id);
}

function normalize(text: string) {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

type Entry = {
  id: string;
  kind: "dua" | "dhikr";
  title?: string;
  text: string;
  translation?: string;
  intro?: string;
  source: string;
  category: string;
  repeat: number;
};

type RemoteDua = {
  id?: string;
  title?: string;
  text?: string;
  translation?: string;
  intro?: string;
  reference?: string;
  category?: string;
};

type Filter = "all" | "dua" | "dhikr";

/** ترتيب الأقسام الرئيسية أولًا ثم بقية الأقسام أبجديًا. */
const CATEGORY_ORDER = [
  "أذكار الصباح",
  "أذكار المساء",
  "أذكار النوم",
  "أذكار الاستيقاظ",
  "أذكار بعد الصلاة",
  "أذكار المسجد",
  "أدعية مأثورة",
  "أدعية قرآنية",
  "الرقية الشرعية",
  "دعاء السفر",
  "أذكار الطعام",
  "دعاء الهم والحزن",
  "دعاء الكرب",
  "الاستغفار والتوبة",
];

function categoryRank(name: string) {
  const index = CATEGORY_ORDER.indexOf(name);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

export default function AdhkarPage() {
  const [remote, setRemote] = useState<Entry[]>([]);
  const [remoteState, setRemoteState] = useState<"loading" | "ready" | "failed">("loading");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedOpen, setSelectedOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { date: string; counts: Record<string, number> };
      if (parsed.date === todayKey()) setCounts(parsed.counts ?? {});
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: todayKey(), counts }));
    } catch { /* ignore */ }
  }, [counts]);

  /* موسوعة الأدعية والأذكار الكبرى (أكثر من 900 دعاء) — تُحمَّل محليًا من ملف التطبيق. */
  useEffect(() => {
    let alive = true;
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/";
    fetch(`${base}data/duas-encyclopedia.json`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("no-file"))))
      .then((list: RemoteDua[]) => {
        if (!alive) return;
        const mapped: Entry[] = (Array.isArray(list) ? list : [])
          .map((item, index) => ({
            id: String(item.id ?? `ed-${index}`),
            kind: "dua" as const,
            title: String(item.title ?? "").trim(),
            text: String(item.text ?? "").trim(),
            translation: String(item.translation ?? "").trim(),
            intro: String(item.intro ?? "").trim(),
            source: String(item.reference ?? "").trim(),
            category: String(item.category ?? "").trim() || "أدعية منوعة",
            repeat: 1,
          }))
          .filter((item) => item.text.length > 0);
        setRemote(mapped);
        setRemoteState("ready");
      })
      .catch(() => {
        if (alive) setRemoteState("failed");
      });
    return () => {
      alive = false;
    };
  }, []);

  const local = useMemo<Entry[]>(
    () =>
      adhkar.flatMap((category) =>
        category.items.map((item) => ({
          id: `local-${item.id}`,
          kind: isDuaCategory(category) ? ("dua" as const) : ("dhikr" as const),
          title: item.source || category.title,
          text: item.text,
          source: item.source,
          category: category.title,
          repeat: item.repeat || 1,
        })),
      ),
    [],
  );

  /* مكتبة حصن المسلم المضمّنة (أكثر من 300 نص) — لكل نص عنوان وقسم. */
  const library = useMemo<Entry[]>(
    () =>
      adhkarLibrary.map((item) => ({
        id: `lib-${item.id}`,
        kind: item.kind === "dhikr" ? ("dhikr" as const) : ("dua" as const),
        title: item.reference || item.category,
        text: item.text,
        source: item.reference,
        category: item.category || "أذكار وأدعية",
        repeat: item.repeat || 1,
      })),
    [],
  );

  /* دمج المحلي والمكتبة والموسوعة مع إزالة النصوص المكررة. */
  const all = useMemo<Entry[]>(() => {
    const seen = new Set<string>();
    const out: Entry[] = [];
    for (const entry of [...local, ...library, ...remote]) {
      const key = normalize(entry.text).slice(0, 160);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return out;
  }, [local, library, remote]);

  /* الأقسام: كل ذكر تحت مسمّى قسمه، والمجموع يتجاوز 500 ذكر ودعاء. */
  const categories = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of all) {
      const name = entry.category || "أذكار وأدعية";
      const list = map.get(name) ?? [];
      list.push(entry);
      map.set(name, list);
    }
    return [...map.entries()]
      .map(([name, items]) => ({ name, items }))
      .sort((a, b) => categoryRank(a.name) - categoryRank(b.name) || b.items.length - a.items.length || a.name.localeCompare(b.name, "ar"));
  }, [all]);

  const q = normalize(query);
  const results = useMemo(() => {
    return all.filter((entry) => {
      if (filter === "dua" && entry.kind !== "dua") return false;
      if (filter === "dhikr" && entry.kind !== "dhikr") return false;
      if (!q) return true;
      const haystack = normalize(
        `${entry.text} ${entry.translation ?? ""} ${entry.intro ?? ""} ${entry.title ?? ""} ${entry.source} ${entry.category}`,
      );
      return haystack.includes(q);
    });
  }, [all, filter, q]);

  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [filter, query]);

  const selected = selectedId ? all.find((entry) => entry.id === selectedId) ?? null : null;
  const openCategory = categoryOpen ? categories.find((item) => item.name === categoryOpen) ?? null : null;

  useEffect(() => {
    document.body.classList.toggle("adhkar-detail-open", Boolean((selected && selectedOpen) || openCategory));
    return () => document.body.classList.remove("adhkar-detail-open");
  }, [selected, selectedOpen, openCategory]);

  /* عند فتح التفاصيل أو القسم: ابدأ من أعلى الصفحة. */
  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selectedOpen, selectedId, categoryOpen]);

  const totalDuas = all.filter((entry) => entry.kind === "dua").length;
  const totalAdhkar = all.filter((entry) => entry.kind === "dhikr").length;

  const webSearch = () => {
    const term = query.trim() || (filter === "dua" ? "أدعية مأثورة" : filter === "dhikr" ? "أذكار" : "أدعية وأذكار");
    const url = `https://www.google.com/search?q=${encodeURIComponent(`${term} أدعية وأذكار`)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const openEntry = (entry: Entry) => {
    setSelectedId(entry.id);
    setSelectedOpen(true);
  };

  const bump = (entry: Entry) => {
    setCounts((previous) => {
      const current = previous[entry.id] ?? 0;
      if (entry.repeat > 1) return { ...previous, [entry.id]: Math.min(entry.repeat, current + 1) };
      return previous;
    });
  };

  const renderDetail = (entry: Entry) => {
    const count = counts[entry.id] ?? 0;
    const done = entry.repeat > 1 && count >= entry.repeat;
    return (
      <div className="adhkar-detail" role="dialog" aria-modal="true" aria-label={entry.title || "دعاء وذكر"} ref={detailRef}>
        <div className="adhkar-detail-top">
          <button
            type="button"
            className="adhkar-detail-close"
            onClick={() => setSelectedOpen(false)}
            aria-label="إغلاق"
          >
            ×
          </button>
          <div className="adhkar-detail-heading">
            <span className="adhkar-detail-kind">{entry.kind === "dua" ? "دعاء" : "ذكر"}</span>
            {entry.title ? <strong>{entry.title}</strong> : null}
          </div>
        </div>

        <article className="adhkar-detail-card">
          {entry.intro ? <p className="adhkar-detail-intro">{entry.intro}</p> : null}
          <p className="adhkar-detail-text">{entry.text}</p>
          {entry.translation && normalize(entry.translation) !== normalize(entry.text) ? (
            <p className="adhkar-detail-translation">{entry.translation}</p>
          ) : null}
          <div className="adhkar-detail-meta">
            {entry.category ? <span>{entry.category}</span> : null}
            {entry.source ? <span>{entry.source}</span> : null}
          </div>
        </article>

        {entry.repeat > 1 ? (
          <button
            type="button"
            className={`adhkar-detail-count${done ? " done" : ""}`}
            onClick={() => bump(entry)}
          >
            {done ? "تمّ الورد ✓" : `اضغط للعدّ · ${count} / ${entry.repeat}`}
          </button>
        ) : (
          <p className="adhkar-detail-note">يُقال مرة واحدة.</p>
        )}
      </div>
    );
  };

  /* صفحة القسم: تعرض كل الأذكار والأدعية التابعة للمسمّى المختار دفعة واحدة ومرتبة. */
  const renderCategory = (category: { name: string; items: Entry[] }) => (
    <div className="adhkar-detail adhkar-category-page" role="dialog" aria-modal="true" aria-label={category.name} ref={detailRef}>
      <div className="adhkar-detail-top">
        <button
          type="button"
          className="adhkar-detail-close"
          onClick={() => setCategoryOpen(null)}
          aria-label="رجوع"
        >
          ×
        </button>
        <div className="adhkar-detail-heading">
          <span className="adhkar-detail-kind">قسم كامل</span>
          <strong>{category.name}</strong>
          <small className="adhkar-category-count">{category.items.length} ذكرًا ودعاءً</small>
        </div>
      </div>

      <div className="adhkar-category-list">
        {category.items.map((entry, index) => {
          const count = counts[entry.id] ?? 0;
          const done = entry.repeat > 1 && count >= entry.repeat;
          return (
            <article key={entry.id} className={`adhkar-category-item${done ? " done" : ""}`}>
              <div className="adhkar-category-item-head">
                <span className="adhkar-category-index">{index + 1}</span>
                <strong>{entry.title || entry.source || category.name}</strong>
              </div>
              {entry.intro ? <p className="adhkar-detail-intro">{entry.intro}</p> : null}
              <p className="adhkar-category-item-text">{entry.text}</p>
              {entry.translation && normalize(entry.translation) !== normalize(entry.text) ? (
                <p className="adhkar-detail-translation">{entry.translation}</p>
              ) : null}
              <div className="adhkar-category-item-foot">
                <div className="adhkar-detail-meta">
                  {entry.source ? <span>{entry.source}</span> : null}
                  {entry.repeat > 1 ? <span>تُقال {entry.repeat} مرة</span> : <span>تُقال مرة واحدة</span>}
                </div>
                {entry.repeat > 1 ? (
                  <button
                    type="button"
                    className={`adhkar-detail-count mini${done ? " done" : ""}`}
                    onClick={() => bump(entry)}
                  >
                    {done ? "تمّ ✓" : `${count} / ${entry.repeat}`}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );

  if (openCategory) return renderCategory(openCategory);

  return (
    <div className="adhkar-page">
      {selectedOpen && selected ? renderDetail(selected) : null}

      <div className="adhkar-kind-tabs" role="tablist">
        {([
          ["all", "الكل", `(${all.length})`],
          ["dua", "الأدعية", `(${totalDuas})`],
          ["dhikr", "الأذكار", `(${totalAdhkar})`],
        ] as Array<[Filter, string, string]>).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={filter === id ? "active" : ""}
            onClick={() => setFilter(id)}
          >
            {label}
            <small>{count}</small>
          </button>
        ))}
      </div>

      <div className="adhkar-search">
        <Icon name="search" size={17} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="ابحث في موسوعة الأدعية والأذكار…"
          aria-label="بحث في الأدعية والأذكار"
        />
        {query ? (
          <button type="button" className="icon-button" onClick={() => setQuery("")} aria-label="مسح">
            <Icon name="x" size={14} />
          </button>
        ) : null}
      </div>

      <div className="adhkar-search-actions">
        <button type="button" className="ghost-button mini" onClick={webSearch}>
          <Icon name="globe" size={14} /> بحث عبر الإنترنت
        </button>
        <span className="muted adhkar-meta-inline">
          {remoteState === "loading"
            ? "نحمّل الموسوعة…"
            : `${all.length} دعاء وذكر`}
        </span>
      </div>

      {!q ? (
        <>
          <p className="adhkar-meta">
            {all.length} دعاء وذكر في {categories.length} قسمًا — اختر القسم ليُعرض كاملًا
          </p>
          <div className="adhkar-category-grid">
            {categories.map((category) => (
              <button
                key={category.name}
                type="button"
                className="adhkar-category-card"
                onClick={() => setCategoryOpen(category.name)}
              >
                <span className="adhkar-category-card-icon" aria-hidden="true">۞</span>
                <strong>{category.name}</strong>
                <small>{category.items.length} نص</small>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="adhkar-meta">{`${results.length} نتيجة`}</p>
          <div className="adhkar-list adhkar-list--page">
            {results.length === 0 ? <p className="muted">لا توجد نتائج مطابقة.</p> : null}
            {results.slice(0, visible).map((entry) => {
              const count = counts[entry.id] ?? 0;
              const done = entry.repeat > 1 && count >= entry.repeat;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`adhkar-card adhkar-card--encyclopedia ${done ? "done" : ""}`}
                  onClick={() => openEntry(entry)}
                >
                  {entry.title ? <strong className="adhkar-card-title">{entry.title}</strong> : null}
                  <p>{entry.text}</p>
                  <div className="adhkar-foot">
                    <span>{entry.source || entry.category || (entry.kind === "dua" ? "دعاء" : "ذكر")}</span>
                    <span className="counter">
                      {entry.repeat > 1 ? (done ? <Icon name="check" size={14} /> : `${count}/${entry.repeat}`) : "اقرأ"}
                    </span>
                  </div>
                </button>
              );
            })}
            {results.length > visible ? (
              <button type="button" className="ghost-button adhkar-more" onClick={() => setVisible((value) => value + PAGE_SIZE)}>
                عرض المزيد ({results.length - visible} متبقي)
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
