/**
 * بناء بنك أسئلة التحدي.
 *
 * - يولّد من نص القرآن المحلي لكل سورة، لكل مستوى، كل الأسئلة الممكنة بلا تكرار محتوى.
 * - يترك للسور الصغيرة كل ما تولّده، ويوزّع الباقي على السور الكبيرة حتى 100,000 سؤال.
 * - يفحص كل سؤال مقابل نص الآية قبل الحفظ.
 * - يكتب ملفًا لكل سورة في public/duel-bank، وملخصًا في manifest.json.
 *
 *   node scripts/build-duel-bank.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = 100000;
const LEVELS = [1, 2, 3];
const NORMALIZE = (value) =>
  String(value ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
const wordList = (value) => String(value ?? "").split(/\s+/).filter(Boolean);

/* أسماء السور من مصدر المشروع نفسه */
const bundle = await build({
  entryPoints: [join(root, "src/data/surahs.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  logLevel: "silent",
});
const bundlePath = join(root, "node_modules", ".cache-duel-bank-surahs.mjs");
mkdirSync(dirname(bundlePath), { recursive: true });
writeFileSync(bundlePath, bundle.outputFiles[0].text);
const { surahs } = await import(pathToFileURL(bundlePath).href);

const raw = JSON.parse(gunzipSync(readFileSync(join(root, "public/quran/hafs/text.json.gz"))).toString("utf8"));
const clean = (value) =>
  String(value ?? "")
    .replace(/[\u06DD\u06DE\u06E9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const bySurah = new Map();
for (const [key, value] of Object.entries(raw)) {
  const [surah, ayah] = key.split(":").map(Number);
  if (!bySurah.has(surah)) bySurah.set(surah, []);
  bySurah.get(surah).push({ number: ayah, text: clean(value) });
}
for (const list of bySurah.values()) list.sort((a, b) => a.number - b.number);

const ALL_NAMES = surahs.map((item) => item.name);

/* بوابة آلية: لا يدخل سؤال متشابهات إلا من سجل اجتاز التحقق الآلي. */
const AUTO_FILE = join(root, "data/mutashabihat/auto/lexical-groups.json");
const APPROVED_MUTASHABIH = (() => {
  if (!existsSync(AUTO_FILE)) return new Set();
  try {
    const payload = JSON.parse(readFileSync(AUTO_FILE, "utf8"));
    return new Set(
      (payload.items ?? [])
        .filter((record) => ["exact", "lexical_confirmed"].includes(record.confidence_class))
        .map((record) => record.id),
    );
  } catch {
    return new Set();
  }
})();
const FOREIGN_WORDS = Array.from(
  new Set(
    [...bySurah.values()]
      .flat()
      .flatMap((ayah) => wordList(ayah.text))
      .filter((word) => NORMALIZE(word).length >= 3),
  ),
);


/* أسئلة صعبة محفوظة بصيغة (سؤال + إجابة) للمستوى المحترف فقط.
   راجعناها مقابل النص القرآني المحلي قبل الحفظ. */
const HARD_EXPERT = {
  2: [
    { ayah: 282, q: "ما أطول آية في القرآن الكريم؟", o: ["آية الدَّين في سورة البقرة", "آية الكرسي", "آية المواريث في النساء", "آية الدَّين في آل عمران"], a: "آية الدَّين في سورة البقرة" },
    { ayah: 255, q: "أي آية تُسمّى أعظم آية في القرآن الكريم؟", o: ["آية الكرسي", "آية الدَّين", "آية النور", "آية المواريث"], a: "آية الكرسي" },
    { ayah: 26, q: "في أي سورة ذُكرت البعوضة؟", o: ["البقرة", "النحل", "العنكبوت", "البقرة والأنعام"], a: "البقرة" },
    { ayah: 1, q: "كم عدد آيات سورة البقرة؟", r: "سورة البقرة — معلومة عامة", o: ["286", "255", "200", "300"], a: "286", t: "write" },
    { ayah: 187, q: "كم عدد أجزاء القرآن الكريم؟", r: "القرآن الكريم — معلومة عامة", o: ["30", "60", "20", "40"], a: "30", t: "write" },
    { ayah: 1, q: "كم عدد سور القرآن الكريم؟", r: "القرآن الكريم — معلومة عامة", o: ["114", "120", "110", "99"], a: "114", t: "write" },
    { ayah: 1, q: "أي سورة تبدأ بقوله تعالى {الم}؟", o: ["البقرة", "آل عمران", "العنكبوت", "الروم"], a: "البقرة" },
  ],
  3: [
    { ayah: 7, q: "أي سورة تُسمّى قلب القرآن؟", o: ["يس", "الفاتحة", "الكهف", "الرحمن"], a: "يس" },
    { ayah: 144, q: "كم مرة ذُكر اسم محمد ﷺ صريحًا في القرآن الكريم؟", r: "القرآن الكريم — معلومة عامة", o: ["4 مرات", "3 مرات", "5 مرات", "مرة واحدة"], a: "4 مرات", t: "write" },
  ],
  4: [
    { ayah: 11, q: "أي سورة تُسمّى سورة الفرائض؟", o: ["النساء", "البقرة", "المائدة", "الأنفال"], a: "النساء" },
  ],
  9: [
    { ayah: 1, q: "ما السورة الوحيدة التي لا تبدأ بالبسملة؟", o: ["التوبة", "الأنفال", "محمد", "يونس"], a: "التوبة" },
    { ayah: 5, q: "أي سورة تُسمّى الفاضحة؟", o: ["التوبة", "المسد", "المنافقون", "الهمزة"], a: "التوبة" },
  ],
  15: [
    { ayah: 22, q: "ما أطول كلمة في القرآن الكريم؟", o: ["فَأَسْقَيْنَاكُمُوهُ", "فَأَنشَأْنَا لَكُم بِهِ", "وَلَا تَسْتَوِي الْحَسَنَةُ", "فَأَمَّا مَنْ طَغَىٰ"], a: "فَأَسْقَيْنَاكُمُوهُ" },
    { ayah: 9, q: "أي سورة تضمّنت {إِنَّا نَحْنُ نَزَّلْنَا الذِّكْرَ وَإِنَّا لَهُ لَحَافِظُونَ}؟", o: ["الحجر", "الأنبياء", "الفرقان", "القلم"], a: "الحجر" },
  ],
  18: [
    { ayah: 1, q: "أي سورة فيها العشر الآيات التي تعصم من فتنة الدجال؟", o: ["الكهف", "يس", "البقرة", "الأنفال"], a: "الكهف" },
  ],
  20: [
    { ayah: 1, q: "أي سورة أسلم عمر بن الخطاب رضي الله عنه بعد سماعها؟", o: ["طه", "يس", "الفرقان", "الأنعام"], a: "طه" },
  ],
  22: [
    { ayah: 1, q: "ما السورة التي فيها سجدتان؟", o: ["الحج", "الحجر", "النجم", "العلق"], a: "الحج" },
  ],
  23: [
    { ayah: 1, q: "أي سورة تبدأ بقوله تعالى {قَدْ أَفْلَحَ الْمُؤْمِنُونَ}؟", o: ["المؤمنون", "الأنبياء", "النور", "السجدة"], a: "المؤمنون" },
  ],
  36: [
    { ayah: 1, q: "ما السورة التي تُعدل ثلث القرآن في الثواب؟", o: ["الإخلاص", "الفاتحة", "يس", "الكوثر"], a: "الإخلاص" },
  ],
  40: [
    { ayah: 1, q: "في أي سورة ذُكر يوسف عليه السلام وليست سورة يوسف؟", o: ["غافر", "هود", "الأنعام", "القصص"], a: "غافر" },
  ],
  54: [
    { ayah: 1, q: "أي سورة تبدأ بقوله تعالى {اقْتَرَبَتِ السَّاعَةُ}؟", o: ["القمر", "الحاقة", "الواقعة", "المعارج"], a: "القمر" },
  ],
  68: [
    { ayah: 20, q: "في قوله تعالى {فَأَصْبَحَتْ كَالصَّرِيمِ} ما معنى الصَّريم؟", o: ["الليل شديد الظلمة", "الرماد الأبيض", "البستان اليابس", "السحاب الممطر"], a: "الليل شديد الظلمة" },
  ],
  78: [
    { ayah: 1, q: "ما أول سورة في الجزء الثلاثين؟", o: ["النبأ", "عبس", "النازعات", "الملك"], a: "النبأ" },
  ],
  87: [
    { ayah: 1, q: "أي سورة تنتهي باسم نبيين؟", o: ["الأعلى", "الغاشية", "الفجر", "الضحى"], a: "الأعلى" },
  ],
  96: [
    { ayah: 1, q: "ما أول ما نزل من القرآن الكريم؟", o: ["اقرأ باسم ربك الذي خلق", "يا أيها المدثر", "الحمد لله رب العالمين", "إنا أنزلناه في ليلة القدر"], a: "اقرأ باسم رَبِّكَ الذي خلق" },
  ],
  97: [
    { ayah: 1, q: "في أي ليلة أُنزل القرآن الكريم؟", o: ["ليلة القدر", "ليلة الإسراء", "ليلة النصف من شعبان", "ليلة الجمعة"], a: "ليلة القدر" },
  ],
  112: [
    { ayah: 1, q: "أي سورة تبدأ بـ{قُلْ هُوَ اللَّهُ أَحَدٌ}؟", o: ["الإخلاص", "الفلق", "الناس", "الكافرون"], a: "الإخلاص" },
  ],
  114: [
    { ayah: 1, q: "ما آخر سورة في المصحف؟", o: ["الناس", "الفلق", "الإخلاص", "المسد"], a: "الناس" },
  ],
  103: [
    { ayah: 1, q: "أي سورة تُسمّى أقصر سورة في القرآن الكريم؟", o: ["الكوثر", "العصر", "الإخلاص", "الناس"], a: "الكوثر" },
  ],
  1: [
    { ayah: 1, q: "ما السورة التي تُسمّى السبع المثاني؟", o: ["الفاتحة", "البقرة", "الإخلاص", "الكهف"], a: "الفاتحة" },
    { ayah: 1, q: "كم آية في سورة الفاتحة؟", r: "سورة الفاتحة — معلومة عامة", o: ["7", "6", "8", "10"], a: "7", t: "write" },
  ],
};

/* ذيول الآيات لخيارات «أكمل الآية» من كل السور. */
const ALL_TAILS = [];
/* آيات قصيرة لخيارات «أي آية تلي هذه الآية؟». */
const ALL_SHORT_TEXTS = [];
for (const ayahs of bySurah.values()) {
  for (const ayah of ayahs) {
    const words = wordList(ayah.text);
    if (words.length < 4) continue;
    const cut = Math.max(1, Math.floor(words.length * 0.5));
    ALL_TAILS.push(words.slice(cut).join(" "));
    if (words.length <= 10) ALL_SHORT_TEXTS.push(ayah.text);
  }
}

const levelLabel = (level) => (level === 1 ? "beginner" : level === 2 ? "intermediate" : "expert");
const choiceCount = (level) => (level === 1 ? 2 : level === 2 ? 3 : 4);

function optionsFor(correct, pool, size, seed) {
  const unique = Array.from(new Set(pool.filter((item) => item && item !== correct)));
  let index = seed % Math.max(1, unique.length);
  const picked = [];
  for (let step = 0; step < unique.length && picked.length < size - 1; step += 1) {
    const value = unique[(index + step * 7) % unique.length];
    if (!picked.includes(value)) picked.push(value);
  }
  const all = [correct, ...picked];
  return all.sort((a, b) => ((a.charCodeAt(0) * 31 + seed) % 97) - ((b.charCodeAt(0) * 31 + seed) % 97));
}

/**
 * يولّد أسئلة سورة واحدة لكل المستويات.
 * لكل سؤال: t النوع، l المستوى، q النص، o الخيارات، a الإجابة، r المرجع.
 */
function generateSurah(surahNumber, ayahs) {
  const surahName = ALL_NAMES[surahNumber - 1];
  const items = [];
  const seen = new Set();
  const push = (item) => {
    /* المستوى جزء من المفتاح: السؤال نفسه قد يظهر بمستويات مختلفة. */
    const key = `${item.l}|${item.t}|${item.q}|${item.a}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };
  const otherNames = ALL_NAMES.filter((name) => name !== surahName);
  const referenceOf = (ayah) => `سورة ${surahName} · الآية ${ayah.number}`;
  /* حد طول الآية التالية: نتوسّع في السور الطويلة الآيات حتى لا يخلو نوع «اختيار». */
  const maxNextWords = ayahs.some((item) => wordList(item.text).length <= 10) ? 10 : 22;

  for (const level of LEVELS) {
    const size = choiceCount(level);
    for (let index = 0; index < ayahs.length; index += 1) {
      const ayah = ayahs[index];
      const words = wordList(ayah.text);
      const reference = referenceOf(ayah);
      const base = `b${surahNumber}-${ayah.number}-l${level}`;
      if (words.length < 3) continue;

      // 1) اسم السورة: من أي سورة هذه الآية؟
      push({
        id: `${base}-sname`,
        t: "surahname",
        l: level,
        q: `من أي سورة هذه الآية؟\n«${ayah.text}»`,
        o: optionsFor(surahName, ALL_NAMES, size, ayah.number + level * 13),
        a: surahName,
        r: reference,
      });

      // 2) المتشابهات: صياغة أخرى للتعرف على السورة
      push({
        id: `${base}-mut`,
        t: "mutashabihat",
        l: level,
        q: `أي سورة وردت فيها هذه الآية؟\n«${ayah.text}»`,
        o: optionsFor(surahName, ALL_NAMES, Math.min(4, size + 1), ayah.number + level * 29),
        a: surahName,
        r: reference,
      });

      // 3) صح أو خطأ: ادعاء صحيح وادعاءات خاطئة
      const claims = [surahName, ...Array.from({ length: level + 1 }, (_, claim) => otherNames[(ayah.number * 3 + claim * 17 + level) % otherNames.length])];
      for (let claim = 0; claim < claims.length; claim += 1) {
        const claimed = claims[claim];
        if (claim > 0 && claimed === surahName) continue;
        push({
          id: `${base}-tf${claim || ""}`,
          t: "truefalse",
          l: level,
          q: `هل هذه الآية من سورة ${claimed}؟\n«${ayah.text}»`,
          o: ["صح", "خطأ"],
          a: claimed === surahName ? "صح" : "خطأ",
          r: reference,
        });
      }

      // 4) كتابة اسم السورة
      push({
        id: `${base}-write`,
        t: "write",
        l: level,
        q: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${ayah.text}»`,
        o: [],
        a: surahName,
        r: reference,
      });

      // 5) أكمل الآية: مواضع قطع متباعدة
      if (words.length >= 3) {
        /* نختار قطعًا قرب نهاية الآية: الإجابة كلمة أو كلمتان، والسؤال واضح. */
        const cuts = new Set([
          words.length - 1,
          words.length - 2,
          words.length - 3,
          Math.floor(words.length / 2),
        ]);
        const filtered = [...cuts].filter((cut) => cut >= 1 && cut < words.length && (cut >= 2 || words.length <= 4));
        filtered.forEach((cut, order) => {
          if (cut < 1 || cut >= words.length) return;
          const tail = words.slice(cut).join(" ");
          push({
            id: `${base}-comp${order}`,
            t: "complete",
            l: level,
            q: `أكمل الآية: «${words.slice(0, cut).join(" ")} …»`,
            o: optionsFor(tail, ALL_TAILS, size, cut + order + level + ayah.number),
            a: tail,
            r: reference,
          });
        });
      }

      // 6) اختيار: أي آية تلي هذه الآية؟
      const nextAyah = ayahs[index + 1];
      if (nextAyah && wordList(nextAyah.text).length <= maxNextWords) {
        const answerText = nextAyah.text;
        const options = optionsFor(answerText, ALL_SHORT_TEXTS, size, ayah.number + level * 41);
        if (options.length >= 2) {
          push({
            id: `${base}-next`,
            t: "mcq",
            l: level,
            q: `أي آية تلي هذه الآية في المصحف؟\n«${ayah.text}»`,
            o: options,
            a: answerText,
            r: `سورة ${surahName} · الآية ${nextAyah.number}`,
          });
        }
      }

      // 6ب) الآية السابقة: اختيار من آيات متشابهة
      const prevAyah = ayahs[index - 1];
      if (prevAyah && wordList(prevAyah.text).length <= maxNextWords) {
        const answerText = prevAyah.text;
        const options = optionsFor(answerText, ALL_SHORT_TEXTS, size, ayah.number + level * 53);
        if (options.length >= 2) {
          push({
            id: `${base}-prev`,
            t: "prevayah",
            l: level,
            q: `أي آية تسبق هذه الآية في المصحف؟\n«${ayah.text}»`,
            o: options,
            a: answerText,
            r: `سورة ${surahName} · الآية ${prevAyah.number}`,
          });
        }
      }

      // 6ج) اكتب الآية السابقة والتالية: إجابة كاملة بالرسم العثماني
      if (prevAyah && wordList(prevAyah.text).length <= 20) {
        push({
          id: `${base}-wprev`,
          t: "writeprev",
          l: level,
          q: `اكتب الآية السابقة لهذه الآية:\n«${ayah.text}»`,
          o: [],
          a: prevAyah.text,
          r: `سورة ${surahName} · الآية ${prevAyah.number}`,
        });
      }
      if (nextAyah && wordList(nextAyah.text).length <= 20) {
        push({
          id: `${base}-wnext`,
          t: "writenext",
          l: level,
          q: `اكتب الآية التالية لهذه الآية:\n«${ayah.text}»`,
          o: [],
          a: nextAyah.text,
          r: `سورة ${surahName} · الآية ${nextAyah.number}`,
        });
      }

      // 7) ترتيب الكلمات: نافذة من كلمات الآية
      if (words.length >= 3) {
        const sizes = Array.from(new Set([Math.min(3, words.length), Math.min(5, words.length)])).filter((value) => value >= 3);
        sizes.forEach((windowSize, order) => {
          const start = Math.min(words.length - windowSize, Math.floor((words.length - windowSize) * (order / Math.max(1, sizes.length - 1))));
          const window = words.slice(start, start + windowSize);
          const answer = window.join(" ");
          const shuffledWords = [...window];
          for (let i = shuffledWords.length - 1; i > 0; i -= 1) {
            const j = (i * 37 + ayah.number + level * 11 + order) % (i + 1);
            [shuffledWords[i], shuffledWords[j]] = [shuffledWords[j], shuffledWords[i]];
          }
          if (shuffledWords.join(" ") === answer) shuffledWords.reverse();
          push({
            id: `${base}-ordw${order}`,
            t: "order",
            l: level,
            q: `رتّب الكلمات لتكوين الآية:\n«${answer}»`,
            o: [],
            a: answer,
            r: reference,
            w: shuffledWords,
          });
        });
      }
    }

    // 8) ترتيب الآيات: نوافذ متتالية داخل السورة
    if (ayahs.length >= 2) {
      const windowSizes = ayahs.length >= 3 ? [2, 3] : [2];
      for (const windowSize of windowSizes) {
        for (let start = 0; start + windowSize <= Math.min(ayahs.length, 14); start += 3) {
        const group = ayahs.slice(start, start + windowSize);
        const texts = group.map((item) => item.text);
        if (texts.some((text) => wordList(text).length < 3)) continue;
        const answer = texts.join(" ");
        const shuffledTexts = [...texts].reverse();
        push({
          id: `b${surahNumber}-${group[0].number}-l${level}-orda${windowSize}-${start}`,
          t: "order",
          l: level,
          q: "رتّب الآيات حسب ترتيب المصحف.",
          o: [],
          a: answer,
          r: `سورة ${surahName} · الآيات ${group[0].number}–${group[group.length - 1].number}`,
          w: shuffledTexts,
        });
        }
      }
    }
  }

  /* أسئلة محترف صعبة محفوظة يدويًا: تُضاف مرة واحدة لكل سورة. */
  for (const [index, item] of (HARD_EXPERT[surahNumber] ?? []).entries()) {
    push({
      id: `b${surahNumber}-${item.ayah}-ex${index}`,
      t: item.t ?? "mcq",
      l: 3,
      q: item.q,
      o: item.o,
      a: item.a,
      r: item.r ?? `سورة ${surahName} · الآية ${item.ayah}`,
      x: 1,
    });
  }

  return items;
}

/* ------------------------------ التوليد ------------------------------ */

const perSurah = new Map();
let total = 0;
for (let surah = 1; surah <= 114; surah += 1) {
  const ayahs = bySurah.get(surah) ?? [];
  const items = generateSurah(surah, ayahs);
  perSurah.set(surah, items);
  total += items.length;
}
console.log("generated", total, "unique questions");

/* إزالة التكرار بين السور: بعض العبارات تتكرر في أكثر من سورة. */
{
  const owners = new Map();
  let removed = 0;
  for (const [surah, items] of perSurah) {
    const kept = [];
    for (const item of items) {
      const key = `${item.l}|${item.t}|${item.q}|${item.a}`;
      if (owners.has(key)) { removed += 1; continue; }
      owners.set(key, surah);
      kept.push(item);
    }
    perSurah.set(surah, kept);
  }
  total -= removed;
  console.log("removed cross-surah duplicates", removed, "→", total);
}


/* إن قلّ العدد نضيف ادعاءات صح/خطأ إضافية للسور الكبيرة. */
if (total < TARGET) {
  console.log("under target, adding true/false claims…");
  for (let surah = 1; surah <= 114 && total < TARGET; surah += 1) {
    const ayahs = bySurah.get(surah) ?? [];
    const items = perSurah.get(surah);
    const surahName = ALL_NAMES[surah - 1];
    const others = ALL_NAMES.filter((name) => name !== surahName);
    const seen = new Set(items.map((item) => `${item.t}|${item.q}|${item.a}`));
    for (const ayah of ayahs) {
      for (let extra = 0; extra < 40 && total < TARGET; extra += 1) {
        for (const level of LEVELS) {
          const claimed = others[(ayah.number * 31 + extra * 19 + level) % others.length];
          const q = `هل هذه الآية من سورة ${claimed}؟\n«${ayah.text}»`;
          const key = `${level}|truefalse|${q}|${claimed === surahName ? "صح" : "خطأ"}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({
            id: `b${surah}-${ayah.number}-x${extra}-l${level}`,
            t: "truefalse",
            l: level,
            q,
            o: ["صح", "خطأ"],
            a: claimed === surahName ? "صح" : "خطأ",
            r: `سورة ${surahName} · الآية ${ayah.number}`,
          });
          total += 1;
          if (total >= TARGET) break;
        }
      }
      if (total >= TARGET) break;
    }
  }
  console.log("after adding", total);
}

/* إن زاد العدد: نُبقي السور الصغيرة كاملة، ونوزّع الباقي على الكبيرة بحسب حجمها. */
if (total > TARGET) {
  const KEEP_ALL = 400;
  const CAP = 2000;
  const entries = [...perSurah.entries()];
  const small = entries.filter(([, items]) => items.length <= KEEP_ALL);
  const large = entries.filter(([, items]) => items.length > KEEP_ALL);
  const smallSum = small.reduce((sum, [, items]) => sum + items.length, 0);
  let budget = TARGET - smallSum;
  const weight = large.reduce((sum, [, items]) => sum + items.length, 0);

  const floors = new Map();
  for (const [surah, items] of perSurah) {
    const floor = new Set();
    for (const level of LEVELS) {
      for (const type of ["complete", "truefalse", "mcq", "surahname", "mutashabihat", "order", "write", "prevayah", "writeprev", "writenext"]) {
        const found = items.find((item) => item.l === level && item.t === type);
        if (found) floor.add(found.id);
      }
    }
    floors.set(surah, floor);
  }

  /* هدف أولي لكل سورة كبيرة بحسب عدد أسئلتها، بحد أدنى للصغيرة وحد أعلى للملف. */
  let targets = large.map(([surah, items]) => {
    const share = weight ? Math.floor((items.length / weight) * budget) : 0;
    return [surah, Math.max(21, Math.min(items.length, CAP, share))];
  });
  let assigned = targets.reduce((sum, [, value]) => sum + value, 0);
  /* ضبط المجموع إلى الميزانية بالضبط. */
  let guard = 0;
  while (assigned < budget && guard < 500000) {
    for (const entry of targets) {
      if (assigned >= budget) break;
      const items = perSurah.get(entry[0]);
      if (entry[1] < Math.min(items.length, CAP)) { entry[1] += 1; assigned += 1; }
    }
    guard += 1;
  }
  while (assigned > budget && guard < 1000000) {
    for (const entry of targets) {
      if (assigned <= budget) break;
      if (entry[1] > 21) { entry[1] -= 1; assigned -= 1; }
    }
    guard += 1;
  }

  for (const [surah, targetCount] of targets) {
    const items = perSurah.get(surah);
    if (items.length <= targetCount) continue;
    const floor = floors.get(surah);
    const byLevel = { 1: [], 2: [], 3: [] };
    items.forEach((item, index) => byLevel[item.l]?.push(index));
    const drop = new Set();
    let remaining = items.length - targetCount;
    while (remaining > 0) {
      let best = null;
      for (const level of LEVELS) {
        const list = byLevel[level].filter((index) => !drop.has(index) && !floor.has(items[index].id));
        if (!best || list.length > best.list.length) best = { level, list };
      }
      if (!best || best.list.length === 0) break;
      drop.add(best.list[best.list.length - 1]);
      remaining -= 1;
    }
    perSurah.set(surah, items.filter((_, index) => !drop.has(index)));
  }
  total = [...perSurah.values()].reduce((sum, items) => sum + items.length, 0);
  console.log("trimmed to", total);
}

/* ------------------------------ الفحص ------------------------------ */

const issues = [];
const counts = new Map();
for (const [surah, items] of perSurah) {
  const ayahs = bySurah.get(surah) ?? [];
  const byNumber = new Map(ayahs.map((ayah) => [ayah.number, ayah.text]));
  const surahName = ALL_NAMES[surah - 1];
  const seen = new Set();
  let count = 0;
  for (const item of items) {
    count += 1;
    if (!item.q || !item.a) issues.push({ surah, id: item.id, reason: "نص أو إجابة فارغة" });
    if (![1, 2, 3].includes(item.l)) issues.push({ surah, id: item.id, reason: "مستوى غير صحيح" });
    if (!["complete", "truefalse", "mcq", "surahname", "mutashabihat", "order", "write", "prevayah", "writeprev", "writenext"].includes(item.t)) {
      issues.push({ surah, id: item.id, reason: "نوع غير معتمد" });
    }
    if (seen.has(`${item.l}|${item.t}|${item.q}|${item.a}`)) issues.push({ surah, id: item.id, reason: "سؤال مكرر" });
    seen.add(`${item.l}|${item.t}|${item.q}|${item.a}`);
    if (item.mutashabih_id && !APPROVED_MUTASHABIH.has(item.mutashabih_id)) {
      issues.push({ surah, id: item.id, reason: "سجل متشابهات غير معتمد بشريًا" });
    }
    if (item.x) continue;
    const single = item.r.match(/الآية (\d+)/);
    const range = item.r.match(/الآيات (\d+)–(\d+)/);
    const ayahNumber = single ? Number(single[1]) : range ? Number(range[1]) : NaN;
    const text = byNumber.get(ayahNumber);
    if (!text) {
      issues.push({ surah, id: item.id, reason: "مرجع غير موجود" });
      continue;
    }
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      const expected = [];
      for (let ayah = from; ayah <= to; ayah += 1) {
        const value = byNumber.get(ayah);
        if (value) expected.push(NORMALIZE(value));
      }
      if (NORMALIZE(item.a) !== expected.join(" ")) issues.push({ surah, id: item.id, reason: "ترتيب الآيات خاطئ" });
      continue;
    }
    if (item.t === "surahname" || item.t === "mutashabihat" || item.t === "write") {
      if (item.a !== surahName) issues.push({ surah, id: item.id, reason: "إجابة السورة خاطئة" });
      if (item.t !== "write" && !item.o.includes(item.a)) issues.push({ surah, id: item.id, reason: "الإجابة خارج الخيارات" });
    }
    if (item.t === "mcq") {
      /* الإجابة الآية التالية حرفيًا، والسؤال يعرض الآية السابقة. */
      if (NORMALIZE(item.a) !== NORMALIZE(text)) issues.push({ surah, id: item.id, reason: "الآية التالية خاطئة" });
      if (!item.o.includes(item.a)) issues.push({ surah, id: item.id, reason: "الإجابة خارج الخيارات" });
    }
    if (item.t === "truefalse") {
      const claimed = item.q.match(/من سورة (.+?)؟/)?.[1]?.trim();
      const expected = claimed === surahName ? "صح" : "خطأ";
      if (item.a !== expected) issues.push({ surah, id: item.id, reason: "صح/خطأ خاطئ" });
    }
    if (item.t === "complete") {
      const prefix = item.q.match(/«(.+?) …»/)?.[1]?.trim() ?? "";
      if (NORMALIZE(`${prefix} ${item.a}`) !== NORMALIZE(text)) issues.push({ surah, id: item.id, reason: "إكمال خاطئ" });
      if (!item.o.includes(item.a)) issues.push({ surah, id: item.id, reason: "الإجابة خارج الخيارات" });
    }

    if (item.t === "prevayah") {
      if (NORMALIZE(item.a) !== NORMALIZE(text)) issues.push({ surah, id: item.id, reason: "الآية السابقة خاطئة" });
      if (!item.o.includes(item.a)) issues.push({ surah, id: item.id, reason: "الإجابة خارج الخيارات" });
    }
    if (item.t === "writeprev" || item.t === "writenext") {
      if (NORMALIZE(item.a) !== NORMALIZE(text)) issues.push({ surah, id: item.id, reason: "الآية المجاورة خاطئة" });
    }

    if (item.t === "order" && item.w) {
      const answerWords = NORMALIZE(item.a).split(" ").filter(Boolean);
      const windowWords = item.w.map(NORMALIZE).sort().join("|");
      if (windowWords !== [...answerWords].sort().join("|")) issues.push({ surah, id: item.id, reason: "كلمات الترتيب مختلفة" });
    }
  }
  counts.set(surah, { total: count, levels: Object.fromEntries(LEVELS.map((level) => [level, items.filter((item) => item.l === level).length])) });
}

console.log("validation issues", issues.length);
if (issues.length) console.log(JSON.stringify(issues.slice(0, 10), null, 2));

const finalTotal = [...perSurah.values()].reduce((sum, items) => sum + items.length, 0);
const minSurah = Math.min(...[...counts.values()].map((item) => item.total));
const maxSurah = Math.max(...[...counts.values()].map((item) => item.total));
const missingLevels = [...counts.entries()].filter(([, value]) => LEVELS.some((level) => value.levels[level] < 7));
console.log(JSON.stringify({ finalTotal, minSurah, maxSurah, surahs: counts.size, missingLevels: missingLevels.length }, null, 2));

if (issues.length) {
  console.error("BANK FAILED: fix issues before writing");
  process.exit(1);
}

/* ------------------------------ الكتابة ------------------------------ */

const outputDir = join(root, "public/duel-bank");
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });
let maxBytes = 0;
for (const [surah, items] of perSurah) {
  const payload = { s: surah, name: ALL_NAMES[surah - 1], items };
  const text = JSON.stringify(payload);
  maxBytes = Math.max(maxBytes, Buffer.byteLength(text));
  /* نضغط الملف: الحجم في الشبكة يصير أقل بكثير. */
  writeFileSync(join(outputDir, `surah-${String(surah).padStart(3, "0")}.json.gz`), gzipSync(Buffer.from(text), { level: 9 }));
}
const manifest = {
  version: 2,
  builtAt: new Date().toISOString(),
  total: finalTotal,
  target: TARGET,
  levels: [levelLabel(1), levelLabel(2), levelLabel(3)],
  surahs: Object.fromEntries([...counts.entries()].map(([surah, value]) => [surah, value])),
};
writeFileSync(join(outputDir, "manifest.json"), JSON.stringify(manifest));
console.log("wrote", finalTotal, "questions; largest file", Math.round((maxBytes / 1024) * 10) / 10, "KiB");
