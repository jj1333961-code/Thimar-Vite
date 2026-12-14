/**
 * بوتات التحدي: أكثر من ألف منافس ثابت، لكل واحد اسم ومستوى وتقييم.
 * التوليد حتمي، فتظهر القائمة نفسها في كل جهاز.
 */
import type { DuelLevel } from "./duel";

export type DuelBot = {
  id: string;
  name: string;
  level: DuelLevel;
  rating: number;
  /** زمن الإجابة المتوقع بالثواني: البوت سريع. */
  speed: number;
};

const NAMES = [
  "أحمد", "محمد", "عبد الله", "عمر", "خالد", "يوسف", "إبراهيم", "علي", "حسن", "حسين",
  "سعد", "سعيد", "طلال", "فهد", "ماجد", "ناصر", "بندر", "صالح", "مازن", "أنس",
  "ياسين", "حمزة", "بلال", "زيد", "معاذ", "تميم", "إياد", "سلمان", "عثمان", "أيمن",
  "فاطمة", "مريم", "عائشة", "خديجة", "سارة", "نور", "هاجر", "ليلى", "سلمى", "ريم",
  "جنى", "دانة", "لينا", "أروى", "رُقيّة", "أسماء", "حنان", "شهد", "رهف", "منى",
  "آية", "إسراء", "دعاء", "زينب", "صفية", "أمل", "غادة", "نهى", "وسام", "بيان",
];

const TITLES = [
  "الحافظ", "المتقن", "المجيد", "الماهر", "المراجع", "المتفوق", "النابه", "الرشيد",
  "اللبيب", "الذكي", "الصبور", "المثابر", "اليقظ", "النجيب", "الفصيح", "الأديب",
  "العالم", "المتأمل", "الخفيف", "السريع",
];

let cache: DuelBot[] | null = null;

/** 1200 بوت: 60 اسمًا × 20 لقبًا. */
export function allBots(): DuelBot[] {
  if (cache) return cache;
  const bots: DuelBot[] = [];
  let index = 0;
  for (const name of NAMES) {
    for (const title of TITLES) {
      index += 1;
      const rating = 620 + ((index * 97) % 1561);
      const level: DuelLevel = rating < 1000 ? "beginner" : rating < 1650 ? "intermediate" : "expert";
      bots.push({
        id: `bot-${index}`,
        name: `${name} ${title}`,
        level,
        rating,
        speed: 1.2 + ((index * 13) % 16) / 10,
      });
    }
  }
  cache = bots;
  return bots;
}

export function filterBots(options: {
  level?: DuelLevel | "all";
  query?: string;
  minRating?: number;
  maxRating?: number;
  limit?: number;
}): DuelBot[] {
  const term = (options.query ?? "").trim();
  const min = options.minRating ?? 0;
  const max = options.maxRating ?? 9999;
  const list = allBots().filter(
    (bot) =>
      (options.level === "all" || !options.level || bot.level === options.level) &&
      bot.rating >= min &&
      bot.rating <= max &&
      (!term || bot.name.includes(term) || String(bot.rating).includes(term)),
  );
  return options.limit ? list.slice(0, options.limit) : list;
}

export function randomBot(level?: DuelLevel): DuelBot {
  const list = filterBots({ level: level ?? "all" });
  return list[Math.floor(Math.random() * list.length)] ?? allBots()[0];
}

/** رسائل دردشة متنوعة، حتى يبدو البوت لاعبًا بشريًا في الغرفة. */
const BOT_CHAT_LINES = [
  "السلام عليكم، جاهز للتحدي؟",
  "بسم الله، نبدأ على بركة الله.",
  "هذه الغرفة هادئة اليوم، من يلعب معنا؟",
  "أنا راجع الجزء الأول هذه الأيام، أرجو التوفيق.",
  "سؤالكم الأخير كان صعبًا، أحسنت من أجاب.",
  "لا تنسوا المراجعة بعد التحدي، هي الأهم.",
  "أنا سريع في الإجابة، لكن الحفظ يحتاج تثبيتًا.",
  "من يريد أن نتنافس على جزء عمّ؟",
  "جزاكم الله خيرًا على هذه الغرفة.",
  "اللهم بارك، التحدي يزيد الهمة.",
  "أخطأت في سؤال المتشابهات، سأراجعه الليلة.",
  "أنا هنا من الجوال، إن تأخرت في الرد فاعذروني.",
  "ما شاء الله، إجاباتكم سريعة.",
  "هل النطاق هذه المرة سورة البقرة؟",
  "أفضل شيء في التحدي أننا نراجع معًا.",
  "وفقكم الله، مستعد للسؤال التالي.",
  "الوقت قصير، ركزوا في القراءة.",
  "أنا أتعلم من إجاباتكم أكثر من الأسئلة نفسها.",
  "من يحفظ سورة الملك كاملة؟ أنا ما زلت أراجعها.",
  "الغرفة صارت أجمل بوجودكم.",
  "تذكروا: التوفيق من الله، والجهد منا.",
  "سؤال الترتيب دائمًا يربكني قليلًا.",
  "أحب الأسئلة التي فيها معنى، لا الحفظ فقط.",
  "إن أخطأ أحد فلا بأس، نكمل.",
  "أنا معكم حتى النهاية إن شاء الله.",
  "جزء تبارك أحبه كثيرًا، أسئلته ممتعة.",
  "من يفتح الميكروفون ويسألني سؤالًا؟",
  "أنا أتابع النقاط، المنافسة قوية اليوم.",
  "دعواتكم لي بالتثبيت، أنسى بسرعة.",
  "بالتوفيق للجميع في الجولة القادمة.",
];

/** رسالة واحدة من البوت، مختلفة في كل مرة تقريبًا. */
export function botChatLine(previous?: string): string {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const line = BOT_CHAT_LINES[Math.floor(Math.random() * BOT_CHAT_LINES.length)];
    if (line !== previous) return line;
  }
  return BOT_CHAT_LINES[0];
}
