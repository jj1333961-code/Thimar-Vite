/**
 * فحص تتبّع Logmoth لاستدعاء الذكاء الاصطناعي في الخادم (worker-trace.js).
 *
 * offline (بلا شبكة وبلا أي إعدادات حقيقية):
 *   node --test tests/logmoth-trace.test.mjs
 *
 * live (للمطوّر فقط، بمفاتيح محلية في بيئة الخادم):
 *   LOGMOTH_INSTANCE_URL=https://YOUR-INSTANCE.logmoth.sh \
 *   LOGMOTH_INGEST_KEY=... \
 *   node tests/logmoth-trace.test.mjs --live
 *   # اختياري للتحقق التلقائي بمفتاح قراءة منفصل:
 *   LOGMOTH_READ_KEY=...
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  LOGMOTH_BATCH_PATH,
  LOGMOTH_NAMESPACE,
  createLogmothTracer,
  newLogmothRequestId,
  parseLogmothOrigin,
  readLogmothIngestConfig,
} from "../worker-trace.js";

const TEST_ORIGIN = "https://demo-instance.logmoth.sh";
const TEST_INGEST_KEY = "test-ingest-key-not-real";
const TEST_READ_KEY = "test-read-key-not-real";
const QUERY_PATH = `/v1/ns/${LOGMOTH_NAMESPACE}/query`;

function acceptedResponse(count, prefix = "opaque-event") {
  return new Response(
    JSON.stringify({
      accepted: count,
      events: Array.from({ length: count }, (_, index) => ({
        event_id: `${prefix}-${index}`,
        committed_at: "2026-12-18T00:00:00Z",
        duplicate: false,
      })),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function syntheticFields(overrides = {}) {
  return {
    requestId: "req-synthetic-1",
    operation: "ai.chat",
    model: "test-model",
    status: "ok",
    durationMs: 42.5,
    stream: false,
    steps: [{ name: "ai.chat", model: "test-model", status: "ok", stream: false }],
    ...overrides,
  };
}

// استعلام القراءة يعيش في هذا الفحص فقط (لا يدخل تطبيق Worker) ويستعمل مفتاح قراءة منفصلًا.
async function queryLogmoth({ origin, readKey, requestId, transport = globalThis.fetch }) {
  const base = parseLogmothOrigin(origin);
  if (!base) throw new Error("invalid Logmoth origin");
  if (typeof readKey !== "string" || !readKey.trim()) throw new Error("LOGMOTH_READ_KEY is required for query");
  const response = await transport(`${base}${QUERY_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${readKey.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      where: [{ attr: "request_id", eq: requestId }],
      include: { attrs: "*", payloads: ["trace"] },
      page_size: 5,
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error("Logmoth query refused a redirect");
  }
  if (response.status === 404) return { events: [], next_cursor: null };
  if (response.status !== 200) throw new Error(`Logmoth query failed with status ${response.status}`);
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Logmoth query returned an unreadable body");
  }
  return {
    events: Array.isArray(body?.events) ? body.events : [],
    next_cursor: body?.next_cursor ?? null,
  };
}

function verifyTraceEvent(result, { eventId, requestId, expectedTrace }) {
  const events = Array.isArray(result?.events) ? result.events : [];
  for (const event of events) {
    if (event?.event_id !== eventId) continue;
    if (event?.attrs?.request_id !== requestId) continue;
    try {
      assert.deepStrictEqual(event?.payloads?.trace, expectedTrace);
    } catch {
      continue;
    }
    return { verified: true, eventId: event.event_id };
  }
  return { verified: false, reason: "no event matched event_id, request_id and trace payload" };
}

if (process.argv.includes("--live")) {
  await runLive();
} else {
  registerOfflineTests();
}

function registerOfflineTests() {
  test("origin validation accepts only one https label under logmoth.sh", () => {
    assert.equal(parseLogmothOrigin(TEST_ORIGIN), TEST_ORIGIN);
    assert.equal(parseLogmothOrigin(`${TEST_ORIGIN}/`), TEST_ORIGIN);
    const rejected = [
      "http://demo-instance.logmoth.sh",
      "https://a.b.logmoth.sh",
      "https://logmoth.sh",
      "https://demo-instance.logmoth.sh:8443",
      "https://user:pass@demo-instance.logmoth.sh",
      "https://demo-instance.logmoth.sh/v1",
      "https://demo-instance.logmoth.sh?x=1",
      "https://demo-instance.logmoth.sh#frag",
      "https://logmoth.com",
      "https://control.logmoth.sh.example.test",
      "",
      null,
    ];
    for (const value of rejected) assert.equal(parseLogmothOrigin(value), null, String(value));
  });

  test("no send without Logmoth config", async () => {
    let calls = 0;
    const transport = async () => {
      calls += 1;
      return acceptedResponse(1);
    };
    const envs = [
      {},
      { LOGMOTH_INSTANCE_URL: TEST_ORIGIN },
      { LOGMOTH_INGEST_KEY: TEST_INGEST_KEY },
      { LOGMOTH_INSTANCE_URL: "http://demo-instance.logmoth.sh", LOGMOTH_INGEST_KEY: TEST_INGEST_KEY },
      { LOGMOTH_INSTANCE_URL: "https://demo-instance.logmoth.sh/path", LOGMOTH_INGEST_KEY: TEST_INGEST_KEY },
    ];
    for (const env of envs) {
      assert.equal(readLogmothIngestConfig(env), null);
      const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000 });
      assert.equal(tracer.enabled, false);
      assert.equal(tracer.record(syntheticFields()), false);
      assert.deepEqual(await tracer.flush(), []);
      assert.deepEqual(await tracer.close(), []);
    }
    assert.equal(calls, 0);
  });

  test("two events batch to the ingest endpoint with correlation, trace payloads and distinct keys", async () => {
    const calls = [];
    const transport = async (url, init) => {
      calls.push({ url, init });
      return acceptedResponse(2);
    };
    const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
    const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000 });
    assert.equal(tracer.enabled, true);

    const sensitive = "SYNTHETIC-PRIVATE-CONTENT";
    const first = syntheticFields({ requestId: "req-synthetic-a", durationMs: 12.5 });
    first.prompt = sensitive;
    first.response = sensitive;
    first.headers = { Authorization: "Bearer SYNTHETIC-HEADER" };
    const second = syntheticFields({
      requestId: "req-synthetic-b",
      model: "test-model-2",
      status: "upstream_error",
      durationMs: 33,
      stream: true,
      steps: [{ name: "ai.chat", model: "test-model-2", status: "upstream_error", stream: true }],
    });

    assert.equal(tracer.record(first, { includeContent: false, content: { prompt: sensitive, response: sensitive } }), true);
    assert.equal(tracer.record(second), true);

    const receipts = await tracer.flush();
    assert.equal(calls.length, 1);
    const { url, init } = calls[0];
    assert.equal(url, `${TEST_ORIGIN}${LOGMOTH_BATCH_PATH}`);
    assert.ok(url.endsWith("/v1/ns/agent_traces/events:batch"));
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, `Bearer ${TEST_INGEST_KEY}`);
    assert.equal(init.headers["Content-Type"], "application/x-ndjson");
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal);

    const body = init.body;
    assert.ok(!body.includes(sensitive));
    assert.ok(!body.includes("SYNTHETIC-HEADER"));
    assert.ok(!body.includes(TEST_INGEST_KEY));

    const lines = body.split("\n");
    assert.equal(lines.length, 2);
    const events = lines.map((line) => JSON.parse(line));
    for (const event of events) {
      assert.match(event.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      assert.equal(typeof event.idempotency_key, "string");
      assert.ok(event.idempotency_key.length > 0);
      assert.equal(typeof event.attrs.request_id, "string");
      assert.equal(typeof event.attrs.model, "string");
      assert.equal(typeof event.attrs.status, "string");
      assert.equal(typeof event.attrs.duration_ms, "number");
      assert.equal(event.attrs.service, "thimar-worker");
      assert.equal(event.attrs.operation, "ai.chat");
      assert.ok(Array.isArray(event.payloads.trace.steps));
      assert.equal(event.payloads.trace.content, undefined);
    }
    assert.equal(events[0].attrs.request_id, "req-synthetic-a");
    assert.equal(events[1].attrs.request_id, "req-synthetic-b");
    assert.equal(events[0].attrs.duration_ms, 12.5);
    assert.equal(events[1].attrs.status, "upstream_error");
    assert.equal(events[1].attrs.stream, true);
    assert.notEqual(events[0].idempotency_key, events[1].idempotency_key);
    assert.equal(new Set(events.map((event) => event.idempotency_key)).size, 2);
    assert.deepEqual(receipts[0].eventIds, ["opaque-event-0", "opaque-event-1"]);
    assert.equal(tracer.stats().accepted, 2);
    await tracer.close();
  });

  test("prompt and response are included only through the explicit opt-in input", async () => {
    const calls = [];
    const transport = async (url, init) => {
      calls.push({ url, init });
      return acceptedResponse(2);
    };
    const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
    const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000 });
    const prompt = "سؤال تجريبي ثابت";
    const response = "جواب تجريبي ثابت";
    assert.equal(
      tracer.record(syntheticFields({ requestId: "req-opt-in" }), { includeContent: true, content: { prompt, response } }),
      true,
    );
    assert.equal(
      tracer.record(syntheticFields({ requestId: "req-no-content" }), { content: { prompt, response } }),
      true,
    );
    await tracer.flush();
    const events = calls[0].init.body.split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events[0].payloads.trace.content, { prompt, response });
    assert.equal(events[1].payloads.trace.content, undefined);
    assert.ok(!JSON.stringify(events[1].attrs).includes(prompt));
    await tracer.close();
  });

  test("429 backs off, respects Retry-After and resends identical bytes and keys", async () => {
    const calls = [];
    const transport = async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: "backpressure" }), {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      return acceptedResponse(2);
    };
    const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
    const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000, retryBaseMs: 0 });
    assert.equal(tracer.record(syntheticFields({ requestId: "req-retry-a" })), true);
    assert.equal(tracer.record(syntheticFields({ requestId: "req-retry-b" })), true);
    const receipts = await tracer.flush();

    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, calls[1].url);
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(Buffer.from(calls[0].init.body, "utf8"), Buffer.from(calls[1].init.body, "utf8"));
    assert.deepEqual(calls[0].init.headers, calls[1].init.headers);
    assert.equal(calls[0].init.redirect, "manual");
    const retriedKeys = calls[1].init.body.split("\n").map((line) => JSON.parse(line).idempotency_key);
    assert.equal(new Set(retriedKeys).size, 2);
    assert.deepEqual(receipts[0].eventIds, ["opaque-event-0", "opaque-event-1"]);

    const stats = tracer.stats();
    assert.equal(stats.rate_limited, 1);
    assert.equal(stats.retries, 1);
    assert.equal(stats.accepted, 2);
    assert.ok(!JSON.stringify(stats).includes(TEST_INGEST_KEY));
    await tracer.close();
  });

  test("retries are bounded and drops are counted without leaking config", async () => {
    let calls = 0;
    const transport = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: "backpressure" }), {
        status: 429,
        headers: { "retry-after": "0" },
      });
    };
    const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
    const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000, retryBaseMs: 0, maxRetries: 2 });
    assert.equal(tracer.record(syntheticFields({ requestId: "req-bounded" })), true);
    await tracer.flush();
    assert.equal(calls, 3);
    const stats = tracer.stats();
    assert.equal(stats.dropped.retries_exhausted, 1);
    assert.equal(stats.accepted, 0);
    assert.ok(!JSON.stringify(stats).includes(TEST_INGEST_KEY));
    await tracer.close();
  });

  test("redirects and non-retryable rejections are refused without retry", async () => {
    for (const status of [302, 400, 401, 403, 422]) {
      let calls = 0;
      const transport = async () => {
        calls += 1;
        return new Response(JSON.stringify({ error: "nope" }), {
          status,
          headers: status === 302 ? { location: "https://evil.example/collect" } : {},
        });
      };
      const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
      const tracer = createLogmothTracer(env, { transport, flushDelayMs: 10_000, retryBaseMs: 0, maxRetries: 3 });
      assert.equal(tracer.record(syntheticFields({ requestId: `req-${status}` })), true);
      await tracer.flush();
      assert.equal(calls, 1, `status ${status}`);
      assert.equal(tracer.stats().dropped.rejected, 1, `status ${status}`);
      await tracer.close();
    }
  });

  test("queue bounds drop safely and count the reason", async () => {
    const calls = [];
    const transport = async (url, init) => {
      calls.push({ url, init });
      return acceptedResponse(2);
    };
    const env = { LOGMOTH_INSTANCE_URL: TEST_ORIGIN, LOGMOTH_INGEST_KEY: TEST_INGEST_KEY };
    const tracer = createLogmothTracer(env, {
      transport,
      flushDelayMs: 10_000,
      maxQueueEvents: 2,
      maxBatchEvents: 10,
    });
    assert.equal(tracer.record(syntheticFields({ requestId: "req-q1" })), true);
    assert.equal(tracer.record(syntheticFields({ requestId: "req-q2" })), true);
    assert.equal(tracer.record(syntheticFields({ requestId: "req-q3" })), false);
    assert.equal(tracer.stats().dropped.queue_full, 1);
    await tracer.flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.body.split("\n").length, 2);
    await tracer.close();
  });

  test("query uses only the read key, inspects payloads and verifies event identity", async () => {
    const calls = [];
    const expectedTrace = {
      steps: [{ name: "ai.chat", model: "test-model", status: "ok", stream: false }],
      content: { prompt: "سؤال تجريبي", response: "جواب تجريبي" },
    };
    const goodEvent = {
      event_id: "opaque-event-id-1",
      ts: "2026-12-18T00:00:00Z",
      attrs: { request_id: "req-query-1", status: "ok", model: "test-model" },
      payloads: { trace: expectedTrace },
    };
    const queryTransport = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ events: [goodEvent], next_cursor: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await queryLogmoth({
      origin: TEST_ORIGIN,
      readKey: TEST_READ_KEY,
      requestId: "req-query-1",
      transport: queryTransport,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${TEST_ORIGIN}${QUERY_PATH}`);
    assert.ok(calls[0].url.endsWith("/v1/ns/agent_traces/query"));
    const init = calls[0].init;
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, `Bearer ${TEST_READ_KEY}`);
    assert.notEqual(init.headers.Authorization, `Bearer ${TEST_INGEST_KEY}`);
    assert.equal(init.headers["Content-Type"], "application/json");
    assert.equal(init.redirect, "manual");
    const body = JSON.parse(init.body);
    assert.deepEqual(body.where, [{ attr: "request_id", eq: "req-query-1" }]);
    assert.deepEqual(body.include, { attrs: "*", payloads: ["trace"] });
    assert.equal(body.page_size, 5);
    assert.deepEqual(result.events[0].payloads.trace, expectedTrace);

    const target = { eventId: "opaque-event-id-1", requestId: "req-query-1", expectedTrace };
    assert.equal(verifyTraceEvent(result, target).verified, true);

    const wrongEventId = { ...goodEvent, event_id: "opaque-event-id-2" };
    const wrongRequestId = { ...goodEvent, attrs: { ...goodEvent.attrs, request_id: "req-query-other" } };
    const wrongPayload = {
      ...goodEvent,
      payloads: { trace: { ...expectedTrace, content: { prompt: "changed", response: "changed" } } },
    };
    const noPayloads = { ...goodEvent, payloads: {} };
    for (const mismatch of [wrongEventId, wrongRequestId, wrongPayload, noPayloads]) {
      const verdict = verifyTraceEvent({ events: [mismatch] }, target);
      assert.equal(verdict.verified, false);
      assert.equal(typeof verdict.reason, "string");
    }
    const empty = verifyTraceEvent({ events: [] }, target);
    assert.equal(empty.verified, false);
  });

  test("query refuses redirects and does not dump error bodies", async () => {
    const target = { origin: TEST_ORIGIN, readKey: TEST_READ_KEY, requestId: "req-query-redirect" };
    await assert.rejects(
      () =>
        queryLogmoth({
          ...target,
          transport: async () =>
            new Response(null, { status: 302, headers: { location: "https://evil.example/collect" } }),
        }),
      /redirect/,
    );
    await assert.rejects(
      () =>
        queryLogmoth({
          ...target,
          transport: async () =>
            new Response(JSON.stringify({ error: "secret detail", detail: "RAW-BODY" }), { status: 401 }),
        }),
      (error) => {
        assert.match(error.message, /status 401/);
        assert.ok(!error.message.includes("RAW-BODY"));
        return true;
      },
    );
    await assert.rejects(
      () => queryLogmoth({ ...target, origin: "http://demo-instance.logmoth.sh" }),
      /invalid Logmoth origin/,
    );
  });
}

async function runLive() {
  const env = {
    LOGMOTH_INSTANCE_URL: process.env.LOGMOTH_INSTANCE_URL,
    LOGMOTH_INGEST_KEY: process.env.LOGMOTH_INGEST_KEY,
  };
  const config = readLogmothIngestConfig(env);
  if (!config) {
    console.error("live mode needs LOGMOTH_INSTANCE_URL and LOGMOTH_INGEST_KEY in the local server environment.");
    process.exitCode = 1;
    return;
  }

  const requestId = newLogmothRequestId();
  const prompt = "Thimar sample prompt: reply with the word hello.";
  const response = "hello";
  const model = "logmoth-sample";
  const steps = [{ name: "ai.chat", model, status: "ok", stream: false }];
  const expectedTrace = { steps, content: { prompt, response } };

  const tracer = createLogmothTracer(env);
  const queued = tracer.record(
    {
      requestId,
      operation: "ai.chat",
      model,
      status: "ok",
      durationMs: 1,
      stream: false,
      steps,
    },
    { includeContent: true, content: { prompt, response } },
  );
  if (!queued) {
    console.error("sample event was not queued; check the Logmoth settings.");
    process.exitCode = 1;
    return;
  }

  const receipts = await tracer.close();
  const eventIds = receipts.flatMap((receipt) => receipt.eventIds);
  if (eventIds.length !== 1 || typeof eventIds[0] !== "string" || !eventIds[0]) {
    console.error("ingest was not accepted; nothing verified.");
    console.error(JSON.stringify(tracer.stats()));
    process.exitCode = 1;
    return;
  }
  const eventId = eventIds[0];
  console.log(`write sent: request_id=${requestId} event_id=${eventId}`);

  const readKey = typeof process.env.LOGMOTH_READ_KEY === "string" ? process.env.LOGMOTH_READ_KEY.trim() : "";
  if (!readKey) {
    console.log("write-only: LOGMOTH_READ_KEY is not set, so retrieval was not verified.");
    console.log(
      `look up in the instance UI: SELECT *, payloads.trace FROM agent_traces WHERE request_id = '${requestId}' LIMIT 5`,
    );
    return;
  }

  try {
    const result = await queryLogmoth({ origin: config.origin, readKey, requestId });
    const verdict = verifyTraceEvent(result, { eventId, requestId, expectedTrace });
    if (!verdict.verified) {
      console.error("written but not verified: query did not return a matching event_id, request_id and sample payload.");
      process.exitCode = 1;
      return;
    }
    console.log(`verified: request_id=${requestId} event_id=${eventId}`);
  } catch (error) {
    console.error(`written but not verified: ${error instanceof Error ? error.message : "query failed"}`);
    process.exitCode = 1;
  }
}
