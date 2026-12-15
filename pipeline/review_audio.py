"""Local review page for the Hear-mode shortlist: listen to every clip, keep or reject it.

  npm run audio:review   -> http://localhost:8765

Each click is saved straight away to pipeline/audio_approved.json ({"approved": [...], "rejected": [...]}),
so a review can be stopped and resumed. Then run: npm run audio:publish
Standard library only.
"""
import http.server
import json
import pathlib
import webbrowser

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / "pipeline" / ".cache" / "audio"
APPROVED = ROOT / "pipeline" / "audio_approved.json"
PAGE = ROOT / "pipeline" / "review.html"
PORT = 8765


def decisions():
    if APPROVED.exists():
        return json.loads(APPROVED.read_text("utf-8"))
    return {"approved": [], "rejected": []}


class Handler(http.server.BaseHTTPRequestHandler):
    def send(self, body, ctype, code=200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/":
            self.send(PAGE.read_bytes(), "text/html; charset=utf-8")
        elif path == "/data":
            langs = json.loads((ROOT / "public/data/languages.json").read_text("utf-8"))
            body = {
                "clips": json.loads((WORK / "shortlist.json").read_text("utf-8")),
                "languages": {l["code"]: l["name"] for l in langs},
                **decisions(),
            }
            self.send(json.dumps(body, ensure_ascii=False).encode(), "application/json")
        elif path.startswith("/clips/") and path.count("/") == 2 and path.endswith((".opus", ".mp3")):
            f = WORK / "clips" / path.rsplit("/", 1)[1]
            if f.is_file():
                self.send(f.read_bytes(), "audio/ogg" if f.suffix == ".opus" else "audio/mpeg")
            else:
                self.send(b"not found", "text/plain", 404)
        else:
            self.send(b"not found", "text/plain", 404)

    def do_POST(self):
        if self.path != "/decide":
            return self.send(b"not found", "text/plain", 404)
        msg = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        d = decisions()
        cid, verdict = msg["id"], msg["verdict"]  # verdict: approved | rejected | null (undecided)
        for k in ("approved", "rejected"):
            d[k] = [x for x in d[k] if x != cid]
        if verdict in ("approved", "rejected"):
            d[verdict].append(cid)
        for k in d:
            d[k].sort()
        APPROVED.write_text(json.dumps(d, indent=1) + "\n", "utf-8")
        self.send(json.dumps({"approved": len(d["approved"]), "rejected": len(d["rejected"])}).encode(), "application/json")

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://localhost:{PORT}"
    print(f"Reviewing at {url}  (Ctrl+C to stop; decisions save as you go)")
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
