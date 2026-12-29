"""Debugger backend for Windows: cdb.exe (Debugging Tools for Windows) driven over stdin/stdout pipes.
It has the same interface as dbg_winedbg.WineDbg (documented there).

The debugged program gets its own console window (-2), so its output never mixes with cdb's.
cdb first stops on the loader breakpoint, before the program's own code.
"""
import re, time

PROMPT_RE = re.compile(r"(?:^|\n)\d+:\d+(?::\w+)?> ?$")
REG_RE = re.compile(r"\b(e[abcd]x|e[sd]i|e[bsi]p|efl|r[abcd]x|r[sd]i|r[bsi]p|r8|r9|r1[0-5])=([0-9a-f]{8,16})\b")


def cdb_argv(cdb, exe):
    # -2: own console window, -G: no stop when the process exits, -sins: ignore the symbol path variables (no symbol server)
    return [cdb, "-2", "-G", "-sins", exe]


def _hex(s):
    return int(s.replace("`", ""), 16)


class Cdb:
    def __init__(self, console, module):
        self.c = console
        self.module = module.lower()      # the program's module name (exe name without .exe)
        self.closed = False

    def _read(self, t):
        end, out = time.time() + t, ""
        while time.time() < end:
            d = self.c.read(0.2)
            if d is None:
                self.closed = True; break
            out += d.replace("\r", "")
            if d and PROMPT_RE.search(out): break
        return out

    def cmd(self, c, t=15):
        if self.closed: return ""
        try: self.c.write(c + "\n")
        except OSError:
            self.closed = True; return ""
        return self._read(t)

    def start(self):
        self._read(60)
        self.cmd(".prompt_allow -reg -dis -ea -src -sym", 5)   # a bare prompt after each stop

    def set_bp(self, addr):
        self.cmd(f"bp 0x{addr:x}", 5)

    def cont(self, t):
        out = self.cmd("g", t)
        ended = self.closed or bool(re.search(r"No runnable debuggees|NtTerminateProcess|^quit:", out, re.M))
        return out, not ended

    def regs(self):
        return {"EFLAGS" if k == "efl" else k.upper(): v.upper() for k, v in REG_RE.findall(self.cmd("r", 8))}

    def read_bytes(self, addr, n):
        mem = {}
        for ln in self.cmd(f"db 0x{addr:x} L0x{max(n, 1):x}", 10).splitlines():
            m = re.match(r"^([0-9a-f`]{8,17})  ((?:(?:[0-9a-f]{2}|\?\?)[ -]){1,16})", ln + " ")
            if not m: continue
            for i, bx in enumerate(re.split(r"[ -]", m.group(2).strip())):
                if bx != "??": mem[_hex(m.group(1)) + i] = int(bx, 16)
        return mem

    def read_stack(self, sp, count, width):
        vals = []
        for ln in self.cmd(f"{'dq' if width == 8 else 'dd'} 0x{sp:x} L0x{count:x}", 5).splitlines():
            m = re.match(r"^[0-9a-f`]{8,17}  (.+)$", ln)
            if m: vals += [_hex(v) for v in m.group(1).split() if re.fullmatch(r"[0-9a-f`]{8,17}", v)]
        return vals[:count]

    def backtrace(self):
        """cdb prints return addresses, so the address of frame N is the return address of frame N-1."""
        res, ret = [], 0
        for ln in self.cmd("kn 12", 5).splitlines():
            m = re.match(r"^([0-9a-f]{2})\s+[0-9a-f`]+\s+([0-9a-f`]+)\s+(\S+)", ln.strip())
            if not m: continue
            mod = re.split(r"[!+]", m.group(3))[0]
            res.append((int(m.group(1), 16), ret, None if mod.lower() == self.module else mod))
            ret = _hex(m.group(2))
        return res

    def program_text(self, out):
        return ""                         # the program writes in its own window

    def write_input(self, text):
        pass                              # ... and reads the keyboard there

    def stop(self):
        try:
            self.c.write("q\n")
            time.sleep(0.5)
        except Exception:
            pass
        self.c.kill()
