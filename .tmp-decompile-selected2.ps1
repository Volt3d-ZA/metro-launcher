$ErrorActionPreference = 'Stop'
$tmp = 'C:\Users\LLM\AppData\Local\Temp\opencode\ilspy'
$dlls = @(
  "$tmp\system.runtime.compilerservices.unsafe\lib\net461\System.Runtime.CompilerServices.Unsafe.dll",
  "$tmp\system.buffers\lib\net461\System.Buffers.dll",
  "$tmp\system.numerics.vectors\lib\netstandard2.0\System.Numerics.Vectors.dll",
  "$tmp\system.memory\lib\net461\System.Memory.dll",
  "$tmp\system.collections.immutable\lib\net461\System.Collections.Immutable.dll",
  "$tmp\system.reflection.metadata\lib\net461\System.Reflection.Metadata.dll",
  "$tmp\decompiler\lib\netstandard2.0\ICSharpCode.Decompiler.dll"
)
foreach ($d in $dlls) { Add-Type -Path $d }

$settings = New-Object -TypeName 'ICSharpCode.Decompiler.DecompilerSettings'
$settings.ThrowOnAssemblyResolveErrors = $false
$settings.ShowXmlDocumentation = $false
$decompiler = New-Object -TypeName 'ICSharpCode.Decompiler.CSharp.CSharpDecompiler' -ArgumentList 'C:\Users\LLM\Documents\Default Project\vendor\SaveState.exe', $settings
$type = $decompiler.TypeSystem.MainModule.TypeDefinitions | Where-Object { $_.FullName -eq 'SaveState.MainForm' } | Select-Object -First 1

$wanted = @('LoadSettings','SaveSettings','GetRoots','AddRoot','ScanCore','CheckAutoBackup','ToggleAutoBackup','RunWorker','Worker_DoWork','AddFolder','AddFiles','BuildUI','ScanSteam','ScanGeneric','ScanFull','Walk','Offer','BuildItem','MakeName','DetectPlatform','ResolveSteamId','LoadSteamGames','LoadSteamManifests','GetSteamLibraries','FindSteamRoot','StartOperation','ScanCuratedLocations')
$sb = New-Object System.Text.StringBuilder
foreach ($m in $type.Methods) {
  if ($wanted -contains $m.Name) {
    try {
      $token = $m.MetadataToken
      $code = $decompiler.DecompileAsString(@($token))
      [void]$sb.AppendLine("// ===== $($m.Name) =====")
      [void]$sb.AppendLine($code)
      [void]$sb.AppendLine()
    } catch {
      [void]$sb.AppendLine("// ===== $($m.Name) FAILED =====")
    }
  }
}
$out = Join-Path $tmp 'hooks2.cs'
[System.IO.File]::WriteAllText($out, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
Write-Output "wrote $((Get-Item $out).Length) bytes"