// Windows "run at login" handling for Metro.
//
// Metro requires administrator rights, and Windows does not start elevated
// programs from the HKCU Run key: such an entry is silently ignored (or asks
// for consent at every sign-in). The supported way to start an elevated app
// when the user signs in is a Task Scheduler task with a logon trigger and
// "Run with highest privileges", which starts without a UAC prompt.
//
// Metro therefore registers that task. Older versions used the HKCU Run value
// "com.local.metro"; it is read once so the user's choice survives the
// upgrade, then removed. Stale Sail startup values are cleaned up as well.

const { execFile } = require('child_process')
const fs = require('fs/promises')
const os = require('os')
const path = require('path')

const TASK_NAME = 'com.local.metro'
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP_APPROVED_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
const VALUE_NAME = 'com.local.metro'
const LEGACY_METRO_NAMES = ['Metro', 'metro-launcher']
const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows'
const REG_EXE = path.join(SYSTEM_ROOT, 'System32', 'reg.exe')
const SCHTASKS_EXE = path.join(SYSTEM_ROOT, 'System32', 'schtasks.exe')
const TASK_FILE = path.join(SYSTEM_ROOT, 'System32', 'Tasks', TASK_NAME)

function execTool(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        output: `${stdout || ''}${stderr || ''}`.trim(),
      })
    })
  })
}

function runReg(args) {
  return execTool(REG_EXE, args)
}

function runSchtasks(args) {
  return execTool(SCHTASKS_EXE, args)
}

function parseValues(output) {
  const values = []
  for (const line of output.split(/\r?\n/)) {
    // reg query output: "    Name    REG_SZ    Data"
    const match = line.match(/^\s{4}(.+?)\s{4}(REG_[A-Z_]+)\s{4}(.*)$/)
    if (match) values.push({ name: match[1], type: match[2], data: match[3] })
  }
  return values
}

async function readValues(key) {
  const result = await runReg(['query', key])
  return result.ok ? parseValues(result.output) : []
}

async function deleteValue(key, name) {
  await runReg(['delete', key, '/v', name, '/f'])
}

function commandExecutable(data) {
  const value = String(data || '').trim()
  if (!value.startsWith('"')) return value
  const end = value.indexOf('"', 1)
  return end > 0 ? value.slice(1, end) : value
}

function isSailEntry(data) {
  return /sail-launcher/i.test(data) && /sail\.exe/i.test(data)
}

function isMetroEntry(data) {
  return /metro-launcher/i.test(data) || commandExecutable(data).toLowerCase() === process.execPath.toLowerCase()
}

// Windows stores a 12-byte flag blob per startup item. The low bit of the
// first byte is set when the user disabled the item from Task Manager.
function isStartupApprovedDisabled(values, name) {
  const entry = values.find((value) => value.name === name)
  if (!entry) return false
  const firstByte = parseInt(entry.data.replace(/[^0-9a-f]/gi, '').slice(0, 2), 16)
  return Number.isFinite(firstByte) ? (firstByte & 1) === 1 : false
}

function sameExecutable(candidate, expected) {
  if (!candidate) return false
  const normalize = (value) => path.normalize(value.replace(/^"+|"+$/g, '')).toLowerCase()
  return normalize(candidate) === normalize(expected)
}

function currentUserId() {
  const domain = process.env.USERDOMAIN
  const user = process.env.USERNAME || os.userInfo().username
  return domain ? `${domain}\\${user}` : user
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function unescapeXml(value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&')
}

function decodeTaskXml(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.toString('utf16le', 2)
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2))
    if (swapped.length % 2 === 0) swapped.swap16()
    return swapped.toString('utf16le')
  }
  return buffer.toString('utf8').replace(/^\ufeff/, '')
}

function buildTaskXml() {
  const userId = escapeXml(currentUserId())
  const executable = escapeXml(process.execPath)
  const workingDirectory = escapeXml(path.dirname(process.execPath))

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Metro</Author>
    <Description>Starts Metro when you sign in to Windows.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${userId}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${userId}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${executable}</Command>
      <WorkingDirectory>${workingDirectory}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`
}

async function readTask() {
  let text
  try {
    text = decodeTaskXml(await fs.readFile(TASK_FILE))
  } catch {
    return null
  }

  const command = /<Command>([\s\S]*?)<\/Command>/i.exec(text)
  const trigger = /<LogonTrigger>([\s\S]*?)<\/LogonTrigger>/i.exec(text)
  const settings = /<Settings>([\s\S]*?)<\/Settings>/i.exec(text)
  const runLevel = /<RunLevel>\s*([^<]+?)\s*<\/RunLevel>/i.exec(text)
  const triggerEnabled = trigger
    ? /<Enabled>\s*(true|false)\s*<\/Enabled>/i.exec(trigger[1])
    : null
  const settingsEnabled = settings
    ? /<Enabled>\s*(true|false)\s*<\/Enabled>/i.exec(settings[1])
    : null

  return {
    command: command ? unescapeXml(command[1].trim()) : '',
    runLevel: runLevel ? runLevel[1].trim() : '',
    enabled:
      Boolean(trigger) &&
      (!triggerEnabled || triggerEnabled[1].toLowerCase() !== 'false') &&
      (!settingsEnabled || settingsEnabled[1].toLowerCase() !== 'false'),
  }
}

async function createTask() {
  const tempFile = path.join(os.tmpdir(), `metro-startup-${process.pid}.xml`)
  try {
    await fs.writeFile(tempFile, `\ufeff${buildTaskXml()}`, 'utf16le')
    const result = await runSchtasks(['/create', '/tn', TASK_NAME, '/xml', tempFile, '/f'])
    if (!result.ok) {
      console.warn(`Startup task could not be created: ${result.output || 'unknown error'}`)
    }
    return result.ok
  } catch (error) {
    console.warn(
      `Startup task could not be created: ${error instanceof Error ? error.message : error}`,
    )
    return false
  } finally {
    await fs.unlink(tempFile).catch(() => {})
  }
}

async function setTaskEnabled(enabled) {
  const result = await runSchtasks(['/change', '/tn', TASK_NAME, enabled ? '/enable' : '/disable'])
  return result.ok
}

async function taskExists() {
  try {
    await fs.access(TASK_FILE)
    return true
  } catch {
    return false
  }
}

async function ensureTask() {
  const created = await createTask()
  if (!created) return false

  const task = await readTask()
  const ready = Boolean(
    task &&
      sameExecutable(task.command, process.execPath) &&
      task.runLevel.toLowerCase() === 'highestavailable' &&
      task.enabled,
  )
  if (!ready) console.warn('Startup task was created but does not point at Metro with admin rights.')
  return ready
}

async function deleteTask() {
  if (!(await taskExists())) return true
  const result = await runSchtasks(['/delete', '/tn', TASK_NAME, '/f'])
  return result.ok
}

async function removeLegacyEntries(removeOwn) {
  const runValues = await readValues(RUN_KEY)
  for (const value of runValues) {
    const legacyMetro =
      LEGACY_METRO_NAMES.includes(value.name) && isMetroEntry(value.data)
    const own = value.name === VALUE_NAME
    if (!own && !legacyMetro && !isSailEntry(value.data)) continue
    if (own && !removeOwn) continue
    await deleteValue(RUN_KEY, value.name)
    await deleteValue(STARTUP_APPROVED_KEY, value.name)
  }
  if (removeOwn) await deleteValue(STARTUP_APPROVED_KEY, VALUE_NAME)
}

async function getLoginItemState() {
  const task = await readTask()
  const enabled = Boolean(task && task.enabled)
  return {
    openAtLogin: enabled,
    launchItems: task
      ? [
          {
            name: TASK_NAME,
            path: task.command,
            args: [],
            scope: 'user',
            enabled,
          },
        ]
      : [],
  }
}

async function setLoginItemState(openAtLogin) {
  const ready = openAtLogin ? await ensureTask() : await deleteTask()

  // Only drop the old Run value once the task really exists (or the user
  // turned startup off), so a failed migration cannot silently lose the
  // user's preference.
  await removeLegacyEntries(ready)

  return getLoginItemState()
}

async function migrateLoginItem() {
  const [runValues, approvedValues] = await Promise.all([
    readValues(RUN_KEY),
    readValues(STARTUP_APPROVED_KEY),
  ])

  const ownRunValue = runValues.find((value) => value.name === VALUE_NAME)
  const wantsStartup =
    Boolean(ownRunValue) ||
    runValues.some(
      (value) =>
        isSailEntry(value.data) ||
        (LEGACY_METRO_NAMES.includes(value.name) && isMetroEntry(value.data)),
    )

  const task = await readTask()
  const taskIsOurs = Boolean(
    task &&
      sameExecutable(task.command, process.execPath) &&
      task.runLevel.toLowerCase() === 'highestavailable',
  )

  let taskReady = taskIsOurs

  if (!task && wantsStartup) {
    // Upgrade from 0.2.5 or earlier: the Run value marked the user's choice.
    taskReady = await ensureTask()
    if (taskReady && isStartupApprovedDisabled(approvedValues, VALUE_NAME)) {
      await setTaskEnabled(false)
    }
  } else if (task && !taskIsOurs) {
    // The install location moved or the task lost its admin run level.
    const wasEnabled = task.enabled
    taskReady = await ensureTask()
    if (taskReady && !wasEnabled) await setTaskEnabled(false)
  }

  await removeLegacyEntries(taskReady)
}

module.exports = {
  getLoginItemState,
  setLoginItemState,
  migrateLoginItem,
}
