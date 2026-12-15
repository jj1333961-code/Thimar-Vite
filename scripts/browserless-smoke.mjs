// Browserless managed browsers for the Playwright QA flow.
// Connects over CDP (wss://…browserless.io?token=…) instead of launching a local
// browser, so the same Playwright workflow runs on any machine or in CI.
// The token is read from BROWSERLESS_TOKEN (process env, then .env) and is never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

// US West; set BROWSERLESS_ENDPOINT to pick another region (e.g. production-lon).
const DEFAULT_ENDPOINT = "wss://production-sfo.browserless.io";
const DEFAULT_URL = "https://example.com/";

// Minimal .env reader: existing process env always wins, so `BROWSERLESS_TOKEN=… npm run …` works.
function loadEnvFile(file = ".env") {
  const full = path.resolve(file);
  if (!fs.existsSync(full)) return;
  for (const raw of fs.readFileSync(full, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

function redact(text, token) {
  const out = String(text);
  return token ? out.split(token).join("***") : out;
}

export function browserlessEndpoint(token) {
  const base = (process.env.BROWSERLESS_ENDPOINT ?? DEFAULT_ENDPOINT).trim().replace(/\/$/, "");
  return `${base}?token=${encodeURIComponent(token)}`;
}

// Anything printed or thrown from here goes through redact() so a failed handshake
// cannot leak the token into logs or a CI transcript.
export async function connectBrowserless() {
  loadEnvFile();
  const token = (process.env.BROWSERLESS_TOKEN ?? "").trim();
  if (!token) {
    throw new Error(
      "BROWSERLESS_TOKEN is empty: create a token at https://browserless.io/account/ and put it in .env",
    );
  }
  const endpoint = browserlessEndpoint(token);
  try {
    const browser = await chromium.connectOverCDP(endpoint);
    return { browser, endpoint: redact(endpoint, token) };
  } catch (error) {
    throw new Error(`Browserless connection failed (${redact(endpoint, token)}): ${redact(error?.message ?? error, token)}`);
  }
}

export async function runSamplePage(url = DEFAULT_URL) {
  const { browser, endpoint } = await connectBrowserless();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const title = await page.title();
    console.log("endpoint", endpoint);
    console.log("browser ", browser.version());
    console.log("status  ", response?.status() ?? "n/a");
    console.log("title   ", title);
    console.log("url     ", page.url());
    return { title, status: response?.status() ?? null };
  } finally {
    await browser.close();
  }
}

function cliUrl(argv) {
  const i = argv.indexOf("--url");
  return i > -1 && argv[i + 1] ? argv[i + 1] : DEFAULT_URL;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSamplePage(cliUrl(process.argv.slice(2))).catch((error) => {
    console.error("browserless smoke failed:", error?.message ?? error);
    process.exitCode = 1;
  });
}
