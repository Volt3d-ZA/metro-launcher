// Windows "run at login" handling for Metro.
//
// Electron's app.setLoginItemSettings() writes the executable path to the
// HKCU Run key without quoting it. That works only while the path has no
// spaces: for a profile such as C:\Users\John Smith\... Windows tries to run
// C:\Users\John.exe at login, and Electron's own getter then reports the
// setting as off. Metro therefore manages the registry value itself, always
// storing a quoted path, and keeps the old Sail entry from lingering after an
// upgrade (carrying the user's preference over to Metro).
//
// The Run value can disappear during an upgrade (the old uninstaller removes
// it) or be changed by another tool. Metro stores the real preference in
// preferences.json and calls syncLoginItem() on every launch, so a missing or
// corrupted entry is rebuilt from the user's choice.

const { execFile } = require('child_process')
const path = require('path')

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP_APPROVED_KEYS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32',
]
const VALUE_NAME = 'com.local.metro'
const LEGACY_METRO_NAMES = ['Metro', 'metro-launcher']
const REG_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')

function runReg(args) {
  return new Promise((resolve) => {
    execFile(REG_EXE, args, { windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      resolve({ ok: !error, output: stdout || '' })
    })
  })
}

function quotedExecutable() {
  return `"${process.execPath}"`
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

function isCurrentExecutable(data) {
  return commandExecutable(data).toLowerCase() === process.execPath.toLowerCase()
}

function isCurrentCommand(data) {
  return String(data || '').trim() === quotedExecutable()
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

async function clearStartupApproved(name) {
  await Promise.all(STARTUP_APPROVED_KEYS.map((key) => deleteValue(key, name)))
}

async function removeLegacyEntries(runValues) {
  for (const value of runValues) {
    if (value.name === VALUE_NAME) continue
    const legacyMetro = LEGACY_METRO_NAMES.includes(value.name) && isMetroEntry(value.data)
    if (!legacyMetro && !isSailEntry(value.data)) continue
    await deleteValue(RUN_KEY, value.name)
    await clearStartupApproved(value.name)
  }
}

function launchItemsFor(entry, enabled) {
  if (!entry) return []
  return [
    {
      name: VALUE_NAME,
      path: commandExecutable(entry.data),
      args: [],
      scope: 'user',
      enabled,
    },
  ]
}

async function getLoginItemState() {
  const [runValues, ...approvedGroups] = await Promise.all([
    readValues(RUN_KEY),
    ...STARTUP_APPROVED_KEYS.map((key) => readValues(key)),
  ])
  const approvedValues = approvedGroups.flat()
  const entry = runValues.find((value) => value.name === VALUE_NAME)
  const blocked = Boolean(entry) && isStartupApprovedDisabled(approvedValues, VALUE_NAME)
  const enabled = Boolean(entry) && !blocked
  return {
    openAtLogin: enabled,
    blocked,
    launchItems: launchItemsFor(entry, enabled),
  }
}

async function setLoginItemState(openAtLogin) {
  // Re-enabling must also clear a Task Manager "disabled" flag, otherwise
  // Windows keeps ignoring the Run entry even after it is written again.
  await clearStartupApproved(VALUE_NAME)

  if (openAtLogin) {
    await writeValue(RUN_KEY, VALUE_NAME, quotedExecutable())
  } else {
    await deleteValue(RUN_KEY, VALUE_NAME)
  }

  const runValues = await readValues(RUN_KEY)
  await removeLegacyEntries(runValues)
  return getLoginItemState()
}

// Reconcile the Run entry with the stored preference. Pass undefined on the
// first launch of an older install to infer the choice from any existing
// Metro or Sail startup entry.
async function syncLoginItem(preference) {
  const [runValues, ...approvedGroups] = await Promise.all([
    readValues(RUN_KEY),
    ...STARTUP_APPROVED_KEYS.map((key) => readValues(key)),
  ])
  const approvedValues = approvedGroups.flat()
  const ours = runValues.find((value) => value.name === VALUE_NAME)
  const previous = ours?.data ?? null
  const priorMetro = runValues.some(
    (value) =>
      value.name !== VALUE_NAME &&
      LEGACY_METRO_NAMES.includes(value.name) &&
      isMetroEntry(value.data),
  )
  const priorSail = runValues.some((value) => isSailEntry(value.data))
  const desired =
    typeof preference === 'boolean' ? preference : Boolean(ours || priorMetro || priorSail)

  await removeLegacyEntries(runValues)

  const disabledInWindows = isStartupApprovedDisabled(approvedValues, VALUE_NAME)
  let changed = false
  if (desired) {
    if (!ours || !isCurrentCommand(ours.data)) {
      // Rebuild a missing, unquoted or foreign value. Keep a Task Manager
      // "disabled" flag: that is an explicit Windows choice, and clearing it
      // would silently re-enable startup. Settings shows a hint instead.
      if (!disabledInWindows) {
        await clearStartupApproved(VALUE_NAME)
      }
      await writeValue(RUN_KEY, VALUE_NAME, quotedExecutable())
      changed = true
    }
  } else if (ours) {
    await deleteValue(RUN_KEY, VALUE_NAME)
    await clearStartupApproved(VALUE_NAME)
    changed = true
  }

  let state
  if (!changed) {
    const entry = runValues.find((value) => value.name === VALUE_NAME)
    const blocked = Boolean(entry) && isStartupApprovedDisabled(approvedValues, VALUE_NAME)
    const enabled = Boolean(entry) && !blocked
    state = { openAtLogin: enabled, blocked, launchItems: launchItemsFor(entry, enabled) }
  } else {
    state = await getLoginItemState()
  }
  return { ...state, preference: desired, changed, previous }
}

module.exports = {
  getLoginItemState,
  setLoginItemState,
  syncLoginItem,
}
