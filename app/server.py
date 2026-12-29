"""AsmLab's local server (127.0.0.1 only): connects the web interface to the assembler, the console and the debuggers."""
import json, os, re, sys, threading, webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import plat
import toolchain
from runner import Run, run_dos
from debugger import Session
from dosdebug import DosSession

ROOT = plat.ROOT
WEB = os.path.join(ROOT, "web")
# the editor: bundled in the app (vendor/) or installed with npm (node_modules/)
MONACO = next((p for p in (os.path.join(ROOT, "vendor", "monaco"), os.path.join(ROOT, "node_modules", "monaco-editor", "min"))
               if os.path.isdir(p)), os.path.join(ROOT, "node_modules", "monaco-editor", "min"))
# settings live with the user, not in the app (the app may be read-only in /Applications)
SUPPORT = plat.SUPPORT_DIR
CONFIG = os.path.join(SUPPORT, "config.json")
DOCS = os.environ.get("ASMLAB_DOCS") or os.path.expanduser("~/Documents/AsmLab")
PORT = int(os.environ.get("ASMLAB_PORT", "8765"))
SHOWN = (".asm", ".inc", ".mac", ".txt", ".lst")
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml", ".png": "image/png", ".ttf": "font/ttf", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json"}

state = {"run": None, "debug": None, "builds": {}}


def default_folder():
    """First start: copy the sample programs to ~/Documents/AsmLab, where the user can edit them."""
    if not os.path.isdir(DOCS):
        import shutil
        shutil.copytree(os.path.join(ROOT, "workspace"), DOCS)
    return DOCS


def load_config():
    old = os.path.join(ROOT, "config.json")          # settings from older versions, kept next to the code
    if not os.path.exists(CONFIG) and os.path.exists(old):
        os.makedirs(SUPPORT, exist_ok=True)
        import shutil
        shutil.copy(old, CONFIG)
    cfg = {"folders": []}
    if os.path.exists(CONFIG):
        try: cfg.update(json.load(open(CONFIG)))
        except Exception: pass
    cfg["folders"] = [f for f in cfg["folders"] if os.path.isdir(f)] or [default_folder()]
    return cfg


def save_config(cfg):
    os.makedirs(SUPPORT, exist_ok=True)
    json.dump(cfg, open(CONFIG, "w"), indent=1, ensure_ascii=False)


def allowed(path):
    p = os.path.realpath(path)
    return any(p == os.path.realpath(f) or p.startswith(os.path.realpath(f) + os.sep) for f in load_config()["folders"])


def tree(folder):
    def walk(d, depth=0):
        items = []
        try: names = sorted(os.listdir(d), key=lambda n: (not os.path.isdir(os.path.join(d, n)), n.lower()))
        except OSError: return items
        for n in names:
            if n.startswith(".") or n in ("node_modules", "__pycache__"): continue
            p = os.path.join(d, n)
            if os.path.isdir(p) and depth < 4:
                ch = walk(p, depth + 1)
                if ch: items.append({"name": n, "path": p, "dir": True, "children": ch})
            elif n.lower().endswith(SHOWN):
                items.append({"name": n, "path": p, "dir": False})
        return items
    return {"name": os.path.basename(folder), "path": folder, "dir": True, "children": walk(folder)}


TEMPLATES = {
    "x86": """; {name}.asm - 32-bit console program (Irvine32)

INCLUDE Irvine32.inc

.data
message BYTE "Hello from AsmLab!", 0

.code
main PROC
        mov     edx, OFFSET message     ; EDX = address of the string
        call    WriteString             ; print the string
        call    Crlf
        exit
main ENDP
END main
""",
    "x64": """; {name}.asm - 64-bit program
; asmlab: x64

EXTERN ExitProcess:PROC

.data
total QWORD 0

.code
main PROC
        sub     rsp, 40                 ; shadow space + stack alignment for calls
        mov     rax, 5
        add     rax, 6                  ; RAX = 11
        mov     total, rax
        mov     ecx, 0
        call    ExitProcess
main ENDP
END
""",
    "dos": """; {name}.asm - 16-bit DOS program (Irvine16)

INCLUDE Irvine16.inc

.data
message BYTE "Hello from DOS!", 0

.code
main PROC
        mov     ax, @data
        mov     ds, ax
        mov     dx, OFFSET message
        call    WriteString
        call    Crlf
        exit
main ENDP
END main
""",
    "empty": """; {name}.asm

INCLUDE Irvine32.inc

.data

.code
main PROC

        exit
main ENDP
END main
""",
}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers(); self.wfile.write(b)

    def trusted(self):
        """Only AsmLab's own page may use the server: other web sites (CSRF, DNS rebinding) are refused."""
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        if self.headers.get("Host") in hosts and (origin is None or origin in {"http://" + h for h in hosts}): return True
        self.send_error(403)
        return False

    def static(self, base, rel):
        p = os.path.realpath(os.path.join(base, rel))
        if not p.startswith(os.path.realpath(base) + os.sep) or not os.path.isfile(p):
            self.send_error(404); return
        b = open(p, "rb").read()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(os.path.splitext(p)[1], "application/octet-stream"))
        self.send_header("Content-Length", str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def body(self):
        n = int(self.headers.get("Content-Length", 0) or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        if not self.trusted(): return
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/": return self.static(WEB, "index.html")
        if u.path.startswith("/web/"): return self.static(WEB, u.path[5:])
        if u.path.startswith("/monaco/"): return self.static(MONACO, u.path[8:])
        if u.path == "/api/state":
            cfg = load_config()
            return self.send({"folders": [tree(f) for f in cfg["folders"]], "missing": toolchain.check_tools(),
                              "kinds": toolchain.KINDS})
        if u.path == "/api/file":
            p = q.get("path", "")
            if not allowed(p) or not os.path.isfile(p): return self.send({"error": "file not accessible"}, 403)
            txt = open(p, "rb").read().decode("utf-8", "replace") if p.endswith(".txt") else open(p, encoding="latin-1").read()
            return self.send({"path": p, "content": txt, "kind": toolchain.detect_kind(txt)})
        if u.path == "/api/listing":
            b = state["builds"].get(q.get("path", ""))
            if not b or not b.get("ok"): return self.send({"error": "Build the program first."})
            lp = os.path.join(b["dir"], b["name"] + (".lst" if b["kind"] != "x64" else ".dis"))
            return self.send({"content": open(lp, encoding="latin-1").read() if os.path.exists(lp) else ""})
        if u.path == "/api/run":
            r = state["run"]
            return self.send(r.snapshot() if r else {"state": "none"})
        if u.path == "/api/debug":
            d = state["debug"]
            return self.send(d.snapshot() if d else {"state": "none"})
        self.send_error(404)

    def do_POST(self):
        if not self.trusted(): return
        u = urlparse(self.path)
        try: d = self.body()
        except Exception: return self.send({"error": "invalid request"}, 400)
        p = d.get("path", "")
        if u.path == "/api/file":
            if not allowed(p): return self.send({"error": "file not accessible"}, 403)
            open(p, "w", encoding="latin-1", errors="replace", newline="\n").write(d.get("content", ""))
            return self.send({"ok": True})
        if u.path == "/api/new":
            folder, name = d.get("folder", ""), re.sub(r"[^\w\-]", "_", d.get("name", "program"))[:40]
            if not allowed(folder) or not os.path.isdir(folder): return self.send({"error": "folder not accessible"}, 403)
            fp = os.path.join(folder, name + ".asm")
            if os.path.exists(fp): return self.send({"error": "a file with this name already exists"})
            open(fp, "w", encoding="latin-1").write(TEMPLATES.get(d.get("kind", "x86"), TEMPLATES["x86"]).replace("{name}", name))
            return self.send({"ok": True, "path": fp})
        if u.path == "/api/folder":
            f = os.path.expanduser(d.get("folder", "").strip())
            if not os.path.isdir(f): return self.send({"error": "folder does not exist"})
            cfg = load_config()
            if d.get("remove"): cfg["folders"] = [x for x in cfg["folders"] if os.path.realpath(x) != os.path.realpath(f)]
            elif os.path.realpath(f) not in map(os.path.realpath, cfg["folders"]): cfg["folders"].append(os.path.realpath(f))
            save_config(cfg)
            return self.send({"ok": True})
        if u.path == "/api/build":
            if not allowed(p): return self.send({"error": "file not accessible"}, 403)
            try: b = toolchain.build(p, d.get("kind") or None)
            except Exception as e: b = {"ok": False, "log": f"Internal error: {e}", "messages": []}
            state["builds"][p] = b
            return self.send({k: v for k, v in b.items() if k in ("ok", "log", "messages", "kind", "name")})
        if u.path == "/api/check":
            if not allowed(p): return self.send({"error": "file not accessible"}, 403)
            try: return self.send(toolchain.check(p, d.get("content", ""), d.get("kind") or None))
            except Exception as e: return self.send({"messages": [], "error": str(e)})
        if u.path == "/api/clean":
            if not allowed(p): return self.send({"error": "file not accessible"}, 403)
            state["builds"].pop(p, None)
            return self.send({"ok": True, "dir": toolchain.clean(p)})
        if u.path == "/api/run":
            b = state["builds"].get(p)
            if not b or not b.get("ok"): return self.send({"error": "Build the program first."})
            if state["run"]: state["run"].stop()
            if b["kind"] == "dos":
                run_dos(b); state["run"] = None
                return self.send({"ok": True, "dos": True})
            state["run"] = Run(b)
            return self.send({"ok": True})
        if u.path == "/api/run/input":
            if state["run"]: state["run"].write(d.get("text", ""))
            return self.send({"ok": True})
        if u.path == "/api/run/stop":
            if state["run"]: state["run"].stop()
            return self.send({"ok": True})
        if u.path == "/api/debug/start":
            b = state["builds"].get(p)
            if not b or not b.get("ok"): return self.send({"error": "Build the program first."})
            if state["debug"]: state["debug"].stop()
            cls = DosSession if b["kind"] == "dos" else Session
            try: s = cls(b, os.path.join(b["dir"], b["name"] + ".asm"))
            except Exception as e: return self.send({"error": f"Could not start the debugger: {e}"})
            s.user_bps = set(int(x) for x in d.get("breakpoints", []))
            state["debug"] = s
            threading.Thread(target=s.start, args=(d.get("mode", "step"),), daemon=True).start()
            return self.send({"ok": True})
        if u.path == "/api/debug/cmd":
            s = state["debug"]
            if not s: return self.send({"error": "no debug session"})
            if "breakpoints" in d: s.user_bps = set(int(x) for x in d["breakpoints"])
            c = d.get("cmd")
            if c == "stop": s.stop()
            elif c in ("step", "over", "cont", "out") and s.state == "break":
                threading.Thread(target=s.run, args=(c,), daemon=True).start()
            return self.send({"ok": True})
        if u.path == "/api/debug/input":
            s = state["debug"]
            if s: s.write_input(d.get("text", ""))
            return self.send({"ok": True})
        self.send_error(404)


class Server(ThreadingHTTPServer):
    """Skips the DNS lookup of the computer's name (socket.getfqdn), which can hang at startup."""
    daemon_threads = True
    def server_bind(self):
        import socketserver
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]


def main():
    srv = Server(("127.0.0.1", PORT), H)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"AsmLab running at {url}  (Ctrl+C to stop)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try: srv.serve_forever()
    except KeyboardInterrupt: pass


if __name__ == "__main__":
    main()
