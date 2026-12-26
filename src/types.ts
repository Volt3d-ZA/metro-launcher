import type { InputConfig } from './input-profiles'

export interface CoverArtResult {
  coverUrl?: string
  matchedName?: string
  appId?: number
  error?: string
}

export interface GameInfoResult {
  appId?: number
  matchedName?: string
  description?: string
  genres?: string[]
  screenshots?: string[]
  /** Widescreen 16:9 store/key art used for launch splashes and game tiles. */
  wideArtUrl?: string
  /** High-resolution portrait cover art as a data URL when found. */
  coverUrl?: string
  artVersion?: number
  /** Native controller support reported by Steam. */
  controllerSupport?: ControllerSupport
  /** Native DualShock / DualSense (PlayStation) support reported by Steam. */
  playstationSupport?: boolean
  error?: string
}

export type ControllerSupport = 'full' | 'partial' | 'none'

/** How the game is grouped in MetroX: PC Games, ReComps, or Apps. */
export type GameCategory = 'pc' | 'recomp' | 'app'

/** Built-in MetroX web apps (not part of the desktop library). */
export type BuiltinWebAppId = 'youtube' | 'netflix'

export interface ControllerCapabilities {
  controllerSupport: ControllerSupport
  playstationSupport: boolean
}

export interface AchievementSyncResult {
  ok: boolean
  synced: number
  unlocked: number
  unchanged: number
  error?: string
}

export interface AchievementStatus {
  steamInstalled: boolean
  steamGames: number
  emulatorGames: number
  appIds: number[]
  cachePath: string
}

export interface AchievementUnlockEvent {
  profileId: string
  gameTitle: string
  name: string
  description?: string
  coverUrl?: string
  unlockedAt?: string
}

export interface Profile {
  id: string
  name: string
  color: string
  createdAt: string
}

export interface ProfileState {
  profiles: Profile[]
  activeId: string
}

export interface Achievement {
  id: string
  name: string
  description?: string
  unlockedAt?: string
  auto?: boolean
  autoKey?: string
  source?: 'steam' | 'emulator' | 'retroachievements' | 'recompachievements'
  apiName?: string
  hidden?: boolean
  points?: number
  iconUrl?: string
  lockedIconUrl?: string
}

export interface RecompAchievementsAccount {
  uid?: number | string
  username: string
  avatar?: string
}

export interface RecompAchievementsSettings {
  signedIn: boolean
  account?: RecompAchievementsAccount | null
  linkedAt?: string | null
}

export interface RecompAchievementsLinkStart {
  ok: boolean
  code: string
  url: string
  intervalMs: number
  expiresIn: number
  error?: string
}

export interface RecompAchievementsLinkPollResult {
  status: 'pending' | 'denied' | 'expired' | 'ok' | 'error'
  account?: RecompAchievementsAccount | null
  error?: string
}

/** Recomp Achievements (Recomp Store / RecompLauncher) link for a ReComp entry. */
export interface RecompAchievementsLink {
  gameId: string
  name?: string
  title?: string
  console?: string
  source?: string
  total?: number
  points?: number
  /** 'project' when the ReComp has its own list, 'title' when matched to another build of the same game. */
  matchedBy?: 'project' | 'title'
  linkedAt?: string
}

export interface RetroAchievementsSettings {
  enabled: boolean
  username: string
  apiKey: string
}

export interface RetroAchievementsLink {
  gameId: number
  title?: string
  consoleId?: number
  consoleName?: string
  imageIcon?: string
  iconUrl?: string
  numAchievements?: number
  /** True when matched from the game's title/platform, false for a manual game ID. */
  auto?: boolean
  matchedAt?: string
}

export interface WishlistItem {
  id: string
  title: string
  coverUrl?: string
  addedAt: string
  steamAppId?: number
}

export type WishlistPlatform = 'steam' | 'epic' | 'gog'

export interface WishlistPlatformPrice {
  platform: WishlistPlatform
  label: string
  available: boolean
  amount?: number
  currency?: string
  formatted?: string
  originalAmount?: number | null
  originalFormatted?: string | null
  discountPercent?: number
  url?: string
}

export interface WishlistItemPrices {
  platforms: Partial<Record<WishlistPlatform, WishlistPlatformPrice>>
}

export interface WishlistPriceRegion {
  country: string
  currency: string
  currencySymbol?: string
  locale: string
  regionName: string
  timeZone: string
  localTime?: string
}

export interface WishlistPricesResult {
  region: WishlistPriceRegion
  fetchedAt: string
  items: Record<string, WishlistItemPrices>
}

export interface NativeControllerState {
  connected: boolean
  id?: number
  name?: string
  vendor?: number
  product?: number
  buttons?: string[]
  axes?: number[]
  triggers?: number[]
}

export interface SteamSearchResult {
  appId: number
  name: string
  image?: string
}

/** Static recompilation or source port listed on recomp.party. */
export type RecompProjectKind = 'recomp' | 'port'

export interface RecompReleaseInfo {
  tag: string
  date?: string
  url?: string
  prerelease?: boolean
  runsOn?: string[]
}

/** Catalog metadata copied onto a ReComps library entry. */
export interface RecompGameInfo {
  source: 'recomp.party'
  projectId: string
  repo: string
  title?: string
  pageUrl?: string
  githubUrl?: string
  platform: string
  kind: RecompProjectKind
  kindLabel: string
  /** Recomp Store / RecompLauncher id when the project has a Recomp Achievements listing. */
  achievementsId?: string
  coverPath?: string
  stars?: number
  toolchain?: string
  basedOn?: string[]
  firstRelease?: string
  latestRelease?: RecompReleaseInfo
  originalReleaseYear?: number
  developers?: string[]
  publishers?: string[]
  catalogGeneratedAt?: string
  catalogFetchedAt?: string
}

export interface RecompCatalogProject {
  id: string
  repo: string
  owner: string
  title: string
  platform: string
  kind: RecompProjectKind
  kindLabel: string
  description: string
  stars: number
  status: string
  pageUrl: string
  githubUrl: string
  /** Recomp Store / RecompLauncher id from the project map, when listed there. */
  achievementsId?: string
  coverPath?: string
  coverUrl?: string
  firstRelease?: string
  latestRelease?: RecompReleaseInfo
  toolchain?: string
  basedOn: string[]
  originalReleaseYear?: number
  developers: string[]
  publishers: string[]
  genres: string[]
  series: string[]
  keywords?: string
}

export interface RecompCatalogResult {
  source: string
  sourceUrl?: string
  generatedAt?: string
  fetchedAt: number
  count: number
  stale?: boolean
  error?: string
  projects: RecompCatalogProject[]
}

export interface RecompCoverResult {
  dataUrl?: string
  error?: string
}

export interface Game {
  id: string
  title: string
  executablePath: string
  coverUrl?: string
  favorite: boolean
  /** MetroX library tab: PC Games (default), ReComps, or Apps. */
  category?: GameCategory
  /** Catalog metadata for entries added through the ReComp catalog. */
  recomp?: RecompGameInfo
  /** Set on MetroX's built-in web app tiles (YouTube / Netflix). */
  builtinApp?: BuiltinWebAppId
  addedAt: string
  lastPlayed?: string
  totalPlaySeconds: number
  achievements: Achievement[]
  description?: string
  genres?: string[]
  screenshots?: string[]
  wideArtUrl?: string
  infoFetchedAt?: string
  /** Cover/artwork lookup version; bumped when higher-resolution sources are added. */
  artVersion?: number
  /** Native controller support from Steam (none means KBM-only). */
  controllerSupport?: ControllerSupport
  /** Native PlayStation (DualShock / DualSense) support from Steam. */
  playstationSupport?: boolean
  steamAppId?: number
  achievementSource?: 'steam' | 'emulator' | 'retroachievements' | 'recompachievements' | 'schema'
  achievementSteamId?: string
  /** Optional RetroAchievements link/progress for ReComp entries. */
  retroAchievements?: RetroAchievementsLink
  /** Recomp Achievements (Recomp Store / RecompLauncher) link for ReComp entries. */
  recompAchievements?: RecompAchievementsLink
  steamLinked?: boolean
  lastAchievementSync?: string
}

export interface LaunchResult {
  ok: boolean
  error?: string
}

export interface StorageInfo {
  path: string
  totalBytes: number
  breakdown: {
    profiles: number
    libraries: number
    wishlists: number
    achievements: number
  }
  freeBytes: number | null
  driveTotalBytes: number | null
}

export interface SaveBackupTarget {
  gameId: string
  gameTitle: string
  path: string
  source: string
  exists: boolean
  sizeBytes?: number
}

export interface SaveBackupScanResult {
  profileId: string
  profileName: string
  gamesScanned: number
  targets: SaveBackupTarget[]
}

export interface SaveBackupRunResult {
  ok: boolean
  error?: string
  profileId?: string
  profileName?: string
  gameId?: string
  gameTitle?: string
  destination?: string
  backupPath?: string
  gamesBackedUp?: number
  backedUpGames?: { gameId: string; gameTitle: string }[]
  locationsBackedUp?: number
  skippedFiles?: number
  bytesCopied?: number
  createdAt?: string
}

export interface SaveBackupSettings {
  destination: string
  settingsPath: string
  backupCount: number
  lastBackupAt: string | null
  profileId: string
  lastResult?: SaveBackupRunResult | null
}

export interface SaveBackupSettingsInput {
  destination: string
  profileId: string
}

export interface RunningGame {
  profileId: string
  gameId: string
  title: string
  executablePath: string
  startedAt: string
}

export interface LaunchFailure {
  at: string
  profileId: string | null
  gameId: string | null
  title: string
  executablePath: string
  message: string
  detail: string
}

export type GameBackupStatusState = 'running' | 'ok' | 'error' | 'skipped'

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'disabled'

export interface AppPreferences {
  startMinimized: boolean
  launchIntoMetroX: boolean
}

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  availableVersion: string | null
  percent: number
  message: string
  checkedAt: string | null
}

export interface GameBackupStatus {
  profileId: string
  gameId: string
  gameTitle?: string
  status: GameBackupStatusState
  at: string
  backupPath?: string
  locationsBackedUp?: number
  gamesBackedUp?: number
  message?: string
}

export interface InputDriverStatus {
  vigem: boolean
  hidHide: boolean
  hidHideCli: string | null
  helper: boolean
  sdl: boolean
  vigemClient: boolean
  installers: { vigem: boolean; hidHide: boolean }
}

export interface InputActiveSession {
  gameId: string
  gameTitle: string
  profileId: string
  profileName: string
  virtual: boolean
  vigem: boolean
  controller: string | null
  hiddenDevices: string[]
  cloakedByUs: boolean
  helperPid: number | null
  errors: string[]
}

export interface InputServiceStatus {
  drivers: InputDriverStatus
  active: InputActiveSession | null
  configPath?: string
}

export interface LauncherAPI {
  getProfiles: () => Promise<ProfileState>
  createProfile: (name: string) => Promise<ProfileState>
  renameProfile: (id: string, name: string) => Promise<ProfileState>
  deleteProfile: (id: string) => Promise<ProfileState>
  activateProfile: (id: string) => Promise<ProfileState>
  getLibrary: (profileId: string) => Promise<Game[]>
  saveLibrary: (profileId: string, games: Game[]) => Promise<Game[]>
  getWishlist: (profileId: string) => Promise<WishlistItem[]>
  saveWishlist: (profileId: string, items: WishlistItem[]) => Promise<WishlistItem[]>
  fetchWishlistPrices: (
    items: { id: string; title: string; steamAppId?: number }[],
    options?: { force?: boolean; forceContext?: boolean },
  ) => Promise<WishlistPricesResult>
  openExternal: (url: string) => Promise<boolean>
  pickExecutable: () => Promise<string | null>
  pickImage: () => Promise<string | null>
  readImageAsDataUrl: (filePath: string) => Promise<string>
  fetchCoverArt: (title: string, appId?: number) => Promise<CoverArtResult>
  fetchGameInfo: (title: string, appId?: number) => Promise<GameInfoResult>
  /** Live recomp.party catalog of available recompilations and source ports. */
  getRecompCatalog: (options?: { force?: boolean }) => Promise<RecompCatalogResult>
  /** Downloads and caches a recomp.party cover, returning it as a data URL. */
  fetchRecompCover: (coverPath: string) => Promise<RecompCoverResult>
  /** Lightweight Steam category lookup for native controller capabilities. */
  /** Native controller metadata lookup for browser preview (desktop only). */
  fetchControllerSupport: (appId: number) => Promise<ControllerCapabilities | null>
  onGameWindowFocused: (callback: (payload: { gameId: string }) => void) => () => void
  getGameVersion: (executablePath: string) => Promise<string | null>
  searchSteamGames: (term: string) => Promise<SteamSearchResult[]>
  lookupSteamGame: (title: string) => Promise<CoverArtResult>
  syncAchievements: (
    profileId?: string,
    gameId?: string,
    options?: { force?: boolean },
  ) => Promise<AchievementSyncResult>
  getAchievementStatus: () => Promise<AchievementStatus>
  getRetroAchievementsSettings: () => Promise<RetroAchievementsSettings>
  saveRetroAchievementsSettings: (
    input: RetroAchievementsSettings,
  ) => Promise<{ ok: boolean; settings?: RetroAchievementsSettings; error?: string }>
  testRetroAchievements: (
    input?: Partial<RetroAchievementsSettings>,
  ) => Promise<{ ok: boolean; error?: string; consoles?: number }>
  onAchievementUnlocked: (callback: (event: AchievementUnlockEvent) => void) => () => void
  getRecompAchievementsSettings: () => Promise<RecompAchievementsSettings>
  startRecompAchievementsLink: () => Promise<RecompAchievementsLinkStart>
  pollRecompAchievementsLink: () => Promise<RecompAchievementsLinkPollResult>
  cancelRecompAchievementsLink: () => Promise<{ ok: boolean }>
  signOutRecompAchievements: () => Promise<{ ok: boolean }>
  launchGame: (
    profileId: string,
    gameId: string,
    executablePath: string,
    options?: { suppressToast?: boolean },
  ) => Promise<LaunchResult>
  /** Opens a built-in MetroX web app (YouTube / Netflix) in a browser app window. */
  launchWebApp: (appId: BuiltinWebAppId, profileId: string, gameId?: string) => Promise<LaunchResult>
  stopGame: (profileId: string, gameId: string) => Promise<LaunchResult>
  getRunningGames: () => Promise<RunningGame[]>
  getLaunchFailures: () => Promise<LaunchFailure[]>
  onGameRunningChanged: (callback: (games: RunningGame[]) => void) => () => void
  getGameBackupStatuses: () => Promise<GameBackupStatus[]>
  onGameBackupStatusChanged: (callback: (statuses: GameBackupStatus[]) => void) => () => void
  onLibraryChanged: (callback: (profileId: string) => void) => () => void
  revealGame: (targetPath: string) => Promise<boolean>
  openGameFolder: (targetPath: string) => Promise<boolean>
  createGameShortcut: (
    title: string,
    executablePath: string,
  ) => Promise<{ ok: boolean; path?: string; error?: string }>
  getVersion: () => Promise<string>
  getUpdateStatus: () => Promise<UpdateStatus>
  checkForUpdates: () => Promise<UpdateStatus>
  installUpdate: () => Promise<{ ok: boolean; error?: string }>
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void
  getUserDataPath: () => Promise<string>
  getStorageInfo: () => Promise<StorageInfo>
  openUserDataFolder: () => Promise<boolean>
  clearAchievementCache: () => Promise<{ ok: boolean; error?: string }>
  getSaveBackupSettings: () => Promise<SaveBackupSettings>
  saveSaveBackupSettings: (
    settings: SaveBackupSettingsInput,
  ) => Promise<{ ok: boolean; settings?: SaveBackupSettings; error?: string }>
  pickSaveBackupFolder: () => Promise<string | null>
  scanSaveBackup: (
    profileId?: string,
  ) => Promise<{ ok: boolean; scan?: SaveBackupScanResult; error?: string }>
  runSaveBackup: (
    settings: SaveBackupSettingsInput,
  ) => Promise<SaveBackupRunResult & { settings?: SaveBackupSettings }>
  openSaveBackupFolder: () => Promise<boolean>
  getLoginSettings: () => Promise<{
    openAtLogin: boolean
    blocked?: boolean
    launchItems?: unknown[]
    mechanism?: 'run' | 'startup-folder' | 'run+startup-folder' | null
  }>
  setLoginSettings: (openAtLogin: boolean) => Promise<{
    openAtLogin: boolean
    blocked?: boolean
    launchItems?: unknown[]
    mechanism?: 'run' | 'startup-folder' | 'run+startup-folder' | null
  }>
  getPreferences: () => Promise<AppPreferences>
  setStartMinimized: (startMinimized: boolean) => Promise<AppPreferences>
  setLaunchIntoMetroX: (launchIntoMetroX: boolean) => Promise<AppPreferences>
  getNativeControllerState: () => Promise<NativeControllerState>
  setControllerBridgeActive: (active: boolean) => Promise<boolean>
  onNativeControllerState: (callback: (state: NativeControllerState) => void) => () => void
  logGamepad: (message: string) => Promise<void>
  /** Lets the app silently access PlayStation HID reports for controller rumble. */
  requestPlayStationHid: () => Promise<boolean>
  /** Metro Input per-game controller mapping profiles and native driver status. */
  getInputConfig: () => Promise<InputConfig>
  saveInputConfig: (config: InputConfig) => Promise<InputConfig>
  getInputStatus: () => Promise<InputServiceStatus>
  installInputDrivers: () => Promise<InputDriverStatus>
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    close: () => Promise<void>
    setFullScreen: (fullscreen: boolean) => Promise<boolean>
    isFullScreen: () => Promise<boolean>
    showFullscreenCover: (accent: string) => Promise<boolean>
    hideFullscreenCover: () => Promise<boolean>
    /** Keeps Metro above the incoming game while the launch splash is up. */
    holdLaunchSplash: () => Promise<boolean>
    /** Cancels the launch splash hold without minimizing (failed launch/cancel). */
    releaseLaunchSplash: () => Promise<boolean>
    /** Fades the fullscreen cover into the now-focused game, then minimizes. */
    handoffToGame: (options?: {
      fadeMs?: number
      wasFullscreen?: boolean
      profileId?: string
      gameId?: string
    }) => Promise<boolean>
    clearMetroXReturn: () => Promise<boolean>
    watchGameFocus: (profileId: string, gameId: string) => Promise<boolean>
    stopGameFocusWatch: () => Promise<boolean>
  }
}

declare global {
  interface Window {
    launcher?: LauncherAPI
  }
}
