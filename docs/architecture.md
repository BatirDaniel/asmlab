# Architecture

```
 native window (pywebview)
 ┌──────────────────────────────┐   HTTP + JSON    ┌───────────────────────────┐
 │ web/app.js    the IDE        │ ◄──────────────► │ app/server.py             │
 │ web/masm.js   MASM language  │  127.0.0.1 only  │  ├ toolchain.py   build   │
 │ Monaco        text editor    │                  │  ├ runner.py      console │
 └──────────────────────────────┘                  │  ├ debugger.py    x86/x64 │
                                                   │  └ dosdebug.py    DOS     │
                                                   └────────────┬──────────────┘
                                                                ▼
                                          app/plat/   macOS (Wine) or Windows
                                                                ▼
                                    ml.exe, LLVM, LINK16, winedbg or cdb, DOSBox-X
```

## Interface

The interface uses plain JavaScript, HTML and CSS, with no build step. `masm.js` teaches Monaco the MASM language: colors, completion, hover help, the formatter and the instant code analysis. `app.js` is everything around the editor.

## Server

`server.py` uses only Python's standard library. It listens on 127.0.0.1, and in the desktop app on a random free port. It rejects requests that come from other web sites, and it opens only files inside the folders you added.

## Building

| Platform | Assembler | Linker |
|---|---|---|
| x86 | `ml.exe` | `lld-link` with Irvine32 |
| x64 | `llvm-ml -m64` | `lld-link`, with Irvine64 when used |
| DOS | `ml.exe` | `LINK16.EXE` with Irvine16 |

Each source file is built in its own temporary folder, so your folders stay clean. The live check runs `ml.exe /Zs` (syntax only) on the unsaved text.

## Running

A console program runs in a pseudo-terminal. `pyte` interprets its output as a screen of colored characters, which the interface draws. Key presses travel the other way.

## Debugging x86 and x64

The debuggers work with addresses, but you work with lines. AsmLab connects the two:

1. The MASM listing gives the offset of each source line. For x64, AsmLab pairs the disassembled instructions with the code lines.
2. The linker map gives the address of `main` and of the variables.
3. Every line of code gets a breakpoint. "Step" continues to the next one, and "Continue" skips those you did not set.

`debugger.py` holds this logic. The conversation with `winedbg` or `cdb` is in `app/plat/dbg_winedbg.py` and `app/plat/dbg_cdb.py`, which share one interface.

## Debugging DOS

DOSBox-X has a built-in debugger and a TCP control channel. `dosdebug.py` starts the program with `DEBUGBOX`, then sends debugger commands over that channel.

## Platform layer

Everything that differs between macOS and Windows is in `app/plat/`. The list of functions each platform provides is at the top of `app/plat/__init__.py`. The rest of the code never checks which system it runs on.

## Known limits

- The output of a debugged program does not appear in the Console. On Windows it has its own window. On macOS, use Ctrl+F5 to see it.
- Step Into enters procedures in your file. Irvine procedures are stepped over.
- After a DOS program ends, its DOSBox-X window stays open.
