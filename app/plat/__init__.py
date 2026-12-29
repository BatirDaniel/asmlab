"""Platform layer: everything that differs between macOS (CrossOver/Wine) and Windows (native tools).

The rest of AsmLab imports only from here and never checks sys.platform itself. Each platform module
(macos.py, windows.py) provides the same names:

  NAME                 "macos" or "windows"
  SUPPORT_DIR          per-user settings folder (config.json, webview storage)
  BUILD_ROOT           folder where builds are made (one sub-folder per source file)
  IRV                  the Irvine library folder
  ML, LINK16           ml.exe and Irvine's LINK16.EXE, as Windows paths
  ML_FLAGS_DOS         extra ml.exe flags for 16-bit (OMF) objects
  LLVM_ML, LLD, LIB_TOOL, OBJDUMP, DOSBOX   native tools ("" when not found)

  to_win(path)                  host path -> path as a Windows program sees it (C:\\...)
  run(argv, cwd)                run a native tool -> (returncode, output)
  run_win_tools(cmds, cwd)      run Windows tools one after another, stopping at the first failure -> (returncode, output)
  check_tools()                 missing tools, as install hints
  program_argv(exe)             argv that starts a built Windows program
  spawn_console(argv, cwd, rows, cols, echo)   program in a pseudo-terminal (pty / ConPTY)
  spawn_detached(argv)          start a GUI program and forget it
  spawn_dosbox(argv)            start DOSBox-X for debugging; the result has kill()
  native_debugger(kind, exe, cwd)   debugger backend: winedbg (macOS) or cdb (Windows), see dbg_winedbg.py
  reveal(path)                  show a file in Finder / Explorer

Consoles have read(timeout) -> str ("" when nothing arrived, None at the end of the output),
write(str), kill() and wait() -> exit code.
"""
import sys

from .common import ROOT  # noqa: F401

if sys.platform == "win32":
    from .windows import *  # noqa: F401,F403
else:
    from .macos import *  # noqa: F401,F403
