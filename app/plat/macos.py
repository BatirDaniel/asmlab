"""macOS: the Windows tools (ml.exe 6.14, LINK16, winedbg, the built programs) run under Wine, either a plain
Wine build or CrossOver; llvm-ml, lld-link and DOSBox-X are native Homebrew tools.

Wine is chosen in this order: $ASMLAB_WINE (path of a wine binary, or "crossover"), the build that
tools/setup_toolchain.sh installs in SUPPORT_DIR/wine, CrossOver, then "wine" on the PATH.
"""
import codecs, fcntl, glob, os, pty, select, struct, subprocess, termios, threading

from .common import find_tool, quote_win, run as _run

NAME = "macos"
SUPPORT_DIR = os.environ.get("ASMLAB_SUPPORT") or os.path.expanduser("~/Library/Application Support/AsmLab")
_CROSSOVER = "/Applications/CrossOver.app/Contents/SharedSupport/CrossOver/bin/wine"
BOTTLE = os.environ.get("ASMLAB_BOTTLE", "MASM32")


def _find_wine():
    w = os.environ.get("ASMLAB_WINE", "")
    if w: return _CROSSOVER if w.lower() == "crossover" else os.path.expanduser(w)
    own = sorted(glob.glob(os.path.join(SUPPORT_DIR, "wine", "*.app", "Contents", "Resources", "wine", "bin", "wine")))
    if own: return own[-1]
    return _CROSSOVER if os.path.exists(_CROSSOVER) else find_tool("wine", "/opt/homebrew/bin", "/usr/local/bin")


WINE_BIN = _find_wine()
_IS_CROSSOVER = WINE_BIN == _CROSSOVER
_ENV = {"WINEDEBUG": "-all"}
_ENCODING = "cp1252" if _IS_CROSSOVER else "utf-8"      # what the Wine console writes to a pty
if _IS_CROSSOVER:
    DRIVE_C = os.path.expanduser(f"~/Library/Application Support/CrossOver/Bottles/{BOTTLE}/drive_c")
else:
    _PREFIX = os.environ.get("ASMLAB_WINEPREFIX") or os.path.join(SUPPORT_DIR, "wineprefix")
    DRIVE_C = os.path.join(_PREFIX, "drive_c")
    # no Mono/Gecko install prompts, and no MoltenVK log lines in the programs' output
    _ENV.update(WINEPREFIX=_PREFIX, WINEDLLOVERRIDES="mscoree,mshtml=", MVK_CONFIG_LOG_LEVEL="0")
IRV = os.path.join(DRIVE_C, "Irvine")
BUILD_ROOT = os.path.join(DRIVE_C, "asmlab")
ML = "C:\\masm32\\bin\\ml.exe"
ML_FLAGS_DOS = []
LINK16 = "C:\\Irvine\\link16.exe"
# Homebrew lives in /opt/homebrew on Apple Silicon and in /usr/local on Intel Macs
BREW = next((p for p in ("/opt/homebrew", "/usr/local") if os.path.isdir(os.path.join(p, "bin"))), "/opt/homebrew")
_LLVM_DIRS = (f"{BREW}/opt/llvm/bin", "/opt/homebrew/opt/llvm/bin", "/usr/local/opt/llvm/bin")
LLVM_ML = find_tool("llvm-ml", *_LLVM_DIRS)
_LLVM = os.path.dirname(LLVM_ML) if LLVM_ML else _LLVM_DIRS[0]
LLD = find_tool("lld-link", f"{BREW}/bin", f"{BREW}/opt/lld/bin", _LLVM)
LIB_TOOL = find_tool("llvm-lib", _LLVM)
OBJDUMP = find_tool("llvm-objdump", _LLVM)
DOSBOX = find_tool("dosbox-x", f"{BREW}/bin", "/Applications/dosbox-x.app/Contents/MacOS")


def wine_argv(*args):
    return [WINE_BIN, *(["--bottle", BOTTLE] if _IS_CROSSOVER else []), *args]


def to_win(path):
    rel = os.path.relpath(os.path.abspath(path), DRIVE_C)
    if rel.startswith(".."): return path
    return "C:\\" + ("" if rel == "." else rel.replace("/", "\\"))


def run(argv, cwd=None):
    return _run(argv, cwd=cwd, env=_ENV)


def run_win_tools(cmds, cwd):
    line = f"cd /d {to_win(cwd)} && " + " && ".join(" ".join(quote_win(a) for a in c) for c in cmds)
    return run(wine_argv(*(["--cx-app"] if _IS_CROSSOVER else []), "cmd.exe", "/c", line))


def check_tools():
    miss = []
    if not os.path.exists(WINE_BIN): miss.append("Wine or CrossOver (run tools/setup_toolchain.sh)")
    if not os.path.exists(os.path.join(DRIVE_C, "masm32", "bin", "ml.exe")): miss.append("MASM32 (C:\\masm32\\bin\\ml.exe in the Wine drive)")
    if not os.path.isdir(IRV): miss.append("Irvine library (C:\\Irvine in the Wine drive)")
    if not LLD: miss.append("lld-link (brew install lld)")
    if not LLVM_ML: miss.append("llvm-ml (brew install llvm)")
    if not DOSBOX: miss.append("DOSBox-X (brew install dosbox-x)")
    return miss


def program_argv(exe):
    return wine_argv(to_win(exe))


# ----------------------------------------------------------------------------- pseudo-terminal
class Console:
    """A program in a pty."""
    def __init__(self, argv, cwd, rows, cols, echo=True, env=None):
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            try:
                os.chdir(cwd)
                if not echo:
                    a = termios.tcgetattr(0); a[3] &= ~termios.ECHO
                    termios.tcsetattr(0, termios.TCSANOW, a)
                os.environ.update(env or {})
                os.execv(argv[0], argv)
            finally:
                os._exit(127)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        self.code = None
        self.decode = codecs.getincrementaldecoder(_ENCODING)("replace").decode

    def read(self, timeout):
        r, _, _ = select.select([self.fd], [], [], timeout)
        if not r: return ""
        try: d = os.read(self.fd, 65536)
        except OSError: return None
        return self.decode(d) if d else None

    def write(self, text):
        os.write(self.fd, text.encode(_ENCODING, "replace"))

    def kill(self):
        try: os.kill(self.pid, 9)
        except Exception: pass

    def wait(self):
        if self.code is None:
            try:
                _, st = os.waitpid(self.pid, 0)
                self.code = os.waitstatus_to_exitcode(st)
            except Exception:
                pass
        return self.code


def spawn_console(argv, cwd, rows, cols, echo=True):
    return Console(argv, cwd, rows, cols, echo, env=_ENV)


def spawn_detached(argv):
    subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


class _DosBox:
    """DOSBox-X needs a terminal for its debugger; the pty output is read and thrown away."""
    def __init__(self, argv):
        self.c = Console(argv, os.getcwd(), 50, 160, env={"TERM": "xterm-256color"})
        threading.Thread(target=self._drain, daemon=True).start()

    def _drain(self):
        while self.c.read(0.5) is not None: pass

    def kill(self):
        self.c.kill(); self.c.wait()


def spawn_dosbox(argv):
    return _DosBox(argv)


def native_debugger(kind, exe, cwd):
    from .dbg_winedbg import WineDbg
    return WineDbg(spawn_console(wine_argv("winedbg", to_win(exe)), cwd, 200, 250))


def reveal(path):
    if os.path.exists(path): subprocess.Popen(["open", "-R", path])
