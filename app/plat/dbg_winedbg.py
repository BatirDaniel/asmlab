"""Debugger backend for macOS: winedbg (from CrossOver) driven through a pseudo-terminal.

Every backend (this one and dbg_cdb.py) offers the same small interface to debugger.Session:
  start()                      wait for the first prompt (the process is loaded, not yet at our code)
  set_bp(addr)                 breakpoint at a code address
  cont(t) -> (out, alive)      continue; out = text printed until the next stop, alive = stopped at a breakpoint
  regs() -> {"EAX": "0000002A", ...}   upper-case names (EFLAGS for the flags), hex strings
  read_bytes(addr, n) -> {addr: byte}
  read_stack(sp, count, width) -> [int, ...]
  backtrace() -> [(index, addr, module or None), ...]
  program_text(out) -> the part of out that the debugged program printed
  write_input(text), stop()
"""
import re, time

PROMPT = "Wine-dbg>"
ESC = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
REG_RE = re.compile(r"\b(EIP|ESP|EBP|EFLAGS|EAX|EBX|ECX|EDX|ESI|EDI|rip|rsp|rbp|eflags|rax|rbx|rcx|rdx|rsi|rdi|r8|r9|r10|r11|r12|r13|r14|r15)\s*:\s*([0-9a-fA-F]{8,16})")


class WineDbg:
    def __init__(self, console):
        self.c = console

    def _read(self, t, until_prompt=True):
        end, out = time.time() + t, ""
        while time.time() < end:
            d = self.c.read(0.2)
            if d is None: break
            out += d
            if d and until_prompt and ESC.sub("", out).rstrip().endswith(PROMPT):
                break
        return ESC.sub("", out)

    def cmd(self, c, t=15):
        self.c.write(c + "\r")
        return self._read(t)

    def start(self):
        self._read(40)
        time.sleep(1.5)
        self.cmd("info regs", 5)

    def set_bp(self, addr):
        self.cmd(f"break *0x{addr:x}", 5)

    def cont(self, t):
        out = self.cmd("cont", t)
        ended = (re.search(r"process \S+ has terminated|exited with|has exited|terminated|No process loaded", out, re.I)
                 and "Stopped on breakpoint" not in out)
        return out, not ended

    def regs(self):
        return {k.upper(): v.upper() for k, v in REG_RE.findall(self.cmd("info regs", 8))}

    def read_bytes(self, addr, n):
        out = self.cmd(f"x /{max(n, 2)}b 0x{addr:x}", 10)
        mem = {}
        for ln in out.splitlines():
            m = re.match(r"\s*0x([0-9a-fA-F]+)[^:]*:\s+((?:[0-9a-fA-F]{2}\s*)+)$", ln.strip())
            if m:
                a = int(m.group(1), 16)
                for i, bx in enumerate(m.group(2).split()):
                    mem[a + i] = int(bx, 16)
        return mem

    def read_stack(self, sp, count, width):
        out = self.cmd(f"x /{count * width // 4}x 0x{sp:x}", 5)
        dw = []
        for ln in out.splitlines():
            m = re.match(r"\s*0x[0-9a-fA-F]+\s*:\s+((?:[0-9a-fA-F]+\s*)+)$", ln.strip())
            if m: dw += [int(v, 16) for v in m.group(1).split()]
        if width == 8: dw = [dw[i] | (dw[i + 1] << 32) for i in range(0, len(dw) - 1, 2)]
        return dw

    def backtrace(self):
        res = []
        for ln in self.cmd("bt", 5).splitlines():
            m = re.match(r"^\s*(=>)?\s*(\d+)\s+0x([0-9a-fA-F]+)\s*(.*)$", ln)
            if not m: continue
            mm = re.search(r"in (\w+)", m.group(4))
            res.append((int(m.group(2)), int(m.group(3), 16), mm.group(1) if mm else None))
        return res

    def program_text(self, out):
        keep = []
        for ln in out.replace("\r", "").split("\n"):
            if re.match(r"^(Stopped on breakpoint|Wine-dbg>|Breakpoint #|\s*0x[0-9a-f]+|Continuing|Process of pid|Unable to|WineDbg|"
                        r"Starting debugging|Invalid address|No process loaded|cont$|info regs|Register dump|"
                        r"Process \S+ has terminated|Exception|Program terminated|Unhandled|Thread ID|Backtrace|=>)", ln.strip()):
                continue
            if re.match(r"^\s*(EIP|EAX|EBX|ECX|EDX|ESI|EDI|EBP|ESP|RIP|RAX|RBX|RCX|RDX|R\d+|CS|DS|ES|FS|GS|SS|EFLAGS|Flags)\b[:\s]", ln):
                continue
            if "Wine-dbg>" in ln: ln = ln.split("Wine-dbg>")[0]
            keep.append(ln)
        return "\n".join(keep).strip("\n")

    def write_input(self, text):
        self.c.write(text)

    def stop(self):
        try:
            self.c.write("kill\rquit\r")
            time.sleep(0.5)
            self.c.kill()
        except Exception:
            pass
