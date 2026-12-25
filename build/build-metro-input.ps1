# Rebuilds the native Metro Input helper (vendor/MetroInput/MetroInput.exe).
# Requires the .NET Framework 4.x C# compiler that ships with Windows 10/11.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc" }
$outDir = Join-Path $root 'vendor\MetroInput'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
& $csc /nologo /optimize+ /platform:x64 /target:exe /out:"$outDir\MetroInput.exe" /r:System.Web.Extensions.dll "$root\native\MetroInput\MetroInput.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "Built $outDir\MetroInput.exe"
