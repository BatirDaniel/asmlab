# PyInstaller recipe for Windows: dist/AsmLab/AsmLab.exe with the code, the editor and the sample programs.
# Run through build.ps1.
import os

root = os.path.dirname(os.path.dirname(SPECPATH))
data = [(os.path.join(root, d), d) for d in ("web", "workspace", "resources")]
data += [(os.path.join(root, "node_modules", "monaco-editor", "min", "vs"), "vendor/monaco/vs"),
         (os.path.join(root, "node_modules", "monaco-editor", "LICENSE"), "vendor/monaco"),
         (os.path.join(root, "LICENSE"), "."), (os.path.join(root, "VERSION"), ".")]

a = Analysis([os.path.join(root, "app", "desktop.py")], pathex=[os.path.join(root, "app")], datas=data,
             hiddenimports=["plat.windows", "plat.dbg_cdb", "winpty"])
exe = EXE(PYZ(a.pure), a.scripts, exclude_binaries=True, name="AsmLab", console=False,
          icon=os.path.join(root, "resources", "icon.png"))
COLLECT(exe, a.binaries, a.datas, name="AsmLab")
