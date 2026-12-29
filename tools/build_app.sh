#!/bin/zsh
# Builds a self-contained AsmLab.app: the code, the editor and the sample programs go inside the bundle.
# On first launch the app creates its Python environment in ~/Library/Application Support/AsmLab/runtime.
#   ./tools/build_app.sh [output folder]      (default: dist/)
set -eo pipefail
ROOT="${0:A:h:h}"
OUT="${1:-$ROOT/dist}"
VER="$(cat "$ROOT/VERSION")"
APP="$OUT/AsmLab.app"
RES="$APP/Contents/Resources"
MONACO="$ROOT/node_modules/monaco-editor/min/vs"
[[ -d "$MONACO" ]] || { echo "The editor is missing: run 'npm install' first (see README)."; exit 1; }

rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$RES/asmlab/vendor/monaco"

# icon
SET="$(mktemp -d)/AsmLab.iconset"; mkdir -p "$SET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$ROOT/resources/icon.png" --out "$SET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$ROOT/resources/icon.png" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$RES/AsmLab.icns"

# the program itself
rsync -a --exclude __pycache__ "$ROOT/app" "$ROOT/web" "$ROOT/workspace" "$ROOT/resources" "$RES/asmlab/"
cp "$ROOT/requirements.txt" "$ROOT/VERSION" "$RES/asmlab/"
rsync -a "$MONACO" "$RES/asmlab/vendor/monaco/"
cp "$ROOT/node_modules/monaco-editor/LICENSE" "$RES/asmlab/vendor/monaco/LICENSE" 2>/dev/null || true
cp "$ROOT/LICENSE" "$RES/asmlab/"

plist() {  # $1 = file, $2 = executable name
cat > "$1" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>AsmLab</string>
  <key>CFBundleDisplayName</key><string>AsmLab</string>
  <key>CFBundleIdentifier</key><string>io.github.asmlab.ide</string>
  <key>CFBundleVersion</key><string>$VER</string>
  <key>CFBundleShortVersionString</key><string>$VER</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>$2</string>
  <key>CFBundleIconFile</key><string>AsmLab</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleDocumentTypes</key><array><dict>
    <key>CFBundleTypeName</key><string>MASM assembly file</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>CFBundleTypeExtensions</key><array><string>asm</string><string>inc</string></array>
  </dict></array>
</dict></plist>
PL
}
plist "$APP/Contents/Info.plist" AsmLab

cp "$ROOT/tools/launcher.sh" "$APP/Contents/MacOS/AsmLab"
chmod +x "$APP/Contents/MacOS/AsmLab"
codesign --force --deep -s - "$APP" 2>/dev/null || true
touch "$APP"
echo "Built: $APP"
