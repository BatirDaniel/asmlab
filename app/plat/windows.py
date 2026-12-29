"""Windows: every tool is native. ml.exe comes from the MASM32 SDK or Visual Studio Build Tools, llvm-ml and
lld-link from LLVM, the debugger is cdb.exe from the Windows SDK, and the console is a ConPTY (pywinpty)."""
import glob, os, queue, subprocess, threading

from .common import find_tool, run as _run

NAME = "windows"
_PF = os.environ.get("ProgramFiles", "C:\\Program Files")
_PF86 = os.environ.get("ProgramFiles(x86)", "C:\\Program Files (x86)")
_LOCAL = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)      # no console flashing up from a GUI program

SUPPORT_DIR = os.environ.get("ASMLAB_SUPPORT") or os.path.join(_LOCAL, "AsmLab")
BUILD_ROOT = os.path.join(SUPPORT_DIR, "build")
IRV = os.environ.get("ASMLAB_IRVINE") or "C:\\Irvine"
LINK16 = os.path.join(IRV, "LINK16.EXE")

LLVM_ML = find_tool("llvm-ml.exe", os.environ.get("ASMLAB_LLVM"), os.path.join(_PF, "LLVM", "bin"))
_LLVM = os.path.dirname(LLVM_ML) or os.path.join(_PF, "LLVM", "bin")
LLD = find_tool("lld-link.exe", _LLVM)
LIB_TOOL = find_tool("llvm-lib.exe", _LLVM)
OBJDUMP = find_tool("llvm-objdump.exe", _LLVM)
DOSBOX = find_tool("dosbox-x.exe", os.environ.get("ASMLAB_DOSBOX"), "C:\\DOSBox-X", os.path.join(_PF, "DOSBox-X"),
                   os.path.join(_LOCAL, "Programs", "DOSBox-X"))


def _find_ml():
    """MASM32's ml.exe 6.14 first (the version used on macOS), then the newest Visual Studio one."""
    for p in (os.environ.get("ASMLAB_ML"), "C:\\masm32\\bin\\ml.exe"):
        if p and os.path.exists(p): return p
    found = []
    for base in (_PF, _PF86):
        found += glob.glob(os.path.join(base, "Microsoft Visual Studio", "*", "*", "VC", "Tools", "MSVC", "*",
                                        "bin", "Host*", "x86", "ml.exe"))
    return max(found, default="") or find_tool("ml.exe")


ML = _find_ml()
# ml 8 and newer write COFF objects by default; LINK16 needs OMF
ML_FLAGS_DOS = [] if "masm32" in ML.lower() else ["/omf"]


def _cdb(arch):
    return find_tool("cdb.exe", os.environ.get("ASMLAB_CDB_" + arch.upper()),
                     os.path.join(_PF86, "Windows Kits", "10", "Debuggers", arch),
                     os.path.join(_PF, "Windows Kits", "10", "Debuggers", arch))


def to_win(path):
    return path


def run(argv, cwd=None):
    return _run(argv, cwd=cwd, creationflags=_NO_WINDOW)


def run_win_tools(cmds, cwd):
    out = ""
    for c in cmds:
        rc, o = run(c, cwd)
        out += o
        if rc: return rc, out
    return 0, out


def check_tools():
    miss = []
    if not ML: miss.append("ml.exe (MASM32 SDK in C:\\masm32, or Visual Studio Build Tools with the C++ workload)")
    if not os.path.isdir(IRV): miss.append(f"Irvine library ({IRV})")
    if not (LLVM_ML and LLD and LIB_TOOL and OBJDUMP): miss.append("LLVM (winget install LLVM.LLVM)")
    if not (_cdb("x86") and _cdb("x64")): miss.append("cdb.exe (Debugging Tools for Windows, from the Windows SDK installer)")
    if not DOSBOX: miss.append("DOSBox-X (winget install joncampbell123.DOSBox-X)")
    return miss


def program_argv(exe):
    return [exe]


# ----------------------------------------------------------------------------- consoles
class _QueuedReader:
    """Turns a blocking read function into read(timeout), with a background thread."""
    def __init__(self, read_some):
        self.q = queue.Queue()
        self.eof = False
        threading.Thread(target=self._pump, args=(read_some,), daemon=True).start()

    def _pump(self, read_some):
        while True:
            try: d = read_some()
            except (EOFError, OSError, ValueError): d = None
            self.q.put(d or None)
            if not d: return

    def read(self, timeout):
        if self.eof: return None
        try: d = self.q.get(timeout=timeout)
        except queue.Empty: return ""
        if d is None: self.eof = True
        return d


class Console:
    """A program in a Windows pseudo-console. The program echoes its own input, so 'echo' is not needed."""
    def __init__(self, argv, cwd, rows, cols):
        from winpty import PtyProcess
        self.p = PtyProcess.spawn(argv, cwd=cwd, dimensions=(rows, cols))
        self.read = _QueuedReader(lambda: self.p.read(65536)).read

    def write(self, text):
        self.p.write(text)

    def kill(self):
        try: self.p.terminate(force=True)
        except Exception: pass

    def wait(self):
        try: return self.p.wait()
        except Exception: return None


class PipeProcess:
    """A program driven over stdin/stdout pipes (cdb)."""
    def __init__(self, argv, cwd):
        self.p = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, creationflags=_NO_WINDOW)
        fd = self.p.stdout.fileno()
        self.read = _QueuedReader(lambda: os.read(fd, 65536).decode("cp1252", "replace")).read

    def write(self, text):
        self.p.stdin.write(text.encode("cp1252", "replace")); self.p.stdin.flush()

    def kill(self):
        try: self.p.kill()
        except Exception: pass

    def wait(self):
        return self.p.wait()


def spawn_console(argv, cwd, rows, cols, echo=True):
    return Console(argv, cwd, rows, cols)


def spawn_detached(argv):
    return subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def spawn_dosbox(argv):
    return spawn_detached(argv)          # DOSBox-X opens its own debugger window here


def native_debugger(kind, exe, cwd):
    from .dbg_cdb import Cdb, cdb_argv
    cdb = _cdb("x64" if kind == "x64" else "x86")
    if not cdb: raise RuntimeError("cdb.exe not found: install the Debugging Tools for Windows (see README)")
    return Cdb(PipeProcess(cdb_argv(cdb, exe), cwd), os.path.splitext(os.path.basename(exe))[0])


def reveal(path):
    if os.path.exists(path): subprocess.Popen(f'explorer /select,"{os.path.normpath(path)}"')
