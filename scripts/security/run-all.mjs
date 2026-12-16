#!/usr/bin/env node
/**
 * مشغّل الفحص الأمني والجودة المستمر.
 * ينفّذ الفحوص المحلية والاختبارات والبناء، ثم يكتب تقريرًا مؤرخًا في
 * security/reports/. لا يتصل بـ Supabase ولا يعدّل أي بيانات.
 *
 *   node scripts/security/run-all.mjs
 *   RUN_NPM_AUDIT=1 node scripts/security/run-all.mjs   # يضيف فحص الاعتماديات
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";

const ROOT = new URL("../../", import.meta.url).pathname;
const startedAt = new Date();
const steps = [];
let failed = 0;

function run(name, command, args, options = {}) {
  const begin = Date.now();
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeout ?? 240_000,
  });
  const ok = result.status === 0;
  if (!ok) failed += 1;
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  steps.push({
    name,
    ok,
    exitCode: result.status ?? -1,
    seconds: Math.round((Date.now() - begin) / 100) / 10,
    outputTail: output.slice(-1500),
  });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} (${result.status ?? "timeout"})`);
  if (!ok) console.error(output.split("\n").slice(-25).join("\n"));
}

function git(args) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

run("secret-scan", process.execPath, ["scripts/security/scan-secrets.mjs"]);
run("hardening-checks", process.execPath, ["scripts/security/check-hardening.mjs"]);
run("migration-pglite", process.execPath, ["scripts/security/test-migration-pglite.mjs"]);
run("security-regression", process.execPath, [
  "--test",
  "tests/security-regression.test.mjs",
  "tests/edge-functions-security.test.mjs",
  "tests/differential-update.test.mjs",
  "tests/differential-engine.test.mjs",
  "tests/cumulative-update.test.mjs",
  "tests/duel-prefs.test.mjs",
  "tests/duel-log.test.mjs",
]);
run("typecheck", "npm", ["run", "typecheck"]);
run("build", "npm", ["run", "build"], { timeout: 300_000 });
if (process.env.RUN_NPM_AUDIT === "1") {
  run("npm-audit-high", "npm", ["audit", "--audit-level=high"], { timeout: 120_000 });
} else {
  steps.push({ name: "npm-audit-high", ok: true, skipped: true, note: "شغّل مع RUN_NPM_AUDIT=1 أو في CI" });
}

const sha = git(["rev-parse", "--short", "HEAD"]) || "unknown";
const branch = git(["branch", "--show-current"]) || "unknown";
const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
const report = {
  generatedAt: startedAt.toISOString(),
  commit: sha,
  branch,
  host: hostname(),
  ok: failed === 0,
  failedSteps: steps.filter((step) => !step.ok).map((step) => step.name),
  steps,
};

const outDir = ROOT + "security/reports";
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/latest.json`, `${JSON.stringify(report, null, 2)}\n`);
const md = [
  `# تقرير الفحص الأمني والجودة — ${startedAt.toISOString()}`,
  "",
  `- الحالة: ${report.ok ? "ناجح ✅" : "فاشل ❌"}`,
  `- الفرع: \`${branch}\` — الالتزام: \`${sha}\``,
  `- الخطوات الفاشلة: ${report.failedSteps.length ? report.failedSteps.join(", ") : "لا شيء"}`,
  "",
  "| الفحص | النتيجة | الزمن (ث) |",
  "|---|---|---|",
  ...steps.map((step) => `| ${step.name} | ${step.skipped ? "متجاوز" : step.ok ? "ناجح" : "فاشل"} | ${step.seconds ?? "-"} |`),
  "",
  report.ok ? "لا توجد مشكلات جديدة." : "أوقف النشر حتى تُعالج الفحوص الفاشلة أعلاه. التفاصيل في `latest.json` وفي سجل التشغيل.",
  "",
].join("\n");
writeFileSync(`${outDir}/${stamp}.md`, md);
writeFileSync(`${outDir}/latest.md`, md);

if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${md}\n`);
  } catch { /* ignore */ }
}

if (!report.ok) {
  console.error(`SECURITY_GATE_FAILED: ${report.failedSteps.join(", ")}. راجع security/reports/latest.md ثم أعد الفحص.`);
  process.exit(1);
}
console.log("SECURITY_GATE_OK");
