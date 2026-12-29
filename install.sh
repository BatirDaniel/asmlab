#!/bin/zsh
# Installs AsmLab from source: the editor files, the app in /Applications, then checks the toolchain.
#   ./install.sh [destination folder]     (default: /Applications, or ~/Applications if that is not writable)
set -eo pipefail
ROOT="${0:A:h}"
DEST="${1:-/Applications}"
[[ -w "$DEST" ]] || DEST="$HOME/Applications"
mkdir -p "$DEST"
[[ "$(uname)" == Darwin ]] || { echo "This script is for macOS. On Windows, use tools\\windows\\build.ps1 (see README)."; exit 1; }

echo "==> Editor files (Monaco)"
if [[ ! -d "$ROOT/node_modules/monaco-editor/min/vs" ]]; then
  if command -v npm >/dev/null; then
    (cd "$ROOT" && npm install --no-audit --no-fund)
  else
    # without Node: take the package straight from the npm registry
    V="$(sed -n 's/.*"monaco-editor": *"[^0-9]*\([0-9.]*\)".*/\1/p' "$ROOT/package.json")"
    mkdir -p "$ROOT/node_modules/monaco-editor"
    curl -fsSL "https://registry.npmjs.org/monaco-editor/-/monaco-editor-$V.tgz" | tar -xz -C "$ROOT/node_modules/monaco-editor" --strip-components 1
  fi
fi

echo "==> Building AsmLab.app"
"$ROOT/tools/build_app.sh" "$ROOT/dist"
rm -rf "$DEST/AsmLab.app"
cp -R "$ROOT/dist/AsmLab.app" "$DEST/"
echo "Installed: $DEST/AsmLab.app"

echo "==> Toolchain"
MISSING="$(cd "$ROOT/app" && /usr/bin/python3 -c 'import toolchain; print("\n".join(toolchain.check_tools()))' 2>/dev/null || true)"
if [[ -z "$MISSING" ]]; then
  echo "Everything AsmLab needs is installed. Open AsmLab from $DEST."
else
  echo "Still missing:"; echo "$MISSING" | sed 's/^/  - /'
  echo "See docs/installation.md, or run: ./tools/setup_toolchain.sh --help"
fi
