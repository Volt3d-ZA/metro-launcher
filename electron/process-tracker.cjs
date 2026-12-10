// Detects processes a game (or its third-party launcher) left running after
// the executable Metro started has exited. Uses CIM so it also sees processes
// started by store clients and launcher stubs.

const { execFile } = require('node:child_process')
const path = require('node:path')
const { promisify } = require('node:util')

const execFileAsync = promisify(execFile)

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

// Returns an array of { pid, name, path, created } for processes whose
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
    `  [pscustomobject]@{ pid = [int]$_.ProcessId; name = [string]$_.Name; path = [string]$exe; created = [long]$created }`,
    `})`,
    `if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $items -Compress }`,
  ].join('\n')

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 },
    )
    const text = String(stdout ?? '').trim()
    if (!text) return []
    const parsed = JSON.parse(text)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list
      .filter((item) => item && Number.isInteger(item.pid) && item.pid > 0)
      .map((item) => ({
        pid: item.pid,
        name: String(item.name ?? ''),
        path: String(item.path ?? ''),
        created: Number(item.created ?? 0),
      }))
  } catch {
    return null
  }
}

module.exports = { listProcessesUnder }
