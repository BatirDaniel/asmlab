# Builds AsmLab for Windows: dist\AsmLab\AsmLab.exe, plus the installer when Inno Setup 6 is present.
# Run it from PowerShell: .\tools\windows\build.ps1   (needs Python 3.9+ and Node.js)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")
$version = (Get-Content VERSION -Raw).Trim()

function Step($title, [scriptblock]$command) {
    Write-Host "==> $title"
    & $command
    if ($LASTEXITCODE) { throw "$title failed (exit code $LASTEXITCODE)" }
}

if (-not (Test-Path .venv-win)) { Step "Python environment" { python -m venv .venv-win } }
$python = ".venv-win\Scripts\python.exe"
Step "Python packages" { & $python -m pip install -q --disable-pip-version-check -r requirements.txt pyinstaller pillow }
Step "Editor files (Monaco)" { npm ci --no-audit --no-fund }
Step "AsmLab.exe" { & $python -m PyInstaller --noconfirm --distpath dist --workpath build tools\windows\AsmLab.spec }

$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
          "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($iscc) {
    Step "Installer" { & $iscc /Qp "/DVersion=$version" tools\windows\installer.iss }
    Write-Host "Built: dist\AsmLab-$version-setup.exe"
} else {
    Write-Host "Built: dist\AsmLab\AsmLab.exe  (install Inno Setup 6 to also get an installer)"
}
