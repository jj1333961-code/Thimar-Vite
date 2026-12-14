/**
 * فحص شامل لمحرّك التحدي على نص القرآن المحلي.
 * يبني الوحدة نفسها التي تُنشر (src/lib/duel.ts) عبر esbuild، ثم يفحص
 * 114 سورة × 3 مستويات + 30 جزءًا × 3 مستويات + القرآن كاملًا.
 *
 *   node scripts/duel-full-audit.mjs [--json out.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = await build({
  entryPoints: [resolve(root, "src/lib/duelAudit.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  target: "node20",
  logLevel: "silent",
  define: { "import.meta.env.BASE_URL": '"/"' },
});
const bundlePath = join(tmpdir(), "duel-audit-bundle.mjs");
writeFileSync(bundlePath, bundle.outputFiles[0].text);
const { auditWithText } = await import(pathToFileURL(bundlePath).href);

const raw = gunzipSync(readFileSync(resolve(root, "public/quran/hafs/text.json.gz"))).toString("utf8");
const text = JSON.parse(raw);
const report = await auditWithText(text, { includeFull: true });

const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > -1 && process.argv[jsonIndex + 1]) {
  writeFileSync(resolve(root, process.argv[jsonIndex + 1]), JSON.stringify(report, null, 1));
}

const byKind = (kind) => report.rows.filter((row) => row.scopeKind === kind);
const summarize = (rows) => ({
  rows: rows.length,
  questions: rows.reduce((total, row) => total + row.produced, 0),
  errors: rows.reduce((total, row) => total + row.errors, 0),
  insufficient: rows.filter((row) => row.produced < row.requested).length,
  missing: rows.filter((row) => row.missingTypes.length > 0).length,
  unbalanced: rows.filter((row) => row.produced === row.requested && row.maxTypeGap > 1).length,
});

console.log(JSON.stringify({
  ok: report.ok,
  totals: report.totals,
  determinism: report.determinism,
  surahs: summarize(byKind("surah")),
  juzs: summarize(byKind("juz")),
  full: summarize(byKind("full")),
  insufficientRows: report.rows.filter((row) => row.produced < row.requested)
    .map((row) => `${row.scope} · ${row.level}: ${row.produced}/${row.requested}`),
  sampleIssues: report.issues.slice(0, 20),
}, null, 2));
