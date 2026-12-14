/**
 * أدوات مشتركة لمحرك المتشابهات الآلي.
 * لا يُستخدم الذكاء الاصطناعي هنا: كل شيء محسوب من نص المصحف.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const AUTO_DIR = join(ROOT, "data/mutashabihat/auto");
export const INDEX_FILE = join(AUTO_DIR, "mushaf-index.json");
export const HAFS_APP = join(ROOT, "public/quran/hafs/text.json.gz");
export const HAFS_CROSS = join(ROOT, "data/mutashabihat/sources/hafs.json.gz");

export const DIACRITICS =
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF\u0640]/g;

export function normalizeWord(word) {
  return String(word ?? "")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ء/g, "")
    .replace(/[^\u0621-\u064A]/g, "")
    .trim();
}

export function normalizeTokens(tokens) {
  return tokens.map(normalizeWord).filter(Boolean);
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function fileHash(path) {
  return sha256(readFileSync(path));
}

export function contentHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 20);
}

export function readJsonGz(path) {
  return JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
}

/** كلمات الوقف التي لا تصلح وحدها دليلًا على تشابه مميز. */
export const STOP = new Set([
  "ما", "في", "من", "علي", "الي", "عن", "ان", "اذا", "كان", "ذلك", "هذا", "هو", "هم",
  "الذين", "لكل", "ويل", "وانه", "انه", "الا", "لا", "ثم", "قد", "كل", "بما", "لما",
  "به", "له", "لهم", "فيه", "منه", "عنه", "انه", "انهم", "وما", "ومن", "وفي", "ولا",
  "قال", "قالوا", "يا", "ايها", "رب", "ربنا", "الله", "الرحمن", "الرحيم",
]);

/**
 * محاذاة عامة بين قائمتين من الرموز.
 * تعيد العمليات: equal / substitute / delete / insert.
 */
export function align(a, b) {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const at = i * width + j;
      if (a[i - 1] === b[j - 1]) table[at] = table[(i - 1) * width + (j - 1)] + 1;
      else table[at] = Math.max(table[(i - 1) * width + j], table[i * width + (j - 1)]);
    }
  }
  const matches = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      matches.push([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (table[(i - 1) * width + j] >= table[i * width + (j - 1)]) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  matches.reverse();

  const ops = [];
  let ai = 0;
  let bi = 0;
  for (const [ma, mb] of matches) {
    const gapA = ma - ai;
    const gapB = mb - bi;
    const paired = Math.min(gapA, gapB);
    for (let k = 0; k < paired; k += 1) {
      ops.push({ op: "substitute", a: a[ai + k], b: b[bi + k], ai: ai + k, bi: bi + k });
    }
    for (let k = paired; k < gapA; k += 1) {
      ops.push({ op: "delete", a: a[ai + k], b: null, ai: ai + k, bi: bi + paired });
    }
    for (let k = paired; k < gapB; k += 1) {
      ops.push({ op: "insert", a: null, b: b[bi + k], ai: ai + paired, bi: bi + k });
    }
    ops.push({ op: "equal", a: a[ma], b: b[mb], ai: ma, bi: mb });
    ai = ma + 1;
    bi = mb + 1;
  }
  const gapA = n - ai;
  const gapB = m - bi;
  const paired = Math.min(gapA, gapB);
  for (let k = 0; k < paired; k += 1) {
    ops.push({ op: "substitute", a: a[ai + k], b: b[bi + k], ai: ai + k, bi: bi + k });
  }
  for (let k = paired; k < gapA; k += 1) {
    ops.push({ op: "delete", a: a[ai + k], b: null, ai: ai + k, bi: bi + paired });
  }
  for (let k = paired; k < gapB; k += 1) {
    ops.push({ op: "insert", a: null, b: b[bi + k], ai: ai + paired, bi: bi + k });
  }

  const matchesCount = matches.length;
  const similarity = n + m === 0 ? 1 : (2 * matchesCount) / (n + m);
  /* الكلمات المشتركة بغض النظر عن الترتيب. */
  const counts = new Map();
  for (const token of a) counts.set(token, (counts.get(token) ?? 0) + 1);
  let common = 0;
  for (const token of b) {
    const count = counts.get(token) ?? 0;
    if (count > 0) {
      common += 1;
      counts.set(token, count - 1);
    }
  }
  /* كلمات مشتركة خرجت من التتابع المتزايد = إعادة ترتيب. */
  const moved = common - matchesCount;
  let inversions = 0;
  for (let x = 0; x < matches.length; x += 1) {
    for (let y = x + 1; y < matches.length; y += 1) {
      if (matches[y][1] < matches[x][1]) inversions += 1;
    }
  }
  const reordered = moved > 0 || inversions > 0;
  const substitutions = ops.filter((op) => op.op === "substitute").length;
  const deletions = ops.filter((op) => op.op === "delete").length;
  const insertions = ops.filter((op) => op.op === "insert").length;
  return {
    ops,
    matches,
    matchesCount,
    similarity: Number(similarity.toFixed(4)),
    substitutions,
    deletions,
    insertions,
    moved,
    common,
    inversions,
    reordered,
  };
}

/** أطول مقطع متصل مشترك، بخوارزمية مستقلة عن المحاذاة. */
export function longestRun(a, b) {
  let best = { length: 0, startA: 0, startB: 0 };
  const prev = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const saved = prev[j];
      if (a[i - 1] === b[j - 1] && a[i - 1].length > 0) {
        prev[j] = diagonal + 1;
        if (prev[j] > best.length) {
          best = { length: prev[j], startA: i - prev[j], startB: j - prev[j] };
        }
      } else {
        prev[j] = 0;
      }
      diagonal = saved;
    }
  }
  return best;
}

export function findRun(haystack, needle) {
  if (!needle.length) return -1;
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let k = 0; k < needle.length; k += 1) {
      if (haystack[i + k] !== needle[k]) continue outer;
    }
    return i;
  }
  return -1;
}

export function sortedRef(s, a) {
  return `${s}:${a}`;
}

export function refOf(position) {
  return `${position.surah}:${position.ayah}`;
}

export function words(text) {
  return String(text ?? "").split(/\s+/).filter(Boolean);
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
