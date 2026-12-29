<p align="center"><img src="resources/icon.png" width="96" alt="AsmLab icon"></p>
<h1 align="center">AsmLab</h1>
<p align="center">A MASM assembly IDE for macOS and Windows: write, check, run and debug x86, x64 and DOS programs in one window.</p>
<p align="center">
  <a href="https://github.com/BatirDaniel/asmlab/actions/workflows/ci.yml"><img src="https://github.com/BatirDaniel/asmlab/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
</p>

![Debugging a 32-bit program: the current line, and the values of its variables](docs/images/debugger.png)

Assembly courses based on *Assembly Language for x86 Processors* (Kip Irvine) expect Visual Studio, which does not run on a Mac. AsmLab offers a familiar layout and shortcuts, uses the real Microsoft assembler, and adds help aimed at people learning assembly.

## Features

- **Editor**: syntax colors, IntelliSense for instructions, registers and Irvine procedures, snippets, rename, Go To Definition, and a formatter that aligns code in columns.
- **Live checking**: MASM checks the file while you type. AsmLab's own analysis also spots typical mistakes, such as `DIV` without clearing `EDX`.
- **Explained errors**: the Error List says what each error means and how to fix it. `Ctrl+.` applies quick fixes.
- **Console**: programs run inside the IDE, with colors and keyboard input. DOS programs open in DOSBox-X.
- **Debugger**: breakpoints, Step Into, Over and Out, variables, registers and flags, memory, stack and call stack. It works for 32-bit, 64-bit and 16-bit DOS programs.
- **Extras**: instruction reference, number converter, ASCII table, four themes and four bundled fonts.

| Errors, explained | Console with keyboard input |
|---|---|
| ![The Error List with an explanation of the selected error](docs/images/errors.png) | ![A program reading two numbers and printing their sum](docs/images/console.png) |
| **Registers and flags** | **Options** |
| ![Registers, with the changed ones highlighted](docs/images/registers.png) | ![The Options dialog](docs/images/options.png) |

## Install

Microsoft MASM and the Irvine library cannot be redistributed, so you download them yourself: [MASM32 SDK](https://www.masm32.com) and [Irvine library](https://asmirvine.com).

### macOS

You need macOS 12 or newer, [Homebrew](https://brew.sh) and Python 3.9 or newer.

```bash
git clone https://github.com/BatirDaniel/asmlab.git
cd asmlab
./install.sh
./tools/setup_toolchain.sh --masm32 ~/Downloads/masm32v11r.zip --irvine ~/Downloads/Irvine.zip
```

`install.sh` puts AsmLab in Applications. `setup_toolchain.sh` installs LLVM, DOSBox-X and the free Wine build that runs the Windows tools, and asks before it downloads Wine.

### Windows (experimental)

Install Python, Node.js, and optionally Inno Setup 6 to get an installer. Then, in PowerShell:

```powershell
git clone https://github.com/BatirDaniel/asmlab.git
cd asmlab
.\tools\windows\build.ps1
```

This creates `dist\AsmLab\AsmLab.exe`. The [installation guide](docs/installation.md) lists the tools to install, what has been tested on Windows, and solutions to common problems.

## First program

1. Open AsmLab. The sample programs are in `Documents/AsmLab`.
2. Open `Examples/expression32.asm`.
3. Press **Ctrl+F5** to run it. The Console shows `z = (a*a - b) / c = +9`.
4. Click left of a line number to set a breakpoint, then press **F5** to debug.

| Shortcut | Action |
|---|---|
| Ctrl+F5 | Run without debugging |
| F5 | Start debugging, or continue |
| F10, F11, Shift+F11 | Step over, into, out |
| F9 | Toggle a breakpoint |
| Ctrl+Shift+B | Build |
| Shift+Alt+F | Format the document |
| Ctrl+. | Quick fixes |

On a Mac, hold **fn** with the F keys. AsmLab detects the platform (x86, x64 or DOS) from the code; the toolbar or a `; asmlab: x64` comment overrides it.

## How it is built

AsmLab is a small Python server with a web interface, shown in a native window.

| Part | Language and tools |
|---|---|
| Interface | JavaScript, HTML and CSS without a framework, plus the [Monaco](https://microsoft.github.io/monaco-editor/) editor |
| Back end | Python: standard library HTTP server, [pyte](https://github.com/selectel/pyte) for the console |
| Desktop window | [pywebview](https://pywebview.flowrl.com) |
| Assembling and linking | Microsoft `ml.exe`, LLVM (`llvm-ml`, `lld-link`), Irvine's `LINK16` |
| Running and debugging | Wine and `winedbg` on macOS, `cdb` on Windows, DOSBox-X for DOS |
| Packaging | Shell scripts on macOS; PyInstaller and Inno Setup on Windows |

The [architecture guide](docs/architecture.md) explains how the parts fit together, and how the debugger ties source lines to machine code.

## Development

```bash
npm install
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python app/desktop.py                     # the app
.venv/bin/python -m unittest discover -s tests      # the tests
```

```
app/          Python back end; app/plat/ holds everything specific to macOS or Windows
web/          interface: app.js (the IDE), masm.js (language support and code analysis)
workspace/    sample programs
tests/        unit tests, and end-to-end tests with the real toolchain
tools/        packaging and toolchain setup
docs/         installation and architecture guides
```

## License

AsmLab is under the [MIT License](LICENSE). The Monaco Editor (MIT) and the bundled fonts ([SIL Open Font License](web/fonts/LICENSE-OFL.txt)) keep their own licenses. Microsoft MASM, the MASM32 SDK, the Irvine library, Wine and DOSBox-X are separate products and are not part of this repository.
