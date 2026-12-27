export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Availability probe for the UI (no secret leaked).
    if (url.pathname === "/api/gemini/live" && request.method === "GET") {
      return new Response(JSON.stringify({ available: !!env.GEMINI_API_KEY }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }

    // WebSocket proxy to Gemini Live (keeps the API key server-side).
    if (url.pathname === "/api/gemini/live") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      if (!env.GEMINI_API_KEY) {
        return new Response("Gemini not configured", { status: 503 });
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      const geminiUrl =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" +
        encodeURIComponent(env.GEMINI_API_KEY);
      const geminiWs = new WebSocket(geminiUrl);
      server.accept();
      const pending = [];
      geminiWs.addEventListener("open", () => {
        for (const m of pending) geminiWs.send(m);
        pending.length = 0;
      });
      server.addEventListener("message", (e) => {
        if (geminiWs.readyState === WebSocket.OPEN) geminiWs.send(e.data);
        else pending.push(e.data);
      });
      geminiWs.addEventListener("message", (e) => {
        if (server.readyState === WebSocket.OPEN) server.send(e.data);
      });
      const closeBoth = () => {
        try { server.close(); } catch (e) {}
        try { geminiWs.close(); } catch (e) {}
      };
      server.addEventListener("close", closeBoth);
      geminiWs.addEventListener("close", closeBoth);
      server.addEventListener("error", closeBoth);
      geminiWs.addEventListener("error", closeBoth);
      return new Response(null, { status: 101, webSocket: client });
    }

    // Static assets / SPA fallback.
    return env.ASSETS.fetch(request);
  },
};