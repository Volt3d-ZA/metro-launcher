param(
    [string]$Command = 'dev'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$localNodeDir = Join-Path $root '.tools\node-v22.14.0-win-x64'
$localNpm = Join-Path $localNodeDir 'npm.cmd'

if (Test-Path $localNpm) {
    $npmCmd = $localNpm
    $env:PATH = "$localNodeDir;$env:PATH"
    Write-Verbose "Using bundled Node runtime at $localNodeDir"
} else {
    $globalNpm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
    if (-not $globalNpm) {
        $globalNpm = Get-Command npm -CommandType Application -ErrorAction SilentlyContinue
    }
    if (-not $globalNpm) {
        throw "npm was not found. Install Node.js 20 or newer from https://nodejs.org and make sure npm is on your PATH, or copy the portable Node runtime into .tools\node-v22.14.0-win-x64."
    }
    $npmCmd = $globalNpm.Source
    Write-Verbose "Using global npm at $npmCmd"
}

Set-Location $root
& $npmCmd run $Command
exit $LASTEXITCODE
