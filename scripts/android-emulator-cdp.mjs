#!/usr/bin/env node
/**
 * أداة صغيرة للتحكم في WebView التطبيق عبر Chrome DevTools Protocol.
 * تستخدمها اختبارات المحاكي فقط بعد `adb forward tcp:9222 ...`.
 *
 *   node scripts/android-emulator-cdp.mjs wait
 *   node scripts/android-emulator-cdp.mjs eval "localStorage.getItem('x')"
 *   node scripts/android-emulator-cdp.mjs url
 */
const endpoint = process.env.CDP_ENDPOINT || "http://127.0.0.1:9222";
const command = process.argv[2] || "wait";
const expression = process.argv[3] || "";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function targets() {
  const response = await fetch(`${endpoint}/json/list`);
  if (!response.ok) throw new Error(`CDP HTTP ${response.status}`);
  return response.json();
}

async function waitForPage(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no page target";
  while (Date.now() < deadline) {
    try {
      const list = await targets();
      const page = list.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
      if (page) return page;
      lastError = `targets: ${list.map((item) => item.type).join(",") || "none"}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(1000);
  }
  throw new Error(`WebView DevTools target not found: ${lastError}`);
}

async function evaluate(expr) {
  const page = await waitForPage();
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebSocket open timeout")), 15000);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("WebSocket error")); }, { once: true });
  });
  const id = 1;
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Runtime.evaluate timeout")), 30000);
    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id !== id) return;
      clearTimeout(timer);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
    socket.send(JSON.stringify({
      id,
      method: "Runtime.evaluate",
      params: { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true },
    }));
  });
  socket.close();
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "JS exception");
  }
  return result.result?.value;
}

try {
  if (command === "wait") {
    const page = await waitForPage();
    console.log(page.url || page.title || "page");
  } else if (command === "url") {
    console.log(await evaluate("location.href"));
  } else if (command === "eval") {
    if (!expression) throw new Error("eval needs an expression");
    const value = await evaluate(expression);
    console.log(typeof value === "string" ? value : JSON.stringify(value));
  } else {
    throw new Error(`unknown command: ${command}`);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
