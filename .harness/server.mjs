import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = "/workspace/chats/d946da0783ff8899ce10bfbb/dist";
const OFFLINE = "/workspace/chats/d946da0783ff8899ce10bfbb/packaging/android/app/src/main/assets/offline/v1";
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".gz": "application/gzip",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain; charset=utf-8",
};

function send(res, file) {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (urlPath === "/") urlPath = "/index.html";
  if (urlPath.startsWith("/offline/v1/")) {
    const file = path.join(OFFLINE, urlPath.slice("/offline/v1/".length));
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, file);
    res.writeHead(404);
    return res.end("not found");
  }
  const file = path.join(ROOT, urlPath);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, file);
  return send(res, path.join(ROOT, "index.html"));
});

server.listen(PORT, "0.0.0.0", () => console.log(`listening ${PORT}`));
