// Detects processes a game (or its third-party launcher) left running after
// the executable Metro started has exited. Uses CIM so it also sees processes
// started by store clients and launcher stubs.
//
// Two relationships are followed:
//  - executable inside the launched game's folder (store clients, launchers
//    that extract or start a sibling executable), and
//  - descendants of the launched process and of any process already tracked
//    for the session. This keeps ReComp launchers that hand off to a game in
//    another folder (or through a short-lived bootstrap executable) attached
//    to the same Metro session instead of ending it early.

const { execFile } = require('node:child_process')
const path = require('node:path')
const { promisify } = require('node:util')

const execFileAsync = promisify(execFile)

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function parseProcessList(stdout) {
  const text = String(stdout ?? '').trim()
  if (!text) return []
  const parsed = JSON.parse(text)
  const list = Array.isArray(parsed) ? parsed : [parsed]
  return list
    .filter((item) => item && Number.isInteger(Number(item.pid)) && Number(item.pid) > 0)
    .map((item) => ({
      pid: Number(item.pid),
      ppid: Number(item.ppid) || 0,
      name: String(item.name ?? ''),
      path: String(item.path ?? ''),
      created: Number(item.created ?? 0),
    }))
}

async function runProcessQuery(script) {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 },
    )
    return parseProcessList(stdout)
  } catch {
    return null
  }
}

// Returns an array of { pid, ppid, name, path, created } for processes whose
// executable lives under `folder` and started at or after `since`.
// Returns null when the process list could not be read, so callers do not
// mistake a failed query for "nothing is running".
async function listProcessesUnder(folder, { since = 0 } = {}) {
  if (process.platform !== 'win32') return null
  const root = path.resolve(String(folder || ''))
  if (!root) return null

  const script = [
    `$root = ${psQuote(root)}`,
    `$since = [long]${Math.max(0, Math.floor(Number(since) || 0))}`,
    `$items = @(Get-CimInstance Win32_Process -Filter 'ExecutablePath IS NOT NULL' | ForEach-Object {`,
    `  $exe = $_.ExecutablePath`,
    `  if (-not $exe) { return }`,
    `  if (-not $exe.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { return }`,
    `  $created = 0`,
    `  if ($_.CreationDate) { $created = ([System.DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`,
    `  if ($created -lt $since) { return }`,
    `  [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name; path = [string]$exe; created = [long]$created }`,
    `})`,
    `if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $items -Compress }`,
  ].join('\n')

  const list = await runProcessQuery(script)
  if (!list) return null
  return list
    .filter((item) => {
      const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
      return (
        item.path &&
        (item.path.toLowerCase() === root.toLowerCase() || item.path.toLowerCase().startsWith(rootWithSep.toLowerCase()))
      )
    })
}

// Returns an array of { pid, ppid, name, path, created } for every process
// started at or after `since` that either lives under `folder`, is one of
// `rootPids` (still alive), or descends from any of `rootPids` (however deep,
// even when intermediate launcher processes have already exited). The walk
// uses ParentProcessId only, so a launcher can hand off to a game installed in
// a completely different folder.
// Returns null when the process list could not be read.
async function listSessionProcesses({ folder = '', since = 0, rootPids = [] } = {}) {
  if (process.platform !== 'win32') return null
  const root = folder ? path.resolve(String(folder)) : ''
  const roots = [...new Set((Array.isArray(rootPids) ? rootPids : []).map(Number))].filter(
    (pid) => Number.isInteger(pid) && pid > 0,
  )

  const script = [
    `$root = ${psQuote(root)}`,
    `$since = [long]${Math.max(0, Math.floor(Number(since) || 0))}`,
    `$roots = @(${roots.join(',')})`,
    `$selfPid = ${process.pid}`,
    `$all = @(Get-CimInstance Win32_Process -Filter 'ExecutablePath IS NOT NULL' | ForEach-Object {`,
    `  $exe = $_.ExecutablePath`,
    `  if (-not $exe) { return }`,
    `  $created = 0`,
    `  if ($_.CreationDate) { $created = ([System.DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`,
    `  [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name; path = [string]$exe; created = [long]$created }`,
    `})`,
    `$byParent = @{}`,
    `foreach ($p in $all) {`,
    `  if (-not $byParent.ContainsKey($p.ppid)) { $byParent[$p.ppid] = New-Object System.Collections.ArrayList }`,
    `  [void]$byParent[$p.ppid].Add($p)`,
    `}`,
    `$picked = New-Object System.Collections.ArrayList`,
    `$pickedIds = New-Object 'System.Collections.Generic.HashSet[int]'`,
    `$seen = New-Object 'System.Collections.Generic.HashSet[int]'`,
    `$queue = New-Object System.Collections.Generic.Queue[int]`,
    `foreach ($r in $roots) { if ($seen.Add([int]$r)) { $queue.Enqueue([int]$r) } }`,
    `while ($queue.Count -gt 0) {`,
    `  $parent = $queue.Dequeue()`,
    `  if (-not $byParent.ContainsKey($parent)) { continue }`,
    `  foreach ($child in $byParent[$parent]) {`,
    `    if ($seen.Add([int]$child.pid)) { $queue.Enqueue([int]$child.pid) }`,
    `    if ($child.created -ge $since -and $child.pid -ne $selfPid -and $pickedIds.Add($child.pid)) { [void]$picked.Add($child) }`,
    `  }`,
    `}`,
    `foreach ($r in $roots) {`,
    `  foreach ($p in $all) {`,
    `    if ($p.pid -eq $r -and $p.created -ge $since -and $p.pid -ne $selfPid -and $pickedIds.Add($p.pid)) { [void]$picked.Add($p) }`,
    `  }`,
    `}`,
    `if ($root) {`,
    `  $prefix = if ($root.EndsWith('\\')) { $root } else { $root + '\\' }`,
    `  foreach ($p in $all) {`,
    `    if ($p.created -lt $since -or $p.pid -eq $selfPid) { continue }`,
    `    if (-not $p.path.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { continue }`,
    `    if ($pickedIds.Add($p.pid)) { [void]$picked.Add($p) }`,
    `  }`,
    `}`,
    `if ($picked.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($picked) -Compress }`,
  ].join('\n')

  return runProcessQuery(script)
}

module.exports = { listProcessesUnder, listSessionProcesses }
