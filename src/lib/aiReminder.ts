/**
 * محرك التذكيرات الذكية لمساعد ثمار.
 * يفهم أوامر عربية طبيعية: إنشاء تذكير بموعد واحد أو متكرر (يومي/أسبوعي/شهري)،
 * وعرض التذكيرات وإلغاءها وتأجيلها وتعديل موعدها وإيقافها مؤقتًا واستئنافها.
 * التخزين محلي على الجهاز (localStorage) ويعمل التذكير ما دام التطبيق مفتوحًا
 * أو في الخلفية عبر إشعارات النظام.
 */

export type ReminderRepeat = "once" | "daily" | "weekly" | "monthly";

export type ScheduledReminder = {
  id: string;
  at: number;
  text: string;
  repeat?: ReminderRepeat;
  paused?: boolean;
  done?: boolean;
  createdAt?: number;
  /** نص الطلب الأصلي من المستخدم (للتوثيق). */
  source?: string;
  /** آخر مرة أُرسل فيها التذكير (لمنع التكرار). */
  lastSentAt?: number;
};

const STORAGE_KEY = "thimar.ai.reminders.v2";
const LEGACY_KEY = "thimar.ai.reminders";

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

const WEEKDAYS: Record<string, number> = {
  "الاحد": 0, "احد": 0, "الأحد": 0,
  "الاثنين": 1, "الاتنين": 1, "الإثنين": 1,
  "الثلاثاء": 2, "الثلاث": 2,
  "الاربعاء": 3, "الأربعاء": 3, "الاربع": 3,
  "الخميس": 4,
  "الجمعة": 5, "الجمعه": 5,
  "السبت": 6,
};

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)));
}

/** تنظيم النص العربي: إزالة التشكيل وتوحيد الحروف وتنظيف المسافات. */
function normalizeArabic(value: string): string {
  return normalizeDigits(value)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

const CREATE_INTENT_RE = /(ذكرني|ذكرنى|فكرني|فكرنى|نبهني|نبّهني|نبني|تذكير|ابعتلي|ابعث لي|ارسل لي|أرسل لي|رسالة|رساله|رسال)/;
const TIME_WORD_RE = /(ثاني|ثوان|دقيق|دقايق|دقائق|ساع|صباح|مساء|ظهر|عصر|ليل|فجر|الساعه|الساعة|:\d)/;

function format(timestamp: number) {
  try {
    return new Date(timestamp).toLocaleString("ar-SA", {
      weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

/* ------------------------- فهم الوقت ------------------------- */

/** يستخرج الساعة والدقيقة (24h) من عبارات مثل «الساعة 8 صباحًا» أو «10 مساءً». */
function parseClock(norm: string): { hour: number; minute: number } | null {
  const match = norm.match(/(?:الساعه|الساعة)?\s*(\d{1,2})(?::(\d{2}))?\s*(صباحا|صباح|مساء|مساءا|ظهرا|ظهر|عصرا|عصر|ليلا|ليل|فجرا|فجر)?/i);
  if (!match) return null;
  const hasMarker = /(الساعه|الساعة|:\d)/.test(match[0]) || Boolean(match[3]);
  if (!hasMarker) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (!Number.isFinite(hour) || hour > 23 || minute > 59) return null;
  const period = match[3] ?? "";
  if (/صباح|فجر/.test(period)) {
    if (hour === 12) hour = 0;
  } else if (/مساء|ظهر|عصر|ليل/.test(period)) {
    if (hour < 12) hour += 12;
  } else if (hour <= 7) {
    /* بلا فاصل: الساعات الصغيرة بعد شروق الشمس تُفهم صباحًا. */
  }
  return { hour, minute };
}

const WORD_NUMBERS: Record<string, number> = {
  "نصف": 0.5, "نص": 0.5, "ربع": 0.25,
  "دقيقه": 1, "دقيقتين": 2, "دقيقتان": 2,
  "ثلاث": 3, "ثلاثه": 3, "اربع": 4, "اربعه": 4, "خمس": 5, "خمسه": 5,
  "ست": 6, "سته": 6, "سبع": 7, "سبعه": 7, "ثمان": 8, "ثماني": 8, "ثمانيه": 8,
  "تسع": 9, "تسعه": 9, "عشر": 10, "عشره": 10, "عشرين": 20,
  "ثلاثين": 30, "اربعين": 40, "خمسين": 50,
  "ساعه": 1, "ساعتين": 2, "ساعتان": 2,
};

/** المدة النسبية بالمللي ثانية من عبارات مثل «بعد ساعتين» أو «بعد 5 دقائق». */
function parseRelativeDelay(norm: string): number {
  const unitOf = (text: string) => (/ساع/.test(text) ? 3600000 : /دقيق/.test(text) ? 60000 : 1000);
  if (/بعد\s+(?:ساعتين|ساعتان)/.test(norm)) return 2 * 3600000;
  if (/بعد\s+(?:دقيقتين|دقيقتان)/.test(norm)) return 2 * 60000;
  let m = norm.match(/بعد\s+(\d+)\s*(ثاني|ثوان|دقيق|دقايق|دقائق|ساع)/);
  if (m) return Number(m[1]) * unitOf(m[2]);
  m = norm.match(/بعد\s+(نصف|نص|ربع|دقيقتين|دقيقتان|ساعتين|ساعتان)\s*(?:و\s*)?(?:(\d+)\s*)?(ثاني|ثوان|دقيق|دقايق|دقائق|ساع)/);
  if (m) {
    const unit = unitOf(m[3]);
    return (WORD_NUMBERS[m[1]] ?? 1) * unit + (m[2] ? Number(m[2]) * unit : 0);
  }
  m = norm.match(
    /بعد\s+(دقيقه|دقيقتين|دقيقتان|ثلاث|ثلاثه|اربع|اربعه|خمس|خمسه|ست|سته|سبع|سبعه|ثمان|ثماني|ثمانيه|تسع|تسعه|عشر|عشره|عشرين|ثلاثين|اربعين|خمسين|ساعه|ساعتين|ساعتان)\s*(ثاني|ثوان|دقيق|دقايق|دقائق|ساع)/,
  );
  if (m) return (WORD_NUMBERS[m[1]] ?? 1) * unitOf(m[2]);
  if (/بعد\s+(?:نصف|نص)\s+ساع/.test(norm)) return 30 * 60000;
  if (/بعد\s+ربع\s+ساع/.test(norm)) return 15 * 60000;
  if (/بعد\s+(?:نصف|نص)\s+دقيق/.test(norm)) return 30 * 1000;
  if (/بعد\s+ساع/.test(norm)) return 3600000;
  if (/بعد\s+دقيق/.test(norm)) return 60000;
  return 0;
}

function parseRepeat(norm: string): ReminderRepeat {
  if (/كل\s+(يوم|صباح|مساء|ليله|ليلة)|يوميا|يومي/.test(norm)) return "daily";
  if (/كل\s+(اسبوع|جمعه|جمعة)|اسبوعيا|اسبوعي/.test(norm)) return "weekly";
  if (/كل\s+شهر|شهريا|شهري/.test(norm)) return "monthly";
  return "once";
}

/** يحسب الطابع الزمني للموعد من اليوم+الساعة، أو null إن لم يوجد وقت. */
function parseWhen(norm: string, repeat: ReminderRepeat, now: number): number | null {
  const delay = parseRelativeDelay(norm);
  if (delay > 0) return now + delay;

  let clock = parseClock(norm);
  const everyMorning = /كل\s+صباح/.test(norm);
  const everyEvening = /كل\s+مساء/.test(norm);
  if (!clock && everyMorning) clock = { hour: 8, minute: 0 };
  if (!clock && everyEvening) clock = { hour: 20, minute: 0 };
  if (!clock) return null;

  const base = new Date(now);
  let dayOffset = 0;
  if (/بعد\s+بكر|بعد\s+غد/.test(norm)) dayOffset = 2;
  else if (/بكر|غد|غدا/.test(norm)) dayOffset = 1;

  let weekday: number | null = null;
  for (const [name, index] of Object.entries(WEEKDAYS)) {
    if (new RegExp(`(?:يوم\\s+)?${name}(?:\\b|\\s|$)`).test(norm) && /يوم\s/.test(norm)) {
      weekday = index;
      break;
    }
  }

  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate(), clock.hour, clock.minute, 0, 0);
  if (weekday !== null) {
    target.setDate(target.getDate() + dayOffset);
    let diff = (weekday - target.getDay() + 7) % 7;
    if (diff === 0 && target.getTime() <= now) diff = 7;
    target.setDate(target.getDate() + diff);
    return target.getTime();
  }
  target.setDate(target.getDate() + dayOffset);
  if (target.getTime() <= now) {
    if (repeat === "once") {
      /* «الساعة 8 صباحًا» قيلت بعد الوقت: نعني غدًا. */
      target.setDate(target.getDate() + 1);
    } else if (repeat === "daily") {
      target.setDate(target.getDate() + 1);
    } else if (repeat === "weekly") {
      target.setDate(target.getDate() + 7);
    } else {
      target.setMonth(target.getMonth() + 1);
    }
  }
  return target.getTime();
}

/** يستخرج محتوى الرسالة/التذكير من الطلب بعد إزالة عبارات الأمر والوقت. */
function extractContent(raw: string, norm: string): string {
  const said = raw.match(/(?:أقول|اقول|تقول|يقول|نقول)\s+فيها\s+(.+)$/);
  if (said) return said[1].trim();
  const named = raw.match(/(?:نصها|مضمونها|محتواها)\s*[:：]?\s+(.+)$/);
  if (named) return named[1].trim();

  let text = norm;
  text = text.replace(/^(يا\s+)?(ثمار|مساعد ثمار|مساعد)\s*/i, "");
  text = text.replace(/(ذكرني|ذكرنى|فكرني|فكرنى|نبهني|نبّهني|نبني|ابعتلي|ابعث لي|ارسل لي|أرسل لي|ابعت|أرسل|ارسل|رسالة|رساله|تذكير)\s*/g, " ");
  text = text.replace(/بعد\s+(?:نصف|نص|ربع)\s+(?:ساعه|ساع|دقيق)\S*/g, " ");
  text = text.replace(/بعد\s+(?:\d+\s*)?(?:ساعتين|ساعتان|ساعات|ساعه|دقيقتين|دقيقتان|دقائق|دقايق|دقيقه|دقيق|ثوان|ثاني|ساع)\S*/g, " ");
  text = text.replace(/(كل\s+(يوم|صباح|مساء|ليله|ليلة|اسبوع|جمعه|جمعة|شهر))/g, " ");
  text = text.replace(/(يوم\s+(الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعه|الجمعة|السبت))/g, " ");
  text = text.replace(/(بكر|بكرة|غدا|غد|بعد غد|بعد بكرة|اليوم)/g, " ");
  text = text.replace(/(الساعه|الساعة)\s*\d{1,2}(?::\d{2})?\s*(صباحا|صباح|مساء|مساءا|ظهرا|ظهر|عصرا|عصر|ليلا|ليل|فجرا|فجر)?/g, " ");
  text = text.replace(/\b\d{1,2}(?::\d{2})?\s*(صباحا|صباح|مساء|مساءا|ظهرا|ظهر|عصرا|عصر|ليلا|ليل|فجرا|فجر)\b/g, " ");
  text = text.replace(/(يوميا|يومي|اسبوعيا|اسبوعي|شهريا|شهري)/g, " ");
  text = text.replace(/^(?:ان|أن|بأن|بان|ب|على|عن|لي|ليا|لـ|إلى|الى)\s+/g, " ");
  text = text.replace(/^ب(?=[\u0621-\u064A])/, "");
  text = text.replace(/^[،,.!؟\s:;-]+|[،,.!؟\s:;-]+$/g, "").replace(/\s+/g, " ").trim();
  return text || "تذكير";
}

/* ------------------------- التخزين ------------------------- */

function sanitize(item: Partial<ScheduledReminder>): ScheduledReminder | null {
  if (!item || typeof item.at !== "number" || !Number.isFinite(item.at)) return null;
  const repeat = item.repeat === "daily" || item.repeat === "weekly" || item.repeat === "monthly" ? item.repeat : "once";
  return {
    id: String(item.id ?? `rem-${item.at}-${Math.random().toString(36).slice(2, 7)}`),
    at: item.at,
    text: String(item.text ?? "").trim() || "تذكير",
    repeat,
    paused: Boolean(item.paused),
    done: Boolean(item.done),
    createdAt: typeof item.createdAt === "number" ? item.createdAt : item.at,
    source: typeof item.source === "string" ? item.source : undefined,
    lastSentAt: typeof item.lastSentAt === "number" ? item.lastSentAt : undefined,
  };
}

export function loadReminders(): ScheduledReminder[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw) as Partial<ScheduledReminder>[];
    return Array.isArray(data) ? data.map(sanitize).filter((item): item is ScheduledReminder => Boolean(item)) : [];
  } catch {
    return [];
  }
}

function notifyRemindersChanged(): void {
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    void import("./reminderSync")
      .then((mod) => mod.syncRemindersSideEffects())
      .catch(() => undefined);
  }, 0);
}

export function saveReminders(list: ScheduledReminder[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-200)));
  } catch {
    /* ignore */
  }
  /* بعد أي إضافة/تعديل/حذف: أعِد جدولة إشعارات الجهاز وارفع القائمة للخادم. */
  notifyRemindersChanged();
}

function addReminderObject(reminder: ScheduledReminder) {
  saveReminders([...loadReminders(), reminder]);
  return reminder;
}

/** إضافة سريعة (متوافقة مع الاستدعاء القديم): تذكير بموعد واحد بعد مدة. */
export function addReminder(delayMs: number, text: string): ScheduledReminder {
  return addReminderObject({
    id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now() + delayMs,
    text,
    repeat: "once",
    createdAt: Date.now(),
    source: text,
  });
}

export function removeReminder(id: string): void {
  saveReminders(loadReminders().filter((item) => item.id !== id));
}

export function updateReminder(id: string, patch: Partial<ScheduledReminder>): void {
  saveReminders(loadReminders().map((item) => (item.id === id ? { ...item, ...patch } : item)));
}

/** يحسب الموعد التالي للتذكير المتكرر بعد إرساله. */
export function nextOccurrence(reminder: ScheduledReminder, from = Date.now()): number {
  const date = new Date(reminder.at);
  if ((reminder.repeat ?? "once") === "daily") {
    while (date.getTime() <= from) date.setDate(date.getDate() + 1);
  } else if (reminder.repeat === "weekly") {
    while (date.getTime() <= from) date.setDate(date.getDate() + 7);
  } else if (reminder.repeat === "monthly") {
    while (date.getTime() <= from) date.setMonth(date.getMonth() + 1);
  }
  return date.getTime();
}

/**
 * يعيد التذكيرات المستحقة الآن ويحدّث حالتها: المتكرر ينتقل للموعد التالي،
 * ولمرة واحدة يُعلَّم منتهيًا. لا يُرسل التذكير نفسه مرتين.
 */
export function processDueReminders(now = Date.now()): ScheduledReminder[] {
  const list = loadReminders();
  const due: ScheduledReminder[] = [];
  let changed = false;
  const next = list.map((item) => {
    if (item.paused || item.done) return item;
    if (item.at > now) return item;
    changed = true;
    if ((item.repeat ?? "once") === "once") {
      due.push(item);
      return { ...item, done: true, lastSentAt: now };
    }
    due.push(item);
    return { ...item, at: nextOccurrence(item, now), lastSentAt: now };
  });
  if (changed) saveReminders(next);
  return due;
}

/* ------------------------- فهم الأوامر ------------------------- */

export type ReminderParseResult =
  | { kind: "create"; delayMs: number; text: string }
  | null;

/** متوافق مع النسخة القديمة: يفهم «ذكرني بعد ...» ويعيد المدة. */
export function parseReminder(text: string): ReminderParseResult {
  const result = createReminderFromText(text, Date.now());
  if (result && result.ok && result.reminder.repeat === "once") {
    return { kind: "create", delayMs: Math.max(0, result.reminder.at - Date.now()), text: result.reminder.text };
  }
  return null;
}

export type CreateResult =
  | { ok: true; reminder: ScheduledReminder }
  | { ok: false; needTime: true; text: string };

/** يفسّر طلب إنشاء تذكير جديد. يعيد null إن لم يكن الطلب تذكيرًا. */
export function createReminderFromText(input: string, now = Date.now()): CreateResult | null {
  const raw = input.trim();
  if (!raw) return null;
  const norm = normalizeArabic(raw);
  if (!CREATE_INTENT_RE.test(norm)) return null;
  /* أوامر الإدارة ليست إنشاءً. */
  if (isManagementCommand(norm)) return null;

  const repeat = parseRepeat(norm);
  const at = parseWhen(norm, repeat, now);
  const content = extractContent(raw, norm);
  if (at === null) return { ok: false, needTime: true, text: content };

  const reminder: ScheduledReminder = {
    id: `rem-${now}-${Math.random().toString(36).slice(2, 7)}`,
    at,
    text: content,
    repeat,
    createdAt: now,
    source: raw,
  };
  return { ok: true, reminder: addReminderObject(reminder) };
}

function isManagementCommand(norm: string): boolean {
  return (
    /(ما هي|ماهي|عرض|اعرض|ارني|قائمه|تذكيراتي|التذكيرات القادمه)/.test(norm) ||
    /(الغ|احذف|امسح|ازل|الغي)\s+(تذكير|التذكير)/.test(norm) ||
    /(اوقف|وقف|عطل|ايقاف|ايقاف مؤقت|اوقف مؤقتا)/.test(norm) && /تذكير|التذكيرات/.test(norm) ||
    /(استئناف|استأنف|استانف|شغل|فعل|فعّل)\s+(تذكير|التذكيرات)|(استأنف|استانف) التذكيرات/.test(norm) ||
    /(اجعل|خلي|حول|حول)\s+.*(يومي|يوميا|كل يوم)/.test(norm) ||
    /(غير|بدل|عدل|أجل|اجل|تأجيل|اخر|أخر)\s+(موعد\s+)?(تذكير|التذكير)|أجل التذكير|أجّل التذكير/.test(norm)
  );
}

function pickReminder(norm: string, list: ScheduledReminder[]): ScheduledReminder | null {
  const active = list.filter((item) => !item.done);
  if (!active.length) return null;
  if (/السابق|الاخير|الأخير|الاخيره|الأخيرة/.test(norm)) {
    return active.slice().sort((a, b) => (b.createdAt ?? b.at) - (a.createdAt ?? a.at))[0];
  }
  const cleaned = norm
    .replace(/(الغ|الغي|احذف|امسح|ازل|أزل|اوقف|وقف|عطل|استأنف|شغل|اجعل|خلي|حول|غير|بدل|عدل|أجل|اجل|تأجيل|اخر|أخر|تذكير|التذكير|السابق|الاخير|الأخير|جميع|كل|مؤقتا|مؤقتًا|موعد|الى|إلى|على|عن|من|هذا|هذه)/g, " ")
    .replace(/[،,.!؟]/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter((word) => word.length >= 3);
  if (!words.length) return active.slice().sort((a, b) => b.at - a.at)[0] ?? null;
  const scored = active
    .map((item) => {
      const hay = normalizeArabic(`${item.text} ${item.source ?? ""}`);
      const score = words.reduce((sum, word) => sum + (hay.includes(word) ? 1 : 0), 0);
      return { item, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.item.at - b.item.at);
  return scored[0]?.item ?? active.slice().sort((a, b) => b.at - a.at)[0] ?? null;
}

export type CommandResult = { reply: string; changed: boolean };

/** ينفّذ أوامر إدارة التذكيرات باللغة الطبيعية. يعيد null إن لم تكن إدارة تذكيرات. */
export function handleReminderCommand(input: string, now = Date.now()): CommandResult | null {
  const norm = normalizeArabic(input.trim());
  if (!norm) return null;
  const list = loadReminders();

  /* العرض والقائمة */
  if (/(ما هي|ماهي|عرض|اعرض|ارني|قائمه|تذكيراتي|التذكيرات القادمه)/.test(norm) && /تذكير|التذكيرات/.test(norm)) {
    const upcoming = list.filter((item) => !item.done && !item.paused).sort((a, b) => a.at - b.at);
    const paused = list.filter((item) => !item.done && item.paused).length;
    if (!upcoming.length && !paused) return { reply: "لا توجد تذكيرات قادمة حاليًا. أخبرني بموعد أي تذكير أضيفه لك.", changed: false };
    const lines = upcoming.slice(0, 12).map((item, index) => {
      const kind = item.repeat === "once" ? "مرة واحدة" : item.repeat === "daily" ? "يوميًا" : item.repeat === "weekly" ? "أسبوعيًا" : "شهريًا";
      return `${index + 1}. ${item.text} — ${format(item.at)} (${kind})`;
    });
    return {
      reply: `تذكيراتك القادمة (${upcoming.length}):\n${lines.join("\n")}${paused ? `\nوهناك ${paused} تذكيرًا موقوفًا مؤقتًا.` : ""}`,
      changed: false,
    };
  }

  /* إيقاف مؤقت */
  if (/(اوقف|وقف|عطل|ايقاف|إيقاف)/.test(norm) && /تذكير|التذكيرات/.test(norm)) {
    if (!list.some((item) => !item.done && !item.paused)) return { reply: "لا توجد تذكيرات نشطة لإيقافها.", changed: false };
    saveReminders(list.map((item) => (item.done ? item : { ...item, paused: true })));
    return { reply: "أوقفت جميع التذكيرات مؤقتًا. قل «استأنف التذكيرات» لتشغيلها من جديد.", changed: true };
  }

  /* استئناف */
  if (/(استئناف|استأنف|استانف|شغل|فعل|فعّل)/.test(norm) && /تذكير|التذكيرات/.test(norm)) {
    const paused = list.filter((item) => !item.done && item.paused);
    if (!paused.length) return { reply: "لا توجد تذكيرات موقوفة مؤقتًا.", changed: false };
    saveReminders(list.map((item) => (item.done ? item : { ...item, paused: false })));
    return { reply: `أعدت تشغيل ${paused.length} تذكيرًا. ستصلك في مواعيدها.`, changed: true };
  }

  /* إلغاء */
  if (/(الغ|الغي|احذف|امسح|ازل|أزل)/.test(norm) && /تذكير|التذكير/.test(norm)) {
    const target = pickReminder(norm, list);
    if (!target) return { reply: "لا يوجد تذكير بهذا الوصف لألغيه.", changed: false };
    saveReminders(list.filter((item) => item.id !== target.id));
    return { reply: `ألغيت التذكير: «${target.text}».`, changed: true };
  }

  /* جعله متكررًا يوميًا */
  if (/(اجعل|خلي|حول)/.test(norm) && /(يومي|يوميا|كل يوم)/.test(norm)) {
    const target = pickReminder(norm, list);
    if (!target) return { reply: "لا يوجد تذكير لتعديله.", changed: false };
    const repeat: ReminderRepeat = /اسبوع/.test(norm) ? "weekly" : /شهر/.test(norm) ? "monthly" : "daily";
    updateReminder(target.id, { repeat, paused: false });
    return { reply: `أصبح التذكير «${target.text}» ${repeat === "daily" ? "يوميًا" : repeat === "weekly" ? "أسبوعيًا" : "شهريًا"}.`, changed: true };
  }

  /* تأجيل أو تغيير الموعد */
  if (/(أجل|اجل|تأجيل|غير|بدل|عدل|اخر|أخر)/.test(norm) && /تذكير|التذكير|موعد|الموعد|الغد|غدا|بكرة|الساعه|الساعة/.test(norm)) {
    const target = pickReminder(norm, list);
    if (!target) return { reply: "لا يوجد تذكير بهذا الوصف لتعديل موعده.", changed: false };
    const base = new Date(Math.max(target.at, now));
    /* أجّل التذكير إلى الغد */
    if (/(الغد|غدا|بكرة)/.test(norm) && !TIME_WORD_RE.test(norm)) {
      base.setDate(base.getDate() + 1);
      updateReminder(target.id, { at: base.getTime(), done: false, paused: false });
      return { reply: `أجّلت التذكير «${target.text}» إلى ${format(base.getTime())}.`, changed: true };
    }
    const clock = parseClock(norm);
    if (clock) {
      base.setHours(clock.hour, clock.minute, 0, 0);
      if (base.getTime() <= now) base.setDate(base.getDate() + 1);
      updateReminder(target.id, { at: base.getTime(), done: false, paused: false });
      return { reply: `غيّرت موعد التذكير «${target.text}» إلى ${format(base.getTime())}.`, changed: true };
    }
    return { reply: "حدّد الموعد الجديد بوضوح، مثل: «غيّر موعد التذكير إلى الساعة 10 مساءً».", changed: false };
  }

  return null;
}

/** تأكيد إنشاء التذكير للمستخدم. */
export function describeReminder(reminder: ScheduledReminder): string {
  const kind =
    reminder.repeat === "daily" ? "يوميًا" : reminder.repeat === "weekly" ? "كل أسبوع" : reminder.repeat === "monthly" ? "كل شهر" : "مرة واحدة";
  return `تم! سأرسل لك تذكيرًا: «${reminder.text}» في ${format(reminder.at)} (${kind}). ⏰`;
}
