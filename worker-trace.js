/**
 * تتبّع اختياري لاستدعاءات الذكاء الاصطناعي في Worker (خدمة Logmoth).
 *
 * - يُقرأ LOGMOTH_INSTANCE_URL و LOGMOTH_INGEST_KEY على الخادم فقط وقت الطلب.
 * - إن غاب أي منهما لا يُرسل شيء ولا يتغيّر سلوك الطلب.
 * - الإرسال دفعة NDJSON عبر طابور غير متزامن محدود (عدد و بايتات) مع تفريغ مؤقّت.
 * - إعادة المحاولة عند 429 مع احترام Retry-After وبعدد محاولات محدود، وبنفس
 *   البايتات ونفس مفاتيح idempotency_key.
 * - المحتوى الخام (السؤال والجواب) لا يُرسل افتراضيًا، ولا يُسمح به إلا بطلب
 *   صريح من المستدعي عبر مدخل منفصل `options.content`.
 */

export const LOGMOTH_NAMESPACE = "agent_traces";
export const LOGMOTH_BATCH_PATH = `/v1/ns/${LOGMOTH_NAMESPACE}/events:batch`;

const SERVICE_NAME = "thimar-worker";
const MAX_ATTR_STRING_BYTES = 256;
const MAX_ATTRS_PER_EVENT = 200;
const MAX_CONTENT_CHARS = 8000;
const MAX_RETRY_DELAY_MS = 30_000;
const encoder = new TextEncoder();

const DEFAULTS = {
  maxBatchEvents: 200,
  maxBatchBytes: 1024 * 1024,
  maxQueueEvents: 1000,
  maxQueueBytes: 4 * 1024 * 1024,
  flushDelayMs: 250,
  timeoutMs: 5000,
  maxRetries: 3,
  retryBaseMs: 500,
  maxBatchesPerFlush: 20,
};

/** يتحقق من أصل نسخة Logmoth: HTTPS، تسمية واحدة تحت logmoth.sh، بلا بيانات أو منفذ أو مسار. */
export function parseLogmothOrigin(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port) return null;
  if (url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  const host = url.hostname.toLowerCase();
  const suffix = ".logmoth.sh";
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return null;
  return `https://${host}`;
}

/** يقرأ إعدادات الإرسال من بيئة الخادم؛ غيابها يعني تعطيل التتبّع. */
export function readLogmothIngestConfig(env) {
  if (!env) return null;
  const origin = parseLogmothOrigin(env.LOGMOTH_INSTANCE_URL);
  const key = typeof env.LOGMOTH_INGEST_KEY === "string" ? env.LOGMOTH_INGEST_KEY.trim() : "";
  if (!origin || !key) return null;
  return { origin, ingestKey: key };
}

/** معرّف طلب معتم غير قابل للتخمين. */
export function newLogmothRequestId() {
  try {
    const cryptoImpl = globalThis.crypto;
    if (cryptoImpl?.randomUUID) return cryptoImpl.randomUUID();
    if (cryptoImpl?.getRandomValues) {
      const bytes = cryptoImpl.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    /* نكمل بالبديل */
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function truncateUtf8(value, maxBytes) {
  if (encoder.encode(value).length <= maxBytes) return { value, truncated: false };
  let out = "";
  let bytes = 0;
  for (const ch of value) {
    const size = encoder.encode(ch).length;
    if (bytes + size > maxBytes) break;
    out += ch;
    bytes += size;
  }
  return { value: out, truncated: true };
}

function shortString(value, maxChars) {
  return typeof value === "string" ? value.slice(0, maxChars) : "";
}

/** يبني attrs قصيرة مستقرة الأنواع فقط؛ يتجاهل أي قيمة غير مدعومة. */
function buildAttrs(fields) {
  const attrs = {};
  const truncated = [];
  const raw = {
    service: SERVICE_NAME,
    request_id: typeof fields?.requestId === "string" && fields.requestId ? fields.requestId : newLogmothRequestId(),
    operation: typeof fields?.operation === "string" && fields.operation ? fields.operation : "unknown",
    model: typeof fields?.model === "string" ? fields.model : "",
    status: typeof fields?.status === "string" && fields.status ? fields.status : "unknown",
    duration_ms: Number.isFinite(Number(fields?.durationMs)) ? Math.max(0, Math.round(Number(fields.durationMs) * 1000) / 1000) : 0,
  };
  if (typeof fields?.stream === "boolean") raw.stream = fields.stream;
  for (const [name, value] of Object.entries(raw)) {
    if (Object.keys(attrs).length >= MAX_ATTRS_PER_EVENT - 1) break;
    if (typeof value === "string") {
      const cut = truncateUtf8(value, MAX_ATTR_STRING_BYTES);
      attrs[name] = cut.value;
      if (cut.truncated) truncated.push(name);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      attrs[name] = value;
    } else if (typeof value === "boolean") {
      attrs[name] = value;
    }
  }
  if (truncated.length) attrs.truncated_attributes = truncated.slice(0, 64);
  return attrs;
}

/** ملخّص خطوات آمن في payloads.trace؛ المحتوى الخام فقط بطلب صريح منفصل. */
function buildTracePayload(fields, options) {
  const steps = Array.isArray(fields?.steps)
    ? fields.steps.slice(0, 20).map((step) => {
        const item = {
          name: shortString(step?.name, 64) || "step",
          status: shortString(step?.status, 32) || "unknown",
        };
        if (typeof step?.model === "string" && step.model) item.model = shortString(step.model, 64);
        if (typeof step?.stream === "boolean") item.stream = step.stream;
        return item;
      })
    : [];
  const trace = { steps };
  if (options?.includeContent === true && options.content && typeof options.content === "object") {
    const content = {};
    if (typeof options.content.prompt === "string") content.prompt = options.content.prompt.slice(0, MAX_CONTENT_CHARS);
    if (typeof options.content.response === "string") content.response = options.content.response.slice(0, MAX_CONTENT_CHARS);
    if (Object.keys(content).length) trace.content = content;
  }
  return trace;
}

function newIdempotencyKey() {
  return newLogmothRequestId();
}

/** يجهّز الحدث مرة واحدة: يُسلسل ويُحفظ مع مفتاحه ووقته لإعادة الإرسال بنفس البايتات. */
function prepareEvent(fields, options, nowMs) {
  const event = {
    ts: new Date(nowMs).toISOString(),
    idempotency_key: newIdempotencyKey(),
    attrs: buildAttrs(fields),
    payloads: { trace: buildTracePayload(fields, options) },
  };
  const line = JSON.stringify(event);
  return { line, key: event.idempotency_key, bytes: encoder.encode(line).length + 1 };
}

function emptyStats() {
  return {
    accepted: 0,
    duplicates: 0,
    retries: 0,
    rate_limited: 0,
    batches: 0,
    dropped: {
      queue_full: 0,
      invalid: 0,
      closed: 0,
      rejected: 0,
      retries_exhausted: 0,
    },
  };
}

function parseRetryAfter(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed) * 1000, MAX_RETRY_DELAY_MS);
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_DELAY_MS);
  return null;
}

async function readAcceptedReceipt(response, expectedCount) {
  let body;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  if (!body || body.accepted !== expectedCount) return null;
  if (!Array.isArray(body.events) || body.events.length !== expectedCount) return null;
  const eventIds = [];
  let duplicates = 0;
  for (const item of body.events) {
    if (!item || typeof item.event_id !== "string" || !item.event_id) return null;
    eventIds.push(item.event_id);
    if (item.duplicate === true) duplicates += 1;
  }
  return { eventIds, duplicates, count: expectedCount };
}

/**
 * ينشئ عميل تتبّع. في الاختبارات تُمرَّر `transport` وهمية ولا شبكة إطلاقًا.
 * كل الدوال هنا معزولة: لا ترمي أخطاء إلى مسار الطلب.
 */
export function createLogmothTracer(env, options = {}) {
  const config = readLogmothIngestConfig(env);
  const transport = options.transport ?? globalThis.fetch;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const sleep =
    typeof options.sleep === "function"
      ? options.sleep
      : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const maxBatchEvents = options.maxBatchEvents ?? DEFAULTS.maxBatchEvents;
  const maxBatchBytes = options.maxBatchBytes ?? DEFAULTS.maxBatchBytes;
  const maxQueueEvents = options.maxQueueEvents ?? DEFAULTS.maxQueueEvents;
  const maxQueueBytes = options.maxQueueBytes ?? DEFAULTS.maxQueueBytes;
  const flushDelayMs = options.flushDelayMs ?? DEFAULTS.flushDelayMs;
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxRetries = options.maxRetries ?? DEFAULTS.maxRetries;
  const retryBaseMs = options.retryBaseMs ?? DEFAULTS.retryBaseMs;
  const maxBatchesPerFlush = options.maxBatchesPerFlush ?? DEFAULTS.maxBatchesPerFlush;

  const usable = Boolean(config) && typeof transport === "function";
  const stats = emptyStats();
  const queue = [];
  let queueBytes = 0;
  let flushTimer = null;
  let flushing = null;
  let closed = false;

  function backoffDelay(attempt) {
    return Math.min(retryBaseMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
  }

  function retryAfterDelay(headerValue, attempt) {
    const parsed = parseRetryAfter(headerValue);
    return parsed === null ? backoffDelay(attempt) : parsed;
  }

  function dropBatch(batch, reason) {
    stats.dropped[reason] += batch.items.length;
  }

  function takeBatch() {
    const items = [];
    let bytes = 0;
    while (queue.length > 0) {
      const next = queue[0];
      if (items.length > 0 && (items.length >= maxBatchEvents || bytes + next.bytes > maxBatchBytes)) break;
      queue.shift();
      queueBytes -= next.bytes;
      items.push(next);
      bytes += next.bytes;
    }
    return { items, bytes };
  }

  async function sendBatch(batch) {
    const url = `${config.origin}${LOGMOTH_BATCH_PATH}`;
    const body = batch.items.map((item) => item.line).join("\n");
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (attempt > 0) stats.retries += 1;
      let response;
      try {
        response = await transport(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.ingestKey}`,
            "Content-Type": "application/x-ndjson",
          },
          body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        // خطأ نقل أو مهلة: نعيد المحاولة بنفس البايتات ونفس المفاتيح.
        if (attempt < maxRetries) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        dropBatch(batch, "retries_exhausted");
        return null;
      }

      if (response.status === 200) {
        const receipt = await readAcceptedReceipt(response, batch.items.length);
        if (receipt) {
          stats.batches += 1;
          stats.accepted += receipt.eventIds.length;
          stats.duplicates += receipt.duplicates;
          return receipt;
        }
        if (attempt < maxRetries) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        dropBatch(batch, "retries_exhausted");
        return null;
      }

      const retryAfter = response.headers?.get?.("retry-after") ?? null;
      try {
        await response.arrayBuffer();
      } catch {
        /* نتجاهل جسم الخطأ */
      }

      if (response.status === 429) {
        stats.rate_limited += 1;
        if (attempt < maxRetries) {
          await sleep(retryAfterDelay(retryAfter, attempt));
          continue;
        }
        dropBatch(batch, "retries_exhausted");
        return null;
      }
      if ([408, 500, 502, 503, 504].includes(response.status)) {
        if (attempt < maxRetries) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        dropBatch(batch, "retries_exhausted");
        return null;
      }
      // إعادة توجيه (redirect: manual) أو رفض غير قابل للإعادة: لا إعادة محاولة.
      dropBatch(batch, "rejected");
      return null;
    }
    dropBatch(batch, "retries_exhausted");
    return null;
  }

  function scheduleFlush() {
    if (flushTimer !== null) return;
    try {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flush();
      }, flushDelayMs);
      if (flushTimer && typeof flushTimer.unref === "function") flushTimer.unref();
    } catch {
      flushTimer = null;
    }
  }

  function flush() {
    if (!usable) return Promise.resolve([]);
    if (flushing) return flushing;
    flushing = (async () => {
      const receipts = [];
      let batches = 0;
      try {
        while (queue.length > 0 && batches < maxBatchesPerFlush) {
          const batch = takeBatch();
          if (!batch.items.length) break;
          batches += 1;
          const receipt = await sendBatch(batch);
          if (receipt) receipts.push(receipt);
        }
      } catch {
        /* التتبّع لا يكسر الطلب */
      } finally {
        flushing = null;
      }
      return receipts;
    })();
    return flushing;
  }

  function record(fields, recordOptions) {
    if (!usable) return false;
    try {
      if (closed) {
        stats.dropped.closed += 1;
        return false;
      }
      const prepared = prepareEvent(fields, recordOptions, now());
      if (queue.length >= maxQueueEvents || queueBytes + prepared.bytes > maxQueueBytes) {
        stats.dropped.queue_full += 1;
        return false;
      }
      queue.push(prepared);
      queueBytes += prepared.bytes;
      if (queue.length >= maxBatchEvents || queueBytes >= maxBatchBytes) {
        void flush();
      } else {
        scheduleFlush();
      }
      return true;
    } catch {
      stats.dropped.invalid += 1;
      return false;
    }
  }

  async function close() {
    closed = true;
    if (flushTimer !== null) {
      try {
        clearTimeout(flushTimer);
      } catch {
        /* بلا أثر */
      }
      flushTimer = null;
    }
    if (!usable) return [];
    try {
      if (flushing) await flushing;
    } catch {
      /* بلا أثر */
    }
    return await flush();
  }

  function snapshot() {
    return {
      enabled: usable,
      queued: queue.length,
      queued_bytes: queueBytes,
      in_flight: flushing ? 1 : 0,
      accepted: stats.accepted,
      duplicates: stats.duplicates,
      retries: stats.retries,
      rate_limited: stats.rate_limited,
      batches: stats.batches,
      dropped: { ...stats.dropped },
    };
  }

  return {
    get enabled() {
      return usable;
    },
    record,
    flush,
    close,
    stats: snapshot,
  };
}

const disabledTracer = createLogmothTracer(null);
const tracersByEnv = new WeakMap();

/** عميل مشترك لكل بيئة خادم؛ بلا إعدادات يعيد عميلًا معطّلًا بلا أي عمل. */
export function getLogmothTracer(env) {
  if (!env || typeof env !== "object") return disabledTracer;
  const existing = tracersByEnv.get(env);
  if (existing) return existing;
  const tracer = createLogmothTracer(env);
  if (!tracer.enabled) return tracer;
  tracersByEnv.set(env, tracer);
  return tracer;
}
