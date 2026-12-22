/*
 * خرائط القرآن الكريم: أرقام الآيات، السور، الأجزاء، والنطاقات.
 * لا تغيّر نص القرآن ولا ترتيبه — تستخدم فقط أعداد الآيات وبدايات الأجزاء
 * المعتمدة في التطبيق (src/data/surahs.ts و juzSurahs.ts).
 */

import { surahAyahCounts, juzStarts } from "../../data/juzSurahs.ts";
import { surahs } from "../../data/surahs.ts";
import type { AyahUnit } from "./types.ts";

export const TOTAL_AYAT = 6236;
export const SURAH_COUNT = 114;
export const JUZ_COUNT = 30;

const prefix: number[] = [0];
for (let s = 1; s <= SURAH_COUNT; s += 1) {
  prefix[s] = (prefix[s - 1] ?? 0) + (surahAyahCounts[s - 1] ?? 0);
}

export function ayatInSurah(surah: number): number {
  return surahAyahCounts[surah - 1] ?? 0;
}

export function surahNameOf(surah: number): string {
  return surahs[surah - 1]?.name ?? `سورة ${surah}`;
}

/** الرقم العام للآية (1..6236). */
export function globalAyahOf(surah: number, ayah: number): number {
  const s = Math.max(1, Math.min(SURAH_COUNT, Math.round(surah)));
  const a = Math.max(1, Math.min(ayatInSurah(s), Math.round(ayah)));
  return (prefix[s - 1] ?? 0) + a;
}

export function surahAyahOfGlobal(global: number): { surah: number; ayah: number } {
  let rest = Math.max(1, Math.min(TOTAL_AYAT, Math.round(global)));
  for (let s = 1; s <= SURAH_COUNT; s += 1) {
    const count = ayatInSurah(s);
    if (rest <= count) return { surah: s, ayah: rest };
    rest -= count;
  }
  return { surah: SURAH_COUNT, ayah: ayatInSurah(SURAH_COUNT) };
}

export function juzStartGlobal(juz: number): number {
  const start = juzStarts[Math.max(1, Math.min(JUZ_COUNT, juz)) - 1];
  if (!start) return 1;
  return globalAyahOf(start.surah, start.ayah);
}

export function juzOfAyah(surah: number, ayah: number): number {
  const g = globalAyahOf(surah, ayah);
  for (let juz = JUZ_COUNT; juz >= 1; juz -= 1) {
    if (g >= juzStartGlobal(juz)) return juz;
  }
  return 1;
}

export function surahUnits(surah: number, from = 1, to?: number): AyahUnit[] {
  const count = ayatInSurah(surah);
  if (!count) return [];
  const start = Math.max(1, Math.min(count, from));
  const end = Math.max(start, Math.min(count, to ?? count));
  return [{ surah, from: start, to: end }];
}

/** نطاق الجزء كاملًا مقسّمًا حسب السور (لا يخرج عن حدود الجزء). */
export function juzUnits(juz: number): AyahUnit[] {
  const j = Math.max(1, Math.min(JUZ_COUNT, juz));
  const startGlobal = juzStartGlobal(j);
  const endGlobal = j < JUZ_COUNT ? juzStartGlobal(j + 1) - 1 : TOTAL_AYAT;
  const units: AyahUnit[] = [];
  let global = startGlobal;
  while (global <= endGlobal) {
    const { surah, ayah } = surahAyahOfGlobal(global);
    const count = ayatInSurah(surah);
    const lastInSurahGlobal = globalAyahOf(surah, count);
    const end = Math.min(endGlobal, lastInSurahGlobal);
    units.push({ surah, from: ayah, to: Math.min(count, ayah + (end - global)) });
    global = end + 1;
  }
  return units;
}

export function wholeQuranUnits(): AyahUnit[] {
  return Array.from({ length: SURAH_COUNT }, (_, index) => ({
    surah: index + 1,
    from: 1,
    to: ayatInSurah(index + 1),
  }));
}

export function unitCount(unit: AyahUnit): number {
  return Math.max(0, unit.to - unit.from + 1);
}

export function unitsAyatCount(units: AyahUnit[]): number {
  return units.reduce((sum, unit) => sum + unitCount(unit), 0);
}

/** مفاتيح "سورة:آية" لكل آيات النطاق بالترتيب. */
export function unitsAyahKeys(units: AyahUnit[]): string[] {
  const keys: string[] = [];
  for (const unit of units) {
    for (let ayah = unit.from; ayah <= unit.to; ayah += 1) keys.push(`${unit.surah}:${ayah}`);
  }
  return keys;
}

export function parseAyahKey(key: string): { surah: number; ayah: number } | null {
  const [s, a] = key.split(":").map(Number);
  if (!Number.isFinite(s) || !Number.isFinite(a)) return null;
  return { surah: s, ayah: a };
}

/** تقسيم النطاق إلى أجزاء متساوية (لجلسات متعددة خلال اليوم). */
export function splitUnits(units: AyahUnit[], parts: number): AyahUnit[][] {
  const flat: { surah: number; ayah: number }[] = [];
  for (const unit of units) {
    for (let ayah = unit.from; ayah <= unit.to; ayah += 1) flat.push({ surah: unit.surah, ayah });
  }
  const total = flat.length;
  if (!total) return [];
  const count = Math.max(1, Math.min(Math.max(1, Math.round(parts)), total));
  if (count <= 1) return [units.slice()];
  const base = Math.floor(total / count);
  const extra = total % count;
  const result: AyahUnit[][] = [];
  let at = 0;
  for (let part = 0; part < count; part += 1) {
    const take = base + (part < extra ? 1 : 0);
    const slice = flat.slice(at, at + take);
    at += take;
    const grouped: AyahUnit[] = [];
    for (const point of slice) {
      const last = grouped[grouped.length - 1];
      if (last && last.surah === point.surah && point.ayah === last.to + 1) last.to = point.ayah;
      else grouped.push({ surah: point.surah, from: point.ayah, to: point.ayah });
    }
    result.push(grouped);
  }
  return result;
}

export function firstAyah(units: AyahUnit[]): { surah: number; ayah: number } | null {
  const first = units[0];
  if (!first) return null;
  return { surah: first.surah, ayah: first.from };
}

export function unitsLabel(units: AyahUnit[]): string {
  if (!units.length) return "—";
  const shown = units.slice(0, 3).map((unit) => {
    const name = surahNameOf(unit.surah);
    return unit.from === unit.to ? `${name} ${unit.from}` : `${name} ${unit.from}–${unit.to}`;
  });
  const suffix = units.length > 3 ? ` و${units.length - 3} أخرى` : "";
  return shown.join("، ") + suffix;
}

export function ayahRefLabel(surah: number, ayah: number): string {
  return `${surahNameOf(surah)} ${ayah}`;
}

/** تاريخ YYYY-MM-DD بالتوقيت المحلي. */
export function dateKey(at: number = Date.now()): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + days);
  return dateKey(date.getTime());
}

export function dayOfWeek(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getDay();
}

export function daysBetweenKeys(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  const first = new Date(y1, m1 - 1, d1).getTime();
  const second = new Date(y2, m2 - 1, d2).getTime();
  return Math.round((second - first) / 86_400_000);
}
