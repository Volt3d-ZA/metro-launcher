// Windows "run at login" handling for Metro.
//
// Electron's app.setLoginItemSettings() writes the executable path to the
// HKCU Run key without quoting it. That works only while the path has no
// spaces: for a profile such as C:\Users\John Smith\... Windows tries to run
// C:\Users\John.exe at login, and Electron's own getter then reports the
// setting as off. Metro therefore manages the registry value itself, always
// storing a quoted path, and keeps the old Sail entry from lingering after an
// upgrade (carrying the user's preference over to Metro).

const { execFile } = require('child_process')
const path = require('path')

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP_APPROVED_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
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

async function removeLegacyEntries(runValues) {
  for (const value of runValues) {
    if (value.name === VALUE_NAME) continue
    const legacyMetro = LEGACY_METRO_NAMES.includes(value.name) && isMetroEntry(value.data)
    if (!legacyMetro && !isSailEntry(value.data)) continue
    await deleteValue(RUN_KEY, value.name)
    await deleteValue(STARTUP_APPROVED_KEY, value.name)
  }
}

async function getLoginItemState() {
  const [runValues, approvedValues] = await Promise.all([
    readValues(RUN_KEY),
    readValues(STARTUP_APPROVED_KEY),
  ])
  const entry = runValues.find((value) => value.name === VALUE_NAME)
  const enabled = Boolean(entry) && !isStartupApprovedDisabled(approvedValues, VALUE_NAME)
  return {
    openAtLogin: enabled,
    launchItems: entry
      ? [
          {
            name: VALUE_NAME,
            path: commandExecutable(entry.data),
            args: [],
            scope: 'user',
            enabled,
          },
        ]
      : [],
  }
}

async function setLoginItemState(openAtLogin) {
  // Re-enabling must also clear a Task Manager "disabled" flag, otherwise
  // Windows keeps ignoring the Run entry even after it is written again.
  await deleteValue(STARTUP_APPROVED_KEY, VALUE_NAME)

  if (openAtLogin) {
    await writeValue(RUN_KEY, VALUE_NAME, quotedExecutable())
  } else {
    await deleteValue(RUN_KEY, VALUE_NAME)
  }

  const runValues = await readValues(RUN_KEY)
  await removeLegacyEntries(runValues)
  return getLoginItemState()
}

async function migrateLoginItem() {
  const runValues = await readValues(RUN_KEY)
  const ours = runValues.find((value) => value.name === VALUE_NAME)
  const sailEntries = runValues.filter((value) => isSailEntry(value.data))

  // Drop the stale entry that pointed at Sail.exe, and keep the user's prior
  // "run at startup" choice by registering Metro instead.
  for (const entry of sailEntries) {
    await deleteValue(RUN_KEY, entry.name)
    await deleteValue(STARTUP_APPROVED_KEY, entry.name)
  }
  if (sailEntries.length > 0 && !ours) {
    await writeValue(RUN_KEY, VALUE_NAME, quotedExecutable())
  } else if (ours && ours.data.trim() !== quotedExecutable()) {
    // Repair paths written unquoted by older Metro versions.
    await writeValue(RUN_KEY, VALUE_NAME, quotedExecutable())
  }

  await removeLegacyEntries(runValues)
}

module.exports = {
  getLoginItemState,
  setLoginItemState,
  migrateLoginItem,
}
