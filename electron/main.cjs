const { app, BrowserWindow, Notification, ipcMain, dialog, shell, Menu, Tray, nativeImage, screen } = require('electron')
const { autoUpdater } = require('electron-updater')
const fs = require('fs/promises')
const fsSync = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { spawn, execFile } = require('child_process')
const wishlistPrices = require('./wishlist-prices.cjs')
const { fetchCoverArt, fetchGameInfo, fetchControllerSupport, searchSteamCatalog, fetchRecompWideArt } = require('./cover-art.cjs')
const { lookupSteamGame, getAchievementData, getScanStatus, clearCaches, findSteamPath, findSteamUsers, emulatorRoots } = require('./achievement-watcher.cjs')
const {
  EARLY_EXIT_WINDOW_MS,
  describeGameExit,
  unsignedExitCode,
} = require('./game-launch.cjs')
const { listSessionProcesses } = require('./process-tracker.cjs')
const { createRecompCatalog } = require('./recomp-catalog.cjs')
const { createRetroAchievements } = require('./retroachievements.cjs')
const { createMetroAchievements } = require('./metro-achievements.cjs')
const { getLoginItemState, setLoginItemState, syncLoginItem } = require('./login-item.cjs')
const { createWebApps, killProfileBrowsers } = require('./web-apps.cjs')

const isDev = !app.isPackaged
const launchedFromStartup = process.argv.includes('--startup')
const padTestMode =
  process.argv.includes('--test-pad') || process.argv.includes('--test-guide')
if (process.platform === 'win32') app.setAppUserModelId('com.local.metro')
const userDataPath = app.getPath('userData')
const recompCatalog = createRecompCatalog({ userDataPath, appVersion: app.getVersion() })
const profilesPath = path.join(userDataPath, 'profiles.json')
const preferencesPath = path.join(userDataPath, 'preferences.json')
const legacyLibraryPath = path.join(userDataPath, 'library.json')
const achievementCachePath = path.join(userDataPath, 'achievement-cache')
const retroAchievements = createRetroAchievements({
  userDataPath,
  cacheDir: achievementCachePath,
  appVersion: app.getVersion(),
  // Optional local proxy/base override for automated tests.
  ...(process.env.METRO_RA_API_BASE ? { apiBase: process.env.METRO_RA_API_BASE } : {}),
  ...(process.env.METRO_RA_MEDIA_BASE ? { mediaBase: process.env.METRO_RA_MEDIA_BASE } : {}),
})
const metroAchievements = createMetroAchievements({
  userDataPath,
  appVersion: app.getVersion(),
  ...(process.env.METRO_LANTERN_CONFIG_DIR
    ? { lanternConfigDir: process.env.METRO_LANTERN_CONFIG_DIR }
    : {}),
  onUnlock: (payload) => recordRecompAchievementUnlock(payload),
  onNativeList: (payload) => recordMetroNativeAchievements(payload),
  log: (message) => {
    void logGamepad(`[metro-achievements] ${message}`)
  },
})
const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
const saveBackupDir = path.join(localAppData, 'SaveState')
const saveBackupSettingsPath = path.join(saveBackupDir, 'settings.txt')
const gameBackupStatusPath = path.join(saveBackupDir, 'last-backups.json')
const PROFILE_COLORS = ['#66c0f4', '#8bc34a', '#f5c542', '#c77dff', '#ff8a65', '#4dd0e1']

let mainWindow = null
let controllerBridgeActive = false
let activeMetroXHandoff = null
let profilesCache = null
let preferencesCache = null
const fileVersionCache = new Map()
let startHidden = false
let showRequested = false
let watcherTimer = null
let tray = null
let launchToast = null
let launchToastTimer = null
let achievementToast = null
let achievementToastTimer = null
let achievementToastActive = false
const achievementToastQueue = []
const ACHIEVEMENT_TOAST_MS = 5600
const ACHIEVEMENT_SUMMARY_TOAST_MS = 6400
let startupToast = null
let startupRevealTimer = null
let startupMaxTimer = null
let startupMinTimer = null
let startupStartedAt = 0
let startupProgress = 0
let launcherReady = false
let startupFinished = false
let startupComplete = false
let closingToast = null
let launchErrorDialogOpen = false

const STARTUP_MIN_MS = 750
const STARTUP_MAX_MS = 15000
const STARTUP_PROGRESS_MS = 240
const WATCHER_ACTIVE_MS = 15000
const WATCHER_IDLE_MS = 5 * 60 * 1000
const STEAM_LOOKUP_SUCCESS_TTL_MS = 24 * 60 * 60 * 1000
const STEAM_LOOKUP_FAILURE_TTL_MS = 30 * 60 * 1000
const steamLookupCache = new Map()
let lastWatcherSyncAt = 0
let closingTimer = null
const runningGames = new Map()
let gameBackupStatuses = new Map()
let gameBackupStatusesLoaded = false
let isQuitting = false

let updateStatus = {
  state: 'idle',
  currentVersion: app.getVersion(),
  availableVersion: null,
  percent: 0,
  message: '',
  checkedAt: null,
}
let updateCheckTimer = null
let updateFirstCheckTimer = null
let updateDialogOpen = false

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function libraryPathFor(profileId) {
  return path.join(userDataPath, `library-${profileId}.json`)
}

function wishlistPathFor(profileId) {
  return path.join(userDataPath, `wishlist-${profileId}.json`)
}

async function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'))
  } catch {
    return fallback
  }
}

const DEFAULT_PREFERENCES = {
  startMinimized: false,
  launchIntoMetroX: false,
}

function normalizePreferences(value) {
  const source = value && typeof value === 'object' ? value : {}
  const preferences = {
    startMinimized: Boolean(source.startMinimized),
    launchIntoMetroX: Boolean(source.launchIntoMetroX),
  }
  // Keep "not chosen yet" distinct from an explicit off so the first launch
  // can adopt an existing Run entry.
  if (typeof source.runOnStartup === 'boolean') preferences.runOnStartup = source.runOnStartup
  if (
    source.runOnStartupSource === 'user' ||
    source.runOnStartupSource === 'migrated' ||
    source.runOnStartupSource === 'default'
  ) {
    preferences.runOnStartupSource = source.runOnStartupSource
  }
  return preferences
}

async function readPreferences() {
  if (preferencesCache) return preferencesCache
  const stored = await readJsonFile(preferencesPath, DEFAULT_PREFERENCES)
  preferencesCache = normalizePreferences(stored)
  return preferencesCache
}

async function savePreferences(patch) {
  const current = await readPreferences()
  const next = normalizePreferences({ ...current, ...patch })
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(preferencesPath, JSON.stringify(next, null, 2), 'utf-8')
  preferencesCache = next
  return next
}

const startupMarkerPath = path.join(userDataPath, 'startup-enabled')
const startupLogPath = path.join(userDataPath, 'startup.log')
const gamepadLogPath = path.join(userDataPath, 'gamepad.log')

async function logGamepad(message) {
  try {
    const line = `${new Date().toISOString()} ${message}\n`
    await fs.mkdir(userDataPath, { recursive: true })
    try {
      const stats = await fs.stat(gamepadLogPath)
      if (stats.size > 64 * 1024) {
        await fs.writeFile(gamepadLogPath, line, 'utf-8')
        return
      }
    } catch {
      /* first write */
    }
    await fs.appendFile(gamepadLogPath, line, 'utf-8')
  } catch {
    /* diagnostics must never interrupt input */
  }
}

const metroInput = require('./metro-input.cjs').initialize({
  ipcMain,
  userDataPath,
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  appRoot: path.join(__dirname, '..'),
  log: logGamepad,
  padTestMode,
})
const webApps = createWebApps({ userDataPath })

// The installer cannot parse preferences.json, so it reads this marker when
// restoring the Run entry after removing the old version. It stores the
// effective choice, including a Windows Task Manager disable.
async function setStartupMarker(enabled) {
  try {
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(startupMarkerPath, enabled ? 'enabled' : 'disabled', 'utf-8')
  } catch {
    /* the app repairs the Run entry on its next launch */
  }
}

async function logStartup(message) {
  try {
    const line = `${new Date().toISOString()} ${message}\n`
    await fs.mkdir(userDataPath, { recursive: true })
    try {
      const stats = await fs.stat(startupLogPath)
      if (stats.size > 64 * 1024) {
        await fs.writeFile(startupLogPath, line, 'utf-8')
        return
      }
    } catch {
      /* first write */
    }
    await fs.appendFile(startupLogPath, line, 'utf-8')
  } catch {
    /* diagnostics must never block startup */
  }
}

// Record the process start synchronously, before any window or async startup
// work, so a login launch that crashes early still leaves evidence.
function logStartupSync(message) {
  try {
    const line = `${new Date().toISOString()} ${message}\n`
    fsSync.mkdirSync(userDataPath, { recursive: true })
    let size = 0
    try {
      size = fsSync.statSync(startupLogPath).size
    } catch {
      /* first write */
    }
    if (size > 64 * 1024) fsSync.writeFileSync(startupLogPath, line, 'utf-8')
    else fsSync.appendFileSync(startupLogPath, line, 'utf-8')
  } catch {
    /* diagnostics must never block startup */
  }
}

logStartupSync(
  `Process start ${app.getVersion()} pid=${process.pid} from ${process.execPath}; ` +
    `argv=${JSON.stringify(process.argv.slice(1))}`,
)

// uncaughtExceptionMonitor observes a main-process crash without changing
// Electron's normal error handling. Together with the exit line it shows how
// far a sign-in launch got even when the window never appears.
process.on('uncaughtExceptionMonitor', (error) => {
  logStartupSync(
    `Uncaught exception: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  )
})
process.on('exit', (code) => {
  logStartupSync(`Process exit code=${code}`)
  try {
    metroInput.stopAllSync()
  } catch {
    /* cleanup is best effort */
  }
})

// 0.2.11 stored an inferred "off" when an upgrade had already removed the Run
// entry, which made the loss permanent. The log records explicit Settings
// toggles, so it can tell a deliberate off from that inferred value.
async function readLastStartupToggle() {
  try {
    const text = await fs.readFile(startupLogPath, 'utf-8')
    const matches = [...text.matchAll(/User set startup=(true|false)/g)]
    const last = matches[matches.length - 1]
    return last ? last[1] === 'true' : null
  } catch {
    return null
  }
}

async function pathSize(targetPath) {
  let stats
  try {
    stats = await fs.stat(targetPath)
  } catch {
    return 0
  }

  if (stats.isFile()) return stats.size
  if (!stats.isDirectory()) return 0

  let total = 0
  let entries = []
  try {
    entries = await fs.readdir(targetPath, { withFileTypes: true })
  } catch {
    return 0
  }

  for (const entry of entries) {
    total += await pathSize(path.join(targetPath, entry.name))
  }
  return total
}

// Read the executable's Windows version resource. ProductVersion is what
// vendors usually show as the game version; FileVersion is the fallback.
async function readExecutableVersion(executablePath) {
  if (process.platform !== 'win32') return null
  const target = String(executablePath || '').trim()
  if (!target) return null

  let stats
  try {
    stats = await fs.stat(target)
  } catch {
    return null
  }
  if (!stats.isFile()) return null

  // Re-read when the file is replaced, but keep repeated selections instant.
  const cacheKey = `${target.toLowerCase()}:${stats.mtimeMs}:${stats.size}`
  if (fileVersionCache.has(cacheKey)) return fileVersionCache.get(cacheKey)

  const script =
    '$info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:METRO_VERSION_FILE); ' +
    '$value = $info.ProductVersion; ' +
    'if (-not $value) { $value = $info.FileVersion }; ' +
    '[Console]::Out.Write($value)'

  const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )

  const version = await new Promise((resolve) => {
    execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', script],
      {
        windowsHide: true,
        timeout: 5000,
        env: { ...process.env, METRO_VERSION_FILE: target },
      },
      (error, stdout) => {
        if (error) {
          resolve(null)
          return
        }
        // Some version resources surface as "1, 0, 7, 1".
        const value = String(stdout || '')
          .replace(/,\s*/g, '.')
          .trim()
        resolve(value || null)
      },
    )
  })

  fileVersionCache.set(cacheKey, version)
  return version
}

async function readLibraryFile(profileId) {
  const games = await readJsonFile(libraryPathFor(profileId), [])
  return Array.isArray(games) ? games : []
}

async function readWishlistFile(profileId) {
  const items = await readJsonFile(wishlistPathFor(profileId), [])
  return Array.isArray(items) ? items : []
}

// Sail was the previous name of this launcher. On the first Metro launch,
// copy the user's profiles, libraries, wishlists and achievement cache from the
// old userData folder so the rename does not lose their setup.
async function migrateLegacyUserData() {
  const legacyDir = path.join(app.getPath('appData'), 'sail-launcher')
  if (legacyDir.toLowerCase() === userDataPath.toLowerCase()) return
  if (await pathExists(profilesPath)) return

  let entries = []
  try {
    entries = await fs.readdir(legacyDir, { withFileTypes: true })
  } catch {
    return
  }

  const dataFilePattern = /^(profiles\.json|library(?:-[^.]+)?\.json|wishlist(?:-[^.]+)?\.json)$/i
  let copied = 0
  await fs.mkdir(userDataPath, { recursive: true })

  for (const entry of entries) {
    try {
      if (entry.isFile() && dataFilePattern.test(entry.name)) {
        const destination = path.join(userDataPath, entry.name)
        if (await pathExists(destination)) continue
        await fs.copyFile(path.join(legacyDir, entry.name), destination)
        copied += 1
      } else if (entry.isDirectory() && entry.name === 'achievement-cache') {
        const destination = path.join(userDataPath, entry.name)
        if (await pathExists(destination)) continue
        await fs.cp(path.join(legacyDir, entry.name), destination, { recursive: true, force: false })
        copied += 1
      }
    } catch {
      /* keep starting even if one legacy file is unreadable */
    }
  }

  if (copied > 0) {
    console.log(`Metro: migrated ${copied} data item${copied === 1 ? '' : 's'} from Sail.`)
  }
}

function parseSaveBackupSettings(text) {
  const values = new Map()
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const separator = line.indexOf('=')
    if (separator < 1) continue
    const key = line.slice(0, separator).trim()
    if (!key) continue
    values.set(key, line.slice(separator + 1).trim())
  }
  return values
}

async function readSaveBackupSettingsMap() {
  try {
    return parseSaveBackupSettings(await fs.readFile(saveBackupSettingsPath, 'utf-8'))
  } catch {
    return new Map()
  }
}

function isCDrivePath(targetPath) {
  if (!targetPath) return false
  try {
    return path.parse(path.resolve(targetPath)).root.replace(/[\\/]+$/, '').toUpperCase() === 'C:'
  } catch {
    return false
  }
}

// Windows briefly locks save files after a game exits (the game, Steam Cloud,
// or antivirus may still hold a handle). These codes are usually temporary, so
// retrying a few times is enough to let the lock clear.
const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE', 'ENOTEMPTY'])

function isTransientFsError(error) {
  return TRANSIENT_FS_CODES.has(String(error?.code ?? ''))
}

async function withFsRetry(operation, attempts = 5, delay = 200) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (!isTransientFsError(error) || attempt === attempts - 1) throw error
      await new Promise((resolve) => setTimeout(resolve, delay * (attempt + 1)))
    }
  }
  throw lastError
}

// On Windows, fs.mkdir('D:\\', { recursive: true }) fails with EPERM even
// though the drive root exists. Only create folders when they are missing.
async function ensureDirectory(dirPath) {
  try {
    const stat = await fs.stat(dirPath)
    if (stat.isDirectory()) return
    const error = new Error(`Not a folder: ${dirPath}`)
    error.code = 'ENOTDIR'
    throw error
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    await withFsRetry(() => fs.mkdir(dirPath, { recursive: true }))
  }
}

function describeSaveBackupError(error, destination = '') {
  const code = String(error?.code ?? '')
  if (code === 'ENOSPC') return 'The backup drive is full. Free some space and try again.'
  if (code === 'EROFS') return 'That backup drive is read-only. Choose a folder on a writable drive.'
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return destination
      ? `The backup folder is not available: ${destination}`
      : 'The backup folder is not available. Check that the drive is connected.'
  }
  if (code === 'ENAMETOOLONG') {
    return 'The backup path is too long. Choose a folder closer to the drive root.'
  }
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return destination
      ? `Windows denied access to the backup folder. Choose a different folder on a writable drive, or close anything using "${destination}" and try again.`
      : 'Windows denied access to a save file. Close the game and try again.'
  }
  return error instanceof Error ? error.message : String(error ?? 'Save backup failed.')
}

function describeSkippedFile(error) {
  const code = String(error?.code ?? '')
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return 'file is in use or access was denied'
  }
  if (code === 'ENOENT') return 'file disappeared during the backup'
  return code || (error instanceof Error ? error.message : 'could not be copied')
}

function describeTargetBackupError(error) {
  const code = String(error?.code ?? '')
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return 'the file is in use or access was denied'
  }
  if (code === 'ENOENT') return 'the save file disappeared before it could be copied'
  if (code === 'ENOSPC') return 'the backup drive is full'
  if (code === 'ENAMETOOLONG') return 'the path is too long'
  return error instanceof Error ? error.message : String(error ?? 'the file could not be copied')
}

function isSameOrInside(candidate, parent) {
  const childPath = path.resolve(candidate).toLowerCase()
  const parentPath = path.resolve(parent).toLowerCase()
  if (childPath === parentPath) return true
  return childPath.startsWith(parentPath.endsWith(path.sep) ? parentPath : `${parentPath}${path.sep}`)
}

async function probeSaveBackupDestination(destination) {
  await ensureDirectory(destination)
  // Test the same thing a backup does: create a subfolder and write inside it.
  // Some drives allow folders at the root but not files directly in the root.
  const probeDir = path.join(
    destination,
    `.metro-write-test-${process.pid}-${Date.now().toString(36)}`,
  )
  try {
    await withFsRetry(() => fs.mkdir(probeDir, { recursive: false }))
    await withFsRetry(() => fs.writeFile(path.join(probeDir, 'probe.tmp'), 'ok', 'utf-8'), 3, 150)
  } finally {
    await fs.rm(probeDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
  }
}

const SAVE_LIKE_NAMES = new Set([
  'save', 'saves', 'saved', 'saved games', 'saved data', 'savedata', 'savegame',
  'savegames', 'savedgames', 'savefile', 'savefiles', 'saveslot', 'saveslots',
  'profile', 'profiles', 'player', 'players', 'slot', 'slots', 'progress', 'userdata',
])

function normalizeMatchText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function compactMatchText(value) {
  return normalizeMatchText(value).replace(/\s+/g, '')
}

const GENERIC_PATH_WORDS = new Set([
  'app', 'apps', 'bin', 'binaries', 'client', 'common', 'data', 'game', 'games',
  'launcher', 'local', 'locallow', 'programdata', 'programs', 'program files',
  'program files x86', 'roaming', 'shipping', 'steam', 'steamapps', 'userdata',
  'users', 'win32', 'win64', 'x64', 'x86',
])

const TITLE_NOISE_WORDS = new Set([
  'complete', 'collection', 'definitive', 'deluxe', 'director', 'directors', 'edition',
  'enhanced', 'game', 'gold', 'goty', 'i', 'ii', 'iii', 'iv', 'ix', 'legacy', 'of',
  'remaster', 'remastered', 'the', 'ultimate', 'v', 'vi', 'vii', 'viii', 'vr', 'x',
  'xi', 'xii', 'xiii', 'xiv', 'xv',
])

const ROMAN_NUMERALS = new Map([
  ['i', '1'], ['ii', '2'], ['iii', '3'], ['iv', '4'], ['v', '5'], ['vi', '6'],
  ['vii', '7'], ['viii', '8'], ['ix', '9'], ['x', '10'], ['xi', '11'],
  ['xii', '12'], ['xiii', '13'], ['xiv', '14'], ['xv', '15'],
])

// Build the set of folder names a game may use for its save data. Titles are
// often shortened to an acronym or an executable name (Stellar Blade -> SB),
// so matching only the full title misses a lot of Unreal Engine games.
function buildGameAliases(game) {
  const aliases = new Map()
  const add = (raw, weight = 1) => {
    const text = normalizeMatchText(raw)
    const compact = text.replace(/\s+/g, '')
    if (text.length < 2 || compact.length < 2 || GENERIC_PATH_WORDS.has(text)) return
    const existing = aliases.get(compact)
    if (!existing || existing.weight < weight) aliases.set(compact, { text, compact, weight })
  }

  const title = normalizeMatchText(game?.title)
  if (title) add(title, 3)

  const titleWords = title.split(' ').filter(Boolean)
  const coreWords = titleWords.filter((word) => !TITLE_NOISE_WORDS.has(word))
  if (coreWords.length > 0 && coreWords.join(' ') !== title) {
    add(coreWords.join(' '), 3)
    add(coreWords.join(''), 3)
  }
  for (const word of coreWords) {
    if (word.length >= 4) add(word, 1)
  }
  // Acronyms only use meaningful words. Possessives ("Baldur's") and trailing
  // numbers are handled separately so "Baldur's Gate 3" can match "BG3".
  const acronymWords = coreWords.filter(
    (word) => word !== 's' && word.length >= 2 && !/^\d+$/.test(word),
  )
  const numerals = titleWords.filter((word) => /^\d+$/.test(word))
  if (acronymWords.length >= 2) {
    const initials = acronymWords.map((word) => word[0]).join('')
    if (initials.length >= 2 && initials.length <= 6) add(initials, 2)
    if (numerals.length > 0) {
      const withNumerals = `${initials}${numerals.join('')}`
      if (withNumerals.length <= 8) add(withNumerals, 2)
    }
    const trailingWord = titleWords[titleWords.length - 1]
    const trailingNumber = ROMAN_NUMERALS.get(trailingWord)
    if (trailingNumber) {
      const withRoman = `${initials}${trailingWord}`
      if (withRoman.length <= 8) add(withRoman, 2)
      add(`${initials}${trailingNumber}`, 2)
    }
  }

  const exe = String(game?.executablePath ?? '')
  if (exe) {
    const base = path.basename(exe, path.extname(exe))
    const parts = normalizeMatchText(base.replace(/[-_.]+/g, ' ')).split(' ').filter(Boolean)
    for (const part of parts) {
      if (part.length >= 2 && !GENERIC_PATH_WORDS.has(part)) add(part, 1)
    }
    const compactBase = compactMatchText(base)
    if (compactBase.length >= 3 && !GENERIC_PATH_WORDS.has(compactBase)) add(compactBase, 2)

    let dir = path.dirname(exe)
    for (let level = 0; level < 3; level += 1) {
      const folder = path.basename(dir)
      if (folder) add(folder, 2)
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }

  return [...aliases.values()]
}

function folderMatchesGame(folderName, aliases) {
  const text = normalizeMatchText(folderName)
  if (!text) return false
  const compact = text.replace(/\s+/g, '')
  for (const alias of aliases) {
    if (text === alias.text || compact === alias.compact) return true
    if (alias.compact.length >= 4) {
      if (compact.includes(alias.compact)) return true
      if (compact.length >= 4 && alias.compact.includes(compact)) return true
    }
  }
  return false
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

async function directoryHasContent(targetPath, depth = 1, cache) {
  try {
    const stat = await fs.stat(targetPath)
    if (stat.isFile()) return stat.size > 0
    if (!stat.isDirectory()) return false
  } catch {
    return false
  }

  const entries = await readScanDir(targetPath, cache)
  for (const entry of entries) {
    if (entry.isFile()) return true
    if (entry.isDirectory() && depth > 0) {
      if (await directoryHasContent(path.join(targetPath, entry.name), depth - 1, cache)) return true
    }
  }
  return false
}

// A scan checks the same AppData folders for every game. Cache directory
// listings so large libraries do not re-read the same folders hundreds of times.
function createSaveScanCache() {
  return { dirs: new Map() }
}

async function readScanDir(targetPath, cache) {
  const key = targetPath.toLowerCase()
  if (cache && cache.dirs.has(key)) return cache.dirs.get(key)
  let entries = []
  try {
    entries = await fs.readdir(targetPath, { withFileTypes: true })
  } catch {
    entries = []
  }
  if (cache) cache.dirs.set(key, entries)
  return entries
}

async function collectSteamSaveCandidates(game, steamPath, steamUsers) {
  const results = []
  const appId = Number(game?.steamAppId)
  if (!Number.isInteger(appId) || appId <= 0 || !steamPath) return results

  for (const user of steamUsers) {
    const userDir = path.join(steamPath, 'userdata', String(user.id3))
    const remote = path.join(userDir, String(appId), 'remote')
    const appDir = path.join(userDir, String(appId))
    if (await directoryHasContent(remote, 2)) {
      results.push({
        gameId: game.id,
        gameTitle: game.title,
        path: remote,
        source: 'Steam userdata (remote)',
        exists: true,
      })
      continue
    }
    if (await directoryHasContent(appDir, 2)) {
      results.push({
        gameId: game.id,
        gameTitle: game.title,
        path: appDir,
        source: 'Steam userdata',
        exists: true,
      })
    }
  }
  return results
}

async function collectEmulatorSaveCandidates(game) {
  const results = []
  const appId = Number(game?.steamAppId)
  if (!Number.isInteger(appId) || appId <= 0) return results
  for (const root of emulatorRoots([])) {
    const candidate = path.join(root, String(appId))
    if (await directoryHasContent(candidate, 2)) {
      results.push({
        gameId: game.id,
        gameTitle: game.title,
        path: candidate,
        source: `Emulator saves (${path.basename(root)})`,
        exists: true,
      })
    }
  }
  return results
}

// Returns the actual save folders inside a game folder. Unreal Engine games
// keep saves in <Game>\Saved\SaveGames, so prefer that over copying config or
// logs from the parent Saved folder.
async function collectSaveContainersInside(folder, depth = 0, cache) {
  if (depth > 4) return []
  const entries = await readScanDir(folder, cache)

  const directories = entries.filter((entry) => entry.isDirectory())
  const preferred = []
  for (const entry of directories) {
    if (!SAVE_LIKE_NAMES.has(normalizeMatchText(entry.name))) continue
    const full = path.join(folder, entry.name)
    const nested = await collectSaveContainersInside(full, depth + 1, cache)
    if (nested.length > 0) {
      preferred.push(...nested)
    } else if (await directoryHasContent(full, 2, cache)) {
      preferred.push(full)
    }
  }
  if (preferred.length > 0) return preferred

  // Save folders are not always named like saves. Check a small number of
  // nested folders when a matching game folder has no obvious save folder.
  if (depth < 2 && directories.length <= 24) {
    for (const entry of directories) {
      const nested = await collectSaveContainersInside(path.join(folder, entry.name), depth + 1, cache)
      if (nested.length > 0) return nested
    }
  }
  return []
}

async function saveContainersForGameFolder(folder, cache) {
  if (!(await pathExists(folder))) return []
  const containers = await collectSaveContainersInside(folder, 0, cache)
  if (containers.length > 0) return containers
  return (await directoryHasContent(folder, 2, cache)) ? [folder] : []
}

async function collectInstallDirSaveCandidates(game, cache) {
  const results = []
  const exe = String(game?.executablePath ?? '')
  if (!exe) return results
  const driveRoot = path.parse(exe).root
  const seen = new Set()
  let base = path.dirname(exe)

  // Check the executable folder and a few parents. Unreal games often put the
  // executable in Binaries\Win64 while saves live in <Game>\Saved\SaveGames.
  for (let level = 0; level < 4; level += 1) {
    const relative = path.relative(driveRoot, base)
    const segments = relative ? relative.split(path.sep).filter(Boolean) : []
    if (segments.length >= 2) {
      const entries = await readScanDir(base, cache)
      for (const entry of entries) {
        if (!entry.isDirectory() || !SAVE_LIKE_NAMES.has(normalizeMatchText(entry.name))) continue
        const full = path.join(base, entry.name)
        for (const candidate of await saveContainersForGameFolder(full, cache)) {
          const key = candidate.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          results.push({
            gameId: game.id,
            gameTitle: game.title,
            path: candidate,
            source: 'Game folder',
            exists: true,
          })
        }
      }
    }
    const parent = path.dirname(base)
    if (parent === base) break
    base = parent
  }
  return results
}

async function collectNamedSaveCandidates(game, cache) {
  const results = []
  const aliases = buildGameAliases(game)
  if (aliases.length === 0) return results
  const localAppDataRoot = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const roamingAppDataRoot = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming')
  const roots = [
    { root: path.join(app.getPath('documents'), 'My Games'), source: 'Documents\\My Games' },
    { root: path.join(app.getPath('documents'), 'Saved Games'), source: 'Saved Games' },
    { root: path.join(process.env.USERPROFILE || app.getPath('home'), 'Saved Games'), source: 'Saved Games' },
    { root: app.getPath('documents'), source: 'Documents' },
    { root: path.join(localAppDataRoot, 'Low'), source: 'AppData\\LocalLow' },
    { root: localAppDataRoot, source: 'AppData\\Local' },
    { root: roamingAppDataRoot, source: 'AppData\\Roaming' },
    { root: process.env.PROGRAMDATA || 'C:\\ProgramData', source: 'ProgramData' },
  ]

  const seenRoots = new Set()
  const seenTargets = new Set()
  const addTargets = async (folder, source) => {
    for (const candidate of await saveContainersForGameFolder(folder, cache)) {
      const key = candidate.toLowerCase()
      if (seenTargets.has(key)) continue
      seenTargets.add(key)
      results.push({
        gameId: game.id,
        gameTitle: game.title,
        path: candidate,
        source,
        exists: true,
      })
    }
  }

  for (const item of roots) {
    const root = path.resolve(item.root)
    if (seenRoots.has(root.toLowerCase())) continue
    seenRoots.add(root.toLowerCase())
    const entries = await readScanDir(root, cache)

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const full = path.join(root, entry.name)
      if (folderMatchesGame(entry.name, aliases)) {
        await addTargets(full, item.source)
        continue
      }

      // Publisher-style layouts put the game one level deeper, such as
      // AppData\Local\Warner Bros. Interactive Entertainment\LEGO Batman\...
      const children = await readScanDir(full, cache)
      for (const child of children) {
        if (!child.isDirectory() || !folderMatchesGame(child.name, aliases)) continue
        await addTargets(path.join(full, child.name), item.source)
      }
    }
  }
  return results
}

function dedupeTargets(targets) {
  const seen = new Set()
  const out = []
  for (const target of targets) {
    const key = `${target.gameId}|${path.resolve(target.path).toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(target)
  }
  return out
}

async function scanSaveBackupTargets(profileId, gameId) {
  const state = await getProfileState()
  const profile = state.profiles.find((entry) => entry.id === profileId) || state.profiles.find((entry) => entry.id === state.activeId) || state.profiles[0]
  if (!profile) throw new Error('No profile is available.')
  const library = await readLibraryFile(profile.id)
  const games = gameId ? library.filter((game) => game && game.id === gameId) : library
  const steamPath = await findSteamPath()
  const steamUsers = steamPath ? await findSteamUsers(steamPath) : []
  const cache = createSaveScanCache()

  const targets = []
  for (const game of games) {
    if (!game || !game.id || !game.title) continue
    const found = []

    const knownAppId = Number(game.steamAppId)
    const hasKnownAppId = Number.isInteger(knownAppId) && knownAppId > 0
    if (hasKnownAppId) {
      const linked = { ...game, steamAppId: knownAppId }
      found.push(...(await collectSteamSaveCandidates(linked, steamPath, steamUsers)))
      found.push(...(await collectEmulatorSaveCandidates(linked)))
    }

    found.push(...(await collectInstallDirSaveCandidates(game, cache)))
    found.push(...(await collectNamedSaveCandidates(game, cache)))

    // Resolving a Steam app id needs a network request, so only do it for
    // games that have no other save location to avoid slowing down scans.
    if (found.length === 0 && !hasKnownAppId) {
      const appId = await resolveSteamAppId(game)
      if (appId) {
        const linked = { ...game, steamAppId: appId }
        found.push(...(await collectSteamSaveCandidates(linked, steamPath, steamUsers)))
        found.push(...(await collectEmulatorSaveCandidates(linked)))
      }
    }

    targets.push(...found)
  }

  const deduped = dedupeTargets(targets)
  const enriched = []
  for (const target of deduped) {
    let sizeBytes = 0
    try {
      const stat = await fs.stat(target.path)
      if (stat.isFile()) sizeBytes = stat.size
      else sizeBytes = await estimateDirectorySize(target.path, 0, 2)
    } catch {
      /* ignore */
    }
    enriched.push({ ...target, sizeBytes })
  }

  return {
    profileId: profile.id,
    profileName: profile.name,
    gamesScanned: games.filter((game) => game && game.id && game.title).length,
    targets: enriched.sort((a, b) => a.gameTitle.localeCompare(b.gameTitle) || a.path.localeCompare(b.path)),
  }
}

async function estimateDirectorySize(targetPath, depth, maxDepth) {
  if (depth > maxDepth) return 0
  let total = 0
  let entries = []
  try {
    entries = await fs.readdir(targetPath, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = path.join(targetPath, entry.name)
    try {
      if (entry.isFile()) total += (await fs.stat(full)).size
      else if (entry.isDirectory()) total += await estimateDirectorySize(full, depth + 1, maxDepth)
    } catch {
      /* ignore */
    }
    if (total > 1024 * 1024 * 1024) return total // cap estimation work
  }
  return total
}

function safeName(value) {
  const clean = String(value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return clean || 'item'
}

async function copySaveFile(source, destination) {
  await withFsRetry(async () => {
    await fs.mkdir(path.dirname(destination), { recursive: true })
    await fs.copyFile(source, destination)
  })
}

// Copies a save folder file by file. A single locked file (Windows, a game,
// Steam Cloud, or antivirus can still hold a handle) must not abort the whole
// backup, so unreadable entries are collected and reported instead of thrown.
async function copySaveDirectory(source, destination) {
  const skipped = []
  let copied = 0

  const walk = async (from, to, depth = 0) => {
    if (depth > 32) {
      skipped.push({ path: from, reason: 'folder is nested too deeply' })
      return
    }
    await withFsRetry(() => fs.mkdir(to, { recursive: true }))
    let entries = []
    try {
      entries = await fs.readdir(from, { withFileTypes: true })
    } catch (error) {
      skipped.push({ path: from, reason: describeSkippedFile(error) })
      return
    }

    for (const entry of entries) {
      const childSource = path.join(from, entry.name)
      const childDestination = path.join(to, entry.name)
      if (entry.isSymbolicLink()) {
        skipped.push({ path: childSource, reason: 'symbolic links are not backed up' })
        continue
      }
      if (entry.isDirectory()) {
        await walk(childSource, childDestination, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      try {
        await copySaveFile(childSource, childDestination)
        copied += 1
      } catch (error) {
        skipped.push({ path: childSource, reason: describeSkippedFile(error) })
      }
    }
  }

  await walk(source, destination)
  return { copied, skipped }
}

async function copyTargetToBackup(target, gameRoot) {
  const source = target.path
  const stat = await withFsRetry(() => fs.stat(source))
  const baseName = safeName(path.basename(source))
  const destination = path.join(gameRoot, baseName)
  let finalDest = destination
  let counter = 2
  while (await pathExists(finalDest)) {
    finalDest = path.join(gameRoot, `${baseName} (${counter})`)
    counter += 1
  }
  if (stat.isDirectory()) {
    const { copied, skipped } = await copySaveDirectory(source, finalDest)
    if (copied === 0 && skipped.length > 0) {
      await fs.rm(finalDest, { recursive: true, force: true }).catch(() => {})
      throw new Error(`could not copy any files (${skipped[0].reason})`)
    }
    return { source, destination: finalDest, skipped }
  }
  await copySaveFile(source, finalDest)
  return { source, destination: finalDest, skipped: [] }
}

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
}

async function runSaveBackup(input, options = {}) {
  const state = await getProfileState()
  const profileId = String(input?.profileId || state.activeId)
  const profile = state.profiles.find((entry) => entry.id === profileId)
  if (!profile) return { ok: false, error: 'Selected profile was not found.' }

  const destination = String(input?.destination ?? '').trim()
  if (!destination) return { ok: false, error: 'Choose a backup destination first.' }
  if (isCDrivePath(destination)) return { ok: false, error: 'Choose a backup folder on a drive other than C:.' }

  const scan = await scanSaveBackupTargets(profile.id, options.gameId)
  if (scan.targets.length === 0) {
    return {
      ok: false,
      error: options.gameId
        ? `No save locations were found for "${options.gameTitle || scan.targets[0]?.gameTitle || 'this game'}".`
        : `No save locations were found for games in "${profile.name}".`,
      profileId: profile.id,
      profileName: profile.name,
      gameId: options.gameId,
      gameTitle: options.gameTitle,
      gamesScanned: scan.gamesScanned,
    }
  }

  // Copying a save folder into itself would recurse forever and fail with
  // confusing access errors, so keep the destination outside every save path.
  if (scan.targets.some((target) => isSameOrInside(destination, target.path))) {
    return {
      ok: false,
      error: 'Choose a backup folder that is not inside a game save folder.',
      profileId: profile.id,
      profileName: profile.name,
      gameId: options.gameId,
      gameTitle: options.gameTitle,
      gamesScanned: scan.gamesScanned,
    }
  }

  try {
    await probeSaveBackupDestination(destination)
  } catch (error) {
    return {
      ok: false,
      error: describeSaveBackupError(error, destination),
      profileId: profile.id,
      profileName: profile.name,
      gameId: options.gameId,
      gameTitle: options.gameTitle,
      gamesScanned: scan.gamesScanned,
    }
  }

  const stamp = formatStamp()
  const gameLabel = options.gameId
    ? safeName(options.gameTitle || scan.targets[0]?.gameTitle || 'Game')
    : ''
  const backupName = gameLabel
    ? `Metro Backup - ${safeName(profile.name)} - ${gameLabel} - ${stamp}`
    : `Metro Backup - ${safeName(profile.name)} - ${stamp}`
  const staging = path.join(
    destination,
    `${backupName}.${Math.random().toString(36).slice(2, 8)}.partial`,
  )

  try {
    await withFsRetry(() => fs.mkdir(staging, { recursive: true }))

    const manifest = []
    let locationsBackedUp = 0
    let bytesCopied = 0
    let skippedFiles = 0
    const gamesBackedUp = new Set()
    const backedUpGames = new Map()

    for (const target of scan.targets) {
      try {
        const gameRoot = path.join(staging, safeName(target.gameTitle))
        await withFsRetry(() => fs.mkdir(gameRoot, { recursive: true }))
        const copied = await copyTargetToBackup(target, gameRoot)
        locationsBackedUp += 1
        skippedFiles += copied.skipped.length
        gamesBackedUp.add(target.gameId)
        backedUpGames.set(target.gameId, target.gameTitle)
        try {
          const stat = await fs.stat(target.path)
          bytesCopied += stat.isFile() ? stat.size : (target.sizeBytes || 0)
        } catch {
          bytesCopied += target.sizeBytes || 0
        }
        manifest.push({
          game: target.gameTitle,
          source: target.source,
          originalPath: copied.source,
          backedUpPath: path.relative(staging, copied.destination),
          skipped: copied.skipped,
        })
      } catch (error) {
        manifest.push({
          game: target.gameTitle,
          source: target.source,
          originalPath: target.path,
          error: describeTargetBackupError(error),
        })
      }
    }

    if (locationsBackedUp === 0) {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
      const firstError = manifest.find((entry) => entry.error)?.error
      return {
        ok: false,
        error: firstError
          ? `Could not copy any save files — ${firstError}.`
          : 'No save locations could be copied.',
        profileId: profile.id,
        profileName: profile.name,
        gameId: options.gameId,
        gameTitle: options.gameTitle,
        destination,
        gamesScanned: scan.gamesScanned,
      }
    }

    const manifestText = [
      'Metro Save Backup',
      `Profile: ${profile.name}`,
      ...(options.gameId ? [`Trigger: game exit`] : []),
      `Created: ${new Date().toISOString()}`,
      `Games scanned: ${scan.gamesScanned}`,
      `Locations backed up: ${locationsBackedUp}`,
      ...(skippedFiles > 0 ? [`Files skipped: ${skippedFiles}`] : []),
      '',
      ...manifest.map((entry) => [
        `Game: ${entry.game}`,
        `Source: ${entry.source}`,
        `Original: ${entry.originalPath}`,
        entry.backedUpPath ? `Backup: ${entry.backedUpPath}` : null,
        entry.error ? `Error: ${entry.error}` : null,
        ...(entry.skipped ?? []).map((file) => `Skipped: ${file.path} (${file.reason})`),
        '',
      ].filter(Boolean).join('\n')),
    ].join('\n')
    await fs.writeFile(path.join(staging, 'manifest.txt'), manifestText, 'utf-8')

    let backupPath = path.join(destination, backupName)
    let suffix = 2
    while (await pathExists(backupPath)) {
      backupPath = path.join(destination, `${backupName} (${suffix})`)
      suffix += 1
    }
    try {
      await withFsRetry(() => fs.rename(staging, backupPath))
    } catch {
      await fs.cp(staging, backupPath, { recursive: true, force: true })
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    }

    const result = {
      ok: true,
      error: undefined,
      profileId: profile.id,
      profileName: profile.name,
      gameId: options.gameId,
      gameTitle: options.gameTitle,
      destination,
      backupPath,
      gamesBackedUp: gamesBackedUp.size,
      backedUpGames: [...backedUpGames.entries()].map(([id, title]) => ({ gameId: id, gameTitle: title })),
      locationsBackedUp,
      skippedFiles,
      bytesCopied,
      createdAt: new Date().toISOString(),
    }

    const values = await readSaveBackupSettingsMap()
    values.set('Destination', destination)
    values.set('ProfileId', profile.id)
    values.set('LastBackupResult', JSON.stringify(result))
    await fs.mkdir(saveBackupDir, { recursive: true })
    const text = `${[...values.entries()].map(([key, value]) => `${key}=${value}`).join('\r\n')}\r\n`
    await fs.writeFile(saveBackupSettingsPath, text, 'utf-8')

    return result
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    return {
      ok: false,
      error: describeSaveBackupError(error, destination),
      profileId: profile.id,
      profileName: profile.name,
      gameId: options.gameId,
      gameTitle: options.gameTitle,
      destination,
      gamesScanned: scan.gamesScanned,
    }
  }
}

function gameBackupStatusKey(profileId, gameId) {
  return `${profileId}:${gameId}`
}

function gameBackupStatusesSnapshot() {
  return [...gameBackupStatuses.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

function broadcastGameBackupStatuses() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    mainWindow.webContents.send('game:backup-status-changed', gameBackupStatusesSnapshot())
  } catch {
    /* window is closing */
  }
}

async function loadGameBackupStatuses() {
  if (gameBackupStatusesLoaded) return
  gameBackupStatusesLoaded = true
  try {
    const parsed = JSON.parse(await fs.readFile(gameBackupStatusPath, 'utf-8'))
    if (!Array.isArray(parsed)) return
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const profileId = String(entry.profileId || '')
      const gameId = String(entry.gameId || '')
      const status = String(entry.status || '')
      if (!profileId || !gameId) continue
      if (!['running', 'ok', 'error', 'skipped'].includes(status)) continue
      gameBackupStatuses.set(gameBackupStatusKey(profileId, gameId), {
        profileId,
        gameId,
        gameTitle: entry.gameTitle ? String(entry.gameTitle) : undefined,
        status,
        at: String(entry.at || new Date().toISOString()),
        backupPath: entry.backupPath ? String(entry.backupPath) : undefined,
        locationsBackedUp: Number.isFinite(entry.locationsBackedUp) ? entry.locationsBackedUp : undefined,
        gamesBackedUp: Number.isFinite(entry.gamesBackedUp) ? entry.gamesBackedUp : undefined,
        message: entry.message ? String(entry.message) : undefined,
      })
    }
  } catch {
    /* no saved statuses yet */
  }
}

async function persistGameBackupStatuses() {
  try {
    const entries = gameBackupStatusesSnapshot().slice(0, 200)
    await fs.mkdir(saveBackupDir, { recursive: true })
    await fs.writeFile(gameBackupStatusPath, JSON.stringify(entries, null, 2), 'utf-8')
  } catch {
    /* status persistence is best effort */
  }
}

async function setGameBackupStatuses(statuses) {
  if (!Array.isArray(statuses) || statuses.length === 0) return
  await loadGameBackupStatuses()
  for (const status of statuses) {
    gameBackupStatuses.set(gameBackupStatusKey(status.profileId, status.gameId), {
      ...status,
      at: status.at || new Date().toISOString(),
    })
  }
  await persistGameBackupStatuses()
  broadcastGameBackupStatuses()
}

async function setGameBackupStatus(status) {
  await setGameBackupStatuses([status])
}

async function clearGameBackupStatus(profileId, gameId) {
  await loadGameBackupStatuses()
  if (!gameBackupStatuses.delete(gameBackupStatusKey(profileId, gameId))) return
  await persistGameBackupStatuses()
  broadcastGameBackupStatuses()
}

async function runGameExitSaveBackup(profileId, gameId, gameTitle) {
  let targetProfileId = profileId
  let destination = ''
  try {
    const values = await readSaveBackupSettingsMap()
    destination = String(values.get('Destination') || '').trim()
    if (!destination || isCDrivePath(destination)) {
      await clearGameBackupStatus(profileId, gameId)
      return
    }

    const state = await getProfileState()
    targetProfileId = state.profiles.some((profile) => profile.id === profileId)
      ? profileId
      : state.activeId

    await setGameBackupStatus({
      profileId: targetProfileId,
      gameId,
      gameTitle,
      status: 'running',
      at: new Date().toISOString(),
      message: 'Backing up saves…',
    })

    const result = await runSaveBackup(
      { destination, profileId: targetProfileId },
      { gameId, gameTitle, auto: true },
    )

    if (result.ok) {
      await setGameBackupStatus({
        profileId: targetProfileId,
        gameId,
        gameTitle,
        status: 'ok',
        at: result.createdAt || new Date().toISOString(),
        backupPath: result.backupPath,
        locationsBackedUp: result.locationsBackedUp,
        gamesBackedUp: result.gamesBackedUp,
        message: `${result.locationsBackedUp ?? 0} save location${
          result.locationsBackedUp === 1 ? '' : 's'
        } backed up${
          result.skippedFiles ? ` (${result.skippedFiles} file${result.skippedFiles === 1 ? '' : 's'} skipped)` : ''
        }`,
      })
    } else if (/No save locations/i.test(result.error || '')) {
      await setGameBackupStatus({
        profileId: targetProfileId,
        gameId,
        gameTitle,
        status: 'skipped',
        at: new Date().toISOString(),
        message: result.error || 'No save locations were found.',
      })
    } else {
      await setGameBackupStatus({
        profileId: targetProfileId,
        gameId,
        gameTitle,
        status: 'error',
        at: new Date().toISOString(),
        message: result.error || 'Save backup failed.',
      })
    }
  } catch (error) {
    try {
      await setGameBackupStatus({
        profileId: targetProfileId,
        gameId,
        gameTitle,
        status: 'error',
        at: new Date().toISOString(),
        message: describeSaveBackupError(error, destination),
      })
    } catch {
      /* Automatic backups never interrupt the launcher. */
    }
  }
}

async function getSaveBackupSettings() {
  const state = await getProfileState()
  const values = await readSaveBackupSettingsMap()
  const destination = values.get('Destination') || ''

  let backupCount = 0
  let lastBackupAt = null
  if (destination) {
    try {
      const entries = await fs.readdir(destination, { withFileTypes: true })
      for (const entry of entries) {
        if (!/^(Backup_|SaveState 2\.0 x Volt3d_Backup_|(?:Metro|Sail) Backup - )/i.test(entry.name)) continue
        backupCount += 1
        try {
          const stats = await fs.stat(path.join(destination, entry.name))
          const timestamp = stats.mtime.toISOString()
          if (!lastBackupAt || timestamp > lastBackupAt) lastBackupAt = timestamp
        } catch {
          /* ignore unreadable entries */
        }
      }
    } catch {
      /* destination missing or unreadable */
    }
  }

  let lastResult = null
  try {
    const raw = values.get('LastBackupResult')
    if (raw) lastResult = JSON.parse(raw)
  } catch {
    lastResult = null
  }

  const profileId = state.profiles.some((p) => p.id === values.get('ProfileId'))
    ? values.get('ProfileId')
    : state.activeId

  return {
    destination,
    settingsPath: saveBackupSettingsPath,
    backupCount,
    lastBackupAt,
    profileId,
    lastResult,
  }
}

async function getProfileState() {
  if (profilesCache) return profilesCache

  const stored = await readJsonFile(profilesPath, null)
  if (stored && Array.isArray(stored.profiles) && stored.profiles.length > 0 && stored.activeId) {
    profilesCache = stored
    return stored
  }

  // First run: migrate any v1 library into a default profile.
  const profile = {
    id: makeId(),
    name: 'Default',
    color: PROFILE_COLORS[0],
    createdAt: new Date().toISOString(),
  }
  const state = { profiles: [profile], activeId: profile.id }
  const legacy = await readJsonFile(legacyLibraryPath, [])

  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(profilesPath, JSON.stringify(state, null, 2), 'utf-8')
  if (Array.isArray(legacy) && legacy.length > 0) {
    await fs.writeFile(libraryPathFor(profile.id), JSON.stringify(legacy, null, 2), 'utf-8')
  }

  profilesCache = state
  return state
}

async function writeProfileState(state) {
  profilesCache = state
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(profilesPath, JSON.stringify(state, null, 2), 'utf-8')
  return state
}

const AUTO_MILESTONES = [
  {
    key: 'one-hour',
    name: 'One Hour In',
    description: 'Play this game for 1 hour.',
    test: (game) => (game.totalPlaySeconds ?? 0) >= 3600,
  },
  {
    key: 'five-hours',
    name: 'Deep Explorer',
    description: 'Play this game for 5 hours.',
    test: (game) => (game.totalPlaySeconds ?? 0) >= 18000,
  },
  {
    key: 'ten-hours',
    name: 'Seasoned Captain',
    description: 'Play this game for 10 hours.',
    test: (game) => (game.totalPlaySeconds ?? 0) >= 36000,
  },
  {
    key: 'favorite',
    name: 'Favorite Find',
    description: 'Add this game to your favorites.',
    test: (game) => game.favorite === true,
  },
]

const AUTO_KEYS = new Set(AUTO_MILESTONES.map((milestone) => milestone.key))

function withAutoAchievements(game) {
  const achievements = (Array.isArray(game.achievements) ? game.achievements : []).filter(
    (achievement) => !achievement.auto || AUTO_KEYS.has(achievement.autoKey || ''),
  )

  // Once real achievements are linked, local play milestones are replaced.
  if (game.achievementSource || game.steamLinked) {
    return { ...game, achievements: achievements.filter((achievement) => !achievement.auto) }
  }

  for (const milestone of AUTO_MILESTONES) {
    let entry = achievements.find((achievement) => achievement.autoKey === milestone.key)
    if (!entry) {
      achievements.push({
        id: makeId(),
        name: milestone.name,
        description: milestone.description,
        auto: true,
        autoKey: milestone.key,
      })
      entry = achievements[achievements.length - 1]
    }

    if (!entry.unlockedAt && milestone.test(game)) {
      const index = achievements.findIndex((achievement) => achievement.autoKey === milestone.key)
      achievements[index] = { ...entry, unlockedAt: game.lastPlayed || new Date().toISOString() }
    }
  }

  return { ...game, achievements }
}

async function ensureAutoAchievements(profileId) {
  const games = await readLibraryFile(profileId)
  const next = games.map(withAutoAchievements)
  if (JSON.stringify(next) !== JSON.stringify(games)) {
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(profileId), JSON.stringify(next, null, 2), 'utf-8')
  }
  return next
}

function emitAchievementUnlocks(events) {
  // Only the active profile should raise an on-screen popup; background
  // profiles still get their library updated silently.
  const activeEvents = events.filter((event) => event.active !== false)

  if (activeEvents.length > 4) {
    // A first sync after an update can unlock a whole list at once. Collapse
    // that into one summary instead of a stack of dozens of popups.
    const titles = new Set(activeEvents.map((event) => event.gameTitle))
    showAchievementToast({
      summary: true,
      count: activeEvents.length,
      gameTitle: titles.size === 1 ? activeEvents[0].gameTitle : 'Your library',
      coverUrl: titles.size === 1 ? activeEvents[0].coverUrl : '',
    })
  } else {
    for (const event of activeEvents) showAchievementToast(event)
  }

  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      for (const event of events) window.webContents.send('achievement:unlocked', event)
    }
  }
}

// ---------------------------------------------------- ReComp 16:9 key art
// ReComp entries get their 16:9 key art from the original game's store listing
// (PlayStation Store, Microsoft Store, Steam, Epic or GOG), found through the
// store ids in the recomp.party games data. The artwork URL is stored on the
// library entry as wideArtUrl, which MetroX uses for tiles, backgrounds and the
// launch splash. Looked-up results (including misses) are cached with
// wideArtCheckedAt so the store pages are not hit repeatedly.
async function resolveRecompStores(game) {
  if (game?.recomp?.stores && typeof game.recomp.stores === 'object') {
    const keys = Object.keys(game.recomp.stores)
    if (keys.length > 0) return game.recomp.stores
  }
  const repo = String(game?.recomp?.repo || '').trim().toLowerCase()
  const projectId = String(game?.recomp?.projectId || '').trim().toLowerCase()
  if (!repo && !projectId) return undefined
  try {
    const catalog = await recompCatalog.getCatalog()
    const project = (catalog.projects || []).find(
      (item) =>
        String(item.repo || '').toLowerCase() === repo ||
        (projectId && String(item.id || '').toLowerCase() === projectId),
    )
    if (project?.stores && typeof project.stores === 'object') return project.stores
  } catch {
    /* catalog unavailable: fall back to title searches */
  }
  return undefined
}

async function ensureRecompWideArt(profileId, gameId, options = {}) {
  const state = await getProfileState()
  const id = profileId || state.activeId
  if (!id || !gameId) return { ok: false, error: 'No game was selected.' }
  const games = await readLibraryFile(id)
  const game = games.find((item) => item.id === gameId)
  if (!game || game.category !== 'recomp' || !game.recomp) {
    return { ok: false, error: 'That library entry is not a ReComp.' }
  }
  const checkedAt = Date.parse(game.wideArtCheckedAt || '') || 0
  const fresh = checkedAt > 0 && Date.now() - checkedAt < 6 * 60 * 60 * 1000
  if (!options.force && fresh) {
    return { ok: true, wideArtUrl: game.wideArtUrl || '', unchanged: true }
  }
  let art = null
  let stores
  try {
    stores = await resolveRecompStores(game)
    const title = String(game.recomp.title || game.title || '').trim()
    art = await fetchRecompWideArt({ title, stores })
  } catch {
    art = null
  }
  return withLibraryLock(async () => {
    const current = await readLibraryFile(id)
    const target = current.find((item) => item.id === gameId)
    if (!target || target.category !== 'recomp') {
      return { ok: false, error: 'That library entry is no longer a ReComp.' }
    }
    const now = new Date().toISOString()
    const updated = {
      ...target,
      ...(art?.wideArtUrl ? { wideArtUrl: art.wideArtUrl, wideArtSource: art.source || undefined } : {}),
      wideArtCheckedAt: now,
      ...(stores && !target.recomp?.stores
        ? { recomp: { ...(target.recomp || {}), stores } }
        : {}),
    }
    const next = current.map((item) => (item.id === gameId ? updated : item))
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(id), JSON.stringify(next, null, 2), 'utf-8')
    notifyLibraryChanged(id)
    return { ok: true, wideArtUrl: updated.wideArtUrl || '', source: art?.source }
  })
}

let wideArtBackfillRunning = false
async function ensureRecompWideArtBackfill() {
  if (wideArtBackfillRunning) return
  wideArtBackfillRunning = true
  try {
    const state = await getProfileState().catch(() => null)
    if (!state?.activeId) return
    const games = await readLibraryFile(state.activeId)
    const now = Date.now()
    const retryAfterMs = 7 * 24 * 60 * 60 * 1000
    const candidates = games.filter((game) => {
      if (game.category !== 'recomp' || !game.recomp) return false
      if (game.wideArtUrl) return false
      const checkedAt = Date.parse(game.wideArtCheckedAt || '') || 0
      return checkedAt === 0 || now - checkedAt > retryAfterMs
    })
    // New / not yet checked ReComp entries get their 16:9 key art in the
    // background (one pass per watcher tick, sequential to stay polite).
    for (const game of candidates) {
      try {
        await ensureRecompWideArt(state.activeId, game.id)
      } catch {
        /* best effort */
      }
    }
  } finally {
    wideArtBackfillRunning = false
  }
}

// A Metro achievement unlock reported by the game (SDK pipe), a native achievement
// message or a watched trophy log. Stored in the library and shown with the other
// achievement popups.
async function recordRecompAchievementUnlock(payload) {
  if (!payload || !payload.profileId || !payload.gameId || !payload.achievementKey) {
    return { alreadyUnlocked: true }
  }
  const run = async () => {
    const games = await readLibraryFile(payload.profileId)
    const game = games.find((item) => item.id === payload.gameId)
    if (!game) return { alreadyUnlocked: true }
    const list = Array.isArray(game.achievements) ? game.achievements : []
    const index = list.findIndex(
      (achievement) =>
        (achievement.source === 'metro' || achievement.source === 'recompachievements') &&
        achievement.apiName === payload.achievementKey,
    )
    if (index < 0) return { alreadyUnlocked: true }
    const existing = list[index]
    if (existing.unlockedAt) return { alreadyUnlocked: true }
    const unlockedAt = payload.unlockedAt || new Date().toISOString()
    const next = games.map((item) =>
      item.id === game.id
        ? {
            ...item,
            achievements: list.map((achievement, position) =>
              position === index ? { ...achievement, unlockedAt } : achievement,
            ),
          }
        : item,
    )
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(payload.profileId), JSON.stringify(next, null, 2), 'utf-8')
    notifyLibraryChanged(payload.profileId)
    if (!payload.earlier) {
      const state = await getProfileState().catch(() => null)
      const active = state?.activeId ? state.activeId === payload.profileId : true
      emitAchievementUnlocks([
        {
          profileId: payload.profileId,
          active,
          gameTitle: game.title,
          name: existing.name || payload.name || `Achievement ${payload.achievementId}`,
          description: existing.description || payload.description || '',
          coverUrl: game.coverUrl,
          unlockedAt,
        },
      ])
    }
    return { alreadyUnlocked: false }
  }
  return withLibraryLock(run).catch(() => ({ alreadyUnlocked: true }))
}

// Native achievement names/descriptions reported by the game runtime (native_list,
// e.g. ReXGlue Xbox 360 builds). Stored as Metro achievements so they show up as
// unlockable achievements in the library even without a Metro list for the game.
async function recordMetroNativeAchievements(payload) {
  if (!payload || !payload.profileId || !payload.gameId || !Array.isArray(payload.entries)) return
  const entries = payload.entries.filter(
    (entry) => entry && Number.isInteger(entry.nativeId) && entry.nativeId >= 0,
  )
  if (entries.length === 0) return
  const run = async () => {
    const games = await readLibraryFile(payload.profileId)
    const game = games.find((item) => item.id === payload.gameId)
    if (!game) return
    const previousList = Array.isArray(game.achievements) ? game.achievements : []
    const previousDynamic = new Map()
    const others = []
    for (const achievement of previousList) {
      const isMetro =
        achievement.source === 'metro' || achievement.source === 'recompachievements'
      if (isMetro && achievement.nativeId != null) {
        previousDynamic.set(Number(achievement.nativeId), achievement)
      } else {
        others.push(achievement)
      }
    }
    const dynamicList = entries.map((entry) => {
      const old = previousDynamic.get(entry.nativeId)
      return {
        id: old?.id || `metro-native-${entry.nativeId}`,
        apiName: `metro:native:${entry.nativeId}`,
        nativeId: entry.nativeId,
        name: entry.name || old?.name || `Achievement ${entry.nativeId}`,
        ...(entry.description
          ? { description: entry.description }
          : old?.description
            ? { description: old.description }
            : {}),
        ...(entry.points > 0 ? { points: entry.points } : {}),
        ...(old?.unlockedAt ? { unlockedAt: old.unlockedAt } : {}),
        source: 'metro',
      }
    })
    const previousLink = game.recompAchievements
    const link =
      previousLink && previousLink.detectedBy !== 'native'
        ? previousLink
        : {
            listId: payload.listId || 'native',
            name: payload.listName || 'Xbox achievements',
            total: dynamicList.length,
            points: dynamicList.reduce((sum, achievement) => sum + (achievement.points || 0), 0),
            detectedBy: 'native',
            linkedAt: previousLink?.linkedAt || new Date().toISOString(),
          }
    const updated = withAutoAchievements({
      ...game,
      achievementSource: 'metro',
      recompAchievements: link,
      achievements: [...others, ...dynamicList],
    })
    if (JSON.stringify(updated) === JSON.stringify(game)) return
    const next = games.map((item) => (item.id === game.id ? updated : item))
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(payload.profileId), JSON.stringify(next, null, 2), 'utf-8')
    notifyLibraryChanged(payload.profileId)
  }
  return withLibraryLock(run).catch(() => {})
}

function showAchievementToast(event) {
  if (!event) return
  achievementToastQueue.push(event)
  drainAchievementToastQueue()
}

async function drainAchievementToastQueue() {
  if (achievementToastActive) return
  const next = achievementToastQueue.shift()
  if (!next) return

  achievementToastActive = true
  try {
    await presentAchievementToast(next)
  } catch (error) {
    console.warn('Achievement popup unavailable:', error instanceof Error ? error.message : error)
  } finally {
    achievementToastActive = false
    if (achievementToastQueue.length > 0) {
      setTimeout(() => drainAchievementToastQueue(), 480)
    }
  }
}

function presentAchievementToast(event) {
  return new Promise((resolve) => {
    let settled = false

    const finish = () => {
      if (settled) return
      settled = true
      if (achievementToastTimer) {
        clearTimeout(achievementToastTimer)
        achievementToastTimer = null
      }
      resolve()
    }

    try {
      const toastUrl = pathToFileURL(path.join(__dirname, 'achievement-toast.html'))
      // Show on whichever monitor the player is using (cursor as the proxy).
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const { workArea } = display
      const width = 404
      const height = 118
      const margin = 16
      const launchVisible =
        launchToast && !launchToast.isDestroyed() && launchToast.isVisible()
      const stackOffset = launchVisible ? 104 : 0

      const toast = createToastWindow({
        width,
        height,
        x: Math.round(workArea.x + workArea.width - width - margin),
        y: Math.round(workArea.y + workArea.height - height - margin - stackOffset),
        url: toastUrl.href,
      })

      achievementToast = toast

      toast.webContents.once('did-finish-load', () => {
        if (toast.isDestroyed()) return
        const safeCover =
          typeof event.coverUrl === 'string' && /^(data:image\/|https?:\/\/)/i.test(event.coverUrl)
            ? event.coverUrl
            : ''
        const payload = JSON.stringify({
          summary: Boolean(event.summary),
          count: Number(event.count) || 1,
          name: String(event.name || 'Achievement unlocked'),
          gameTitle: String(event.gameTitle || 'Your game'),
          description: String(event.description || ''),
          coverUrl: safeCover,
        })
        toast.webContents.executeJavaScript(`window.showAchievement(${payload})`).catch(() => {})
      })

      const life = event.summary ? ACHIEVEMENT_SUMMARY_TOAST_MS : ACHIEVEMENT_TOAST_MS
      achievementToastTimer = setTimeout(() => {
        achievementToastTimer = null
        if (!toast.isDestroyed()) toast.close()
      }, life + 250)

      toast.on('closed', () => {
        if (achievementToast === toast) achievementToast = null
        finish()
      })
    } catch (error) {
      console.warn('Achievement popup unavailable:', error instanceof Error ? error.message : error)
      finish()
    }
  })
}

async function achievementSearchDirs() {
  const state = await getProfileState()
  const dirs = []

  for (const profile of state.profiles) {
    const games = await readLibraryFile(profile.id)
    for (const game of games) {
      if (typeof game?.executablePath === 'string') dirs.push(path.dirname(game.executablePath))
    }
  }

  return [...new Set(dirs)]
}

async function resolveSteamAppId(game) {
  const existing = Number(game.steamAppId)
  if (Number.isInteger(existing) && existing > 0) return existing

  const title = String(game.title ?? '').trim()
  if (!title) return null

  const key = title.toLowerCase()
  const cached = steamLookupCache.get(key)
  if (cached) {
    const ttl = cached.appId ? STEAM_LOOKUP_SUCCESS_TTL_MS : STEAM_LOOKUP_FAILURE_TTL_MS
    if (Date.now() - cached.at < ttl) return cached.appId
  }

  const match = await lookupSteamGame(title)
  const appId = Number(match.appId)
  const resolved = Number.isInteger(appId) && appId > 0 ? appId : null
  steamLookupCache.set(key, { at: Date.now(), appId: resolved })
  return resolved
}

async function syncAchievements(profileId, gameId, options = {}) {
  const state = await getProfileState()
  const profiles = profileId ? state.profiles.filter((profile) => profile.id === profileId) : state.profiles
  const libraries = new Map()

  // Read each profile's library once. The game folders double as search
  // locations for emulator saves, and the sync needs the same games below.
  for (const profile of state.profiles) {
    libraries.set(profile.id, await readLibraryFile(profile.id))
  }

  const customDirs = [
    ...new Set(
      [...libraries.values()]
        .flat()
        .map((game) => (typeof game?.executablePath === 'string' ? path.dirname(game.executablePath) : ''))
        .filter(Boolean),
    ),
  ]

  const errors = []
  let synced = 0
  let unlocked = 0
  let unchanged = 0

  for (const profile of profiles) {
    const games = libraries.get(profile.id) ?? []
    const targets = games.filter((game) => !gameId || game.id === gameId)
    if (targets.length === 0) continue

    let changed = false
    const unlockEvents = []

    for (const game of targets) {
      // ReComps are not Steam games. When RetroAchievements sync is enabled,
      // pull their RA achievement list and the player's progress instead.
      // Otherwise use Recomp Achievements (recompstore.com / RecompLauncher)
      // when the game has a list.
      if (game.category === 'recomp') {
        try {
          const ra = await retroAchievements.syncGame(game, { force: Boolean(options.force) })
          if (ra.status === 'throttled') {
            unchanged += 1
            continue
          }
          if (ra.status !== 'ok') {
            if (ra.status === 'error') {
              errors.push(`${game.title}: ${ra.error || 'RetroAchievements sync failed.'}`)
              continue
            }
            if (ra.status !== 'unconfigured' && ra.status !== 'nomatch') {
              errors.push(`${game.title}: ${ra.error || 'RetroAchievements sync failed.'}`)
              continue
            }
            // RetroAchievements is off, or has no set for this ReComp (for
            // example a PS4/Xbox 360 game): use Metro's own achievement sets instead.
            const rc = await metroAchievements.syncGame(game, { force: Boolean(options.force) })
            if (rc.status === 'unavailable') {
              if (ra.status === 'nomatch') {
                errors.push(`${game.title}: ${ra.error || 'RetroAchievements sync failed.'}`)
              } else {
                unchanged += 1
              }
              continue
            }
            if (rc.status !== 'ok') {
              errors.push(`${game.title}: ${rc.error || 'Metro achievements sync failed.'}`)
              continue
            }
            const previousList = Array.isArray(game.achievements) ? game.achievements : []
            const previousImported = new Map()
            for (const achievement of previousList) {
              if (
                achievement.source === 'metro' ||
                achievement.source === 'recompachievements'
              ) {
                if (achievement.apiName) previousImported.set(achievement.apiName, achievement)
              }
            }
            for (const achievement of rc.achievements) {
              const old = previousImported.get(achievement.apiName)
              if (achievement.unlockedAt && old && !old.unlockedAt) {
                unlockEvents.push({
                  profileId: profile.id,
                  active: profile.id === state.activeId,
                  gameTitle: game.title,
                  name: achievement.name,
                  description: achievement.description || '',
                  coverUrl: game.coverUrl,
                  unlockedAt: achievement.unlockedAt,
                })
              }
            }
            const updated = withAutoAchievements({
              ...game,
              recompAchievements: rc.link,
              achievementSource: 'metro',
              achievements: [...(rc.manual || []), ...rc.achievements, ...(rc.dynamic || [])],
              lastAchievementSync: new Date().toISOString(),
            })
            const comparable = { ...updated, lastAchievementSync: game.lastAchievementSync }
            if (JSON.stringify(game) !== JSON.stringify(comparable)) {
              Object.assign(game, updated)
              changed = true
              synced += 1
            }
            continue
          }

          const previous = Array.isArray(game.achievements) ? game.achievements : []
          const previousImported = new Map(
            previous
              .filter((achievement) => achievement.source === 'retroachievements')
              .map((achievement) => [achievement.apiName, achievement]),
          )
          const manual = previous.filter((achievement) => !achievement.source && !achievement.auto)
          const imported = ra.achievements.map((achievement) => {
            const old = previousImported.get(achievement.apiName)
            const unlockedAt = achievement.unlockedAt ?? old?.unlockedAt
            if (unlockedAt && old && !old.unlockedAt) {
              unlockEvents.push({
                profileId: profile.id,
                active: profile.id === state.activeId,
                gameTitle: game.title,
                name: achievement.name,
                description: achievement.description || '',
                coverUrl: game.coverUrl,
                unlockedAt,
              })
            }
            return {
              id: achievement.id,
              apiName: achievement.apiName,
              name: achievement.name,
              description: achievement.description || undefined,
              unlockedAt,
              points: achievement.points,
              iconUrl: achievement.iconUrl,
              lockedIconUrl: achievement.lockedIconUrl,
              source: 'retroachievements',
            }
          })

          const updated = withAutoAchievements({
            ...game,
            retroAchievements: ra.link,
            achievementSource: 'retroachievements',
            achievements: [...manual, ...imported],
            lastAchievementSync: new Date().toISOString(),
          })
          const comparable = { ...updated, lastAchievementSync: game.lastAchievementSync }
          if (JSON.stringify(game) !== JSON.stringify(comparable)) {
            Object.assign(game, updated)
            changed = true
            synced += 1
          }
        } catch (error) {
          errors.push(`${game.title}: ${error instanceof Error ? error.message : String(error)}`)
        }
        continue
      }

      const existingAppId = Number(game.steamAppId)
      const appId = await resolveSteamAppId(game)
      if (!appId) {
        errors.push(`${game.title}: no close Steam match was found.`)
        continue
      }

      try {
        const result = await getAchievementData(appId, achievementCachePath, customDirs)
        if (result.status === 'error') {
          errors.push(`${game.title}: ${result.error ?? 'achievement sync failed.'}`)
          continue
        }
        const alreadyImported =
          Array.isArray(game.achievements) && game.achievements.some((achievement) => achievement.source)
        if (result.status === 'unchanged' && existingAppId === appId && alreadyImported) {
          unchanged += 1
          continue
        }

        const previous = Array.isArray(game.achievements) ? game.achievements : []
        const previousImported = new Map(
          previous
            .filter((achievement) => achievement.source)
            .map((achievement) => [`${achievement.source}:${achievement.apiName}`, achievement]),
        )
        const manual = previous.filter((achievement) => !achievement.source && !achievement.auto)
        const source = result.source?.kind === 'emulator' ? 'emulator' : 'steam'

        const imported = result.achievements.map((achievement) => {
          const old = previousImported.get(`${source}:${achievement.apiName}`)
          const unlockedAt = achievement.achieved
            ? achievement.unlockTime ?? old?.unlockedAt ?? new Date().toISOString()
            : undefined

          if (unlockedAt && old && !old.unlockedAt) {
            unlockEvents.push({
              profileId: profile.id,
              active: profile.id === state.activeId,
              gameTitle: game.title,
              name: achievement.name,
              description: achievement.description || '',
              coverUrl: game.coverUrl,
              unlockedAt,
            })
          }

          return {
            id: `steam-${appId}-${achievement.apiName}`,
            apiName: achievement.apiName,
            name: achievement.name,
            description: achievement.description || undefined,
            unlockedAt,
            hidden: achievement.hidden,
            source,
          }
        })

        const updated = withAutoAchievements({
          ...game,
          steamAppId: appId,
          achievementSource: result.source?.kind ?? 'steam',
          achievementSteamId: result.source?.steamIds?.[0],
          achievements: [...manual, ...imported],
          steamLinked: true,
          lastAchievementSync: new Date().toISOString(),
        })

        // Ignore timestamp-only changes so the watcher does not rewrite the library every tick.
        const comparable = { ...updated, lastAchievementSync: game.lastAchievementSync }
        if (JSON.stringify(game) !== JSON.stringify(comparable)) {
          Object.assign(game, updated)
          changed = true
          synced += 1
        }
      } catch (error) {
        errors.push(`${game.title}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (changed) {
      await fs.mkdir(userDataPath, { recursive: true })
      await fs.writeFile(libraryPathFor(profile.id), JSON.stringify(games, null, 2), 'utf-8')
      notifyLibraryChanged(profile.id)
    }
    emitAchievementUnlocks(unlockEvents)
    unlocked += unlockEvents.length
  }

  return {
    ok: errors.length === 0,
    synced,
    unlocked,
    unchanged,
    error: errors.length > 0 ? errors.join('; ') : undefined,
  }
}

let watcherRunning = false
let achievementSyncChain = Promise.resolve()

// Serialize achievement scans and library read-modify-write work. The game
// watcher, the exit handler, the manual "sync" button, renderer saves and
// in-game unlocks all update the same library files, so running them at the
// same time could drop one of the updates.
function withLibraryLock(run) {
  const next = achievementSyncChain.then(run, run)
  achievementSyncChain = next.catch(() => {})
  return next
}

function queueAchievementSync(profileId, gameId, options = {}) {
  return withLibraryLock(() => syncAchievements(profileId, gameId, options))
}

async function runWatcher(force = false) {
  if (watcherRunning) return
  const activeGames = [...runningGames.values()]
  if (activeGames.length === 0 && !force && Date.now() - lastWatcherSyncAt < WATCHER_IDLE_MS) return

  watcherRunning = true
  try {
    if (activeGames.length > 0) {
      // While a game is running only that game's stats can change, so skip the
      // full-library sweep and keep each tick cheap.
      for (const entry of activeGames) {
        await queueAchievementSync(entry.profileId, entry.gameId)
      }
    } else {
      await queueAchievementSync()
    }
  } catch {
    // The watcher retries on the next interval.
  } finally {
    lastWatcherSyncAt = Date.now()
    watcherRunning = false
  }
  void ensureRecompWideArtBackfill()
}

function restartWatcher() {
  if (watcherTimer) {
    clearInterval(watcherTimer)
    watcherTimer = null
  }

  watcherTimer = setInterval(runWatcher, WATCHER_ACTIVE_MS)
  watcherTimer.unref?.()
  setTimeout(runWatcher, 4000).unref?.()
}

function notifyLibraryChanged(profileId) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('library:changed', profileId)
  }
}

async function updateGameStats(profileId, gameId, patch) {
  return withLibraryLock(async () => {
    const games = await readLibraryFile(profileId)
    const next = games
      .map((game) => (game.id === gameId ? patch(game) : game))
      .map(withAutoAchievements)
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(profileId), JSON.stringify(next, null, 2), 'utf-8')
    notifyLibraryChanged(profileId)
    return next
  })
}

function resolveAppIconPath() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'icon.png') : null,
    path.join(__dirname, '..', 'resources', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    const image = nativeImage.createFromPath(candidate)
    if (!image.isEmpty()) return candidate
  }
  return null
}

function resolveTrayIconPath() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'tray.png') : null,
    path.join(__dirname, '..', 'build', 'tray.png'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    const image = nativeImage.createFromPath(candidate)
    if (!image.isEmpty()) return candidate
  }
  return resolveAppIconPath()
}

// Shared setup for the small frameless notification windows (startup, launch,
// closing and achievement popups). Each caller only handles its own content and
// lifetime; keeping the always-on-top and workspace flags in one place avoids
// the popups drifting apart.
function createToastWindow({
  width,
  height,
  x,
  y,
  focusable = false,
  topmostInterval = 500,
  file,
  url,
}) {
  const toast = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable,
    hasShadow: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  let topmostTimer = null

  toast.setAlwaysOnTop(true, 'screen-saver')
  toast.setMenuBarVisibility(false)
  toast.setIgnoreMouseEvents(true)
  try {
    toast.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {
    /* not supported on every platform */
  }

  if (url) toast.loadURL(url)
  else toast.loadFile(file)

  toast.once('ready-to-show', () => {
    if (toast.isDestroyed()) return
    toast.showInactive()
    toast.moveTop()
    topmostTimer = setInterval(() => {
      if (toast.isDestroyed()) {
        if (topmostTimer) clearInterval(topmostTimer)
        topmostTimer = null
        return
      }
      toast.setAlwaysOnTop(true, 'screen-saver')
      toast.moveTop()
    }, topmostInterval)
  })

  toast.on('closed', () => {
    if (topmostTimer) {
      clearInterval(topmostTimer)
      topmostTimer = null
    }
  })

  return toast
}

function showClosingToast() {
  if (closingToast && !closingToast.isDestroyed()) return closingToast

  try {
    if (startupToast && !startupToast.isDestroyed()) startupToast.close()
    for (const timer of [startupRevealTimer, startupMaxTimer, startupMinTimer]) {
      if (timer) clearTimeout(timer)
    }
    startupRevealTimer = null
    startupMaxTimer = null
    startupMinTimer = null
    if (launchToast && !launchToast.isDestroyed()) launchToast.close()
    if (launchToastTimer) {
      clearTimeout(launchToastTimer)
      launchToastTimer = null
    }
    achievementToastQueue.length = 0
    if (achievementToast && !achievementToast.isDestroyed()) achievementToast.close()
    if (achievementToastTimer) {
      clearTimeout(achievementToastTimer)
      achievementToastTimer = null
    }

    const { workArea } = screen.getPrimaryDisplay()
    const width = 300
    const height = 84
    const margin = 16

    const toast = createToastWindow({
      width,
      height,
      x: Math.round(workArea.x + workArea.width - width - margin),
      y: Math.round(workArea.y + workArea.height - height - margin),
      topmostInterval: 300,
      file: path.join(__dirname, 'closing-toast.html'),
    })

    closingToast = toast

    toast.on('closed', () => {
      if (closingToast === toast) closingToast = null
    })

    return toast
  } catch (error) {
    console.warn('Closing toast unavailable:', error instanceof Error ? error.message : error)
    return null
  }
}

function requestQuit() {
  if (isQuitting) return
  isQuitting = true

  // Remove the notification-area icon while the process is still alive. Doing
  // this here (instead of only in will-quit) guarantees Explorer receives the
  // delete message even if a later cleanup step force-exits the process.
  destroyTray()

  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
  showClosingToast()

  if (closingTimer) clearTimeout(closingTimer)
  closingTimer = setTimeout(() => {
    closingTimer = null
    app.quit()
    // If a child window or timer keeps the process alive, end it once the
    // closing toast has been visible long enough.
    setTimeout(() => app.exit(0), 5000)
  }, 1400)
}

function destroyTray() {
  if (!tray) return
  try {
    tray.destroy()
  } catch {
    /* already gone */
  }
  tray = null
}

function currentUpdateStatus() {
  return { ...updateStatus, currentVersion: app.getVersion() }
}

function broadcastUpdateStatus() {
  const payload = currentUpdateStatus()
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('update:status-changed', payload)
  }
}

function setUpdateStatus(patch) {
  updateStatus = { ...updateStatus, ...patch }
  broadcastUpdateStatus()
}

function describeUpdateError(error) {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (/net::|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONN/i.test(message)) {
    return 'Could not reach GitHub. Check your internet connection and try again.'
  }
  if (/404|latest\.yml|Cannot find/i.test(message)) {
    return 'No published release was found. The update channel may not be set up yet.'
  }
  return message ? `Update check failed: ${message}` : 'Update check failed.'
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    setUpdateStatus({
      state: 'disabled',
      message: 'Updates are available in the installed version of Metro.',
      checkedAt: new Date().toISOString(),
    })
    return currentUpdateStatus()
  }

  if (updateStatus.state === 'checking' || updateStatus.state === 'downloading') {
    return currentUpdateStatus()
  }

  try {
    await autoUpdater.checkForUpdates()
  } catch (error) {
    setUpdateStatus({
      state: 'error',
      message: describeUpdateError(error),
      percent: 0,
      checkedAt: new Date().toISOString(),
    })
    if (manual) {
      console.warn('Update check failed:', error instanceof Error ? error.message : error)
    }
  }
  return currentUpdateStatus()
}

function installUpdate() {
  if (updateStatus.state !== 'downloaded') return false
  isQuitting = true
  destroyTray()
  setImmediate(() => {
    autoUpdater.quitAndInstall(true, true)
  })
  return true
}

async function promptInstallUpdate(info) {
  if (updateDialogOpen || isQuitting) return
  updateDialogOpen = true
  try {
    const result = await dialog.showMessageBox(
      mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      {
        type: 'info',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
        title: 'Metro update ready',
        message: `Metro ${info?.version ?? updateStatus.availableVersion ?? ''} is ready to install.`,
        detail:
          'Restart Metro to finish updating. If you choose Later, the update installs automatically the next time Metro closes.',
      },
    )
    if (result.response === 0) installUpdate()
  } catch {
    /* the dialog can be dismissed while Metro is shutting down */
  } finally {
    updateDialogOpen = false
  }
}

function setupAutoUpdater() {
  if (!app.isPackaged) {
    updateStatus = {
      ...updateStatus,
      state: 'disabled',
      message: 'Updates are available in the installed version of Metro.',
    }
    return
  }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => {
    setUpdateStatus({
      state: 'checking',
      message: 'Checking for updates…',
      percent: 0,
      checkedAt: new Date().toISOString(),
    })
  })

  autoUpdater.on('update-available', (info) => {
    setUpdateStatus({
      state: 'downloading',
      availableVersion: info?.version ?? null,
      percent: 0,
      message: `Downloading Metro ${info?.version ?? ''}…`.replace('  ', ' '),
    })
  })

  autoUpdater.on('update-not-available', () => {
    setUpdateStatus({
      state: 'up-to-date',
      availableVersion: null,
      percent: 0,
      message: 'Metro is up to date.',
      checkedAt: new Date().toISOString(),
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)))
    if (updateStatus.state === 'downloading' && percent === updateStatus.percent) return
    setUpdateStatus({
      state: 'downloading',
      percent,
      message: `Downloading update… ${percent}%`,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    setUpdateStatus({
      state: 'downloaded',
      availableVersion: info?.version ?? null,
      percent: 100,
      message: `Metro ${info?.version ?? ''} is ready. Restart to install.`.replace('  ', ' '),
      checkedAt: new Date().toISOString(),
    })
    promptInstallUpdate(info)
  })

  autoUpdater.on('error', (error) => {
    setUpdateStatus({
      state: 'error',
      percent: 0,
      message: describeUpdateError(error),
      checkedAt: new Date().toISOString(),
    })
  })

  // Give the launcher time to finish opening, then check quietly. Repeat
  // periodically so long-running tray sessions still receive updates.
  updateFirstCheckTimer = setTimeout(() => {
    updateFirstCheckTimer = null
    if (!isQuitting) checkForUpdates(false)
  }, 6000)

  updateCheckTimer = setInterval(() => {
    if (!isQuitting) checkForUpdates(false)
  }, 4 * 60 * 60 * 1000)
  if (updateCheckTimer.unref) updateCheckTimer.unref()
}

function createTray() {
  try {
    const iconPath = resolveTrayIconPath()
    if (!iconPath) throw new Error('Tray icon not found')

    // No GUID here: Metro is unsigned, and a GUID left behind by a killed
    // process can stop the next launch from creating its tray icon.
    tray = new Tray(nativeImage.createFromPath(iconPath))
    tray.setToolTip('Metro — local game launcher')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Check for updates',
          click: () => {
            if (!installUpdate()) checkForUpdates(true)
          },
        },
        { type: 'separator' },
        { label: 'Exit Metro', click: () => requestQuit() },
      ]),
    )
    tray.on('double-click', () => showMainWindow())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('Tray icon unavailable:', message)
    void logStartup(`Tray failed: ${message}`)
  }
}

function setStartupProgress(fraction) {
  if (!startupToast || startupToast.isDestroyed()) return
  let value = Math.max(0, Math.min(1, Number(fraction) || 0))
  if (startupFinished) value = 1
  // The bar only ever advances, even if events arrive out of order.
  value = Math.max(startupProgress, value)
  startupProgress = value
  startupToast.webContents
    .executeJavaScript(`window.metroSetProgress && window.metroSetProgress(${value});`, true)
    .catch(() => {
      /* the toast may still be loading */
    })
}

function showStartupToast() {
  if (startupToast && !startupToast.isDestroyed()) return startupToast

  try {
    const { workArea } = screen.getPrimaryDisplay()
    const width = 420
    const height = 116

    const toast = createToastWindow({
      width,
      height,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + (workArea.height - height) / 2),
      file: path.join(__dirname, 'startup-toast.html'),
    })

    startupToast = toast

    toast.once('ready-to-show', () => {
      if (!toast.isDestroyed()) setStartupProgress(0.15)
    })

    toast.on('closed', () => {
      if (startupToast === toast) startupToast = null
      if (startupRevealTimer) {
        clearTimeout(startupRevealTimer)
        startupRevealTimer = null
      }
    })

    return toast
  } catch (error) {
    console.warn('Startup toast unavailable:', error instanceof Error ? error.message : error)
    return null
  }
}

function finishStartup() {
  if (startupFinished) return
  startupFinished = true

  for (const timer of [startupMaxTimer, startupMinTimer]) {
    if (timer) clearTimeout(timer)
  }
  startupMaxTimer = null
  startupMinTimer = null

  if (isQuitting) return

  const reveal = () => {
    startupComplete = true
    if (isQuitting) return
    if (!launcherReady || !mainWindow || mainWindow.isDestroyed()) return
    if (startHidden && !showRequested) return
    showRequested = false
    mainWindow.show()
    mainWindow.focus()
  }

  const toast = startupToast
  if (!toast || toast.isDestroyed()) {
    reveal()
    return
  }

  // Let the bar finish filling, then reveal the launcher only once the
  // popup window has actually closed.
  setStartupProgress(1)
  toast.once('closed', reveal)
  startupRevealTimer = setTimeout(() => {
    startupRevealTimer = null
    if (!toast.isDestroyed()) toast.close()
    else reveal()
  }, STARTUP_PROGRESS_MS)
}

function maybeFinishStartup() {
  if (startupFinished || !launcherReady || isQuitting) return

  const elapsed = Date.now() - startupStartedAt
  if (elapsed >= STARTUP_MIN_MS) {
    finishStartup()
    return
  }
  if (startupMinTimer) return
  startupMinTimer = setTimeout(() => {
    startupMinTimer = null
    finishStartup()
  }, STARTUP_MIN_MS - elapsed)
}

function beginStartup() {
  startupStartedAt = Date.now()
  startupProgress = 0
  startupComplete = false
  launcherReady = false
  startupFinished = false

  // Load the launcher while the loading popup is visible.
  createWindow()
  // Starting minimized means no splash and no main window until the tray icon
  // is used.
  if (!startHidden) showStartupToast()

  startupMaxTimer = setTimeout(() => {
    startupMaxTimer = null
    // Never leave the user stuck on the loading popup; reveal whatever is ready.
    launcherReady = true
    finishStartup()
  }, STARTUP_MAX_MS)
}

function showLaunchToast(gameTitle, coverUrl) {
  try {
    const toastUrl = pathToFileURL(path.join(__dirname, 'launch-toast.html'))
    toastUrl.searchParams.set('title', String(gameTitle || 'Your game'))

    if (launchToastTimer) {
      clearTimeout(launchToastTimer)
      launchToastTimer = null
    }
    const previous = launchToast
    launchToast = null
    if (previous && !previous.isDestroyed()) previous.close()

    const { workArea } = screen.getPrimaryDisplay()
    const width = 360
    const height = 96
    const margin = 16

    const toast = createToastWindow({
      width,
      height,
      x: Math.round(workArea.x + workArea.width - width - margin),
      y: Math.round(workArea.y + workArea.height - height - margin),
      focusable: true,
      url: toastUrl.href,
    })

    launchToast = toast

    toast.webContents.once('did-finish-load', () => {
      if (toast.isDestroyed()) return
      const safeCover =
        typeof coverUrl === 'string' && /^(data:image\/|https?:\/\/)/i.test(coverUrl) ? coverUrl : ''
      const payload = JSON.stringify({
        title: String(gameTitle || 'Your game'),
        coverUrl: safeCover,
      })
      toast.webContents.executeJavaScript(`window.setToastData(${payload})`).catch(() => {})
    })

    const timer = setTimeout(() => {
      if (!toast.isDestroyed()) toast.close()
    }, 7000)
    launchToastTimer = timer

    toast.on('closed', () => {
      if (launchToast === toast) launchToast = null
      if (launchToastTimer === timer) {
        clearTimeout(timer)
        launchToastTimer = null
      }
    })
  } catch (error) {
    console.warn('Launch toast unavailable:', error instanceof Error ? error.message : error)
  }
}

function showMainWindow() {
  // An explicit request wins over the "start minimized" preference.
  showRequested = true
  if (!startupComplete) {
    // Startup is still in progress. Reveal early only once the launcher is
    // actually ready; otherwise the startup sequence will show it.
    if (launcherReady) finishStartup()
    return
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  showRequested = false
  if (mainWindow.isMinimized()) mainWindow.restore()
  // A launch handoff restores these while minimized; make sure a manual
  // restore (tray, second-instance shortcut) is interactive.
  mainWindow.setAlwaysOnTop(false)
  mainWindow.setIgnoreMouseEvents(false)
  mainWindow.setOpacity(1)
  mainWindow.show()
  mainWindow.focus()
}

function forwardNativeControllerState(state) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.webContents.isLoading()) return
  mainWindow.webContents.send('controller:native-state', state || { connected: false })
}

function handleBridgePad(state) {
  forwardNativeControllerState(state || { connected: false })
}

function syncControllerBridgeListener() {
  try {
    // While MetroX is open, the native watcher streams the physical pad to the
    // renderer independently of Chromium's Gamepad API / HidHide state.
    metroInput.configurePadBridge({
      enabled: controllerBridgeActive,
      onPad: handleBridgePad,
    })
  } catch (error) {
    console.warn('Controller bridge listener could not be configured:', error instanceof Error ? error.message : error)
  }
}

const LAUNCH_COVER_ACCENT = '#66c0f4'
let launchCover = null
let launchCoverReady = null
let launchCoverOwner = null
let gameFocusWatcher = null

// A fullscreen curtain revealed before MetroX switches the main window to
// fullscreen. It hides the window resize completely; once the main window has
// painted its matching intro backdrop in fullscreen, the curtain fades out.
function prepareLaunchCover() {
  if (launchCover && !launchCover.isDestroyed()) return launchCoverReady
  const { bounds } = screen.getPrimaryDisplay()
  const cover = new BrowserWindow({
    ...bounds,
    backgroundColor: '#050b12',
    opacity: 0,
    frame: false,
    show: false,
    // Tool windows are skipped by Alt+Tab, so the invisible curtain never
    // appears as a second Metro entry.
    type: 'toolbar',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    // Render the dark curtain immediately even while the cover page loads.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  launchCover = cover
  cover.on('closed', () => {
    if (launchCover === cover) {
      launchCover = null
      launchCoverReady = null
    }
  })
  launchCoverReady = cover
    .loadFile(path.join(__dirname, 'launch-cover.html'))
    .catch(() => undefined)
  return launchCoverReady
}

function hideLaunchCover() {
  if (launchCoverOwner && !launchCoverOwner.isDestroyed()) {
    launchCoverOwner.webContents.setBackgroundThrottling(true)
  }
  launchCoverOwner = null
  if (launchCover && !launchCover.isDestroyed()) {
    launchCover.setOpacity(0)
    launchCover.setIgnoreMouseEvents(true)
    launchCover.setAlwaysOnTop(false)
    // Hide the curtain between launches so it never stays as a second visible
    // window in the app's native window list. Each launch shows it fully
    // transparent first and lets it paint before revealing it, avoiding the
    // white first-show frame Windows gives an opaque hidden window.
    launchCover.hide()
  }
}

const PLAYSTATION_HID_VENDOR_ID = 0x054c
const PLAYSTATION_HID_PRODUCTS = new Set([0x0ce6, 0x0df2, 0x05c4, 0x09cc, 0x0ba0, 0x0e5f])

function isPlayStationHidDevice(device) {
  return Boolean(
    device &&
      device.vendorId === PLAYSTATION_HID_VENDOR_ID &&
      PLAYSTATION_HID_PRODUCTS.has(device.productId),
  )
}

// PlayStation rumble uses WebHID output reports because Chromium's Windows
// Gamepad API does not drive DualSense motors. The renderer asks for the pad
// through hid:request-playstation (which supplies the user gesture
// requestDevice needs), and this session handler selects the matching Sony
// device silently instead of showing a device picker.
function setupPlayStationHid(win) {
  const ses = win.webContents.session
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault()
    const matches = (details.deviceList || []).filter(isPlayStationHidDevice)
    // Prefer the gamepad interface when a Sony pad exposes several HID
    // collections (for example DualSense audio/control interfaces).
    const match =
      matches.find((device) => /wireless controller|dualsense|dualshock/i.test(device.name || '')) ||
      matches[0]
    callback(match ? match.deviceId : undefined)
  })
  ses.setDevicePermissionHandler(
    (details) => details.deviceType === 'hid' && isPlayStationHidDevice(details.device),
  )
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#171a21',
    icon: resolveAppIconPath() || undefined,
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.webContents.on('did-start-loading', () => setStartupProgress(0.5))
  setupPlayStationHid(mainWindow)

  mainWindow.once('ready-to-show', () => {
    launcherReady = true
    setStartupProgress(0.92)
    if (startupComplete) {
      if (!isQuitting && (!startHidden || showRequested)) {
        showRequested = false
        mainWindow?.show()
      }
    } else {
      maybeFinishStartup()
    }
  })

  mainWindow.webContents.on('did-fail-load', () => {
    launcherReady = true
    maybeFinishStartup()
  })

  // Closing the window keeps Metro running in the tray. Exit from the tray menu.
  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    mainWindow.hide()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

const isPrimaryInstance = app.requestSingleInstanceLock()

if (!isPrimaryInstance) {
  // Another Metro is already running. Hand control back to it and exit quietly
  // so a second tray icon is never created.
  app.quit()
} else {
  app.on('second-instance', (_event, commandLine) => {
    // A desktop shortcut created by Metro asks this running instance to launch
    // the game through Metro instead of starting the game executable directly.
    const shortcutGamePath = gamePathFromCommandLine(commandLine)
    // Both startup mechanisms pass --startup. If they race at sign-in, keep
    // the first instance quiet instead of popping its window open twice.
    const startupLaunch = Array.isArray(commandLine) && commandLine.includes('--startup')
    logStartup(
      `Second instance ignored; startup=${startupLaunch}; shortcutGame=${shortcutGamePath ?? 'none'}; argv=${JSON.stringify(
        Array.isArray(commandLine) ? commandLine.slice(1) : [],
      )}`,
    )
    if (shortcutGamePath) {
      logStartup(`Shortcut launch requested: "${shortcutGamePath}"`)
      void launchGameFromShortcut(shortcutGamePath)
      return
    }
    if (startupLaunch) return
    if (mainWindow && !mainWindow.isDestroyed()) showMainWindow()
  })

  app.whenReady().then(async () => {
    try {
      await migrateLegacyUserData()
    } catch (error) {
      // A failed migration must never keep the tray and window from opening.
      console.warn('Legacy data migration failed:', error instanceof Error ? error.message : error)
    }
    let preferences = null
    try {
      preferences = await readPreferences()
    } catch (error) {
      console.warn('Reading preferences failed:', error instanceof Error ? error.message : error)
    }
    const startInMetroX = Boolean(preferences?.launchIntoMetroX)
    // Launching straight into MetroX needs a visible fullscreen window, so it
    // takes priority over "Start minimized" on every launch.
    startHidden = Boolean(preferences?.startMinimized) && !startInMetroX

    try {
      if (isDev) {
        // A dev launch runs electron.exe from the repository. Never let it
        // rewrite the installed app's Run entry or Startup shortcut.
        await logStartup('Development build: Windows startup registration left unchanged')
      } else {
        let desired =
          preferences && typeof preferences.runOnStartup === 'boolean'
            ? preferences.runOnStartup
            : undefined
        let source = preferences?.runOnStartupSource
        if (!source) {
          if (await pathExists(profilesPath)) {
            // An existing install that never recorded a choice: 0.2.11 may have
            // saved an inferred "off" after an upgrade removed the Run entry.
            const lastToggle = await readLastStartupToggle()
            if (lastToggle === null) {
              desired = true
              source = 'migrated'
              await logStartup(
                'Legacy install without an explicit startup choice: enabling startup once',
              )
            } else {
              desired = lastToggle
              source = 'user'
              await logStartup(`Adopting the last explicit startup choice=${lastToggle}`)
            }
          } else {
            source = 'default'
          }
        }

        const login = await syncLoginItem(desired)
        if (
          !preferences ||
          preferences.runOnStartup !== login.preference ||
          preferences.runOnStartupSource !== source
        ) {
          await savePreferences({ runOnStartup: login.preference, runOnStartupSource: source })
        }
        await setStartupMarker(login.openAtLogin)
        await logStartup(
          `Startup preference=${login.preference}; effective=${login.openAtLogin}; ` +
            `blocked=${login.blocked}; changed=${login.changed}; source=${source}; ` +
            `mechanism=${login.mechanism ?? 'none'}; ` +
            `previous=${login.previous ?? 'none'}; ` +
            `entry=${login.launchItems?.[0]?.path ?? 'none'}`,
        )
      }
    } catch (error) {
      await logStartup(
        `Startup sync failed: ${error instanceof Error ? error.message : String(error)}`,
      )
      console.warn('Startup item sync failed:', error instanceof Error ? error.message : error)
    }

    try {
      const migratedShortcuts = await migrateLegacyDesktopShortcuts()
      if (migratedShortcuts > 0) {
        await logStartup(
          `Migrated ${migratedShortcuts} legacy desktop shortcut(s) to launch through Metro`,
        )
      }
    } catch (error) {
      await logStartup(
        `Legacy desktop shortcut migration failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    Menu.setApplicationMenu(null)
    prepareLaunchCover()
    beginStartup()
    createTray()
    restartWatcher()
    setupAutoUpdater()
    syncControllerBridgeListener()
    await logStartup(
      `Ready: tray=${Boolean(tray)}; hidden=${startHidden}; userData=${userDataPath}`,
    )
    if (startInMetroX) {
      await logStartup(
        `Launch into MetroX: opening fullscreen (startup=${launchedFromStartup})`,
      )
    }
    const startupShortcutGamePath = gamePathFromCommandLine(process.argv)
    if (startupShortcutGamePath) {
      await logStartup(`Shortcut launch requested: "${startupShortcutGamePath}"`)
      void launchGameFromShortcut(startupShortcutGamePath)
    }

    app.on('activate', () => {
      showMainWindow()
    })
  })

  app.on('before-quit', (event) => {
    if (isQuitting) return
    event.preventDefault()
    requestQuit()
  })

  app.on('window-all-closed', () => {
    // Metro stays alive in the tray; requestQuit() owns the shutdown sequence.
  })

  app.on('will-quit', () => {
    try {
      metroInput.stopAllSync()
    } catch {
      /* cleanup is best effort */
    }
    hideLaunchCover()
    if (gameFocusWatcher) stopGameFocusWatcher()
    if (launchCover && !launchCover.isDestroyed()) launchCover.destroy()
    if (updateFirstCheckTimer) clearTimeout(updateFirstCheckTimer)
    if (updateCheckTimer) clearInterval(updateCheckTimer)
    updateFirstCheckTimer = null
    updateCheckTimer = null
    if (achievementToast && !achievementToast.isDestroyed()) achievementToast.close()
    if (achievementToastTimer) {
      clearTimeout(achievementToastTimer)
      achievementToastTimer = null
    }
    destroyTray()
  })
}

// ---------------------------------------------------------------- system

ipcMain.handle('app:get-login-settings', () => getLoginItemState())

ipcMain.handle('app:set-login-settings', async (_event, openAtLogin) => {
  const requested = Boolean(openAtLogin)
  const state = await setLoginItemState(requested)
  try {
    await savePreferences({ runOnStartup: requested, runOnStartupSource: 'user' })
    await setStartupMarker(state.openAtLogin)
    await logStartup(
      `User set startup=${requested}; effective=${state.openAtLogin}; blocked=${state.blocked}`,
    )
  } catch (error) {
    await logStartup(
      `Saving startup preference failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return state
})

ipcMain.handle('app:get-preferences', () => readPreferences())

ipcMain.handle('app:set-start-minimized', (_event, startMinimized) =>
  savePreferences({ startMinimized: Boolean(startMinimized) }),
)

ipcMain.handle('app:set-launch-into-metrox', (_event, launchIntoMetroX) =>
  savePreferences({ launchIntoMetroX: Boolean(launchIntoMetroX) }),
)

ipcMain.handle('controller:get-native-state', () => metroInput.getControllerState())
ipcMain.handle('controller:set-bridge-active', (_event, active) => {
  controllerBridgeActive = Boolean(active)
  syncControllerBridgeListener()
  return true
})
ipcMain.handle('controller:test-pad', (_event, input) => metroInput.simulatePadForTest(input))
// Test hook (only with --test-pad / --test-guide): drives the same ReComp
// launcher-controls toggle the native helper's L3 + R3 hotkey triggers.
ipcMain.handle('controller:test-hotkey', (_event, name) => {
  if (!padTestMode) return false
  for (const entry of runningGames.values()) {
    handleInputHotkey(entry, { name: String(name || 'toggle-launcher') })
  }
  return true
})
ipcMain.handle('game:launch-webapp', async (_event, appId, profileId, gameId) => {
  try {
    return await launchBuiltinWebApp(String(appId || ''), String(profileId || ''), String(gameId || ''))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

// -------------------------------------------------------------- save backup

ipcMain.handle('savebackup:settings:get', () => getSaveBackupSettings())

ipcMain.handle('savebackup:settings:save', async (_event, input) => {
  try {
    const destination = String(input?.destination ?? '').trim()
    const profileId = String(input?.profileId ?? '').trim()

    if (isCDrivePath(destination)) {
      return { ok: false, error: 'Choose a backup folder on a drive other than C:.' }
    }

    const values = await readSaveBackupSettingsMap()
    values.set('Destination', destination)
    if (profileId) values.set('ProfileId', profileId)

    await fs.mkdir(saveBackupDir, { recursive: true })
    const text = `${[...values.entries()].map(([key, value]) => `${key}=${value}`).join('\r\n')}\r\n`
    await fs.writeFile(saveBackupSettingsPath, text, 'utf-8')
    return { ok: true, settings: await getSaveBackupSettings() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('savebackup:pick-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a backup folder',
    properties: ['openDirectory', 'createDirectory'],
  })
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
})

ipcMain.handle('savebackup:scan', async (_event, profileId) => {
  try {
    const scan = await scanSaveBackupTargets(profileId)
    return { ok: true, scan }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('savebackup:run', async (_event, input) => {
  try {
    const result = await runSaveBackup(input ?? {})
    if (result.ok && result.profileId && Array.isArray(result.backedUpGames)) {
      const at = result.createdAt || new Date().toISOString()
      await setGameBackupStatuses(
        result.backedUpGames.map((game) => ({
          profileId: result.profileId,
          gameId: game.gameId,
          gameTitle: game.gameTitle,
          status: 'ok',
          at,
          backupPath: result.backupPath,
          locationsBackedUp: result.locationsBackedUp,
          gamesBackedUp: result.gamesBackedUp,
          message: 'Saves backed up',
        })),
      )
    }
    return { ...result, settings: await getSaveBackupSettings() }
  } catch (error) {
    return {
      ok: false,
      error: describeSaveBackupError(error, String(input?.destination ?? '').trim()),
    }
  }
})

ipcMain.handle('savebackup:open-folder', async () => {
  const values = await readSaveBackupSettingsMap()
  const destination = values.get('Destination') || ''
  if (!destination) return false
  try {
    const error = await shell.openPath(destination)
    return error === ''
  } catch {
    return false
  }
})

// ---------------------------------------------------------------- profiles

ipcMain.handle('profile:list', () => getProfileState())

ipcMain.handle('profile:create', async (_event, rawName) => {
  const state = await getProfileState()
  const name = String(rawName ?? '').trim() || `Profile ${state.profiles.length + 1}`
  const profile = {
    id: makeId(),
    name,
    color: PROFILE_COLORS[state.profiles.length % PROFILE_COLORS.length],
    createdAt: new Date().toISOString(),
  }
  const next = { profiles: [...state.profiles, profile], activeId: profile.id }
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(libraryPathFor(profile.id), '[]', 'utf-8')
  await fs.writeFile(wishlistPathFor(profile.id), '[]', 'utf-8')
  return writeProfileState(next)
})

ipcMain.handle('profile:rename', async (_event, id, name) => {
  const state = await getProfileState()
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('Profile name cannot be empty.')
  return writeProfileState({
    ...state,
    profiles: state.profiles.map((profile) => (profile.id === id ? { ...profile, name: clean } : profile)),
  })
})

ipcMain.handle('profile:delete', async (_event, id) => {
  const state = await getProfileState()
  if (state.profiles.length <= 1) throw new Error('You cannot delete the last profile.')
  const profiles = state.profiles.filter((profile) => profile.id !== id)
  const next = { profiles, activeId: state.activeId === id ? profiles[0].id : state.activeId }
  await writeProfileState(next)
  await fs.unlink(libraryPathFor(id)).catch(() => {})
  await fs.unlink(wishlistPathFor(id)).catch(() => {})
  return next
})

ipcMain.handle('profile:activate', async (_event, id) => {
  const state = await getProfileState()
  if (!state.profiles.some((profile) => profile.id === id)) throw new Error('Profile not found.')
  return writeProfileState({ ...state, activeId: id })
})

// ---------------------------------------------------------------- library

ipcMain.handle('library:get', async (_event, profileId) => {
  const state = await getProfileState()
  return ensureAutoAchievements(profileId || state.activeId)
})

ipcMain.handle('library:save', async (_event, profileId, games) => {
  if (!Array.isArray(games)) throw new Error('Invalid library payload')
  return withLibraryLock(async () => {
    const state = await getProfileState()
    const id = profileId || state.activeId
    const next = games.map(withAutoAchievements)
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(libraryPathFor(id), JSON.stringify(next, null, 2), 'utf-8')
    return next
  })
})

ipcMain.handle('wishlist:get', async (_event, profileId) => {
  const state = await getProfileState()
  return readWishlistFile(profileId || state.activeId)
})

ipcMain.handle('wishlist:save', async (_event, profileId, items) => {
  if (!Array.isArray(items)) throw new Error('Invalid wishlist payload')
  const state = await getProfileState()
  const id = profileId || state.activeId
  const next = items
    .filter((item) => item && String(item.title ?? '').trim())
    .map((item) => ({
      id: String(item.id || makeId()),
      title: String(item.title).trim(),
      coverUrl: item.coverUrl ? String(item.coverUrl) : undefined,
      addedAt: item.addedAt ? String(item.addedAt) : new Date().toISOString(),
      steamAppId: Number.isFinite(item.steamAppId) ? Number(item.steamAppId) : undefined,
    }))
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(wishlistPathFor(id), JSON.stringify(next, null, 2), 'utf-8')
  return next
})

ipcMain.handle('wishlist:fetch-prices', async (_event, items, options) => {
  return wishlistPrices.fetchWishlistPrices(items, options || {})
})

ipcMain.handle('app:open-external', async (_event, rawUrl) => {
  try {
    const url = new URL(String(rawUrl || ''))
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    await shell.openExternal(url.toString())
    return true
  } catch {
    return false
  }
})

// ---------------------------------------------------------------- dialogs

ipcMain.handle('dialog:pick-executable', async () => {
  const filters = [
    { name: 'Executables', extensions: ['exe', 'bat', 'cmd', 'com'] },
    { name: 'All files', extensions: ['*'] },
  ]

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a game executable',
    properties: ['openFile'],
    filters,
  })
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
})

ipcMain.handle('dialog:pick-image', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select cover art',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
  })
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
})

ipcMain.handle('image:to-data-url', async (_event, filePath) => {
  const ext = path.extname(filePath).toLowerCase().slice(1) || 'png'
  const mime = ext === 'jpg' ? 'jpeg' : ext
  const bytes = await fs.readFile(filePath)
  return `data:image/${mime};base64,${bytes.toString('base64')}`
})

ipcMain.handle('cover:fetch', async (_event, title, appId) => fetchCoverArt(title, appId))
ipcMain.handle('recomp:catalog', async (_event, options) => recompCatalog.getCatalog(options || {}))
ipcMain.handle('recomp:cover', async (_event, coverPath) => recompCatalog.fetchCoverDataUrl(coverPath))
ipcMain.handle('recomp:wide-art', async (_event, profileId, gameId, options) => {
  try {
    return await ensureRecompWideArt(profileId, gameId, options || {})
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})
ipcMain.handle('game:info', async (_event, title, appId) => fetchGameInfo(title, appId))
ipcMain.handle('game:controller-support', async (_event, appId) => fetchControllerSupport(appId))
ipcMain.handle('game:version', async (_event, executablePath) =>
  readExecutableVersion(executablePath),
)
ipcMain.handle('steam:search', async (_event, term) => searchSteamCatalog(term))

// ------------------------------------------------------------------ steam

ipcMain.handle('steam:lookup', async (_event, title) => lookupSteamGame(title))
ipcMain.handle('achievements:sync', async (_event, profileId, gameId, options) =>
  queueAchievementSync(profileId, gameId, { force: options?.force !== false }),
)
ipcMain.handle('ra:get-settings', () => retroAchievements.getSettings())
ipcMain.handle('ra:save-settings', async (_event, input) => {
  try {
    return { ok: true, settings: await retroAchievements.saveSettings(input || {}) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})
ipcMain.handle('ra:test', async (_event, input) => retroAchievements.testConnection(input || null))
ipcMain.handle('achievements:status', async () => {
  const customDirs = await achievementSearchDirs()
  return { ...(await getScanStatus(customDirs)), cachePath: achievementCachePath }
})

// ------------------------------------------------------------------ games

function runningGamesSnapshot() {
  return [...runningGames.values()]
    .filter((entry) => entry.visible !== false)
    .map((entry) => ({
      profileId: entry.profileId,
      gameId: entry.gameId,
      title: entry.title,
      executablePath: entry.executablePath,
      startedAt: new Date(entry.startedAt).toISOString(),
    }))
}

function broadcastRunningGames() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    mainWindow.webContents.send('game:running-changed', runningGamesSnapshot())
  } catch {
    /* window is closing */
  }
}

const recentLaunchFailures = []

const HANDOFF_HELPER_NAMES = new Set([
  'crashreportclient.exe',
  'crashpad_handler.exe',
  'werfault.exe',
  'unitycrashhandler32.exe',
  'unitycrashhandler64.exe',
  'unins000.exe',
  'uninstall.exe',
  'setup.exe',
  'dxsetup.exe',
  'dxwebsetup.exe',
  'vcredist_x64.exe',
  'vcredist_x86.exe',
  'ue4prereqsetup_x64.exe',
  'ue4prereqsetup_x86.exe',
  'prereqsetup_x64.exe',
])

function formatLaunchDuration(ms) {
  const seconds = Math.max(0, ms) / 1000
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`
}

async function reportGameLaunchFailure(entry, message, detail) {
  if (isQuitting) return

  recentLaunchFailures.push({
    at: new Date().toISOString(),
    profileId: entry?.profileId ?? null,
    gameId: entry?.gameId ?? null,
    title: String(entry?.title || 'Unknown game'),
    executablePath: String(entry?.executablePath || ''),
    message: String(message || ''),
    detail: String(detail || ''),
  })
  if (recentLaunchFailures.length > 20) recentLaunchFailures.shift()

  // The "LAUNCHED" popup is misleading once the process has failed.
  if (launchToast && !launchToast.isDestroyed()) launchToast.close()
  if (launchToastTimer) {
    clearTimeout(launchToastTimer)
    launchToastTimer = null
  }

  if (launchErrorDialogOpen) return
  launchErrorDialogOpen = true

  const folder = entry?.executablePath ? path.dirname(entry.executablePath) : ''
  let folderExists = false
  if (folder) {
    try {
      folderExists = (await fs.stat(folder)).isDirectory()
    } catch {
      folderExists = false
    }
  }

  const buttons = folderExists ? ['Open game folder', 'Close'] : ['Close']
  try {
    const result = await dialog.showMessageBox(
      mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined,
      {
        type: 'error',
        buttons,
        defaultId: buttons.length - 1,
        cancelId: buttons.length - 1,
        noLink: true,
        title: 'Metro — game failed to start',
        message: String(message || 'The game could not be started.'),
        detail: `${detail || ''}\n\nExecutable:\n${entry?.executablePath || 'Unknown'}`.trim(),
      },
    )
    if (folderExists && result.response === 0) {
      await shell.openPath(folder)
    }
  } catch {
    /* the dialog can be dismissed while Metro is shutting down */
  } finally {
    launchErrorDialogOpen = false
  }
}

function markEntryVisible(entry) {
  if (entry.visible === true) return
  entry.visible = true
  if (entry.visibleTimer) {
    clearTimeout(entry.visibleTimer)
    entry.visibleTimer = null
  }
  broadcastRunningGames()
}

function clearHandoffTimer(entry) {
  if (entry.handoffTimer) {
    clearInterval(entry.handoffTimer)
    entry.handoffTimer = null
  }
}

// Looks for a game process a launcher stub may have left behind. Returns null
// when the process list cannot be read, so callers do not mistake a failed
// query for "the game is not running". Besides processes under the launched
// executable's folder, every process descended from the started process (or a
// process already tracked for the session) is followed, so ReComp launchers
// can hand off to a game installed in a different folder and exit without
// ending the Metro session early.
async function scanForHandoff(entry) {
  if (!entry.executablePath) return null
  const childPid = Number(entry.child?.pid) || 0
  const rootPids = new Set()
  if (childPid > 0) rootPids.add(childPid)
  for (const pid of entry.trackedPids ?? []) {
    if (Number.isInteger(pid) && pid > 0) rootPids.add(pid)
  }
  for (const pid of entry.handoffPids ?? []) {
    if (Number.isInteger(pid) && pid > 0) rootPids.add(pid)
  }
  const processes = await listSessionProcesses({
    folder: path.dirname(entry.executablePath),
    since: entry.startedAt - 1000,
    rootPids: [...rootPids],
  })
  if (!processes) return null

  return processes.filter((item) => {
    if (item.pid === process.pid || item.pid === childPid) return false
    const name = path.basename(item.path || item.name).toLowerCase()
    if (HANDOFF_HELPER_NAMES.has(name)) return false
    if (/crashreporter|crashpad|werfault|unitycrashhandler/i.test(name)) return false
    return true
  })
}

function rememberHandoffProcesses(entry, processes) {
  if (!entry.trackedPids) entry.trackedPids = new Set()
  for (const item of processes) {
    if (Number.isInteger(item.pid) && item.pid > 0) entry.trackedPids.add(item.pid)
  }
  entry.handoffPids = processes.map((item) => item.pid)
}

// ----------------------------------------------------------------- ReComp
// launcher controls
//
// Many individual ReComp builds open their own launcher window before the
// game. Those launchers usually only understand a mouse and keyboard, so while
// a ReComp session is running Metro Input can switch the controller from the
// game's normal pad mapping to a mouse-and-keys mapping. Clicking both sticks
// (L3 + R3) toggles it. Once the launcher starts a game process, the session
// switches back to the game's own mapping automatically.

function notifyInputMode(entry, mode, options = {}) {
  try {
    if (!Notification.isSupported()) return
    const body =
      mode === 'launcher'
        ? options.auto
          ? `${entry.title}: launcher controls on. Left stick moves the mouse, A clicks, D-pad uses arrow keys. Metro switches to game controls when the game starts.`
          : `${entry.title}: controller is now a mouse & keys for the launcher. Click L3 + R3 again for game controls.`
        : `${entry.title}: game controller controls restored.`
    const notification = new Notification({ title: 'Metro Input', body, silent: true })
    notification.show()
  } catch {
    /* notifications are best effort */
  }
}

// ReComp launchers such as Bloodborne.Launcher.exe / ReCompLauncher.exe open a
// settings-and-Play window before starting the game process.
function isLauncherExecutable(executablePath, recomp) {
  const base = path.basename(String(executablePath || '')).toLowerCase()
  if (!base) return false
  const stem = base.replace(/\.[^.]+$/, '')
  if (/launcher$/.test(stem) || /(^|[.\-_\s])launcher([.\-_\s]|$)/.test(stem) || stem === 'launch') {
    return true
  }
  // Lantern Engine's launcher is "Lantern Engine.exe" (the game itself runs through
  // engine\out\bb-start.exe).
  const repo = String(recomp?.repo || '').trim().toLowerCase()
  if (repo === 'awakenchan/lanternengine' && /^lantern engine$/.test(stem)) return true
  return false
}

function isLauncherRuntimeProcess(entry, item) {
  const launcherName = path.basename(String(entry?.executablePath || '')).toLowerCase()
  const name = path.basename(String(item?.path || item?.name || '')).toLowerCase()
  if (!name) return true
  if (launcherName && name === launcherName) return true
  return /^(msedgewebview2|chrome|electron|crashpad_handler|crashreporter|werfault|conhost|dllhost|runtimebroker|cmd|powershell|pwsh)\.exe$/i.test(
    name,
  )
}

function stopLauncherInputWatch(entry) {
  if (entry?.launcherInputWatch) {
    clearInterval(entry.launcherInputWatch)
    entry.launcherInputWatch = null
  }
}

function startLauncherInputWatch(key, entry) {
  stopLauncherInputWatch(entry)
  if (!entry || entry.finished) return
  entry.launcherInputWatch = setInterval(async () => {
    if (entry.finished || entry.inputMode !== 'launcher') {
      stopLauncherInputWatch(entry)
      return
    }
    if (entry.launcherInputWatchBusy) return
    entry.launcherInputWatchBusy = true
    try {
      // A child/descendant process started by the launcher is the game, so
      // hand control back to the game's own controller mapping.
      const processes = await scanForHandoff(entry)
      if (entry.finished || entry.inputMode !== 'launcher') return
      const gameProcesses = (processes || []).filter(
        (item) => !isLauncherRuntimeProcess(entry, item),
      )
      if (gameProcesses.length > 0) {
        switchRecompInputMode(entry, 'game')
      }
    } finally {
      entry.launcherInputWatchBusy = false
    }
  }, 1800)
  entry.launcherInputWatch.unref?.()
}

function switchRecompInputMode(entry, mode, options = {}) {
  if (!entry || !entry.isRecomp || !entry.inputSession || !entry.inputGameProfile) return false
  if (mode !== 'launcher' && mode !== 'game') return false
  if (entry.inputMode === mode) return false
  const profile =
    mode === 'launcher'
      ? metroInput.launcherProfile(entry.inputGameProfile)
      : entry.inputGameProfile
  if (!metroInput.applySessionProfile(entry.inputSession, profile)) return false
  entry.inputMode = mode
  entry.inputSession.mode = mode
  if (mode === 'launcher') {
    startLauncherInputWatch(`${entry.profileId}:${entry.gameId}`, entry)
  } else {
    stopLauncherInputWatch(entry)
  }
  void logGamepad(
    `[metro-input] ReComp launcher controls ${mode === 'launcher' ? 'on' : 'off'} for "${entry.title}"`,
  )
  if (options.notify !== false) {
    notifyInputMode(entry, mode, { auto: Boolean(options.auto) })
  }
  return true
}

function handleInputHotkey(entry, message) {
  if (!message) return
  const name = String(message.name || '')
  if (entry?.isBuiltinApp) {
    if (name === 'exit-webapp') {
      void closeBuiltinWebApp(entry)
    }
    return
  }
  if (name !== 'toggle-launcher') return
  if (!entry || !entry.isRecomp || !entry.inputSession) return
  const next = entry.inputMode === 'launcher' ? 'game' : 'launcher'
  switchRecompInputMode(entry, next)
}

function restoreGameInputMode(entry) {
  if (entry?.inputMode === 'launcher') switchRecompInputMode(entry, 'game')
}

// ------------------------------------------------------ built-in MetroX web apps

function forceCloseBuiltinWebApp(entry) {
  const key = entryKeyFor(entry)
  if (runningGames.get(key) !== entry || entry.finished) return
  const pid = Number(entry.child?.pid) || 0
  if (!pid) return
  try {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    })
    killer.on('error', () => {})
  } catch {
    try {
      entry.child?.kill()
    } catch {
      /* already gone */
    }
  }
}

async function closeBuiltinWebApp(entry) {
  if (!entry || entry.finished) return
  const key = entryKeyFor(entry)
  const pid = Number(entry.child?.pid) || 0
  void logGamepad(`[metro-webapp] closing ${entry.title} pid=${pid}`)
  forceCloseBuiltinWebApp(entry)
  setTimeout(() => {
    if (runningGames.get(key) === entry && !entry.finished) forceCloseBuiltinWebApp(entry)
  }, 2500).unref?.()
}

async function launchBuiltinWebApp(appId, profileId, gameId) {
  const def = webApps.get(appId)
  if (!def) return { ok: false, error: 'Unknown Metro web app.' }
  let inputSession = null
  let entry = null
  let key = ''
  try {
    let state = null
    try {
      state = await getProfileState()
    } catch {
      state = null
    }
    const targetProfileId = profileId || state?.activeId
    if (!targetProfileId) return { ok: false, error: 'No profile is active.' }
    const targetGameId = String(gameId || def.gameId)
    key = `${targetProfileId}:${targetGameId}`
    if (runningGames.has(key)) return { ok: false, error: `${def.title} is already open.` }

    const display = screen.getPrimaryDisplay()
    const resolved = webApps.resolve(appId, { displayBounds: display.bounds })
    if (!resolved.ok) return { ok: false, error: resolved.error }

    entry = {
      profileId: targetProfileId,
      gameId: targetGameId,
      title: def.title,
      executablePath: resolved.browserPath,
      startedAt: Date.now(),
      child: null,
      inputSession: null,
      inputGameProfile: null,
      inputMode: 'launcher',
      isRecomp: false,
      isBuiltinApp: true,
      builtinAppId: appId,
      finished: false,
      exitHandled: false,
      stopRequested: false,
      visible: false,
      visibleTimer: null,
      handoffPids: [],
      trackedPids: new Set(),
      handoffTimer: null,
      handoffScanning: false,
      launcherInputWatch: null,
      launcherInputWatchBusy: false,
    }

    try {
      const appProfile = metroInput.webAppProfile({
        id: 'metro-webapp',
        name: 'Metro Web App',
        virtualController: 'none',
      })
      inputSession = await metroInput.startInputSession({
        profile: appProfile,
        gameId: targetGameId,
        gameTitle: def.title,
        onHotkey: (message) => handleInputHotkey(entry, message),
      })
      if (inputSession) {
        inputSession.mode = 'launcher'
        entry.inputSession = inputSession
      }
    } catch (inputError) {
      void logGamepad(
        `[metro-webapp] controller mapping unavailable: ${inputError?.message || inputError}`,
      )
    }

    // Clear any orphaned browser process still holding the app's private
    // profile so the process spawned here is the one that owns the window.
    await killProfileBrowsers(resolved.profileDir)

    let child
    let spawnError = null
    try {
      child = spawn(resolved.browserPath, resolved.args, {
        cwd: path.dirname(resolved.browserPath),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
    } catch (error) {
      if (inputSession) {
        try {
          await metroInput.stopInputSession(inputSession)
        } catch {
          /* ignore cleanup failure */
        }
      }
      return {
        ok: false,
        error: `${def.title} could not be opened (${error instanceof Error ? error.message : String(error)}).`,
      }
    }
    child.once('error', (error) => {
      spawnError = error
    })
    const startedAt = Date.now()
    entry.child = child
    entry.startedAt = startedAt

    // Catch immediate browser failures (bad flags, profile permissions) before
    // telling MetroX that the app has launched.
    await sleepFor(700)
    if (spawnError || child.exitCode !== null) {
      if (inputSession) {
        try {
          await metroInput.stopInputSession(inputSession)
        } catch {
          /* ignore cleanup failure */
        }
      }
      const reason =
        (spawnError && spawnError.message) || `browser exited immediately (code ${child.exitCode})`
      return {
        ok: false,
        error: `${def.title} could not be opened in ${resolved.browser.kind === 'chrome' ? 'Google Chrome' : 'Microsoft Edge'} (${reason}).`,
      }
    }

    runningGames.set(key, entry)
    child.once('exit', (code, signal) => {
      void handleChildExit(key, entry, { code, signal })
    })
    child.once('error', (error) => {
      if (!entry.finished) void handleChildExit(key, entry, { error })
    })
    child.unref()
    entry.visibleTimer = setTimeout(() => {
      entry.visibleTimer = null
      if (!entry.finished) markEntryVisible(entry)
    }, 1200)
    void logGamepad(
      `[metro-webapp] launched "${def.title}" via ${resolved.browser.kind === 'chrome' ? 'Google Chrome' : 'Microsoft Edge'} (${resolved.tvLike ? 'TV UI' : 'standard UI'}) pid=${child.pid} profile=${resolved.profileDir}`,
    )
    return { ok: true }
  } catch (error) {
    if (inputSession) {
      try {
        await metroInput.stopInputSession(inputSession)
      } catch {
        /* ignore cleanup failure */
      }
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function trackHandoff(key, entry, processes) {
  rememberHandoffProcesses(entry, processes)
  // The launcher handed off to another process: if the controller was acting
  // as a launcher mouse, return it to the game's own mapping.
  restoreGameInputMode(entry)
  markEntryVisible(entry)

  clearHandoffTimer(entry)
  entry.handoffTimer = setInterval(async () => {
    if (entry.finished) {
      clearHandoffTimer(entry)
      return
    }
    if (entry.handoffScanning) return

    entry.handoffScanning = true
    try {
      const current = await scanForHandoff(entry)
      if (entry.finished || !current) return
      if (current.length === 0) {
        clearHandoffTimer(entry)
        void finishGameSession(key, entry)
        return
      }
      rememberHandoffProcesses(entry, current)
    } finally {
      entry.handoffScanning = false
    }
  }, 3000)
}

// A store launcher can start the real game a few seconds after its stub exits.
// Keep the session open while waiting so the play button does not flicker back.
async function waitForGameHandoff(key, entry, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let lastScanSucceeded = true

  while (!entry.finished && !entry.stopRequested && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    if (entry.finished || entry.stopRequested) return

    const processes = await scanForHandoff(entry)
    if (processes === null) {
      lastScanSucceeded = false
      continue
    }
    lastScanSucceeded = true
    if (processes.length > 0) {
      trackHandoff(key, entry, processes)
      return
    }
  }

  if (entry.finished || entry.stopRequested) return
  if (!lastScanSucceeded) {
    void finishGameSession(key, entry)
    return
  }

  void reportGameLaunchFailure(
    entry,
    `${entry.title} closed without starting the game.`,
    `Metro started the game, but it exited cleanly and no game process appeared in its folder within ${Math.round(timeoutMs / 1000)} seconds.\n\nThe game may use a third-party launcher that needs to be signed in or updated first. Open the game folder and start the launcher directly, finish any login or update it asks for, then launch the game from Metro again.`,
  )
  void finishGameSession(key, entry, { failed: true })
}

async function handleChildExit(key, entry, info) {
  if (entry.finished || entry.exitHandled) return
  entry.exitHandled = true
  const elapsedMs = Date.now() - entry.startedAt

  if (entry.stopRequested) {
    void finishGameSession(key, entry)
    return
  }

  // Built-in web app windows live in a dedicated browser process (or a launcher
  // stub that exits at once); finishing when that process exits is what returns
  // MetroX and avoids tracking browser renderer/GPU helper processes.
  if (entry.isBuiltinApp) {
    const exitedEarly = Date.now() - entry.startedAt < 3500
    const spawnCode = info.error ? String(info.error.code || '') : ''
    const exitCode = unsignedExitCode(info.code)
    if (exitedEarly && (info.error || exitCode !== 0)) {
      void reportGameLaunchFailure(
        entry,
        `${entry.title} could not be opened.`,
        info.error?.message ||
          `The browser app window closed before it opened (exit code ${exitCode}${spawnCode ? `, ${spawnCode}` : ''}).`,
      )
      void finishGameSession(key, entry, { failed: true })
    } else {
      void finishGameSession(key, entry)
    }
    return
  }

  // Third-party launchers often start the real game and exit immediately.
  const processes = await scanForHandoff(entry)
  if (entry.finished) return
  if (processes && processes.length > 0) {
    trackHandoff(key, entry, processes)
    return
  }

  if (info.error) {
    const spawnCode = String(info.error.code || '')
    const reasons = {
      ENOENT: 'The game executable could not be found.',
      EACCES: 'Windows denied access to the game executable.',
      EPERM: 'Windows denied access to the game executable.',
      UNKNOWN: 'Windows could not start the game executable.',
    }
    void reportGameLaunchFailure(
      entry,
      `${entry.title} could not be started.`,
      `${reasons[spawnCode] || info.error.message || 'Windows could not start the game executable.'}\n\nThis is often caused by security software blocking the file or a required dependency being missing. Try starting the game directly from its folder to see whether Windows asks for elevated rights, and allow the game in your antivirus.`,
    )
    void finishGameSession(key, entry, { failed: true })
    return
  }

  const exitCode = unsignedExitCode(info.code)
  if (exitCode === 0) {
    if (elapsedMs < EARLY_EXIT_WINDOW_MS) {
      // Give a store client or launcher time to start the real game.
      markEntryVisible(entry)
      void waitForGameHandoff(key, entry, 20000)
      return
    }
    void finishGameSession(key, entry)
    return
  }

  if (elapsedMs < EARLY_EXIT_WINDOW_MS) {
    const described = describeGameExit(info.code, info.signal)
    void reportGameLaunchFailure(
      entry,
      `${entry.title} stopped before its window appeared.`,
      `The game exited after ${formatLaunchDuration(elapsedMs)}${described.codeHex ? ` with code ${described.codeHex}` : ''}.\n\n${described.reason}\n\n${described.hint}`,
    )
    void finishGameSession(key, entry, { failed: true })
    return
  }

  void finishGameSession(key, entry)
}

async function finishGameSession(key, entry, options = {}) {
  if (entry.finished) return
  entry.finished = true
  stopLauncherInputWatch(entry)
  const returnToMetroX = Boolean(entry.returnToMetroX)
  entry.returnToMetroX = false
  if (returnToMetroX) {
    // Bring MetroX back immediately when a MetroX-launched game closes; the
    // remaining save/achievement work runs in the background.
    void restoreMetroXAfterGame()
  }
  if (entry.visibleTimer) {
    clearTimeout(entry.visibleTimer)
    entry.visibleTimer = null
  }
  clearHandoffTimer(entry)
  if (entry.recompAchievements) {
    const achSession = entry.recompAchievements
    entry.recompAchievements = null
    try {
      await metroAchievements.endSession(achSession)
    } catch {
      /* achievement channel cleanup is best effort */
    }
  }
  if (entry.inputSession) {
    const session = entry.inputSession
    entry.inputSession = null
    try {
      await metroInput.stopInputSession(session)
    } catch {
      /* controller mapping cleanup is best effort */
    }
  }
  runningGames.delete(key)
  broadcastRunningGames()

  // A launch that never produced a running game should not add play time or
  // trigger an exit save scan. Built-in web apps are not library entries.
  if (options.failed || entry.isBuiltinApp) return

  const seconds = Math.round((Date.now() - entry.startedAt) / 1000)
  if (seconds >= 1) {
    try {
      await updateGameStats(entry.profileId, entry.gameId, (game) => ({
        ...game,
        totalPlaySeconds: (game.totalPlaySeconds ?? 0) + seconds,
      }))
    } catch {
      /* play time is best effort */
    }
  }

  // Give the game a moment to flush its save files before scanning. Steam
  // updates its achievement stats at the same time, so refresh this game's
  // achievements while the save scan runs.
  await new Promise((resolve) => setTimeout(resolve, 2500))
  await Promise.all([
    queueAchievementSync(entry.profileId, entry.gameId, { force: !entry.isRecomp }).catch(() => {}),
    runGameExitSaveBackup(entry.profileId, entry.gameId, entry.title),
  ])
}

async function launchGame(profileId, gameId, executablePath, options = {}) {
  let state = null
  try {
    state = await getProfileState()
  } catch {
    /* fall back to the supplied profile id */
  }
  const targetProfileId = profileId || state?.activeId

  let gameTitle = 'This game'
  let libraryGame = null
  if (targetProfileId) {
    try {
      const games = await readLibraryFile(targetProfileId)
      libraryGame = games.find((game) => game.id === gameId) ?? null
      if (libraryGame?.title) gameTitle = libraryGame.title
    } catch {
      /* the dialog falls back to the executable name */
    }
  }
  if (gameTitle === 'This game' && executablePath && typeof executablePath === 'string') {
    gameTitle = path.basename(executablePath, path.extname(executablePath)) || gameTitle
  }

  const fail = async (error, detail) => {
    void reportGameLaunchFailure(
      { title: gameTitle, executablePath },
      `${gameTitle} could not be started.`,
      detail,
    )
    return { ok: false, error }
  }

  if (!executablePath || typeof executablePath !== 'string') {
    return { ok: false, error: 'No executable path was provided.' }
  }

  let fileStat
  try {
    fileStat = await fs.stat(executablePath)
  } catch {
    return fail(
      'The game file no longer exists at this path.',
      'Metro could not find the executable at the saved path. The game may have been moved, deleted, or renamed. Use "Open game folder" to check, then edit the game and pick the executable again.',
    )
  }
  if (!fileStat.isFile()) {
    return fail(
      'That path is a folder, not a game executable.',
      "Metro needs the game's .exe file, not the folder that contains it. Edit the game and select the executable inside the folder.",
    )
  }

  if (!targetProfileId) {
    return { ok: false, error: 'No profile is active.' }
  }

  let inputSession = null
  let entry = null
  let recompAchievementSession = null
  try {
    const key = `${targetProfileId}:${gameId}`
    if (runningGames.has(key)) {
      return { ok: false, error: 'This game is already running.' }
    }

    const isRecomp = libraryGame?.category === 'recomp'
    // Refresh the ReComp's achievement list (cached when offline) so the game's
    // unlocks have library entries to land on.
    if (isRecomp) {
      try {
        await Promise.race([
          queueAchievementSync(targetProfileId, gameId, { force: false }),
          new Promise((resolve) => setTimeout(resolve, 5000)),
        ])
        const refreshed = (await readLibraryFile(targetProfileId)).find((item) => item.id === gameId)
        if (refreshed) libraryGame = refreshed
      } catch {
        /* the launch still works without achievement metadata */
      }
    }
    entry = {
      profileId: targetProfileId,
      gameId,
      title: gameTitle,
      executablePath,
      startedAt: Date.now(),
      child: null,
      inputSession: null,
      inputGameProfile: null,
      inputMode: 'game',
      recompAchievements: null,
      isRecomp,
      finished: false,
      exitHandled: false,
      stopRequested: false,
      visible: false,
      visibleTimer: null,
      handoffPids: [],
      trackedPids: new Set(),
      handoffTimer: null,
      handoffScanning: false,
      launcherInputWatch: null,
      launcherInputWatchBusy: false,
    }

    try {
      const inputProfile = await metroInput.resolveProfileForGame(gameId, {
        controllerSupport: libraryGame?.controllerSupport,
        playstationSupport: libraryGame?.playstationSupport,
      })
      if (inputProfile) {
        entry.inputGameProfile = inputProfile
        inputSession = await metroInput.startInputSession({
          profile: inputProfile,
          gameId,
          gameTitle,
          onHotkey: (message) => handleInputHotkey(entry, message),
        })
        entry.inputSession = inputSession
        // Many ReComp builds open their own launcher window before the game
        // (Bloodborne.Launcher.exe, ReCompLauncher.exe, ...). Start those with
        // the launcher mouse-and-keys mapping so the controller can navigate
        // the launcher right away; the launcher watch switches to the game's
        // own mapping as soon as the game process starts.
        if (isRecomp && inputSession && isLauncherExecutable(executablePath, libraryGame?.recomp)) {
          if (switchRecompInputMode(entry, 'launcher', { auto: true })) {
            void logGamepad(`[metro-input] ReComp launcher started in mouse & keys mode for "${gameTitle}"`)
          }
        }
      }
    } catch (inputError) {
      void logGamepad(
        `[metro-input] controller profile setup failed: ${inputError?.message || String(inputError)}`,
      )
    }

    if (isRecomp && libraryGame) {
      try {
        recompAchievementSession = await metroAchievements.prepareSession({
          profileId: targetProfileId,
          gameId,
          title: gameTitle,
          coverUrl: libraryGame.coverUrl,
          executablePath,
          game: libraryGame,
        })
        entry.recompAchievements = recompAchievementSession
      } catch (achievementError) {
        void logGamepad(
          `[metro-achievements] session setup failed: ${achievementError?.message || String(achievementError)}`,
        )
      }
    }

    const cwd = path.dirname(executablePath)
    const spawnEnv = recompAchievementSession?.env
      ? { ...process.env, ...recompAchievementSession.env }
      : undefined
    const spawnOptions = {
      cwd,
      detached: true,
      stdio: 'ignore',
      shell: false,
      ...(spawnEnv ? { env: spawnEnv } : {}),
    }
    const child = /\.(bat|cmd)$/i.test(executablePath)
      ? spawn('cmd.exe', ['/c', executablePath], spawnOptions)
      : spawn(executablePath, [], spawnOptions)

    const startedAt = Date.now()
    entry.startedAt = startedAt
    entry.child = child
    runningGames.set(key, entry)
    child.once('error', (error) => {
      void handleChildExit(key, entry, { error })
    })
    child.once('exit', (code, signal) => {
      void handleChildExit(key, entry, { code, signal })
    })
    child.unref()

    // Do not flash PLAY -> STOP until the process has survived the first
    // moments. A failed launch goes straight to an error dialog instead.
    entry.visibleTimer = setTimeout(() => {
      entry.visibleTimer = null
      if (!entry.finished) markEntryVisible(entry)
    }, 1500)

    try {
      await updateGameStats(targetProfileId, gameId, (game) => ({
        ...game,
        lastPlayed: new Date(startedAt).toISOString(),
        totalPlaySeconds: game.totalPlaySeconds ?? 0,
        achievements: game.achievements ?? [],
      }))
    } catch {
      /* launching still succeeds if stats can't be written */
    }

    // MetroX shows the fullscreen title-card launch splash instead of the
    // separate "LAUNCHED" toast window.
    if (!options?.suppressToast) showLaunchToast(gameTitle, libraryGame?.coverUrl)

    return { ok: true }
  } catch (error) {
    if (recompAchievementSession) {
      try {
        await metroAchievements.endSession(recompAchievementSession)
      } catch {
        /* ignore achievement cleanup during launch failure */
      }
      if (entry) entry.recompAchievements = null
    }
    if (inputSession) {
      try {
        await metroInput.stopInputSession(inputSession)
      } catch {
        /* ignore cleanup failure during launch failure */
      }
    }
    return fail(
      'The game could not be started.',
      `${error instanceof Error ? error.message : String(error)}\n\nWindows could not create the game process. Check that the file is still accessible and not blocked by security software.`,
    )
  }
}

ipcMain.handle('game:launch', (_event, profileId, gameId, executablePath, options) =>
  launchGame(profileId, gameId, executablePath, options || {}),
)

/**
 * Launches a game requested by a Metro desktop shortcut. The game is matched
 * against the profile libraries by executable path so its per-game controller
 * profile, play time and save backups still apply; if it was removed from the
 * library, the executable is launched under the active profile.
 */
async function launchGameFromShortcut(executablePath) {
  const raw = normalizeCommandLinePath(executablePath)
  if (!raw) return { ok: false, error: 'No game path was provided by the shortcut.' }
  let resolved = raw
  try {
    resolved = path.resolve(raw)
  } catch {
    /* use the supplied path */
  }

  let state = null
  try {
    state = await getProfileState()
  } catch {
    state = null
  }
  if (!state || !state.activeId) {
    return { ok: false, error: 'No profile is active.' }
  }

  const profileIds = []
  if (Array.isArray(state.profiles)) {
    for (const profile of state.profiles) {
      if (profile && typeof profile.id === 'string' && profile.id) profileIds.push(profile.id)
    }
  }
  const orderedIds = [state.activeId, ...profileIds.filter((id) => id !== state.activeId)]
  const wanted = normalizePathForCompare(resolved)
  for (const profileId of orderedIds) {
    let games = []
    try {
      games = await readLibraryFile(profileId)
    } catch {
      games = []
    }
    const match = games.find(
      (game) =>
        game &&
        typeof game.executablePath === 'string' &&
        game.executablePath.trim() &&
        normalizePathForCompare(game.executablePath) === wanted,
    )
    if (match) {
      return launchGame(profileId, match.id, resolved)
    }
  }

  // The shortcut outlived the library entry: still run it through Metro so
  // the launcher process is always open first.
  const fallbackId = `shortcut:${wanted}`
  return launchGame(state.activeId, fallbackId, resolved)
}

ipcMain.handle('game:stop', async (_event, profileId, gameId) => {
  try {
    const state = await getProfileState()
    const targetProfileId = profileId || state.activeId
    const key = `${targetProfileId}:${gameId}`
    const entry = runningGames.get(key)
    if (!entry) return { ok: false, error: 'This game is not running.' }

    entry.stopRequested = true
    const pids = new Set()
    for (const pid of entry.handoffPids ?? []) {
      if (Number.isInteger(pid) && pid > 0) pids.add(pid)
    }
    for (const pid of entry.trackedPids ?? []) {
      if (Number.isInteger(pid) && pid > 0) pids.add(pid)
    }
    if (entry.child?.pid) pids.add(entry.child.pid)

    if (process.platform === 'win32' && pids.size > 0) {
      await Promise.all(
        [...pids].map(
          (pid) =>
            new Promise((resolve) => {
              const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
                windowsHide: true,
                stdio: 'ignore',
              })
              killer.once('error', () => resolve())
              killer.once('exit', () => resolve())
            }),
        ),
      )
    } else if (entry.child?.pid) {
      try {
        entry.child.kill('SIGKILL')
      } catch {
        /* process already exited */
      }
    }

    // The exit event normally finalizes the session. This is a fallback for
    // processes that ignore the kill or whose exit event is never delivered.
    setTimeout(() => {
      if (runningGames.get(key) === entry) void finishGameSession(key, entry)
    }, 5000)

    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('game:running', () => runningGamesSnapshot())
ipcMain.handle('game:launch-failures', () => [...recentLaunchFailures])

ipcMain.handle('game:backup-status', async () => {
  await loadGameBackupStatuses()
  return gameBackupStatusesSnapshot()
})

ipcMain.handle('game:reveal', (_event, targetPath) => {
  if (!targetPath) return false
  shell.showItemInFolder(targetPath)
  return true
})

ipcMain.handle('game:open-folder', async (_event, targetPath) => {
  if (!targetPath) return false
  const result = await shell.openPath(path.dirname(targetPath))
  return result === ''
})

const SHORTCUT_DESCRIPTION_SUFFIX = ' - added by Metro'

function normalizePathForCompare(value) {
  try {
    return path.resolve(String(value || '')).replace(/[\\/]+$/, '').toLowerCase()
  } catch {
    return String(value || '').replace(/[\\/]+$/, '').toLowerCase()
  }
}

function normalizeCommandLinePath(value) {
  let text = String(value || '').trim()
  if (text.length > 1 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1)
  return text.trim()
}

/** Reads the game executable path out of `--launch-game "<path>"` arguments. */
function gamePathFromCommandLine(argv) {
  if (!Array.isArray(argv)) return null
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] ?? '')
    if (arg === '--launch-game') {
      // Chromium may insert its own --switches between the flag and the game
      // path when Electron re-parses a second-instance command line.
      for (let next = index + 1; next < argv.length; next += 1) {
        const candidate = normalizeCommandLinePath(argv[next])
        if (!candidate || candidate.startsWith('--')) continue
        return candidate
      }
    } else if (arg.startsWith('--launch-game=')) {
      const value = normalizeCommandLinePath(arg.slice('--launch-game='.length))
      if (value) return value
    }
  }
  return null
}

function shortcutLaunchArgs(executablePath) {
  return `--launch-game="${String(executablePath).replace(/"/g, '')}"`
}

/** Reads the game path from a shortcut's raw Arguments string. */
function gamePathFromShortcutArgs(argsText) {
  const match = /(?:^|\s)--launch-game(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(String(argsText || ''))
  if (!match) return null
  const value = (match[1] || match[2] || match[3] || '').trim()
  return value || null
}

/** Returns the game path a Metro shortcut launches, for both current and legacy shortcuts. */
function gamePathFromShortcutDetails(details) {
  if (!details || typeof details !== 'object') return null
  const fromArgs = gamePathFromShortcutArgs(details.args)
  if (fromArgs) return fromArgs
  const description = typeof details.description === 'string' ? details.description : ''
  const target = typeof details.target === 'string' ? details.target : ''
  if (
    target &&
    description.endsWith(SHORTCUT_DESCRIPTION_SUFFIX) &&
    normalizePathForCompare(target) !== normalizePathForCompare(process.execPath)
  ) {
    return target
  }
  return null
}

/**
 * Desktop shortcuts created by Metro target Metro.exe and ask the running (or
 * freshly started) Metro to launch the game, so Metro is always open before a
 * game starts and its controller/play-time features stay active.
 */
function writeGameShortcut(shortcutPath, title, executablePath, operation = 'create') {
  return shell.writeShortcutLink(shortcutPath, operation, {
    target: process.execPath,
    args: shortcutLaunchArgs(executablePath),
    cwd: path.dirname(process.execPath),
    description: `Play ${title}${SHORTCUT_DESCRIPTION_SUFFIX}`,
    icon: executablePath,
    iconIndex: 0,
  })
}

/** Rewrites older Metro desktop shortcuts (direct-to-game-exe) to launch through Metro. */
async function migrateLegacyDesktopShortcuts() {
  if (process.platform !== 'win32') return 0
  const desktopPath = app.getPath('desktop')
  let entries = []
  try {
    entries = await fs.readdir(desktopPath, { withFileTypes: true })
  } catch {
    return 0
  }
  let migrated = 0
  for (const entry of entries) {
    if (!entry.isFile() || !/\.lnk$/i.test(entry.name)) continue
    const shortcutPath = path.join(desktopPath, entry.name)
    let details = null
    try {
      details = shell.readShortcutLink(shortcutPath)
    } catch {
      continue
    }
    if (
      !details ||
      typeof details.description !== 'string' ||
      !details.description.endsWith(SHORTCUT_DESCRIPTION_SUFFIX)
    ) {
      continue
    }
    const target = typeof details.target === 'string' ? details.target : ''
    if (!target || normalizePathForCompare(target) === normalizePathForCompare(process.execPath)) continue
    if (gamePathFromShortcutArgs(details.args)) continue
    try {
      const stat = await fs.stat(target)
      if (!stat.isFile()) continue
    } catch {
      continue
    }
    try {
      const title =
        details.description
          .slice(0, -SHORTCUT_DESCRIPTION_SUFFIX.length)
          .replace(/^Play\s+/i, '')
          .trim() || path.basename(target, path.extname(target))
      if (writeGameShortcut(shortcutPath, title, target, 'replace')) migrated += 1
    } catch {
      /* one locked or unreadable shortcut must not stop the others */
    }
  }
  return migrated
}

ipcMain.handle('game:create-shortcut', async (_event, title, executablePath) => {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Desktop shortcuts are only supported on Windows.' }
  }
  if (!executablePath || typeof executablePath !== 'string') {
    return { ok: false, error: 'No executable path was provided.' }
  }

  const target = path.resolve(executablePath)
  try {
    await fs.access(target)
  } catch {
    return { ok: false, error: 'The game file no longer exists at this path.' }
  }

  const gameTitle = String(title ?? '').trim() || path.basename(target, path.extname(target))
  const safeTitle =
    gameTitle
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '')
      .slice(0, 80) || 'Game'
  const desktopPath = app.getPath('desktop')

  try {
    await fs.mkdir(desktopPath, { recursive: true })

    let shortcutPath = path.join(desktopPath, `${safeTitle}.lnk`)
    let counter = 2
    for (;;) {
      try {
        await fs.access(shortcutPath)
        let existing = null
        try {
          existing = shell.readShortcutLink(shortcutPath)
        } catch {
          existing = null
        }
        const existingGamePath = existing ? gamePathFromShortcutDetails(existing) : null
        if (
          existingGamePath &&
          normalizePathForCompare(existingGamePath) === normalizePathForCompare(target)
        ) {
          break
        }
        shortcutPath = path.join(desktopPath, `${safeTitle} (${counter}).lnk`)
        counter += 1
      } catch {
        break
      }
    }

    const created = writeGameShortcut(shortcutPath, gameTitle, target, 'create')
    if (!created) {
      return { ok: false, error: 'Windows could not create the desktop shortcut.' }
    }
    return { ok: true, path: shortcutPath }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('app:version', () => app.getVersion())

ipcMain.handle('update:status', () => currentUpdateStatus())
ipcMain.handle('update:check', () => checkForUpdates(true))
ipcMain.handle('update:install', () => {
  if (!installUpdate()) return { ok: false, error: 'No update is ready to install yet.' }
  return { ok: true }
})

ipcMain.handle('app:user-data-path', () => userDataPath)

ipcMain.handle('app:storage-info', async () => {
  let entries = []
  try {
    entries = await fs.readdir(userDataPath, { withFileTypes: true })
  } catch {
    /* empty data folder */
  }

  let profiles = 0
  let libraries = 0
  let wishlists = 0
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const fullPath = path.join(userDataPath, entry.name)
    if (entry.name === 'profiles.json') {
      profiles += await pathSize(fullPath)
    } else if (/^library(-.+)?\.json$/.test(entry.name)) {
      libraries += await pathSize(fullPath)
    } else if (/^wishlist-.+\.json$/.test(entry.name)) {
      wishlists += await pathSize(fullPath)
    }
  }

  const achievements = await pathSize(achievementCachePath)
  let freeBytes = null
  let driveTotalBytes = null
  if (typeof fs.statfs === 'function') {
    try {
      const stats = await fs.statfs(userDataPath)
      freeBytes = Number(stats.bsize) * Number(stats.bavail)
      driveTotalBytes = Number(stats.bsize) * Number(stats.blocks)
    } catch {
      /* statfs unsupported */
    }
  }

  return {
    path: userDataPath,
    totalBytes: profiles + libraries + wishlists + achievements,
    breakdown: { profiles, libraries, wishlists, achievements },
    freeBytes,
    driveTotalBytes,
  }
})

ipcMain.handle('app:open-user-data', async () => {
  try {
    const error = await shell.openPath(userDataPath)
    return error === ''
  } catch {
    return false
  }
})

ipcMain.handle('app:clear-achievement-cache', async () => {
  try {
    await fs.rm(achievementCachePath, { recursive: true, force: true })
    await fs.mkdir(achievementCachePath, { recursive: true })
    // Drop the in-memory copies too, otherwise the next sync keeps using the
    // definitions that were just deleted until Metro restarts.
    clearCaches()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

// ----------------------------------------------------------------- window

function sleepFor(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Enter fullscreen on a window that may be minimized or freshly restored.
// Electron/Windows can drop a setFullScreen(true) issued while minimized, so
// callers restore the window first and check the resulting state here.
async function ensureFullscreen(win) {
  if (!win || win.isDestroyed()) return false
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (win.isDestroyed()) return false
    if (win.isFullScreen()) return true
    const settled = waitForWindowTransition(win, 'enter-full-screen', 650)
    try {
      win.setFullScreen(true)
    } catch {
      /* retry below */
    }
    await Promise.race([settled, sleepFor(700)])
    if (win.isDestroyed()) return false
    if (win.isFullScreen()) return true
    await sleepFor(60)
  }
  return !win.isDestroyed() && win.isFullScreen()
}

function waitForWindowTransition(win, eventName, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    let timer = null
    const finish = () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      win.removeListener(eventName, finish)
      resolve()
    }
    win.once(eventName, finish)
    timer = setTimeout(finish, timeoutMs)
  })
}

// Fade the fullscreen MetroX cover artwork away over the game window that just
// took focus. The window stays always-on-top while fading so the desktop can
// never peek through between the cover and the game.
async function fadeWindowForGame(win, durationMs) {
  const duration = Math.min(1600, Math.max(0, Number(durationMs) || 0))
  if (duration <= 0) {
    win.setOpacity(0)
    return
  }
  const started = Date.now()
  win.setOpacity(1)
  while (!win.isDestroyed()) {
    const progress = Math.min(1, (Date.now() - started) / duration)
    const eased = progress * progress * (3 - 2 * progress)
    win.setOpacity(Math.max(0, 1 - eased))
    if (progress >= 1) break
    await sleepFor(16)
  }
}

function stopGameFocusWatcher() {
  const watcher = gameFocusWatcher
  gameFocusWatcher = null
  if (!watcher) return
  try {
    watcher.kill()
  } catch {
    /* already gone */
  }
}

function startGameFocusWatcher(profileId, gameId) {
  stopGameFocusWatcher()
  const entry = runningGames.get(`${profileId}:${gameId}`)
  const childPid = Number(entry?.child?.pid) || 0
  const folder = entry?.executablePath ? path.dirname(entry.executablePath) : ''
  if (!entry || (!childPid && !folder)) return false
  if (process.platform !== 'win32') return false
  const folderLiteral = `'${String(folder).replace(/'/g, "''")}'`
  const script = [
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class MetroFocusNative {',
    '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
    '}',
    "'@",
    `$targetPid = ${childPid}`,
    `$folder = ${folderLiteral}`,
    '$deadline = (Get-Date).AddSeconds(90)',
    'while ((Get-Date) -lt $deadline) {',
    '  $h = [MetroFocusNative]::GetForegroundWindow()',
    '  if ($h -ne [IntPtr]::Zero) {',
    '    [uint32]$fgPid = 0',
    '    [void][MetroFocusNative]::GetWindowThreadProcessId($h, [ref]$fgPid)',
    "    if ($targetPid -gt 0 -and $fgPid -eq $targetPid) { Write-Output 'MATCH'; break }",
    '    if ($folder) {',
    '      try {',
    '        $proc = Get-Process -Id $fgPid -ErrorAction Stop',
    "        if ($proc.Path -and $proc.Path.StartsWith($folder, [System.StringComparison]::OrdinalIgnoreCase)) { Write-Output 'MATCH'; break }",
    '      } catch {}',
    '    }',
    '  }',
    '  Start-Sleep -Milliseconds 100',
    '}',
  ].join('\n')
  let watcher
  try {
    watcher = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    )
  } catch {
    return false
  }
  gameFocusWatcher = watcher
  watcher.stdout.on('data', (chunk) => {
    if (!String(chunk).includes('MATCH')) return
    if (gameFocusWatcher !== watcher) return
    stopGameFocusWatcher()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('game:window-focused', { gameId })
    }
  })
  watcher.once('exit', () => {
    if (gameFocusWatcher === watcher) gameFocusWatcher = null
  })
  watcher.once('error', () => {
    if (gameFocusWatcher === watcher) gameFocusWatcher = null
  })
  return true
}

ipcMain.handle('window:watch-game-focus', (_event, profileId, gameId) => {
  try {
    return startGameFocusWatcher(String(profileId || ''), String(gameId || ''))
  } catch {
    return false
  }
})
ipcMain.handle('window:stop-game-focus-watch', () => {
  stopGameFocusWatcher()
  return true
})

ipcMain.handle('window:hold-launch-splash', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  if (!win || win.isDestroyed()) return false
  win.setAlwaysOnTop(true, 'screen-saver')
  win.moveTop()
  return true
})
ipcMain.handle('window:release-launch-splash', (event) => {
  stopGameFocusWatcher()
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  if (!win || win.isDestroyed()) return false
  win.setIgnoreMouseEvents(false)
  win.setAlwaysOnTop(false)
  win.setOpacity(1)
  return true
})
// Console-style return to MetroX: after a game launched from MetroX closes,
// restore and focus the launcher fullscreen with the mounted MetroX UI. Wait
// for a handoff fade/minimize to finish first so a very short game cannot be
// minimized after this restore runs.
async function restoreMetroXAfterGame() {
  if (isQuitting) return
  if (activeMetroXHandoff) {
    try {
      await activeMetroXHandoff
    } catch {
      /* handoff failure is handled by its own fallback */
    }
  }
  if (isQuitting) return
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  try {
    win.setIgnoreMouseEvents(false)
    win.setOpacity(0)
    // Stay above the closing game/desktop while handing focus back to MetroX.
    win.setAlwaysOnTop(true, 'screen-saver')
    // Restore first while the window is still fully transparent, then enter
    // fullscreen. Asking a minimized window to go fullscreen can be ignored by
    // Windows, which then surfaces MetroX later as a smaller windowed app over
    // the closing game.
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.showInactive()
    await sleepFor(40)
    if (win.isDestroyed()) return
    const fullscreen = await ensureFullscreen(win)
    if (win.isDestroyed()) return
    if (!fullscreen) {
      try {
        win.maximize()
      } catch {
        /* best effort */
      }
    }
    win.moveTop()
    win.show()
    win.focus()
    await sleepFor(45)
    if (!win.isDestroyed()) {
      win.setOpacity(1)
      win.moveTop()
      win.focus()
      for (let attempt = 0; attempt < 8 && !win.isDestroyed() && !win.isFocused(); attempt += 1) {
        await sleepFor(50)
        if (win.isDestroyed()) break
        win.moveTop()
        win.focus()
      }
      if (!win.isDestroyed() && !win.isFullScreen()) {
        // A late focus change can take the window out of fullscreen; put it
        // back before lifting the always-on-top cover.
        await ensureFullscreen(win)
      }
      if (!win.isDestroyed()) {
        win.setAlwaysOnTop(false)
        win.setIgnoreMouseEvents(false)
        win.focus()
      }
    }
  } catch {
    if (!win.isDestroyed()) {
      try {
        win.setAlwaysOnTop(false)
        win.setIgnoreMouseEvents(false)
        win.setOpacity(1)
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      } catch {
        /* best effort */
      }
    }
  }
}

ipcMain.handle('window:handoff-to-game', async (event, options = {}) => {
  stopGameFocusWatcher()
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  if (!win || win.isDestroyed()) return false
  const profileId = typeof options?.profileId === 'string' ? options.profileId : ''
  const gameId = typeof options?.gameId === 'string' ? options.gameId : ''
  if (profileId && gameId) {
    const entry = runningGames.get(`${profileId}:${gameId}`)
    if (entry) entry.returnToMetroX = true
  }
  const work = (async () => {
    try {
      // Keep the cover above the incoming game while it fades out, revealing
      // the already-focused game underneath instead of the desktop.
      win.setAlwaysOnTop(true, 'screen-saver')
      win.moveTop()
      win.setIgnoreMouseEvents(true)
      await fadeWindowForGame(win, options?.fadeMs)
      if (win.isDestroyed()) return false
      await sleepFor(16)
      if (win.isDestroyed()) return false
      // Opacity is 0 while the window is minimized, so the window manager
      // never paints the desktop or launcher. Keep the fullscreen state until
      // restoreMetroXAfterGame explicitly restores it: restoring the previous
      // windowed size here left the minimized window one taskbar click away
      // from showing a smaller MetroX on top of the game.
      win.minimize()
      await sleepFor(40)
      if (!win.isDestroyed()) {
        win.setAlwaysOnTop(false)
        win.setIgnoreMouseEvents(false)
        win.setOpacity(1)
      }
      return true
    } catch {
      if (!win.isDestroyed()) {
        try {
          win.setAlwaysOnTop(false)
          win.setIgnoreMouseEvents(false)
          win.setOpacity(1)
          win.minimize()
        } catch {
          /* best effort */
        }
      }
      return false
    }
  })()
  activeMetroXHandoff = work
  try {
    return await work
  } finally {
    if (activeMetroXHandoff === work) activeMetroXHandoff = null
  }
})

ipcMain.handle('window:clear-metrox-return', () => {
  for (const entry of runningGames.values()) entry.returnToMetroX = false
  return true
})

ipcMain.handle('window:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.minimize()
  }
})
ipcMain.handle('window:toggle-maximize', () => {
  if (!mainWindow) return
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow.maximize()
  }
})
ipcMain.handle('window:close', () => mainWindow?.close())
ipcMain.handle('window:show-fullscreen-cover', async (event, accent) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  try {
    await prepareLaunchCover()
    if (!launchCover || launchCover.isDestroyed()) return false
    const bounds =
      win && !win.isDestroyed()
        ? screen.getDisplayMatching(win.getBounds()).bounds
        : screen.getPrimaryDisplay().bounds
    const currentBounds = launchCover.getBounds()
    const resized =
      currentBounds.x !== bounds.x ||
      currentBounds.y !== bounds.y ||
      currentBounds.width !== bounds.width ||
      currentBounds.height !== bounds.height
    if (resized) launchCover.setBounds(bounds)
    const accentColor =
      typeof accent === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(accent)
        ? accent
        : LAUNCH_COVER_ACCENT
    await launchCover.webContents
      .executeJavaScript(
        `document.documentElement.style.setProperty('--accent', ${JSON.stringify(accentColor)}); true`,
      )
      .catch(() => undefined)
    // If anything hid the curtain, show it fully transparent and let it paint
    // at the target bounds before revealing it.
    if (!launchCover.isVisible()) {
      // Show the curtain fully transparent first and let it paint at the
      // display bounds, then reveal it before the main window switches to
      // fullscreen. Showing a hidden window opaque can flash white for a
      // frame on Windows.
      launchCover.setOpacity(0)
      launchCover.setIgnoreMouseEvents(true)
      launchCover.setAlwaysOnTop(true, 'screen-saver')
      const shown = new Promise((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          launchCover.removeListener('show', onShow)
          resolve()
        }
        const onShow = () => finish()
        launchCover.once('show', onShow)
        launchCover.showInactive()
        setTimeout(finish, 400)
      })
      launchCover.moveTop()
      await shown
      await new Promise((resolve) => setTimeout(resolve, resized ? 100 : 60))
      if (resized) {
        await launchCover.webContents
          .executeJavaScript(
            'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
          )
          .catch(() => undefined)
      }
    } else if (resized) {
      // Give a mapped curtain time to repaint at its new display bounds while
      // it is still fully transparent.
      await new Promise((resolve) => setTimeout(resolve, 100))
      await launchCover.webContents
        .executeJavaScript(
          'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
        )
        .catch(() => undefined)
    }
    launchCover.setIgnoreMouseEvents(false)
    launchCover.setAlwaysOnTop(true, 'screen-saver')
    launchCover.moveTop()
    launchCover.setOpacity(1)
    // Give the compositor a frame to present the curtain before the caller
    // switches the main window to fullscreen.
    await new Promise((resolve) => setTimeout(resolve, 30))
    // The owner is occluded by the curtain while it switches to fullscreen;
    // keep its frames and timers running so the intro is ready underneath.
    if (win && !win.isDestroyed()) {
      launchCoverOwner = win
      win.webContents.setBackgroundThrottling(false)
    }
    return true
  } catch {
    return false
  }
})
ipcMain.handle('window:hide-fullscreen-cover', () => {
  hideLaunchCover()
  return true
})
ipcMain.handle('window:set-fullscreen', (event, fullscreen) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  if (!win || win.isDestroyed()) return false
  const target = Boolean(fullscreen)
  if (win.isFullScreen() !== target) win.setFullScreen(target)
  return win.isFullScreen()
})
ipcMain.handle('window:is-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
  return Boolean(win && !win.isDestroyed() && win.isFullScreen())
})

ipcMain.handle('gamepad:log', async (_event, message) => {
  const text = typeof message === 'string' ? message.slice(0, 600) : ''
  if (text) await logGamepad(text)
})

ipcMain.handle('hid:request-playstation', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return false
  try {
    const granted = await win.webContents.executeJavaScript(
      'typeof window.__metroxRequestPlayStationHid === "function" ? window.__metroxRequestPlayStationHid() : false',
      true,
    )
    if (granted) await logGamepad('PlayStation HID granted for controller rumble')
    return Boolean(granted)
  } catch (error) {
    await logGamepad(
      `PlayStation HID request failed: ${String(error && error.message ? error.message : error).slice(0, 200)}`,
    )
    return false
  }
})
