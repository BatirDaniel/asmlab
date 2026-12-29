#!/bin/zsh
# Sets up the assembler toolchain AsmLab uses on macOS.
#   ./tools/setup_toolchain.sh [--masm32 masm32v11r.zip] [--irvine Irvine.zip] [--crossover]
# Steps: Homebrew tools (llvm, lld, dosbox-x), Wine, then the MASM32 SDK and the Irvine library in its C: drive.
# MASM32 and the Irvine library are not included in AsmLab: download them yourself (see README).
# --crossover uses CrossOver (commercial, bottle MASM32) instead of the free Wine build.
set -e
ROOT="${0:A:h:h}"
SUP="${ASMLAB_SUPPORT:-$HOME/Library/Application Support/AsmLab}"
WINE_VER="11.23"
WINE_SHA="65b8b5c9a3efce2c9048e3f1210d2e16800266fd641b4ed608a74332fad23a40"
WINE_URL="https://github.com/Gcenx/macOS_Wine_builds/releases/download/$WINE_VER/wine-devel-$WINE_VER-macos-x64.tar.xz"
BOTTLE="${ASMLAB_BOTTLE:-MASM32}"
MASMZIP="" ; IRVZIP="" ; CROSSOVER=""
while (( $# )); do
  case "$1" in
    --masm32) MASMZIP="${2:A}"; shift 2 ;;
    --irvine) IRVZIP="${2:A}"; shift 2 ;;
    --crossover) CROSSOVER=1; shift ;;
    -h|--help) sed -n 2,6p "$0"; exit 0 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done
say() { print -r -- "==> $1"; }

say "Homebrew tools (llvm, lld, dosbox-x)"
if command -v brew >/dev/null; then
  brew install llvm lld dosbox-x
else
  echo "Homebrew is not installed. Install it from https://brew.sh, then run this script again."; exit 1
fi

if [[ -n "$CROSSOVER" ]]; then
  say "CrossOver bottle '$BOTTLE'"
  export ASMLAB_WINE=crossover
  CX=/Applications/CrossOver.app/Contents/SharedSupport/CrossOver/bin
  C="$HOME/Library/Application Support/CrossOver/Bottles/$BOTTLE/drive_c"
  if [[ ! -x "$CX/wine" ]]; then
    echo "CrossOver is not installed. Get it from https://www.codeweavers.com/crossover, open it once, then run this script again."; exit 1
  fi
  if [[ ! -d "$C" ]]; then
    "$CX/cxbottle" --bottle "$BOTTLE" --create --template win10_64 --description "MASM toolchain for AsmLab"
  else
    echo "already exists"
  fi
  WINE=("$CX/wine" --bottle "$BOTTLE" --wait-children)
else
  say "Wine $WINE_VER"
  if [[ "$(uname -m)" == arm64 ]] && ! /usr/bin/pgrep -q oahd; then
    echo "Wine needs Rosetta 2. Install it with 'softwareupdate --install-rosetta', then run this script again."; exit 1
  fi
  APPS=("$SUP"/wine/*.app(N))
  if (( ! $#APPS )); then
    echo "This Wine build is free and open source, but it is not notarized by Apple (see README)."
    read -q "?Download it (226 MB) from github.com/Gcenx/macOS_Wine_builds? [y/N] " || { echo; exit 1; }
    echo
    mkdir -p "$SUP/wine"; T="$(mktemp -d)"
    curl -fL --progress-bar -o "$T/wine.tar.xz" "$WINE_URL"
    echo "$WINE_SHA  $T/wine.tar.xz" | shasum -a 256 -c - >/dev/null || { echo "Checksum mismatch: the download was discarded."; rm -rf "$T"; exit 1; }
    tar -xJf "$T/wine.tar.xz" -C "$SUP/wine"; rm -rf "$T"
    APPS=("$SUP"/wine/*.app)
  else
    echo "already installed"
  fi
  export WINEPREFIX="${ASMLAB_WINEPREFIX:-$SUP/wineprefix}" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" MVK_CONFIG_LOG_LEVEL=0
  WINE=("${APPS[-1]}/Contents/Resources/wine/bin/wine")
  C="$WINEPREFIX/drive_c"
  [[ -d "$C" ]] || { mkdir -p "$WINEPREFIX"; "${WINE[1]:h}/wineboot" -i >/dev/null 2>&1; "${WINE[1]:h}/wineserver" -w; }
fi

say "MASM32 SDK (C:\\masm32)"
if [[ -f "$C/masm32/bin/ml.exe" ]]; then
  echo "already installed"
elif [[ -n "$MASMZIP" ]]; then
  T="$(mktemp -d)"; unzip -q -o "$MASMZIP" -d "$T"
  INST="$(find "$T" -iname 'install*.exe' | head -1)"
  [[ -n "$INST" ]] || { echo "No installer found in $MASMZIP"; exit 1; }
  echo "The MASM32 installer opens now: install to drive C: (the default)."
  "${WINE[@]}" "$INST" || true
  [[ -f "$C/masm32/bin/ml.exe" ]] && echo "installed" || echo "ml.exe not found yet: finish the installer, then run this script again."
else
  echo "missing: download masm32v11r.zip from https://www.masm32.com and run: $0 --masm32 ~/Downloads/masm32v11r.zip"
fi

say "Irvine library (C:\\Irvine)"
if [[ -f "$C/Irvine/Irvine32.inc" ]]; then
  echo "already installed"
elif [[ -n "$IRVZIP" ]]; then
  T="$(mktemp -d)"; unzip -q -o "$IRVZIP" -d "$T"
  INC="$(find "$T" -name 'Irvine32.inc' | head -1)"
  [[ -n "$INC" ]] || { echo "Irvine32.inc not found in $IRVZIP"; exit 1; }
  mkdir -p "$C/Irvine"; cp -R "${INC:h}/" "$C/Irvine/"
  echo "installed in C:\\Irvine"
else
  echo "missing: download the Irvine library (Irvine.zip) from https://asmirvine.com and run: $0 --irvine ~/Downloads/Irvine.zip"
fi

say "Check"
MISSING="$(cd "$ROOT/app" && ASMLAB_BOTTLE="$BOTTLE" /usr/bin/python3 -c 'import toolchain; print("\n".join(toolchain.check_tools()))')"
if [[ -z "$MISSING" ]]; then echo "Everything AsmLab needs is installed."; else echo "Still missing:"; echo "$MISSING" | sed 's/^/  - /'; fi
