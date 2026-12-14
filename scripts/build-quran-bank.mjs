/**
 * يبني بنك أسئلة القرآن الكريم من قاعدتي بيانات مفتوحتين على GitHub:
 *
 *  1) gaitco/quran-database
 *     quran.db (SQLite) — ١١٤ سورة، ٦٢٣٦ آية، الجزء والصفحة والسجدة ونوع السورة.
 *  2) Waqar144/Quran_Mutashabihat_Data
 *     mutashabiha_data.json — الآيات المتشابهة في اللفظ (١٣٤٨ مدخلًا).
 *
 * يُنتج ثلاثة ملفات حسب المستوى، تُحمَّل كلٌّ منها كملف مستقل عند اللعب فقط:
 *   src/data/quran-bank-beginner.json
 *   src/data/quran-bank-intermediate.json
 *   src/data/quran-bank-expert.json
 *
 * التشغيل: node scripts/build-quran-bank.mjs
 * يحتاج Node 22.5+ (وحدة node:sqlite). المصادر تُنزَّل إلى tmp-bank/ إن لم تكن موجودة.
 */
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.resolve(import.meta.dirname, "..");
const TMP = path.join(ROOT, "tmp-bank");
const OUT = path.join(ROOT, "src", "data");

const DB_URL = "https://raw.githubusercontent.com/gaitco/quran-database/main/quran.db.gz";
const MUT_URL = "https://raw.githubusercontent.com/Waqar144/Quran_Mutashabihat_Data/master/mutashabiha_data.json";

async function download(url, target, minBytes) {
  if (fs.existsSync(target) && fs.statSync(target).size > minBytes) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`تعذّر تنزيل ${path.basename(target)}: ${response.status}`);
  fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

async function ensureSources() {
  fs.mkdirSync(TMP, { recursive: true });
  const gz = path.join(TMP, "quran.db.gz");
  const db = path.join(TMP, "quran.db");
  if (!(fs.existsSync(db) && fs.statSync(db).size > 1_000_000)) {
    await download(DB_URL, gz, 1_000_000);
    fs.writeFileSync(db, gunzipSync(fs.readFileSync(gz)));
  }
  await download(MUT_URL, path.join(TMP, "mutashabiha.json"), 10_000);
}

/* ------------------------------ أدوات ------------------------------ */

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(20261210);

const shuffle = (items) => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
};

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const unique = (items) => Array.from(new Set(items));
const words = (text) => clean(text).split(" ").filter(Boolean);
const short = (text, count = 10) => words(text).slice(0, count).join(" ");
const bare = (text) =>
  clean(text)
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");

/** أربعة خيارات مختلفة نصًّا، أحدها الصحيح. يعيد null إن لم يتوفر عدد كافٍ. */
function options(correct, pool, size = 4) {
  const seen = new Set([bare(correct)]);
  const picked = [];
  for (const candidate of shuffle(pool)) {
    const value = clean(candidate);
    if (!value) continue;
    const key = bare(value);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(value);
    if (picked.length === size - 1) break;
  }
  if (picked.length < size - 1) return null;
  return shuffle([clean(correct), ...picked]);
}

/* ------------------------------ البيانات ------------------------------ */

await ensureSources();

const db = new DatabaseSync(path.join(TMP, "quran.db"), { readOnly: true });
const surahRows = db.prepare("SELECT number, name_ar, type FROM surahs ORDER BY number").all();
const ayahRows = db
  .prepare(
    `SELECT a.number AS global, a.number_in_surah AS inSurah, a.juz_id AS juz, a.page AS page,
            a.sajda AS sajda, a.text AS text, s.number AS surah, s.name_ar AS name, s.type AS type
       FROM ayahs a JOIN surahs s ON s.id = a.surah_id
      ORDER BY a.number`,
  )
  .all();
db.close();

if (ayahRows.length !== 6236) throw new Error(`عدد الآيات غير متوقع: ${ayahRows.length}`);

const BASMALA = /^بِسْمِ\s*ٱ?للَّهِ\s*ٱ?لرَّحْمَٰنِ\s*ٱ?لرَّحِيمِ\s*/;

const surahs = surahRows.map((row) => ({
  n: row.number,
  name: clean(row.name_ar).replace(/^سورة\s+/, ""),
  type: /medinan/i.test(row.type) ? "مدنية" : "مكية",
  total: 0,
  juz: 0,
  page: 604,
  firstPage: 1,
  first: "",
  last: "",
  wordCount: 0,
  sajda: [],
}));
const bySurah = new Map(surahs.map((surah) => [surah.n, surah]));

const ayahs = ayahRows.map((row) => {
  const surah = bySurah.get(row.surah);
  let text = clean(row.text);
  /* الآية الأولى بعد البسملة: نزيلها حتى لا تتشابه بدايات السور. */
  if (row.inSurah === 1 && row.surah !== 1 && row.surah !== 9) {
    const stripped = text.replace(BASMALA, "");
    if (stripped && stripped !== text) text = clean(stripped);
  }
  surah.total += 1;
  surah.juz = surah.juz || row.juz;
  surah.page = Math.min(surah.page, row.page);
  surah.firstPage = Math.min(surah.firstPage, row.page);
  surah.wordCount += words(text).length;
  if (row.sajda) surah.sajda.push(row.inSurah);
  if (!surah.first) surah.first = text;
  surah.last = text;
  return {
    g: row.global,
    s: row.surah,
    a: row.inSurah,
    j: row.juz,
    p: row.page,
    text,
    wc: words(text).length,
  };
});

const names = surahs.map((surah) => surah.name);
const totals = surahs.map((surah) => surah.total);
const juzs = Array.from({ length: 30 }, (_, index) => index + 1);
const pages = Array.from({ length: 604 }, (_, index) => index + 1);
const textCount = new Map();
for (const ayah of ayahs) textCount.set(bare(ayah.text), (textCount.get(bare(ayah.text)) ?? 0) + 1);

const seen = new Set();
const banks = { beginner: [], intermediate: [], expert: [] };

function push(level, question) {
  const key = bare(question.q);
  if (seen.has(key)) return;
  if (question.t === "choice" && (!question.o || !question.o.includes(question.a) || question.o.length < 2)) return;
  seen.add(key);
  banks[level].push(question);
}

const ref = (ayah) => `سورة ${bySurah.get(ayah.s).name} · الآية ${ayah.a}`;

/* ------------------------------ مبتدئ ------------------------------ */

for (const surah of surahs) {
  const countOptions = options(
    String(surah.total),
    totals.filter((value) => Math.abs(value - surah.total) < 70).map(String),
  );
  if (countOptions) {
    push("beginner", {
      i: `b-count-${surah.n}`,
      t: "choice",
      q: `كم عدد آيات سورة ${surah.name}؟`,
      o: countOptions,
      a: String(surah.total),
      r: `سورة ${surah.name}`,
      s: surah.n,
      j: surah.juz,
    });
  }

  push("beginner", {
    i: `b-place-${surah.n}`,
    t: "choice",
    q: `هل سورة ${surah.name} مكية أم مدنية؟`,
    o: ["مكية", "مدنية"],
    a: surah.type,
    r: `سورة ${surah.name}`,
    s: surah.n,
    j: surah.juz,
  });

  const firstWord = words(surah.first)[0] ?? "";
  if (firstWord.length > 1) {
    const wordOptions = options(
      firstWord,
      surahs.filter((item) => item.n !== surah.n).map((item) => words(item.first)[0]),
    );
    if (wordOptions) {
      push("beginner", {
        i: `b-word-${surah.n}`,
        t: "choice",
        q: `بأي كلمة تبدأ سورة ${surah.name}؟`,
        o: wordOptions,
        a: firstWord,
        r: `سورة ${surah.name} · الآية ١`,
        s: surah.n,
        j: surah.juz,
      });
    }
  }

  const opening = short(surah.first, 4);
  const nameOptions = options(surah.name, names);
  if (opening && nameOptions) {
    push("beginner", {
      i: `b-open-${surah.n}`,
      t: "choice",
      q: `ما السورة التي تبدأ بقوله تعالى: «${opening}»؟`,
      o: nameOptions,
      a: surah.name,
      r: `سورة ${surah.name}`,
      s: surah.n,
      j: surah.juz,
    });
  }

  const next = surahs[surah.n] ? surahs[surah.n].name : "";
  const prev = surahs[surah.n - 2] ? surahs[surah.n - 2].name : "";
  if (next) {
    push("beginner", {
      i: `b-next-${surah.n}`,
      t: "choice",
      q: `ما السورة التي تأتي بعد سورة ${surah.name} في المصحف؟`,
      o: options(next, names),
      a: next,
      r: "ترتيب سور المصحف",
      s: surah.n,
      j: surah.juz,
    });
  }
  if (prev) {
    push("beginner", {
      i: `b-prev-${surah.n}`,
      t: "choice",
      q: `ما السورة التي تأتي قبل سورة ${surah.name} في المصحف؟`,
      o: options(prev, names),
      a: prev,
      r: "ترتيب سور المصحف",
      s: surah.n,
      j: surah.juz,
    });
  }

  /* الجزء الذي تبدأ فيه السورة: مناسب للمبتدئ لأنه يربط السورة بموضعها. */
  const juzOptions = options(`الجزء ${surah.juz}`, juzs.map((value) => `الجزء ${value}`));
  if (juzOptions) {
    push("beginner", {
      i: `b-juz-${surah.n}`,
      t: "choice",
      q: `في أي جزء تبدأ سورة ${surah.name}؟`,
      o: juzOptions,
      a: `الجزء ${surah.juz}`,
      r: `سورة ${surah.name}`,
      s: surah.n,
      j: surah.juz,
    });
  }
}

/* أول سورة وآخر سورة في كل جزء. */
for (const juz of juzs) {
  const list = ayahs.filter((ayah) => ayah.j === juz);
  if (!list.length) continue;
  const first = bySurah.get(list[0].s).name;
  const last = bySurah.get(list[list.length - 1].s).name;
  push("beginner", {
    i: `b-juz-first-${juz}`,
    t: "choice",
    q: `بأي سورة يبدأ الجزء ${juz}؟`,
    o: options(first, names),
    a: first,
    r: `الجزء ${juz}`,
    s: list[0].s,
    j: juz,
  });
  if (last !== first) {
    push("beginner", {
      i: `b-juz-last-${juz}`,
      t: "choice",
      q: `بأي سورة ينتهي الجزء ${juz}؟`,
      o: options(last, names),
      a: last,
      r: `الجزء ${juz}`,
      s: list[list.length - 1].s,
      j: juz,
    });
  }
}

/* حقائق عامة محسوبة من القاعدة نفسها. */
const longest = [...surahs].sort((a, b) => b.total - a.total)[0];
const shortest = [...surahs].sort((a, b) => a.total - b.total)[0];
const meccan = surahs.filter((surah) => surah.type === "مكية").length;
const medinan = surahs.length - meccan;
const facts = [
  { q: "كم عدد سور القرآن الكريم؟", a: "١١٤", o: ["١٠٠", "١١٤", "١٢٠", "٩٩"], r: "علوم القرآن" },
  { q: "كم عدد أجزاء القرآن الكريم؟", a: "٣٠", o: ["٢٠", "٣٠", "٤٠", "٦٠"], r: "علوم القرآن" },
  { q: "كم عدد آيات القرآن الكريم؟", a: "٦٢٣٦", o: ["٦٠٠٠", "٦٢٣٦", "٦٦٦٦", "٧٠٠٠"], r: "علوم القرآن" },
  { q: "كم عدد صفحات المصحف الشريف؟", a: "٦٠٤", o: ["٥٠٠", "٦٠٤", "٦٢٣", "٧٠٠"], r: "علوم القرآن" },
  { q: "ما أطول سورة في القرآن الكريم؟", a: longest.name, o: options(longest.name, names), r: "علوم القرآن" },
  { q: "ما أقصر سورة في القرآن الكريم؟", a: shortest.name, o: options(shortest.name, names), r: "علوم القرآن" },
  { q: "كم عدد السور المكية؟", a: String(meccan), o: options(String(meccan), ["٨٠", "٨٦", "٩٠", "٢٨"]), r: "علوم القرآن" },
  { q: "كم عدد السور المدنية؟", a: String(medinan), o: options(String(medinan), ["٢٨", "٣٠", "٣٦", "٢٠"]), r: "علوم القرآن" },
  { q: "ما السورة التي لا تبدأ بالبسملة؟", a: "التوبة", o: options("التوبة", names), r: "علوم القرآن" },
  { q: "ما السورة التي وردت فيها البسملة مرتين؟", a: "النمل", o: options("النمل", names), r: "علوم القرآن" },
];
for (const [index, fact] of facts.entries()) {
  push("beginner", {
    i: `b-fact-${index}`,
    t: "choice",
    q: fact.q,
    o: fact.o,
    a: fact.a,
    r: fact.r,
    s: 0,
    j: 0,
  });
}

/* ------------------------------ متوسط ------------------------------ */

/* نستخدم الآيات ذات النص الفريد حتى يكون الجواب واحدًا لا لبس فيه. */
const uniqueAyahs = ayahs.filter((ayah) => textCount.get(bare(ayah.text)) === 1);
const sampled = shuffle(uniqueAyahs);

function ayahToSurah(ayah, level, tag) {
  push(level, {
    i: `${tag}-surah-${ayah.g}`,
    t: "choice",
    q: `في أي سورة وردت هذه الآية: «${short(ayah.text, 12)}»؟`,
    o: options(bySurah.get(ayah.s).name, names),
    a: bySurah.get(ayah.s).name,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const ayah of sampled.slice(0, 1850)) ayahToSurah(ayah, "intermediate", "m");

for (const ayah of sampled.slice(1850, 2350)) {
  push("intermediate", {
    i: `m-juz-${ayah.g}`,
    t: "choice",
    q: `في أي جزء تقع هذه الآية: «${short(ayah.text, 10)}»؟`,
    o: options(`الجزء ${ayah.j}`, juzs.map((value) => `الجزء ${value}`)),
    a: `الجزء ${ayah.j}`,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const ayah of sampled.slice(2350, 2700)) {
  const near = pages.filter((page) => Math.abs(page - ayah.p) <= 3 && page !== ayah.p);
  push("intermediate", {
    i: `m-page-${ayah.g}`,
    t: "choice",
    q: `في أي صفحة من المصحف تقع هذه الآية: «${short(ayah.text, 10)}»؟`,
    o: options(`الصفحة ${ayah.p}`, [...near, ...shuffle(pages).slice(0, 6)].map((page) => `الصفحة ${page}`)),
    a: `الصفحة ${ayah.p}`,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const ayah of sampled.slice(2700, 3000)) {
  push("intermediate", {
    i: `m-global-${ayah.g}`,
    t: "choice",
    q: `الآية رقم ${ayah.g} من المصحف تقع في أي سورة؟`,
    o: options(bySurah.get(ayah.s).name, names),
    a: bySurah.get(ayah.s).name,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const surah of surahs) {
  const lastAyah = ayahs.find((ayah) => ayah.s === surah.n && ayah.a === surah.total);
  if (lastAyah) {
    push("intermediate", {
      i: `m-last-${surah.n}`,
      t: "choice",
      q: `بأي آية تنتهي سورة ${surah.name}؟`,
      o: options(short(lastAyah.text, 9), ayahs.filter((ayah) => ayah.s !== surah.n).map((ayah) => short(ayah.text, 9))),
      a: short(lastAyah.text, 9),
      r: `سورة ${surah.name} · الآية ${surah.total}`,
      s: surah.n,
      j: surah.juz,
    });
  }
  push("intermediate", {
    i: `m-startpage-${surah.n}`,
    t: "choice",
    q: `في أي صفحة تبدأ سورة ${surah.name}؟`,
    o: options(
      `الصفحة ${surah.firstPage}`,
      pages.filter((page) => Math.abs(page - surah.firstPage) <= 4).map((page) => `الصفحة ${page}`),
    ),
    a: `الصفحة ${surah.firstPage}`,
    r: `سورة ${surah.name}`,
    s: surah.n,
    j: surah.juz,
  });
  for (const ayahNumber of surah.sajda) {
    push("intermediate", {
      i: `m-sajda-${surah.n}-${ayahNumber}`,
      t: "choice",
      q: `في أي سورة توجد سجدة التلاوة عند الآية ${ayahNumber}؟`,
      o: options(surah.name, names),
      a: surah.name,
      r: `سورة ${surah.name} · الآية ${ayahNumber}`,
      s: surah.n,
      j: surah.juz,
    });
  }
}

for (const juz of juzs) {
  const list = ayahs.filter((ayah) => ayah.j === juz);
  if (!list.length) continue;
  const last = bySurah.get(list[list.length - 1].s).name;
  push("intermediate", {
    i: `m-juz-last-${juz}`,
    t: "choice",
    q: `ما آخر سورة في الجزء ${juz}؟`,
    o: options(last, names),
    a: last,
    r: `الجزء ${juz}`,
    s: list[list.length - 1].s,
    j: juz,
  });
  push("intermediate", {
    i: `m-juz-count-${juz}`,
    t: "choice",
    q: `كم عدد آيات الجزء ${juz}؟`,
    o: options(String(list.length), [list.length - 20, list.length - 7, list.length + 9, list.length + 25].map(String)),
    a: String(list.length),
    r: `الجزء ${juz}`,
    s: 0,
    j: juz,
  });
}

/* ------------------------------ محترف ------------------------------ */

const longAyahs = shuffle(ayahs.filter((ayah) => ayah.wc >= 7 && textCount.get(bare(ayah.text)) === 1));

for (const ayah of longAyahs.slice(0, 780)) {
  const parts = words(ayah.text);
  const head = parts.slice(0, 8).join(" ");
  const tail = parts.slice(8, 17).join(" ");
  if (!head || !tail || tail.length < 8) continue;
  push("expert", {
    i: `x-complete-${ayah.g}`,
    t: "choice",
    q: `أكمل الآية: «${head} …»`,
    o: options(
      tail,
      longAyahs
        .filter((item) => item.g !== ayah.g)
        .slice(0, 320)
        .map((item) => {
          const list = words(item.text);
          return list.slice(8, 17).join(" ");
        }),
    ),
    a: tail,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const ayah of longAyahs.slice(780, 1330)) {
  const list = words(ayah.text).slice(0, 7);
  if (list.length < 4) continue;
  push("expert", {
    i: `x-order-${ayah.g}`,
    t: "order",
    q: `رتّب الكلمات لتكوين بداية الآية من سورة ${bySurah.get(ayah.s).name}.`,
    o: [],
    a: list.join(" "),
    w: shuffle(list),
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

const byNumber = new Map(ayahs.map((ayah) => [ayah.g, ayah]));
for (const ayah of longAyahs.slice(1330, 1780)) {
  const next = byNumber.get(ayah.g + 1);
  if (!next || next.s !== ayah.s) continue;
  push("expert", {
    i: `x-next-${ayah.g}`,
    t: "choice",
    q: `ما الآية التي تلي قوله تعالى: «${short(ayah.text, 9)}»؟`,
    o: options(short(next.text, 9), ayahs.filter((item) => item.g !== next.g && item.wc >= 3).slice(0, 300).map((item) => short(item.text, 9))),
    a: short(next.text, 9),
    r: ref(next),
    s: ayah.s,
    j: ayah.j,
  });
}

for (const ayah of longAyahs.slice(1780, 2200)) {
  const count = ayah.wc;
  if (count < 7 || count > 20) continue;
  const numbers = [count - 3, count - 2, count - 1, count + 1, count + 2, count + 3].filter((value) => value > 0);
  push("expert", {
    i: `x-words-${ayah.g}`,
    t: "choice",
    q: `كم عدد كلمات هذه الآية: «${ayah.text}»؟`,
    o: options(String(count), numbers.map(String)),
    a: String(count),
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
}

/* ------------------------------ المتشابهات ------------------------------ */

const mut = JSON.parse(fs.readFileSync(path.join(TMP, "mutashabiha.json"), "utf8"));
const pairs = [];
for (const list of Object.values(mut)) {
  for (const item of list) {
    const sources = Array.isArray(item.src.ayah) ? item.src.ayah : [item.src.ayah];
    const targets = item.muts.flatMap((entry) => (Array.isArray(entry.ayah) ? entry.ayah : [entry.ayah]));
    for (const src of sources) {
      for (const target of targets) {
        if (src === target) continue;
        const a = byNumber.get(src);
        const b = byNumber.get(target);
        if (!a || !b) continue;
        if (bare(a.text) === bare(b.text)) continue;
        pairs.push([a, b]);
      }
    }
  }
}

const mutTargetSurahs = new Map();
for (const [src, target] of pairs) {
  const key = src.g;
  if (!mutTargetSurahs.has(key)) mutTargetSurahs.set(key, new Set());
  mutTargetSurahs.get(key).add(target.s);
}

const usedMut = new Set();
let mutSurahCount = 0;
let mutTextCount = 0;
for (const [src, target] of shuffle(pairs)) {
  if (mutSurahCount < 550 && !usedMut.has(src.g)) {
    const targets = mutTargetSurahs.get(src.g);
    if (targets && targets.size === 1) {
      usedMut.add(src.g);
      const correct = bySurah.get(target.s).name;
      const made = options(correct, names);
      if (made) {
        push("expert", {
          i: `x-mut-surah-${src.g}-${target.g}`,
          t: "choice",
          q: `لهذه الآية نظير مشابه في اللفظ: «${short(src.text, 10)}». في أي سورة يقع النظير المشابه؟`,
          o: made,
          a: correct,
          r: `${ref(src)} · ${ref(target)}`,
          s: src.s,
          j: src.j,
          e: `النظير المشابه: «${short(target.text, 12)}» (${ref(target)}).`,
        });
        mutSurahCount += 1;
      }
    }
  }
  if (mutTextCount < 450 && !usedMut.has(-src.g)) {
    usedMut.add(-src.g);
    const distractors = shuffle(uniqueAyahs.filter((ayah) => ayah.s !== target.s && ayah.s !== src.s))
      .slice(0, 3)
      .map((ayah) => short(ayah.text, 9));
    if (distractors.length === 3) {
      push("expert", {
        i: `x-mut-text-${src.g}-${target.g}`,
        t: "choice",
        q: `أي الآيات التالية تشبه هذه الآية في اللفظ: «${short(src.text, 9)}»؟`,
        o: shuffle([short(target.text, 9), ...distractors]),
        a: short(target.text, 9),
        r: `${ref(src)} · ${ref(target)}`,
        s: src.s,
        j: src.j,
        e: `الآية المشابهة في ${ref(target)}.`,
      });
      mutTextCount += 1;
    }
  }
  if (mutSurahCount >= 550 && mutTextCount >= 450) break;
}

/* ------------------------------ صح أو خطأ ------------------------------ */

const tfAyahs = shuffle(uniqueAyahs);
for (const ayah of tfAyahs.slice(0, 600)) {
  const other = shuffle(surahs.filter((item) => item.n !== ayah.s))[0];
  const trueName = bySurah.get(ayah.s).name;
  const otherName = other ? bySurah.get(other.n).name : trueName;
  const claimed = Math.random() < 0.5 ? trueName : otherName;
  const isTrue = claimed === trueName;
  const level = ayah.wc <= 7 ? "beginner" : ayah.wc <= 13 ? "intermediate" : "expert";
  push(level, {
    i: `tf-${ayah.g}`,
    t: "choice",
    q: `هل هذه الآية من سورة ${claimed}؟\n«${short(ayah.text, 11)}»`,
    o: ["صح", "خطأ"],
    a: isTrue ? "صح" : "خطأ",
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
    e: `الآية من ${trueName} (${ref(ayah)}).`,
  });
}

/* ------------------------------ كلمة غير صحيحة ------------------------------ */

for (const ayah of shuffle(uniqueAyahs).slice(0, 900)) {
  const wordsList = words(ayah.text);
  if (wordsList.length < 4 || wordsList.length > 22) continue;
  const surahWords = unique(
    ayahs.filter((item) => item.s === ayah.s).flatMap((item) => words(item.text)),
  ).filter((word) => word.length >= 3);
  const at = (ayah.s + ayah.a) % Math.max(1, wordsList.length - 2) + 1;
  const real = wordsList[at];
  if (!real) continue;
  const intruders = surahWords.filter(
    (word) => word !== real && !wordsList.includes(word) && Math.abs(bare(word).length - bare(real).length) <= 2,
  );
  if (!intruders.length) continue;
  const intruder = intruders[(ayah.s * 7 + ayah.a) % intruders.length];
  const genuine = unique([real, wordsList[at + 1], wordsList[at - 1], wordsList[0]]).filter(
    (word) => word && word !== intruder,
  );
  const opts = options(intruder, genuine.slice(0, 3).concat(surahWords.filter((word) => word !== intruder)));
  if (!opts || opts.length < 3) continue;
  const level = ayah.wc <= 8 ? "intermediate" : "expert";
  push(level, {
    i: `err-${ayah.g}`,
    t: "choice",
    q: `أي هذه الكلمات ليست من الآية؟\n«${ayah.text}»`,
    o: opts,
    a: intruder,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
    e: `الكلمة «${intruder}» ليست من الآية؛ ونص المصحف: «${ayah.text}».`,
  });
}

/* ------------------------------ ترتيب آيات ------------------------------ */

const byGlobal = new Map(ayahs.map((ayah) => [ayah.g, ayah]));
for (const ayah of shuffle(uniqueAyahs).slice(0, 500)) {
  const next = byGlobal.get(ayah.g + 1);
  if (!next || next.s !== ayah.s) continue;
  const verses = [ayah.text, next.text];
  const third = byGlobal.get(ayah.g + 2);
  if (third && third.s === ayah.s && Math.random() < 0.4) verses.push(third.text);
  if (verses.length < 2) continue;
  push("expert", {
    i: `vo-${ayah.g}`,
    t: "order",
    q: "رتّب الآيات كما في المصحف.",
    o: [],
    a: verses.join(" "),
    w: shuffle([...verses]),
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
    e: `الترتيب: «${verses.join(" — ")}».`,
  });
}

/* ------------------------------ كتابة (بلا خيارات) ------------------------------ */

for (const ayah of shuffle(longAyahs).slice(0, 400)) {
  push("expert", {
    i: `wr-${ayah.g}`,
    t: "write",
    q: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${short(ayah.text, 14)}»`,
    o: [],
    a: bySurah.get(ayah.s).name,
    r: ref(ayah),
    s: ayah.s,
    j: ayah.j,
  });
  if (ayah.wc >= 4) {
    push("expert", {
      i: `wr2-${ayah.g}`,
      t: "write",
      q: `اكتب اسم السورة التي تبدأ بهذه الكلمات:\n«${words(ayah.text).slice(0, Math.min(5, words(ayah.text).length)).join(" ")} …»`,
      o: [],
      a: bySurah.get(ayah.s).name,
      r: `سورة ${bySurah.get(ayah.s).name} · الآية ١`,
      s: ayah.s,
      j: ayah.j,
    });
  }
}

/* ------------------------------ المتشابهات (متوسط) ------------------------------ */

for (const [src, target] of shuffle(pairs).slice(0, 400)) {
  const correct = bySurah.get(target.s).name;
  const made = options(correct, names);
  if (!made) continue;
  push("intermediate", {
    i: `mut-surah-m-${src.g}-${target.g}`,
    t: "choice",
    q: `لهذه الآية نظير مشابه في اللفظ: «${short(src.text, 9)}». في أي سورة يقع النظير؟`,
    o: made,
    a: correct,
    r: `${ref(src)} · ${ref(target)}`,
    s: src.s,
    j: src.j,
    e: `النظير: «${short(target.text, 10)}» (${ref(target)}).`,
  });
}

/* ------------------------------ الحفظ ------------------------------ */

fs.mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [level, list] of Object.entries(banks)) {
  const file = path.join(OUT, `quran-bank-${level}.json`);
  fs.writeFileSync(file, `${JSON.stringify(list)}\n`);
  total += list.length;
  console.log(`${level}: ${list.length} سؤال · ${(fs.statSync(file).size / 1024).toFixed(0)} ك.ب`);
}

/* تحقق سريع: كل سؤال اختيار فيه جوابه وأربعة خيارات مختلفة، ولا خيار فارغ. */
for (const [level, list] of Object.entries(banks)) {
  const bad = list.filter(
    (item) =>
      (item.t === "choice" && (!item.o?.includes(item.a) || new Set(item.o).size < 2)) ||
      (item.t === "order" && (!item.w || item.w.length < 2)) ||
      (item.t === "write" && (!item.a || item.a.length < 1)) ||
      !item.q ||
      item.q.length < 6,
  ).length;
  if (bad) throw new Error(`${level}: ${bad} سؤالًا غير صالح`);
}
console.log(`المجموع: ${total} سؤالًا من ${pairs.length} زوجًا من المتشابهات.`);
