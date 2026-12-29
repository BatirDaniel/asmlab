"""Assembling and linking MASM programs.

x86 (32-bit): ml.exe + lld-link + Irvine32
x64         : llvm-ml -m64 (compatible with ml64) + lld-link (+ Irvine64.obj when used)
DOS (16-bit): ml.exe + LINK16.EXE + Irvine16, run in DOSBox-X
"""
import glob, hashlib, os, re, shutil

import plat
from plat import BUILD_ROOT, IRV, ML, check_tools  # noqa: F401  (check_tools is used by the server and the scripts)

ROOT = plat.ROOT
KINDS = {"x86": "x86 (32-bit)", "x64": "x64 (64-bit)", "dos": "DOS (16-bit)"}


def detect_kind(text):
    """The program's platform, from its source (a '; asmlab: x64|x86|dos' comment overrides it)."""
    m = re.search(r";\s*asmlab\s*:\s*(x64|x86|dos)", text, re.I)
    if m: return m.group(1).lower()
    t = re.sub(r";[^\n]*", "", text).lower()
    if "irvine16" in t or re.search(r"\.model\s+(small|tiny|medium|compact|large)", t) or re.search(r"\bint\s+21h", t):
        return "dos"
    if "irvine64" in t: return "x64"
    if "irvine32" in t or re.search(r"\.(386|486|586|686)", t) or re.search(r"\.model\s+flat", t):
        return "x86"
    if re.search(r"\b(rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8|r9|r1[0-5])\b", t): return "x64"
    return "x86"


def build_dir(src):
    """The build folder of a source file: BUILD_ROOT/<name>_<hash>."""
    base = os.path.splitext(os.path.basename(src))[0]
    h = hashlib.md5(os.path.abspath(src).encode()).hexdigest()[:6]
    name = re.sub(r"[^A-Za-z0-9_]", "_", base)[:20] + "_" + h
    return os.path.join(BUILD_ROOT, name)


ERR_RE = re.compile(r"^(?P<file>[^\s(][^(]*?)\((?P<line>\d+)\)\s*:\s*(?P<sev>fatal error|error|warning)\s+(?P<code>\w+)\s*:\s*(?P<msg>.*)$", re.I)
LLVM_RE = re.compile(r"^(?P<file>[^:]+):(?P<line>\d+):(?P<col>\d+):\s*(?P<sev>error|warning):\s*(?P<msg>.*)$")


def parse_messages(out, srcname):
    """Assembler and linker messages -> a list of {sev, line, code, msg, file}."""
    res = []
    for ln in out.splitlines():
        ln = ln.strip()
        m = ERR_RE.match(ln)
        if m:
            res.append({"sev": "warning" if "warning" in m["sev"].lower() else "error", "line": int(m["line"]),
                        "code": m["code"], "msg": m["msg"].strip(), "file": os.path.basename(m["file"].replace("\\", "/"))})
            continue
        m = LLVM_RE.match(ln)
        if m:
            res.append({"sev": m["sev"], "line": int(m["line"]), "code": "", "msg": m["msg"].strip(),
                        "file": os.path.basename(m["file"])})
            continue
        if re.search(r"\b(error|unresolved|undefined symbol|LNK\d+|L\d{4})\b", ln, re.I) and not ln.lower().startswith("assembling"):
            res.append({"sev": "error", "line": 0, "code": "", "msg": ln, "file": ""})
    return res


def build(src, kind=None):
    """Assemble and link src. Returns a dict with ok, log (the Output text), messages and exe."""
    text = open(src, encoding="latin-1").read()
    kind = kind or detect_kind(text)
    name = re.sub(r"[^A-Za-z0-9_]", "_", os.path.splitext(os.path.basename(src))[0])[:20] or "prog"
    udir = build_dir(src)
    shutil.rmtree(udir, ignore_errors=True)
    os.makedirs(udir)
    # the source and its neighbours (.inc and .asm files it may include)
    for f in glob.glob(os.path.join(os.path.dirname(src), "*")):
        if f.lower().endswith((".inc", ".asm", ".mac", ".txt")) and os.path.isfile(f):
            dst = os.path.join(udir, os.path.basename(f))
            shutil.copy(f, dst)
    shutil.copy(src, os.path.join(udir, name + ".asm"))
    log = [f"------ Build started: Project: {name}, Configuration: Debug {KINDS[kind]} ------"]
    res = {"ok": False, "kind": kind, "name": name, "dir": udir}

    def fail(out, step):
        log.append(out.rstrip())
        msgs = parse_messages(out, name) or [{"sev": "error", "line": 0, "code": "", "msg": f"{step} failed", "file": ""}]
        nerr = sum(1 for m in msgs if m["sev"] == "error")
        log.append(f"{name}.asm: {nerr} error(s)")
        log.append("========== Build: 0 succeeded, 1 failed, 0 up-to-date, 0 skipped ==========")
        res.update(log="\n".join(log), messages=msgs)
        return res

    if kind == "x86":
        log.append(f"> ml.exe /c /coff /Zi /Fl {name}.asm")
        rc, o = plat.run_win_tools([[ML, "/nologo", "/c", "/coff", "/Zi", "/Fl", "/I" + plat.to_win(IRV), f"{name}.asm"]], udir)
        if rc or re.search(r"\berror\b", o, re.I): return fail(o, "Assembly")
        log.append(clean_ml(o))
        args = [plat.LLD, "/nologo", "/subsystem:console", "/entry:main@0", "/safeseh:no", "/fixed", "/dynamicbase:no",
                "/base:0x400000", "/debug:none", f"/map:{name}.map", f"{name}.obj",
                os.path.join(IRV, "Irvine32.lib"), os.path.join(IRV, "Kernel32.Lib"), os.path.join(IRV, "User32.Lib"),
                f"/out:{name}.exe"]
        log.append(f"> link {name}.obj Irvine32.lib kernel32.lib user32.lib /subsystem:console")
        rc, o = plat.run(args, cwd=udir)
        if rc and "main@0" in o:   # 'main' is not a plain PROC without parameters: try the undecorated name
            args[3] = "/entry:main"; rc, o = plat.run(args, cwd=udir)
        if rc: return fail(o, "Linking")
    elif kind == "dos":
        log.append(f"> ml.exe /c /Zi /Fl {name}.asm")
        log.append(f"> link16 {name}.obj,,,Irvine16.lib")
        rc, o = plat.run_win_tools([
            [ML, "/nologo", "/c", *plat.ML_FLAGS_DOS, "/Zi", "/Fl", "/I" + plat.to_win(IRV), f"{name}.asm"],
            [plat.LINK16, "/NOLOGO", "/MAP", f"{name},,{name},{plat.to_win(os.path.join(IRV, 'Irvine16'))};"]], udir)
        if rc or re.search(r"\berror\b|warning L", o, re.I): return fail(o, "Assembly/linking")
        log.append(clean_ml(o))
    else:
        log.append(f"> ml64 /c {name}.asm   (llvm-ml -m64)")
        rc, o = plat.run([plat.LLVM_ML, "-m64", "-c", f"-Fo{name}.obj", f"{name}.asm"], cwd=udir)
        if rc: return fail(o, "Assembly")
        k64 = os.path.join(BUILD_ROOT, "kernel32_x64.lib")
        if not os.path.exists(k64):
            fn = ["ExitProcess", "GetStdHandle", "WriteConsoleA", "ReadConsoleA", "GetConsoleMode", "SetConsoleMode",
                  "GetSystemTime", "GetLastError", "Sleep", "GetTickCount", "SetConsoleTextAttribute"]
            open(os.path.join(BUILD_ROOT, "k64.def"), "w").write("LIBRARY kernel32.dll\nEXPORTS\n" + "\n".join(fn) + "\n")
            plat.run([plat.LIB_TOOL, "/machine:x64", f"/def:{os.path.join(BUILD_ROOT, 'k64.def')}", f"/out:{k64}"])
        objs = [f"{name}.obj"] + ([os.path.join(IRV, "Lib64", "Irvine64.obj")] if "irvine64" in text.lower() else [])
        log.append(f"> link {' '.join(os.path.basename(o) for o in objs)} kernel32.lib /subsystem:console")
        rc, o = plat.run([plat.LLD, "/nologo", "/subsystem:console", "/entry:main", "/fixed", "/dynamicbase:no", "/base:0x400000",
                    "/largeaddressaware:no", f"/map:{name}.map"] + objs + [k64, f"/out:{name}.exe"], cwd=udir)
        if rc: return fail(o, "Linking")
        rc, dis = plat.run([plat.OBJDUMP, "-d", "--x86-asm-syntax=intel", f"{name}.obj"], cwd=udir)
        open(os.path.join(udir, f"{name}.dis"), "w").write(dis)
    log.append(f"{name}.exe -> {plat.to_win(os.path.join(udir, name + '.exe'))}")
    log.append("========== Build: 1 succeeded, 0 failed, 0 up-to-date, 0 skipped ==========")
    res.update(ok=True, log="\n".join(l for l in log if l), messages=parse_messages(o, name),
               exe=os.path.join(udir, name + ".exe"))
    return res


def clean_ml(o):
    lines = [l for l in o.splitlines() if l.strip() and not l.startswith(" Assembling")]
    return "\n".join(lines)


def check(src, text, kind=None):
    """Quick syntax-only check of the unsaved text in the editor. Returns the list of messages."""
    kind = kind or detect_kind(text)
    h = hashlib.md5(os.path.abspath(src).encode()).hexdigest()[:6]
    udir = os.path.join(BUILD_ROOT, "_check_" + h)
    os.makedirs(udir, exist_ok=True)
    for f in glob.glob(os.path.join(os.path.dirname(src), "*")):
        if f.lower().endswith((".inc", ".mac")) and os.path.isfile(f):
            shutil.copy(f, os.path.join(udir, os.path.basename(f)))
    name = "chk"
    open(os.path.join(udir, name + ".asm"), "w", encoding="latin-1", errors="replace").write(text)
    if kind == "x64":
        rc, o = plat.run([plat.LLVM_ML, "-m64", "-c", "-Fo" + os.path.join(udir, "chk.obj"), name + ".asm"], cwd=udir)
    else:
        args = ["/nologo", "/c", "/Zs", "/I" + plat.to_win(IRV)] + (["/coff"] if kind == "x86" else [])
        rc, o = plat.run_win_tools([[ML, *args, name + ".asm"]], udir)
    msgs = [m for m in parse_messages(o, name) if m["line"] > 0 and m["file"].lower().startswith("chk.")]
    for m in msgs: m["file"] = os.path.basename(src)
    return {"kind": kind, "messages": msgs}


def clean(src):
    udir = build_dir(src)
    shutil.rmtree(udir, ignore_errors=True)
    return udir
