import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { api } from './api'
import GamepadIcon from './GamepadIcon'
import { isMetroInputEnabledForGame } from './input-profiles'
import type { InputConfig } from './input-profiles'
import { configureMetroXVibration, configureMetroXVibrationStrength, useMetroXGamepad } from './gamepad'
import { createBuiltinWebAppGames } from './builtin-apps'
import { ControllerGlyph } from './controller-glyphs'
import { METRO_ICONS } from './metrox-icons'
import MetroXSettings from './MetroXSettings'
import type { MetroXSettingsHandle } from './MetroXSettings'
import { configureMetroXSound, playMetroXSound, preloadMetroXSounds } from './metrox-sounds'
import {
  loadMetroXPreferences,
  metroXAccentDefinition,
  saveMetroXPreferences,
} from './metrox-prefs'
import type { MetroXGameBackground, MetroXPreferences } from './metrox-prefs'
import type { ThemeId } from './themes'
import type {
  Achievement,
  Game,
  GameCategory,
  LaunchResult,
  RunningGame,
  WishlistItem,
  WishlistPlatform,
  WishlistPlatformPrice,
  WishlistPricesResult,
} from './types'

const SIDEBAR_ITEMS = [
  { id: 'settings', label: 'SETTINGS' },
  { id: 'exit', label: 'EXIT METROX' },
] as const
type SidebarItemId = (typeof SIDEBAR_ITEMS)[number]['id']

type MetroXFilter = 'favorites' | 'pc' | 'recomp' | 'app' | 'wishlist'
type MetroXTab = 'home' | MetroXFilter
type MetroXDetailsRail = 'achievements' | 'shots'

// The APPS tab is hidden for now while the built-in YouTube / Netflix apps are
// being reworked. The tab definitions, built-in app code and saved browser
// profiles stay in place so it can be re-enabled later.
const APPS_TAB_ENABLED = false
const FILTERS: { key: MetroXFilter; label: string }[] = [
  { key: 'favorites', label: 'FAVORITES' },
  { key: 'pc', label: 'PC GAMES' },
  { key: 'recomp', label: 'ReComps' },
  { key: 'app', label: 'APPS' },
  { key: 'wishlist', label: 'WISHLIST' },
]

// HOME mirrors the Metro desktop top-bar tab, with FAVORITES sitting directly
// to its right, followed by PC GAMES, ReComps, APPS, and WISHLIST last.
const TABS: { key: MetroXTab; label: string }[] = [
  { key: 'home', label: 'HOME' },
  ...FILTERS,
]
const VISIBLE_FILTERS = FILTERS.filter((entry) => APPS_TAB_ENABLED || entry.key !== 'app')
const VISIBLE_TABS = TABS.filter((entry) => APPS_TAB_ENABLED || entry.key !== 'app')

function categoryForGame(game: Game): GameCategory {
  return game.category === 'recomp' || game.category === 'app' ? game.category : 'pc'
}

function isGameCategoryTab(tab: MetroXTab): tab is GameCategory {
  return tab === 'pc' || tab === 'recomp' || tab === 'app'
}

const versionCache = new Map<string, string | null>()

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
}

function hueFor(title: string) {
  return [...title].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
}

function formatDate(value?: string) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatPlayTime(seconds?: number) {
  const total = Math.max(0, Math.round(seconds ?? 0))
  if (total < 60) return total === 1 ? '1 minute' : `${total} minutes`
  const minutes = Math.round(total / 60)
  if (minutes < 60) return minutes === 1 ? '1 hour' : `${minutes} hours`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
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

function wishlistArtStyle(item: WishlistItem): CSSProperties {
  if (item.coverUrl) {
    return {
      backgroundImage: `url("${item.coverUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  const hue = hueFor(item.title)
  return {
    backgroundImage: `linear-gradient(140deg, hsl(${hue} 46% 34%), hsl(${(hue + 45) % 360} 46% 12%))`,
  }
}

function MetroXWishlistPriceRow({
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
  const amount = typeof entry?.amount === 'number' && Number.isFinite(entry.amount) ? entry.amount : null
  const hasPrice = Boolean(entry?.available && amount !== null)
  const sameCurrency = !entry?.currency || !regionCurrency || entry.currency === regionCurrency
  const isBest = hasPrice && sameCurrency && lowestAmount !== null && amount !== null && amount <= lowestAmount + 0.0001
  const discount = hasPrice && typeof entry?.discountPercent === 'number' ? entry.discountPercent : 0
  const content = hasPrice ? (
    <>
      <strong className="metrox-wishlist-price-final">{entry?.formatted || String(entry?.amount)}</strong>
      {discount > 0 && entry?.originalFormatted && (
        <span className="metrox-wishlist-price-was">
          <em className="metrox-wishlist-price-original">{entry.originalFormatted}</em>
          <span className="metrox-wishlist-price-off">-{discount}%</span>
        </span>
      )}
    </>
  ) : (
    <span className="metrox-wishlist-price-unavailable">{loading ? 'Checking…' : 'Unavailable'}</span>
  )
  return (
    <div
      className={`metrox-wishlist-price${hasPrice ? ' is-available' : ' is-unavailable'}${
        isBest ? ' is-best' : ''
      }`}
      data-platform={platform}
      data-available={hasPrice ? 'true' : 'false'}
    >
      <span className="metrox-wishlist-price-platform">
        {label}
        {isBest && <small>BEST</small>}
      </span>
      {hasPrice && entry?.url ? (
        <button
          type="button"
          className="metrox-wishlist-price-link"
          onClick={() => {
            playMetroXSound('confirm')
            void api.openExternal(entry.url as string)
          }}
          title={`Open the ${label} store page`}
        >
          {content}
        </button>
      ) : (
        <span className="metrox-wishlist-price-value">{content}</span>
      )}
    </div>
  )
}

function driveLetterForPath(path?: string) {
  const match = /^\s*["']?([a-zA-Z]):/.exec(path ?? '')
  return match ? `${match[1].toUpperCase()}:` : '—'
}

type ResolvedBackground =
  | { kind: 'screenshot' | 'wide' | 'portrait'; url: string }
  | { kind: 'none'; url: '' }

// Picks the fullscreen backdrop for a game. The default Game Background for
// every game is its cover art: the 16:9 widescreen variant when available,
// otherwise the portrait original cover. A numeric selection (or `'wide'` for
// the explicit cover-art choice) overrides that default per game; screenshots
// are only used when a game has no cover art at all.
function resolveBackground(
  game: Game,
  backgroundIndex?: MetroXGameBackground,
): ResolvedBackground {
  if (typeof backgroundIndex === 'number') {
    const selected = game.screenshots?.[backgroundIndex]
    if (selected) return { kind: 'screenshot', url: selected }
  }
  if (game.wideArtUrl) return { kind: 'wide', url: game.wideArtUrl }
  if (game.coverUrl) return { kind: 'portrait', url: game.coverUrl }
  const shot = game.screenshots?.[0]
  return shot ? { kind: 'screenshot', url: shot } : { kind: 'none', url: '' }
}

function artStyle(
  game: Game,
  wide: boolean,
  backgroundIndex?: MetroXGameBackground,
): CSSProperties {
  const background = resolveBackground(game, backgroundIndex)
  if (background.kind === 'portrait') {
    // Fallback for games without widescreen art: keep the portrait cover whole.
    return {
      backgroundImage: `url("${background.url}")`,
      backgroundSize: 'contain',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    }
  }
  if (background.url) {
    // Screenshots and the 16:9 widescreen variant fill the backdrop. `cover`
    // scales and crops the art to the monitor's aspect ratio: exact 16:9
    // screens show the whole variant, ultrawide screens crop top and bottom,
    // and taller 16:10 / 4:3 screens crop the sides.
    return {
      backgroundImage: `url("${background.url}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    }
  }
  const hue = hueFor(game.title)
  return {
    backgroundImage: `linear-gradient(${wide ? 100 : 150}deg, hsl(${hue} 42% 28%), hsl(${(hue + 40) % 360} 42% 9%))`,
  }
}

function coverFillStyle(game: Game): CSSProperties {
  return { backgroundImage: `url("${game.coverUrl}")` }
}

function cardArtStyle(game: Game): CSSProperties {
  if (game.wideArtUrl) {
    return {
      backgroundImage: `url("${game.wideArtUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  if (game.screenshots?.[0]) {
    return {
      backgroundImage: `url("${game.screenshots[0]}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  return artStyle(game, false)
}

// GAME SHELF title cards use the game's 16:9 key art when available (the card
// itself is 16:9, so it fills edge to edge). Without wide art they show the
// original portrait cover fitted inside the tile, or the first screenshot.
function titleCardArtStyle(game: Game): CSSProperties {
  if (game.wideArtUrl) {
    return {
      backgroundImage: `url("${game.wideArtUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  if (game.coverUrl) {
    return {
      backgroundImage: `url("${game.coverUrl}")`,
      backgroundSize: 'contain',
      backgroundPosition: 'center',
    }
  }
  return cardArtStyle(game)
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

function MetroXTrophyIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 4h8v4a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5v2a3 3 0 0 0 3 3" />
      <path d="M16 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 12v4" />
      <path d="M9 16h6l1 4H8l1-4Z" />
    </svg>
  )
}

interface MetroXHomeGameCardProps {
  label: string
  hint: string
  metric: string
  game: Game | null
  onOpenGame: (game: Game) => void
  focused?: boolean
}

function MetroXHomeGameCard({
  label,
  hint,
  metric,
  game,
  onOpenGame,
  focused = false,
}: MetroXHomeGameCardProps) {
  return (
    <article
      className={`metrox-home-card metrox-home-game-card${game ? '' : ' is-empty'}${
        focused ? ' is-home-focused' : ''
      }`}
    >
      <div className="metrox-home-card-head">
        <span>{label}</span>
        <small>{hint}</small>
      </div>
      {game ? (
        <button
          className={`metrox-home-game${focused ? ' is-home-focused' : ''}`}
          data-game-id={game.id}
          data-home-focused={focused ? 'true' : undefined}
          onClick={() => onOpenGame(game)}
          title={`Open ${game.title} in MetroX`}
        >
          <span className="metrox-home-game-art" style={cardArtStyle(game)} aria-hidden="true" />
          <span className="metrox-home-game-copy">
            <strong>{game.title}</strong>
            <small>{metric}</small>
          </span>
          <span className="metrox-home-game-cta" aria-hidden="true">
            OPEN GAME <i>→</i>
          </span>
        </button>
      ) : (
        <div className="metrox-home-card-empty">
          <p>No play data yet.</p>
        </div>
      )}
    </article>
  )
}

interface MetroXHomeTrophyCardProps {
  period: string
  periodLabel: string
  count: number
  subtitle: string
  latest?: { name: string; gameTitle: string }
}

function MetroXDetailsLockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function MetroXDetailsCheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12.5l4.4 4.4L19 7.4" />
    </svg>
  )
}

// Large bronze/gold cup behind each achievement card, echoing the PS4
// Activities trophy artwork. Sized and tinted by CSS per unlock state.
function MetroXAchievementTrophy({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" fill="none" aria-hidden="true">
      <path d="M36 12h48v25c0 17.5-10.8 31-24 31S36 54.5 36 37V12Z" fill="currentColor" />
      <path
        d="M36 19H18v11c0 13.5 7.4 23.4 20.4 25.6"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path
        d="M84 19h18v11c0 13.5-7.4 23.4-20.4 25.6"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path d="M54 68h12v16H54z" fill="currentColor" />
      <path d="M38 83h44l8 22H30l8-22Z" fill="currentColor" />
      <path
        d="M60 25l5.3 10.6 11.7 1.7-8.5 8.3 2 11.8L60 51.8 49.5 57.4l2-11.8-8.5-8.3 11.7-1.7L60 25Z"
        fill="rgba(10, 6, 4, 0.32)"
      />
    </svg>
  )
}

// Read-only achievement card mirroring the PS4 Activities layout: lock/tick
// badge in the top-left, oversized trophy artwork, and the name, description
// and unlock date anchored at the bottom. Desktop launcher data (hidden
// achievements, AUTO milestones, descriptions, unlock dates) stays visible.
function MetroXDetailsAchievement({
  achievement,
  focused,
}: {
  achievement: Achievement
  focused?: boolean
}) {
  const unlocked = Boolean(achievement.unlockedAt)
  const hidden = Boolean(achievement.hidden && !unlocked)
  const isAuto = Boolean(achievement.auto)
  const isImported = Boolean(achievement.source)
  const kind = isImported ? 'Trophy' : 'Milestone'
  const badgeUrl =
    isImported && !hidden
      ? unlocked
        ? achievement.iconUrl
        : achievement.lockedIconUrl || achievement.iconUrl
      : undefined
  return (
    <article
      className={`metrox-details-ach-card${unlocked ? ' unlocked' : ' locked'}${
        isAuto ? ' is-auto' : ''
      }${hidden ? ' is-hidden' : ''}${focused ? ' is-focused' : ''}`}
      data-focused={focused ? 'true' : undefined}
      title={hidden ? 'Hidden achievement' : achievement.name}
    >
      <div className="metrox-details-ach-top">
        <span className="metrox-details-ach-state">
          {unlocked ? <MetroXDetailsCheckIcon /> : <MetroXDetailsLockIcon />}
          <span>{unlocked ? 'Unlocked' : 'Locked'}</span>
        </span>
        {isAuto && (
          <em
            className="metrox-details-ach-auto"
            title="Unlocked automatically from play milestones"
          >
            AUTO
          </em>
        )}
        {(achievement.points ?? 0) > 0 && (
          <em className="metrox-details-ach-auto">{achievement.points} PTS</em>
        )}
      </div>
      {badgeUrl ? (
        <img className="metrox-details-ach-art metrox-details-ach-badge" src={badgeUrl} alt="" />
      ) : (
        <MetroXAchievementTrophy className="metrox-details-ach-art" />
      )}
      <div className="metrox-details-ach-copy">
        <span className="metrox-details-ach-kind">{kind}</span>
        <strong className="metrox-details-ach-name">
          {hidden ? 'Hidden achievement' : achievement.name}
        </strong>
        {hidden ? (
          <p>Unlock this achievement to reveal its details.</p>
        ) : achievement.description ? (
          <p>{achievement.description}</p>
        ) : null}
        {achievement.unlockedAt ? (
          <small>Unlocked {formatDate(achievement.unlockedAt)}</small>
        ) : (
          <small className="is-locked">Not unlocked yet</small>
        )}
      </div>
    </article>
  )
}

function MetroXHomeTrophyCard({
  period,
  periodLabel,
  count,
  subtitle,
  latest,
}: MetroXHomeTrophyCardProps) {
  return (
    <article className="metrox-home-card metrox-home-trophy-card">
      <div className="metrox-home-card-head">
        <span>{period}</span>
        <small>{periodLabel}</small>
      </div>
      <div className="metrox-home-trophy-total">
        <MetroXTrophyIcon className="metrox-home-trophy-icon" />
        <strong>{count}</strong>
        <span>{count === 1 ? 'TROPHY' : 'TROPHIES'}</span>
      </div>
      <p className="metrox-home-sub">{subtitle}</p>
      {latest && (
        <p className="metrox-home-latest">
          Latest: {latest.name} — {latest.gameTitle}
        </p>
      )}
    </article>
  )
}

interface MetroXProps {
  games: Game[]
  appVersion: string
  profileName: string
  profileColor: string
  activeProfileId: string
  runningGames: RunningGame[]
  initialGameId: string | null
  wishlist: WishlistItem[]
  onLaunch: (game: Game) => Promise<LaunchResult> | LaunchResult
  onStop: (game: Game) => void
  onToggleFavorite: (game: Game) => void
  onOpenLibrary: (game: Game) => void
  onAddGame: (category?: GameCategory) => void
  onRequestInfo: (game: Game) => void
  /** Leaves MetroX visually for the game and minimizes Metro; returns when the handoff settles. */
  onGameHandoff: (gameId: string | null) => void | Promise<void>
  /** Shared Metro Input config so the per-game toggle stays in sync with Metro/Settings. */
  inputConfig: InputConfig | null
  onToggleMetroInput: (game: Game) => void
  theme: ThemeId
  onThemeChange: (theme: ThemeId) => void
  onExit: () => void
}

export default function MetroX({
  games,
  appVersion,
  profileName,
  profileColor,
  activeProfileId,
  runningGames,
  initialGameId,
  wishlist,
  onLaunch,
  onStop,
  onToggleFavorite,
  onOpenLibrary,
  onAddGame,
  onRequestInfo,
  onGameHandoff,
  inputConfig,
  onToggleMetroInput,
  theme,
  onThemeChange,
  onExit,
}: MetroXProps) {
  // 'home' is the Metro desktop Home tab (the default when MetroX opens); the
  // other tabs filter the shelf. METRO redirects to its dashboard below.
  const [tab, setTab] = useState<MetroXTab>('home')
  const [activeId, setActiveId] = useState<string | null>(initialGameId)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarFocus, setSidebarFocus] = useState(0)
  const [homeFocusIndex, setHomeFocusIndex] = useState(0)
  const [browseDir, setBrowseDir] = useState<1 | -1>(1)
  // Shelf card currently under the mouse pointer. Pressing d-pad down (or
  // scrolling down) reveals that card's game in the stage details.
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  // Game whose details page is open (revealed from a hovered shelf or Home
  // card with d-pad / left stick down or the mouse wheel). Like the PS4
  // dynamic menu, the backdrop art stays put while the shelf / dashboard exits
  // upward and the details cells (stats, achievements, screens, panels) shift
  // up from below. `detailsClosingId` keeps the cells mounted for their
  // slide-out while the shelf returns.
  const [detailsGameId, setDetailsGameId] = useState<string | null>(null)
  const [detailsClosingId, setDetailsClosingId] = useState<string | null>(null)
  const detailsTimerRef = useRef<number | null>(null)
  const detailsScrollRef = useRef<HTMLDivElement>(null)
  // In-flight d-pad glide for the details cells (cancelled by manual wheel input
  // or when the page closes).
  const detailsScrollAnimRef = useRef<{ frame: number; to: number } | null>(null)
  const achRailRef = useRef<HTMLDivElement>(null)
  const shotRailRef = useRef<HTMLDivElement>(null)
  // Focused card in the two horizontal details rails: d-pad / arrow left and
  // right cycle the achievements rail or the sneak peeks rail, whichever is
  // most visible in the scroll viewport.
  const [detailsRailFocus, setDetailsRailFocus] = useState<{
    achievements: number
    shots: number
    active: MetroXDetailsRail
  }>({ achievements: 0, shots: 0, active: 'achievements' })
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const [launching, setLaunching] = useState(false)
  // Console-style launch state: 'pending' while launchGame is being requested,
  // 'waiting' while the fullscreen cover art stays up until the game window
  // takes focus, then 'leaving' during the smooth fade into the game.
  type LaunchPhase = 'idle' | 'pending' | 'waiting' | 'leaving'
  const [launchPhase, setLaunchPhase] = useState<LaunchPhase>('idle')
  const [launchGameId, setLaunchGameId] = useState<string | null>(null)
  const launchGameIdRef = useRef<string | null>(null)
  const launchPhaseRef = useRef<LaunchPhase>('idle')
  const launchFlowRef = useRef(0)
  const [preferences, setPreferences] = useState<MetroXPreferences>(() =>
    loadMetroXPreferences(),
  )
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
  )
  const isMetro = preferences.metroxTheme === 'metro'
  // While HOME is open the shelf still mirrors PC Games so the ambient art and
  // hidden selection stay valid when switching back to a library tab.
  const filter: MetroXFilter = tab === 'home' ? 'pc' : tab
  const tabList: { key: MetroXTab; label: string }[] = isMetro ? VISIBLE_FILTERS : VISIBLE_TABS
  const [gameVersion, setGameVersion] = useState<{
    path: string
    value: string | null
    loading: boolean
  } | null>(null)
  const cardRefs = useRef(new Map<string, HTMLButtonElement>())
  const rootRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const settingsRef = useRef<MetroXSettingsHandle>(null)
  const launchTimerRef = useRef<number | null>(null)
  const [wishlistFocus, setWishlistFocus] = useState(0)
  const [wishlistPrices, setWishlistPrices] = useState<WishlistPricesResult | null>(null)
  const [wishlistPriceLoading, setWishlistPriceLoading] = useState(false)
  const [wishlistPriceError, setWishlistPriceError] = useState('')
  const wishlistRequestRef = useRef(0)
  const wishlistItemsRef = useRef(wishlist)
  wishlistItemsRef.current = wishlist
  const wishlistKey = wishlist
    .map((item) => `${item.id}:${item.title}:${item.steamAppId ?? ''}`)
    .join('|')
  const wishlistLoadedKeyRef = useRef<string | null>(null)
  const wishlistGridRef = useRef<HTMLDivElement>(null)
  const wishlistCardRefs = useRef(new Map<string, HTMLElement>())

  useEffect(
    () => () => {
      launchFlowRef.current += 1
      if (launchTimerRef.current) window.clearTimeout(launchTimerRef.current)
      if (detailsTimerRef.current) window.clearTimeout(detailsTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    rootRef.current?.focus()
    preloadMetroXSounds()
  }, [])

  useEffect(() => {
    configureMetroXSound(preferences.soundsEnabled, preferences.soundVolume)
  }, [preferences.soundsEnabled, preferences.soundVolume])

  useEffect(() => {
    configureMetroXVibration(preferences.vibrationEnabled)
  }, [preferences.vibrationEnabled])

  useEffect(() => {
    configureMetroXVibrationStrength(preferences.vibrationStrength)
  }, [preferences.vibrationStrength])

  // Quick side fade when the navigation tab changes: the incoming tab's cells
  // fade in from the side it was navigated from (next tab = from the right,
  // previous tab = from the left). CALM motion switches instantly.
  const tabFadeRef = useRef<{ previous: MetroXTab | null; animations: Animation[] }>({
    previous: null,
    animations: [],
  })
  const tabFadeDirRef = useRef<1 | -1>(1)
  tabFadeDirRef.current = browseDir
  useEffect(() => {
    const state = tabFadeRef.current
    const previous = state.previous
    state.previous = tab
    state.animations.forEach((animation) => animation.cancel())
    state.animations = []
    if (previous === null || previous === tab) return
    if (preferences.motion === 'calm') return
    const root = rootRef.current
    if (!root) return
    const offset = tabFadeDirRef.current * 30
    root
      .querySelectorAll<HTMLElement>(
        ':scope > .metrox-stage, :scope > .metrox-shelf, :scope > .metrox-home-view, :scope > .metrox-wishlist, :scope > .metrox-dashboard',
      )
      .forEach((node) => {
        const animation = node.animate(
          [
            { opacity: 0, transform: `translate3d(${offset}px, 0, 0)` },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          {
            duration: 200,
            delay: node.classList.contains('metrox-shelf') ? 30 : 0,
            easing: 'cubic-bezier(0.2, 0.7, 0.25, 1)',
            fill: 'backwards',
          },
        )
        state.animations.push(animation)
      })
  }, [tab, preferences.motion])

  const updatePreferences = (patch: Partial<MetroXPreferences>) => {
    setPreferences((current) => {
      const next = { ...current, ...patch }
      saveMetroXPreferences(next)
      return next
    })
  }

  const builtinAppGames = useMemo(() => createBuiltinWebAppGames(), [])
  const allGames = useMemo(() => [...games, ...builtinAppGames], [games, builtinAppGames])
  const items = useMemo(() => {
    if (filter === 'wishlist') return []
    const pool = filter === 'app' ? allGames : games
    const result = pool.filter((game) => {
      if (filter === 'favorites') return Boolean(game.favorite)
      return categoryForGame(game) === filter
    })
    return [...result].sort((a, b) => a.title.localeCompare(b.title))
  }, [games, allGames, filter])

  const loadWishlistPrices = (force = false) => {
    const current = wishlistItemsRef.current
    const requestId = ++wishlistRequestRef.current
    if (current.length === 0) {
      setWishlistPrices(null)
      setWishlistPriceLoading(false)
      setWishlistPriceError('')
      return
    }
    setWishlistPriceLoading(true)
    setWishlistPriceError('')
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
        if (wishlistRequestRef.current !== requestId) return
        setWishlistPrices(result)
      })
      .catch(() => {
        if (wishlistRequestRef.current !== requestId) return
        setWishlistPriceError('Could not fetch store prices right now.')
      })
      .finally(() => {
        if (wishlistRequestRef.current === requestId) setWishlistPriceLoading(false)
      })
  }

  useEffect(() => {
    if (tab !== 'wishlist') return
    if (wishlistLoadedKeyRef.current === wishlistKey) return
    wishlistLoadedKeyRef.current = wishlistKey
    loadWishlistPrices(false)
    // loadWishlistPrices reads the latest wishlist through wishlistItemsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, wishlistKey])

  useEffect(() => {
    setWishlistFocus((current) => (wishlist.length ? Math.min(current, wishlist.length - 1) : 0))
  }, [wishlist.length])

  useEffect(() => {
    if (tab !== 'wishlist') return
    const item = wishlist[wishlistFocus]
    if (!item) return
    const node = wishlistCardRefs.current.get(item.id)
    node?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: preferences.motion === 'calm' ? 'auto' : 'smooth',
    })
  }, [tab, wishlistFocus, wishlist, preferences.motion])

  // Mirrors the Metro desktop Home tab: recently played, longest played, and
  // weekly / monthly trophy counts with the latest unlocked trophies.
  const homeStats = useMemo(() => {
    const played = games.filter((game) => (game.totalPlaySeconds ?? 0) > 0)
    const longestPlayed =
      [...played].sort((a, b) => (b.totalPlaySeconds ?? 0) - (a.totalPlaySeconds ?? 0))[0] ?? null
    const recentlyPlayed =
      [...games]
        .filter((game) => Boolean(game.lastPlayed))
        .sort(
          (a, b) => new Date(b.lastPlayed ?? 0).getTime() - new Date(a.lastPlayed ?? 0).getTime(),
        )[0] ?? null

    const unlocked: { id: string; name: string; gameTitle: string; unlockedAt: string }[] = []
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

    const weekStart = startOfWeek()
    const monthStart = startOfMonth()
    const weekStartTime = weekStart.getTime()
    const monthStartTime = monthStart.getTime()
    const weekly = unlocked.filter(
      (item) => new Date(item.unlockedAt).getTime() >= weekStartTime,
    ).length
    const monthly = unlocked.filter(
      (item) => new Date(item.unlockedAt).getTime() >= monthStartTime,
    ).length
    const recent = [...unlocked]
      .sort((a, b) => new Date(b.unlockedAt).getTime() - new Date(a.unlockedAt).getTime())
      .slice(0, 6)

    return {
      recentlyPlayed,
      longestPlayed,
      weekly,
      monthly,
      recent,
      totalTrophies: unlocked.length,
      weekStartLabel: weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      monthStartLabel: monthStart.toLocaleDateString(undefined, { month: 'long' }),
      weekLatest: recent.find((item) => new Date(item.unlockedAt).getTime() >= weekStartTime),
      monthLatest: recent.find((item) => new Date(item.unlockedAt).getTime() >= monthStartTime),
    }
  }, [games])

  const homeRecentFocusIndex = homeStats.recentlyPlayed ? 0 : -1
  const homeLongestFocusIndex = homeStats.longestPlayed
    ? homeStats.recentlyPlayed
      ? 1
      : 0
    : -1
  const homeButtonCount =
    games.length === 0
      ? 2
      : (homeStats.recentlyPlayed ? 1 : 0) + (homeStats.longestPlayed ? 1 : 0)
  const homeFocusedIndex = Math.min(homeFocusIndex, Math.max(0, homeButtonCount - 1))

  useEffect(() => {
    setHomeFocusIndex((current) =>
      Math.max(0, Math.min(current, Math.max(0, homeButtonCount - 1))),
    )
  }, [homeButtonCount])

  useEffect(() => {
    // METRO is the dashboard theme and does not show the desktop HOME tab.
    if (isMetro && tab === 'home') setTab('pc')
  }, [isMetro, tab])

  useEffect(() => {
    setActiveId((current) =>
      current && items.some((game) => game.id === current) ? current : items[0]?.id ?? null,
    )
  }, [filter])

  useEffect(() => {
    setHoveredId(null)
    if (detailsTimerRef.current) {
      window.clearTimeout(detailsTimerRef.current)
      detailsTimerRef.current = null
    }
    setDetailsClosingId(null)
    setDetailsGameId(null)
    if (tab === 'home') setHomeFocusIndex(0)
  }, [tab])

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      pointerRef.current = { x: event.clientX, y: event.clientY }
      const target = event.target instanceof Element ? event.target : null
      const card = target?.closest<HTMLElement>('.metrox-card, .metrox-home-game')
      setHoveredId(card?.dataset.gameId ?? null)
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    return () => window.removeEventListener('pointermove', onPointerMove)
  }, [])

  const activeIndex = Math.max(
    0,
    items.findIndex((game) => game.id === activeId),
  )
  const active = items[activeIndex] ?? null
  const detailsGame = detailsGameId
    ? allGames.find((game) => game.id === detailsGameId) ?? null
    : null
  const detailsPageGame = detailsGame
    ? detailsGame
    : detailsClosingId
      ? allGames.find((game) => game.id === detailsClosingId) ?? null
      : null
  const activeIsRunning = Boolean(
    active &&
      runningGames.some(
        (entry) => entry.profileId === activeProfileId && entry.gameId === active.id,
      ),
  )
  const activeIsBuiltin = Boolean(active?.builtinApp)
  const detailsIsBuiltin = Boolean(detailsPageGame?.builtinApp)

  const stepGame = (direction: 1 | -1) => {
    if (tab === 'home' || tab === 'wishlist' || !items.length) return
    playMetroXSound('browse')
    setBrowseDir(direction)
    const next = (activeIndex + direction + items.length) % items.length
    setActiveId(items[next].id)
  }

  const stepFilter = (direction: 1 | -1) => {
    playMetroXSound('browse')
    setBrowseDir(direction)
    const current = tabList.findIndex((entry) => entry.key === tab)
    const next = (current + direction + tabList.length) % tabList.length
    setTab(tabList[next].key)
  }

  const selectFilter = (key: MetroXTab) => {
    if (key === tab) {
      if (detailsGame) closeDetails()
      return
    }
    playMetroXSound('browse')
    const from = tabList.findIndex((entry) => entry.key === tab)
    const to = tabList.findIndex((entry) => entry.key === key)
    setBrowseDir(to >= from ? 1 : -1)
    setTab(key)
  }

  const moveWishlistFocus = (dx: number, dy: number) => {
    if (!wishlist.length) return
    const grid = wishlistGridRef.current
    let columns = 1
    if (grid) {
      const tracks = window
        .getComputedStyle(grid)
        .gridTemplateColumns.trim()
        .split(/\s+/)
        .filter(Boolean)
      columns = Math.max(1, tracks.length)
    }
    const current = Math.max(0, Math.min(wishlistFocus, wishlist.length - 1))
    let next = current
    if (dx !== 0) {
      next = Math.max(0, Math.min(wishlist.length - 1, current + dx))
    } else if (dy !== 0) {
      const target = current + dy * columns
      if (target < 0 || target >= wishlist.length) return
      next = target
    }
    if (next === current) return
    playMetroXSound('browse')
    setWishlistFocus(next)
  }

  const openWishlistBestDeal = (item?: WishlistItem) => {
    const target = item ?? wishlist[wishlistFocus]
    if (!target) return
    const platforms = wishlistPrices?.items?.[target.id]?.platforms
    const currency = wishlistPrices?.region?.currency
    const candidates = WISHLIST_PLATFORMS.map((platform) => platforms?.[platform]).filter(
      (entry): entry is WishlistPlatformPrice =>
        Boolean(
          entry?.available &&
            typeof entry.amount === 'number' &&
            entry.url &&
            (!currency || !entry.currency || entry.currency === currency),
        ),
    )
    if (candidates.length === 0) return
    const best = candidates.reduce((lowest, entry) =>
      (entry.amount ?? Number.POSITIVE_INFINITY) < (lowest.amount ?? Number.POSITIVE_INFINITY)
        ? entry
        : lowest,
    )
    if (!best.url) return
    playMetroXSound('confirm')
    void api.openExternal(best.url)
  }

  const homeButtonsInView = () => {
    const container = rootRef.current?.querySelector<HTMLElement>('.metrox-home-view')
    if (!container) return []
    return Array.from(container.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(
      (button) => button.getClientRects().length > 0,
    )
  }

  const currentHomeButtonIndex = (buttons: HTMLButtonElement[]) => {
    const domIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (domIndex >= 0) return domIndex
    return Math.max(
      0,
      buttons.findIndex((button) => button.dataset.homeFocused === 'true'),
    )
  }

  const moveHomeFocus = (axis: 'x' | 'y', direction: 1 | -1) => {
    const buttons = homeButtonsInView()
    if (!buttons.length) return
    const activeIndex = currentHomeButtonIndex(buttons)
    const current = buttons[activeIndex]
    if (!current) return
    if (buttons.length === 1) {
      current.focus({ preventScroll: true })
      setHomeFocusIndex(0)
      return
    }
    const rect = current.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    let bestIndex = -1
    let bestScore = Number.POSITIVE_INFINITY
    buttons.forEach((button, index) => {
      if (index === activeIndex) return
      const box = button.getBoundingClientRect()
      const dx = box.left + box.width / 2 - cx
      const dy = box.top + box.height / 2 - cy
      const primary = axis === 'x' ? dx * direction : dy * direction
      if (primary <= 8) return
      const secondary = axis === 'x' ? Math.abs(dy) : Math.abs(dx)
      const score = primary + secondary * 2
      if (score < bestScore) {
        bestScore = score
        bestIndex = index
      }
    })
    if (bestIndex < 0) {
      // No button in that direction: cycle through the available buttons.
      bestIndex = (activeIndex + direction + buttons.length) % buttons.length
    }
    if (bestIndex === activeIndex) return
    playMetroXSound('browse')
    setHomeFocusIndex(bestIndex)
    buttons[bestIndex]?.focus({ preventScroll: true })
  }

  const activateHomeFocus = () => {
    const buttons = homeButtonsInView()
    if (!buttons.length) return
    const activeIndex = currentHomeButtonIndex(buttons)
    buttons[activeIndex]?.click()
  }

  // HOME's Recently Played / Longest Played cards jump straight to that game
  // in its category tab so its hero and shelf are ready to launch.
  const openHomeGame = (game: Game) => {
    playMetroXSound('confirm')
    const sorted = [...games].sort((a, b) => a.title.localeCompare(b.title))
    const from = sorted.findIndex((entry) => entry.id === activeId)
    const to = sorted.findIndex((entry) => entry.id === game.id)
    setBrowseDir(to >= from ? 1 : -1)
    setTab(categoryForGame(game))
    setActiveId(game.id)
  }

  const selectGame = (game: Game) => {
    if (game.id === active?.id) return
    playMetroXSound('browse')
    const nextIndex = items.findIndex((entry) => entry.id === game.id)
    setBrowseDir(nextIndex >= activeIndex ? 1 : -1)
    setActiveId(game.id)
  }

  const openDetails = (gameId: string) => {
    if (detailsTimerRef.current) {
      window.clearTimeout(detailsTimerRef.current)
      detailsTimerRef.current = null
    }
    stopDetailsScrollAnimation()
    setDetailsClosingId(null)
    setDetailsGameId(gameId)
    const target = allGames.find((entry) => entry.id === gameId)
    const hasAchievements = (target?.achievements?.length ?? 0) > 0
    const hasShots =
      (target?.screenshots?.filter(Boolean).length ?? 0) > 0 ||
      Boolean(target?.wideArtUrl) ||
      Boolean(target?.coverUrl)
    setDetailsRailFocus({
      achievements: 0,
      shots: 0,
      active: !hasAchievements && hasShots ? 'shots' : 'achievements',
    })
    // Reopening while the previous page is still sliding away keeps the old
    // DOM node, so always start the cells back at the top.
    window.requestAnimationFrame(() => {
      const scroller = detailsScrollRef.current
      if (scroller) scroller.scrollTop = 0
    })
  }

  // Hovering a card and pressing d-pad down (or scrolling down) reveals that
  // card's game: a non-active shelf card becomes active on the stage and the
  // details cells (stats, achievements, screens, info panels) shift up over
  // the fixed backdrop, while the shelf exits upward. The page also opens for
  // the already-active card (and for Home dashboard cards), so the gesture
  // always responds visibly.
  const revealGame = (gameId: string | null | undefined) => {
    if (!gameId) return false
    const game = allGames.find((entry) => entry.id === gameId)
    if (!game) return false
    if (tab !== 'home') {
      const shelfGame = items.find((entry) => entry.id === gameId)
      if (!shelfGame) return false
      if (shelfGame.id === active?.id) playMetroXSound('confirm')
      else selectGame(shelfGame)
    } else {
      playMetroXSound('confirm')
    }
    openDetails(game.id)
    return true
  }

  const closeDetails = () => {
    if (!detailsGameId) return
    stopDetailsScrollAnimation()
    const closingId = detailsGameId
    setDetailsGameId(null)
    if (detailsTimerRef.current) {
      window.clearTimeout(detailsTimerRef.current)
      detailsTimerRef.current = null
    }
    if (preferences.motion === 'calm') {
      // Calm motion has no slide-out; drop the page right away.
      setDetailsClosingId(null)
    } else {
      setDetailsClosingId(closingId)
      // Keep the page mounted for the slide-down, then remove it from the DOM.
      detailsTimerRef.current = window.setTimeout(() => {
        setDetailsClosingId(null)
        detailsTimerRef.current = null
      }, 480)
    }
    rootRef.current?.focus()
  }

  const dismissDetailsImmediately = () => {
    stopDetailsScrollAnimation()
    if (detailsTimerRef.current) {
      window.clearTimeout(detailsTimerRef.current)
      detailsTimerRef.current = null
    }
    setDetailsClosingId(null)
    setDetailsGameId(null)
  }

  const stopDetailsScrollAnimation = () => {
    const anim = detailsScrollAnimRef.current
    if (!anim) return
    window.cancelAnimationFrame(anim.frame)
    detailsScrollAnimRef.current = null
  }

  // Where one d-pad / Arrow down step should land: the top of each details
  // cell (SNEAK PEEKS, the GAME DETAILS grid) and the very bottom. Stops that
  // are too close together collapse so every press visibly moves to a new cell.
  const detailsScrollStops = () => {
    const scroller = detailsScrollRef.current
    if (!scroller) return []
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    if (max <= 4) return []
    // Layout offset inside the scroller (ignores the track's slide-in transform,
    // so a press during the opening animation still lands on the right cell).
    const contentOffsetTop = (element: HTMLElement) => {
      let offset = 0
      let node: HTMLElement | null = element
      while (node && node !== scroller) {
        offset += node.offsetTop
        node = node.offsetParent as HTMLElement | null
      }
      return offset
    }
    const candidates = [0]
    scroller
      .querySelectorAll<HTMLElement>('.metrox-details-shots, .metrox-details-grid')
      .forEach((cell) => {
        // Leave a little breathing room above the cell that lands at the top.
        candidates.push(Math.max(0, Math.min(max, contentOffsetTop(cell) - 16)))
      })
    candidates.push(max)
    const maxStop = Math.round(max)
    const stops: number[] = [0]
    const sortedStops = [...new Set(candidates.map((stop) => Math.round(stop)))].sort(
      (a, b) => a - b,
    )
    sortedStops.forEach((stop) => {
      if (stop <= 4) return
      const previous = stops[stops.length - 1]
      if (stop - previous > 64) stops.push(stop)
      else if (stop === maxStop) {
        // Keep the bottom reachable even on a page barely taller than the view.
        if (previous === 0) stops.push(stop)
        else stops[stops.length - 1] = stop
      }
    })
    return stops
  }

  // Long, soft ease-in-out glide: the cells pick up gently, carry speed through
  // the middle and settle without a hard stop. The duration follows the
  // distance so short hops stay light while a full-cell trip still feels calm.
  // Calling it again mid-flight (another d-pad tap) glides on from the current
  // scroll position toward the new stop instead of restarting abruptly.
  const glideDetailsScroll = (target: number) => {
    const scroller = detailsScrollRef.current
    if (!scroller) return
    stopDetailsScrollAnimation()
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const to = Math.max(0, Math.min(max, Math.round(target)))
    const from = scroller.scrollTop
    const distance = to - from
    if (Math.abs(distance) < 1) return
    if (preferences.motion === 'calm') {
      scroller.scrollTop = to
      return
    }
    // Duration follows the distance: a full-cell trip takes about 0.46 s and a
    // short mid-flight retarget about 0.35 s, keeping pace with MetroX's other
    // transitions while still easing softly into the stop.
    const duration = Math.max(280, Math.min(560, 220 + Math.abs(distance) * 0.42))
    const startedAt = window.performance.now()
    const anim = { frame: 0, to }
    detailsScrollAnimRef.current = anim
    const step = (now: number) => {
      if (detailsScrollAnimRef.current !== anim) return
      const progress = Math.min(1, Math.max(0, (now - startedAt) / duration))
      // Smoothstep: eases out of the start, carries through the middle and
      // decelerates gently into the stop without whipping between the two.
      const eased = progress * progress * (3 - 2 * progress)
      scroller.scrollTop = from + distance * eased
      if (progress < 1) anim.frame = window.requestAnimationFrame(step)
      else detailsScrollAnimRef.current = null
    }
    anim.frame = window.requestAnimationFrame(step)
  }

  // One d-pad / arrow step through the details cells, landing on the next cell
  // stop. Returns false when the page is already at the top (so up can return
  // to the game shelf) or has nowhere further to scroll.
  const scrollDetailsBy = (direction: 1 | -1) => {
    const scroller = detailsScrollRef.current
    if (!scroller) return false
    const stops = detailsScrollStops()
    if (stops.length < 2) return false
    // While a glide is in flight, base the next step on its destination so
    // tapping down twice in a row advances two cells.
    const reference = detailsScrollAnimRef.current
      ? detailsScrollAnimRef.current.to
      : scroller.scrollTop
    let target: number | null = null
    if (direction === 1) {
      target = stops.find((stop) => stop > reference + 6) ?? null
    } else {
      for (let index = stops.length - 1; index >= 0; index -= 1) {
        if (stops[index] < reference - 6) {
          target = stops[index]
          break
        }
      }
    }
    if (target == null) return false
    glideDetailsScroll(target)
    return true
  }

  // Hovering a card and pressing d-pad down (or scrolling down) reveals that
  // card's game in the stage details. On GAME SHELF and FAVORITES, a d-pad
  // press with no card under the pointer applies to the hovered or selected
  // shelf game so it always responds there.
  const openGameDetailsFromHover = () => {
    const root = rootRef.current
    const domHovered = root?.querySelector<HTMLElement>(
      '.metrox-card:hover, .metrox-home-game:hover',
    )?.dataset.gameId
    let hovered = domHovered ?? null
    if (!hovered && pointerRef.current) {
      const under = document.elementFromPoint(pointerRef.current.x, pointerRef.current.y)
      hovered =
        under?.closest<HTMLElement>('.metrox-card, .metrox-home-game')?.dataset.gameId ?? null
    }
    if (hovered) return hovered
    if (hoveredId) return hoveredId
    if (tab === 'home') {
      return (
        root?.querySelector<HTMLElement>('.metrox-home-game[data-game-id]')?.dataset.gameId ??
        active?.id ??
        null
      )
    }
    return active?.id ?? null
  }

  // METRO plays a brief "tile lift" when a game is launched. The state is
  // cleared shortly after so a failed launch or a cancelled dialog settles back.
  const triggerLaunch = () => {
    if (preferences.metroxTheme !== 'metro' || preferences.motion === 'calm') return
    setLaunching(true)
    if (launchTimerRef.current) window.clearTimeout(launchTimerRef.current)
    launchTimerRef.current = window.setTimeout(() => setLaunching(false), 720)
  }

  const setLaunchStage = (phase: LaunchPhase) => {
    launchPhaseRef.current = phase
    setLaunchPhase(phase)
  }

  // The main process fades this fullscreen cover directly into the game that
  // just took focus, then minimizes Metro. Never drop the cover on a timer:
  // doing that before the game appears would expose the desktop.
  const beginLeavingMetroX = (flow: number) => {
    if (launchFlowRef.current !== flow || launchPhaseRef.current !== 'waiting') return
    setLaunchStage('leaving')
    void Promise.resolve(onGameHandoff(launchGameIdRef.current)).finally(() => {
      if (launchFlowRef.current !== flow) return
      // MetroX stays mounted in the background while the game runs. Clear the
      // launch splash/phase once the fade handoff has settled so the same UI
      // is ready when the main process restores it after the game closes.
      launchGameIdRef.current = null
      setLaunchGameId(null)
      setLaunchStage('idle')
    })
  }

  const startLaunch = async (game: Game) => {
    if (launchPhaseRef.current !== 'idle') return
    setSidebarOpen(false)
    setSidebarFocus(0)
    const flow = ++launchFlowRef.current
    launchGameIdRef.current = game.id
    setLaunchGameId(game.id)
    setLaunchStage('pending')
    playMetroXSound('confirm')
    triggerLaunch()
    let result: LaunchResult
    try {
      result = await onLaunch(game)
    } catch {
      result = { ok: false, error: 'Could not launch this game.' }
    }
    if (launchFlowRef.current !== flow) return
    if (!result || !result.ok) {
      launchGameIdRef.current = null
      setLaunchGameId(null)
      setLaunchStage('idle')
      return
    }
    setLaunchStage('waiting')
    // Hold the fullscreen cover art until the game window takes focus. Some
    // games take several seconds to show their first window; the previous
    // short patience timeout handed off early and exposed the desktop.
    if (!document.hasFocus()) beginLeavingMetroX(flow)
  }

  useEffect(() => {
    if (launchPhase !== 'waiting') return
    const flow = launchFlowRef.current
    const onBlur = () => beginLeavingMetroX(flow)
    window.addEventListener('blur', onBlur)
    // Renderer blur catches normal game window activation. A native foreground
    // watcher is a second path for games whose first window does not reliably
    // deliver a blur event to the Electron window.
    const unsubscribe = api.onGameWindowFocused((payload) => {
      if (!payload || !launchGameId || payload.gameId === launchGameId) {
        beginLeavingMetroX(flow)
      }
    })
    if (launchGameId) {
      void api.window.watchGameFocus(activeProfileId, launchGameId).catch(() => undefined)
    }
    return () => {
      window.removeEventListener('blur', onBlur)
      unsubscribe()
      void api.window.stopGameFocusWatch().catch(() => undefined)
    }
    // The listener only lives while waiting; beginLeavingMetroX reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchPhase, launchGameId, activeProfileId])

  const activate = () => {
    if (launchPhaseRef.current !== 'idle') return
    if (tab === 'home' || tab === 'wishlist') return
    if (!active) {
      playMetroXSound('confirm')
      // ReComps are added from the Metro library, so the empty ReComps tab
      // points back there instead of opening the ReComp catalog.
      if (tab === 'recomp') exitMetroX()
      else if (isGameCategoryTab(tab)) onAddGame(tab)
      else setTab('pc')
      return
    }
    if (activeIsRunning) {
      playMetroXSound('confirm')
      onStop(active)
    } else {
      void startLaunch(active)
    }
  }

  const launchOrStop = (game: Game) => {
    if (launchPhaseRef.current !== 'idle') return
    if (runningGames.some((entry) => entry.profileId === activeProfileId && entry.gameId === game.id)) {
      playMetroXSound('confirm')
      onStop(game)
    } else {
      void startLaunch(game)
    }
  }

  const toggleFavorite = (game: Game) => {
    if (game.builtinApp) return
    playMetroXSound('accent')
    onToggleFavorite(game)
  }

  const openLibrary = (game: Game) => {
    if (game.builtinApp) return
    playMetroXSound('confirm')
    onOpenLibrary(game)
  }

  const exitMetroX = () => {
    playMetroXSound('back')
    onExit()
  }

  const openSettings = () => {
    setSidebarOpen(false)
    setSidebarFocus(0)
    dismissDetailsImmediately()
    playMetroXSound('confirm')
    setSettingsOpen(true)
  }

  const closeSettings = () => {
    setSettingsOpen(false)
    rootRef.current?.focus()
  }

  const openSidebar = () => {
    setSidebarFocus(0)
    setSidebarOpen(true)
    playMetroXSound('confirm')
  }

  const closeSidebar = () => {
    setSidebarOpen(false)
    setSidebarFocus(0)
    rootRef.current?.focus()
  }

  const moveSidebarFocus = (direction: 1 | -1) => {
    setSidebarFocus((current) => {
      const count = SIDEBAR_ITEMS.length
      return (current + direction + count) % count
    })
    playMetroXSound('browse')
  }

  const activateSidebarItem = (itemId: SidebarItemId) => {
    setSidebarOpen(false)
    setSidebarFocus(0)
    if (itemId === 'settings') openSettings()
    else if (itemId === 'exit') exitMetroX()
  }

  // Pops the matching hint badge like an Xbox 360 button prompt when its input
  // is pressed. Skipped in calm motion so the HUD stays still.
  const pulseHint = (action: string) => {
    const root = rootRef.current
    if (!root || root.dataset.motion === 'calm') return
    if (root.dataset.metroxTheme === 'metro' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    root
      .querySelectorAll<HTMLElement>(`.metrox-hint kbd[data-action="${action}"]`)
      .forEach((node) => {
        node.animate(
          [
            { transform: 'scale(1)', filter: 'brightness(1)' },
            { transform: 'scale(1.34)', filter: 'brightness(1.35)', offset: 0.38 },
            { transform: 'scale(1)', filter: 'brightness(1)' },
          ],
          { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
        )
      })
  }

  useEffect(() => {
    if (!detailsGameId) return
    const rail = detailsRailFocus.active === 'shots' ? shotRailRef.current : achRailRef.current
    if (!rail) return
    const index =
      detailsRailFocus.active === 'shots' ? detailsRailFocus.shots : detailsRailFocus.achievements
    const card = rail.children[index] as HTMLElement | undefined
    if (!card) return
    const railRect = rail.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    const centered =
      rail.scrollLeft + (cardRect.left - railRect.left) - (rail.clientWidth - cardRect.width) / 2
    const max = Math.max(0, rail.scrollWidth - rail.clientWidth)
    rail.scrollTo({
      left: Math.max(0, Math.min(max, centered)),
      behavior: preferences.motion === 'calm' ? 'auto' : 'smooth',
    })
  }, [detailsGameId, detailsRailFocus, preferences.motion])

  // Which horizontal details rail is currently in view: the achievements rail
  // at the top, or the sneak peeks rail once the page is scrolled down to it.
  const pickDetailsRail = (): MetroXDetailsRail | null => {
    const scroller = detailsScrollRef.current
    const achRail = achRailRef.current
    const shotRail = shotRailRef.current
    if (!achRail && !shotRail) return null
    // An empty rail (for example a game with no achievements yet) is not a
    // navigable rail; the portrait-cover fallback counts as a shots card.
    const hasAchievements = Boolean(achRail && achRail.children.length > 0)
    const hasShots = Boolean(shotRail && shotRail.children.length > 0)
    if (!hasAchievements && !hasShots) return null
    if (!hasAchievements || !achRail) return 'shots'
    if (!hasShots || !shotRail) return 'achievements'
    if (!scroller) return 'achievements'
    const view = scroller.getBoundingClientRect()
    const visibleShare = (rail: HTMLElement) => {
      const rect = rail.getBoundingClientRect()
      if (rect.height <= 0) return 0
      const overlap = Math.max(
        0,
        Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top),
      )
      return overlap / rect.height
    }
    return visibleShare(shotRail) > visibleShare(achRail) + 0.05 ? 'shots' : 'achievements'
  }

  // Keep the focused rail in sync with vertical scrolling so moving down to
  // SNEAK PEEKS highlights its first screenshot, and scrolling back up
  // highlights the achievements rail again.
  useEffect(() => {
    const scroller = detailsScrollRef.current
    if (!scroller || !detailsGameId) return
    let frame = 0
    const syncRail = () => {
      frame = 0
      const railKind = pickDetailsRail()
      if (!railKind) return
      setDetailsRailFocus((current) =>
        current.active === railKind ? current : { ...current, active: railKind },
      )
    }
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(syncRail)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [detailsGameId, detailsRailFocus.achievements, detailsRailFocus.shots])

  // Drop an in-flight details glide if MetroX closes / unmounts.
  useEffect(() => () => stopDetailsScrollAnimation(), [])

  // D-pad / left stick left and right (and keyboard Left / Right) cycle the
  // focused card in the visible rail, wrapping around at either end.
  const cycleDetailsRail = (direction: 1 | -1) => {
    const railKind = pickDetailsRail()
    if (!railKind) return false
    const rail = railKind === 'achievements' ? achRailRef.current : shotRailRef.current
    const count = rail?.children.length ?? 0
    if (count <= 0) return false
    playMetroXSound('browse')
    setDetailsRailFocus((current) => {
      const next = (current[railKind] + direction + count) % count
      return railKind === 'achievements'
        ? { ...current, active: 'achievements', achievements: next }
        : { ...current, active: 'shots', shots: next }
    })
    return true
  }

  // X / Square on the focused sneak peek (or the 16:9 widescreen variant entry)
  // makes it this game's MetroX backdrop.
  const setDetailsBackground = (index: MetroXGameBackground) => {
    if (!detailsGame) return false
    if (index === 'wide') {
      if (!detailsGame.wideArtUrl && !detailsGame.coverUrl) return false
    } else {
      const shot = detailsGame.screenshots?.[index]
      if (!shot) return false
    }
    playMetroXSound('accent')
    if (preferences.gameBackgrounds[detailsGame.id] !== index) {
      updatePreferences({
        gameBackgrounds: { ...preferences.gameBackgrounds, [detailsGame.id]: index },
      })
    }
    return true
  }

  // Rail indices past the displayed sneak peeks select the game's 16:9
  // widescreen variant (or the portrait cover fallback) instead of a screenshot.
  const selectionForRailIndex = (index: number): MetroXGameBackground =>
    index >= Math.min(detailsShots.length, 3) ? 'wide' : index

  const controller = useMetroXGamepad((action) => {
    // Controller Menu / Start / Options opens or closes the left sidebar.
    // While the sidebar is open it owns the d-pad and face buttons so it can
    // be navigated without leaking actions into the shelf, details or settings.
    if (action.type === 'menu') {
      if (settingsOpen) return
      if (sidebarOpen) closeSidebar()
      else openSidebar()
      return
    }
    if (sidebarOpen) {
      if (action.type === 'filter' || action.type === 'browse') {
        moveSidebarFocus(action.direction)
      } else if (action.type === 'activate') {
        activateSidebarItem(SIDEBAR_ITEMS[sidebarFocus]?.id ?? 'settings')
      } else if (action.type === 'exit') {
        closeSidebar()
      }
      return
    }
    if (detailsGame || detailsClosingId) {
      // The details page is a read-only cells view: d-pad / left stick up
      // flashes back out (scrolling the cells up first if they are scrolled,
      // otherwise returning to the game shelf), down scrolls further, left and
      // right cycle the achievement / sneak peek rails, X / Square sets the
      // focused sneak peek as the game's background, and B / Circle closes it.
      // Every other action is swallowed so it cannot leak into the shelf or
      // exit MetroX.
      if (detailsGame && action.type === 'exit') {
        pulseHint('back')
        closeDetails()
      } else if (detailsGame && action.type === 'browse') {
        cycleDetailsRail(action.direction)
      } else if (detailsGame && action.type === 'favorite') {
        if (pickDetailsRail() === 'shots') {
          setDetailsBackground(selectionForRailIndex(detailsRailFocus.shots))
        }
      } else if (detailsGame && action.type === 'metroInput') {
        if (detailsPageGame && !detailsPageGame.builtinApp) onToggleMetroInput(detailsPageGame)
      } else if (detailsGame && action.type === 'filter') {
        if (action.direction === -1) {
          if (!scrollDetailsBy(-1)) closeDetails()
        } else {
          scrollDetailsBy(1)
        }
      }
      return
    }
    if (tab === 'wishlist' && !settingsOpen) {
      if (action.type === 'browse') {
        pulseHint('browse')
        moveWishlistFocus(action.direction, 0)
        return
      }
      if (action.type === 'filter') {
        pulseHint('filter')
        moveWishlistFocus(0, action.direction)
        return
      }
      if (action.type === 'activate') {
        pulseHint('confirm')
        openWishlistBestDeal()
        return
      }
      if (action.type === 'favorite') {
        // X / Square refreshes store prices on the Wishlist tab.
        pulseHint('favorite')
        loadWishlistPrices(true)
        return
      }
      if (action.type === 'section') {
        pulseHint('filter')
        stepFilter(action.direction)
        return
      }
      if (action.type === 'metroInput') return
    }
    if (tab === 'home' && !settingsOpen) {
      if (action.type === 'browse') {
        pulseHint('browse')
        moveHomeFocus('x', action.direction)
        return
      }
      if (action.type === 'filter') {
        pulseHint('filter')
        moveHomeFocus('y', action.direction)
        return
      }
      if (action.type === 'activate') {
        pulseHint('confirm')
        activateHomeFocus()
        return
      }
      if (action.type === 'section') {
        pulseHint('filter')
        stepFilter(action.direction)
        return
      }
      if (action.type === 'favorite' || action.type === 'metroInput' || action.type === 'exit') return
    }
    // D-pad / left stick up and down reveal details on the library tabs
    // (FAVORITES, PC GAMES, ReComps, APPS); on HOME they drive home buttons.
    const filterDetailsEnabled = tab !== 'home' && tab !== 'wishlist'
    if (!settingsOpen && action.type !== 'exit') {
      pulseHint(
        action.type === 'activate'
          ? 'confirm'
          : action.type === 'filter' || action.type === 'section'
            ? 'filter'
            : action.type,
      )
    }
    if (settingsOpen) {
      if (action.type === 'browse') {
        settingsRef.current?.handleCommand({ type: 'adjust', direction: action.direction })
      } else if (action.type === 'filter') {
        settingsRef.current?.handleCommand({ type: 'move', direction: action.direction })
      } else if (action.type === 'section') {
        settingsRef.current?.handleCommand({ type: 'section', direction: action.direction })
      } else if (action.type === 'activate') {
        settingsRef.current?.handleCommand({ type: 'activate' })
      } else if (action.type === 'exit') {
        settingsRef.current?.handleCommand({ type: 'back' })
      }
      return
    }
    if (action.type === 'browse') stepGame(action.direction)
    // With a controller connected, the top filter bar is bumper-only (LB / RB).
    // D-pad / left stick up and down only reveal the hovered game in details
    // on the library tabs (FAVORITES, PC GAMES, ReComps, APPS).
    else if (action.type === 'section') stepFilter(action.direction)
    else if (action.type === 'filter') {
      // D-pad / left stick down reveals the card under the mouse pointer on
      // the library tabs only.
      if (action.direction === 1 && filterDetailsEnabled) {
        revealGame(openGameDetailsFromHover())
      }
    } else if (action.type === 'activate') activate()
    else if (action.type === 'favorite') {
      if (active) toggleFavorite(active)
    } else if (action.type === 'metroInput') {
      if (tab !== 'home' && tab !== 'wishlist' && active && !active.builtinApp) {
        onToggleMetroInput(active)
      }
    } else if (action.type === 'settings') {
      openSettings()
    }
    // Controller B / Circle does not exit MetroX from the main screens; the
    // only controller exit is MENU -> EXIT METROX in the sidebar.
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClock(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))
    }, 20000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!active) return
    const row = rowRef.current
    const node = cardRefs.current.get(active.id)
    if (!row || !node) return
    // Scroll only the shelf row. scrollIntoView also scrolls overflow-hidden
    // ancestors that contain off-screen ambient art, which shifted the whole
    // overlay on the last shelf cards.
    const rowRect = row.getBoundingClientRect()
    const cardRect = node.getBoundingClientRect()
    const centered =
      row.scrollLeft + (cardRect.left - rowRect.left) - (row.clientWidth - cardRect.width) / 2
    const max = Math.max(0, row.scrollWidth - row.clientWidth)
    row.scrollTo({
      left: Math.max(0, Math.min(max, centered)),
      behavior: preferences.motion === 'calm' ? 'auto' : 'smooth',
    })
  }, [active?.id, preferences.motion])

  useEffect(() => {
    if (!detailsPageGame && !active) {
      setGameVersion(null)
      return
    }
    const path = (detailsPageGame ?? active)?.executablePath?.trim() ?? ''
    if (!path) {
      setGameVersion(null)
      return
    }
    if (versionCache.has(path)) {
      setGameVersion({ path, value: versionCache.get(path) ?? null, loading: false })
      return
    }
    let cancelled = false
    setGameVersion({ path, value: null, loading: true })
    api
      .getGameVersion(path)
      .then((value) => {
        versionCache.set(path, value)
        if (!cancelled) setGameVersion({ path, value, loading: false })
      })
      .catch(() => {
        versionCache.set(path, null)
        if (!cancelled) setGameVersion({ path, value: null, loading: false })
      })
    return () => {
      cancelled = true
    }
  }, [active?.executablePath, detailsPageGame?.executablePath])

  useEffect(() => {
    const infoGame = detailsGame ?? active
    if (!infoGame) return
    if (
      (infoGame.description || infoGame.genres?.length || infoGame.screenshots?.length) &&
      (!infoGame.steamAppId || (infoGame.artVersion ?? 0) >= 3)
    )
      return
    onRequestInfo(infoGame)
    // Only ask once per focused game; the library update flows back in as props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, detailsGame?.id])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || settingsOpen) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return
      if (sidebarOpen) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeSidebar()
        } else if (
          event.key === 'ArrowUp' ||
          event.key === 'ArrowDown' ||
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight'
        ) {
          event.preventDefault()
          moveSidebarFocus(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          activateSidebarItem(SIDEBAR_ITEMS[sidebarFocus]?.id ?? 'settings')
        }
        return
      }
      if (detailsGame || detailsClosingId) {
        // The details page is a read-only peek; up returns to the game shelf,
        // down scrolls the cells, and Escape / Enter / Space close it. While
        // it slides away, keys are swallowed so they cannot exit MetroX.
        if (detailsGame && event.key === 'Escape') {
          event.preventDefault()
          pulseHint('back')
          closeDetails()
        } else if (detailsGame && event.key === 'ArrowUp') {
          event.preventDefault()
          if (!scrollDetailsBy(-1)) closeDetails()
        } else if (detailsGame && event.key === 'ArrowDown') {
          event.preventDefault()
          scrollDetailsBy(1)
        } else if (detailsGame && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault()
          cycleDetailsRail(event.key === 'ArrowRight' ? 1 : -1)
        } else if (detailsGame && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          closeDetails()
        }
        return
      }
      if (event.key === 'Escape') {
        // Escape opens the Menu sidebar; MetroX itself only exits through
        // MENU → EXIT METROX (or functional handoffs like adding a game).
        event.preventDefault()
        openSidebar()
        return
      }
      if (tab === 'wishlist') {
        if (
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight' ||
          event.key === 'ArrowUp' ||
          event.key === 'ArrowDown'
        ) {
          event.preventDefault()
          const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
          const dy = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
          pulseHint(dx ? 'browse' : 'filter')
          moveWishlistFocus(dx, dy)
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          if (target?.closest('.metrox-wishlist-card button')) return
          event.preventDefault()
          pulseHint('confirm')
          openWishlistBestDeal()
          return
        }
        if (event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault()
          pulseHint('favorite')
          loadWishlistPrices(true)
        }
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        if (tab === 'home') return
        event.preventDefault()
        pulseHint('browse')
        stepGame(event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        // A connected controller drives the filter bar with its bumpers only.
        if (controller) return
        event.preventDefault()
        pulseHint('filter')
        stepFilter(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (event.key === 'Enter') {
        if (
          target?.closest(
            '.metrox-tabs, .metrox-channels, .metrox-home, .metrox-settings, .metrox-home-view',
          )
        )
          return
        if (tab === 'home') return
        event.preventDefault()
        pulseHint('confirm')
        activate()
        return
      }
      if (event.key.toLowerCase() === 'f' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (tab === 'home' || !active) return
        event.preventDefault()
        pulseHint('favorite')
        toggleFavorite(active)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [items, activeIndex, filter, tab, active, activeIsRunning, controller, onExit, onLaunch, onStop, onToggleFavorite, onOpenLibrary, onAddGame, settingsOpen, sidebarOpen, sidebarFocus, detailsGame, detailsClosingId, wishlist, wishlistFocus, wishlistPrices])

  // Scrolling down while the pointer rests on a game card (shelf or Home)
  // reveals that game's details. Registered natively (passive: false) so the
  // wheel does not also scroll the shelf while the details open.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onWheel = (event: WheelEvent) => {
      if (settingsOpen || sidebarOpen || detailsClosingId || event.ctrlKey) return
      if (detailsGame) {
        // A manual wheel scroll takes over from any in-flight d-pad glide.
        stopDetailsScrollAnimation()
        // Native wheel scrolling walks the details cells; wheeling up at the
        // very top returns to the game shelf, mirroring d-pad up.
        const scroller = detailsScrollRef.current
        if (
          event.deltaY < 0 &&
          scroller &&
          scroller.scrollTop <= 2 &&
          event.target instanceof Element &&
          event.target.closest('.metrox-details-scroll')
        ) {
          closeDetails()
          event.preventDefault()
        }
        return
      }
      if (event.deltaY <= 0) return
      const target = event.target instanceof Element ? event.target : null
      const card =
        target?.closest<HTMLElement>('.metrox-card, .metrox-home-game') ??
        document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('.metrox-card, .metrox-home-game') ??
        null
      if (!card || !revealGame(card.dataset.gameId)) return
      event.preventDefault()
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  })

  const unlockedCount = active
    ? active.achievements.filter((achievement) => achievement.unlockedAt).length
    : 0
  const achievementTotal = active?.achievements.length ?? 0
  const description = active?.description?.trim()
  const genres = active?.genres?.filter(Boolean) ?? []
  // Show unlocked achievements first in MetroX details, keeping their list order
  // inside the unlocked and locked groups.
  const detailsAchievements = [...(detailsPageGame?.achievements ?? [])].sort(
    (a, b) => Number(Boolean(b.unlockedAt)) - Number(Boolean(a.unlockedAt)),
  )
  const detailsUnlocked = detailsAchievements.filter((achievement) => achievement.unlockedAt).length
  const detailsTotal = detailsAchievements.length
  const detailsPercent = detailsTotal ? Math.round((detailsUnlocked / detailsTotal) * 100) : 0
  const detailsDescription = detailsPageGame?.description?.trim()
  const detailsGenres = detailsPageGame?.genres?.filter(Boolean) ?? []
  const detailsShots = detailsPageGame?.screenshots?.filter(Boolean) ?? []
  const detailsBackgroundIndex = detailsPageGame
    ? preferences.gameBackgrounds[detailsPageGame.id]
    : undefined
  const detailsBackground = detailsPageGame
    ? resolveBackground(detailsPageGame, detailsBackgroundIndex)
    : null
  const detailsBackgroundIsPortrait = detailsBackground?.kind === 'portrait'
  const detailsSourceLabel =
    detailsPageGame?.achievementSource === 'metro' ||
    detailsPageGame?.achievementSource === 'recompachievements'
      ? 'METRO ACHIEVEMENTS'
      : detailsPageGame?.achievementSource === 'retroachievements'
        ? 'RETROACHIEVEMENTS'
        : detailsPageGame?.achievementSource === 'emulator'
          ? 'LOCAL EMULATOR'
          : detailsPageGame?.achievementSource === 'steam'
            ? 'STEAM'
            : detailsPageGame?.achievementSource === 'schema'
              ? ''
              : null
  const detailsRunning = Boolean(
    detailsPageGame &&
      runningGames.some(
        (entry) => entry.profileId === activeProfileId && entry.gameId === detailsPageGame.id,
      ),
  )
  const detailsExecutable = detailsPageGame?.executablePath?.trim() ?? ''
  const detailsVersion = !detailsPageGame
    ? ''
    : !detailsExecutable
      ? 'Version unknown'
      : gameVersion?.path === detailsExecutable
        ? gameVersion.loading
          ? 'Version detecting…'
          : gameVersion.value
            ? `v${gameVersion.value}`
            : 'Version unknown'
        : versionCache.has(detailsExecutable)
          ? versionCache.get(detailsExecutable)
            ? `v${versionCache.get(detailsExecutable)}`
            : 'Version unknown'
          : 'Version detecting…'
  // HOME always shows the recently played game as its fullscreen backdrop,
  // while the library tabs follow the selected shelf game. Every game defaults
  // to its cover art (the 16:9 variant, or portrait cover); a sneak peek
  // picked with X / Square in details overrides that default for that game.
  const backgroundGame =
    tab === 'home' ? homeStats.recentlyPlayed ?? active ?? items[0] ?? null : active ?? null
  const backgroundIndex = backgroundGame
    ? preferences.gameBackgrounds[backgroundGame.id]
    : undefined
  const backgroundResolved = backgroundGame
    ? resolveBackground(backgroundGame, backgroundIndex)
    : null
  const backgroundPortrait = backgroundResolved?.kind === 'portrait'
  const backgroundHasArt =
    backgroundResolved?.kind === 'screenshot' || backgroundResolved?.kind === 'wide'
  const ambientImage = backgroundResolved?.url ?? ''
  const activeInputEnabled = active ? isMetroInputEnabledForGame(inputConfig, active) : false
  const detailsInputEnabled = detailsPageGame
    ? isMetroInputEnabledForGame(inputConfig, detailsPageGame)
    : false
  // Fullscreen launch splash: while a game is starting, its own title card
  // (portrait cover over a blurred fill, or its first screenshot / title for
  // games without a cover) fills the whole screen until the game takes over.
  const launchSplashGame =
    launchPhase !== 'idle'
      ? allGames.find((game) => game.id === launchGameId) ?? active ?? null
      : null
  const launchSplashWide = launchSplashGame?.wideArtUrl ?? ''
  const launchSplashCover = launchSplashWide ? '' : launchSplashGame?.coverUrl ?? ''
  const launchSplashShot = launchSplashWide || launchSplashCover ? '' : launchSplashGame?.screenshots?.[0] ?? ''
  const launchSplashImage = launchSplashWide || launchSplashCover || launchSplashShot
  const launchSplashHue = launchSplashGame ? hueFor(launchSplashGame.title) : 210
  // Long titles would otherwise wrap into four oversized lines and crowd the
  // shelf at common window sizes.
  const longTitle = (active?.title.length ?? 0) > 30
  const accentDef = metroXAccentDefinition(preferences.accent)
  const rootStyle = {
    '--metrox-accent': accentDef.color,
    '--metrox-accent-bright': accentDef.bright,
  } as CSSProperties

  // METRO rebuilds the home screen as the Xbox 360 dashboard: a lowercase text
  // nav row, a profile block, peeking hub tiles, two green hub tiles, a spotlight
  // art tile, a two-tile game column, and a bottom-left controller hint line.
  const filterTabs = (
    <div className="metrox-tabs-wrap">
      {controller && (
        <ControllerGlyph
          kind={controller.kind}
          button="bumperLeft"
          className="metrox-tab-bumper"
        />
      )}
      <nav className="metrox-tabs" aria-label="MetroX tabs">
        {VISIBLE_TABS.map((entry) => (
          <button
            key={entry.key}
            className={`metrox-tab ${tab === entry.key ? 'active' : ''}`}
            data-filter={entry.key}
            aria-pressed={tab === entry.key}
            onClick={() => selectFilter(entry.key)}
          >
            {entry.label}
          </button>
        ))}
      </nav>
      {controller && (
        <ControllerGlyph
          kind={controller.kind}
          button="bumperRight"
          className="metrox-tab-bumper"
        />
      )}
    </div>
  )
  const carouselGames =
    items.length > 1 && active
      ? [1, 2]
          .map((offset) => items[(activeIndex + offset) % items.length])
          .filter(
            (game, index, list) =>
              game.id !== active.id && list.findIndex((entry) => entry.id === game.id) === index,
          )
      : []

  const heroBlock = active ? (
    <div className={`metrox-hero${longTitle ? ' is-long-title' : ''}`} key={active.id}>
      {isMetro && (
        <div
          className="metrox-spotlight-art"
          style={artStyle(active, true, preferences.gameBackgrounds[active.id])}
          aria-hidden="true"
        />
      )}
      <div className="metrox-copy">
        <div className="metrox-eyebrow">
          {activeIsRunning ? 'Running now' : 'Ready to play'}
        </div>
        <h1 className="metrox-title">{active.title}</h1>

        {preferences.showMeta && (
          <div className="metrox-meta">
            {activeIsBuiltin ? (
              <>
                <span>MetroX App</span>
                <span>Opens in a browser app window</span>
              </>
            ) : (
              <>
                <span>
                  {gameVersion?.loading
                    ? 'Version detecting…'
                    : gameVersion?.value
                      ? `v${gameVersion.value}`
                      : 'Version unknown'}
                </span>
                <span>{formatPlayTime(active.totalPlaySeconds)} played</span>
                <span>Last played {formatDate(active.lastPlayed)}</span>
                {achievementTotal > 0 && (
                  <span>
                    {unlockedCount}/{achievementTotal} trophies
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {preferences.showDescription &&
          (description ? (
            <p className="metrox-desc">{description}</p>
          ) : (
            <p className="metrox-desc is-empty">
              {active.genres?.length
                ? 'No description saved for this game yet.'
                : 'Collecting artwork and details for this game…'}
            </p>
          ))}

        {preferences.showGenres && genres.length > 0 && (
          <div className="metrox-genres">
            {genres.slice(0, 4).map((genre) => (
              <span key={genre} className="metrox-genre">
                {genre}
              </span>
            ))}
          </div>
        )}

        <div className="metrox-actions">
          {activeIsRunning ? (
            <button className="metrox-play stop" onClick={activate}>
              <span className="metrox-play-glyph">■</span>
              {isMetro ? 'stop' : 'STOP'}
            </button>
          ) : (
            <button
              className="metrox-play"
              onClick={activate}
              disabled={launchPhase !== 'idle'}
              aria-busy={launchPhase !== 'idle'}
            >
              <span className="metrox-play-glyph">▶</span>
              {isMetro ? 'play' : 'PLAY'}
            </button>
          )}
          {!activeIsBuiltin && (
            <>
              <span className="metrox-favorite-wrap">
                <button
                  className={`metrox-icon-btn star ${active.favorite ? 'active' : ''}`}
                  onClick={() => toggleFavorite(active)}
                  title={active.favorite ? 'Remove from favorites' : 'Add to favorites'}
                  aria-label={active.favorite ? 'Remove from favorites' : 'Add to favorites'}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="19"
                    height="19"
                    fill={active.favorite ? 'currentColor' : 'none'}
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3.2l2.72 5.5 6.08.89-4.4 4.28 1.04 6.05L12 17l-5.44 2.92 1.04-6.05-4.4-4.28 6.08-.89L12 3.2Z" />
                  </svg>
                </button>
                {controller && (
                  <ControllerGlyph
                    kind={controller.kind}
                    button="favorite"
                    className="metrox-favorite-hint"
                  />
                )}
              </span>
              <span className="metrox-metro-input-wrap">
                <button
                  className={`metrox-input-toggle ${activeInputEnabled ? 'is-on' : ''}`}
                  onClick={() => onToggleMetroInput(active)}
                  disabled={!inputConfig?.enabled}
                  aria-pressed={activeInputEnabled}
                  aria-label={`Metro Input ${activeInputEnabled ? 'on' : 'off'} for ${active.title}`}
                  title={
                    !inputConfig?.enabled
                      ? 'Metro Input is turned off in Metro Settings'
                      : activeInputEnabled
                        ? `Disable Metro Input for ${active.title}`
                        : `Enable Metro Input for ${active.title}`
                  }
                >
                  <GamepadIcon size={22} />
                  <span className="input-toggle-state" aria-hidden="true" />
                </button>
                {controller && (
                  <ControllerGlyph
                    kind={controller.kind}
                    button="metroInput"
                    className="metrox-input-hint"
                  />
                )}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  ) : null

  const wishlistRegion = wishlistPrices?.region
  const wishlistPriceSummary =
    wishlist.length === 0
      ? 'Games on your Metro wishlist appear here with Steam, Epic Games, and GOG prices.'
      : wishlistRegion
        ? `Prices in ${wishlistRegion.currency} for ${wishlistRegion.regionName} (${wishlistRegion.country})${
            wishlistPrices?.fetchedAt ? ` · Updated ${formatPriceUpdated(wishlistPrices.fetchedAt)}` : ''
          }`
        : wishlistPriceLoading
          ? 'Reading your Windows region and fetching store prices…'
          : 'Store prices use your Windows region and currency.'

  const wishlistBlock = (
    <main className="metrox-wishlist" aria-label="Wishlist">
      <div className="metrox-wishlist-head">
        <div className="metrox-wishlist-heading">
          <span className="metrox-wishlist-kicker">
            SAVED GAMES <b>{wishlist.length}</b>
          </span>
          <h1>Wishlist</h1>
          <p>{wishlistPriceSummary}</p>
        </div>
      </div>
      {controller && wishlist.length > 0 && (
        <div className="metrox-wishlist-hints">
          <span>
            <ControllerGlyph kind={controller.kind} button="confirm" />
            <span>Open best price</span>
          </span>
          <span>
            <ControllerGlyph kind={controller.kind} button="favorite" />
            <span>Refresh prices</span>
          </span>
        </div>
      )}
      {wishlistPriceError && <p className="metrox-wishlist-error">{wishlistPriceError}</p>}
      {wishlist.length === 0 ? (
        <div className="metrox-empty metrox-wishlist-empty">
          <span className="metrox-empty-mark">☆</span>
          <h1>YOUR WISHLIST IS EMPTY</h1>
          <p>Add games to your wishlist in Metro and they will show up here with store prices.</p>
          <div className="metrox-empty-actions">
            <button className="metrox-play" onClick={openSidebar}>
              OPEN MENU
            </button>
          </div>
        </div>
      ) : (
        <div className="metrox-wishlist-grid" ref={wishlistGridRef}>
          {wishlist.map((item, index) => {
            const platforms = wishlistPrices?.items?.[item.id]?.platforms
            const comparable = WISHLIST_PLATFORMS.map((platform) => platforms?.[platform]).filter(
              (entry): entry is WishlistPlatformPrice =>
                Boolean(
                  entry?.available &&
                    typeof entry.amount === 'number' &&
                    (!wishlistRegion ||
                      !entry.currency ||
                      entry.currency === wishlistRegion.currency),
                ),
            )
            const lowestAmount =
              comparable.length > 1
                ? Math.min(...comparable.map((entry) => entry.amount as number))
                : null
            const focused = wishlistFocus === index
            return (
              <article
                key={item.id}
                ref={(node) => {
                  if (node) wishlistCardRefs.current.set(item.id, node)
                  else wishlistCardRefs.current.delete(item.id)
                }}
                className={`metrox-wishlist-card${focused ? ' is-focused' : ''}`}
                data-wishlist-id={item.id}
                data-focused={focused ? 'true' : undefined}
                onMouseEnter={() => setWishlistFocus(index)}
              >
                <div className="metrox-wishlist-art" style={wishlistArtStyle(item)}>
                  {!item.coverUrl && (
                    <span className="metrox-wishlist-initials">{initials(item.title)}</span>
                  )}
                  <span className="metrox-wishlist-shade" />
                  <span className="metrox-wishlist-card-index">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </div>
                <div className="metrox-wishlist-copy">
                  <strong title={item.title}>{item.title}</strong>
                  <small>Added {formatDate(item.addedAt)}</small>
                </div>
                <div className="metrox-wishlist-prices" aria-label={`Store prices for ${item.title}`}>
                  {WISHLIST_PLATFORMS.map((platform) => (
                    <MetroXWishlistPriceRow
                      key={platform}
                      platform={platform}
                      entry={platforms?.[platform]}
                      loading={wishlistPriceLoading}
                      regionCurrency={wishlistRegion?.currency}
                      lowestAmount={lowestAmount}
                    />
                  ))}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </main>
  )

  const emptyCopy =
    filter === 'pc'
      ? {
          title: 'YOUR LIBRARY IS EMPTY',
          body: 'Add an installed game to start playing from MetroX.',
          primary: 'ADD A GAME',
        }
      : filter === 'recomp'
        ? {
            title: 'NO RECOMPS YET',
            body: 'ReComps are added from the Metro library; add one there and it will show up here.',
            primary: 'OPEN LIBRARY',
          }
        : filter === 'app'
          ? {
              title: 'NO APPS YET',
              body: 'Add an app and set its category to Apps to see it here.',
              primary: 'ADD AN APP',
            }
          : filter === 'favorites'
            ? {
                title: 'NOTHING HERE YET',
                body: 'Mark a game as a favorite in your library and it will show up here.',
                primary: 'SHOW PC GAMES',
              }
            : {
                title: 'NOTHING HERE YET',
                body: 'Choose a library tab to browse again.',
                primary: 'PC GAMES',
              }
  const emptyBlock = (
    <div className="metrox-empty">
      <span className="metrox-empty-mark">◉</span>
      <h1>{emptyCopy.title}</h1>
      <p>{emptyCopy.body}</p>
      <div className="metrox-empty-actions">
        <button className="metrox-play" onClick={activate}>
          <span className="metrox-play-glyph">
            {filter === 'favorites' || filter === 'recomp' ? '↺' : '+'}
          </span>
          {emptyCopy.primary}
        </button>
        <button className="metrox-view" onClick={openSidebar}>
          OPEN MENU
        </button>
      </div>
    </div>
  )

  const recentMetric = homeStats.recentlyPlayed?.lastPlayed
    ? `Last played ${formatDate(homeStats.recentlyPlayed.lastPlayed)} · ${formatPlayTime(homeStats.recentlyPlayed.totalPlaySeconds)} played`
    : ''
  const longestMetric = homeStats.longestPlayed
    ? `${formatPlayTime(homeStats.longestPlayed.totalPlaySeconds)} played`
    : ''
  // The HOME tab carries the Metro desktop Home dashboard into MetroX:
  // recently played, longest played, weekly / monthly trophies, and activity.
  const homeBlock = (
    <main className="metrox-home-view" aria-label="Metro home">
      <div className="metrox-home-inner">
        {games.length === 0 ? (
          <div className="metrox-empty metrox-home-empty">
            <span className="metrox-empty-mark">◉</span>
            <h1>YOUR HOME IS EMPTY</h1>
            <p>Add a game installed on this computer to see play stats and trophy activity here.</p>
            <div className="metrox-empty-actions">
              <button
                className={`metrox-play${homeFocusedIndex === 0 ? ' is-home-focused' : ''}`}
                data-home-focused={homeFocusedIndex === 0 ? 'true' : undefined}
                onClick={() => onAddGame()}
              >
                <span className="metrox-play-glyph">+</span>
                ADD YOUR FIRST GAME
              </button>
              <button
                className={`metrox-view${homeFocusedIndex === 1 ? ' is-home-focused' : ''}`}
                data-home-focused={homeFocusedIndex === 1 ? 'true' : undefined}
                onClick={openSidebar}
              >
                OPEN MENU
              </button>
            </div>
          </div>
        ) : (
          <>
            <header className="metrox-home-head">
              <div>
                <span className="metrox-eyebrow">PLAYER HOME</span>
                <h1 className="metrox-home-title">HOME</h1>
              </div>
            </header>

            <div className="metrox-home-layout">
              <div className="metrox-home-grid">
                <MetroXHomeGameCard
                  label="RECENTLY PLAYED"
                  hint="BY LAST SESSION"
                  metric={recentMetric}
                  game={homeStats.recentlyPlayed}
                  onOpenGame={openHomeGame}
                  focused={homeFocusedIndex === homeRecentFocusIndex}
                />
                <MetroXHomeGameCard
                  label="LONGEST PLAYED"
                  hint="BY TOTAL TIME"
                  metric={longestMetric}
                  game={homeStats.longestPlayed}
                  onOpenGame={openHomeGame}
                  focused={homeFocusedIndex === homeLongestFocusIndex}
                />
                <MetroXHomeTrophyCard
                  period="TROPHIES THIS WEEK"
                  periodLabel={`SINCE ${homeStats.weekStartLabel.toUpperCase()}`}
                  count={homeStats.weekly}
                  subtitle={
                    homeStats.weekly === 0
                      ? 'No trophies unlocked this week yet.'
                      : `${homeStats.weekly} trophy${homeStats.weekly === 1 ? '' : 's'} unlocked since ${homeStats.weekStartLabel}.`
                  }
                  latest={homeStats.weekLatest}
                />
                <MetroXHomeTrophyCard
                  period="TROPHIES THIS MONTH"
                  periodLabel={`SINCE ${homeStats.monthStartLabel.toUpperCase()}`}
                  count={homeStats.monthly}
                  subtitle={
                    homeStats.monthly === 0
                      ? 'No trophies unlocked this month yet.'
                      : `${homeStats.monthly} trophy${homeStats.monthly === 1 ? '' : 's'} unlocked this month.`
                  }
                  latest={homeStats.monthLatest}
                />
              </div>

              <section
                className="metrox-home-card metrox-home-activity"
                aria-label="Recent trophy activity"
              >
                <div className="metrox-home-card-head">
                  <span>RECENT TROPHY ACTIVITY</span>
                  <small>{homeStats.totalTrophies} TOTAL</small>
                </div>
                {homeStats.recent.length === 0 ? (
                  <p className="metrox-home-activity-empty">No trophies unlocked yet.</p>
                ) : (
                  <div className="metrox-home-activity-list">
                    {homeStats.recent.map((trophy) => (
                      <div key={trophy.id} className="metrox-home-activity-row">
                        <span className="metrox-home-activity-icon">
                          <MetroXTrophyIcon />
                        </span>
                        <span className="metrox-home-activity-copy">
                          <strong>{trophy.name}</strong>
                          <small>{trophy.gameTitle}</small>
                        </span>
                        <span className="metrox-home-activity-date">
                          UNLOCKED {formatDate(trophy.unlockedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </main>
  )

  return (
    <div
      ref={rootRef}
      className="metrox"
      style={rootStyle}
      data-metrox-theme={preferences.metroxTheme}
      data-controller={controller ? 'true' : undefined}
      data-tab={tab}
      data-backdrop={preferences.backdrop}
      data-art-brightness={preferences.artBrightness}
      data-motion={preferences.motion}
      data-title-size={preferences.titleSize}
      data-card-size={preferences.cardSize}
      data-clock-size={preferences.clockSize}
      data-hint-size={preferences.hintSize}
      data-browse={browseDir === 1 ? 'next' : 'prev'}
      data-details={detailsGame ? 'open' : undefined}
      data-launching={launching ? 'true' : undefined}
      data-launch-phase={launchPhase === 'idle' ? undefined : launchPhase}
      role="dialog"
      aria-modal="true"
      aria-label="MetroX fullscreen mode"
      tabIndex={-1}
    >
      {ambientImage && (
        <div
          className="metrox-ambient"
          style={{ backgroundImage: `url("${ambientImage}")` }}
          aria-hidden="true"
        />
      )}
      <div className="metrox-shade" aria-hidden="true" />

      {backgroundGame && backgroundHasArt && (
        <div
          className="metrox-art"
          style={artStyle(backgroundGame, true, backgroundIndex)}
          aria-hidden="true"
        />
      )}
      {backgroundGame && backgroundPortrait && backgroundGame.coverUrl && (
        <div
          className="metrox-portrait"
          style={{ backgroundImage: `url("${backgroundGame.coverUrl}")` }}
          aria-hidden="true"
        />
      )}

      <header className="metrox-bar">
        {isMetro ? (
          <>
            <nav className="metrox-channels" aria-label="MetroX dashboard">
              {controller && (
                <ControllerGlyph
                  kind={controller.kind}
                  button="bumperLeft"
                  className="metrox-channels-bumper"
                />
              )}
              <button
                className="metrox-home metrox-nav-item"
                onClick={exitMetroX}
                title="Back to Metro"
              >
                home
              </button>
              {VISIBLE_FILTERS.map((entry) => (
                <button
                  key={entry.key}
                  className={`metrox-tab metrox-nav-item ${filter === entry.key ? 'active' : ''}`}
                  data-filter={entry.key}
                  aria-pressed={filter === entry.key}
                  onClick={() => selectFilter(entry.key)}
                >
                  {entry.label.toLowerCase()}
                </button>
              ))}
              <button
                className="metrox-nav-library metrox-nav-item"
                onClick={() => {
                  if (active) openLibrary(active)
                }}
                disabled={!active || Boolean(active.builtinApp)}
                title={
                  active?.builtinApp
                    ? 'Built-in web apps are not part of the desktop library'
                    : active
                      ? `View ${active.title} in library`
                      : 'No game selected'
                }
              >
                library
              </button>
              <button
                className="metrox-settings metrox-nav-item"
                onClick={openSettings}
                title="Open MetroX settings"
              >
                settings
              </button>
              {controller && (
                <ControllerGlyph
                  kind={controller.kind}
                  button="bumperRight"
                  className="metrox-channels-bumper"
                />
              )}
            </nav>

            <div className="metrox-bar-right">
              {controller && (
                <span className={`metrox-pad-chip ${controller.kind}`} title={controller.label}>
                  <span className={`metrox-pad-dot ${controller.kind}`} />
                  {controller.kind === 'playstation'
                    ? 'PS'
                    : controller.kind === 'xbox'
                      ? 'XBOX'
                      : 'PAD'}
                </span>
              )}
              {preferences.showClock && <span className="metrox-clock">{clock}</span>}
              {preferences.showProfile && (
                <span className="metrox-account-block">
                  <span className="metrox-account">
                    <strong>{profileName}</strong>
                    <em>{preferences.showClock ? `offline · ${clock}` : 'offline'}</em>
                  </span>
                  <span
                    className="metrox-profile"
                    style={{ background: profileColor }}
                    title={`Profile: ${profileName}`}
                    aria-label={`Profile: ${profileName}`}
                  />
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="metrox-brand">
              <button
                className="metrox-menu-button"
                onClick={openSidebar}
                title="Open MetroX menu"
                aria-label="Open MetroX menu"
                aria-haspopup="dialog"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="4" y1="7" x2="20" y2="7" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="17" x2="20" y2="17" />
                </svg>
              </button>
              <span className="metrox-wordmark">
                METRO<span>X</span>
              </span>
            </div>

            {filterTabs}

            <div className="metrox-bar-right">
              {controller && (
                <span className={`metrox-pad-chip ${controller.kind}`} title={controller.label}>
                  <span className={`metrox-pad-dot ${controller.kind}`} />
                  {controller.kind === 'playstation'
                    ? 'PS'
                    : controller.kind === 'xbox'
                      ? 'XBOX'
                      : 'PAD'}
                </span>
              )}
              {preferences.showClock && <span className="metrox-clock">{clock}</span>}
              {preferences.showProfile && (
                <span
                  className="metrox-profile"
                  style={{ background: profileColor }}
                  title={`Profile: ${profileName}`}
                >
                  {initials(profileName)}
                </span>
              )}
            </div>
          </>
        )}
      </header>

      {tab === 'wishlist' ? (
        wishlistBlock
      ) : isMetro ? (
        <main
          key={`${filter}-${preferences.showShelf && items.length > 0 ? 'shelf' : 'noshelf'}`}
          className={`metrox-dashboard${
            preferences.showShelf && items.length > 0 ? '' : ' no-shelf'
          }`}
        >
          {preferences.showShelf && (
            <div className="metrox-peek metrox-peek-left">
              <button
                className="metrox-peek-tile dark"
                onClick={() => {
                  if (active) openLibrary(active)
                }}
                disabled={!active || Boolean(active.builtinApp)}
                title={
                  active?.builtinApp
                    ? 'Built-in web apps are not part of the desktop library'
                    : active
                      ? `View ${active.title} in library`
                      : 'No game selected'
                }
              >
                <span className="metrox-tile-icon">{METRO_ICONS.grid}</span>
                <span className="metrox-tile-label">Library</span>
              </button>
            </div>
          )}

          <div
            className={`metrox-board${
              preferences.showShelf && items.length > 0 ? '' : ' no-shelf'
            }`}
          >
            <div className="metrox-hubcol">
              <button
                className={`metrox-hub-tile ${filter === 'pc' ? 'active' : ''}`}
                onClick={() => selectFilter('pc')}
                aria-pressed={filter === 'pc'}
              >
                <span className="metrox-tile-icon">{METRO_ICONS.pad}</span>
                <span className="metrox-tile-label">My Games</span>
              </button>
              <button
                className={`metrox-hub-tile ${filter === 'favorites' ? 'active' : ''}`}
                onClick={() => selectFilter('favorites')}
                aria-pressed={filter === 'favorites'}
              >
                <span className="metrox-tile-icon">{METRO_ICONS.star}</span>
                <span className="metrox-tile-label">
                  Favorite
                  <br />
                  Games
                </span>
              </button>
            </div>

            {active ? heroBlock : emptyBlock}

            {preferences.showShelf && items.length > 0 && (
              <section className="metrox-shelf" aria-label="Your library">
                <div className="metrox-row" ref={rowRef} key={active?.id ?? 'no-active'}>
                  {carouselGames.map((game) => {
                    const running = runningGames.some(
                      (entry) =>
                        entry.profileId === activeProfileId && entry.gameId === game.id,
                    )
                    return (
                      <button
                        key={game.id}
                        ref={(node) => {
                          if (node) cardRefs.current.set(game.id, node)
                          else cardRefs.current.delete(game.id)
                        }}
                        className="metrox-card"
                        data-game-id={game.id}
                        onClick={() => selectGame(game)}
                        onDoubleClick={() => launchOrStop(game)}
                        onMouseEnter={() => setHoveredId(game.id)}
                        onMouseLeave={() =>
                          setHoveredId((current) => (current === game.id ? null : current))
                        }
                        title={game.title}
                      >
                        {game.coverUrl && !game.wideArtUrl && (
                          <span
                            className="metrox-card-art-fill"
                            style={coverFillStyle(game)}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`metrox-card-art${
                            game.coverUrl && !game.wideArtUrl ? ' is-cover' : ''
                          }`}
                          style={titleCardArtStyle(game)}
                        />
                        <span className="metrox-card-shade" />
                        {running && <span className="metrox-card-running">● RUNNING</span>}
                        {game.favorite && (
                          <span className="metrox-card-star" aria-hidden="true">
                            ★
                          </span>
                        )}
                        <span className="metrox-card-name">{game.title}</span>
                      </button>
                    )
                  })}
                  {Array.from({ length: Math.max(0, 2 - carouselGames.length) }).map(
                    (_, index) => (
                      <button
                        key={`metro-add-${index}`}
                        className="metrox-add-tile"
                        onClick={() => onAddGame()}
                        title="Add a game"
                      >
                        <span className="metrox-add-plus" aria-hidden="true">
                          +
                        </span>
                        <span className="metrox-tile-label">Add Game</span>
                      </button>
                    ),
                  )}
                </div>
                <div className="metrox-shelf-head">
                  <span>
                    YOUR LIBRARY<b>{items.length}</b>
                  </span>
                  <span>
                    {activeIndex + 1} / {items.length}
                  </span>
                </div>
              </section>
            )}
          </div>

          {preferences.showShelf && (
            <div className="metrox-peek metrox-peek-right">
              <button
                className="metrox-peek-tile green"
                onClick={openSettings}
                title="Open MetroX settings"
              >
                <span className="metrox-tile-icon">{METRO_ICONS.gear}</span>
                <span className="metrox-tile-label">Settings</span>
              </button>
              <button
                className="metrox-peek-tile green"
                onClick={() => onAddGame()}
                title="Add a game"
              >
                <span className="metrox-tile-icon">{METRO_ICONS.bag}</span>
                <span className="metrox-tile-label">Add Game</span>
              </button>
            </div>
          )}
        </main>
      ) : tab === 'home' ? (
        homeBlock
      ) : (
        <>
          <main className={`metrox-stage${active ? '' : ' is-empty'}`}>
            {active ? heroBlock : emptyBlock}
          </main>

          {preferences.showShelf && items.length > 0 && (
            <section className="metrox-shelf" aria-label="Your library">
              <div className="metrox-shelf-head">
                <span>
                  YOUR LIBRARY<b>{items.length}</b>
                </span>
                <span>
                  {activeIndex + 1} / {items.length}
                </span>
              </div>
              <div className="metrox-row" ref={rowRef}>
                {items.map((game) => {
                  const running = runningGames.some(
                    (entry) => entry.profileId === activeProfileId && entry.gameId === game.id,
                  )
                  return (
                    <button
                      key={game.id}
                      ref={(node) => {
                        if (node) cardRefs.current.set(game.id, node)
                        else cardRefs.current.delete(game.id)
                      }}
                      className={`metrox-card ${active?.id === game.id ? 'active' : ''}`}
                      data-game-id={game.id}
                      onClick={() => selectGame(game)}
                      onDoubleClick={() => launchOrStop(game)}
                      onMouseEnter={() => setHoveredId(game.id)}
                      onMouseLeave={() =>
                        setHoveredId((current) => (current === game.id ? null : current))
                      }
                      title={game.title}
                    >
                      {game.coverUrl && !game.wideArtUrl && (
                        <span
                          className="metrox-card-art-fill"
                          style={coverFillStyle(game)}
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={`metrox-card-art${
                          game.coverUrl && !game.wideArtUrl ? ' is-cover' : ''
                        }`}
                        style={titleCardArtStyle(game)}
                      />
                      <span className="metrox-card-shade" />
                      {running && <span className="metrox-card-running">● RUNNING</span>}
                      {game.favorite && (
                        <span className="metrox-card-star" aria-hidden="true">
                          ★
                        </span>
                      )}
                      <span className="metrox-card-name">{game.title}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}
        </>
      )}

      {detailsPageGame && (
        <div
          className={`metrox-details-layer${detailsGame ? '' : ' is-closing'}`}
          role="dialog"
          aria-modal="true"
          aria-label={`${detailsPageGame.title} details`}
          onClick={(event) => {
            const target = event.target instanceof Element ? event.target : null
            if (
              target?.closest(
                '.metrox-details-close, .metrox-details-ident, .metrox-details-stat-card, .metrox-details-section, .metrox-details-panel, .metrox-details-foot, button, a, img',
              )
            )
              return
            closeDetails()
          }}
        >
          <div className="metrox-details-backdrop" aria-hidden="true">
            {detailsBackgroundIsPortrait && detailsPageGame.coverUrl ? (
              <div
                className="metrox-details-portrait"
                style={{ backgroundImage: `url("${detailsPageGame.coverUrl}")` }}
              />
            ) : (
              <div
                className="metrox-details-art"
                style={artStyle(detailsPageGame, true, detailsBackgroundIndex)}
              />
            )}
            <div className="metrox-details-shade" />
          </div>

          <header className="metrox-details-head">
            <div className="metrox-details-ident">
              <span
                className="metrox-details-ident-art"
                style={
                  detailsPageGame.coverUrl
                    ? {
                        backgroundImage: `url("${detailsPageGame.coverUrl}")`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }
                    : artStyle(detailsPageGame, false, detailsBackgroundIndex)
                }
                aria-hidden="true"
              />
              <div className="metrox-details-ident-copy">
                <span className="metrox-details-eyebrow">
                  {detailsRunning ? 'Running now' : 'Game details'}
                </span>
                <h2 className="metrox-details-title">{detailsPageGame.title}</h2>
                <div className="metrox-details-meta">
                  <span>{detailsVersion}</span>
                  <span>{formatPlayTime(detailsPageGame.totalPlaySeconds)} played</span>
                  <span>Last played {formatDate(detailsPageGame.lastPlayed)}</span>
                  {detailsTotal > 0 && (
                    <span>
                      {detailsUnlocked}/{detailsTotal} trophies
                    </span>
                  )}
                  {detailsPageGame.recomp && (
                    <span>
                      {detailsPageGame.recomp.kindLabel} · {detailsPageGame.recomp.platform}
                    </span>
                  )}
                  {detailsPageGame.favorite && <span className="is-favorite">★ Favorite</span>}
                </div>
              </div>
            </div>
            <button
              className="metrox-details-close"
              onClick={closeDetails}
              title="Close details"
              aria-label="Close details"
              autoFocus
            >
              CLOSE
              {!controller && <kbd>ESC</kbd>}
              {controller && (
                <ControllerGlyph
                  kind={controller.kind}
                  button="back"
                  className="metrox-details-close-glyph"
                />
              )}
            </button>
          </header>

          <div className="metrox-details-scroll" ref={detailsScrollRef}>
            <div className="metrox-details-track">
              <div className="metrox-details-cells">
                <div className="metrox-details-stat-row">
                  <article className="metrox-details-stat-card metrox-details-stat-trophies">
                    <div className="metrox-details-stat-icons" aria-hidden="true">
                      <span>
                        <MetroXTrophyIcon />
                        {detailsUnlocked}
                      </span>
                      <span>
                        <MetroXDetailsLockIcon />
                        {Math.max(0, detailsTotal - detailsUnlocked)}
                      </span>
                      <span>
                        <MetroXDetailsCheckIcon />
                        {detailsTotal}
                      </span>
                    </div>
                    <div className="metrox-details-stat-line">
                      <div>
                        <p className="metrox-details-stat-label">Achievements</p>
                        <strong className="metrox-details-stat-value">
                          {detailsUnlocked}/{detailsTotal}
                        </strong>
                      </div>
                      <span className="metrox-details-stat-percent">{detailsPercent}%</span>
                    </div>
                    <div className="metrox-details-progress" aria-hidden="true">
                      <span style={{ width: `${detailsPercent}%` }} />
                    </div>
                  </article>
                  <article className="metrox-details-stat-card metrox-details-stat-summary">
                    <div className="metrox-details-stat-tags">
                      <span className="is-version">{detailsVersion}</span>
                      <span>Added {formatDate(detailsPageGame.addedAt)}</span>
                      {detailsPageGame.favorite && <span className="is-favorite">★ Favorite</span>}
                      {detailsRunning && <span className="is-running">● Running</span>}
                    </div>
                    <p className="metrox-details-stat-label">
                      {detailsPageGame.genres?.filter(Boolean).slice(0, 2).join(' · ') ||
                        'Game details'}
                    </p>
                    <strong className="metrox-details-stat-value metrox-details-stat-title">
                      {detailsPageGame.title}
                    </strong>
                    <p className="metrox-details-stat-sub">
                      {formatPlayTime(detailsPageGame.totalPlaySeconds)} played · Last played{' '}
                      {formatDate(detailsPageGame.lastPlayed)}
                    </p>
                  </article>
                </div>

                <section
                  className="metrox-details-section metrox-details-achievements"
                  aria-label="Achievements"
                >
                  <div className="metrox-details-section-head">
                    <h3>ACHIEVEMENTS</h3>
                    <span className="metrox-details-ach-count">
                      {detailsUnlocked} / {detailsTotal} UNLOCKED
                    </span>
                    {detailsSourceLabel !== '' && (
                      <span className="metrox-details-ach-source">
                        {detailsSourceLabel ?? 'LOCAL MILESTONES'}
                      </span>
                    )}
                  </div>
                  {detailsAchievements.length === 0 ? (
                    <p className="metrox-details-ach-empty">
                      No achievements found yet. Use SYNC ACHIEVEMENTS in the Metro desktop
                      app to check for achievements, including Metro achievements.
                    </p>
                  ) : (
                    <div className="metrox-details-ach-rail" ref={achRailRef}>
                      {detailsAchievements.map((achievement, index) => (
                        <MetroXDetailsAchievement
                          key={achievement.id}
                          achievement={achievement}
                          focused={
                            detailsRailFocus.active === 'achievements' &&
                            index === detailsRailFocus.achievements
                          }
                        />
                      ))}
                    </div>
                  )}
                </section>

                {(detailsShots.length > 0 ||
                  detailsPageGame.wideArtUrl ||
                  detailsPageGame.coverUrl) && (
                  <section className="metrox-details-section metrox-details-shots">
                    <div className="metrox-details-section-head">
                      <h3>SNEAK PEEKS</h3>
                      <span className="metrox-details-section-note">CAPTURED ON THIS PC</span>
                    </div>
                    <div className="metrox-details-shot-rail" ref={shotRailRef}>
                      {detailsShots.slice(0, 3).map((url, index) => {
                        const focused =
                          detailsRailFocus.active === 'shots' &&
                          index === detailsRailFocus.shots
                        const isBackground = detailsBackgroundIndex === index
                        return (
                          <figure
                            key={url}
                            className={`metrox-details-shot-card${focused ? ' is-focused' : ''}${
                              isBackground ? ' is-background' : ''
                            }`}
                            data-focused={focused ? 'true' : undefined}
                            data-background={isBackground ? 'true' : undefined}
                          >
                            <img
                              src={url}
                              alt={`${detailsPageGame.title} sneak peek ${index + 1}`}
                            />
                            {isBackground && (
                              <figcaption className="metrox-details-shot-badge">
                                ✓ Background
                              </figcaption>
                            )}
                          </figure>
                        )
                      })}
                      {detailsPageGame.wideArtUrl || detailsPageGame.coverUrl ? (() => {
                        const wideIndex = Math.min(detailsShots.length, 3)
                        const focused =
                          detailsRailFocus.active === 'shots' &&
                          wideIndex === detailsRailFocus.shots
                        const isBackground = detailsBackgroundIndex === 'wide'
                        const hasWideVariant = Boolean(detailsPageGame.wideArtUrl)
                        const artUrl = detailsPageGame.wideArtUrl || detailsPageGame.coverUrl || ''
                        return (
                          <figure
                            key="wide"
                            className={`metrox-details-shot-card${
                              hasWideVariant ? ' is-wide' : ' is-cover'
                            }${focused ? ' is-focused' : ''}${
                              isBackground ? ' is-background' : ''
                            }`}
                            data-focused={focused ? 'true' : undefined}
                            data-background={isBackground ? 'true' : undefined}
                            data-kind="wide"
                          >
                            <img
                              src={artUrl}
                              alt={
                                hasWideVariant
                                  ? `${detailsPageGame.title} 16:9 widescreen variant`
                                  : `${detailsPageGame.title} original cover`
                              }
                            />
                            {isBackground && (
                              <figcaption className="metrox-details-shot-badge">
                                ✓ Background
                              </figcaption>
                            )}
                          </figure>
                        )
                      })() : null}
                    </div>
                  </section>
                )}

                <div className="metrox-details-grid">
                  <section className="metrox-details-panel metrox-details-info">
                    <div className="metrox-details-panel-head">
                      <h3>GAME DETAILS</h3>
                    </div>
                    <dl>
                      <div>
                        <dt>Title</dt>
                        <dd>{detailsPageGame.title}</dd>
                      </div>
                      <div>
                        <dt>Version</dt>
                        <dd>{detailsIsBuiltin ? 'MetroX App' : detailsVersion}</dd>
                      </div>
                      <div>
                        <dt>Added</dt>
                        <dd>{formatDate(detailsPageGame.addedAt)}</dd>
                      </div>
                      <div>
                        <dt>Last played</dt>
                        <dd>{formatDate(detailsPageGame.lastPlayed)}</dd>
                      </div>
                      <div>
                        <dt>Play time</dt>
                        <dd>{formatPlayTime(detailsPageGame.totalPlaySeconds)}</dd>
                      </div>
                      {!detailsIsBuiltin && (
                        <div>
                          <dt>Favorite</dt>
                          <dd>{detailsPageGame.favorite ? 'Yes' : 'No'}</dd>
                        </div>
                      )}
                      {detailsIsBuiltin && (
                        <div>
                          <dt>App controls</dt>
                          <dd>Hold View + Menu to exit the app</dd>
                        </div>
                      )}
                      {detailsPageGame.category === 'recomp' && (
                        <div>
                          <dt>Launcher controls</dt>
                          <dd>Click L3 + R3 while playing to use the controller as a mouse &amp; keys</dd>
                        </div>
                      )}
                      {!detailsIsBuiltin && (
                        <div>
                          <dt>Metro Input</dt>
                          <dd>
                            <button
                              className={`metrox-details-input-toggle${detailsInputEnabled ? ' is-on' : ''}`}
                              onClick={() => onToggleMetroInput(detailsPageGame)}
                              disabled={!inputConfig?.enabled}
                              aria-pressed={detailsInputEnabled}
                              aria-label={`Metro Input ${detailsInputEnabled ? 'on' : 'off'} for ${detailsPageGame.title}`}
                              title={
                                !inputConfig?.enabled
                                  ? 'Metro Input is turned off in Metro Settings'
                                  : detailsInputEnabled
                                    ? `Disable Metro Input for ${detailsPageGame.title}`
                                    : `Enable Metro Input for ${detailsPageGame.title}`
                              }
                            >
                              <GamepadIcon size={13} />
                              <span className="input-toggle-state" aria-hidden="true" />
                            </button>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>Achievements</dt>
                        <dd>
                          {detailsUnlocked}/{detailsTotal}
                        </dd>
                      </div>
                    </dl>
                  </section>

                  <section className="metrox-details-panel metrox-details-about">
                    <div className="metrox-details-panel-head">
                      <h3>ABOUT</h3>
                    </div>
                    {detailsGenres.length > 0 && (
                      <div className="metrox-details-genres">
                        {detailsGenres.slice(0, 6).map((genre) => (
                          <span key={genre} className="metrox-genre">
                            {genre}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className={`metrox-details-desc${detailsDescription ? '' : ' is-empty'}`}>
                      {detailsDescription ||
                        'No description saved for this game yet. Add one from the Metro desktop app.'}
                    </p>
                  </section>

                  {!detailsIsBuiltin && (
                    <section className="metrox-details-panel metrox-details-location">
                      <div className="metrox-details-panel-head">
                        <h3>FILE LOCATION</h3>
                      </div>
                      <p className="metrox-details-location-label">Installed on</p>
                      <p className="metrox-details-drive">
                        {driveLetterForPath(detailsPageGame.executablePath)}
                      </p>
                      <p
                        className="metrox-details-path"
                        title={detailsPageGame.executablePath || undefined}
                      >
                        {detailsPageGame.executablePath || 'No executable path saved'}
                      </p>
                    </section>
                  )}
                  {detailsIsBuiltin && (
                    <section className="metrox-details-panel metrox-details-location">
                      <div className="metrox-details-panel-head">
                        <h3>APP WINDOW</h3>
                      </div>
                      <p className="metrox-details-location-label">Runs in</p>
                      <p className="metrox-details-drive">Browser app window</p>
                      <p className="metrox-details-path">
                        Fullscreen Chrome or Edge with controller navigation.
                      </p>
                    </section>
                  )}
                </div>
              </div>
            </div>
          </div>

          <footer className="metrox-details-foot">
            {controller && (
              <span className="metrox-details-hint">
                <ControllerGlyph kind={controller.kind} button="dpadLeft" />
                <ControllerGlyph kind={controller.kind} button="dpadRight" />
                <span>Browse cards</span>
              </span>
            )}
            {!controller && (
              <span className="metrox-details-hint">
                <kbd>←</kbd>
                <kbd>→</kbd>
                <span>Browse cards</span>
              </span>
            )}
            {controller && (
              <span className="metrox-details-hint">
                <ControllerGlyph kind={controller.kind} button="metroInput" />
                <span>Toggle Metro Input</span>
              </span>
            )}
            {controller &&
              (detailsShots.length > 0 ||
                Boolean(detailsPageGame.wideArtUrl) ||
                Boolean(detailsPageGame.coverUrl)) && (
              <span
                className={`metrox-details-hint metrox-details-hint-background${
                  detailsRailFocus.active === 'shots' ? ' is-active' : ''
                }`}
                data-hint="background"
              >
                <ControllerGlyph kind={controller.kind} button="favorite" />
                <span>Set background</span>
              </span>
            )}
            {controller && (
              <span className="metrox-details-hint">
                <ControllerGlyph kind={controller.kind} button="dpadUp" />
                <span>Return to shelf</span>
              </span>
            )}
            {!controller && (
              <span className="metrox-details-hint">
                <kbd>↑</kbd>
                <span>Return to shelf</span>
              </span>
            )}
            {controller && (
              <span className="metrox-details-hint">
                <ControllerGlyph kind={controller.kind} button="back" />
                <span>Close</span>
              </span>
            )}
            {!controller && (
              <>
                <span className="metrox-details-hint">
                  <kbd>ESC</kbd>
                  <span>Close</span>
                </span>
                <span className="metrox-details-hint is-muted">Click outside to close</span>
              </>
            )}
          </footer>
        </div>
      )}
      {sidebarOpen && (
        <div className="metrox-sidebar-layer" role="dialog" aria-modal="true" aria-label="MetroX menu">
          <div className="metrox-sidebar-scrim" onClick={closeSidebar} />
          <aside className="metrox-sidebar">
            <div className="metrox-sidebar-head">
              <span>METROX</span>
              <strong>MENU</strong>
            </div>
            <nav className="metrox-sidebar-items" aria-label="MetroX sidebar">
              {SIDEBAR_ITEMS.map((item, index) => {
                const focused = sidebarFocus === index
                return (
                  <button
                    key={item.id}
                    className={`metrox-sidebar-item${focused ? ' is-focused' : ''}`}
                    data-focused={focused ? 'true' : undefined}
                    data-item={item.id}
                    onClick={() => activateSidebarItem(item.id)}
                    onMouseEnter={() => setSidebarFocus(index)}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {item.id === 'settings' ? (
                        <>
                          <circle cx="12" cy="12" r="3" />
                          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                        </>
                      ) : (
                        <>
                          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                          <polyline points="16 17 21 12 16 7" />
                          <line x1="21" y1="12" x2="9" y2="12" />
                        </>
                      )}
                    </svg>
                    <span className="metrox-sidebar-item-label">{item.label}</span>
                    {controller && focused && (
                      <ControllerGlyph
                        kind={controller.kind}
                        button="confirm"
                        className="metrox-sidebar-item-hint"
                      />
                    )}
                  </button>
                )
              })}
            </nav>
            {controller && (
              <div className="metrox-sidebar-foot">
                <span className="metrox-sidebar-hint">
                  <ControllerGlyph kind={controller.kind} button="dpadUp" />
                  <ControllerGlyph kind={controller.kind} button="dpadDown" />
                  <span>Navigate</span>
                </span>
                <span className="metrox-sidebar-hint">
                  <ControllerGlyph kind={controller.kind} button="confirm" />
                  <span>Select</span>
                </span>
                <span className="metrox-sidebar-hint">
                  <ControllerGlyph kind={controller.kind} button="back" />
                  <span>Close</span>
                </span>
              </div>
            )}
          </aside>
        </div>
      )}
      {settingsOpen && (
        <MetroXSettings
          ref={settingsRef}
          appVersion={appVersion}
          controller={controller}
          preferences={preferences}
          onPreferencesChange={updatePreferences}
          previewGame={active}
          profileName={profileName}
          profileColor={profileColor}
          theme={theme}
          onThemeChange={onThemeChange}
          onClose={closeSettings}
        />
      )}
      {launchSplashGame && (
        <div className="metrox-launch-splash" aria-hidden="true">
          {launchSplashWide ? (
            <div
              className="metrox-launch-splash-media is-wide"
              style={{ backgroundImage: `url("${launchSplashWide}")` }}
            />
          ) : (
            <>
              {launchSplashImage && (
                <div
                  className="metrox-launch-splash-bg"
                  style={{ backgroundImage: `url("${launchSplashImage}")` }}
                />
              )}
              {launchSplashCover ? (
                <div
                  className="metrox-launch-splash-media is-cover"
                  style={{ backgroundImage: `url("${launchSplashCover}")` }}
                />
              ) : launchSplashShot ? (
                <div
                  className="metrox-launch-splash-media is-shot"
                  style={{ backgroundImage: `url("${launchSplashShot}")` }}
                />
              ) : (
                <div
                  className="metrox-launch-splash-fallback"
                  style={{
                    backgroundImage: `linear-gradient(140deg, hsl(${launchSplashHue} 48% 32%), hsl(${(launchSplashHue + 45) % 360} 48% 12%))`,
                  }}
                >
                  <h2>{launchSplashGame.title}</h2>
                </div>
              )}
            </>
          )}
          {launchSplashImage && <div className="metrox-launch-splash-shade" />}
        </div>
      )}
      <div className="metrox-launch-veil" aria-hidden="true" />
      {launchPhase !== 'idle' && (
        <div className="metrox-please-wait" role="status" aria-live="polite">
          Please wait...
        </div>
      )}
    </div>
  )
}
