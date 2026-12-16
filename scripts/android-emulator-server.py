#!/usr/bin/env python3
"""خادم موارد وهمي لاختبار تحديث أصول ثمار داخل المحاكي.

يخدم ملفات dist الحقيقية، ويضيف مانيفست إصدار اختباري وملفَي اختبار صغيرين.
لا يتصل بأي خدمة خارجية ولا يرسل إشعارات.
"""
import argparse
import hashlib
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
BASE_MANIFEST = ROOT / "public/updates/web-manifest.json"
MARKER_PATH = "emulator-update-marker.txt"
PAYLOAD_PATH = "emulator-update-payload.bin"


def payload_bytes(size: int) -> bytes:
    seed = b"THIMAR-EMULATOR-PAYLOAD-0123456789\n"
    return (seed * ((size // len(seed)) + 1))[:size]


def dist_files(directory: Path):
    """يبني قائمة ملفات من dist الحقيقي ببصمات صحيحة (نفس استبعادات مانيفست الإنتاج)."""
    skip_names = ("ort.bundle", "ort-wasm", "tajweed.json")
    entries = []
    for path in sorted(directory.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(directory).as_posix()
        if rel.startswith("updates/"):
            continue
        if any(name in rel for name in skip_names):
            continue
        data = path.read_bytes()
        if len(data) > 1536 * 1024:
            continue
        entries.append({"path": rel, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    return entries


class State:
    def __init__(self, args):
        self.args = args
        self.interrupted = False
        self.lock = threading.Lock()
        self.log = open(args.log, "a", encoding="utf-8") if args.log else None
        files = dist_files(Path(args.directory))
        marker = args.marker.encode("utf-8")
        payload = payload_bytes(args.payload_bytes)
        if not args.baseline:
            files.append({"path": MARKER_PATH, "bytes": len(marker), "sha256": hashlib.sha256(marker).hexdigest()})
            files.append({"path": PAYLOAD_PATH, "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()})
            if args.corrupt_marker:
                for item in files:
                    if item["path"] == MARKER_PATH:
                        item["sha256"] = "0" * 64
        self.manifest = {
            "platform": "web",
            "versionName": args.version_name,
            "versionCode": args.version_code,
            "resourceVersion": args.version_name,
            "resourceVersionCode": args.version_code,
            "nativeVersionCode": 42,
            "nativeVersionName": "1.11.19",
            "baseUrl": "/",
            "generatedAt": "2026-12-16T00:00:00.000Z",
            "files": files,
        }
        self.marker = marker
        self.payload = payload

    def record(self, path, status, size, range_header=None, content_range=None):
        if not self.log:
            return
        entry = {"path": path, "status": status, "bytes": size}
        if range_header:
            entry["range"] = range_header
        if content_range:
            entry["content_range"] = content_range
        with self.lock:
            self.log.write(json.dumps(entry, ensure_ascii=False) + "\n")
            self.log.flush()


class Handler(BaseHTTPRequestHandler):
    state: State = None

    def log_message(self, fmt, *args):
        pass

    def send_body(self, body: bytes, content_type="application/octet-stream", status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)
        self.state.record(self.path, status, len(body))

    def parse_range(self, header, total):
        if not header or not header.startswith("bytes="):
            return None
        spec = header[len("bytes="):].strip()
        if "," in spec:
            return None
        start_text, sep, end_text = spec.partition("-")
        if not sep:
            return None
        try:
            if start_text == "":
                suffix = int(end_text)
                if suffix <= 0:
                    return None
                start = max(0, total - suffix)
                end = total - 1
            else:
                start = int(start_text)
                end = int(end_text) if end_text else total - 1
        except ValueError:
            return None
        if start < 0 or end < start or start >= total:
            return None
        end = min(end, total - 1)
        return start, end

    def send_with_range(self, data: bytes, content_type="application/octet-stream"):
        total = len(data)
        range_header = self.headers.get("Range")
        parsed = self.parse_range(range_header, total)
        if range_header and parsed is None:
            self.send_response(416)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Range", f"bytes */{total}")
            self.end_headers()
            self.state.record(self.path, 416, 0, range_header, f"bytes */{total}")
            return
        if parsed is None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(total))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            self.state.record(self.path, 200, total)
            return
        start, end = parsed
        length = end - start + 1
        content_range = f"bytes {start}-{end}/{total}"
        self.send_response(206)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Content-Range", content_range)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data[start:end + 1])
        self.state.record(self.path, 206, length, range_header, content_range)

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path == "/updates/web-manifest.json":
            body = json.dumps(self.state.manifest, ensure_ascii=False).encode("utf-8")
            self.send_body(body, "application/json; charset=utf-8")
            return
        if path == "/" + MARKER_PATH:
            self.send_body(self.state.marker, "text/plain; charset=utf-8")
            return
        if path == "/" + PAYLOAD_PATH:
            args = self.state.args
            if args.interrupt_once and not self.state.interrupted:
                with self.state.lock:
                    self.state.interrupted = True
                # First request is deliberately truncated to test resumption.
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(self.state.payload)))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(self.state.payload[:65536])
                self.wfile.flush()
                self.close_connection = True
                self.state.record(self.path, 200, 65536, None, None)
                return
            self.send_with_range(self.state.payload, "application/octet-stream")
            return
        rel = path.lstrip("/")
        target = (Path(self.state.args.directory) / rel).resolve()
        directory = Path(self.state.args.directory).resolve()
        if directory not in target.parents and target != directory:
            self.send_body(b"forbidden", "text/plain", 403)
            return
        if not target.is_file():
            self.send_body(b"not found", "text/plain", 404)
            return
        self.send_with_range(target.read_bytes(), "application/octet-stream")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", default=str(ROOT / "dist"))
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--version-name", default="1.11.20")
    parser.add_argument("--version-code", type=int, default=43)
    parser.add_argument("--marker", default="marker-v43")
    parser.add_argument("--payload-bytes", type=int, default=1024 * 1024)
    parser.add_argument("--interrupt-once", action="store_true")
    parser.add_argument("--corrupt-marker", action="store_true")
    parser.add_argument("--baseline", action="store_true")
    parser.add_argument("--log", default="")
    args = parser.parse_args()
    state = State(args)
    Handler.state = state
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"test server on 127.0.0.1:{args.port} version {args.version_name} ({args.version_code})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if state.log:
            state.log.close()


if __name__ == "__main__":
    main()
