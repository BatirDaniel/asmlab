"""Debugging Windows programs (x86/x64), on top of the platform's native debugger (winedbg or cdb).

Source lines are tied to addresses in the executable through the MASM listing (.lst, x86) or the
disassembled object (x64), plus the linker's map. The first address of every code line gets a breakpoint;
"step" means continuing to the next line, as in Visual Studio.
"""
import os, re, threading

import plat

REG32 = ["EAX", "EBX", "ECX", "EDX", "ESI", "EDI", "EBP", "ESP", "EIP", "EFLAGS"]
REG64 = ["RAX", "RBX", "RCX", "RDX", "RSI", "RDI", "RBP", "RSP", "R8", "R9", "R10", "R11", "R12", "R13", "R14", "R15", "RIP", "EFLAGS"]
SIZES = {"byte": 1, "sbyte": 1, "word": 2, "sword": 2, "dword": 4, "sdword": 4, "qword": 8, "fword": 6, "tbyte": 10,
         "real4": 4, "real8": 8, "real10": 10}


def norm(s):
    return re.sub(r"\s+", " ", s.expandtabs(8)).strip().lower()


# ----------------------------------------------------------------------------- listing x86
def parse_lst(lst_path, src_lines):
    """From the MASM listing: {source line: code offset} (first address), the variables
    {name: (offset, type, count)} and the procedures {name: offset}."""
    lines = open(lst_path, encoding="latin-1").read().split("\n")
    line_addr, procs, seg = {}, {}, None
    sp, cur = 0, None
    last_end = None   # offset after the last listed instruction
    NO_CODE = {"proc", "endp", "end", "include", "includelib", "option", "assume", "align", "even", "org", "local", "public",
               "extern", "extrn", "externdef", "proto", "title", "subtitle", "comment", "macro", "endm", "struct", "ends", "label", "equ", "textequ"}
    for raw in lines:
        if raw.startswith("Microsoft (R) Macro Assembler"):
            continue
        if re.search(r"Symbols \d+ - \d+", raw) or raw.startswith("Segments and Groups"):
            break
        l = raw.replace("\x0c", "").expandtabs(8)
        if len(l) <= 32:
            continue
        prefix, text = l[:32], l[32:]
        marker = prefix[24:32].strip()
        in_main = not marker or not (marker.isdigit() or marker == "C")
        m = re.match(r"^\s*([0-9A-F]{4,8})\s*(.*)$", prefix[:30] if not in_main else prefix)
        matched = False
        if in_main and text.strip():
            t = norm(text)
            # match with the next line of the source file
            for k in range(sp, min(sp + 400, len(src_lines))):
                if norm(src_lines[k]) == t:
                    cur, sp = k + 1, k + 1
                    matched = True
                    break
        st = norm(text)
        if re.match(r"^(\w+\s+)?\.code\b", st) or re.search(r"\b_text\s+segment\b", st): seg = "code"
        elif re.match(r"^\.(data\??|const|stack)\b", st) or re.search(r"\b_data\s+segment\b", st): seg = "data"
        has_code = False
        if m and seg == "code" and cur:
            code = m.group(2).strip()
            if code and re.match(r"^[0-9A-F]{2}", code):
                off = int(m.group(1), 16)
                line_addr.setdefault(cur, off)
                has_code = True
                nbytes = sum(len(x) // 2 for x in re.findall(r"\b[0-9A-F]{2,}\b", code.split("  ")[0] if "  " in code else code))
                last_end = off + nbytes
        # a macro call (exit, mWrite, user macros): MASM does not list the expanded code,
        # so the line starts right after the previous instruction
        if matched and not has_code and seg == "code" and last_end is not None and cur not in line_addr:
            words = re.sub(r";.*", "", st).split()
            if words and not words[0].endswith(":") and not words[0].startswith(".") and words[0] not in NO_CODE \
                    and not (len(words) > 1 and words[1] in NO_CODE) and not re.match(r"^\w+\s*(=|equ\b)", st):
                line_addr[cur] = last_end
        pm = re.match(r"^(\w+)\s+proc\b", st)
        if pm and m and seg == "code":
            procs[pm.group(1)] = int(m.group(1), 16)
    # symbol table: the variables in .data
    vars_ = {}
    txt = "\n".join(lines)
    i = txt.find("Symbols:")
    if i >= 0:
        for ln in txt[i:].splitlines():
            mm = re.match(r"^(\S+?)\s*(?:\. )*\.?\s+(Byte|Word|DWord|QWord|FWord|TByte|Real4|Real8|Real10|SByte|SWord|SDWord)\s+([0-9A-F]{4,8})\s+(_DATA|DGROUP|_BSS|DATA)\b(.*)$", ln.strip(), re.I)
            if mm:
                ln_m = re.search(r"Length=\s*([0-9A-F]+)", mm.group(5))
                n = int(ln_m.group(1), 16) if ln_m else 1
                vars_[mm.group(1)] = (int(mm.group(3), 16), mm.group(2).lower(), n)
    # MASM does not give array lengths: take the distance to the next variable
    order = sorted(vars_.items(), key=lambda kv: kv[1][0])
    for i, (v, (off, tp, n)) in enumerate(order):
        sz = SIZES.get(tp, 4)
        if i + 1 < len(order) and order[i + 1][1][0] > off:
            n = max(1, (order[i + 1][1][0] - off) // sz)
        else:
            n = decl_count(src_lines, v, sz)
        vars_[v] = (off, tp, min(n, 256))
    return line_addr, vars_, procs


def decl_count(src_lines, name, sz):
    """Number of elements in a variable's declaration (DUP, lists, strings)."""
    for s in src_lines:
        m = re.match(r"^\s*" + re.escape(name) + r"\s+\w+\s+(.*)$", s.split(";")[0], re.I)
        if m:
            init = m.group(1)
            d = re.search(r"(\d+)\s+dup", init, re.I)
            if d: return int(d.group(1))
            n = 0
            for part in re.findall(r"'[^']*'|\"[^\"]*\"|[^,]+", init):
                part = part.strip()
                if not part or part == ",": continue
                n += max(1, (len(part) - 2) // sz) if part[0] in "'\"" else 1
            return max(n, 1)
    return 1


# ----------------------------------------------------------------------------- x64 (no listing)
def parse_x64(dis_text, src_lines):
    """Pair the disassembled instructions, in order, with the code lines of the .code section."""
    ins = []
    for ln in dis_text.splitlines():
        m = re.match(r"^\s+([0-9a-f]+):\s+((?:[0-9a-f]{2} )+)\s*(.*)$", ln)
        if m:
            ins.append(int(m.group(1), 16))
    direct = re.compile(r"^\s*(\.data|\.code|end\b|\w+\s+(proc|endp)\b|extern|public|include|option|\w+\s+(qword|dword|word|byte|sbyte|sword|sdword|real4|real8)\b|\w+\s+equ\b|\w+\s*=|;|$)", re.I)
    line_addr, procs, k, code = {}, {}, 0, False
    for i, s in enumerate(src_lines, 1):
        t = s.split(";")[0].strip()
        if re.match(r"^\.code", t, re.I): code = True; continue
        if re.match(r"^\.data", t, re.I): code = False; continue
        if not code: continue
        pm = re.match(r"^(\w+)\s+proc\b", t, re.I)
        if pm and k < len(ins): procs[pm.group(1)] = ins[k]
        t2 = re.sub(r"^\w+:\s*", "", t)
        if t2 and not direct.match(t2) and k < len(ins):
            line_addr[i] = ins[k]; k += 1
    return line_addr, {}, procs


def map_symbols(path):
    syms = {}
    for ln in open(path, encoding="latin-1"):
        m = re.match(r"\s*\w{4}:\w{8}\s+(\S+)\s+([0-9a-f]{8,16})\s", ln)
        if m:
            syms[m.group(1)] = int(m.group(2), 16)
    return syms


def data_vars_x64(src_lines, syms):
    """Variables declared in .data (x64): name, type and address from the map."""
    vars_, data = {}, False
    for s in src_lines:
        t = s.split(";")[0].strip()
        if re.match(r"^\.data", t, re.I): data = True; continue
        if re.match(r"^\.code", t, re.I): data = False; continue
        m = re.match(r"^(\w+)\s+(byte|sbyte|word|sword|dword|sdword|qword|real4|real8|db|dw|dd|dq)\b(.*)$", t, re.I)
        if data and m and m.group(1) in syms:
            tp = {"db": "byte", "dw": "word", "dd": "dword", "dq": "qword"}.get(m.group(2).lower(), m.group(2).lower())
            dm = re.search(r"(\d+)\s+dup", m.group(3), re.I)
            n = int(dm.group(1)) if dm else max(1, len(m.group(3).split(",")))
            vars_[m.group(1)] = (syms[m.group(1)], tp, n)
    return vars_


# ----------------------------------------------------------------------------- the session
class Session:
    def __init__(self, build, src_path):
        self.b = build
        self.src_path = src_path
        self.lock = threading.Lock()
        self.output = ""        # what the program prints (without the debugger's messages)
        self.state = "starting"
        self.line = None
        self.regs, self.prev_regs = {}, {}
        self.vars = {}
        self.error = None
        self.dbg = None
        self.x64 = build["kind"] == "x64"
        src_lines = open(src_path, encoding="latin-1").read().split("\n")
        udir, name = build["dir"], build["name"]
        syms = map_symbols(os.path.join(udir, name + ".map"))
        if self.x64:
            la, _, procs = parse_x64(open(os.path.join(udir, name + ".dis")).read(), src_lines)
            text_base = syms.get("main", 0x401000) - procs.get("main", 0)
            self.var_addr = data_vars_x64(src_lines, syms)
        else:
            la, vars_, procs = parse_lst(os.path.join(udir, name + ".lst"), src_lines)
            main_off = procs.get("main", 0)
            main_addr = syms.get("_main@0") or syms.get("_main") or syms.get("main") or 0x401000
            text_base = main_addr - main_off
            # address of the data section, from any variable present in the map
            self.var_addr = {}
            data_base = None
            for v, (off, tp, n) in vars_.items():
                a = syms.get("_" + v) or syms.get(v)
                if a is not None:
                    data_base = a - off; break
            for v, (off, tp, n) in vars_.items():
                a = syms.get("_" + v) or syms.get(v) or (data_base + off if data_base is not None else None)
                if a is not None and not v.startswith("??"):
                    self.var_addr[v] = (a, tp, n)
        self.line_addr = {ln: text_base + off for ln, off in la.items()}
        self.addr_line = {a: ln for ln, a in self.line_addr.items()}
        self.user_bps = set()
        # line ranges of the procedures (for Step Out and Call Stack)
        self.proc_ranges, cur = {}, None
        for i, ln in enumerate(src_lines, 1):
            m = re.match(r"^\s*([A-Za-z_@?$][\w@?$]*)\s+PROC\b", ln, re.I)
            if m: cur = (m.group(1), i)
            m = re.match(r"^\s*([A-Za-z_@?$][\w@?$]*)\s+ENDP\b", ln, re.I)
            if m and cur: self.proc_ranges[cur[0]] = (cur[1], i); cur = None
        self.stack, self.frames, self.mem = [], [], {}

    def start(self, mode="step"):
        try:
            self.dbg = plat.native_debugger(self.b["kind"], self.b["exe"], self.b["dir"])
            self.dbg.start()
            for a in sorted(self.addr_line):
                self.dbg.set_bp(a)
        except Exception as e:
            self.error = str(e); self.state = "ended"
            return
        # F10 stops on the first line; F5 runs to the user's first breakpoint
        self.run("step" if mode == "step" or not self.user_bps else "cont")

    def write_input(self, text):
        if self.dbg: self.dbg.write_input(text)

    def _continue(self, t):
        """Run to the next breakpoint and read the state there. False when the program has ended."""
        out, alive = self.dbg.cont(t)
        txt = self.dbg.program_text(out)
        if txt: self.output += txt + "\n"
        r = self.dbg.regs() if alive else {}
        ip = r.get("RIP") or r.get("EIP")
        if not ip:
            self.state = "ended"
            return False
        self.prev_regs, self.regs = self.regs, r
        self.line = self.addr_line.get(int(ip, 16))
        self._read_vars()
        self._read_stack()
        return True

    def proc_of(self, line):
        for n, (a, b) in self.proc_ranges.items():
            if line and a <= line <= b: return n
        return None

    def _line_for(self, addr):
        best = None
        for a, ln in self.addr_line.items():
            if a <= addr and (best is None or a > best[0]): best = (a, ln)
        return best[1] if best and addr - best[0] < 0x1000 else None

    def _read_stack(self):
        sp = self.regs.get("RSP") or self.regs.get("ESP")
        self.stack = []
        if sp:
            w, a0 = 8 if self.x64 else 4, int(sp, 16)
            self.stack = [{"addr": f"{a0 + k * w:0{w * 2}X}", "value": f"{v:0{w * 2}X}"} for k, v in enumerate(self.dbg.read_stack(a0, 16, w))]
        frames = []
        for idx, addr, mod in self.dbg.backtrace():
            if idx == 0: addr = addr or int(self.regs.get("RIP") or self.regs.get("EIP"), 16)
            line = self.line if idx == 0 else (self._line_for(addr) if self.x64 else None)
            if line:
                frames.append({"name": f"{self.b['name']}.exe!{self.proc_of(line) or 'main'}()", "line": line, "addr": f"{addr:08X}", "user": True})
            else:
                frames.append({"name": f"{mod or '?'}.dll", "line": None, "addr": f"{addr:08X}", "user": False})
        # on x86 the backtrace misses calls inside our program: rebuild them from the return addresses on the stack
        if not self.x64:
            frames = [f for f in frames if f["user"] or not f["addr"].startswith("004")]
            extra = []
            src = getattr(self, "_src", None) or open(self.src_path, encoding="latin-1").read().split("\n")
            self._src = src
            for e in self.stack:
                ln = self._line_for(int(e["value"], 16) - 1)
                if ln and re.match(r"^\s*(\w+:)?\s*(call|invoke)\b", src[ln - 1], re.I): extra.append({"name": f"{self.b['name']}.exe!{self.proc_of(ln) or 'main'}()", "line": ln, "addr": e["value"][-8:], "user": True})
            frames = frames[:1] + extra + frames[1:]
        self.frames = frames[:12]

    def run(self, how="cont", t=600):
        """how: cont (to the next user breakpoint), step (next line), over (past a call),
        out (until the current procedure returns)."""
        with self.lock:
            self.state = "running"
            try:
                if how == "out":
                    cur = self.proc_of(self.line)
                    for _ in range(100000):
                        if not self._continue(t): return
                        if self.proc_of(self.line) != cur or self.line in self.user_bps: break
                    self.state = "break"; return
                if how == "over" and self.line is not None:
                    src = open(self.src_path, encoding="latin-1").read().split("\n")
                    is_call = re.match(r"^\s*(\w+:)?\s*(call|invoke)\b", src[self.line - 1], re.I)
                    if is_call:
                        nxt = min((a for a in self.addr_line if a > self.line_addr[self.line]), default=None)
                        for _ in range(100000):
                            if not self._continue(t): return
                            ip = int((self.regs.get("RIP") or self.regs.get("EIP")), 16)
                            if ip == nxt or (self.line in self.user_bps): break
                        self.state = "break"; return
                stop_any = how in ("step", "over")
                for _ in range(100000):
                    if not self._continue(t): return
                    if stop_any or self.line in self.user_bps: break
                self.state = "break"
            except Exception as e:
                self.error = str(e); self.state = "ended"

    def _read_vars(self):
        if not self.var_addr: return
        lo = min(a for a, _, _ in self.var_addr.values())
        hi = max(a + SIZES.get(tp, 4) * min(n, 64) for a, tp, n in self.var_addr.values())
        size = min(hi - lo, 4096)
        mem = self.dbg.read_bytes(lo, max(size, 2))
        self.mem = mem
        vals = {}
        for v, (a, tp, n) in sorted(self.var_addr.items(), key=lambda kv: kv[1][0]):
            sz = SIZES.get(tp, 4)
            items = []
            for k in range(min(n, 64)):
                bs = [mem.get(a + k * sz + j) for j in range(sz)]
                if None in bs: items.append(None); continue
                items.append(int.from_bytes(bytes(bs), "little"))
            vals[v] = {"addr": f"{a:08X}", "type": tp, "count": n, "values": items, "size": sz}
        self.prev_vars, self.vars = getattr(self, "vars", {}), vals

    def snapshot(self):
        names = REG64 if self.x64 else REG32
        regs = [{"name": r, "value": self.regs.get(r, ""), "changed": bool(self.prev_regs) and self.prev_regs.get(r) != self.regs.get(r)} for r in names]
        fl = int(self.regs.get("EFLAGS", "0") or "0", 16)
        flags = {f: (fl >> b) & 1 for f, b in (("CF", 0), ("PF", 2), ("AF", 4), ("ZF", 6), ("SF", 7), ("TF", 8), ("IF", 9), ("DF", 10), ("OF", 11))}
        pv = getattr(self, "prev_vars", {})
        vars_ = []
        for v, d in self.vars.items():
            vars_.append(dict(d, name=v, changed=v in pv and pv[v]["values"] != d["values"]))
        memory = None
        if self.mem:
            lo = min(self.mem); hi = max(self.mem) + 1
            memory = {"base": f"{lo:08X}", "bytes": [self.mem.get(a) for a in range(lo, hi)]}
        return {"state": self.state, "line": self.line, "regs": regs, "flags": flags, "vars": vars_,
                "output": self.output, "error": self.error, "lines": sorted(self.line_addr),
                "stack": self.stack, "frames": self.frames, "memory": memory, "x64": self.x64,
                "proc": self.proc_of(self.line)}

    def stop(self):
        if self.dbg: self.dbg.stop()
        self.state = "ended"
