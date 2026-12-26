import type { AppPreferences, CoverArtResult, Game, GameBackupStatus, GameInfoResult, LaunchFailure, LauncherAPI, NativeControllerState, Profile, ProfileState, RecompCatalogResult, RecompCoverResult, RunningGame, SaveBackupSettings, SaveBackupSettingsInput, SteamSearchResult, UpdateStatus, WishlistItem } from './types'
import { defaultInputConfig, normalizeInputConfig } from './input-profiles'

const STORAGE_KEY = 'metro-launcher-library'
const PROFILES_KEY = 'metro-launcher-profiles'
const PROFILE_COLORS = ['#66c0f4', '#8bc34a', '#f5c542', '#c77dff', '#ff8a65', '#4dd0e1']
const BROWSER_VERSION = `${__APP_VERSION__} (browser preview)`

function libraryKey(profileId: string) {
  return `metro-launcher-library-${profileId}`
}

function wishlistKey(profileId: string) {
  return `metro-launcher-wishlist-${profileId}`
}

function readBrowserLibrary() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as Game[]) : []
  } catch {
    return [] as Game[]
  }
}

function readProfiles(): ProfileState {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ProfileState
      if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0 && parsed.activeId) {
        return parsed
      }
    }
  } catch {
    // fall through to migration
  }

  const profile: Profile = {
    id: `profile-${Date.now().toString(36)}`,
    name: 'Default',
    color: PROFILE_COLORS[0],
    createdAt: new Date().toISOString(),
  }
  const state: ProfileState = { profiles: [profile], activeId: profile.id }
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state))
  const legacy = readBrowserLibrary()
  if (legacy.length > 0) localStorage.setItem(libraryKey(profile.id), JSON.stringify(legacy))
  return state
}

function writeProfiles(state: ProfileState) {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state))
  return state
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const SAVE_BACKUP_KEY = 'metro-save-backup-settings'
const PREFERENCES_KEY = 'metro-preferences'

function browserPreferences(): AppPreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')
    return {
      startMinimized: Boolean(parsed.startMinimized),
      launchIntoMetroX: Boolean(parsed.launchIntoMetroX),
    }
  } catch {
    return { startMinimized: false, launchIntoMetroX: false }
  }
}

function readBrowserSaveBackupInput(): SaveBackupSettingsInput {
  try {
    const parsed = JSON.parse(localStorage.getItem(SAVE_BACKUP_KEY) ?? '{}')
    return {
      destination: typeof parsed.destination === 'string' ? parsed.destination : '',
      profileId: typeof parsed.profileId === 'string' ? parsed.profileId : '',
    }
  } catch {
    return { destination: '', profileId: '' }
  }
}

function browserSaveBackupSettings(): SaveBackupSettings {
  const input = readBrowserSaveBackupInput()
  return {
    ...input,
    settingsPath: 'Browser localStorage',
    backupCount: 0,
    lastBackupAt: null,
    lastResult: null,
  }
}

const AUTO_MILESTONES: { key: string; name: string; description: string; test: (game: Game) => boolean }[] = [
  { key: 'one-hour', name: 'One Hour In', description: 'Play this game for 1 hour.', test: (g) => (g.totalPlaySeconds ?? 0) >= 3600 },
  { key: 'five-hours', name: 'Deep Explorer', description: 'Play this game for 5 hours.', test: (g) => (g.totalPlaySeconds ?? 0) >= 18000 },
  { key: 'ten-hours', name: 'Seasoned Captain', description: 'Play this game for 10 hours.', test: (g) => (g.totalPlaySeconds ?? 0) >= 36000 },
  { key: 'favorite', name: 'Favorite Find', description: 'Add this game to your favorites.', test: (g) => g.favorite === true },
]

const AUTO_KEYS = new Set(AUTO_MILESTONES.map((milestone) => milestone.key))

function withAutoAchievements(game: Game): Game {
  const achievements = (Array.isArray(game.achievements) ? game.achievements : []).filter(
    (achievement) => !achievement.auto || AUTO_KEYS.has(achievement.autoKey ?? ''),
  )

  for (const milestone of AUTO_MILESTONES) {
    let entry = achievements.find((achievement) => achievement.autoKey === milestone.key)
    if (!entry) {
      const added = {
        id: makeId(),
        name: milestone.name,
        description: milestone.description,
        auto: true,
        autoKey: milestone.key,
      }
      achievements.push(added)
      entry = added
    }

    if (!entry.unlockedAt && milestone.test(game)) {
      const index = achievements.findIndex((achievement) => achievement.autoKey === milestone.key)
      achievements[index] = {
        ...entry,
        unlockedAt: game.lastPlayed || new Date().toISOString(),
      }
    }
  }

  return {
    ...game,
    totalPlaySeconds: game.totalPlaySeconds ?? 0,
    achievements,
  }
}

function normalizeCoverTitle(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function scoreCoverMatch(candidate: string, target: string) {
  const a = normalizeCoverTitle(candidate)
  const b = normalizeCoverTitle(target)
  if (!a || !b) return 0

  const blocked = ['soundtrack', 'ost', 'demo', 'dlc']
  if (blocked.some((word) => a.includes(word)) && !blocked.some((word) => b.includes(word))) return 0
  if (a === b) return 100
  if (a.includes(b) || b.includes(a)) return 80

  const candidateTokens = a.split(' ')
  const targetTokens = b.split(' ')
  const shared = targetTokens.filter((token) => candidateTokens.includes(token)).length
  return Math.round((shared / Math.max(candidateTokens.length, targetTokens.length)) * 60)
}

async function imageUrlToDataUrl(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Image download failed.')
  const blob = await response.blob()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not read the image.'))
    reader.readAsDataURL(blob)
  })
}

async function browserFetchCoverArt(rawTitle: string, rawAppId?: number): Promise<CoverArtResult> {
  const title = String(rawTitle ?? '').trim()
  const requestedAppId = Number(rawAppId)
  const hasAppId = Number.isInteger(requestedAppId) && requestedAppId > 0
  if (!title && !hasAppId) return { error: 'Enter a game name before fetching cover art.' }

  try {
    let appId: number
    let matchedName: string | undefined

    if (hasAppId) {
      appId = requestedAppId
      matchedName = title || undefined
    } else {
      const response = await fetch(
        `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=en&cc=US`,
      )
      const data = (await response.json()) as { items?: { type?: string; id?: number; name?: string }[] }
      const matches = (data.items ?? [])
        .filter((item) => item.type === 'app' && item.id && item.name)
        .map((item) => ({ ...item, score: scoreCoverMatch(item.name ?? '', title) }))
        .sort((a, b) => b.score - a.score)

      const best = matches[0]
      if (!best || best.score < 60) return { error: 'No close Steam match was found for this game.' }
      appId = Number(best.id)
      matchedName = best.name
    }

    try {
      const coverUrl = await imageUrlToDataUrl(
        `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
      )
      return { coverUrl, matchedName, appId }
    } catch {
      return {
        matchedName,
        appId,
        error: `Matched "${matchedName || 'this game'}", but its cover art could not be downloaded.`,
      }
    }
  } catch {
    return { error: 'Cover lookup is unavailable in browser preview.' }
  }
}

async function browserSearchSteamGames(rawTerm: string): Promise<SteamSearchResult[]> {
  const term = String(rawTerm ?? '').trim()
  if (term.length < 2) return []

  try {
    const response = await fetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=en&cc=US`,
    )
    const data = (await response.json()) as {
      items?: { type?: string; id?: number; name?: string; tiny_image?: string; header_image?: string }[]
    }
    const hardwareTerms = [
      'steam deck',
      'steam controller',
      'steam link',
      'steam machine',
      'steam frame',
      'valve index',
    ]
    const isHardware = (name: string) => {
      const normalized = ` ${normalizeCoverTitle(name)} `
      return hardwareTerms.some((entry) => normalized.includes(` ${entry} `))
    }
    const normalizedTerm = ` ${normalizeCoverTitle(term)} `
    const blockedWords = ['soundtrack', 'ost', 'demo', 'dlc', 'artbook', 'season pass']
    const allowBlocked = blockedWords.some((word) => normalizedTerm.includes(` ${word} `))
    const seen = new Set<number>()
    const results: SteamSearchResult[] = []
    for (const item of data.items ?? []) {
      if (item.type !== 'app' || !item.id || !item.name) continue
      if (seen.has(item.id) || isHardware(item.name)) continue
      const normalizedName = ` ${normalizeCoverTitle(item.name)} `
      if (!allowBlocked && blockedWords.some((word) => normalizedName.includes(` ${word} `))) continue
      seen.add(item.id)
      results.push({
        appId: item.id,
        name: item.name,
        image: item.tiny_image || item.header_image || undefined,
      })
      if (results.length >= 8) break
    }
    return results
  } catch {
    return []
  }
}

// Lets the UI run in a plain browser (useful for design work) while the real
// Electron preload API is used in the packaged app.
const browserApi: LauncherAPI = {
  getProfiles: async () => readProfiles(),
  createProfile: async (name) => {
    const state = readProfiles()
    const profile: Profile = {
      id: makeId(),
      name,
      color: PROFILE_COLORS[state.profiles.length % PROFILE_COLORS.length],
      createdAt: new Date().toISOString(),
    }
    const next = writeProfiles({
      profiles: [...state.profiles, profile],
      activeId: profile.id,
    })
    localStorage.setItem(libraryKey(profile.id), '[]')
    localStorage.setItem(wishlistKey(profile.id), '[]')
    return next
  },
  renameProfile: async (id, name) => {
    const state = readProfiles()
    return writeProfiles({
      ...state,
      profiles: state.profiles.map((profile) => (profile.id === id ? { ...profile, name } : profile)),
    })
  },
  deleteProfile: async (id) => {
    const state = readProfiles()
    const profiles = state.profiles.filter((profile) => profile.id !== id)
    if (profiles.length === 0) throw new Error('Cannot delete the last profile.')
    const next = writeProfiles({
      profiles,
      activeId: state.activeId === id ? profiles[0].id : state.activeId,
    })
    localStorage.removeItem(libraryKey(id))
    localStorage.removeItem(wishlistKey(id))
    return next
  },
  activateProfile: async (id) => {
    const state = readProfiles()
    if (!state.profiles.some((profile) => profile.id === id)) throw new Error('Profile not found.')
    return writeProfiles({ ...state, activeId: id })
  },
  getLibrary: async (profileId) => {
    try {
      const raw = localStorage.getItem(libraryKey(profileId))
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? (parsed as Game[]).map(withAutoAchievements) : []
    } catch {
      return []
    }
  },
  saveLibrary: async (profileId, games) => {
    const next = games.map(withAutoAchievements)
    localStorage.setItem(libraryKey(profileId), JSON.stringify(next))
    return next
  },
  getWishlist: async (profileId) => {
    try {
      const raw = localStorage.getItem(wishlistKey(profileId))
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? (parsed as WishlistItem[]) : []
    } catch {
      return []
    }
  },
  saveWishlist: async (profileId, items) => {
    const next = items.filter((item) => item && String(item.title ?? '').trim())
    localStorage.setItem(wishlistKey(profileId), JSON.stringify(next))
    return next
  },
  fetchWishlistPrices: async (items) => {
    let locale = 'en-US'
    try {
      locale = Intl.DateTimeFormat().resolvedOptions().locale || 'en-US'
    } catch {
      /* keep fallback locale */
    }
    const country = (locale.split('-')[1] || 'US').toUpperCase()
    const currencies: Record<string, string> = {
      US: 'USD', GB: 'GBP', ZA: 'ZAR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR',
      AU: 'AUD', CA: 'CAD', JP: 'JPY', BR: 'BRL', IN: 'INR',
    }
    const currency = currencies[country] || 'USD'
    const result = {
      region: { country, currency, locale, regionName: country, timeZone: 'Local time' },
      fetchedAt: new Date().toISOString(),
      items: {} as Record<string, { platforms: Record<string, { platform: string; label: string; available: boolean }> }>,
    }
    for (const item of items) {
      result.items[item.id] = {
        platforms: {
          steam: { platform: 'steam', label: 'Steam', available: false },
          epic: { platform: 'epic', label: 'Epic Games', available: false },
          gog: { platform: 'gog', label: 'GOG', available: false },
        },
      }
    }
    return result as unknown as import('./types').WishlistPricesResult
  },
  openExternal: async (url) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      window.open(parsed.toString(), '_blank', 'noopener')
      return true
    } catch {
      return false
    }
  },
  pickExecutable: async () => window.prompt('Path to game executable:') || null,
  pickImage: async () => window.prompt('Cover image URL or data URL:') || null,
  readImageAsDataUrl: async (value) => value,
  fetchCoverArt: async (title, appId) => browserFetchCoverArt(title, appId),
  fetchGameInfo: async (): Promise<GameInfoResult> => ({
    error: 'Game details are only available in the desktop app.',
  }),
  getRecompCatalog: async (): Promise<RecompCatalogResult> => ({
    source: 'recomp.party',
    fetchedAt: 0,
    count: 0,
    stale: false,
    error: 'The ReComp catalog is only available in the desktop app.',
    projects: [],
  }),
  fetchRecompCover: async (): Promise<RecompCoverResult> => ({
    error: 'ReComp cover art is only available in the desktop app.',
  }),
  fetchControllerSupport: async () => null,
  onGameWindowFocused: () => () => undefined,
  getGameVersion: async () => null,
  searchSteamGames: async (term) => browserSearchSteamGames(term),
  lookupSteamGame: async (title) => {
    const result = await browserFetchCoverArt(title)
    return { appId: result.appId, matchedName: result.matchedName, error: result.error }
  },
  syncAchievements: async () => ({
    ok: false,
    synced: 0,
    unlocked: 0,
    unchanged: 0,
    error: 'Achievement watching is only available in the desktop app.',
  }),
  getAchievementStatus: async () => ({
    steamInstalled: false,
    steamGames: 0,
    emulatorGames: 0,
    appIds: [],
    cachePath: 'Desktop app only',
  }),
  onAchievementUnlocked: () => () => undefined,
  launchGame: async (_profileId, _gameId, target, _options) => {
    window.alert(`Launch requested:\n${target}`)
    return { ok: true }
  },
  stopGame: async () => ({
    ok: false,
    error: 'Stopping games is only available in the desktop app.',
  }),
  getRunningGames: async () => [] as RunningGame[],
  getLaunchFailures: async () => [] as LaunchFailure[],
  onGameRunningChanged: () => () => undefined,
  getGameBackupStatuses: async () => [] as GameBackupStatus[],
  onGameBackupStatusChanged: () => () => undefined,
  onLibraryChanged: () => () => undefined,
  revealGame: async () => false,
  openGameFolder: async () => false,
  createGameShortcut: async () => ({
    ok: false,
    error: 'Desktop shortcuts are only available in the desktop app.',
  }),
  getVersion: async () => BROWSER_VERSION,
  getUpdateStatus: async (): Promise<UpdateStatus> => ({
    state: 'disabled',
    currentVersion: BROWSER_VERSION,
    availableVersion: null,
    percent: 0,
    message: 'Updates are available in the installed version of Metro.',
    checkedAt: null,
  }),
  checkForUpdates: async (): Promise<UpdateStatus> => ({
    state: 'disabled',
    currentVersion: BROWSER_VERSION,
    availableVersion: null,
    percent: 0,
    message: 'Updates are available in the installed version of Metro.',
    checkedAt: new Date().toISOString(),
  }),
  installUpdate: async () => ({
    ok: false,
    error: 'Updates are only available in the installed version of Metro.',
  }),
  onUpdateStatus: () => () => undefined,
  getUserDataPath: async () => 'Browser localStorage',
  getStorageInfo: async () => {
    let totalBytes = 0
    try {
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (!key || !key.startsWith('metro-launcher')) continue
        totalBytes += new Blob([localStorage.getItem(key) ?? '']).size
      }
    } catch {
      /* storage unavailable */
    }
    return {
      path: 'Browser localStorage',
      totalBytes,
      breakdown: { profiles: 0, libraries: 0, wishlists: 0, achievements: 0 },
      freeBytes: null,
      driveTotalBytes: null,
    }
  },
  openUserDataFolder: async () => false,
  clearAchievementCache: async () => ({
    ok: false,
    error: 'Achievement cache is only available in the desktop app.',
  }),
  getSaveBackupSettings: async () => browserSaveBackupSettings(),
  saveSaveBackupSettings: async (settings) => {
    localStorage.setItem(SAVE_BACKUP_KEY, JSON.stringify(settings))
    return { ok: true, settings: browserSaveBackupSettings() }
  },
  pickSaveBackupFolder: async () => null,
  scanSaveBackup: async () => ({
    ok: false,
    error: 'Save backup scanning is only available in the desktop app.',
  }),
  runSaveBackup: async () => ({
    ok: false,
    error: 'Save backup is only available in the desktop app.',
  }),
  openSaveBackupFolder: async () => false,
  getLoginSettings: async () => ({
    openAtLogin: false,
    blocked: false,
    launchItems: [],
    mechanism: null,
  }),
  setLoginSettings: async (openAtLogin) => ({
    openAtLogin: Boolean(openAtLogin),
    blocked: false,
    launchItems: [],
    mechanism: Boolean(openAtLogin) ? 'run' : null,
  }),
  getPreferences: async () => browserPreferences(),
  setStartMinimized: async (startMinimized) => {
    const next = { ...browserPreferences(), startMinimized: Boolean(startMinimized) }
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next))
    return next
  },
  setLaunchIntoMetroX: async (launchIntoMetroX) => {
    const next = { ...browserPreferences(), launchIntoMetroX: Boolean(launchIntoMetroX) }
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next))
    return next
  },
  getRetroAchievementsSettings: async () => ({ enabled: false, username: '', apiKey: '' }),
  saveRetroAchievementsSettings: async () => ({
    ok: false,
    error: 'RetroAchievements sync is only available in the desktop app.',
  }),
  testRetroAchievements: async () => ({
    ok: false,
    error: 'RetroAchievements sync is only available in the desktop app.',
  }),
  getRecompAchievementsSettings: async () => ({ signedIn: false, account: null, linkedAt: null }),
  startRecompAchievementsLink: async () => ({
    ok: false,
    code: '',
    url: 'https://recomplauncher.com/activate',
    intervalMs: 3000,
    expiresIn: 0,
    error: 'Recomp Achievements are only available in the desktop app.',
  }),
  pollRecompAchievementsLink: async () => ({ status: 'error' as const, error: 'Only available in the desktop app.' }),
  cancelRecompAchievementsLink: async () => ({ ok: true }),
  signOutRecompAchievements: async () => ({ ok: true }),
  launchWebApp: async () => ({
    ok: false,
    error: 'MetroX web apps are only available in the desktop app.',
  }),
  getNativeControllerState: async (): Promise<NativeControllerState> => ({ connected: false }),
  setControllerBridgeActive: async () => false,
  onNativeControllerState: () => () => undefined,
  logGamepad: async (message) => {
    console.debug('[controller]', message)
  },
  requestPlayStationHid: async () => false,
  getInputConfig: async () => {
    try {
      const raw = localStorage.getItem('metro-input-config')
      return raw ? normalizeInputConfig(JSON.parse(raw)) : defaultInputConfig()
    } catch {
      return defaultInputConfig()
    }
  },
  saveInputConfig: async (config) => {
    const next = normalizeInputConfig(config)
    try {
      localStorage.setItem('metro-input-config', JSON.stringify(next))
    } catch {
      /* preview storage is best effort */
    }
    return next
  },
  getInputStatus: async () => {
    const drivers = {
      vigem: false,
      hidHide: false,
      hidHideCli: null,
      helper: false,
      sdl: false,
      vigemClient: false,
      installers: { vigem: false, hidHide: false },
    }
    return { drivers, active: null }
  },
  installInputDrivers: async () => ({
    vigem: false,
    hidHide: false,
    hidHideCli: null,
    helper: false,
    sdl: false,
    vigemClient: false,
    installers: { vigem: false, hidHide: false },
  }),
  window: {
    minimize: async () => undefined,
    toggleMaximize: async () => undefined,
    close: async () => undefined,
    setFullScreen: async (fullscreen) => {
      try {
        if (fullscreen) {
          if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
        } else if (document.fullscreenElement) {
          await document.exitFullscreen()
        }
      } catch {
        /* the browser can refuse fullscreen without a gesture */
      }
      return Boolean(document.fullscreenElement)
    },
    isFullScreen: async () => Boolean(document.fullscreenElement),
    showFullscreenCover: async () => false,
    hideFullscreenCover: async () => true,
    holdLaunchSplash: async () => false,
    releaseLaunchSplash: async () => true,
    handoffToGame: async () => false,
    clearMetroXReturn: async () => true,
    watchGameFocus: async () => false,
    stopGameFocusWatch: async () => true,
  },
}

export const api: LauncherAPI = window.launcher ?? browserApi
