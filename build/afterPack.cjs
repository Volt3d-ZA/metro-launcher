const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

function findFile(directory, fileName, depth = 0) {
  if (depth > 3 || !fs.existsSync(directory)) return null

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)

    if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) {
      return fullPath
    }

    if (entry.isDirectory()) {
      const found = findFile(fullPath, fileName, depth + 1)
      if (found) return found
    }
  }

  return null
}

function findRcedit() {
  const local = path.join(__dirname, 'tools', 'rcedit-x64.exe')
  if (fs.existsSync(local)) return local

  const cacheRoots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', 'winCodeSign'),
    path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache', 'winCodeSign'),
  ].filter(Boolean)

  for (const root of cacheRoots) {
    const found = findFile(root, 'rcedit-x64.exe')
    if (found) return found
  }

  return null
}

module.exports = async function afterPack(context) {
  if (!context || !context.appOutDir) return

  const iconPath = path.join(__dirname, 'icon.ico')
  const executables = fs.readdirSync(context.appOutDir)
    .filter((name) => name.toLowerCase().endsWith('.exe'))
  const exeName = executables.find((name) => name.toLowerCase() === 'metro.exe') || executables[0]
  const exePath = exeName ? path.join(context.appOutDir, exeName) : null

  if (!exePath || !fs.existsSync(exePath) || !fs.existsSync(iconPath)) {
    console.warn('Metro executable: executable or icon file missing; skipping update')
    return
  }

  const rcedit = findRcedit()
  if (!rcedit) {
    console.warn('Metro executable: rcedit not found; icon and manifest were not updated')
    return
  }

  const productVersion = String(require('../package.json').version)
  const fileVersion = `${productVersion}.0`
  const result = spawnSync(rcedit, [
    exePath,
    '--set-icon', iconPath,
    '--set-version-string', 'FileDescription', 'Metro',
    '--set-version-string', 'ProductName', 'Metro',
    '--set-version-string', 'CompanyName', 'Metro',
    '--set-version-string', 'FileVersion', fileVersion,
    '--set-version-string', 'ProductVersion', fileVersion,
    // Metro always runs elevated. electron-builder's own manifest editing is
    // disabled (signAndEditExecutable: false), so request the elevation here.
    '--set-requested-execution-level', 'requireAdministrator',
  ], {
    windowsHide: true,
    encoding: 'utf8',
  })

  if (result.error || result.status !== 0) {
    const detail = result.error
      ? result.error.message
      : (result.stderr || result.stdout || '').trim()
    console.warn(`Metro executable: rcedit failed: ${detail || 'unknown error'}`)
    return
  }

  console.log('Metro executable: icon and admin manifest updated')
}
