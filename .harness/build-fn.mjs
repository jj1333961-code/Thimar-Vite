import * as esbuild from "esbuild";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const supabaseEntry = require.resolve("@supabase/supabase-js");

const names = process.argv.slice(2);
if (!names.length) {
  console.error("usage: node build-fn.mjs <fn> [fn...]");
  process.exit(1);
}

const aliasSupabase = {
  name: "alias-supabase-js",
  setup(build) {
    build.onResolve({ filter: /^https:\/\/esm\.sh\/@supabase\/supabase-js/ }, () => ({
      path: supabaseEntry,
    }));
  },
};

for (const name of names) {
  await esbuild.build({
    entryPoints: [`supabase/functions/${name}/index.ts`],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outfile: `.deploy-functions/${name}.js`,
    plugins: [aliasSupabase],
    minify: false,
    logLevel: "warning",
  });
  console.log("built", name);
}
