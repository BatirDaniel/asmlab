"""Debugging 16-bit DOS programs: DOSBox-X runs the program, and its built-in debugger is driven
over the TCP control channel ("mcp_server" option). DOSBox-X connects to us as a client; we send
'REQ <id> EXEC <debugger command>' and read the reply between 'BEGIN <id>' and 'END <id>'.

The program starts with DEBUGBOX, so it stops on its first instruction. Source lines are tied to
addresses through the MASM listing (.lst) and the LINK16 map. Breakpoints are set only for what the
current command needs (every line for Step Into, the next line for Step Over, the user's
breakpoints for Continue), plus an interrupt breakpoint on INT 21h AH=4Ch to see the program exit (any INT 21h stops; the AH=4Ch check is ours).
"""
import os, re, select, socket, struct, threading, time

import plat
from debugger import SIZES, parse_lst

REGS = ["EAX", "EBX", "ECX", "EDX", "ESI", "EDI", "EBP", "ESP", "IP", "CS", "DS", "ES", "SS", "FLAGS"]
W = {"IP": 4, "CS": 4, "DS": 4, "ES": 4, "SS": 4, "FLAGS": 4}


def parse_map(path):
    """LINK16 map: segment starts {name: linear offset in the image} and publics {name: linear}."""
    segs, pubs = {}, {}
    for ln in open(path, encoding="latin-1"):
        m = re.match(r"^\s*([0-9A-F]{5})H\s+[0-9A-F]{5}H\s+[0-9A-F]{5}H\s+(\S+)", ln)
        if m: segs.setdefault(m.group(2).upper(), int(m.group(1), 16))
        m = re.match(r"^\s*([0-9A-F]{4}):([0-9A-F]{4})\s+(\S+)\s*$", ln)
        if m: pubs[m.group(3)] = int(m.group(1), 16) * 16 + int(m.group(2), 16)
    return segs, pubs


class DosSession:
    def __init__(self, build, src_path):
        self.b = build
        self.src_path = src_path
        self.src = open(src_path, encoding="latin-1").read().split("\n")
        self.lock = threading.Lock()
        self.io = threading.Lock()
        self.output = ""
        self.state = "starting"
        self.line = None
        self.regs, self.prev_regs = {}, {}
        self.vars, self.prev_vars, self.mem = {}, {}, {}
        self.stack, self.frames = [], []
        self.error = None
        self.dosbox = self.sock = None
        self.stopping = False
        self.user_bps = set()
        self.x64 = False
        self.rid = 0
        self.buf = b""
        udir, name = build["dir"], build["name"]
        la, vars_, procs = parse_lst(os.path.join(udir, name + ".lst"), self.src)
        segs, pubs = parse_map(os.path.join(udir, name + ".map"))
        main_img = next((pubs[k] for k in ("main", "_main", "_main@0", "MAIN") if k in pubs), segs.get("_TEXT", 0) + procs.get("main", 0))
        self.code_img = main_img - procs.get("main", 0)      # image offset of our _TEXT
        self.data_img = segs.get("_DATA", 0)
        self.la_img = la                                     # line -> offset in our _TEXT
        self.vars_img = {v: d for v, d in vars_.items() if not v.startswith("??")}
        hdr = open(os.path.join(udir, name + ".exe"), "rb").read(0x20)
        self.e_cs = struct.unpack_from("<h", hdr, 0x16)[0]
        self.proc_ranges, cur = {}, None
        for i, ln in enumerate(self.src, 1):
            m = re.match(r"^\s*([A-Za-z_@?$][\w@?$]*)\s+PROC\b", ln, re.I)
            if m: cur = (m.group(1), i)
            m = re.match(r"^\s*([A-Za-z_@?$][\w@?$]*)\s+ENDP\b", ln, re.I)
            if m and cur: self.proc_ranges[cur[0]] = (cur[1], i); cur = None
        self.line_addr, self.addr_line, self.var_addr = {}, {}, {}

    # ------------------------------------------------------------------ control channel
    def req(self, cmd, t=10):
        with self.io:
            self.rid += 1
            rid = self.rid
            self.sock.sendall(f"REQ {rid} {cmd}\n".encode())
            end = time.time() + t
            while time.time() < end:
                m = re.search(rb"BEGIN %d (OK|ERR)\r?\n(.*?)END %d\r?\n" % (rid, rid), self.buf, re.S)
                if m:
                    self.buf = self.buf[m.end():]
                    return m.group(1) == b"OK", m.group(2).decode("latin-1")
                r, _, _ = select.select([self.sock], [], [], 0.2)
                if r:
                    d = self.sock.recv(65536)
                    if not d: raise ConnectionError("DOSBox-X closed the connection")
                    self.buf += d
            raise TimeoutError(f"no answer from DOSBox-X to {cmd}")

    def stopped(self):
        ok, out = self.req("EXEC MEMREAD 0000:0000 1", 5)
        return ok and "requires the debugger to be stopped" not in out

    def ev(self, names):
        ok, out = self.req("EXEC EV " + " ".join(names))
        vals = out.strip().splitlines()[-1].split() if ok else []
        return {n: int(v, 16) for n, v in zip(names, vals)} if len(vals) == len(names) else {}

    def memread(self, lin, n):
        out = {}
        while n > 0:
            k = min(n, 256)
            ok, txt = self.req(f"EXEC MEMREAD {lin >> 4:04X}:{lin & 15:04X} {k:X}")
            m = re.search(r"HEX=([0-9A-Fa-f]*)", txt)
            if ok and m:
                for i in range(len(m.group(1)) // 2): out[lin + i] = int(m.group(1)[2 * i:2 * i + 2], 16)
            lin += k; n -= k
        return out

    # ------------------------------------------------------------------ start / stop
    def start(self, mode="step"):
        try:
            self._start(mode)
        except Exception as e:
            self.error = f"DOSBox-X debugger: {e}"
            self.stop()

    def _start(self, mode):
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0)); srv.listen(1); srv.settimeout(30)
        port = srv.getsockname()[1]
        self.dosbox = plat.spawn_dosbox([
            plat.DOSBOX, "-fastlaunch", "-nomenu", "-defaultconf", "-set", f"dosbox mcp_server={port}",
            "-set", "cpu core=normal", "-set", "cpu cycles=max", "-c", f'mount c "{self.b["dir"]}"', "-c", "c:",
            "-c", "cls", "-c", f'debugbox {self.b["name"]}.exe'])
        self.sock, _ = srv.accept()
        srv.close()
        for _ in range(300):          # wait for DEBUGBOX to stop on the first instruction
            if self.stopping: return
            if self.stopped(): break
            time.sleep(0.1)
        r = self.ev(["CS", "IP"])
        load = r["CS"] - self.e_cs
        self.cs = r["CS"]
        base = load * 16
        self.line_addr = {ln: base + self.code_img + off for ln, off in self.la_img.items()}
        self.addr_line = {a: ln for ln, a in self.line_addr.items()}
        self.var_addr = {v: (base + self.data_img + off, tp, n) for v, (off, tp, n) in self.vars_img.items()}
        self._read_state()
        self.state = "break"
        # F10/F11 stop on the first line; F5 runs to the first breakpoint
        if mode == "step" or not self.user_bps:
            if self.line is None: self.run("step")
        elif self.line not in self.user_bps:
            self.run("cont")

    def stop(self):
        self.stopping = True
        try:
            if self.sock: self.sock.close()
        except Exception:
            pass
        try:
            if self.dosbox: self.dosbox.kill()
        except Exception:
            pass
        self.state = "ended"

    def write_input(self, text):
        pass   # the program reads the keyboard in the DOSBox-X window

    # ------------------------------------------------------------------ running
    def proc_of(self, line):
        for n, (a, b) in self.proc_ranges.items():
            if line and a <= line <= b: return n
        return None

    def _line_for(self, lin):
        best = None
        for a, ln in self.addr_line.items():
            if a <= lin and (best is None or a > best[0]): best = (a, ln)
        return best[1] if best and lin - best[0] < 0x400 else None

    def _ip(self):
        return self.regs.get("CS", 0) * 16 + self.regs.get("IP", 0)

    def _is_call(self, line):
        return bool(line) and bool(re.match(r"^\s*(\w+:)?\s*(call|invoke)\b", self.src[line - 1], re.I))

    def _set_bps(self, lins):
        self.req("EXEC BPDEL *")
        for a in sorted(set(lins)):
            self.req(f"EXEC BP {self.cs:04X}:{a - self.cs * 16:04X}")
        self.req("EXEC BPINT 21")   # AH filters are not honored; AH=4Ch is checked on each stop

    def _exiting(self):
        """Stopped on INT 21h/4Ch or INT 20h: the program is ending."""
        ip = self._ip()
        b = self.memread(ip, 2)
        op = (b.get(ip), b.get(ip + 1))
        ah = (self.regs.get("EAX", 0) >> 8) & 0xFF
        if op == (0xCD, 0x20) or (op == (0xCD, 0x21) and ah == 0x4C): return True
        # the INT 21h/4Ch breakpoint stops inside the DOS handler, outside the program's code
        return ah == 0x4C and self.regs.get("CS") != self.cs

    def run(self, how="cont", t=None):
        with self.lock:
            self.state = "running"
            try:
                self._run(how)
            except Exception as e:
                if not self.stopping: self.error = str(e)
                self.state = "ended"

    def _run(self, how):
        cur_line, cur_proc = self.line, self.proc_of(self.line)
        users = {self.line_addr[l] for l in self.user_bps if l in self.line_addr}
        all_lines = set(self.addr_line)
        if how == "step" or (how == "over" and not self._is_call(cur_line)):
            targets = all_lines
        elif how == "over":
            here = self.line_addr.get(cur_line, self._ip())
            nxt = min((a for a in all_lines if a > here), default=None)
            targets = users | ({nxt} if nxt else set())
        elif how == "out":
            targets = users | {a for a, ln in self.addr_line.items() if self.proc_of(ln) != cur_proc}
        else:
            targets = users
        if self._exiting():
            self.req("EXEC BPDEL *"); self.req("EXEC RUN"); self.line = None; self.state = "ended"; return
        # one instruction first, so the breakpoint under the cursor does not stop us again
        self.req("EXEC STEPIN")
        self._read_regs()
        if self._ip() in targets:
            self._read_state(); self.state = "break"; return
        self._set_bps(targets)
        first = True
        while not self.stopping:
            if not first: self.req("EXEC STEPIN")   # step off the INT 21h we stopped on
            first = False
            self._read_regs()
            if self._ip() in targets:
                self._read_state(); self.state = "break"; return
            if self._exiting(): break
            self.req("EXEC RUN")
            time.sleep(0.05)
            while not self.stopping and not self.stopped():
                time.sleep(0.08)
            if self.stopping: return
            self._read_regs()
            if self._exiting(): break
            if self._ip() in targets:
                self._read_state(); self.state = "break"; return
        if self.stopping: return
        # the program is ending (INT 21h, AH=4Ch): let DOS finish it, the output stays in the DOSBox-X window
        self.req("EXEC BPDEL *"); self.req("EXEC RUN")
        self.line = None
        self.state = "ended"

    # ------------------------------------------------------------------ state
    def _read_regs(self):
        r = self.ev(REGS)
        if r:
            self.prev_regs, self.regs = self.regs, r

    def _read_state(self):
        self._read_regs()
        self.line = self.addr_line.get(self._ip())
        # variables from .data
        if self.var_addr:
            lo = min(a for a, _, _ in self.var_addr.values())
            hi = max(a + SIZES.get(tp, 2) * min(n, 64) for a, tp, n in self.var_addr.values())
            mem = self.memread(lo, min(hi - lo, 4096))
            self.mem = mem
            vals = {}
            for v, (a, tp, n) in sorted(self.var_addr.items(), key=lambda kv: kv[1][0]):
                sz = SIZES.get(tp, 2)
                items = []
                for k in range(min(n, 64)):
                    bs = [mem.get(a + k * sz + j) for j in range(sz)]
                    items.append(None if None in bs else int.from_bytes(bytes(bs), "little"))
                vals[v] = {"addr": f"{a:08X}", "type": tp, "count": n, "values": items, "size": sz}
            self.prev_vars, self.vars = self.vars, vals
        # stack (16 words at SS:SP) and the call stack rebuilt from return addresses
        ss, sp = self.regs.get("SS", 0), self.regs.get("ESP", 0) & 0xFFFF
        m = self.memread(ss * 16 + sp, 32)
        words = [(m.get(ss * 16 + sp + 2 * k, 0) | (m.get(ss * 16 + sp + 2 * k + 1, 0) << 8)) for k in range(16)]
        self.stack = [{"addr": f"{sp + 2 * k:04X}", "value": f"{w:04X}"} for k, w in enumerate(words)]
        frames = []
        if self.line:
            frames.append({"name": f"{self.b['name']}.exe!{self.proc_of(self.line) or 'main'}()", "line": self.line, "addr": f"{self.cs:04X}:{self.regs.get('IP', 0):04X}", "user": True})
        else:
            frames.append({"name": "DOS/BIOS or library code", "line": None, "addr": f"{self.cs:04X}:{self.regs.get('IP', 0):04X}", "user": False})
        for w in words:
            ln = self._line_for(self.cs * 16 + w - 1)
            if ln and self._is_call(ln):
                frames.append({"name": f"{self.b['name']}.exe!{self.proc_of(ln) or 'main'}()", "line": ln, "addr": f"{self.cs:04X}:{w:04X}", "user": True})
        self.frames = frames[:12]

    def snapshot(self):
        def fmt(n):
            v = self.regs.get(n)
            return "" if v is None else f"{v:0{W.get(n, 8)}X}"
        regs = [{"name": n, "value": fmt(n), "changed": bool(self.prev_regs) and self.prev_regs.get(n) != self.regs.get(n)} for n in REGS]
        fl = self.regs.get("FLAGS", 0)
        flags = {f: (fl >> b) & 1 for f, b in (("CF", 0), ("PF", 2), ("AF", 4), ("ZF", 6), ("SF", 7), ("TF", 8), ("IF", 9), ("DF", 10), ("OF", 11))}
        vars_ = [dict(d, name=v, changed=v in self.prev_vars and self.prev_vars[v]["values"] != d["values"]) for v, d in self.vars.items()]
        memory = None
        if self.mem:
            lo, hi = min(self.mem), max(self.mem) + 1
            memory = {"base": f"{lo:08X}", "bytes": [self.mem.get(a) for a in range(lo, hi)]}
        return {"state": self.state, "line": self.line, "regs": regs, "flags": flags, "vars": vars_,
                "output": self.output, "error": self.error, "lines": sorted(self.line_addr),
                "stack": self.stack, "frames": self.frames, "memory": memory, "x64": False, "bits": 16, "dos": True,
                "proc": self.proc_of(self.line)}
