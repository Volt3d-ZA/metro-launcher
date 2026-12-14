// Windows "run at login" handling for Metro.
//
// Electron's app.setLoginItemSettings() writes the executable path to the
// HKCU Run key without quoting it. That works only while the path has no
// spaces: for a profile such as C:\Users\John Smith\... Windows tries to run
// C:\Users\John.exe at login, and Electron's own getter then reports the
// setting as off. Metro therefore manages the startup entry itself, always
// storing a quoted path.
//
// Metro registers two independent startup mechanisms: the classic HKCU Run
// value and a shortcut in the user's Startup folder. Explorer processes the
// folder separately from the legacy run list, so a PC that ignores a perfectly
// valid Run value (a policy, a "startup optimizer", security software) still
// starts Metro from the shortcut. Both pass --startup, and the second process
// exits through the single-instance lock, so enabling both never opens two
// windows or two tray icons.
//
// Windows records a Task Manager disable per mechanism in StartupApproved.
// A disable flag is an explicit user choice: Metro never recreates the blocked
// mechanism (or the other one, when nothing else is running) and Settings
// shows a hint instead. Turning the Settings toggle off and on clears the
// flags.
//
// The Run value can disappear during an upgrade (the old uninstaller removes
// it) or be changed by another tool. Metro stores the real preference in
// preferences.json and calls syncLoginItem() on every launch, so a missing,
// corrupted or unusable entry is rebuilt from the user's choice.

const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP_APPROVED_RUN_KEYS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32',
]
const STARTUP_APPROVED_FOLDER_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
const POLICY_KEYS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer',
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer',
]
const VALUE_NAME = 'com.local.metro'
const LEGACY_METRO_NAMES = ['Metro', 'metro-launcher']
const STARTUP_ARG = '--startup'
const SHORTCUT_NAME = 'Metro.lnk'
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
const STARTUP_FOLDER = path.join(
  APPDATA,
  'Microsoft',
  'Windows',
  'Start Menu',
  'Programs',
  'Startup',
)
const SHORTCUT_PATH = path.join(STARTUP_FOLDER, SHORTCUT_NAME)
const REG_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
const POWERSHELL_EXE = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)

function runReg(args) {
  return new Promise((resolve) => {
    execFile(REG_EXE, args, { windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      resolve({ ok: !error, output: stdout || '' })
    })
  })
}

function runPowerShell(script, env) {
  return new Promise((resolve) => {
    execFile(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', script],
      { windowsHide: true, encoding: 'utf8', timeout: 10000, env: { ...process.env, ...env } },
      (error, stdout) => {
        resolve({ ok: !error, output: stdout || '' })
      },
    )
  })
}

function quotedCommand() {
  return `"${process.execPath}" ${STARTUP_ARG}`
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

async function writeValue(key, name, data) {
  return runReg(['add', key, '/v', name, '/t', 'REG_SZ', '/d', data, '/f'])
}

function commandExecutable(data) {
  const value = String(data || '').trim()
  if (!value.startsWith('"')) return value
  const end = value.indexOf('"', 1)
  return end > 0 ? value.slice(1, end) : value
}

function commandArgs(data) {
  const value = String(data || '').trim()
  const end = value.startsWith('"') ? value.indexOf('"', 1) : -1
  const tail = end > 0 ? value.slice(end + 1).trim() : ''
  return tail ? tail.split(/\s+/) : []
}

function isCurrentExecutable(data) {
  return commandExecutable(data).toLowerCase() === process.execPath.toLowerCase()
}

function isCurrentCommand(data) {
  return String(data || '').trim() === quotedCommand()
}

function isSailEntry(data) {
  return /sail-launcher/i.test(data) && /sail\.exe/i.test(data)
}

function isMetroEntry(data) {
  return /metro-launcher/i.test(data) || isCurrentExecutable(data)
}

// Windows stores a 12-byte flag blob per startup item. The low bit of the
// first byte is set when the user disabled the item from Task Manager.
function isStartupApprovedDisabled(values, name) {
  const entry = values.find((value) => value.name === name)
  if (!entry) return false
  const firstByte = parseInt(entry.data.replace(/[^0-9a-f]/gi, '').slice(0, 2), 16)
  return Number.isFinite(firstByte) ? (firstByte & 1) === 1 : false
}

async function clearRunApproved(name) {
  await Promise.all(STARTUP_APPROVED_RUN_KEYS.map((key) => deleteValue(key, name)))
}

async function clearShortcutApproved() {
  await deleteValue(STARTUP_APPROVED_FOLDER_KEY, SHORTCUT_NAME)
}

// Group Policy "Do not process the legacy run list" makes Explorer ignore the
// HKCU Run key while leaving the value in place. The environment override
// exists so the fallback can be exercised on machines where the policy key is
// protected (the tests use it).
async function isRunDisabledByPolicy() {
  if (process.env.METRO_FORCE_STARTUP_FOLDER === '1') return true
  const groups = await Promise.all(POLICY_KEYS.map((key) => readValues(key)))
  return groups.flat().some((value) => {
    if (value.name.toLowerCase() !== 'disablecurrentuserrun') return false
    const data = value.data.trim().toLowerCase()
    return data === '0x1' || data === '1'
  })
}

function shortcutExists() {
  try {
    return fs.existsSync(SHORTCUT_PATH)
  } catch {
    return false
  }
}

function writeShortcutWithElectron() {
  try {
    const electron = require('electron')
    if (!electron || typeof electron !== 'object') return false
    const shell = electron.shell
    if (!shell || typeof shell.writeShortcutLink !== 'function') return false
    const operation = fs.existsSync(SHORTCUT_PATH) ? 'replace' : 'create'
    return Boolean(
      shell.writeShortcutLink(SHORTCUT_PATH, operation, {
        target: process.execPath,
        args: STARTUP_ARG,
        cwd: path.dirname(process.execPath),
        description: 'Metro',
      }),
    )
  } catch {
    return false
  }
}

async function writeShortcutWithPowerShell() {
  const script =
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:METRO_LNK); ' +
    '$s.TargetPath = $env:METRO_TARGET; ' +
    '$s.Arguments = $env:METRO_ARGS; ' +
    '$s.WorkingDirectory = $env:METRO_CWD; ' +
    '$s.Description = "Metro"; ' +
    '$s.Save()'
  const result = await runPowerShell(script, {
    METRO_LNK: SHORTCUT_PATH,
    METRO_TARGET: process.execPath,
    METRO_ARGS: STARTUP_ARG,
    METRO_CWD: path.dirname(process.execPath),
  })
  return result.ok && shortcutExists()
}

async function ensureShortcut() {
  try {
    fs.mkdirSync(STARTUP_FOLDER, { recursive: true })
  } catch {
    /* fall through to the write attempt */
  }
  if (writeShortcutWithElectron()) return true
  return writeShortcutWithPowerShell()
}

function removeShortcut() {
  try {
    fs.rmSync(SHORTCUT_PATH, { force: true })
  } catch {
    /* nothing to remove */
  }
}

async function removeLegacyEntries(runValues) {
  for (const value of runValues) {
    if (value.name === VALUE_NAME) continue
    const legacyMetro = LEGACY_METRO_NAMES.includes(value.name) && isMetroEntry(value.data)
    if (!legacyMetro && !isSailEntry(value.data)) continue
    await deleteValue(RUN_KEY, value.name)
    await clearRunApproved(value.name)
  }
}

function runLaunchItem(entry, enabled) {
  return {
    name: VALUE_NAME,
    path: commandExecutable(entry.data),
    args: commandArgs(entry.data),
    scope: 'user',
    enabled,
  }
}

function shortcutLaunchItem(enabled) {
  return {
    name: SHORTCUT_NAME,
    path: process.execPath,
    args: [STARTUP_ARG],
    scope: 'user',
    enabled,
  }
}

// Reading the .lnk lets Metro repair a shortcut left behind by an older
// install directory. Plain-Node tests have no Electron shell, so an
// unreadable shortcut is trusted by its existence.
function shortcutMatches() {
  if (!shortcutExists()) return false
  let shell
  try {
    ;({ shell } = require('electron'))
  } catch {
    return true
  }
  if (!shell || typeof shell.readShortcutLink !== 'function') return true
  try {
    const details = shell.readShortcutLink(SHORTCUT_PATH)
    const target = path.resolve(String(details?.target || ''))
    return (
      target.toLowerCase() === path.resolve(process.execPath).toLowerCase() &&
      /(^|\s)--startup(\s|$)/.test(String(details?.args || ''))
    )
  } catch {
    // A corrupt shortcut should be rewritten, not trusted.
    return false
  }
}

async function getLoginItemState() {
  const [runValues, folderValues, ...approvedGroups] = await Promise.all([
    readValues(RUN_KEY),
    readValues(STARTUP_APPROVED_FOLDER_KEY),
    ...STARTUP_APPROVED_RUN_KEYS.map((key) => readValues(key)),
  ])
  const approvedValues = approvedGroups.flat()
  const entry = runValues.find((value) => value.name === VALUE_NAME)
  const runBlocked = isStartupApprovedDisabled(approvedValues, VALUE_NAME)
  const runEnabled = Boolean(entry) && !runBlocked
  const hasShortcut = shortcutExists()
  const shortcutBlocked = isStartupApprovedDisabled(folderValues, SHORTCUT_NAME)
  const shortcutEnabled = hasShortcut && !shortcutBlocked && shortcutMatches()
  const enabled = runEnabled || shortcutEnabled
  const blocked = !enabled && (runBlocked || shortcutBlocked)
  const launchItems = []
  if (entry) launchItems.push(runLaunchItem(entry, runEnabled))
  if (hasShortcut) launchItems.push(shortcutLaunchItem(shortcutEnabled))
  return {
    openAtLogin: enabled,
    blocked,
    launchItems,
    mechanism:
      runEnabled && shortcutEnabled
        ? 'run+startup-folder'
        : runEnabled
          ? 'run'
          : shortcutEnabled
            ? 'startup-folder'
            : null,
  }
}

async function setLoginItemState(openAtLogin) {
  // Re-enabling must also clear a Task Manager "disabled" flag, otherwise
  // Windows keeps ignoring the entry even after it is written again.
  await clearRunApproved(VALUE_NAME)
  await clearShortcutApproved()

  if (openAtLogin) {
    if (!(await isRunDisabledByPolicy())) {
      const written = await writeValue(RUN_KEY, VALUE_NAME, quotedCommand())
      const readBack = written.ok ? await readValues(RUN_KEY) : []
      const stored = readBack.find((value) => value.name === VALUE_NAME)
      // A failed write is not fatal: the Startup folder is a second path.
      if (!stored || !isCurrentCommand(stored.data)) {
        await deleteValue(RUN_KEY, VALUE_NAME)
      }
    } else {
      // Explorer ignores the Run key here; the Startup folder carries it.
      await deleteValue(RUN_KEY, VALUE_NAME)
    }
    // Register the Startup folder shortcut too, even when the Run write
    // worked. If security software blocked both writes, getLoginItemState()
    // reports the true disabled state.
    await ensureShortcut()
  } else {
    await deleteValue(RUN_KEY, VALUE_NAME)
    removeShortcut()
  }

  const runValues = await readValues(RUN_KEY)
  await removeLegacyEntries(runValues)
  return getLoginItemState()
}

// Reconcile the registered startup entry with the stored preference. Pass
// undefined on the first launch of an older install to infer the choice from
// any existing Metro or Sail startup entry.
async function syncLoginItem(preference) {
  const [runValues, folderValues, ...approvedGroups] = await Promise.all([
    readValues(RUN_KEY),
    readValues(STARTUP_APPROVED_FOLDER_KEY),
    ...STARTUP_APPROVED_RUN_KEYS.map((key) => readValues(key)),
  ])
  const approvedValues = approvedGroups.flat()
  const ours = runValues.find((value) => value.name === VALUE_NAME)
  const previous = ours?.data ?? null
  const hadShortcut = shortcutExists()
  const priorMetro = runValues.some(
    (value) =>
      value.name !== VALUE_NAME &&
      LEGACY_METRO_NAMES.includes(value.name) &&
      isMetroEntry(value.data),
  )
  const priorSail = runValues.some((value) => isSailEntry(value.data))
  const desired =
    typeof preference === 'boolean'
      ? preference
      : Boolean(ours || hadShortcut || priorMetro || priorSail)

  await removeLegacyEntries(runValues)

  // A StartupApproved flag is Windows' record of the user disabling the
  // startup item in Task Manager. It matters even when the matching entry is
  // gone: recreating the entry would silently re-enable what the user turned
  // off. Only an explicit toggle in Settings clears these flags.
  const runBlocked = isStartupApprovedDisabled(approvedValues, VALUE_NAME)
  const shortcutBlocked = isStartupApprovedDisabled(folderValues, SHORTCUT_NAME)
  const anyBlocked = runBlocked || shortcutBlocked
  let changed = false

  if (!desired) {
    if (ours) {
      await deleteValue(RUN_KEY, VALUE_NAME)
      changed = true
    }
    if (runBlocked) {
      await clearRunApproved(VALUE_NAME)
      changed = true
    }
    if (hadShortcut) {
      removeShortcut()
      changed = true
    }
    if (shortcutBlocked) {
      await clearShortcutApproved()
      changed = true
    }
  } else if (anyBlocked) {
    // The user disabled one of Metro's startup entries in Task Manager. Treat
    // that as "do not start at sign-in", remove the other mechanism too, and
    // leave the StartupApproved flag in place so neither is recreated. The
    // Settings toggle clears the flags explicitly.
    if (ours) {
      await deleteValue(RUN_KEY, VALUE_NAME)
      changed = true
    }
    if (hadShortcut) {
      removeShortcut()
      changed = true
    }
  } else if (await isRunDisabledByPolicy()) {
    // Explorer ignores the Run key on this PC, so it must not be left behind
    // as a dead entry. The Startup folder is the working mechanism; never
    // route around a Task Manager disable flag the user set.
    if (!anyBlocked) {
      if (ours) {
        await deleteValue(RUN_KEY, VALUE_NAME)
        changed = true
      }
      const existed = hadShortcut && shortcutMatches()
      await ensureShortcut()
      if (!existed && shortcutExists()) changed = true
    }
  } else {
    // Keep the Run value usable. Rebuild a missing, unquoted or outdated one,
    // but keep a Task Manager "disabled" flag: clearing it would silently
    // re-enable startup. Settings shows a hint instead.
    if (!runBlocked && (!ours || !isCurrentCommand(ours.data))) {
      const written = await writeValue(RUN_KEY, VALUE_NAME, quotedCommand())
      const readBack = written.ok ? await readValues(RUN_KEY) : []
      const stored = readBack.find((value) => value.name === VALUE_NAME)
      if (stored && isCurrentCommand(stored.data)) {
        changed = true
      } else {
        // The registry write was blocked; the Startup folder carries startup.
        await deleteValue(RUN_KEY, VALUE_NAME)
      }
    }

    // Always register the Startup folder shortcut as well. Explorer can
    // ignore a valid Run value without any policy being set, and the shortcut
    // gives sign-in a second, independent path. Skip it when Windows has a
    // disable flag for either mechanism, and skip rewriting a shortcut that
    // already points at this executable.
    if (!anyBlocked && !(hadShortcut && shortcutMatches())) {
      if (await ensureShortcut()) changed = true
    }
  }

  const state = await getLoginItemState()
  return { ...state, preference: desired, changed, previous }
}

module.exports = {
  getLoginItemState,
  setLoginItemState,
  syncLoginItem,
  STARTUP_ARG,
}
