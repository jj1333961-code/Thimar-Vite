import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import {
  ORT_LOADER_BYTES,
  ORT_LOADER_FILE,
  ORT_LOADER_SHA256,
  ORT_WASM_BYTES,
  ORT_WASM_FILE,
  ORT_WASM_SHA256,
  ensureOrtWasm,
  ortWasmBases,
  ortWasmCacheKey,
  resetOrtWasmMemo,
  verifyOrtBytes,
} from "../src/lib/ortWasm.ts";

const DIST = resolve("node_modules/onnxruntime-web/dist");
const wasmBytes = new Uint8Array(readFileSync(resolve(DIST, ORT_WASM_FILE)));
const loaderBytes = new Uint8Array(readFileSync(resolve(DIST, ORT_LOADER_FILE)));

function memoryCaches() {
  const stores = new Map();
  return {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async match(key) {
          const value = store.get(String(key));
          return value ? new Response(value) : undefined;
        },
        async put(key, response) {
          store.set(String(key), await response.arrayBuffer());
        },
        async delete(key) {
          return store.delete(String(key));
        },
      };
    },
    size(name = "thimar-ort-wasm-v2") {
      return stores.get(name)?.size ?? 0;
    },
  };
}

test("the pinned sizes and hashes match the installed onnxruntime-web", () => {
  assert.equal(statSync(resolve(DIST, ORT_WASM_FILE)).size, ORT_WASM_BYTES);
  assert.equal(createHash("sha256").update(wasmBytes).digest("hex"), ORT_WASM_SHA256);
  assert.equal(statSync(resolve(DIST, ORT_LOADER_FILE)).size, ORT_LOADER_BYTES);
  assert.equal(createHash("sha256").update(loaderBytes).digest("hex"), ORT_LOADER_SHA256);
});

test("verifyOrtBytes accepts the real file and rejects size or hash changes", async () => {
  const buffer = wasmBytes.buffer.slice(0);
  assert.equal(await verifyOrtBytes(buffer, ORT_WASM_BYTES, ORT_WASM_SHA256), true);
  assert.equal(await verifyOrtBytes(buffer, ORT_WASM_BYTES - 1, ORT_WASM_SHA256), false);
  assert.equal(await verifyOrtBytes(buffer, ORT_WASM_BYTES, "0".repeat(64)), false);
});

test("first load downloads once, verifies, and caches; second load uses only cache", async () => {
  const fakeCaches = memoryCaches();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = fakeCaches;

  let requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).endsWith(ORT_WASM_FILE)) {
      return new Response(wasmBytes, { headers: { "Content-Type": "application/wasm" } });
    }
    if (String(url).endsWith(ORT_LOADER_FILE)) {
      return new Response(loaderBytes, { headers: { "Content-Type": "text/javascript" } });
    }
    return new Response("missing", { status: 404 });
  };

  try {
    resetOrtWasmMemo();
    const first = await ensureOrtWasm();
    assert.match(first.wasm, /^blob:/);
    assert.match(first.mjs, /^blob:/);
    assert.deepEqual(requests, [
      `${ortWasmBases()[0]}/${ORT_WASM_FILE}`,
      `${ortWasmBases()[0]}/${ORT_LOADER_FILE}`,
    ]);
    assert.equal(fakeCaches.size(), 2);

    // تشغيل جديد: الذاكرة المؤقتة وحدها، بلا أي طلب شبكة.
    resetOrtWasmMemo();
    requests = [];
    globalThis.fetch = async () => {
      throw new Error("no network allowed");
    };
    const second = await ensureOrtWasm();
    assert.match(second.wasm, /^blob:/);
    assert.equal(requests.length, 0);
    assert.equal(ortWasmCacheKey(ORT_WASM_FILE), `https://ort-wasm.thimar.invalid/${ORT_WASM_FILE}`);
  } finally {
    globalThis.caches = originalCaches;
    globalThis.fetch = originalFetch;
    resetOrtWasmMemo();
  }
});

test("a corrupted cache entry is dropped and the file is fetched again", async () => {
  const fakeCaches = memoryCaches();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = fakeCaches;
  const cache = await fakeCaches.open("thimar-ort-wasm-v2");
  await cache.put(ortWasmCacheKey(ORT_WASM_FILE), new Response(new Uint8Array([1, 2, 3])));

  let fetched = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith(ORT_WASM_FILE)) {
      fetched += 1;
      return new Response(wasmBytes);
    }
    return new Response(loaderBytes);
  };

  try {
    resetOrtWasmMemo();
    const paths = await ensureOrtWasm();
    assert.match(paths.wasm, /^blob:/);
    assert.equal(fetched, 1);
  } finally {
    globalThis.caches = originalCaches;
    globalThis.fetch = originalFetch;
    resetOrtWasmMemo();
  }
});

test("a bad hash from one source falls through to the next source", async () => {
  const fakeCaches = memoryCaches();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = fakeCaches;
  const bases = ortWasmBases();
  const seen = [];
  globalThis.fetch = async (url) => {
    const text = String(url);
    seen.push(text);
    if (text === `${bases[0]}/${ORT_WASM_FILE}`) return new Response(new Uint8Array([9, 9, 9]));
    if (text.endsWith(ORT_WASM_FILE)) return new Response(wasmBytes);
    if (text.endsWith(ORT_LOADER_FILE)) return new Response(loaderBytes);
    return new Response("missing", { status: 404 });
  };

  try {
    resetOrtWasmMemo();
    const paths = await ensureOrtWasm();
    assert.match(paths.wasm, /^blob:/);
    assert.ok(seen.includes(`${bases[1]}/${ORT_WASM_FILE}`), "second source must be tried");
  } finally {
    globalThis.caches = originalCaches;
    globalThis.fetch = originalFetch;
    resetOrtWasmMemo();
  }
});

test("fails closed when no source serves a valid wasm", async () => {
  const fakeCaches = memoryCaches();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = fakeCaches;
  globalThis.fetch = async () => new Response("nope", { status: 404 });
  try {
    resetOrtWasmMemo();
    await assert.rejects(() => ensureOrtWasm(), /تعذّر تحميل ملف ONNX WASM/);
  } finally {
    globalThis.caches = originalCaches;
    globalThis.fetch = originalFetch;
    resetOrtWasmMemo();
  }
});
