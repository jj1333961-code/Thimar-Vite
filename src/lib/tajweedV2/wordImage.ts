/*
 * صور كلمات المصحف: تُرسم كل كلمة من نص المصحف المعتمد (حفص — نسخة الموسوعة
 * القرآنية quranpedia.net/mushaf/2 المحفوظة في التطبيق) بخط KFGQPC العثماني
 * الرسمي المرفق مع التطبيق ("Hafs" = UthmanicHafs-v3.woff2)، وتُعرض كصورة.
 *
 * بهذا لا تُعاد كتابة الكلمة ولا يبدّلها خط الواجهة ولا يتغير شكلها أو تشكيلها.
 * إن لم يتوفر خط المصحف تعيد الدالة null، فتعرض الواجهة النص نفسه بخط "Hafs".
 */
import type { ReferenceWord } from "./align";

const MUSHAF_FONT_PX = 72;
const PAD_X = 12;
const PAD_Y = 10;
const PAPER = "#fdfbf3";
const INK = "#17140e";
const MUSHAF_FONT = "Hafs";
const FONT = `400 ${MUSHAF_FONT_PX}px "${MUSHAF_FONT}"`;

async function ensureMushafFont(): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return false;
  try {
    await document.fonts.load(FONT, "قُلۡ هُوَ ٱللَّهُ أَحَدٌ");
    await document.fonts.ready;
  } catch {
    return false;
  }
  return document.fonts.check(FONT, "قُلۡ");
}

function renderOne(text: string, measure: CanvasRenderingContext2D): string | null {
  measure.font = FONT;
  measure.direction = "rtl";
  measure.textAlign = "center";
  measure.textBaseline = "alphabetic";
  const metrics = measure.measureText(text);
  const inkWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  const ascent = Math.max(1, Math.ceil(metrics.actualBoundingBoxAscent));
  const descent = Math.max(1, Math.ceil(metrics.actualBoundingBoxDescent));
  const useInk = Number.isFinite(inkWidth) && inkWidth > 0;
  const width = Math.ceil(useInk ? inkWidth : metrics.width) + PAD_X * 2;
  const height = ascent + descent + PAD_Y * 2;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(8, width);
  canvas.height = Math.max(8, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = FONT;
  ctx.fillStyle = INK;
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // موضع نقطة المحاذاة بحيث يبدأ حبر الكلمة عند PAD_X بالضبط.
  const alignX = useInk ? PAD_X + metrics.actualBoundingBoxLeft : canvas.width / 2;
  ctx.fillText(text, alignX, PAD_Y + ascent);
  const url = canvas.toDataURL("image/png");
  return url && url.startsWith("data:image/png") ? url : null;
}

/** يرسم صورًا لكلمات المرجع بنفس ترتيبها. يعيد null إن لم يتوفر خط المصحف. */
export async function renderMushafWordImages(words: ReferenceWord[]): Promise<string[] | null> {
  if (!words.length) return [];
  if (!(await ensureMushafFont())) return null;
  const measuring = document.createElement("canvas");
  const measure = measuring.getContext("2d");
  if (!measure) return null;
  const cache = new Map<string, string>();
  const images: string[] = [];
  for (const word of words) {
    let image = cache.get(word.text);
    if (image === undefined) {
      const rendered = renderOne(word.text, measure);
      if (!rendered) return null;
      image = rendered;
      cache.set(word.text, image);
    }
    images.push(image);
  }
  return images;
}
