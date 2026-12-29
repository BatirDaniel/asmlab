"""Helpers shared by the platform modules."""
import os, shutil, subprocess, sys

# the folder with web/, workspace/ and resources/: the project folder, or PyInstaller's bundle folder
ROOT = getattr(sys, "_MEIPASS", None) or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def find_tool(name, *dirs):
    """First existing dirs/name, then PATH; "" when not found."""
    for d in dirs:
        if d and os.path.exists(os.path.join(d, name)): return os.path.join(d, name)
    return shutil.which(name) or ""


def run(argv, cwd=None, env=None, **kw):
    """Run a console tool; returns (returncode, stdout + stderr)."""
    if not argv[0]: return 1, "error: a required tool is not installed (the missing ones are listed when AsmLab starts)"
    r = subprocess.run(argv, capture_output=True, text=True, errors="replace", cwd=cwd,
                       env=dict(os.environ, **(env or {})), **kw)
    return r.returncode, (r.stdout or "") + (r.stderr or "")


def quote_win(a):
    """Quote one argument for a cmd.exe command line (only when needed)."""
    return f'"{a}"' if " " in a else a
