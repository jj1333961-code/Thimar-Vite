// camelRun managed agents (Claude Managed Agents-compatible API).
// Server-side only: the camelRun tenant key (CAMELRUN_API_KEY) is read from
// process.env and never printed or sent to the browser. Base URL has no /v1;
// the Anthropic SDK appends /v1/... to it.
import Anthropic from "@anthropic-ai/sdk";

export const CAMELRUN_BASE_URL = "https://run.camelai.com/anthropic";
export const MANAGED_AGENTS_BETA = "managed-agents-2026-04-01";
export const DEFAULT_MODEL = "claude-sonnet-5-5";

const TERMINAL_EVENT_TYPES = new Set(["session.status_idle", "session.error"]);

function redact(text, secret) {
  const out = String(text ?? "");
  return secret ? out.split(secret).join("***") : out;
}

/** Tenant key from the environment; an empty or missing key is an error. */
export function readCamelRunApiKey() {
  const key = (process.env.CAMELRUN_API_KEY ?? "").trim();
  if (!key) {
    throw new Error("CAMELRUN_API_KEY is empty: create a camelRun tenant key and set it in the server environment.");
  }
  return key;
}

/** Anthropic SDK client pointed at camelRun (base URL without /v1). */
export function createCamelRunClient(apiKey = readCamelRunApiKey()) {
  return new Anthropic({ baseURL: CAMELRUN_BASE_URL, apiKey });
}

/** Create the cloud environment, the agent and one durable session. */
export async function createDurableAgentSession(client, options = {}) {
  const { name = "thimar-smoke", model = DEFAULT_MODEL, system = null } = options;
  const beta = { betas: [MANAGED_AGENTS_BETA] };

  const environment = await client.beta.environments.create(
    { name: `${name}-env`, config: { type: "cloud" } },
    beta,
  );
  const agent = await client.beta.agents.create(
    {
      name,
      model,
      ...(system ? { system } : {}),
      tools: [{ type: "agent_toolset_20260401" }],
    },
    beta,
  );
  const session = await client.beta.sessions.create(
    { agent: agent.id, environment_id: environment.id, title: name },
    beta,
  );

  return {
    environmentId: environment.id,
    agentId: agent.id,
    sessionId: session.id,
    camelrunAgentKey: session.camelrun_agent_key ?? null,
  };
}

async function listAllEvents(client, sessionId) {
  const events = [];
  for await (const event of client.beta.sessions.events.list(sessionId, {
    limit: 100,
    order: "asc",
    betas: [MANAGED_AGENTS_BETA],
  })) {
    events.push(event);
  }
  return events;
}

/**
 * Send one user.message to an existing session and wait for the terminal outcome.
 * Requires at least one agent.message and a session.status_idle whose stop_reason
 * is end_turn. A session.error event or any other stop reason fails the turn.
 */
export async function runAgentTurn(client, sessionId, text, options = {}) {
  const { timeoutMs = 180_000, pollMs = 1_000 } = options;
  const baseline = new Set((await listAllEvents(client, sessionId)).map((event) => event.id));

  await client.beta.sessions.events.send(
    sessionId,
    {
      events: [{ type: "user.message", content: [{ type: "text", text }] }],
      betas: [MANAGED_AGENTS_BETA],
    },
  );

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const events = (await listAllEvents(client, sessionId)).filter((event) => !baseline.has(event.id));
    const terminal = events.find((event) => TERMINAL_EVENT_TYPES.has(event.type));

    if (terminal?.type === "session.error") {
      const error = terminal.error ?? {};
      throw new Error(`session.error (${error.type ?? "unknown"}): ${error.message ?? "no message"}`);
    }

    if (terminal?.type === "session.status_idle") {
      const stopReason = terminal.stop_reason?.type ?? "unknown";
      if (stopReason !== "end_turn") {
        throw new Error(`session.status_idle with unexpected stop_reason: ${stopReason}`);
      }
      const replies = events
        .filter((event) => event.type === "agent.message")
        .flatMap((event) => (event.content ?? []).filter((block) => block.type === "text").map((block) => block.text));
      const reply = replies.join("").trim();
      if (!reply) {
        throw new Error("session went idle without any agent.message text");
      }
      return { reply, stopReason, events };
    }

    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs} ms waiting for session.status_idle`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/** Smoke test: first reply, then a follow-up in the same session. */
export async function runCamelRunSmokeTest() {
  const apiKey = readCamelRunApiKey();
  const client = createCamelRunClient(apiKey);
  try {
    const created = await createDurableAgentSession(client, {
      name: `thimar-smoke-${Date.now()}`,
      system: "You are a test helper. Answer in one short plain-text sentence. Do not use tools.",
    });

    const first = await runAgentTurn(client, created.sessionId, "Reply with the single word: pong");
    if (!/pong/i.test(first.reply)) {
      throw new Error(`unexpected first reply: ${first.reply}`);
    }

    const followUp = await runAgentTurn(
      client,
      created.sessionId,
      "What single word did you reply with in your previous message? Reply with that word only.",
    );
    if (!/pong/i.test(followUp.reply)) {
      throw new Error(`follow-up did not continue the session: ${followUp.reply}`);
    }

    return {
      environmentId: created.environmentId,
      agentId: created.agentId,
      sessionId: created.sessionId,
      camelrunAgentKey: created.camelrunAgentKey,
      firstReply: first.reply,
      firstStopReason: first.stopReason,
      followUpReply: followUp.reply,
      followUpStopReason: followUp.stopReason,
    };
  } catch (error) {
    throw new Error(redact(error?.message ?? error, apiKey));
  }
}

const isDirectRun = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isDirectRun) {
  try {
    const result = await runCamelRunSmokeTest();
    console.log(JSON.stringify({ ok: true, baseURL: CAMELRUN_BASE_URL, beta: MANAGED_AGENTS_BETA, ...result }, null, 2));
  } catch (error) {
    console.error(`FAIL: ${error?.message ?? error}`);
    process.exitCode = 1;
  }
}
