#!/bin/zsh
# AsmLab launcher (Contents/MacOS/AsmLab). Sets up the Python environment on first launch, then starts the IDE.
CODE="${0:A:h:h}/Resources/asmlab"
SUP="$HOME/Library/Application Support/AsmLab"
RT="$SUP/runtime"
LOG="$HOME/Library/Logs/AsmLab.log"
export PATH="/opt/homebrew/bin:/opt/homebrew/opt/llvm/bin:/usr/local/bin:/usr/local/opt/llvm/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mkdir -p "$SUP" "${LOG:h}"
exec >> "$LOG" 2>&1
echo "---- $(date) AsmLab $(cat "$CODE/VERSION")"

alert() {
  osascript -e "display alert \"AsmLab\" message \"$1\" as critical" >/dev/null
}

STAMP="$(cat "$CODE/VERSION" "$CODE/requirements.txt" | md5)"
if [[ ! -x "$RT/venv/bin/python" || "$(cat "$RT/stamp" 2>/dev/null)" != "$STAMP" ]]; then
  # a Python 3.9+ : Homebrew, python.org, then the one that comes with the Xcode Command Line Tools
  PY=""
  for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 /Library/Frameworks/Python.framework/Versions/Current/bin/python3 /usr/bin/python3; do
    if [[ -x "$c" ]] && "$c" -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then PY="$c"; break; fi
  done
  if [[ -z "$PY" ]]; then
    alert "AsmLab needs Python 3.9 or newer. Install it with 'brew install python' or from python.org, then open AsmLab again."
    exit 1
  fi
  osascript -e 'display notification "Setting up AsmLab for the first time (about a minute)..." with title "AsmLab"' >/dev/null
  rm -rf "$RT"; mkdir -p "$RT"
  if ! "$PY" -m venv "$RT/venv" || ! "$RT/venv/bin/python" -m pip install -q --disable-pip-version-check -r "$CODE/requirements.txt"; then
    alert "AsmLab could not install its Python packages (an internet connection is needed the first time). Details: ~/Library/Logs/AsmLab.log"
    rm -rf "$RT"; exit 1
  fi
  # the GUI Python binary, in a small bundle named AsmLab, so the Dock and the menu bar say "AsmLab"
  GUI="$("$RT/venv/bin/python" -c 'import sys,os;print(os.path.join(sys.base_prefix,"Resources/Python.app/Contents/MacOS/Python"))')"
  if [[ -x "$GUI" ]]; then
    H="$RT/AsmLab.app/Contents"; mkdir -p "$H/MacOS" "$H/Resources"
    cp "$GUI" "$H/MacOS/AsmLab"
    cp "${0:A:h:h}/Info.plist" "$H/Info.plist"
    cp "${0:A:h:h}/Resources/AsmLab.icns" "$H/Resources/"
    codesign -f -s - "$H/MacOS/AsmLab" 2>/dev/null || true
  fi
  echo "$STAMP" > "$RT/stamp"
fi

export PYTHONPATH="$("$RT/venv/bin/python" -c 'import site;print(site.getsitepackages()[0])')"
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
cd "$CODE"
if [[ -x "$RT/AsmLab.app/Contents/MacOS/AsmLab" ]]; then
  exec -a AsmLab "$RT/AsmLab.app/Contents/MacOS/AsmLab" "$CODE/app/desktop.py" "$@"
else
  exec -a AsmLab "$RT/venv/bin/python" "$CODE/app/desktop.py" "$@"
fi
