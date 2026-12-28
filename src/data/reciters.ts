import { surahAyahCounts } from "./juzSurahs";

export type Reciter = {
  id: string;
  name: string;
  /** «ayah» صوت آية بآية، «surah» ملف السورة كاملة. */
  mode?: "ayah" | "surah";
};

export const reciters: Reciter[] = [
  { id: "ar.alafasy", name: "مشاري العفاسي" },
  { id: "ar.yasseraldossari", name: "ياسر الدوسري", mode: "surah" },
  { id: "ar.hassansaleh", name: "حسن صالح", mode: "surah" },
  { id: "mp3quran.mansouralsalmi", name: "منصور السالمي", mode: "surah" },
  { id: "ar.abdulbasitmurattal", name: "عبد الباسط عبد الصمد (مرتل)" },
  { id: "ar.husary", name: "محمود خليل الحصري" },
  { id: "ar.minshawi", name: "محمد صديق المنشاوي" },
  { id: "ar.mahermuaiqly", name: "ماهر المعيقلي" },
  { id: "ar.abdurrahmaansudais", name: "عبد الرحمن السديس" },
  { id: "ar.shaatree", name: "أبو بكر الشاطري" },
  { id: "ar.hudhaify", name: "علي الحذيفي" },
  { id: "ar.muhammadayyoub", name: "محمد أيوب" },
  { id: "ar.ahmedajamy", name: "أحمد بن علي العجمي" },
];

export const repeatOptions = [1, 2, 3, 5, 10];

const RECITER_QUALITY: Record<string, number> = {
  "ar.minshawi": 128,
  "ar.muhammadayyoub": 128,
  "ar.abdulbasitmurattal": 64,
  "ar.abdurrahmaansudais": 64,
};

/** هل هذا القارئ يعتمد ملف السورة كاملة بدل ملف لكل آية؟ */
export function reciterIsSurah(reciterId: string): boolean {
  return reciters.find((reciter) => reciter.id === reciterId)?.mode === "surah";
}

/*
 * مجلدات EveryAyah للقراء المضمّنين (آية بآية). هذا المصدر يدعم CORS،
 * فيمكن تنزيل الملفات وتخزينها للاستماع دون إنترنت، ويُستخدم الرابط نفسه
 * للتشغيل العادي حتى يعمل الصوت المحمّل بلا اتصال.
 */
const EVERYAYAH_FOLDER: Record<string, string> = {
  "ar.alafasy": "Alafasy_128kbps",
  "ar.yasseraldossari": "Yasser_Ad-Dussary_128kbps",
  "ar.abdulbasitmurattal": "Abdul_Basit_Murattal_64kbps",
  "ar.husary": "Husary_128kbps",
  "ar.minshawi": "Minshawy_Murattal_128kbps",
  "ar.mahermuaiqly": "MaherAlMuaiqly128kbps",
  "ar.abdurrahmaansudais": "Abdurrahmaan_As-Sudais_64kbps",
  "ar.shaatree": "Abu_Bakr_Ash-Shaatree_128kbps",
  "ar.hudhaify": "Hudhaify_128kbps",
  "ar.muhammadayyoub": "Muhammad_Ayyoub_128kbps",
  "ar.ahmedajamy": "ahmed_ibn_ali_al_ajamy_128kbps",
};

/** يحوّل الرقم العام للآية (1..6236) إلى (السورة، الآية داخل السورة). */
function surahAyahOfGlobal(globalAyahNumber: number): { surah: number; ayah: number } {
  let rest = Math.max(1, Math.min(6236, Math.round(globalAyahNumber)));
  for (let index = 0; index < surahAyahCounts.length; index += 1) {
    const count = surahAyahCounts[index] ?? 0;
    if (rest <= count) return { surah: index + 1, ayah: rest };
    rest -= count;
  }
  return { surah: 114, ayah: 6 };
}

export function ayahAudioUrl(reciterId: string, globalAyahNumber: number): string {
  const folder = EVERYAYAH_FOLDER[reciterId];
  if (folder) {
    const { surah, ayah } = surahAyahOfGlobal(globalAyahNumber);
    return `https://everyayah.com/data/${folder}/${String(surah).padStart(3, "0")}${String(ayah).padStart(3, "0")}.mp3`;
  }
  const q = RECITER_QUALITY[reciterId] ?? 128;
  return `https://cdn.islamic.network/quran/audio/${q}/${reciterId}/${globalAyahNumber}.mp3`;
}

/* القراء الذين تتوفر لهم ملفات السور الكاملة على CDN الخاص بـ MP3Quran (يدعم CORS). */
const SURAH_CDN_FOLDER: Record<string, string> = {
  "ar.yasseraldossari": "yasser-dosari",
  "ar.hassansaleh": "hassan-saleh",
  "mp3quran.mansouralsalmi": "mansour-salimi",
};

/**
 * رابط ملف السورة كاملة للقراء الذين لا تتوفر لهم ملفات آية بآية
 * (ياسر الدوسري، حسن صالح، منصور السالمي).
 */
export function surahAudioUrl(reciterId: string, surahNumber: number): string {
  const folder = SURAH_CDN_FOLDER[reciterId];
  if (folder) {
    return `https://cdn.mp3quran.net/audio/${folder}/r1/${String(surahNumber).padStart(3, "0")}.mp3`;
  }
  return `https://cdn.islamic.network/quran/audio-surah/128/${reciterId}/${surahNumber}.mp3`;
}

/** روابط كل آيات سورة لقارئ يُنزَّل آية بآية (EveryAyah). */
export function ayahUrlsForSurah(reciterId: string, surahNumber: number): string[] {
  const surah = Math.min(114, Math.max(1, Math.round(surahNumber)));
  let start = 0;
  for (let index = 0; index < surah - 1; index += 1) start += surahAyahCounts[index] ?? 0;
  const count = surahAyahCounts[surah - 1] ?? 0;
  const urls: string[] = [];
  for (let ayah = 1; ayah <= count; ayah += 1) urls.push(ayahAudioUrl(reciterId, start + ayah));
  return urls;
}

/** رابط صوت مناسب لأي نطاق: آية أو سورة كاملة. */
export function audioUrlFor(
  reciterId: string,
  options: { globalAyah?: number; surah?: number },
): string {
  if (reciterIsSurah(reciterId)) {
    return surahAudioUrl(reciterId, Math.max(1, options.surah ?? 1));
  }
  return ayahAudioUrl(reciterId, Math.max(1, options.globalAyah ?? 1));
}

/** جودة الملف الصوتي (كيلوبت/ثانية) لحساب حجم التحميل التقديري. */
export function reciterBitrate(reciterId: string): number {
  return RECITER_QUALITY[reciterId] ?? 128;
}
