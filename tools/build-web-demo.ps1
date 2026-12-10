# Builds the web demo: `nsh package --target web`, then copies the static site into demo/app.
#
# Usage:
#   powershell -File tools/build-web-demo.ps1
#   powershell -File tools/build-web-demo.ps1 -NdkBin "D:\path\to\ndk\toolchains\llvm\prebuilt\windows-x86_64\bin"
#
# demo/index.html is hand-written and is not touched; only demo/app is replaced.

param(
  [string]$NdkBin = "D:\Users\xiaoy\AppData\Local\Android\Sdk\ndk\30.0.15729638\toolchains\llvm\prebuilt\windows-x86_64\bin"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (Test-Path $NdkBin) {
  $env:PATH = "$NdkBin;$env:PATH"
} else {
  Write-Host "NDK bin not found at $NdkBin, continuing with the current PATH." -ForegroundColor Yellow
}

nsh package --target web
if ($LASTEXITCODE -ne 0) { throw "nsh package failed." }

# nsh names the packaged site after nsh.json's display name.
$appName = (Get-Content (Join-Path $root "nsh.json") -Raw | ConvertFrom-Json).name
$out = Join-Path $root ".nsh\out\$appName"
if (-not (Test-Path $out)) { throw "package output is missing: $out" }

if (Test-Path (Join-Path $root "demo\app")) {
  Remove-Item (Join-Path $root "demo\app") -Recurse -Force
}
Copy-Item $out (Join-Path $root "demo\app") -Recurse

# Local static servers do not serve the pre-compressed siblings, so drop them.
Get-ChildItem (Join-Path $root "demo\app") -Recurse -Include *.br,*.gz | Remove-Item -Force

Write-Host ""
Write-Host "demo\app is ready. Serve the repo over HTTP and open /demo/:" -ForegroundColor Green
Write-Host "  python -m http.server 8000"
