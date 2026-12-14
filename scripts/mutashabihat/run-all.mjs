#!/usr/bin/env node
/**
 * تشغيل منظومة المتشابهات كاملة دون تدخل بشري.
 *
 * verify-text → detect → thematic → questions → verify → publish → verify --bank
 *
 * أي فشل يوقف السلسلة. يكتب سجل تشغيل في data/mutashabihat/auto/run-log.jsonl.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { AUTO_DIR, contentHash } from "./lib.mjs";

const runId = new Date().toISOString().replace(/[:.]/g, "-");
const started = Date.now();

function run(script, args = []) {
  const at = Date.now();
  const output = execFileSync(process.execPath, [join(AUTO_DIR, "..", "..", "..", "scripts/mutashabihat", script), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { script, ms: Date.now() - at, output: output.trim() };
}

const stages = [];
try {
  stages.push(run("verify-text.mjs"));
  stages.push(run("detect.mjs"));
  stages.push(run("thematic.mjs"));
  stages.push(run("build-questions.mjs"));
  stages.push(run("verify-auto.mjs"));
  stages.push(run("publish.mjs"));
  stages.push(run("verify-auto.mjs", ["--bank"]));
} catch (error) {
  const record = {
    run_id: runId,
    at: new Date().toISOString(),
    ok: false,
    ms: Date.now() - started,
    failed: error.stdout?.toString?.().slice(-4000) || error.message,
    stages: stages.map((stage) => stage.script),
  };
  appendFileSync(join(AUTO_DIR, "run-log.jsonl"), `${JSON.stringify(record)}\n`);
  console.error(record.failed);
  process.exit(1);
}

const text = JSON.parse(readFileSync(join(AUTO_DIR, "text-report.json"), "utf8"));
const detect = JSON.parse(readFileSync(join(AUTO_DIR, "detect-report.json"), "utf8"));
const questions = JSON.parse(readFileSync(join(AUTO_DIR, "questions-report.json"), "utf8"));
const verify = JSON.parse(readFileSync(join(AUTO_DIR, "verify-report.json"), "utf8"));
const manifest = JSON.parse(
  readFileSync(join(AUTO_DIR, "..", "..", "..", "public/duel-bank/mutashabihat-manifest.json"), "utf8"),
);

const record = {
  run_id: runId,
  at: new Date().toISOString(),
  ok: true,
  ms: Date.now() - started,
  index_hash: text.source.app_sha256,
  records: detect.total,
  groups: detect.groups,
  pairs: detect.pairs,
  patterns: detect.by_pattern,
  questions: questions.total,
  kinds: questions.kinds,
  surahs: questions.surahs_covered,
  thematic: verify.thematic,
  published_items: manifest.items,
  published_sha256: manifest.sha256,
  previous_sha256: manifest.previous_sha256,
  stages: stages.map((stage) => ({ script: stage.script, ms: stage.ms })),
  content_hash: contentHash({ records: detect.total, questions: questions.total, sha: manifest.sha256 }),
};
appendFileSync(join(AUTO_DIR, "run-log.jsonl"), `${JSON.stringify(record)}\n`);
writeFileSync(join(AUTO_DIR, "last-run.json"), JSON.stringify(record, null, 2));

console.log(
  JSON.stringify(
    {
      ok: true,
      run_id: runId,
      seconds: Math.round(record.ms / 100) / 10,
      records: record.records,
      questions: record.questions,
      kinds: record.kinds,
      published_sha256: record.published_sha256,
    },
    null,
    2,
  ),
);
