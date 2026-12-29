# Installation guide

AsmLab has two parts: the app, and the toolchain it drives (assembler, linker, debugger). When a tool is missing, AsmLab names it in the Output window at startup.

## macOS

### The app

Run `./install.sh` from the project folder. It downloads the editor files, builds `AsmLab.app` and copies it to Applications. To build a disk image instead, run `./tools/build_dmg.sh`.

AsmLab is not notarized by Apple. If macOS refuses to open a copy you downloaded as a DMG, allow it in System Settings > Privacy & Security.

The first start creates a Python environment, which takes about a minute and needs an internet connection.

### The toolchain

| Tool | Used for | Source |
|---|---|---|
| Wine 11.23 | running `ml.exe`, your programs and the debugger | [Gcenx/macOS_Wine_builds](https://github.com/Gcenx/macOS_Wine_builds), free |
| MASM32 SDK | `ml.exe` 6.14 | [masm32.com](https://www.masm32.com), free |
| Irvine library | `Irvine32`, `Irvine64`, `Irvine16`, `LINK16.EXE` | [asmirvine.com](https://asmirvine.com), free |
| `llvm`, `lld`, `dosbox-x` | 64-bit programs, linking, DOS programs | Homebrew, free |

Download the MASM32 and Irvine zip files, then run:

```bash
./tools/setup_toolchain.sh --masm32 ~/Downloads/masm32v11r.zip --irvine ~/Downloads/Irvine.zip
```

You can run it again at any time: it skips what is already installed.

**About Wine.** This build is not signed or notarized by Apple, so macOS cannot verify it. For the same reason Homebrew disabled its Wine packages in September 2026. The script asks before downloading, checks the file's SHA-256 sum, and keeps Wine in AsmLab's own folder. On Apple Silicon it needs Rosetta 2 (`softwareupdate --install-rosetta`).

**CrossOver instead.** If you own [CrossOver](https://www.codeweavers.com/crossover), add `--crossover` to the command above. AsmLab uses CrossOver when its own Wine is not installed.

### Files

| What | Where |
|---|---|
| Your programs | `~/Documents/AsmLab`, plus any folder you open |
| Settings, Wine and its C: drive | `~/Library/Application Support/AsmLab` |
| Log | `~/Library/Logs/AsmLab.log` |

To uninstall, delete AsmLab from Applications and the settings folder above.

## Windows

Windows support is experimental. See [what has been tested](#windows-status).

### The toolchain

| Tool | How to install it |
|---|---|
| `ml.exe` | the [MASM32 SDK](https://www.masm32.com) in `C:\masm32`, or Visual Studio Build Tools with the C++ workload |
| Irvine library | extract it to `C:\Irvine` |
| LLVM | `winget install LLVM.LLVM` |
| `cdb.exe` | the Windows SDK installer, with "Debugging Tools for Windows" selected |
| DOSBox-X | from [dosbox-x.com](https://dosbox-x.com), only for DOS programs |

### The app

With Python 3.9 or newer and Node.js installed, run `.\tools\windows\build.ps1`. It creates `dist\AsmLab\AsmLab.exe`. With [Inno Setup 6](https://jrsoftware.org/isinfo.php) installed, it also creates an installer.

Settings are in `%LOCALAPPDATA%\AsmLab`.

### Windows status

Tested automatically on GitHub's Windows machines, on every change: building the app, the tests that need no assembler, and building and running a 64-bit program.

Not tested yet on a real Windows computer:

- the app window and its menus, and the installer
- 32-bit and DOS programs, which need MASM32 and the Irvine library
- debugging with `cdb`, beyond the parsing of its output
- listings made by the newer `ml.exe` from Visual Studio, which the debugger reads to find line addresses
- debugging DOS programs with the Windows version of DOSBox-X

## Settings through environment variables

| Variable | Meaning |
|---|---|
| `ASMLAB_SUPPORT`, `ASMLAB_DOCS` | settings folder, samples folder |
| `ASMLAB_WINE`, `ASMLAB_WINEPREFIX` | macOS: a `wine` binary (or `crossover`), and the Wine folder |
| `ASMLAB_BOTTLE` | macOS: the CrossOver bottle, `MASM32` by default |
| `ASMLAB_ML`, `ASMLAB_IRVINE`, `ASMLAB_LLVM`, `ASMLAB_DOSBOX` | Windows: path of `ml.exe`, and folders of the other tools |
| `ASMLAB_CDB_X86`, `ASMLAB_CDB_X64` | Windows: folders of the two `cdb.exe` versions |
