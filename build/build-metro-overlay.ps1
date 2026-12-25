# Rebuilds the native Metro Overlay hook (vendor/MetroOverlay).
# Requires w64devkit (g++/gcc) either in .tools/w64devkit/w64devkit/bin or on PATH.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File build/build-metro-overlay.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$toolchain = Join-Path $root '.tools\w64devkit\w64devkit\bin'
if (-not (Test-Path (Join-Path $toolchain 'g++.exe'))) {
  $cmd = Get-Command g++ -ErrorAction SilentlyContinue
  if (-not $cmd) { throw "w64devkit g++ not found in .tools\w64devkit\w64devkit\bin or on PATH" }
  $toolchain = Split-Path -Parent $cmd.Source
}
$gxx = Join-Path $toolchain 'g++.exe'
$gcc = Join-Path $toolchain 'gcc.exe'
$native = Join-Path $root 'native'
$overlay = Join-Path $native 'MetroOverlay'
$third = Join-Path $native 'third_party'
$imgui = Join-Path $third 'imgui'
$minhook = Join-Path $third 'minhook'
$outDir = Join-Path $root 'vendor\MetroOverlay'
$objDir = Join-Path $root 'build\obj\overlay'
New-Item -ItemType Directory -Force -Path $outDir, $objDir | Out-Null

$common = @('-O2', '-std=c++17', '-Wall', '-Wextra', '-Wno-unused-parameter', '-DUNICODE', '-D_UNICODE', '-DNOMINMAX')
$includes = @("-I$minhook\include", "-I$minhook\src", "-I$imgui", "-I$imgui\backends")

function Invoke-Tool([string]$exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$([System.IO.Path]::GetFileName($exe)) failed with exit code $LASTEXITCODE" }
}

Write-Host 'Compiling MinHook...'
$minhookObjs = @()
foreach ($src in @('buffer.c','hook.c','trampoline.c','hde\hde64.c')) {
  $obj = Join-Path $objDir (('mh_' + ($src -replace '[\\/]','_')) -replace '\.c$','.o')
  Invoke-Tool $gcc (@('-O2', '-std=c11', '-Wall', '-Wno-unused-parameter', "-I$minhook\include", "-I$minhook\src", '-c', (Join-Path "$minhook\src" $src), '-o', $obj))
  $minhookObjs += $obj
}

Write-Host 'Compiling ImGui...'
$imguiObjs = @()
foreach ($src in @('imgui.cpp','imgui_draw.cpp','imgui_tables.cpp','imgui_widgets.cpp','backends\imgui_impl_dx11.cpp')) {
  $obj = Join-Path $objDir (('imgui_' + ($src -replace '[\\/]','_')) -replace '\.cpp$','.o')
  Invoke-Tool $gxx ($common + $includes + @('-c', (Join-Path $imgui $src), '-o', $obj))
  $imguiObjs += $obj
}

Write-Host 'Compiling Metro Overlay Hook...'
$hookObj = Join-Path $objDir 'MetroOverlayHook.o'
Invoke-Tool $gxx ($common + $includes + @('-c', (Join-Path $overlay 'MetroOverlayHook.cpp'), '-o', $hookObj))

$dll = Join-Path $outDir 'MetroOverlayHook.dll'
Invoke-Tool $gxx (@('-shared', '-static', '-static-libgcc', '-static-libstdc++', '-Wl,--enable-stdcall-fixup', $hookObj) + $imguiObjs + $minhookObjs + @('-o', $dll, '-ld3d11', '-ldxgi', '-ld3dcompiler', '-luser32', '-lole32', '-ladvapi32', '-lpsapi', '-lgdi32', '-ldxguid'))
Write-Host "Built $dll"

Write-Host 'Compiling Metro Overlay Injector...'
$exe = Join-Path $outDir 'MetroOverlayInjector.exe'
Invoke-Tool $gxx ($common + @('-municode', '-static', '-static-libgcc', '-static-libstdc++', (Join-Path $overlay 'MetroOverlayInjector.cpp'), '-o', $exe, '-luser32'))
Write-Host "Built $exe"
