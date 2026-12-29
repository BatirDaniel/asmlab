#!/bin/zsh
# Builds the macOS installer: dist/AsmLab-<version>.dmg (AsmLab.app + a link to Applications).
set -eo pipefail
ROOT="${0:A:h:h}"
VER="$(cat "$ROOT/VERSION")"
"$ROOT/tools/build_app.sh" "$ROOT/dist"
STAGE="$(mktemp -d)/AsmLab"
mkdir -p "$STAGE"
cp -R "$ROOT/dist/AsmLab.app" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
cat > "$STAGE/Read Me First.txt" <<TXT
AsmLab $VER - MASM assembly IDE for macOS

1. Drag AsmLab into Applications.
2. The first time, right-click AsmLab > Open (the app is not notarized by Apple).
   The first start sets up AsmLab's Python packages, which takes about a minute and needs internet.
3. AsmLab needs the assembler toolchain (Wine with MASM32 and the Irvine library, plus llvm, lld and
   dosbox-x from Homebrew). Missing tools are listed in AsmLab's Output window.
   Setup steps: https://github.com/BatirDaniel/asmlab/blob/main/docs/installation.md
TXT
DMG="$ROOT/dist/AsmLab-$VER.dmg"
rm -f "$DMG"
hdiutil create -volname "AsmLab $VER" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
echo "Built: $DMG"
