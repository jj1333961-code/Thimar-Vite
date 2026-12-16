import { readFileSync, readdirSync } from "node:fs";
const f = readdirSync("dist/assets").find((n) => /^index-.*\.js$/.test(n));
const js = readFileSync(`dist/assets/${f}`, "utf8");
const url = js.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0];
const key = js.match(/eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}/)?.[0];
const res = await fetch(`${url}/rest/v1/rpc/thimar_quran_bank_batch`, {
  method: "POST",
  headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
  body: JSON.stringify({ p_token: "verify-anon", p_level: 6, p_limit: 3, p_random: false, p_surah: 18 }),
});
console.log(res.status, (await res.text()).slice(0, 400));
