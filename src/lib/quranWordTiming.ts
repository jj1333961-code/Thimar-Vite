/**
 * توقيت الكلمات القرآنية أثناء التلاوة.
 *
 * مصدران موثوقان:
 *  1) api.quran.com — مقاطع الكلمات لكل آية ([بداية الكلمة، نهايتها، وقت البداية،
 *     وقت النهاية] بالمللي ثانية داخل ملف الآية) للقراء المطابقين للقراء المضمّنين.
 *  2) api.mp3quran.net/v4 — توقيت كل كلمة داخل ملف السورة الكاملة
 *     ([الآية، رقم الكلمة، البداية، النهاية، التكرار]) لقراء كتالوج mp3quran.
 *
 * إن لم يتوفر توقيت حقيقي للقارئ نرجع إلى التقدير المحلي (أوزان أطوال الكلمات).
 */

export type WordSegment = [number, number, number, number];
export type AyahWordTiming = WordSegment[];
export type QuranComTiming = Map<number, AyahWordTiming>;
/** [رقم الآية، رقم الكلمة (1-based)، البداية ms، النهاية ms، التكرار]. */
export type Mp3QuranWord = [number, number, number, number, number];

/** القراء المضمّنون الذين تتوفر لهم مقاطع كلمات في quran.com. */
const QURAN_COM_RECITATION: Record<string, number> = {
  "ar.alafasy": 7,
  "ar.abdulbasitmurattal": 2,
  "ar.husary": 6,
  "ar.minshawi": 9,
  "ar.abdurrahmaansudais": 3,
  "ar.shaatree": 4,
};

const CACHE_PREFIX = "thimar.wordTiming.qc.v1.";
const CACHE_TTL = 1000 * 60 * 60 * 24 * 60;

const memory = new Map<string, QuranComTiming | null>();
const mp3Memory = new Map<string, Mp3QuranWord[] | null>();

function readCached(key: string): QuranComTiming | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; ayahs?: Record<string, WordSegment[]> };
    if (!parsed?.ayahs || typeof parsed.at !== "number" || Date.now() - parsed.at > CACHE_TTL) return null;
    const map: QuranComTiming = new Map();
    for (const [ayah, segments] of Object.entries(parsed.ayahs)) {
      if (Array.isArray(segments)) map.set(Number(ayah), segments);
    }
    return map;
  } catch {
    return null;
  }
}

function writeCached(key: string, map: QuranComTiming): void {
  try {
    const ayahs: Record<string, WordSegment[]> = {};
    for (const [ayah, segments] of map) ayahs[String(ayah)] = segments;
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), ayahs }));
  } catch {
    /* التخزين ممتلئ — يكفي الحفظ في الذاكرة */
  }
}

type AudioFileRow = { verse_key?: string; segments?: WordSegment[] };

/** يجلب مقاطع الكلمات لسورة كاملة لقارئ مضمّن. */
export async function loadQuranComTiming(reciterId: string, surah: number): Promise<QuranComTiming | null> {
  const recitationId = QURAN_COM_RECITATION[reciterId];
  if (!recitationId) return null;
  const key = `${recitationId}:${surah}`;
  if (memory.has(key)) return memory.get(key) ?? null;
  const cached = readCached(key);
  if (cached) {
    memory.set(key, cached);
    return cached;
  }
  memory.set(key, null);
  try {
    const map: QuranComTiming = new Map();
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= 12) {
      const response = await fetch(
        `https://api.quran.com/api/v4/recitations/${recitationId}/by_chapter/${surah}?fields=segments&per_page=300&page=${page}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!response.ok) break;
      const payload = (await response.json()) as {
        audio_files?: AudioFileRow[];
        pagination?: { total_pages?: number };
      };
      for (const row of payload.audio_files ?? []) {
        const ayah = Number(String(row.verse_key ?? "").split(":")[1]);
        if (!Number.isFinite(ayah) || !Array.isArray(row.segments) || !row.segments.length) continue;
        map.set(
          ayah,
          row.segments.filter(
            (seg): seg is WordSegment =>
              Array.isArray(seg) && seg.length >= 4 && seg.every((n) => typeof n === "number"),
          ),
        );
      }
      totalPages = Math.max(1, Number(payload.pagination?.total_pages ?? 1));
      page += 1;
    }
    if (!map.size) {
      memory.delete(key);
      return null;
    }
    memory.set(key, map);
    writeCached(key, map);
    return map;
  } catch {
    memory.delete(key);
    return null;
  }
}

/** فهرس الكلمة (0-based) من مقاطع quran.com حسب زمن الصوت داخل ملف الآية. */
export function wordAtQuranCom(
  segments: AyahWordTiming | null | undefined,
  timeMs: number,
  wordCount: number,
): number | null {
  if (!segments?.length || wordCount <= 0) return null;
  let best: WordSegment | null = null;
  for (const seg of segments) {
    if (timeMs >= seg[2] && timeMs <= seg[3]) return Math.max(0, Math.min(wordCount - 1, seg[0]));
    if (seg[2] <= timeMs) best = seg;
  }
  if (best) return Math.max(0, Math.min(wordCount - 1, best[0]));
  return 0;
}

/** يستخرج مسار القارئ في واجهة mp3quran من رابط مجلده (…/audio/slug/r1/ ← slug/r1). */
export function mp3quranSlug(folderUrl: string): string | null {
  const match = String(folderUrl ?? "").match(/\/audio\/(.+?)\/?$/);
  return match ? match[1] : null;
}

/** يجلب توقيت كلمات سورة كاملة لقارئ كتالوج mp3quran (من بداية ملف السورة). */
export async function loadMp3QuranWordTimings(
  folderUrl: string,
  surah: number,
): Promise<Mp3QuranWord[] | null> {
  const slug = mp3quranSlug(folderUrl);
  if (!slug) return null;
  const key = `${slug}:${surah}`;
  if (mp3Memory.has(key)) return mp3Memory.get(key) ?? null;
  mp3Memory.set(key, null);
  try {
    const response = await fetch(
      `https://api.mp3quran.net/v4/recitations/${slug}/surahs/${surah}/word-timings`,
      { signal: AbortSignal.timeout(9000) },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as { data?: { words?: Mp3QuranWord[] } };
    const words = Array.isArray(payload?.data?.words) ? payload.data.words : [];
    if (!words.length) return null;
    const clean = words.filter(
      (w): w is Mp3QuranWord =>
        Array.isArray(w) && w.length >= 5 && w.every((n) => typeof n === "number"),
    );
    mp3Memory.set(key, clean);
    return clean;
  } catch {
    return null;
  }
}

/** فهرس الكلمة (0-based) من توقيت mp3quran حسب الزمن المطلق داخل ملف السورة. */
export function wordAtMp3Quran(
  words: Mp3QuranWord[] | null | undefined,
  ayah: number,
  timeMs: number,
): number | null {
  if (!words?.length) return null;
  let best: Mp3QuranWord | null = null;
  for (const word of words) {
    if (word[0] !== ayah) continue;
    if (timeMs >= word[2] && timeMs <= word[3]) return Math.max(0, word[1] - 1);
    if (word[2] <= timeMs) best = word;
  }
  return best ? Math.max(0, best[1] - 1) : null;
}
