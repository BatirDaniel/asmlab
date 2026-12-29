"""End-to-end tests with the real toolchain: build, run and debug the sample programs.
Each test is skipped when the tools it needs are not installed."""
import os, sys, tempfile, shutil, time, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app"))
import plat, toolchain
from debugger import Session
from dosdebug import DosSession
from runner import Run

LLVM = all((plat.LLVM_ML, plat.LLD, plat.LIB_TOOL, plat.OBJDUMP))
MISSING = toolchain.check_tools()


def wait_end(run, seconds=60):
    end = time.time() + seconds
    while run.state != "ended" and time.time() < end: time.sleep(0.1)
    return run.snapshot()


def text(snap):
    return "\n".join("".join(seg[0] for seg in row) for row in snap["rows"])


class Samples(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = os.path.join(tempfile.mkdtemp(), "samples")
        shutil.copytree(os.path.join(ROOT, "workspace", "Examples"), cls.dir)

    @classmethod
    def tearDownClass(cls):
        for f in os.listdir(cls.dir): toolchain.clean(os.path.join(cls.dir, f))
        shutil.rmtree(os.path.dirname(cls.dir))

    def build(self, name):
        src = os.path.join(self.dir, name)
        b = toolchain.build(src)
        self.assertTrue(b["ok"], b["log"])
        return b, src

    def debug(self, cls, name, lines):
        b, src = self.build(name)
        d = cls(b, src)
        try:
            d.start("step")
            seen = [d.snapshot()["line"]]
            for _ in lines[1:]:
                d.run("step"); seen.append(d.snapshot()["line"])
            snap = d.snapshot()
            self.assertIsNone(snap["error"])
            self.assertEqual(seen, lines)
            return d, snap
        finally:
            if cls is DosSession: d.stop()
            else: self.addCleanup(d.stop)

    @unittest.skipUnless(LLVM, "needs LLVM")
    def test_x64_run(self):
        b, _ = self.build("sum64.asm")
        self.assertEqual(wait_end(Run(b))["exit"], 0)

    @unittest.skipUnless(LLVM and not any("cdb" in m or "Wine" in m for m in MISSING), "needs LLVM and the debugger")
    def test_x64_debug(self):
        d, s = self.debug(Session, "sum64.asm", [11, 12, 13, 14, 15])
        self.assertEqual(s["regs"][0]["value"], "000000000000000B")
        self.assertEqual(s["vars"][0]["values"], [11])
        self.assertEqual(len(s["stack"]), 16)
        self.assertEqual(s["frames"][0]["name"], "sum64.exe!main()")
        d.run("cont")
        self.assertEqual(d.state, "ended")

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_x86_run(self):
        b, _ = self.build("expression32.asm")
        s = wait_end(Run(b))
        self.assertIn("z = (a*a - b) / c = +9", text(s))

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_x86_box_characters(self):
        src = os.path.join(self.dir, "box.asm")
        with open(src, "w") as f:
            f.write('INCLUDE Irvine32.inc\n.data\nbox BYTE 0C9h, 0CDh, 0BBh, 0\n.code\nmain PROC\n'
                    'mov edx, OFFSET box\ncall WriteString\nexit\nmain ENDP\nEND main\n')
        self.assertIn("\u2554\u2550\u2557", text(wait_end(Run(toolchain.build(src)))))

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_x86_input(self):
        b, _ = self.build("input32.asm")
        r = Run(b)
        for prompt, answer in (("Enter x:", "40\r"), ("Enter y:", "2\r")):
            end = time.time() + 30
            while prompt not in text(r.snapshot()) and time.time() < end: time.sleep(0.1)
            r.write(answer)
        self.assertIn("x + y = +42", text(wait_end(r)))

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_x86_debug(self):
        d, s = self.debug(Session, "expression32.asm", [15, 16, 17])
        self.assertEqual(s["regs"][0]["value"], "00000031")
        d.user_bps = {28}
        d.run("cont")
        s = d.snapshot()
        self.assertEqual(s["line"], 28)
        self.assertEqual({v["name"]: v["values"] for v in s["vars"]}["vector"], [2, 4, 6, 8])
        d.run("over")
        self.assertEqual(d.snapshot()["line"], 29)

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_dos_debug(self):
        self.debug(DosSession, "hello16.asm", [10, 11])

    @unittest.skipIf(MISSING, "needs the full toolchain")
    def test_live_check(self):
        r = toolchain.check(os.path.join(self.dir, "x.asm"), "INCLUDE Irvine32.inc\n.code\nmain PROC\n  mov eax, nothere\n  exit\nmain ENDP\nEND main\n")
        self.assertEqual([(m["line"], m["code"]) for m in r["messages"]], [(4, "A2006")])


if __name__ == "__main__":
    unittest.main()
