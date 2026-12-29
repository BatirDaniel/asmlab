"""Tests that need no assembler: parsers, platform detection, the cdb backend and the server's request checks."""
import http.client, os, sys, threading, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app"))
import server, toolchain
from plat.dbg_cdb import Cdb


class Detection(unittest.TestCase):
    def test_kinds(self):
        for text, kind in (("INCLUDE Irvine32.inc", "x86"), ("INCLUDE Irvine16.inc", "dos"), (".model small", "dos"),
                           ("mov rax, 5", "x64"), ("INCLUDE Irvine32.inc\n; asmlab: x64", "x64"), ("; uses rax\nmov eax, 1", "x86")):
            self.assertEqual(toolchain.detect_kind(text), kind, text)


class Messages(unittest.TestCase):
    def test_masm(self):
        m = toolchain.parse_messages("prog.asm(12) : error A2006: undefined symbol : total", "prog")
        self.assertEqual((m[0]["sev"], m[0]["line"], m[0]["code"]), ("error", 12, "A2006"))

    def test_llvm(self):
        m = toolchain.parse_messages("prog.asm:7:9: error: invalid operand for instruction", "prog")
        self.assertEqual((m[0]["sev"], m[0]["line"]), ("error", 7))


class FakeCdb:
    """Answers debugger commands with text in cdb's documented format."""
    ANSWERS = {
        "r": "eax=0000002a ebx=7ffd1000 ecx=00000000 edx=00000000 esi=00000000 edi=00000000\n"
             "eip=00401005 esp=0019ff74 ebp=0019ff80 iopl=0         nv up ei pl zr na pe nc\n"
             "cs=0023  ss=002b  ds=002b  es=002b  fs=0053  gs=002b             efl=00000246\n",
        "db 0x404000 L0x12": "00404000  07 00 00 00 04 00 00 00-05 00 00 00 ff 00 00 00  ................\n00404010  41 ??                                            A?\n",
        "dd 0x19ff74 L0x2": "0019ff74  76fd7ba9 00401020\n",
        "dq 0x14fe28 L0x1": "00000000`0014fe28  00007ff8`12345678\n",
        "kn 12": " # ChildEBP RetAddr  \n00 0019ff74 76fd7ba9 prog+0x1005\n01 0019ff84 77a6c0cb KERNEL32!BaseThreadInitThunk+0x19\n",
        "g": "Breakpoint 0 hit\n",
    }

    def __init__(self): self.out = ["Microsoft (R) Windows Debugger\r\n0:000> "]
    def write(self, text): self.out += [self.ANSWERS.get(text.strip(), "").replace("\n", "\r\n"), "0:000> "]
    def read(self, timeout): return self.out.pop(0) if self.out else None
    def kill(self): pass


class CdbParsing(unittest.TestCase):
    def setUp(self):
        self.d = Cdb(FakeCdb(), "PROG"); self.d.start()

    def test_state(self):
        self.assertTrue(self.d.cont(5)[1])
        r = self.d.regs()
        self.assertEqual((r["EAX"], r["EIP"], r["EFLAGS"]), ("0000002A", "00401005", "00000246"))
        mem = self.d.read_bytes(0x404000, 18)
        self.assertEqual((mem[0x404000], mem[0x404008], mem[0x40400C], mem[0x404010], len(mem)), (7, 5, 255, 0x41, 17))
        self.assertEqual(self.d.read_stack(0x19FF74, 2, 4), [0x76FD7BA9, 0x401020])
        self.assertEqual(self.d.read_stack(0x14FE28, 1, 8), [0x7FF812345678])
        self.assertEqual(self.d.backtrace(), [(0, 0, None), (1, 0x76FD7BA9, "KERNEL32")])

    def test_x64_backtrace(self):
        self.d.c.ANSWERS = {"kn 12": " # Child-SP          RetAddr               Call Site\n"
                                     "00 00000000`0014fe28 00007ff8`12345678     prog+0x1005\n"
                                     "01 00000000`0014fe30 00000000`00000000     KERNEL32!BaseThreadInitThunk+0x1d\n"}
        self.assertEqual(self.d.backtrace(), [(0, 0, None), (1, 0x7FF812345678, "KERNEL32")])

    def test_exit(self):
        self.d.c.out = []                       # cdb quits together with the program (-G)
        self.assertFalse(Cdb(type("C", (), {"write": lambda *a: None, "read": lambda *a: None})(), "p").cont(1)[1])


class RequestChecks(unittest.TestCase):
    def setUp(self):
        self.srv = server.Server(("127.0.0.1", 0), server.H)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close()

    def status(self, headers):
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        c.request("GET", "/", headers=headers)
        code = c.getresponse().status
        c.close()
        return code

    def test_only_our_page(self):
        self.assertEqual(self.status({}), 200)
        self.assertEqual(self.status({"Origin": f"http://127.0.0.1:{self.port}"}), 200)
        self.assertEqual(self.status({"Origin": "https://example.com"}), 403)
        self.assertEqual(self.status({"Host": "example.com"}), 403)


if __name__ == "__main__":
    unittest.main()
