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
  const exeName = executables.find((name) => name.toLowerCase() === 'sail.exe') || executables[0]
  const exePath = exeName ? path.join(context.appOutDir, exeName) : null

  if (!exePath || !fs.existsSync(exePath) || !fs.existsSync(iconPath)) {
    console.warn('Sail icon: executable or icon file missing; skipping icon update')
    return
  }

  const rcedit = findRcedit()
  if (!rcedit) {
    console.warn('Sail icon: rcedit not found; executable icon was not updated')
    return
  }

  const result = spawnSync(rcedit, [
    exePath,
    '--set-icon', iconPath,
    '--set-version-string', 'FileDescription', 'Sail',
    '--set-version-string', 'ProductName', 'Sail',
    '--set-version-string', 'CompanyName', 'Sail',
    '--set-version-string', 'FileVersion', '0.1.0.0',
    '--set-version-string', 'ProductVersion', '0.1.0.0',
  ], {
    windowsHide: true,
    encoding: 'utf8',
  })

  if (result.error || result.status !== 0) {
    const detail = result.error
      ? result.error.message
      : (result.stderr || result.stdout || '').trim()
    console.warn(`Sail icon: rcedit failed: ${detail || 'unknown error'}`)
    return
  }

  console.log('Sail icon: executable icon updated')
}
