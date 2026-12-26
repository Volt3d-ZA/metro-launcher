import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import { api } from './api'
import ControllerDiagnostics from './ControllerDiagnostics'
import GamepadIcon from './GamepadIcon'
import {
  isMetroInputEnabledForGame,
  normalizeInputConfig,
  toggleMetroInputForGame,
} from './input-profiles'
import type { InputConfig } from './input-profiles'
import InputMappingSettings from './InputMappingSettings'
import MetroX from './MetroX'
import RecompModal from './RecompModal'
import { loadMetroXPreferences, metroXAccentDefinition } from './metrox-prefs'
import { THEMES } from './themes'
import type { ThemeId } from './themes'
import type {
  Achievement,
  Game,
  GameBackupStatus,
  GameCategory,
  GameInfoResult,
  LaunchResult,
  Profile,
  ProfileState,
  RecompAchievementsLinkStart,
  RecompAchievementsSettings,
  RunningGame,
  SaveBackupScanResult,
  SaveBackupSettings,
  SaveBackupSettingsInput,
  SteamSearchResult,
  StorageInfo,
  UpdateStatus,
  WishlistItem,
  WishlistPlatform,
  WishlistPlatformPrice,
  WishlistPricesResult,
} from './types'

type Filter = 'all' | 'pc' | 'recomp' | 'app' | 'favorites' | 'recent'

// The desktop library's APPS tab is hidden for now (MetroX hides its APPS tab
// the same way). Apps entries already in a library stay visible in ALL GAMES.
const DESKTOP_APPS_TAB_ENABLED = false
const DESKTOP_FILTERS = (
  [
    ['all', 'ALL GAMES'],
    ['pc', 'PC GAMES'],
    ['recomp', 'RECOMPS'],
    ['app', 'APPS'],
    ['favorites', 'FAVORITES'],
    ['recent', 'RECENTLY PLAYED'],
  ] as const
).filter(([key]) => DESKTOP_APPS_TAB_ENABLED || key !== 'app')
type Page = 'home' | 'library' | 'wishlist' | 'community' | 'settings'

interface MetroXLaunchFx {
  key: number
  phase: 'prime' | 'play'
  x: number
  y: number
  centered: boolean
  accent: string
  accentBright: string
}

const NAV_ITEMS = [
  { key: 'home', label: 'HOME' },
  { key: 'library', label: 'LIBRARY' },
  { key: 'wishlist', label: 'WISHLIST' },
] as const

function formatDate(value?: string) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatBackupDate(value?: string | null) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatPlayTime(seconds?: number) {
  const total = Math.max(0, Math.round(seconds ?? 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours === 0) return `${minutes}m`
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
}

function formatBytes(bytes?: number | null) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1)
  const scaled = value / Math.pow(1024, exponent)
  const rounded = scaled >= 100 || exponent === 0 ? Math.round(scaled) : Number(scaled.toFixed(1))
  return `${rounded} ${units[exponent]}`
}

function startOfWeek(date = new Date()) {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  return start
}

function startOfMonth(date = new Date()) {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  start.setDate(1)
  return start
}

function normalizeGame(game: Game): Game {
  return {
    ...game,
    executablePath: game.executablePath ?? '',
    category: game.category === 'recomp' || game.category === 'app' ? game.category : 'pc',
    totalPlaySeconds: game.totalPlaySeconds ?? 0,
    achievements: game.achievements ?? [],
  }
}

function initials(title: string) {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
}

function hueFor(title: string) {
  return [...title].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
}

function artStyle(game: Game, hero = false): CSSProperties {
  if (game.coverUrl) {
    return {
      backgroundImage: `linear-gradient(90deg, rgba(11,17,25,.92) 0%, rgba(11,17,25,.55) 45%, rgba(11,17,25,.12) 100%), url("${game.coverUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: hero ? 'center 30%' : 'center',
    }
  }
  const hue = hueFor(game.title)
  return {
    backgroundImage: `linear-gradient(${hero ? '100deg' : '140deg'}, hsl(${hue} 48% 32%), hsl(${(hue + 45) % 360} 48% 12%))`,
  }
}

function homeArtStyle(game: Game): CSSProperties {
  if (game.coverUrl) {
    return {
      backgroundImage: `url("${game.coverUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  const hue = hueFor(game.title)
  return {
    backgroundImage: `linear-gradient(140deg, hsl(${hue} 48% 32%), hsl(${(hue + 45) % 360} 48% 12%))`,
  }
}

function wishlistArtStyle(item: WishlistItem): CSSProperties {
  if (item.coverUrl) {
    return {
      backgroundImage: `linear-gradient(180deg, rgba(11,17,25,0) 55%, rgba(11,17,25,.72) 100%), url("${item.coverUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  const hue = hueFor(item.title)
  return {
    backgroundImage: `linear-gradient(140deg, hsl(${hue} 48% 32%), hsl(${(hue + 45) % 360} 48% 12%))`,
  }
}

function cleanFileName(value: string) {
  const name = value.split(/[\\/]/).pop() ?? value
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function hasGameInfo(game: Game) {
  // ReComp entries use recomp.party metadata and cover art, never Steam lookups.
  if (game.category === 'recomp') return true
  const hasData = Boolean(game.description || game.genres?.length || game.screenshots?.length)
  if (!hasData) return false
  // Steam games refresh once when the artwork/info lookup expands (artVersion 3).
  return !game.steamAppId || Boolean(game.artVersion && game.artVersion >= 3)
}

function driveLetterForPath(path?: string) {
  const match = /^\s*["']?([a-zA-Z]):/.exec(path ?? '')
  return match ? `${match[1].toUpperCase()}:` : '—'
}

export default function App() {
  const [games, setGames] = useState<Game[]>([])
  const [wishlist, setWishlist] = useState<WishlistItem[]>([])
  const [wishlistModal, setWishlistModal] = useState(false)
  const [editingWishlist, setEditingWishlist] = useState<WishlistItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState<Page>('library')
  const [metroX, setMetroX] = useState(false)
  const metroXWasFullscreen = useRef(false)
  const metroXEntering = useRef(false)
  const [metroXLaunchFx, setMetroXLaunchFx] = useState<MetroXLaunchFx | null>(null)
  const metroXLaunchFxKey = useRef(0)
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      const saved = localStorage.getItem('metro-theme') ?? localStorage.getItem('sail-theme')
      return saved === 'umbra' ? 'umbra' : 'classic'
    } catch {
      return 'classic'
    }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('metro-theme', theme)
      localStorage.removeItem('sail-theme')
    } catch {
      /* theme preference stays in memory */
    }
  }, [theme])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [modal, setModal] = useState<{
    open: boolean
    game?: Game
    forceAdd?: boolean
    defaultCategory?: GameCategory
  }>({ open: false })
  const [recompModal, setRecompModal] = useState<{
    mode: 'add' | 'edit'
    game?: Game
  } | null>(null)
  const [profileState, setProfileState] = useState<ProfileState | null>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [profileModal, setProfileModal] = useState<{ mode: 'create' | 'rename'; profile?: Profile } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; game: Game } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [runningGames, setRunningGames] = useState<RunningGame[]>([])
  const [backupStatuses, setBackupStatuses] = useState<GameBackupStatus[]>([])
  const [inputConfig, setInputConfig] = useState<InputConfig | null>(null)
  const [peekModal, setPeekModal] = useState<{ open: boolean; index: number }>({ open: false, index: 0 })
  const [version, setVersion] = useState('')
  const [libraryPath, setLibraryPath] = useState('')
  const [gameVersion, setGameVersion] = useState<{
    path: string
    value: string | null
    loading: boolean
  } | null>(null)
  const infoAttempted = useRef<Set<string>>(new Set())
  const infoInFlight = useRef<Set<string>>(new Set())
  const controllerInfoAttempted = useRef<Set<string>>(new Set())
  const versionCache = useRef<Map<string, string | null>>(new Map())
  const [infoState, setInfoState] = useState<{
    gameId: string
    status: 'loading' | 'error'
    message?: string
  } | null>(null)

  useEffect(() => {
    ;(async () => {
      try {
        const [state, appVersion, dataPath, loadedInputConfig] = await Promise.all([
          api.getProfiles(),
          api.getVersion(),
          api.getUserDataPath(),
          api.getInputConfig().catch(() => null),
        ])
        const [library, savedWishlist] = await Promise.all([
          api.getLibrary(state.activeId),
          api.getWishlist(state.activeId),
        ])
        setProfileState(state)
        setGames(library.map(normalizeGame))
        setWishlist(savedWishlist)
        setSelectedId(library[0]?.id ?? null)
        setVersion(appVersion)
        setLibraryPath(dataPath)
        if (loadedInputConfig) setInputConfig(normalizeInputConfig(loadedInputConfig))
      } catch {
        setToast('Unable to load your profiles or library.')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    let cancelled = false
    const unsubscribe = api.onGameRunningChanged((next) => {
      if (!cancelled) setRunningGames(next)
    })
    const unsubscribeBackup = api.onGameBackupStatusChanged((next) => {
      if (!cancelled) setBackupStatuses(next)
    })
    api
      .getRunningGames()
      .then((next) => {
        if (!cancelled) setRunningGames(next)
      })
      .catch(() => {
        /* running games are best effort */
      })
    api
      .getGameBackupStatuses()
      .then((next) => {
        if (!cancelled) setBackupStatuses(next)
      })
      .catch(() => {
        /* backup statuses are best effort */
      })
    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeBackup()
    }
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  const gamesRef = useRef<Game[]>([])
  useEffect(() => {
    gamesRef.current = games
  }, [games])

  const announceUnlocks = (previous: Game[], next: Game[]) => {
    const unlocked = next.flatMap((game) => {
      const prior = previous.find((item) => item.id === game.id)
      return game.achievements
        .filter(
          (achievement) =>
            achievement.unlockedAt &&
            !prior?.achievements.some((old) => old.id === achievement.id && old.unlockedAt),
        )
        .map((achievement) => `${game.title}: ${achievement.name}`)
    })
    if (unlocked.length > 0) setToast(`Achievement unlocked — ${unlocked[0]}`)
  }

  const activeId = profileState?.activeId
  useEffect(() => {
    if (!activeId) return
    return api.onLibraryChanged((profileId) => {
      if (profileId !== activeId) return
      api.getLibrary(profileId)
        .then((library) => {
          setGames(library.map(normalizeGame))
        })
        .catch(() => setToast('Could not refresh play time.'))
    })
  }, [activeId])

  useEffect(() => {
    if (!activeId) return
    return api.onAchievementUnlocked((event) => {
      if (event.profileId !== activeId) return
      setToast(`Achievement unlocked — ${event.gameTitle}: ${event.name}`)
    })
  }, [activeId])

  const activeProfile = profileState?.profiles.find((profile) => profile.id === profileState.activeId) ?? null

  const persist = async (next: Game[]) => {
    if (!profileState) return
    const previous = gamesRef.current
    setGames(next)
    try {
      const saved = await api.saveLibrary(profileState.activeId, next)
      announceUnlocks(previous, saved)
      setGames(saved)
    } catch {
      setToast('Could not save your library.')
    }
  }

  const persistWishlist = async (next: WishlistItem[]) => {
    if (!profileState) return
    setWishlist(next)
    try {
      const saved = await api.saveWishlist(profileState.activeId, next)
      setWishlist(saved)
    } catch {
      setToast('Could not save your wishlist.')
    }
  }

  const handleAddWishlist = (item: WishlistItem, note?: string) => {
    if (wishlist.some((existing) => existing.title.toLowerCase() === item.title.toLowerCase())) {
      setWishlistModal(false)
      setToast(`"${item.title}" is already on your wishlist.`)
      return
    }
    void persistWishlist([...wishlist, item])
    setWishlistModal(false)
    setToast(note ?? `${item.title} added to your wishlist.`)
  }

  const handleRemoveWishlist = (item: WishlistItem) => {
    void persistWishlist(wishlist.filter((existing) => existing.id !== item.id))
    setToast(`${item.title} removed from your wishlist.`)
  }

  const handleEditWishlist = (updated: WishlistItem, note?: string) => {
    void persistWishlist(
      wishlist.map((existing) => (existing.id === updated.id ? { ...existing, ...updated } : existing)),
    )
    setEditingWishlist(null)
    setToast(note ?? `${updated.title} updated.`)
  }

  const handleWishlistToLibrary = (item: WishlistItem) => {
    setModal({
      open: true,
      forceAdd: true,
      game: {
        id: newId(),
        title: item.title,
        executablePath: '',
        coverUrl: item.coverUrl,
        favorite: false,
        addedAt: new Date().toISOString(),
        totalPlaySeconds: 0,
        achievements: [],
        steamAppId: item.steamAppId,
      },
    })
  }

  const fetchInfoForGame = async (game: Game, force = false) => {
    if (!profileState) return
    if (game.category === 'recomp') return
    const key = `${profileState.activeId}:${game.id}`
    if (infoInFlight.current.has(key)) return
    if (!force && infoAttempted.current.has(key)) return

    infoAttempted.current.add(key)
    infoInFlight.current.add(key)
    setInfoState({ gameId: game.id, status: 'loading' })

    let result: GameInfoResult
    try {
      result = await api.fetchGameInfo(game.title, game.steamAppId)
    } catch {
      result = { error: 'Could not reach the game database.' }
    }

    infoInFlight.current.delete(key)
    const hasData = Boolean(
      result.description ||
        result.genres?.length ||
        result.screenshots?.length ||
        result.wideArtUrl ||
        result.artVersion ||
        result.controllerSupport ||
        typeof result.playstationSupport === 'boolean',
    )
    if (result.error && !hasData) {
      setInfoState({ gameId: game.id, status: 'error', message: result.error })
      return
    }

    const current = gamesRef.current
    if (!current.some((item) => item.id === game.id)) {
      setInfoState(null)
      return
    }

    const next = current.map((item) =>
      item.id === game.id
        ? {
            ...item,
            description: result.description ?? item.description,
            genres: result.genres?.length ? result.genres : item.genres,
            screenshots: result.screenshots?.length ? result.screenshots : item.screenshots,
            coverUrl: result.coverUrl ?? item.coverUrl,
            wideArtUrl: result.wideArtUrl ?? item.wideArtUrl,
            artVersion: result.artVersion ?? item.artVersion,
            controllerSupport: result.controllerSupport ?? item.controllerSupport,
            playstationSupport: result.playstationSupport ?? item.playstationSupport,
            steamAppId: result.appId ?? item.steamAppId,
            infoFetchedAt: new Date().toISOString(),
          }
        : item,
    )

    setInfoState(null)
    await persist(next)
  }

  // Existing Steam library games predate the PlayStation-support metadata.
  // Upgrade them once in the background with a lightweight category lookup so
  // native DualShock/DualSense pass-through works before the first launch.
  useEffect(() => {
    if (loading || !profileState?.activeId) return
    const activeId = profileState.activeId
    const pending = games.filter(
      (game) =>
        typeof game.steamAppId === 'number' &&
        Number.isInteger(game.steamAppId) &&
        game.steamAppId > 0 &&
        typeof game.playstationSupport !== 'boolean' &&
        !controllerInfoAttempted.current.has(`${activeId}:${game.id}`),
    )
    if (pending.length === 0) return
    let cancelled = false
    void (async () => {
      const updates = new Map<
        string,
        { controllerSupport?: Game['controllerSupport']; playstationSupport?: boolean }
      >()
      for (const game of pending) {
        const key = `${activeId}:${game.id}`
        controllerInfoAttempted.current.add(key)
        try {
          const caps = await api.fetchControllerSupport(game.steamAppId as number)
          if (caps && !cancelled) updates.set(game.id, caps)
        } catch {
          /* controller metadata is best effort */
        }
      }
      if (cancelled || updates.size === 0) return
      const current = gamesRef.current
      if (!current.some((game) => updates.has(game.id))) return
      const next = current.map((game) => {
        const caps = updates.get(game.id)
        return caps
          ? {
              ...game,
              controllerSupport: caps.controllerSupport ?? game.controllerSupport,
              playstationSupport: caps.playstationSupport ?? game.playstationSupport,
            }
          : game
      })
      try {
        const saved = await api.saveLibrary(activeId, next)
        if (!cancelled) setGames(saved)
      } catch {
        /* launching still works without the metadata */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [loading, profileState?.activeId, games])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    let result = games.filter((game) => {
      if (filter === 'pc') return (game.category ?? 'pc') === 'pc'
      if (filter === 'recomp') return game.category === 'recomp'
      if (filter === 'app') return game.category === 'app'
      if (filter === 'favorites') return game.favorite
      if (filter === 'recent') return Boolean(game.lastPlayed)
      return true
    })
    if (needle) {
      result = result.filter(
        (game) =>
          game.title.toLowerCase().includes(needle) ||
          game.executablePath.toLowerCase().includes(needle),
      )
    }
    return filter === 'recent'
      ? [...result].sort((a, b) => (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? ''))
      : [...result].sort((a, b) => a.title.localeCompare(b.title))
  }, [games, query, filter])

  const categoryFilter =
    filter === 'pc' || filter === 'recomp' || filter === 'app'
  const selected = categoryFilter
    ? (selectedId ? filtered.find((game) => game.id === selectedId) : null) ??
      filtered[0] ??
      null
    : games.find((game) => game.id === selectedId) ?? filtered[0] ?? games[0] ?? null
  const infoForSelected = selected && infoState?.gameId === selected.id ? infoState : null

  useEffect(() => {
    const executablePath = selected?.executablePath?.trim() ?? ''
    if (!executablePath) {
      setGameVersion(null)
      return
    }
    let cancelled = false
    if (versionCache.current.has(executablePath)) {
      setGameVersion({
        path: executablePath,
        value: versionCache.current.get(executablePath) ?? null,
        loading: false,
      })
      return
    }
    setGameVersion({ path: executablePath, value: null, loading: true })
    api
      .getGameVersion(executablePath)
      .then((value) => {
        const resolved = value || null
        versionCache.current.set(executablePath, resolved)
        if (!cancelled) setGameVersion({ path: executablePath, value: resolved, loading: false })
      })
      .catch(() => {
        versionCache.current.set(executablePath, null)
        if (!cancelled) setGameVersion({ path: executablePath, value: null, loading: false })
      })
    return () => {
      cancelled = true
    }
  }, [selected?.executablePath])

  const selectedVersion =
    gameVersion && gameVersion.path === selected?.executablePath?.trim()
      ? gameVersion.loading
        ? 'Detecting…'
        : gameVersion.value ?? 'Unknown'
      : selected?.executablePath
        ? 'Detecting…'
        : 'Unknown'

  useEffect(() => {
    if (loading || !profileState || !selected || hasGameInfo(selected)) return
    const key = `${profileState.activeId}:${selected.id}`
    if (infoAttempted.current.has(key)) return
    void fetchInfoForGame(selected)
    // Only run when the shown game or profile changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, loading, profileState?.activeId])

  const isGameRunning = (game: Game) =>
    Boolean(
      profileState &&
        runningGames.some(
          (entry) => entry.profileId === profileState.activeId && entry.gameId === game.id,
        ),
    )

  const backupStatusFor = (game: Game) =>
    profileState
      ? backupStatuses.find(
          (entry) => entry.profileId === profileState.activeId && entry.gameId === game.id,
        )
      : undefined

  const backupStatusLabel = (game: Game, status: GameBackupStatus) => {
    if (status.status === 'running') return `Backing up ${game.title} saves…`
    if (status.status === 'ok') {
      const count = status.locationsBackedUp
      const detail = count ? ` (${count} location${count === 1 ? '' : 's'})` : ''
      return `Saves backed up ${formatDate(status.at)}${detail} — click to open the backup folder`
    }
    if (status.status === 'error') return `Save backup failed: ${status.message || 'Unknown error'}`
    return status.message || 'No saves were found to back up.'
  }

  const handleLaunch = async (
    game: Game,
    options?: { quietSuccess?: boolean },
  ): Promise<LaunchResult> => {
    if (!profileState) return { ok: false, error: 'No profile is active.' }
    if (isGameRunning(game)) {
      setToast(`${game.title} is already running.`)
      return { ok: false, error: `${game.title} is already running.` }
    }
    const holdSplash = Boolean(options?.quietSuccess)
    if (holdSplash) {
      try {
        await api.window.holdLaunchSplash()
      } catch {
        /* splash hold is best effort */
      }
    }
    try {
      const result = game.builtinApp
        ? await api.launchWebApp(game.builtinApp, profileState.activeId, game.id)
        : await api.launchGame(
            profileState.activeId,
            game.id,
            game.executablePath,
            options?.quietSuccess ? { suppressToast: true } : undefined,
          )
      if (!result.ok) {
        if (holdSplash) void api.window.releaseLaunchSplash().catch(() => undefined)
        setToast(result.error ?? 'Could not launch this game.')
        return result
      }
      // MetroX shows its own fullscreen launch splash instead of a toast.
      if (!options?.quietSuccess) {
        setToast(
          game.builtinApp
            ? `Opening ${game.title} - controller navigation is ready`
            : `Launching ${game.title} - play time is being tracked`,
        )
      }
      return result
    } catch {
      if (holdSplash) void api.window.releaseLaunchSplash().catch(() => undefined)
      setToast(game.builtinApp ? `Could not open ${game.title}.` : 'Could not launch this game.')
      return { ok: false, error: game.builtinApp ? `Could not open ${game.title}.` : 'Could not launch this game.' }
    }
  }

  const handleStop = async (game: Game) => {
    if (!profileState) return
    try {
      const result = await api.stopGame(profileState.activeId, game.id)
      if (!result.ok) {
        setToast(result.error ?? 'Could not stop this game.')
        return
      }
      setToast(`Stopping ${game.title}…`)
    } catch {
      setToast('Could not stop this game.')
    }
  }

  // The fullscreen intro plays from the METROX button (or screen center on a
  // startup launch) once the window is already fullscreen, then dissolves into
  // MetroX. CALM motion skips it and switches immediately.
  const metroXLaunchLook = () => {
    let preferences: ReturnType<typeof loadMetroXPreferences> | null = null
    try {
      preferences = loadMetroXPreferences()
    } catch {
      /* fall back to defaults */
    }
    if (preferences?.motion === 'calm') return null
    const accent = metroXAccentDefinition(preferences?.accent ?? 'cyan')
    return { accent: accent.color, accentBright: accent.bright }
  }

  const nextFrame = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  useEffect(() => {
    if (!metroXLaunchFx || metroXLaunchFx.phase !== 'play') return
    const key = metroXLaunchFx.key
    const timer = window.setTimeout(() => {
      setMetroXLaunchFx((current) => (current?.key === key ? null : current))
    }, 2700)
    return () => window.clearTimeout(timer)
  }, [metroXLaunchFx])

  const enterMetroX = async (origin?: { x: number; y: number }) => {
    if (metroXEntering.current) return
    metroXEntering.current = true
    let coverShown = false
    try {
      // A Windows sign-in launch starts behind the loading splash; wait for
      // the window to be shown before switching it to fullscreen.
      if (document.visibilityState !== 'visible') {
        await new Promise<void>((resolve) => {
          let timer = 0
          const done = () => {
            if (document.visibilityState !== 'visible') return
            document.removeEventListener('visibilitychange', done)
            window.removeEventListener('focus', done)
            window.clearTimeout(timer)
            resolve()
          }
          // Matches the startup splash's maximum lifetime.
          timer = window.setTimeout(() => {
            document.removeEventListener('visibilitychange', done)
            window.removeEventListener('focus', done)
            resolve()
          }, 16000)
          document.addEventListener('visibilitychange', done)
          window.addEventListener('focus', done)
        })
      }
      const look = metroXLaunchLook()
      const fullscreenState = api.window.isFullScreen().catch(() => false)
      if (look) {
        // Put an already-fullscreen curtain over the display before the window
        // switches, so no part of the window-to-fullscreen change is visible.
        try {
          coverShown = await api.window.showFullscreenCover(look.accent)
        } catch {
          coverShown = false
        }
        metroXLaunchFxKey.current += 1
        setMetroXLaunchFx({
          key: metroXLaunchFxKey.current,
          phase: 'prime',
          x: origin?.x ?? 0,
          y: origin?.y ?? 0,
          centered: !origin,
          ...look,
        })
      }
      const wasFullscreen = Boolean(await fullscreenState)
      metroXWasFullscreen.current = wasFullscreen
      if (!wasFullscreen) {
        const widthBefore = window.innerWidth
        const heightBefore = window.innerHeight
        try {
          await api.window.setFullScreen(true)
        } catch {
          /* fullscreen is best effort; MetroX still fills the window */
        }
        // Wait until the renderer has actually received the fullscreen
        // viewport before measuring the launch button or playing the intro.
        const settleBy = performance.now() + 700
        while (
          performance.now() < settleBy &&
          window.innerWidth === widthBefore &&
          window.innerHeight === heightBefore
        ) {
          await nextFrame()
        }
      }
      if (look) {
        // Paint the fullscreen intro backdrop behind the curtain first.
        await nextFrame()
        await nextFrame()
        // The launch button moved with the fullscreen layout; aim the portal
        // at its current position.
        let launchOrigin = origin
        if (origin) {
          const button = document.querySelector<HTMLElement>('.metrox-launch')
          if (button) {
            const rect = button.getBoundingClientRect()
            launchOrigin = {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            }
          }
        }
        const placed = {
          phase: 'play' as const,
          x: launchOrigin?.x ?? 0,
          y: launchOrigin?.y ?? 0,
          centered: !launchOrigin,
          ...look,
        }
        setMetroXLaunchFx((current) => (current ? { ...current, ...placed } : current))
        setMetroX(true)
        // Let the fullscreen intro paint under the matching curtain before
        // lifting it, so an old windowed surface can never show through in the
        // first frames of the fullscreen switch.
        await nextFrame()
        await nextFrame()
        await new Promise<void>((resolve) => window.setTimeout(resolve, 40))
        if (coverShown) {
          coverShown = false
          try {
            await api.window.hideFullscreenCover()
          } catch {
            /* the curtain hides itself if it fails */
          }
        }
      } else {
        setMetroXLaunchFx(null)
        setMetroX(true)
      }
    } finally {
      if (coverShown) void api.window.hideFullscreenCover().catch(() => undefined)
      metroXEntering.current = false
    }
  }

  const exitMetroX = () => {
    setMetroXLaunchFx(null)
    setMetroX(false)
    void api.window.clearMetroXReturn().catch(() => undefined)
    void api.window.releaseLaunchSplash().catch(() => undefined)
    void api.window.hideFullscreenCover().catch(() => undefined)
    void api.window.setFullScreen(metroXWasFullscreen.current).catch(() => undefined)
  }

  // Console-style game launch handoff: keep the fullscreen cover artwork above
  // the incoming game, then fade it straight into the now-focused game window
  // and minimize Metro. MetroX stays mounted in the background; when the game
  // closes the main process restores and focuses it fullscreen again.
  const handoffMetroXToGame = async (gameId: string | null) => {
    setMetroXLaunchFx(null)
    void api.window.hideFullscreenCover().catch(() => undefined)
    let fadeMs = 420
    try {
      fadeMs = loadMetroXPreferences().motion === 'calm' ? 90 : 420
    } catch {
      /* default fade */
    }
    let handedOff = false
    try {
      handedOff = await api.window.handoffToGame({
        fadeMs,
        wasFullscreen: metroXWasFullscreen.current,
        profileId: profileState?.activeId,
        gameId: gameId ?? undefined,
      })
    } catch {
      handedOff = false
    }
    if (!handedOff) {
      void api.window.releaseLaunchSplash().catch(() => undefined)
      try {
        await api.window.setFullScreen(metroXWasFullscreen.current)
      } catch {
        /* fullscreen restore is best effort */
      }
      try {
        await api.window.minimize()
      } catch {
        /* minimizing is best effort */
      }
    }
  }

  const openGameFromMetroX = (game: Game) => {
    setSelectedId(game.id)
    setPage('library')
    exitMetroX()
  }

  // When the user asked Metro to start in MetroX, open it straight away instead
  // of waiting on the launcher screen.
  const launchMetroXResolved = useRef(false)
  useEffect(() => {
    if (loading || launchMetroXResolved.current) return
    let active = true
    api
      .getPreferences()
      .then((preferences) => {
        if (!active || launchMetroXResolved.current) return
        launchMetroXResolved.current = true
        if (preferences?.launchIntoMetroX) void enterMetroX()
      })
      .catch(() => {
        if (active) launchMetroXResolved.current = true
      })
    return () => {
      active = false
    }
    // Launch decision: run once the initial library load has settled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  const handleCreateShortcut = async (game: Game) => {
    setContextMenu(null)
    try {
      const result = await api.createGameShortcut(game.title, game.executablePath)
      setToast(
        result.ok
          ? `Desktop shortcut created for ${game.title}.`
          : result.error ?? 'Could not create the desktop shortcut.',
      )
    } catch {
      setToast('Could not create the desktop shortcut.')
    }
  }

  const handleSyncAchievements = async (game: Game) => {
    if (!profileState) return
    setToast(`Checking achievement files for ${game.title}…`)
    try {
      const result = await api.syncAchievements(profileState.activeId, game.id)
      const library = await api.getLibrary(profileState.activeId)
      setGames(library.map(normalizeGame))

      if (!result.ok && result.error) {
        setToast(result.error)
      } else if (result.unlocked > 0) {
        setToast(`${result.unlocked} new achievement${result.unlocked === 1 ? '' : 's'} synced for ${game.title}.`)
      } else if (result.synced > 0) {
        setToast(`Achievements synced for ${game.title}.`)
      } else {
        setToast(`Achievements are up to date for ${game.title}.`)
      }
    } catch {
      setToast('Could not sync achievements.')
    }
  }

  const handleDelete = (game: Game) => {
    if (!window.confirm(`Remove "${game.title}" from your library? The game files will not be deleted.`)) return
    const next = games.filter((item) => item.id !== game.id)
    persist(next)
    if (selectedId === game.id) setSelectedId(next[0]?.id ?? null)
    setToast(`${game.title} removed from library.`)
  }

  const handleToggleFavorite = (game: Game) => {
    persist(games.map((item) => (item.id === game.id ? { ...item, favorite: !item.favorite } : item)))
  }

  const handleToggleMetroInput = (game: Game) => {
    if (!inputConfig || !inputConfig.enabled) return
    const previous = inputConfig
    const next = toggleMetroInputForGame(inputConfig, game)
    setInputConfig(next)
    api.saveInputConfig(next)
      .then((saved) => {
        if (saved) setInputConfig(normalizeInputConfig(saved))
      })
      .catch(() => {
        setInputConfig(previous)
        setToast('Could not save the Metro Input setting.')
      })
  }

  const openContextMenu = (event: ReactMouseEvent, game: Game) => {
    event.preventDefault()
    event.stopPropagation()
    const width = 200
    const height = 290
    setContextMenu({
      x: Math.min(event.clientX, window.innerWidth - width - 10),
      y: Math.min(event.clientY, window.innerHeight - height - 10),
      game,
    })
  }

  const handleSave = (game: Game, note?: string) => {
    const exists = games.some((item) => item.id === game.id)
    const saved = persist(
      exists ? games.map((item) => (item.id === game.id ? game : item)) : [...games, game],
    )
    setSelectedId(game.id)
    setModal({ open: false })
    if (!exists) {
      setQuery('')
      setFilter(
        game.category === 'app' && !DESKTOP_APPS_TAB_ENABLED
          ? 'all'
          : game.category === 'app'
            ? 'app'
            : game.category === 'recomp'
              ? 'recomp'
              : 'pc',
      )
    }
    setToast(note ?? (exists ? 'Game details updated.' : `${game.title} added to your library.`))
    return saved
  }

  const openAddRecomp = () => setRecompModal({ mode: 'add' })

  const openEditGame = (game: Game) => {
    if (game.category === 'recomp') {
      setRecompModal({ mode: 'edit', game })
      return
    }
    setModal({ open: true, game })
  }

  const handleRecompSave = (game: Game, note?: string) => {
    setRecompModal(null)
    setQuery('')
    setFilter('recomp')
    const activeId = profileState?.activeId
    const saved = handleSave(game, note)
    if (!activeId || game.category !== 'recomp') return
    // Pull the ReComp's Recomp Achievements list right after it is added or
    // edited so its unlockable achievements show up in the library.
    void Promise.resolve(saved)
      .then(async () => {
        try {
          const result = await api.syncAchievements(activeId, game.id, { force: false })
          const library = await api.getLibrary(activeId)
          setGames(library.map(normalizeGame))
          if (result.synced > 0) {
            setToast(`${game.title}: ReComp achievements loaded.`)
          } else if (result.unlocked > 0) {
            setToast(
              `${result.unlocked} achievement${result.unlocked === 1 ? '' : 's'} found for ${game.title}.`,
            )
          }
        } catch {
          /* the ReComp is saved even when achievements cannot be loaded yet */
        }
      })
  }

  const patchGame = (gameId: string, patch: (game: Game) => Game) => {
    persist(games.map((game) => (game.id === gameId ? patch(game) : game)))
  }

  const handleToggleAchievement = (gameId: string, achievementId: string) => {
    patchGame(gameId, (game) => ({
      ...game,
      achievements: (game.achievements ?? []).map((achievement) =>
        achievement.id === achievementId
          ? { ...achievement, unlockedAt: achievement.unlockedAt ? undefined : new Date().toISOString() }
          : achievement,
      ),
    }))
  }

  const handleDeleteAchievement = (gameId: string, achievementId: string) => {
    patchGame(gameId, (game) => ({
      ...game,
      achievements: (game.achievements ?? []).filter((achievement) => achievement.id !== achievementId),
    }))
  }

  const loadLibraryFor = async (state: ProfileState) => {
    const [library, savedWishlist] = await Promise.all([
      api.getLibrary(state.activeId),
      api.getWishlist(state.activeId),
    ])
    setGames(library.map(normalizeGame))
    setWishlist(savedWishlist)
    setSelectedId(library[0]?.id ?? null)
    setQuery('')
    setFilter('all')
  }

  const handleSelectProfile = async (id: string) => {
    if (!profileState || id === profileState.activeId) {
      setProfileMenuOpen(false)
      return
    }
    setLoading(true)
    try {
      const state = await api.activateProfile(id)
      setProfileState(state)
      await loadLibraryFor(state)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not switch profiles.')
    } finally {
      setLoading(false)
      setProfileMenuOpen(false)
    }
  }

  const handleCreateProfile = async (name: string) => {
    try {
      const state = await api.createProfile(name)
      setProfileState(state)
      await loadLibraryFor(state)
      setProfileModal(null)
      setProfileMenuOpen(false)
      setToast(`Profile "${name}" created.`)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not create profile.')
    }
  }

  const handleRenameProfile = async (name: string) => {
    if (!profileModal?.profile) return
    try {
      const state = await api.renameProfile(profileModal.profile.id, name)
      setProfileState(state)
      setProfileModal(null)
      setProfileMenuOpen(false)
      setToast(`Profile renamed to "${name}".`)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not rename profile.')
    }
  }

  const handleDeleteProfile = async (profile: Profile) => {
    if (!profileState || profileState.profiles.length <= 1) return
    if (!window.confirm(`Delete profile "${profile.name}"? Its library will be removed.`)) return
    try {
      const state = await api.deleteProfile(profile.id)
      setProfileState(state)
      await loadLibraryFor(state)
      setProfileMenuOpen(false)
      setToast(`Profile "${profile.name}" deleted.`)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not delete profile.')
    }
  }

  const selectedInputEnabled = selected
    ? isMetroInputEnabledForGame(inputConfig, selected)
    : false
  const contextMenuInputEnabled = contextMenu
    ? isMetroInputEnabledForGame(inputConfig, contextMenu.game)
    : false

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-controls-row">
          <div className="brand">
            <svg className="brand-mark-svg" viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">
              <defs>
                <linearGradient id="metroGrad" x1="12" y1="14" x2="52" y2="52" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#a8e8ff" />
                  <stop offset="100%" stopColor="#66c0f4" />
                </linearGradient>
              </defs>
              <path
                d="M14 48V20L32 38L50 20V48"
                fill="none"
                stroke="url(#metroGrad)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="14" cy="20" r="4.2" fill="#f5fbff" stroke="#9fe3ff" strokeWidth="2.6" />
              <circle cx="50" cy="20" r="4.2" fill="#f5fbff" stroke="#9fe3ff" strokeWidth="2.6" />
            </svg>
            <span className="brand-name">METRO</span>
            <button
              className={`brand-settings ${page === 'settings' ? 'active' : ''}`}
              onClick={() => setPage('settings')}
              title="Settings"
              aria-label="Settings"
            >
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>

          <div className="window-controls">
            <button onClick={() => api.window.minimize()} aria-label="Minimize">─</button>
            <button onClick={() => api.window.toggleMaximize()} aria-label="Maximize">□</button>
            <button className="close-control" onClick={() => api.window.close()} aria-label="Close">×</button>
          </div>
        </div>

        <div className="titlebar-row">
          <nav className="top-nav">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                className={`top-nav-item ${page === item.key ? 'active' : ''}`}
                onClick={() => {
                  setPage(item.key)
                }}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            className="metrox-launch"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              void enterMetroX({
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              })
            }}
            title="Open MetroX mode"
            aria-label="Open MetroX mode"
          >
            <span className="metrox-launch-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                width="11"
                height="11"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 9V4h5" />
                <path d="M20 15v5h-5" />
                <path d="M20 9V4h-5" />
                <path d="M4 15v5h5" />
              </svg>
            </span>
            METRO<span className="metrox-launch-x">X</span>
          </button>

          <div className="titlebar-right">
          {page === 'library' && (
            <div className="top-search">
              <span className="search-glyph">⌕</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search your library"
                aria-label="Search your library"
              />
              {query && (
                <button className="clear-search" onClick={() => setQuery('')} aria-label="Clear search">
                  ×
                </button>
              )}
            </div>
          )}

          {activeProfile && profileState && (
            <div className="profile-area">
              <button
                className="profile-chip"
                onClick={() => setProfileMenuOpen((open) => !open)}
                title="Switch profile"
              >
                <span className="profile-avatar" style={{ background: activeProfile.color }}>
                  {initials(activeProfile.name)}
                </span>
                <span className="profile-name">{activeProfile.name}</span>
                <span className="profile-caret">▾</span>
              </button>

              {profileMenuOpen && (
                <ProfileMenu
                  state={profileState}
                  onSelect={handleSelectProfile}
                  onCreate={() => {
                    setProfileMenuOpen(false)
                    setProfileModal({ mode: 'create' })
                  }}
                  onRename={(profile) => {
                    setProfileMenuOpen(false)
                    setProfileModal({ mode: 'rename', profile })
                  }}
                  onDelete={handleDeleteProfile}
                  onClose={() => setProfileMenuOpen(false)}
                />
              )}
            </div>
          )}
          </div>
        </div>

      </header>

      <div className="workspace">
        <aside className={`sidebar ${page !== 'library' ? 'is-hidden' : ''}`}>
          <div className="side-heading">
            <span>LIBRARY</span>
          </div>

          <div className="side-filters">
            {DESKTOP_FILTERS.map(
              ([key, label]) => (
                <button
                  key={key}
                  className={`side-filter ${filter === key ? 'active' : ''}`}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ),
            )}
          </div>

          <div className="side-list">
            {filtered.length === 0 ? (
              <p className="side-empty">{games.length === 0 ? 'No games yet.' : 'No matches found.'}</p>
            ) : (
              filtered.map((game) => (
                <button
                  key={game.id}
                  className={`side-game ${selected?.id === game.id ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedId(game.id)
                  }}
                  onContextMenu={(event) => openContextMenu(event, game)}
                >
                  <span className="side-thumb" style={artStyle(game)}>
                    {!game.coverUrl && initials(game.title)}
                  </span>
                  <span className="side-game-copy">
                    <strong>{game.title}</strong>
                    <small>{game.lastPlayed ? `Played ${formatDate(game.lastPlayed)}` : 'Never played'}</small>
                  </span>
                  {game.favorite && <span className="side-star">★</span>}
                </button>
              ))
            )}
          </div>

          <div className="add-game-actions">
            <button className="add-game-footer" onClick={() => setModal({ open: true })}>
              + ADD A GAME
            </button>
            <button
              className="add-game-footer add-recomp-footer"
              onClick={openAddRecomp}
            >
              + ADD A RECOMP
            </button>
          </div>
        </aside>

        <main className="content">
          {page === 'home' ? (
            loading ? (
              <div className="empty-state">Loading your home…</div>
            ) : (
              <HomePage
                games={games}
                onOpenGame={(game) => {
                  setSelectedId(game.id)
                  setPage('library')
                }}
                onAddGame={() => setModal({ open: true })}
                onAddRecomp={openAddRecomp}
              />
            )
          ) : page === 'wishlist' ? (
            <WishlistPage
              items={wishlist}
              onAdd={() => setWishlistModal(true)}
              onEdit={(item) => setEditingWishlist(item)}
              onRemove={handleRemoveWishlist}
              onAddToLibrary={handleWishlistToLibrary}
            />
          ) : page === 'settings' ? (
            <SettingsPage
              theme={theme}
              onThemeChange={setTheme}
              profiles={profileState?.profiles ?? []}
              activeProfileId={profileState?.activeId ?? ''}
              metroXOpen={metroX}
              onInputConfigChange={setInputConfig}
            />
          ) : loading ? (
            <div className="empty-state">Loading your library…</div>
          ) : games.length === 0 ? (
            <div className="empty-state">
              <div className="empty-emblem">◉</div>
              <h2>Your library is empty</h2>
              <p>Add a PC game installed on this computer, or browse the ReComp catalog for a native recompilation or source port.</p>
              <div className="empty-actions-row">
                <button className="primary-button" onClick={() => setModal({ open: true })}>
                  ADD YOUR FIRST GAME
                </button>
                <button className="secondary-button" onClick={openAddRecomp}>
                  ADD A RECOMP
                </button>
              </div>
            </div>
          ) : filter === 'recomp' && !games.some((game) => game.category === 'recomp') ? (
            <div className="empty-state">
              <div className="empty-emblem">+</div>
              <h2>No ReComps yet</h2>
              <p>Browse the live recomp.party catalog to add a static recompilation or source port with metadata and cover art.</p>
              <div className="empty-actions-row">
                <button className="primary-button" onClick={openAddRecomp}>
                  ADD A RECOMP
                </button>
                <button className="secondary-button" onClick={() => setFilter('all')}>
                  ALL GAMES
                </button>
              </div>
            </div>
          ) : !selected ? (
            <div className="empty-state">
              <h2>No games match this view</h2>
              <p>Try another filter or clear your search.</p>
              <button
                className="secondary-button"
                onClick={() => {
                  setQuery('')
                  setFilter('all')
                }}
              >
                RESET VIEW
              </button>
            </div>
          ) : (
            <div className="detail-view">
              <section
                className="hero"
                style={artStyle(selected, true)}
                onContextMenu={(event) => openContextMenu(event, selected)}
              >
                <div className="hero-corner-actions">
                  <button
                    className={`hero-icon-button star ${selected.favorite ? 'active' : ''}`}
                    onClick={() => handleToggleFavorite(selected)}
                    title={selected.favorite ? 'Remove from favorites' : 'Add to favorites'}
                    aria-label={selected.favorite ? 'Remove from favorites' : 'Add to favorites'}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill={selected.favorite ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 3.2l2.72 5.5 6.08.89-4.4 4.28 1.04 6.05L12 17l-5.44 2.92 1.04-6.05-4.4-4.28 6.08-.89L12 3.2Z" />
                    </svg>
                  </button>
                  <button
                    className="hero-icon-button"
                    onClick={() => openEditGame(selected)}
                    title={selected.category === 'recomp' ? 'Edit ReComp' : 'Edit details'}
                    aria-label={selected.category === 'recomp' ? 'Edit ReComp' : 'Edit details'}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  </button>
                </div>
                <div className="hero-content">
                  <h1>{selected.title}</h1>
                  <div className="hero-actions">
                    {isGameRunning(selected) ? (
                      <button
                        className="play-button stop"
                        onClick={() => void handleStop(selected)}
                        title={`Stop ${selected.title}`}
                      >
                        <span className="play-glyph">■</span> STOP
                      </button>
                    ) : (
                      <button className="play-button" onClick={() => void handleLaunch(selected)}>
                        <span className="play-glyph">▶</span> PLAY
                      </button>
                    )}
                    <button
                      className={`input-toggle-button ${selectedInputEnabled ? 'is-on' : ''}`}
                      onClick={() => handleToggleMetroInput(selected)}
                      disabled={!inputConfig?.enabled}
                      aria-pressed={selectedInputEnabled}
                      title={
                        !inputConfig?.enabled
                          ? 'Metro Input is turned off in Settings'
                          : selectedInputEnabled
                            ? `Disable Metro Input for ${selected.title}`
                            : `Enable Metro Input for ${selected.title}`
                      }
                    >
                      <GamepadIcon size={21} />
                      <span className="input-toggle-state" aria-hidden="true" />
                    </button>
                    {(() => {
                      if (isGameRunning(selected)) return null
                      const backup = backupStatusFor(selected)
                      if (!backup || backup.status === 'skipped') return null
                      return (
                        <button
                          className={`backup-status-badge ${backup.status}`}
                          title={backupStatusLabel(selected, backup)}
                          aria-label={backupStatusLabel(selected, backup)}
                          onClick={() => {
                            if (backup.status === 'ok') {
                              void api.openSaveBackupFolder()
                            } else if (backup.status === 'running') {
                              setToast(`Backing up ${selected.title} saves…`)
                            } else {
                              setToast(backup.message || 'Save backup failed.')
                            }
                          }}
                        >
                          {backup.status === 'running' ? (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M20 12a8 8 0 1 1-2.34-5.66" />
                              <path d="M20 4v4h-4" />
                            </svg>
                          ) : backup.status === 'ok' ? (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M20 11.2V12a8 8 0 1 1-4.75-7.31" />
                              <path d="M20.5 4.5 12 13l-2.6-2.6" />
                            </svg>
                          ) : (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 3.2 2.8 19h18.4L12 3.2Z" />
                              <path d="M12 9v4.4" />
                              <path d="M12 16.6h.01" />
                            </svg>
                          )}
                        </button>
                      )
                    })()}
                  </div>
                  <p className="hero-meta">
                    {selected.lastPlayed ? `Last played ${formatDate(selected.lastPlayed)}` : 'Never played'}
                    <span className="dot">•</span>
                    {formatPlayTime(selected.totalPlaySeconds)} played
                  </p>
                </div>
              </section>

              <div className="detail-panels">
                <section className="panel about-panel">
                  <h2>ABOUT THIS GAME</h2>
                  {selected.description && <p className="muted-copy about-description">{selected.description}</p>}

                  {selected.genres && selected.genres.length > 0 && (
                    <div className="about-genres">
                      <span className="about-label">GENRES</span>
                      <div className="genre-pills">
                        {selected.genres.map((genre) => (
                          <span key={genre} className="genre-pill">
                            {genre}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {selected.screenshots && selected.screenshots.length > 0 && (
                    <div className="sneak-peeks">
                      <h3>SNEAK PEEKS</h3>
                      <div className="sneak-grid">
                        {selected.screenshots.slice(0, 3).map((url, index) => (
                          <img
                            key={url}
                            src={url}
                            alt={`${selected.title} sneak peek ${index + 1}`}
                            loading="lazy"
                            onClick={() => setPeekModal({ open: true, index })}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {!hasGameInfo(selected) && (
                    <div className="about-empty">
                      {infoForSelected?.status === 'error' ? (
                        <>
                          <p className="panel-note">{infoForSelected.message ?? 'Game details could not be loaded.'}</p>
                          <button
                            className="secondary-button about-retry"
                            onClick={() => fetchInfoForGame(selected, true)}
                          >
                            RETRY
                          </button>
                        </>
                      ) : (
                        <p className="panel-note">Pulling the description, genres, and screenshots…</p>
                      )}
                    </div>
                  )}
                </section>

                <AchievementsPanel
                  game={selected}
                  onToggle={handleToggleAchievement}
                  onDelete={handleDeleteAchievement}
                  onSync={() => handleSyncAchievements(selected)}
                />
              </div>
            </div>
          )}
        </main>

        {page === 'library' && selected && (
          <aside className="right-rail">
            <section className="rail-block">
              <h3>GAME DETAILS</h3>
              <dl>
                <div><dt>Title</dt><dd>{selected.title}</dd></div>
                <div><dt>Version</dt><dd>{selectedVersion}</dd></div>
                <div><dt>Added</dt><dd>{formatDate(selected.addedAt)}</dd></div>
                <div><dt>Last played</dt><dd>{formatDate(selected.lastPlayed)}</dd></div>
                <div><dt>Favorite</dt><dd>{selected.favorite ? 'Yes' : 'No'}</dd></div>
              </dl>
            </section>

            {selected.recomp && (
              <section className="rail-block">
                <h3>RECOMP PROJECT</h3>
                <dl>
                  <div><dt>Project</dt><dd>{selected.recomp.repo}</dd></div>
                  <div>
                    <dt>Original</dt>
                    <dd>
                      {selected.recomp.platform}
                      {selected.recomp.originalReleaseYear ? ` · ${selected.recomp.originalReleaseYear}` : ''}
                    </dd>
                  </div>
                  <div><dt>Type</dt><dd>{selected.recomp.kindLabel}</dd></div>
                  {selected.recomp.latestRelease?.tag && (
                    <div>
                      <dt>Latest</dt>
                      <dd>
                        {selected.recomp.latestRelease.tag}
                        {selected.recomp.latestRelease.date
                          ? ` · ${formatDate(selected.recomp.latestRelease.date)}`
                          : ''}
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="rail-actions">
                  {selected.recomp.pageUrl && (
                    <button
                      className="rail-action"
                      onClick={() => void api.openExternal(selected.recomp!.pageUrl!)}
                    >
                      OPEN PAGE
                    </button>
                  )}
                  {selected.recomp.githubUrl && (
                    <button
                      className="rail-action"
                      onClick={() => void api.openExternal(selected.recomp!.githubUrl!)}
                    >
                      GITHUB
                    </button>
                  )}
                </div>
              </section>
            )}

            <section className="rail-block">
              <h3>PLAY TIME</h3>
              <dl>
                <div><dt>Total</dt><dd>{formatPlayTime(selected.totalPlaySeconds)}</dd></div>
                <div>
                  <dt>Achievements</dt>
                  <dd>{selected.achievements.filter((achievement) => achievement.unlockedAt).length}/{selected.achievements.length}</dd>
                </div>
              </dl>
            </section>

            <section className="rail-block">
              <h3>FILE LOCATION</h3>
              <p className="rail-path">Installed on :</p>
              <p className="rail-drive">{driveLetterForPath(selected.executablePath)}</p>
              <div className="rail-actions">
                <button className="rail-action" onClick={() => api.openGameFolder(selected.executablePath)}>
                  OPEN FOLDER
                </button>
                <button className="rail-action" onClick={() => api.revealGame(selected.executablePath)}>
                  SHOW FILE
                </button>
              </div>
            </section>

            <section className="rail-block stats-block">
              <h3>LIBRARY STATS</h3>
              <div className="stat-grid">
                <div><strong>{games.length}</strong><span>GAMES</span></div>
                <div><strong>{games.filter((game) => game.favorite).length}</strong><span>FAVORITES</span></div>
                <div>
                  <strong>{formatPlayTime(games.reduce((sum, game) => sum + game.totalPlaySeconds, 0))}</strong>
                  <span>PLAY TIME</span>
                </div>
              </div>
            </section>
          </aside>
        )}
      </div>

      <footer className="statusbar">
        <span className="status-dot" />
        <span>Library stored locally</span>
        <span className="status-separator">|</span>
        <span>Profile: {activeProfile?.name ?? '—'}</span>
        <span className="status-separator">|</span>
        <span className="status-path">{libraryPath}</span>
        <span className="status-version">v{version}</span>
      </footer>

      {contextMenu && (
        <div
          className="game-context-menu"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onContextMenu={(event) => event.preventDefault()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div className="game-context-title">{contextMenu.game.title}</div>
          {isGameRunning(contextMenu.game) ? (
            <button
              onClick={() => {
                void handleStop(contextMenu.game)
                setContextMenu(null)
              }}
            >
              <span>■</span> STOP
            </button>
          ) : (
            <button
              onClick={() => {
                void handleLaunch(contextMenu.game)
                setContextMenu(null)
              }}
            >
              <span>▶</span> PLAY
            </button>
          )}
          <button
            onClick={() => handleCreateShortcut(contextMenu.game)}
          >
            <span>↗</span> CREATE DESKTOP SHORTCUT
          </button>
          <button
            onClick={() => {
              handleToggleFavorite(contextMenu.game)
              setContextMenu(null)
            }}
          >
            <span>★</span> {contextMenu.game.favorite ? 'REMOVE FAVORITE' : 'ADD TO FAVORITES'}
          </button>
          <button
            onClick={() => {
              handleToggleMetroInput(contextMenu.game)
              setContextMenu(null)
            }}
            disabled={!inputConfig?.enabled}
          >
            <span>{contextMenuInputEnabled ? '-' : '+'}</span>{' '}
            {contextMenuInputEnabled ? 'DISABLE METRO INPUT' : 'ENABLE METRO INPUT'}
          </button>
          <button
            className="danger"
            onClick={() => {
              handleDelete(contextMenu.game)
              setContextMenu(null)
            }}
          >
            <span>×</span> REMOVE
          </button>
        </div>
      )}

      {modal.open && (
        <AddGameModal
          game={modal.game}
          forceAdd={modal.forceAdd}
          defaultCategory={modal.defaultCategory}
          onClose={() => setModal({ open: false })}
          onSave={handleSave}
        />
      )}

      {recompModal && (
        <RecompModal
          mode={recompModal.mode}
          game={recompModal.game}
          existingRepos={games
            .filter((game) => game.category === 'recomp' && game.id !== recompModal.game?.id)
            .map((game) => game.recomp?.repo)
            .filter((repo): repo is string => Boolean(repo))}
          onClose={() => setRecompModal(null)}
          onSave={handleRecompSave}
        />
      )}

      {wishlistModal && (
        <AddWishlistModal
          onClose={() => setWishlistModal(false)}
          onSave={handleAddWishlist}
        />
      )}

      {editingWishlist && (
        <EditWishlistModal
          item={editingWishlist}
          onClose={() => setEditingWishlist(null)}
          onSave={handleEditWishlist}
        />
      )}

      {profileModal && (
        <ProfileModal
          mode={profileModal.mode}
          profile={profileModal.profile}
          onClose={() => setProfileModal(null)}
          onSave={profileModal.mode === 'create' ? handleCreateProfile : handleRenameProfile}
        />
      )}

      {peekModal.open && selected.screenshots && selected.screenshots.length > 0 && (
        <div className="peek-overlay" onClick={() => setPeekModal({ open: false, index: 0 })}>
          <button
            className="peek-nav peek-prev"
            aria-label="Previous sneak peek"
            onClick={(event) => {
              event.stopPropagation()
              setPeekModal((modal) => ({
                ...modal,
                index: (modal.index + Math.max(0, selected.screenshots!.length - 1)) % Math.max(1, selected.screenshots!.length),
              }))
            }}
          >
            ◀
          </button>
          <img
            className="peek-enlarged"
            src={selected.screenshots[peekModal.index]}
            alt={`${selected.title} sneak peek ${peekModal.index + 1}`}
            onClick={(event) => event.stopPropagation()}
          />
          <button
            className="peek-nav peek-next"
            aria-label="Next sneak peek"
            onClick={(event) => {
              event.stopPropagation()
              setPeekModal((modal) => ({
                ...modal,
                index: (modal.index + 1) % Math.max(1, selected.screenshots!.length),
              }))
            }}
          >
            ▶
          </button>
          <button className="peek-close" aria-label="Close sneak peek" onClick={() => setPeekModal({ open: false, index: 0 })}>
            ×
          </button>
        </div>
      )}

      {metroX && (
        <MetroX
          games={games}
          appVersion={version}
          profileName={activeProfile?.name ?? 'Metro'}
          profileColor={activeProfile?.color ?? '#66c0f4'}
          activeProfileId={profileState?.activeId ?? ''}
          runningGames={runningGames}
          initialGameId={selected?.id ?? null}
          onLaunch={(game) => handleLaunch(game, { quietSuccess: true })}
          onStop={handleStop}
          onToggleFavorite={handleToggleFavorite}
          onOpenLibrary={openGameFromMetroX}
          onAddGame={(category) => {
            exitMetroX()
            if (category === 'recomp') openAddRecomp()
            else setModal({ open: true, defaultCategory: category })
          }}
          onAddRecomp={() => {
            exitMetroX()
            openAddRecomp()
          }}
          wishlist={wishlist}
          onRequestInfo={fetchInfoForGame}
          onGameHandoff={(gameId) => handoffMetroXToGame(gameId)}
          inputConfig={inputConfig}
          onToggleMetroInput={handleToggleMetroInput}
          theme={theme}
          onThemeChange={setTheme}
          onExit={exitMetroX}
        />
      )}

      {metroXLaunchFx && (
        <div
          key={metroXLaunchFx.key}
          className={`metrox-launch-fx ${metroXLaunchFx.phase === 'prime' ? 'is-priming' : ''}`}
          style={
            {
              '--launch-x': metroXLaunchFx.centered ? '50%' : `${metroXLaunchFx.x}px`,
              '--launch-y': metroXLaunchFx.centered ? '50%' : `${metroXLaunchFx.y}px`,
              '--launch-accent': metroXLaunchFx.accent,
              '--launch-accent-bright': metroXLaunchFx.accentBright,
            } as CSSProperties
          }
          aria-hidden="true"
          onAnimationEnd={(event) => {
            // Pseudo-element animations (the sheen/grid layers) also bubble
            // with the portal as their target; only the veil ends the intro.
            if (
              event.target !== event.currentTarget ||
              event.animationName !== 'metrox-launch-veil'
            ) {
              return
            }
            const key = metroXLaunchFx.key
            setMetroXLaunchFx((current) => (current?.key === key ? null : current))
          }}
        >
          <span className="metrox-launch-fx-portal" />
          <div className="metrox-launch-fx-content">
            <div className="metrox-launch-fx-stage">
              <span className="metrox-launch-fx-halo" />
              <span className="metrox-launch-fx-pulse is-one" />
              <span className="metrox-launch-fx-pulse is-two" />
              <span className="metrox-launch-fx-pulse is-three" />
              <span className="metrox-launch-fx-orbit is-outer" />
              <span className="metrox-launch-fx-orbit is-inner" />
              <span className="metrox-launch-fx-badge">
                <svg className="metrox-launch-fx-logo" viewBox="0 0 64 64" aria-hidden="true">
                  <path d="M14 48V20L32 38L50 20V48" />
                  <circle cx="14" cy="20" r="4.2" />
                  <circle cx="50" cy="20" r="4.2" />
                </svg>
              </span>
            </div>
            <div className="metrox-launch-fx-title">
              <strong>
                METRO<span>X</span>
              </strong>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function SettingsPage({
  theme,
  onThemeChange,
  profiles,
  activeProfileId,
  metroXOpen,
  onInputConfigChange,
}: {
  theme: ThemeId
  onThemeChange: (theme: ThemeId) => void
  profiles: Profile[]
  activeProfileId: string
  metroXOpen: boolean
  onInputConfigChange: (config: InputConfig) => void
}) {
  const [activeTab, setActiveTab] = useState<
    'system' | 'storage' | 'savebackup' | 'controllers' | 'achievements'
  >('system')
  const [raEnabled, setRaEnabled] = useState(false)
  const [raUsername, setRaUsername] = useState('')
  const [raApiKey, setRaApiKey] = useState('')
  const [raBusy, setRaBusy] = useState(false)
  const [raMessage, setRaMessage] = useState('')
  const [recompAchSettings, setRecompAchSettings] = useState<RecompAchievementsSettings>({
    signedIn: false,
    account: null,
    linkedAt: null,
  })
  const [recompAchLink, setRecompAchLink] = useState<RecompAchievementsLinkStart | null>(null)
  const [recompAchBusy, setRecompAchBusy] = useState(false)
  const [recompAchMessage, setRecompAchMessage] = useState('')
  const [runOnStartup, setRunOnStartup] = useState(false)
  const [startupBlocked, setStartupBlocked] = useState(false)
  const [startMinimized, setStartMinimized] = useState(false)
  const [launchIntoMetroX, setLaunchIntoMetroX] = useState(false)
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [storageBusy, setStorageBusy] = useState(false)
  const [storageMessage, setStorageMessage] = useState('')
  const [saveBackup, setSaveBackup] = useState<SaveBackupSettings | null>(null)
  const [saveBackupDraft, setSaveBackupDraft] = useState<SaveBackupSettingsInput>({
    destination: '',
    profileId: activeProfileId,
  })
  const [saveBackupBusy, setSaveBackupBusy] = useState(false)
  const [saveBackupMessage, setSaveBackupMessage] = useState('')
  const [saveBackupScan, setSaveBackupScan] = useState<SaveBackupScanResult | null>(null)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .getUpdateStatus()
      .then((status) => {
        if (!cancelled) setUpdate(status)
      })
      .catch(() => {
        /* updater unavailable */
      })
    const unsubscribe = api.onUpdateStatus((status) => setUpdate(status))
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api
      .getRetroAchievementsSettings()
      .then((settings) => {
        if (cancelled || !settings) return
        setRaEnabled(Boolean(settings.enabled))
        setRaUsername(settings.username || '')
        setRaApiKey(settings.apiKey || '')
      })
      .catch(() => {
        /* keep defaults */
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api
      .getRecompAchievementsSettings()
      .then((settings) => {
        if (!cancelled && settings) setRecompAchSettings(settings)
      })
      .catch(() => {
        /* keep defaults */
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!recompAchLink) return
    let cancelled = false
    const poll = async () => {
      try {
        const result = await api.pollRecompAchievementsLink()
        if (cancelled) return
        if (result.status === 'ok') {
          setRecompAchLink(null)
          setRecompAchSettings({
            signedIn: true,
            account: result.account ?? null,
            linkedAt: new Date().toISOString(),
          })
          setRecompAchMessage(
            `Signed in as ${result.account?.username || 'your account'}. Use SYNC ACHIEVEMENTS on a ReComp to import its list and unlocks.`,
          )
        } else if (result.status === 'denied') {
          setRecompAchLink(null)
          setRecompAchMessage('Sign-in was denied on the activation page.')
        } else if (result.status === 'expired') {
          setRecompAchLink(null)
          setRecompAchMessage('The sign-in code expired. Start sign-in again.')
        } else if (result.status === 'error') {
          setRecompAchLink(null)
          setRecompAchMessage(result.error || 'Could not check the sign-in link.')
        }
      } catch {
        /* try again on the next tick */
      }
    }
    const timer = window.setInterval(() => void poll(), Math.max(1000, recompAchLink.intervalMs || 3000))
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [recompAchLink])

  const startRecompAchievementsSignIn = async () => {
    setRecompAchBusy(true)
    setRecompAchMessage('')
    try {
      const link = await api.startRecompAchievementsLink()
      if (!link.ok) {
        setRecompAchMessage(link.error || 'Could not start RecompLauncher sign-in.')
        return
      }
      setRecompAchLink(link)
      setRecompAchMessage('Approve the code on the RecompLauncher activation page that just opened.')
      if (link.url) void api.openExternal(link.url)
    } catch {
      setRecompAchMessage('Could not start RecompLauncher sign-in.')
    } finally {
      setRecompAchBusy(false)
    }
  }

  const cancelRecompAchievementsSignIn = async () => {
    setRecompAchLink(null)
    setRecompAchMessage('')
    try {
      await api.cancelRecompAchievementsLink()
    } catch {
      /* nothing to cancel */
    }
  }

  const signOutRecompAchievements = async () => {
    setRecompAchBusy(true)
    setRecompAchMessage('')
    try {
      await api.signOutRecompAchievements()
      setRecompAchSettings({ signedIn: false, account: null, linkedAt: null })
      setRecompAchMessage('Signed out of Recomp Achievements.')
    } catch {
      setRecompAchMessage('Could not sign out.')
    } finally {
      setRecompAchBusy(false)
    }
  }

  const saveRetroAchievements = async () => {
    setRaBusy(true)
    setRaMessage('')
    try {
      const result = await api.saveRetroAchievementsSettings({
        enabled: raEnabled,
        username: raUsername.trim(),
        apiKey: raApiKey.trim(),
      })
      if (!result.ok || !result.settings) {
        setRaMessage(result.error || 'Could not save RetroAchievements settings.')
        return
      }
      setRaEnabled(Boolean(result.settings.enabled))
      setRaUsername(result.settings.username)
      setRaApiKey(result.settings.apiKey)
      setRaMessage(
        result.settings.enabled && result.settings.username && result.settings.apiKey
          ? 'RetroAchievements sync saved. Use SYNC ACHIEVEMENTS on a ReComp to import its list and your progress.'
          : 'RetroAchievements settings saved.',
      )
    } catch {
      setRaMessage('Could not save RetroAchievements settings.')
    } finally {
      setRaBusy(false)
    }
  }

  const testRetroAchievements = async () => {
    setRaBusy(true)
    setRaMessage('')
    try {
      const result = await api.testRetroAchievements({
        username: raUsername.trim(),
        apiKey: raApiKey.trim(),
      })
      setRaMessage(
        result.ok
          ? `Connected to RetroAchievements as ${raUsername.trim()}.`
          : result.error || 'Could not connect to RetroAchievements.',
      )
    } catch {
      setRaMessage('Could not connect to RetroAchievements.')
    } finally {
      setRaBusy(false)
    }
  }

  const checkForUpdates = async () => {
    setUpdateBusy(true)
    try {
      setUpdate(await api.checkForUpdates())
    } catch (error) {
      setUpdate((current) => ({
        state: 'error',
        currentVersion: current?.currentVersion ?? '—',
        availableVersion: null,
        percent: 0,
        message: error instanceof Error ? error.message : 'Could not check for updates.',
        checkedAt: new Date().toISOString(),
      }))
    } finally {
      setUpdateBusy(false)
    }
  }

  const restartForUpdate = async () => {
    try {
      await api.installUpdate()
    } catch {
      /* the app closes while installing */
    }
  }

  useEffect(() => {
    let cancelled = false
    api
      .getLoginSettings()
      .then((settings) => {
        if (!cancelled) {
          setRunOnStartup(Boolean(settings?.openAtLogin))
          setStartupBlocked(Boolean(settings?.blocked))
        }
      })
      .catch(() => {
        /* keep default off */
      })
    return () => {
      cancelled = true
    }
  }, [])

  const toggleRunOnStartup = async () => {
    const next = !runOnStartup
    const previousBlocked = startupBlocked
    setRunOnStartup(next)
    setStartupBlocked(false)
    try {
      const settings = await api.setLoginSettings(next)
      setRunOnStartup(Boolean(settings?.openAtLogin))
      setStartupBlocked(Boolean(settings?.blocked))
    } catch {
      setRunOnStartup(!next)
      setStartupBlocked(previousBlocked)
    }
  }

  useEffect(() => {
    // The MetroX control deck can also change these preferences; refresh them
    // whenever MetroX closes so the Settings page does not show stale values.
    if (metroXOpen) return
    let cancelled = false
    api
      .getPreferences()
      .then((preferences) => {
        if (cancelled) return
        setStartMinimized(Boolean(preferences?.startMinimized))
        setLaunchIntoMetroX(Boolean(preferences?.launchIntoMetroX))
      })
      .catch(() => {
        /* keep default off */
      })
    return () => {
      cancelled = true
    }
  }, [metroXOpen])

  const toggleStartMinimized = async () => {
    const next = !startMinimized
    setStartMinimized(next)
    try {
      const preferences = await api.setStartMinimized(next)
      setStartMinimized(Boolean(preferences?.startMinimized))
    } catch {
      setStartMinimized(!next)
    }
  }

  const toggleLaunchIntoMetroX = async () => {
    const next = !launchIntoMetroX
    setLaunchIntoMetroX(next)
    try {
      const preferences = await api.setLaunchIntoMetroX(next)
      setLaunchIntoMetroX(Boolean(preferences?.launchIntoMetroX))
    } catch {
      setLaunchIntoMetroX(!next)
    }
  }

  const refreshStorage = async () => {
    try {
      setStorage(await api.getStorageInfo())
    } catch {
      setStorage(null)
    }
  }

  useEffect(() => {
    if (activeTab === 'storage') refreshStorage()
  }, [activeTab])

  const applySaveBackup = (settings: SaveBackupSettings) => {
    setSaveBackup(settings)
    setSaveBackupDraft({
      destination: settings.destination,
      profileId: settings.profileId || activeProfileId,
    })
  }

  const refreshSaveBackup = async () => {
    setSaveBackupBusy(true)
    try {
      applySaveBackup(await api.getSaveBackupSettings())
    } catch {
      setSaveBackupMessage('Could not read Save Backup settings.')
    } finally {
      setSaveBackupBusy(false)
    }
  }

  useEffect(() => {
    if (activeTab === 'savebackup') void refreshSaveBackup()
  }, [activeTab, activeProfileId])

  useEffect(() => {
    if (saveBackupDraft.profileId && profiles.some((profile) => profile.id === saveBackupDraft.profileId)) return
    if (activeProfileId) setSaveBackupDraft((current) => ({ ...current, profileId: activeProfileId }))
  }, [profiles, activeProfileId, saveBackupDraft.profileId])

  const pickSaveBackupFolder = async () => {
    const folder = await api.pickSaveBackupFolder()
    if (!folder) return
    const nextDraft = { ...saveBackupDraft, destination: folder }
    setSaveBackupDraft(nextDraft)
    setSaveBackupMessage('')
    setSaveBackupBusy(true)
    try {
      const result = await api.saveSaveBackupSettings(nextDraft)
      if (!result.ok || !result.settings) {
        setSaveBackupMessage(result.error || 'Could not save the backup destination.')
        return
      }
      applySaveBackup(result.settings)
      setSaveBackupMessage('Backup destination saved. Saves are backed up here after each game exits.')
    } catch (error) {
      setSaveBackupMessage(
        error instanceof Error ? error.message : 'Could not save the backup destination.',
      )
    } finally {
      setSaveBackupBusy(false)
    }
  }

  const persistSaveBackup = async (): Promise<boolean> => {
    setSaveBackupBusy(true)
    setSaveBackupMessage('')
    try {
      const result = await api.saveSaveBackupSettings(saveBackupDraft)
      if (!result.ok || !result.settings) {
        setSaveBackupMessage(result.error || 'Could not save Save Backup settings.')
        return false
      }
      applySaveBackup(result.settings)
      setSaveBackupMessage('Save Backup settings saved.')
      return true
    } catch (error) {
      setSaveBackupMessage(
        error instanceof Error ? error.message : 'Could not save Save Backup settings.',
      )
      return false
    } finally {
      setSaveBackupBusy(false)
    }
  }

  const scanSaveBackup = async () => {
    setSaveBackupBusy(true)
    setSaveBackupMessage('')
    try {
      const result = await api.scanSaveBackup(saveBackupDraft.profileId || activeProfileId)
      if (!result.ok || !result.scan) {
        setSaveBackupScan(null)
        setSaveBackupMessage(result.error || 'Could not scan for saves.')
        return
      }
      setSaveBackupScan(result.scan)
      setSaveBackupMessage(
        result.scan.targets.length > 0
          ? `Found ${result.scan.targets.length} save location${result.scan.targets.length === 1 ? '' : 's'} for ${result.scan.gamesScanned} library game${result.scan.gamesScanned === 1 ? '' : 's'}.`
          : `No save locations were found for games in "${result.scan.profileName}".`,
      )
    } catch (error) {
      setSaveBackupScan(null)
      setSaveBackupMessage(error instanceof Error ? error.message : 'Could not scan for saves.')
    } finally {
      setSaveBackupBusy(false)
    }
  }

  const runSaveBackupNow = async () => {
    setSaveBackupBusy(true)
    setSaveBackupMessage('')
    try {
      const result = await api.runSaveBackup(saveBackupDraft)
      if (result.settings) applySaveBackup(result.settings)
      if (!result.ok) {
        setSaveBackupMessage(result.error || 'Backup failed.')
        return
      }
      const skipped = result.skippedFiles ?? 0
      setSaveBackupMessage(
        `Backed up ${result.locationsBackedUp ?? 0} location${(result.locationsBackedUp ?? 0) === 1 ? '' : 's'} from ${result.gamesBackedUp ?? 0} game${(result.gamesBackedUp ?? 0) === 1 ? '' : 's'}.${
          skipped > 0
            ? ` ${skipped} file${skipped === 1 ? ' was' : 's were'} in use and skipped.`
            : ''
        }`,
      )
      await scanSaveBackup()
    } catch (error) {
      setSaveBackupMessage(error instanceof Error ? error.message : 'Backup failed.')
    } finally {
      setSaveBackupBusy(false)
    }
  }

  const openSaveBackupDestination = async () => {
    const opened = await api.openSaveBackupFolder()
    if (!opened) setSaveBackupMessage('Choose an existing backup destination first.')
  }

  const openDataFolder = async () => {
    setStorageMessage('')
    const opened = await api.openUserDataFolder()
    if (!opened) setStorageMessage('Could not open the data folder.')
  }

  const clearAchievementCache = async () => {
    setStorageBusy(true)
    setStorageMessage('')
    try {
      const result = await api.clearAchievementCache()
      if (!result.ok) throw new Error(result.error || 'Could not clear the achievement cache.')
      setStorageMessage('Achievement cache cleared.')
      await refreshStorage()
    } catch (error) {
      setStorageMessage(
        error instanceof Error ? error.message : 'Could not clear the achievement cache.',
      )
    } finally {
      setStorageBusy(false)
    }
  }

  return (
    <div className="settings-page">
      <div className="settings-heading">
        <h1>SETTINGS</h1>
        <p className="muted-copy">Set up how Metro behaves on this computer.</p>
      </div>

      <div className="settings-layout">
        <aside className="settings-tab-pane">
          <button
            className={`settings-tab ${activeTab === 'system' ? 'active' : ''}`}
            onClick={() => setActiveTab('system')}
          >
            SYSTEM
          </button>
          <button
            className={`settings-tab ${activeTab === 'controllers' ? 'active' : ''}`}
            onClick={() => setActiveTab('controllers')}
          >
            CONTROLLERS
          </button>
          <button
            className={`settings-tab ${activeTab === 'storage' ? 'active' : ''}`}
            onClick={() => setActiveTab('storage')}
          >
            STORAGE
          </button>
          <button
            className={`settings-tab ${activeTab === 'savebackup' ? 'active' : ''}`}
            onClick={() => setActiveTab('savebackup')}
          >
            SAVE BACKUP
          </button>
          <button
            className={`settings-tab ${activeTab === 'achievements' ? 'active' : ''}`}
            onClick={() => setActiveTab('achievements')}
          >
            ACHIEVEMENTS
          </button>
        </aside>
        {activeTab === 'achievements' && (
          <div className="settings-card-stack">
            <section className="settings-card ra-settings-card recomp-achievements-card">
              <h2>RECOMP ACHIEVEMENTS</h2>
              <p className="muted-copy settings-copy">
                ReComp games with a Recomp Achievements list (recompstore.com) show its unlockable
                achievements here. Metro reads the public list for every ReComp; signing in with
                RecompLauncher also records your unlocks while Metro launches the game and syncs
                them with your account.
              </p>
              <div className="settings-actions">
                {recompAchSettings.signedIn ? (
                  <>
                    <button type="button" className="primary-button" disabled>
                      SIGNED IN AS{' '}
                      {(recompAchSettings.account?.username || 'RECOMPLAUNCHER').toUpperCase()}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void signOutRecompAchievements()}
                      disabled={recompAchBusy}
                    >
                      SIGN OUT
                    </button>
                  </>
                ) : recompAchLink ? (
                  <>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => {
                        if (recompAchLink.url) void api.openExternal(recompAchLink.url)
                      }}
                    >
                      OPEN ACTIVATION PAGE
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void cancelRecompAchievementsSignIn()}
                    >
                      CANCEL
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => void startRecompAchievementsSignIn()}
                    disabled={recompAchBusy}
                  >
                    {recompAchBusy ? 'WORKING...' : 'SIGN IN WITH RECOMPLAUNCHER'}
                  </button>
                )}
              </div>
              {recompAchLink && (
                <p className="field-hint recomp-achievements-code">
                  Activation code: <strong>{recompAchLink.code}</strong> (waiting for approval...)
                </p>
              )}
              {recompAchMessage && (
                <p className="field-hint ra-settings-message">{recompAchMessage}</p>
              )}
              <p className="field-hint">
                ReComp entries are linked to their Recomp Achievements list automatically (including
                another build&apos;s list for the same game when the project has no listing of its
                own). Unlocks from games launched by Metro pop up and are stored in your library.
              </p>
            </section>
            <section className="settings-card ra-settings-card">
              <h2>RETROACHIEVEMENTS</h2>
              <p className="muted-copy settings-copy">
                Optionally import real achievement lists and your progress for ReComp games from
                RetroAchievements. Enter the username and Web API key from your
                retroachievements.org account settings. Metro only reads progress from
                retroachievements.org; the ReComp itself must include RetroAchievements support for
                unlocks to happen in game.
              </p>
              <div className="settings-actions">
                <button
                  type="button"
                  className={raEnabled ? 'primary-button' : 'secondary-button'}
                  onClick={() => {
                    setRaEnabled((current) => !current)
                    setRaMessage('')
                  }}
                >
                  {raEnabled ? 'RETROACHIEVEMENTS SYNC: ON' : 'RETROACHIEVEMENTS SYNC: OFF'}
                </button>
              </div>
              <div className="ra-settings-fields">
                <label className="field">
                  <span>RETROACHIEVEMENTS USERNAME</span>
                  <input
                    value={raUsername}
                    onChange={(event) => {
                      setRaUsername(event.target.value)
                      setRaMessage('')
                    }}
                    placeholder="Your retroachievements.org username"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span>WEB API KEY</span>
                  <input
                    type="password"
                    value={raApiKey}
                    onChange={(event) => {
                      setRaApiKey(event.target.value)
                      setRaMessage('')
                    }}
                    placeholder="From retroachievements.org/settings"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              </div>
              <div className="settings-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void saveRetroAchievements()}
                  disabled={raBusy}
                >
                  {raBusy ? 'WORKING...' : 'SAVE RETROACHIEVEMENTS'}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void testRetroAchievements()}
                  disabled={raBusy || !raUsername.trim() || !raApiKey.trim()}
                >
                  TEST CONNECTION
                </button>
              </div>
              {raMessage && <p className="field-hint ra-settings-message">{raMessage}</p>}
              <p className="field-hint">
                ReComps are matched to RetroAchievements by title and original platform. If a game
                matches the wrong set or is not found, open EDIT RECOMP, enter its RetroAchievements
                game ID, save, then use SYNC ACHIEVEMENTS in the library panel.
              </p>
            </section>
          </div>
        )}
        {activeTab === 'controllers' && (
          <div className="settings-card-stack">
            <section className="settings-card">
              <ControllerDiagnostics />
            </section>
            <section className="settings-card input-settings-card">
              <InputMappingSettings onConfigChange={onInputConfigChange} />
            </section>
          </div>
        )}
        {activeTab === 'system' && (
          <section className="settings-card">
            <h2>SYSTEM</h2>
            <p className="muted-copy settings-copy">Run Metro automatically when you sign in to Windows.</p>
            <div className="settings-actions">
              <button className={runOnStartup ? 'primary-button' : 'secondary-button'} onClick={toggleRunOnStartup}>
                {runOnStartup ? 'RUN ON STARTUP: ON' : 'RUN ON STARTUP: OFF'}
              </button>
            </div>
            {startupBlocked && (
              <p className="muted-copy settings-copy startup-blocked">
                Windows has this startup item disabled in Task Manager. Turn Run on startup off and on
                again to re-enable it.
              </p>
            )}
            <p className="muted-copy settings-copy">
              Open straight into MetroX fullscreen whenever Metro launches. Takes priority over
              Start minimized.
            </p>
            <div className="settings-actions">
              <button
                className={launchIntoMetroX ? 'primary-button' : 'secondary-button'}
                onClick={toggleLaunchIntoMetroX}
              >
                {launchIntoMetroX ? 'LAUNCH INTO METROX: ON' : 'LAUNCH INTO METROX: OFF'}
              </button>
            </div>
            <p className="muted-copy settings-copy">
              Start Metro in the notification area instead of showing the main window.
            </p>
            <div className="settings-actions">
              <button
                className={startMinimized ? 'primary-button' : 'secondary-button'}
                onClick={toggleStartMinimized}
              >
                {startMinimized ? 'START MINIMIZED: ON' : 'START MINIMIZED: OFF'}
              </button>
            </div>
            <h2 className="settings-section-title">THEMES</h2>
            <p className="muted-copy settings-copy">Choose the Metro interface theme.</p>
            <div className="settings-theme-options">
              {THEMES.map((option) => (
                <button
                  key={option.id}
                  className={`theme-option ${theme === option.id ? 'active' : ''}`}
                  onClick={() => onThemeChange(option.id)}
                  data-theme-option={option.id}
                >
                  <span className="theme-swatch" data-theme-swatch={option.id} />
                  {option.label}
                </button>
              ))}
            </div>
            <h2 className="settings-section-title">UPDATES</h2>
            <p className="muted-copy settings-copy">
              Metro updates itself from GitHub releases and checks automatically.
            </p>
            <div className="update-panel">
              <div className="update-version">
                <span>INSTALLED VERSION</span>
                <strong>v{update?.currentVersion ?? '—'}</strong>
              </div>
              <p className={`update-message ${update?.state === 'error' ? 'error' : ''}`}>
                {update?.message || 'Updates are checked automatically.'}
              </p>
              {update?.state === 'downloading' && (
                <div className="update-progress">
                  <span style={{ width: `${Math.max(0, Math.min(100, update.percent))}%` }} />
                </div>
              )}
            </div>
            <div className="settings-actions">
              {update?.state === 'downloaded' ? (
                <button className="primary-button" onClick={restartForUpdate}>
                  RESTART TO UPDATE
                </button>
              ) : (
                <button
                  className="secondary-button"
                  onClick={checkForUpdates}
                  disabled={updateBusy || update?.state === 'checking' || update?.state === 'downloading'}
                >
                  {updateBusy || update?.state === 'checking' ? 'CHECKING…' : 'CHECK FOR UPDATES'}
                </button>
              )}
            </div>
          </section>
        )}
        {activeTab === 'storage' && (
          <section className="settings-card">
            <h2>STORAGE</h2>
            <p className="muted-copy settings-copy">See how much space Metro uses on this computer.</p>
            <div className="storage-summary">
              <div>
                <span>METRO DATA</span>
                <strong>{storage ? formatBytes(storage.totalBytes) : '—'}</strong>
              </div>
              <div>
                <span>FREE ON DRIVE</span>
                <strong>{storage?.freeBytes != null ? formatBytes(storage.freeBytes) : '—'}</strong>
              </div>
            </div>
            <div className="storage-breakdown">
              {[
                { label: 'PROFILES', value: storage?.breakdown.profiles },
                { label: 'LIBRARIES', value: storage?.breakdown.libraries },
                { label: 'WISHLISTS', value: storage?.breakdown.wishlists },
                { label: 'ACHIEVEMENT CACHE', value: storage?.breakdown.achievements },
              ].map((row) => (
                <div className="storage-row" key={row.label}>
                  <span>{row.label}</span>
                  <strong>{storage ? formatBytes(row.value) : '—'}</strong>
                </div>
              ))}
            </div>
            <p className="storage-path" title={storage?.path}>
              {storage?.path ?? 'Loading storage details…'}
            </p>
            <div className="settings-actions">
              <button className="secondary-button" onClick={openDataFolder} disabled={!storage}>
                OPEN DATA FOLDER
              </button>
              <button
                className="secondary-button"
                onClick={clearAchievementCache}
                disabled={storageBusy || !storage}
              >
                {storageBusy ? 'CLEARING…' : 'CLEAR ACHIEVEMENT CACHE'}
              </button>
            </div>
            {storageMessage && <p className="settings-storage-note">{storageMessage}</p>}
          </section>
        )}
        {activeTab === 'savebackup' && (
          <section className="settings-card">
            <h2>SAVE BACKUP</h2>
            <p className="muted-copy settings-copy">
              Back up save files for games in your Metro library. Metro only scans locations that
              match the selected profile&apos;s library games, and backs up each game automatically
              when it exits.
            </p>

            <div className="savebackup-status">
              <div>
                <span>PROFILE</span>
                <strong className="ready">
                  {profiles.find((profile) => profile.id === saveBackupDraft.profileId)?.name || 'Current profile'}
                </strong>
              </div>
              <div>
                <span>LIBRARY GAMES</span>
                <strong>{saveBackupScan?.gamesScanned ?? '—'}</strong>
              </div>
              <div>
                <span>SAVE LOCATIONS</span>
                <strong>{saveBackupScan?.targets.length ?? '—'}</strong>
              </div>
              <div>
                <span>LAST BACKUP</span>
                <strong>{formatBackupDate(saveBackup?.lastBackupAt)}</strong>
              </div>
            </div>

            <h2 className="settings-section-title">PROFILE &amp; DESTINATION</h2>
            <label className="settings-field">
              <span>PROFILE TO BACK UP</span>
              <select
                className="settings-select"
                value={saveBackupDraft.profileId}
                onChange={(event) =>
                  setSaveBackupDraft((current) => ({ ...current, profileId: event.target.value }))
                }
              >
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="settings-field">
              <span>BACKUP DESTINATION</span>
              <div className="savebackup-path-row">
                <input
                  value={saveBackupDraft.destination}
                  readOnly
                  placeholder="Choose a folder on D:, E:, or a USB drive"
                />
                <button
                  className="secondary-button"
                  onClick={() => void pickSaveBackupFolder()}
                  disabled={saveBackupBusy}
                >
                  BROWSE...
                </button>
              </div>
            </label>
            <p className="muted-copy settings-copy">
              Saves are copied into this folder as normal files after each game exits. Set a
              destination to enable automatic backups.
            </p>

            <div className="settings-actions">
              <button className="secondary-button" onClick={() => void scanSaveBackup()} disabled={saveBackupBusy}>
                SCAN LIBRARY SAVES
              </button>
              <button
                className="primary-button"
                onClick={() => void runSaveBackupNow()}
                disabled={saveBackupBusy || !saveBackupDraft.destination}
              >
                {saveBackupBusy ? 'WORKING...' : 'BACK UP NOW'}
              </button>
              <button className="secondary-button" onClick={() => void persistSaveBackup()} disabled={saveBackupBusy}>
                SAVE SETTINGS
              </button>
              <button
                className="secondary-button"
                onClick={() => void openSaveBackupDestination()}
                disabled={!saveBackupDraft.destination}
              >
                OPEN BACKUPS
              </button>
            </div>

            {saveBackupScan && (
              <div className="savebackup-scan">
                <div className="savebackup-scan-head">
                  <span>FOUND SAVE LOCATIONS</span>
                  <strong>{saveBackupScan.targets.length}</strong>
                </div>
                {saveBackupScan.targets.length === 0 ? (
                  <p className="savebackup-note">No matching save folders were found for this profile&apos;s library games yet.</p>
                ) : (
                  <div className="savebackup-scan-list">
                    {saveBackupScan.targets.slice(0, 8).map((target) => (
                      <div key={`${target.gameId}-${target.path}`} className="savebackup-scan-row">
                        <div>
                          <strong>{target.gameTitle}</strong>
                          <span>{target.source}</span>
                        </div>
                        <code title={target.path}>{target.path}</code>
                      </div>
                    ))}
                    {saveBackupScan.targets.length > 8 && (
                      <p className="savebackup-note">Showing the first 8 locations.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {saveBackupMessage && <p className="settings-storage-note">{saveBackupMessage}</p>}
            <p className="savebackup-note">
              Metro backs up save folders/files that match games in the selected profile&apos;s library. Each
              game gets its own backup after it exits; games without detectable saves are skipped.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}

function TrophyIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 4h8v4a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5v2a3 3 0 0 0 3 3" />
      <path d="M16 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 12v4" />
      <path d="M9 16h6l1 4H8l1-4Z" />
    </svg>
  )
}

interface UnlockedTrophy {
  id: string
  name: string
  gameTitle: string
  unlockedAt: string
}

interface HomePageProps {
  games: Game[]
  onOpenGame: (game: Game) => void
  onAddGame: () => void
  onAddRecomp: () => void
}

function HomeGameCard({
  label,
  hint,
  metric,
  game,
  onOpenGame,
}: {
  label: string
  hint: string
  metric: string
  game: Game | null
  onOpenGame: (game: Game) => void
}) {
  return (
    <article className={`home-card home-game-card ${game ? '' : 'is-empty'}`}>
      <div className="home-card-head">
        <span>{label}</span>
        <small>{hint}</small>
      </div>
      {game ? (
        <button className="home-game-button" onClick={() => onOpenGame(game)}>
          <span className="home-game-art" style={homeArtStyle(game)}>
            {!game.coverUrl && <span className="card-initials">{initials(game.title)}</span>}
          </span>
          <span className="home-game-copy">
            <strong>{game.title}</strong>
            <small>{metric}</small>
          </span>
          <span className="home-game-cta">OPEN GAME →</span>
        </button>
      ) : (
        <div className="home-card-empty">
          <p>No play data yet.</p>
        </div>
      )}
    </article>
  )
}

function HomeTrophyCard({
  period,
  periodLabel,
  count,
  subtitle,
  latest,
}: {
  period: string
  periodLabel: string
  count: number
  subtitle: string
  latest?: UnlockedTrophy
}) {
  return (
    <article className="home-card home-trophy-card">
      <div className="home-card-head">
        <span>{period}</span>
        <small>{periodLabel}</small>
      </div>
      <div className="home-trophy-total">
        <TrophyIcon className="home-trophy-icon" />
        <strong>{count}</strong>
        <span>{count === 1 ? 'TROPHY' : 'TROPHIES'}</span>
      </div>
      <p className="home-trophy-sub">{subtitle}</p>
      {latest ? <p className="home-trophy-latest">Latest: {latest.name} · {latest.gameTitle}</p> : null}
    </article>
  )
}

function HomePage({ games, onOpenGame, onAddGame, onAddRecomp }: HomePageProps) {
  const stats = useMemo(() => {
    const played = games.filter((game) => (game.totalPlaySeconds ?? 0) > 0)
    const longestPlayed =
      [...played].sort((a, b) => (b.totalPlaySeconds ?? 0) - (a.totalPlaySeconds ?? 0))[0] ?? null
    const recentlyPlayed =
      [...games]
        .filter((game) => Boolean(game.lastPlayed))
        .sort((a, b) => new Date(b.lastPlayed ?? 0).getTime() - new Date(a.lastPlayed ?? 0).getTime())[0] ?? null

    const unlocked: UnlockedTrophy[] = []
    for (const game of games) {
      for (const achievement of game.achievements ?? []) {
        if (!achievement.unlockedAt) continue
        const time = new Date(achievement.unlockedAt).getTime()
        if (!Number.isFinite(time)) continue
        unlocked.push({
          id: `${game.id}:${achievement.id}`,
          name: achievement.name,
          gameTitle: game.title,
          unlockedAt: achievement.unlockedAt,
        })
      }
    }

    const weekStart = startOfWeek().getTime()
    const monthStart = startOfMonth().getTime()
    const weekly = unlocked.filter((item) => new Date(item.unlockedAt).getTime() >= weekStart).length
    const monthly = unlocked.filter((item) => new Date(item.unlockedAt).getTime() >= monthStart).length
    const recent = [...unlocked].sort(
      (a, b) => new Date(b.unlockedAt).getTime() - new Date(a.unlockedAt).getTime(),
    ).slice(0, 6)

    return { recentlyPlayed, longestPlayed, weekly, monthly, recent, totalTrophies: unlocked.length }
  }, [games])

  const weekStartLabel = startOfWeek().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const monthStartLabel = startOfMonth().toLocaleDateString(undefined, { month: 'long' })

  if (games.length === 0) {
    return (
      <div className="home-page">
        <div className="empty-state">
          <div className="empty-emblem">◉</div>
          <h2>Your home is empty</h2>
          <p>Add a PC game installed on this computer — or browse ReComps — to see play stats and trophy activity here.</p>
          <div className="empty-actions-row">
            <button className="primary-button" onClick={onAddGame}>
              ADD YOUR FIRST GAME
            </button>
            <button className="secondary-button" onClick={onAddRecomp}>
              ADD A RECOMP
            </button>
          </div>
        </div>
      </div>
    )
  }

  const recentMetric = stats.recentlyPlayed?.lastPlayed
    ? `Last played ${formatDate(stats.recentlyPlayed.lastPlayed)} · ${formatPlayTime(stats.recentlyPlayed.totalPlaySeconds)} played`
    : ''

  return (
    <div className="home-page">
      <div className="home-grid">
        <HomeGameCard
          label="RECENTLY PLAYED"
          hint="BY LAST SESSION"
          metric={recentMetric}
          game={stats.recentlyPlayed}
          onOpenGame={onOpenGame}
        />
        <HomeGameCard
          label="LONGEST PLAYED"
          hint="BY TOTAL TIME"
          metric={stats.longestPlayed ? `${formatPlayTime(stats.longestPlayed.totalPlaySeconds)} played` : ''}
          game={stats.longestPlayed}
          onOpenGame={onOpenGame}
        />
        <HomeTrophyCard
          period="TROPHIES THIS WEEK"
          periodLabel={`SINCE ${weekStartLabel.toUpperCase()}`}
          count={stats.weekly}
          subtitle={
            stats.weekly === 0
              ? 'No trophies unlocked this week yet.'
              : `${stats.weekly} trophy${stats.weekly === 1 ? '' : 's'} unlocked since ${weekStartLabel}.`
          }
          latest={stats.recent.find((item) => new Date(item.unlockedAt).getTime() >= startOfWeek().getTime())}
        />
        <HomeTrophyCard
          period="TROPHIES THIS MONTH"
          periodLabel={`SINCE ${monthStartLabel.toUpperCase()}`}
          count={stats.monthly}
          subtitle={
            stats.monthly === 0
              ? 'No trophies unlocked this month yet.'
              : `${stats.monthly} trophy${stats.monthly === 1 ? '' : 's'} unlocked this month.`
          }
          latest={stats.recent.find((item) => new Date(item.unlockedAt).getTime() >= startOfMonth().getTime())}
        />
      </div>

      <section className="panel home-activity">
        <div className="panel-heading">
          <h2>RECENT TROPHY ACTIVITY</h2>
          <span className="achievement-count">{stats.totalTrophies} TOTAL</span>
        </div>
        {stats.recent.length === 0 ? (
          <p className="muted-copy achievement-empty">
            No trophies unlocked yet. Use SYNC ACHIEVEMENTS to check for Steam data.
          </p>
        ) : (
          <div className="home-activity-list">
            {stats.recent.map((trophy) => (
              <div key={trophy.id} className="home-activity-row">
                <span className="home-activity-icon">
                  <TrophyIcon />
                </span>
                <div className="home-activity-copy">
                  <strong>{trophy.name}</strong>
                  <small>{trophy.gameTitle}</small>
                </div>
                <span className="home-activity-date">UNLOCKED {formatDate(trophy.unlockedAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

interface WishlistPageProps {
  items: WishlistItem[]
  onAdd: () => void
  onEdit: (item: WishlistItem) => void
  onRemove: (item: WishlistItem) => void
  onAddToLibrary: (item: WishlistItem) => void
}

const WISHLIST_PLATFORMS: WishlistPlatform[] = ['steam', 'epic', 'gog']
const WISHLIST_PLATFORM_LABELS: Record<WishlistPlatform, string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  gog: 'GOG',
}

function formatPriceUpdated(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function WishlistPriceRow({
  platform,
  entry,
  loading,
  regionCurrency,
  lowestAmount,
}: {
  platform: WishlistPlatform
  entry?: WishlistPlatformPrice
  loading: boolean
  regionCurrency?: string
  lowestAmount: number | null
}) {
  const label = entry?.label || WISHLIST_PLATFORM_LABELS[platform]
  const hasPrice = Boolean(entry?.available && typeof entry.amount === 'number' && Number.isFinite(entry.amount))
  const sameCurrency = !entry?.currency || !regionCurrency || entry.currency === regionCurrency
  const isBest =
    hasPrice &&
    sameCurrency &&
    lowestAmount !== null &&
    typeof entry?.amount === 'number' &&
    entry.amount <= lowestAmount + 0.0001
  const discount = hasPrice && typeof entry?.discountPercent === 'number' ? entry.discountPercent : 0
  const content = hasPrice ? (
    <>
      <strong className="wishlist-price-final">{entry?.formatted || String(entry?.amount)}</strong>
      {discount > 0 && entry?.originalFormatted && (
        <span className="wishlist-price-was">
          <em className="wishlist-price-original">{entry.originalFormatted}</em>
          <span className="wishlist-price-off">-{discount}%</span>
        </span>
      )}
    </>
  ) : (
    <span className="wishlist-price-unavailable">{loading ? 'Checking…' : 'Unavailable'}</span>
  )
  return (
    <div
      className={`wishlist-price-row${hasPrice ? ' is-available' : ' is-unavailable'}${
        isBest ? ' is-best' : ''
      }`}
      data-platform={platform}
      data-available={hasPrice ? 'true' : 'false'}
    >
      <span className="wishlist-price-platform">
        {label}
        {isBest && <small>BEST</small>}
      </span>
      {hasPrice && entry?.url ? (
        <button
          className="wishlist-price-link"
          onClick={() => void api.openExternal(entry.url as string)}
          title={`Open the ${label} store page`}
        >
          {content}
        </button>
      ) : (
        <span className="wishlist-price-value">{content}</span>
      )}
    </div>
  )
}

function WishlistPage({ items, onAdd, onEdit, onRemove, onAddToLibrary }: WishlistPageProps) {
  const [prices, setPrices] = useState<WishlistPricesResult | null>(null)
  const [priceLoading, setPriceLoading] = useState(false)
  const [priceError, setPriceError] = useState('')
  const requestRef = useRef(0)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const itemsKey = items
    .map((item) => `${item.id}:${item.title}:${item.steamAppId ?? ''}`)
    .join('|')

  const loadPrices = (force = false) => {
    const current = itemsRef.current
    const requestId = ++requestRef.current
    if (current.length === 0) {
      setPrices(null)
      setPriceLoading(false)
      setPriceError('')
      return
    }
    setPriceLoading(true)
    setPriceError('')
    api
      .fetchWishlistPrices(
        current.map((item) => ({
          id: item.id,
          title: item.title,
          steamAppId: item.steamAppId,
        })),
        { force, forceContext: force },
      )
      .then((result) => {
        if (requestRef.current !== requestId) return
        setPrices(result)
      })
      .catch(() => {
        if (requestRef.current !== requestId) return
        setPriceError('Could not fetch store prices right now.')
      })
      .finally(() => {
        if (requestRef.current === requestId) setPriceLoading(false)
      })
  }

  useEffect(() => {
    loadPrices(false)
    // loadPrices reads the latest items through itemsRef; re-run when item names change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey])

  const region = prices?.region
  return (
    <div className="wishlist-page">
      <div className="wishlist-heading">
        <h1>WISHLIST</h1>
      </div>

      <div className="wishlist-toolbar">
        <h2 className="grid-title">SAVED GAMES <span>{items.length}</span></h2>
        <button className="primary-button" onClick={onAdd}>+ ADD TO WISHLIST</button>
      </div>

      {items.length > 0 && (
        <div className="wishlist-price-context">
          <span>
            {region ? (
              <>
                Prices in <strong>{region.currency}</strong> for {region.regionName} ({region.country})
                {' · '}
                {region.timeZone}
                {prices?.fetchedAt ? ` · Updated ${formatPriceUpdated(prices.fetchedAt)}` : ''}
              </>
            ) : priceLoading ? (
              'Reading your Windows region and fetching store prices…'
            ) : (
              'Store prices use your Windows region and currency.'
            )}
          </span>
          <button
            className="secondary-button wishlist-refresh-prices"
            onClick={() => loadPrices(true)}
            disabled={priceLoading}
          >
            {priceLoading ? 'CHECKING PRICES…' : 'REFRESH PRICES'}
          </button>
        </div>
      )}
      {priceError && <p className="wishlist-price-error">{priceError}</p>}

      {items.length === 0 ? (
        <div className="empty-state wishlist-empty">
          <h2>Your wishlist is empty</h2>
          <button className="primary-button" onClick={onAdd}>ADD YOUR FIRST GAME</button>
        </div>
      ) : (
        <div className="game-grid">
          {items.map((item) => {
            const platforms = prices?.items?.[item.id]?.platforms
            const comparable = WISHLIST_PLATFORMS.map((platform) => platforms?.[platform]).filter(
              (entry): entry is WishlistPlatformPrice =>
                Boolean(
                  entry?.available &&
                    typeof entry.amount === 'number' &&
                    (!region || !entry.currency || entry.currency === region.currency),
                ),
            )
            const lowestAmount =
              comparable.length > 1
                ? Math.min(...comparable.map((entry) => entry.amount as number))
                : null
            return (
              <article key={item.id} className="game-card wishlist-card" data-wishlist-id={item.id}>
                <div className="card-art wishlist-art" style={wishlistArtStyle(item)}>
                  {!item.coverUrl && <span className="card-initials">{initials(item.title)}</span>}
                  <button
                    className="wishlist-edit"
                    onClick={() => onEdit(item)}
                    title="Edit name and art"
                    aria-label={`Edit ${item.title}`}
                  >
                    ✎
                  </button>
                  <button
                    className="wishlist-remove"
                    onClick={() => onRemove(item)}
                    title="Remove from wishlist"
                    aria-label={`Remove ${item.title} from wishlist`}
                  >
                    ×
                  </button>
                </div>
                <div className="card-copy">
                  <strong title={item.title}>{item.title}</strong>
                  <small>Added {formatDate(item.addedAt)}</small>
                </div>
                <div className="wishlist-prices" aria-label={`Store prices for ${item.title}`}>
                  {WISHLIST_PLATFORMS.map((platform) => (
                    <WishlistPriceRow
                      key={platform}
                      platform={platform}
                      entry={platforms?.[platform]}
                      loading={priceLoading}
                      regionCurrency={region?.currency}
                      lowestAmount={lowestAmount}
                    />
                  ))}
                </div>
                <div className="card-actions wishlist-actions">
                  <button onClick={() => onAddToLibrary(item)}>+ ADD TO LIBRARY</button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

interface AddWishlistModalProps {
  onClose: () => void
  onSave: (item: WishlistItem, note?: string) => void
}

function AddWishlistModal({ onClose, onSave }: AddWishlistModalProps) {
  const [title, setTitle] = useState('')
  const [chosenName, setChosenName] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [steamAppId, setSteamAppId] = useState<number | undefined>(undefined)
  const [fetching, setFetching] = useState(false)
  const [coverNote, setCoverNote] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState<SteamSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [activeResult, setActiveResult] = useState(0)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const searchTerm = title.trim()
  const showResults = searchTerm.length >= 2 && searchTerm !== chosenName

  useEffect(() => {
    if (!showResults) {
      setResults([])
      setSearching(false)
      setSearchError('')
      return
    }

    let cancelled = false
    setSearching(true)
    setResults([])
    setSearchError('')

    const timer = window.setTimeout(() => {
      api
        .searchSteamGames(searchTerm)
        .then((items) => {
          if (cancelled) return
          setResults(items)
          setActiveResult(0)
        })
        .catch((error) => {
          if (cancelled) return
          setResults([])
          setSearchError(error instanceof Error ? error.message : 'Game search is unavailable.')
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 300)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchTerm, showResults])

  const chooseResult = async (result: SteamSearchResult) => {
    setTitle(result.name)
    setChosenName(result.name)
    setSteamAppId(result.appId)
    setResults([])
    setSearching(false)
    setError('')
    setCoverUrl('')
    setCoverNote('')
    setFetching(true)
    const cover = await api.fetchCoverArt(result.name, result.appId)
    setFetching(false)
    if (cover.coverUrl) {
      setCoverUrl(cover.coverUrl)
      setCoverNote('Cover art loaded.')
    } else {
      setCoverNote(cover.error ?? 'No cover art found.')
    }
  }

  const browseCover = async () => {
    const picked = await api.pickImage()
    if (!picked) return
    setCoverUrl(picked.startsWith('data:') ? picked : await api.readImageAsDataUrl(picked))
    setCoverNote('Local cover art selected.')
  }

  const fetchCover = async () => {
    const lookupTitle = title.trim()
    if (!lookupTitle) return setError('Enter a name for the game first.')
    if (fetching) return
    setFetching(true)
    setError('')
    const result = await api.fetchCoverArt(lookupTitle, steamAppId)
    setFetching(false)
    if (result.coverUrl) {
      setCoverUrl(result.coverUrl)
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(result.matchedName ? `Cover art matched: ${result.matchedName}` : 'Cover art loaded.')
    } else {
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(result.error ?? 'No cover art found.')
    }
  }

  const submit = async () => {
    if (fetching) return
    const cleanTitle = title.trim()
    if (!cleanTitle) return setError('Enter a name for the game.')

    let finalCover = coverUrl.trim()
    let finalAppId = steamAppId
    let note: string | undefined

    if (!finalCover) {
      setFetching(true)
      const result = await api.fetchCoverArt(cleanTitle, finalAppId)
      setFetching(false)
      if (result.coverUrl) {
        finalCover = result.coverUrl
        finalAppId = result.appId ?? finalAppId
        note = `${cleanTitle} added to your wishlist.`
      }
    }

    onSave(
      {
        id: newId(),
        title: cleanTitle,
        coverUrl: finalCover || undefined,
        addedAt: new Date().toISOString(),
        steamAppId: finalAppId,
      },
      note,
    )
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-titlebar">
          <h2>ADD TO WISHLIST</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="modal-body">
          <div className="field">
            <span>SEARCH GAMES</span>
            <input
              value={title}
              autoFocus
              onChange={(event) => {
                const next = event.target.value
                setTitle(next)
                setCoverNote('')
                setError('')
                setSearchError('')
                const nextTerm = next.trim()
                setSearching(nextTerm.length >= 2 && nextTerm !== chosenName)
                if (chosenName && next !== chosenName) {
                  setChosenName('')
                  setSteamAppId(undefined)
                  setCoverUrl('')
                }
              }}
              onKeyDown={(event) => {
                if (!showResults || results.length === 0) return
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActiveResult((index) => (index + 1) % results.length)
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setActiveResult((index) => (index - 1 + results.length) % results.length)
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  const picked = results[activeResult]
                  if (picked) void chooseResult(picked)
                }
              }}
              placeholder="Start typing a game name…"
              spellCheck={false}
            />
            <p className="field-hint">Pick a match to fill in the name and cover art automatically.</p>

            {showResults && (searching || results.length > 0) && (
              <div className="game-search-results" role="listbox" aria-label="Game matches">
                {searching ? (
                  <p className="game-search-status">Searching…</p>
                ) : (
                  results.map((result, index) => (
                    <button
                      type="button"
                      key={result.appId}
                      className={`game-search-item ${index === activeResult ? 'active' : ''}`}
                      onClick={() => void chooseResult(result)}
                      onMouseEnter={() => setActiveResult(index)}
                    >
                      {result.image ? (
                        <img className="game-search-thumb" src={result.image} alt="" loading="lazy" />
                      ) : (
                        <span className="game-search-thumb fallback">{initials(result.name)}</span>
                      )}
                      <span className="game-search-copy">
                        <strong>{result.name}</strong>
                      </span>
                      <span className="game-search-pick">PICK</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {showResults && !searching && !searchError && results.length === 0 && (
              <p className="game-search-status">No matches found. You can still add the name as written.</p>
            )}

            {showResults && !searching && searchError && (
              <p className="game-search-status">Game search is unavailable right now. You can still add the name as written.</p>
            )}
          </div>

          <label className="field">
            <span>COVER ART <em>(optional)</em></span>
            <div className="field-row">
              <input
                value={coverUrl.startsWith('data:') ? 'Embedded image selected' : coverUrl}
                onChange={(event) => setCoverUrl(event.target.value)}
                placeholder="Fetched automatically on add, or use FETCH ART"
                readOnly={coverUrl.startsWith('data:')}
              />
              <button className="secondary-button" onClick={browseCover}>BROWSE…</button>
              <button className="secondary-button" onClick={fetchCover} disabled={fetching}>
                {fetching ? 'FETCHING…' : coverUrl ? 'REFRESH ART' : 'FETCH ART'}
              </button>
              {coverUrl && (
                <button
                  className="field-clear"
                  onClick={() => {
                    setCoverUrl('')
                    setCoverNote('')
                  }}
                  title="Remove cover"
                >
                  ×
                </button>
              )}
            </div>
            {coverNote && <p className="field-hint">{coverNote}</p>}
          </label>

          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="modal-footer">
          <button className="secondary-button" onClick={onClose}>CANCEL</button>
          <button className="primary-button" onClick={submit}>{fetching ? 'ADDING…' : 'ADD TO WISHLIST'}</button>
        </div>
      </div>
    </div>
  )
}

interface EditWishlistModalProps {
  item: WishlistItem
  onClose: () => void
  onSave: (item: WishlistItem, note?: string) => void
}

function EditWishlistModal({ item, onClose, onSave }: EditWishlistModalProps) {
  const [title, setTitle] = useState(item.title)
  const [coverUrl, setCoverUrl] = useState(item.coverUrl ?? '')
  const [steamAppId, setSteamAppId] = useState<number | undefined>(item.steamAppId)
  const [fetching, setFetching] = useState(false)
  const [coverNote, setCoverNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const browseCover = async () => {
    const picked = await api.pickImage()
    if (!picked) return
    setCoverUrl(picked.startsWith('data:') ? picked : await api.readImageAsDataUrl(picked))
    setCoverNote('Local cover art selected.')
    setError('')
  }

  const fetchCover = async () => {
    const lookupTitle = title.trim()
    if (!lookupTitle) return setError('Enter a name for the game first.')
    if (fetching) return
    setFetching(true)
    setError('')
    const result = await api.fetchCoverArt(lookupTitle, steamAppId)
    setFetching(false)
    if (result.coverUrl) {
      setCoverUrl(result.coverUrl)
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(result.matchedName ? `Cover art matched: ${result.matchedName}` : 'Cover art loaded.')
    } else {
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(result.error ?? 'No cover art found.')
    }
  }

  const submit = () => {
    if (fetching) return
    const cleanTitle = title.trim()
    if (!cleanTitle) return setError('Enter a name for the game.')
    onSave(
      {
        ...item,
        title: cleanTitle,
        coverUrl: coverUrl.trim() || undefined,
        steamAppId: cleanTitle === item.title.trim() ? item.steamAppId ?? steamAppId : steamAppId,
      },
      `${cleanTitle} updated.`,
    )
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-titlebar">
          <h2>EDIT WISHLIST ITEM</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="modal-body">
          <div className="wishlist-edit-preview-row">
            <div className="wishlist-edit-preview" style={coverUrl ? { backgroundImage: `url("${coverUrl}")` } : undefined}>
              {!coverUrl && <span className="card-initials">{initials(title || item.title)}</span>}
            </div>
            <div className="wishlist-edit-preview-copy">
              <strong>{title.trim() || item.title}</strong>
              <small>Wishlist entry · Added {formatDate(item.addedAt)}</small>
            </div>
          </div>

          <label className="field">
            <span>GAME NAME</span>
            <input
              value={title}
              autoFocus
              onChange={(event) => {
                const next = event.target.value
                setTitle(next)
                setError('')
                setCoverNote('')
                if (next.trim() !== item.title.trim()) setSteamAppId(undefined)
              }}
              placeholder="Game name"
              spellCheck={false}
            />
            <p className="field-hint">Shown on the wishlist card and used when looking up store prices.</p>
          </label>

          <label className="field">
            <span>COVER ART <em>(optional)</em></span>
            <div className="field-row">
              <input
                value={coverUrl.startsWith('data:') ? 'Embedded image selected' : coverUrl}
                onChange={(event) => setCoverUrl(event.target.value)}
                placeholder="Cover image URL, or use BROWSE / FETCH ART"
                readOnly={coverUrl.startsWith('data:')}
              />
              <button className="secondary-button" onClick={browseCover}>BROWSE…</button>
              <button className="secondary-button" onClick={fetchCover} disabled={fetching}>
                {fetching ? 'FETCHING…' : coverUrl ? 'REFRESH ART' : 'FETCH ART'}
              </button>
              {coverUrl && (
                <button
                  className="field-clear"
                  onClick={() => {
                    setCoverUrl('')
                    setCoverNote('')
                  }}
                  title="Remove cover"
                >
                  ×
                </button>
              )}
            </div>
            {coverNote && <p className="field-hint">{coverNote}</p>}
          </label>

          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="modal-footer">
          <button className="secondary-button" onClick={onClose}>CANCEL</button>
          <button className="primary-button" onClick={submit}>{fetching ? 'FETCHING…' : 'SAVE CHANGES'}</button>
        </div>
      </div>
    </div>
  )
}

interface AddGameModalProps {
  game?: Game
  forceAdd?: boolean
  defaultCategory?: GameCategory
  onClose: () => void
  onSave: (game: Game, note?: string) => void
}

function AddGameModal({ game, forceAdd = false, defaultCategory, onClose, onSave }: AddGameModalProps) {
  const isEdit = Boolean(game) && !forceAdd
  const [title, setTitle] = useState(game?.title ?? '')
  const [executablePath, setExecutablePath] = useState(game?.executablePath ?? '')
  const [coverUrl, setCoverUrl] = useState(game?.coverUrl ?? '')
  const [favorite, setFavorite] = useState(game?.favorite ?? false)
  const [category, setCategory] = useState<GameCategory>(
    game?.category === 'app' ? 'app' : defaultCategory === 'app' ? 'app' : 'pc',
  )
  const [error, setError] = useState('')
  const [fetchingCover, setFetchingCover] = useState(false)
  const [coverNote, setCoverNote] = useState('')
  const [coverCleared, setCoverCleared] = useState(false)
  const [steamAppId, setSteamAppId] = useState<number | undefined>(game?.steamAppId)
  const [searchResults, setSearchResults] = useState<SteamSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [activeResult, setActiveResult] = useState(0)
  const [chosenName, setChosenName] = useState('')

  const searchTerm = title.trim()
  const showResults = !isEdit && searchTerm.length >= 2 && searchTerm !== chosenName

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (!showResults) {
      setSearchResults([])
      setSearching(false)
      setSearchError('')
      return
    }

    let cancelled = false
    setSearching(true)
    setSearchResults([])
    setSearchError('')

    const timer = window.setTimeout(() => {
      api
        .searchSteamGames(searchTerm)
        .then((items) => {
          if (cancelled) return
          setSearchResults(items)
          setActiveResult(0)
        })
        .catch((error) => {
          if (cancelled) return
          setSearchResults([])
          setSearchError(error instanceof Error ? error.message : 'Game search is unavailable.')
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 300)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchTerm, showResults])

  const chooseSearchResult = async (result: SteamSearchResult) => {
    setTitle(result.name)
    setChosenName(result.name)
    setSteamAppId(result.appId)
    setSearchResults([])
    setSearching(false)
    setSearchError('')
    setError('')
    setCoverUrl('')
    setCoverCleared(false)
    setCoverNote('')
    setFetchingCover(true)
    const cover = await api.fetchCoverArt(result.name, result.appId)
    setFetchingCover(false)
    if (cover.coverUrl) {
      setCoverUrl(cover.coverUrl)
      setCoverNote('Cover art loaded.')
    } else {
      setCoverNote(cover.error ?? 'No cover art found.')
    }
  }

  const browseExecutable = async () => {
    const picked = await api.pickExecutable()
    if (!picked) return
    setExecutablePath(picked)
    if (!title.trim()) setTitle(cleanFileName(picked))
    setError('')
  }

  const browseCover = async () => {
    const picked = await api.pickImage()
    if (!picked) return
    setCoverUrl(picked.startsWith('data:') ? picked : await api.readImageAsDataUrl(picked))
    setCoverCleared(false)
    setCoverNote('Local cover art selected.')
  }

  const fetchCover = async () => {
    const searchTitle = title.trim()
    if (!searchTitle) return setError('Enter a name for the game before fetching art.')
    if (fetchingCover) return

    setFetchingCover(true)
    setError('')
    const result = await api.fetchCoverArt(searchTitle)
    setFetchingCover(false)

    if (result.coverUrl) {
      setCoverUrl(result.coverUrl)
      setCoverCleared(false)
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(`Steam match: ${result.matchedName ?? searchTitle}`)
    } else {
      if (result.appId) setSteamAppId(result.appId)
      setCoverNote(result.error ?? 'No cover art found.')
    }
  }

  const submit = async () => {
    if (fetchingCover) return
    if (!title.trim()) return setError('Enter a name for the game.')
    if (!executablePath.trim()) return setError('Choose the game executable.')

    let finalCover = coverUrl.trim()
    let finalAppId = steamAppId
    let note: string | undefined

    // Saving an edit never downloads art on its own; use FETCH/REFRESH ART for that.
    if (!isEdit && !finalCover && !coverCleared) {
      setFetchingCover(true)
      const result = await api.fetchCoverArt(title.trim())
      setFetchingCover(false)
      if (result.coverUrl) {
        finalCover = result.coverUrl
        if (result.appId) {
          finalAppId = result.appId
          setSteamAppId(result.appId)
        }
        note = `${title.trim()} added with Steam cover art (${result.matchedName ?? title.trim()}).`
      }
    }

    const base: Game = isEdit && game ? game : {
      id: newId(),
      title: title.trim(),
      executablePath: executablePath.trim(),
      favorite,
      category,
      addedAt: new Date().toISOString(),
      totalPlaySeconds: 0,
      achievements: [],
    }

    onSave({
      ...base,
      title: title.trim(),
      executablePath: executablePath.trim(),
      coverUrl: finalCover || undefined,
      favorite,
      category,
      steamAppId: finalAppId,
    }, note)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-titlebar">
          <h2>{isEdit ? 'EDIT GAME' : 'ADD A GAME'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="modal-body">
          <label className="field">
            <span>GAME NAME</span>
            <input
              value={title}
              onChange={(event) => {
                const next = event.target.value
                setTitle(next)
                setCoverNote('')
                setSearchError('')
                if (chosenName && next !== chosenName) {
                  setChosenName('')
                  setSteamAppId(undefined)
                  setCoverUrl('')
                  setCoverCleared(false)
                }
              }}
              onKeyDown={(event) => {
                if (!showResults || searchResults.length === 0) return
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActiveResult((index) => (index + 1) % searchResults.length)
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setActiveResult((index) => (index - 1 + searchResults.length) % searchResults.length)
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  const picked = searchResults[activeResult]
                  if (picked) void chooseSearchResult(picked)
                }
              }}
              placeholder="Start typing a game name…"
              spellCheck={false}
            />

            {showResults && (searching || searchResults.length > 0) && (
              <div className="game-search-results" role="listbox" aria-label="Game matches">
                {searching ? (
                  <p className="game-search-status">Searching…</p>
                ) : (
                  searchResults.map((result, index) => (
                    <button
                      type="button"
                      key={result.appId}
                      className={`game-search-item ${index === activeResult ? 'active' : ''}`}
                      onClick={() => void chooseSearchResult(result)}
                      onMouseEnter={() => setActiveResult(index)}
                    >
                      {result.image ? (
                        <img className="game-search-thumb" src={result.image} alt="" loading="lazy" />
                      ) : (
                        <span className="game-search-thumb fallback">{initials(result.name)}</span>
                      )}
                      <span className="game-search-copy">
                        <strong>{result.name}</strong>
                      </span>
                      <span className="game-search-pick">PICK</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {showResults && !searching && !searchError && searchResults.length === 0 && (
              <p className="game-search-status">No matches found. You can still add the name as written.</p>
            )}

            {showResults && !searching && searchError && (
              <p className="game-search-status">Game search is unavailable right now. You can still add the name as written.</p>
            )}

            <p className="field-hint">Pick a match to fill in the name, cover art, and Steam AppID automatically.</p>
          </label>

          <label className="field">
            <span>CATEGORY</span>
            <select
              id="game-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as GameCategory)}
            >
              <option value="pc">PC Games</option>
              <option value="app">Apps</option>
            </select>
            <p className="field-hint">PC Games and Apps use this form. ReComp games are added separately from the ReComp catalog.</p>
          </label>

          <label className="field">
            <span>EXECUTABLE</span>
            <div className="field-row">
              <input
                value={executablePath}
                onChange={(event) => setExecutablePath(event.target.value)}
                placeholder="Path to the game's .exe or app"
              />
              <button className="secondary-button" onClick={browseExecutable}>BROWSE…</button>
            </div>
          </label>

          <label className="field">
            <span>COVER ART <em>(optional)</em></span>
            <div className="field-row">
              <input
                value={coverUrl.startsWith('data:') ? 'Embedded image selected' : coverUrl}
                onChange={(event) => {
                  setCoverUrl(event.target.value)
                  setCoverCleared(!event.target.value.trim())
                }}
                placeholder="Auto-fetched on add, or use FETCH ART to retry"
                readOnly={coverUrl.startsWith('data:')}
              />
              <button className="secondary-button" onClick={browseCover}>BROWSE…</button>
              <button
                className="secondary-button"
                onClick={fetchCover}
                disabled={fetchingCover}
                title={coverUrl ? 'Retry the Steam cover art lookup' : 'Look up cover art on Steam'}
              >
                {fetchingCover ? 'FETCHING…' : coverUrl ? 'REFRESH ART' : 'FETCH ART'}
              </button>
              {coverUrl && (
                <button
                  className="field-clear"
                  onClick={() => {
                    setCoverUrl('')
                    setCoverCleared(true)
                    setCoverNote('')
                  }}
                  title="Remove cover"
                >
                  ×
                </button>
              )}
            </div>
            {coverNote && <p className="field-hint">{coverNote}</p>}
          </label>

          <label className="field">
            <span>STEAM APPID <em>(optional)</em></span>
            <input
              value={steamAppId ?? ''}
              inputMode="numeric"
              onChange={(event) => {
                const value = event.target.value.replace(/\D/g, '')
                setSteamAppId(value ? Number(value) : undefined)
              }}
              placeholder="Auto-matched from the game name"
            />
          </label>

          <label className="checkbox-field">
            <input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} />
            <span>Add to favorites</span>
          </label>

          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="modal-footer">
          <button className="secondary-button" onClick={onClose}>CANCEL</button>
          <button className="primary-button" onClick={submit}>{isEdit ? 'SAVE CHANGES' : 'ADD GAME'}</button>
        </div>
      </div>
    </div>
  )
}

interface AchievementsPanelProps {
  game: Game
  onToggle: (gameId: string, achievementId: string) => void
  onDelete: (gameId: string, achievementId: string) => void
  onSync: () => void
}

function AchievementsPanel({ game, onToggle, onDelete, onSync }: AchievementsPanelProps) {
  const achievements: Achievement[] = game.achievements ?? []
  const unlocked = achievements.filter((achievement) => achievement.unlockedAt).length
  const percent = achievements.length ? Math.round((unlocked / achievements.length) * 100) : 0
  const sourceLabel =
    game.achievementSource === 'recompachievements'
      ? 'RECOMP ACHIEVEMENTS'
      : game.achievementSource === 'retroachievements'
        ? 'RETROACHIEVEMENTS'
        : game.achievementSource === 'emulator'
          ? 'LOCAL EMULATOR'
          : game.achievementSource === 'steam'
            ? 'STEAM'
            : game.achievementSource === 'schema'
              ? ''
              : null

  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>ACHIEVEMENTS</h2>
        <span className="achievement-count">{unlocked} / {achievements.length} UNLOCKED</span>
      </div>

      <div className="achievement-progress">
        <span style={{ width: `${percent}%` }} />
      </div>

      <div className="achievement-toolbar">
        <button className="secondary-button achievement-sync" onClick={onSync}>
          SYNC ACHIEVEMENTS
        </button>
        {sourceLabel !== '' && (
          <span className="achievement-meta">
            {sourceLabel ?? 'LOCAL MILESTONES'}
          </span>
        )}
      </div>

      {achievements.length === 0 ? (
        <p className="muted-copy achievement-empty">
          No achievements found yet. Use SYNC ACHIEVEMENTS to check for Steam, emulator,
          RetroAchievements, or Recomp Achievements data.
        </p>
      ) : (
        <div className="achievement-list">
          {achievements.map((achievement) => {
            const isAuto = Boolean(achievement.auto)
            const isImported = Boolean(achievement.source)
            const isRecompAchievement = achievement.source === 'recompachievements'
            const hidden = Boolean(achievement.hidden && !achievement.unlockedAt)
            const badgeUrl =
              isImported && !hidden
                ? achievement.unlockedAt
                  ? achievement.iconUrl
                  : achievement.lockedIconUrl || achievement.iconUrl
                : undefined
            const badgeImage = badgeUrl ? (
              <img
                className={`achievement-icon achievement-badge ${achievement.unlockedAt ? 'unlocked' : 'locked'}`}
                src={badgeUrl}
                alt=""
                loading="lazy"
              />
            ) : null
            const trophyIcon = (
              <span
                className={`achievement-icon ${achievement.unlockedAt ? 'unlocked' : 'locked'}`}
                aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 4h8v4a4 4 0 0 1-8 0V4Z" />
                  <path d="M8 6H5v2a3 3 0 0 0 3 3" />
                  <path d="M16 6h3v2a3 3 0 0 1-3 3" />
                  <path d="M12 12v4" />
                  <path d="M9 16h6l1 4H8l1-4Z" />
                </svg>
              </span>
            )
            return (
              <div key={achievement.id} className={`achievement-row ${achievement.unlockedAt ? 'unlocked' : ''}`}>
                {isAuto ? (
                  <span className="achievement-check auto" title="Unlocked automatically from play milestones">
                    {achievement.unlockedAt ? '✓' : ''}
                  </span>
                ) : isRecompAchievement ? (
                  <button
                    type="button"
                    className="achievement-icon-button"
                    onClick={() => onToggle(game.id, achievement.id)}
                    title={
                      achievement.unlockedAt
                        ? 'Mark as locked on this PC'
                        : 'Mark as unlocked on this PC'
                    }
                    aria-label={
                      achievement.unlockedAt
                        ? `Mark ${achievement.name} as locked`
                        : `Mark ${achievement.name} as unlocked`
                    }
                  >
                    {badgeImage ?? trophyIcon}
                  </button>
                ) : badgeUrl ? (
                  badgeImage
                ) : isImported ? (
                  trophyIcon
                ) : (
                  <button
                    className="achievement-check"
                    onClick={() => onToggle(game.id, achievement.id)}
                    title={achievement.unlockedAt ? 'Mark as locked' : 'Mark as unlocked'}
                  >
                    {achievement.unlockedAt ? '✓' : ''}
                  </button>
                )}
                <div className="achievement-copy">
                  <div className="achievement-title">
                    <strong>{hidden ? 'Hidden achievement' : achievement.name}</strong>
                    {isAuto && <em>AUTO</em>}
                    {(achievement.points ?? 0) > 0 && <em>{achievement.points} PTS</em>}
                  </div>
                  {!hidden && achievement.description && <p>{achievement.description}</p>}
                  {hidden && <p>Unlock this achievement to reveal its details.</p>}
                  {achievement.unlockedAt && <small>Unlocked {formatDate(achievement.unlockedAt)}</small>}
                </div>
                {!isAuto && !isImported && (
                  <button
                    className="achievement-delete"
                    onClick={() => onDelete(game.id, achievement.id)}
                    title="Delete achievement"
                  >
                    ×
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

interface ProfileMenuProps {
  state: ProfileState
  onSelect: (id: string) => void
  onCreate: () => void
  onRename: (profile: Profile) => void
  onDelete: (profile: Profile) => void
  onClose: () => void
}

function ProfileMenu({ state, onSelect, onCreate, onRename, onDelete, onClose }: ProfileMenuProps) {
  return (
    <>
      <div className="profile-menu-backdrop" onMouseDown={onClose} />
      <div className="profile-menu">
        <div className="profile-menu-heading">PROFILES</div>
        {state.profiles.map((profile) => (
          <div key={profile.id} className={`profile-row ${profile.id === state.activeId ? 'active' : ''}`}>
            <button className="profile-row-main" onClick={() => onSelect(profile.id)}>
              <span className="profile-avatar small" style={{ background: profile.color }}>
                {initials(profile.name)}
              </span>
              <span className="profile-row-name">{profile.name}</span>
              {profile.id === state.activeId && <span className="profile-check">✓</span>}
            </button>
            <button className="profile-row-action" onClick={() => onRename(profile)} title="Rename profile">✎</button>
            <button
              className="profile-row-action"
              onClick={() => onDelete(profile)}
              disabled={state.profiles.length <= 1}
              title={state.profiles.length <= 1 ? 'Keep at least one profile' : 'Delete profile'}
            >
              ×
            </button>
          </div>
        ))}
        <button className="profile-new" onClick={onCreate}>+ CREATE PROFILE</button>
      </div>
    </>
  )
}

interface ProfileModalProps {
  mode: 'create' | 'rename'
  profile?: Profile
  onClose: () => void
  onSave: (name: string) => void
}

function ProfileModal({ mode, profile, onClose, onSave }: ProfileModalProps) {
  const [name, setName] = useState(profile?.name ?? '')
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const submit = () => {
    if (!name.trim()) return setError('Enter a profile name.')
    onSave(name.trim())
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal modal-compact" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-titlebar">
          <h2>{mode === 'create' ? 'CREATE PROFILE' : 'RENAME PROFILE'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          <label className="field">
            <span>PROFILE NAME</span>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submit()
              }}
              placeholder="e.g. Living Room PC"
              autoFocus
            />
          </label>
          <p className="modal-hint">Each profile has its own game library, favorites, achievements, and play time.</p>
          {error && <p className="form-error">{error}</p>}
        </div>
        <div className="modal-footer">
          <button className="secondary-button" onClick={onClose}>CANCEL</button>
          <button className="primary-button" onClick={submit}>
            {mode === 'create' ? 'CREATE' : 'SAVE'}
          </button>
        </div>
      </div>
    </div>
  )
}
