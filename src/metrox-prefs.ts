import { METROX_THEMES } from './metrox-themes'
import type { MetroXThemeId } from './metrox-themes'

export const METROX_ACCENTS = [
  { id: 'cyan', label: 'CYAN', color: '#66c0f4', bright: '#a6e2ff' },
  { id: 'amber', label: 'AMBER', color: '#ffb347', bright: '#ffd28a' },
  { id: 'rose', label: 'ROSE', color: '#ff6b9d', bright: '#ffa8c6' },
  { id: 'lime', label: 'LIME', color: '#9be15d', bright: '#c9f58a' },
  { id: 'violet', label: 'VIOLET', color: '#b388ff', bright: '#d8c0ff' },
] as const

export type MetroXAccent = (typeof METROX_ACCENTS)[number]['id']

export const METROX_BACKDROPS = [
  { id: 'cinematic', label: 'CINEMATIC' },
  { id: 'spotlight', label: 'SPOTLIGHT' },
  { id: 'minimal', label: 'MINIMAL' },
] as const

export type MetroXBackdrop = (typeof METROX_BACKDROPS)[number]['id']

export const METROX_BRIGHTNESS = [
  { id: 'low', label: 'LOW' },
  { id: 'medium', label: 'MEDIUM' },
  { id: 'high', label: 'HIGH' },
] as const

export type MetroXArtBrightness = (typeof METROX_BRIGHTNESS)[number]['id']

export const METROX_MOTION = [
  { id: 'full', label: 'FULL' },
  { id: 'calm', label: 'CALM' },
] as const

export type MetroXMotion = (typeof METROX_MOTION)[number]['id']

export const METROX_TITLE_SIZES = [
  { id: 'standard', label: 'STANDARD' },
  { id: 'cinema', label: 'CINEMA' },
] as const

export type MetroXTitleSize = (typeof METROX_TITLE_SIZES)[number]['id']

export const METROX_CARD_SIZES = [
  { id: 'compact', label: 'COMPACT' },
  { id: 'standard', label: 'STANDARD' },
  { id: 'cinema', label: 'CINEMA' },
] as const

export type MetroXCardSize = (typeof METROX_CARD_SIZES)[number]['id']

// Controller navigation rumble strength, stored as percent motor power. It is
// independent of the interface sound volume and cue levels: every navigation
// cue rumbles at 3%. The strength option is hidden from MetroX settings; older
// stored strengths (5, 10, 15) are normalized to 3.
export const METROX_VIBRATION_STRENGTHS = [{ id: 3, label: '3%' }] as const

export type MetroXVibrationStrength = (typeof METROX_VIBRATION_STRENGTHS)[number]['id']

export const METROX_CLOCK_SIZES = [
  { id: 'small', label: 'SMALL' },
  { id: 'standard', label: 'STANDARD' },
  { id: 'large', label: 'LARGE' },
] as const

export type MetroXClockSize = (typeof METROX_CLOCK_SIZES)[number]['id']

export const METROX_HINT_SIZES = [
  { id: 'small', label: 'SMALL' },
  { id: 'standard', label: 'STANDARD' },
  { id: 'large', label: 'LARGE' },
] as const

export type MetroXHintSize = (typeof METROX_HINT_SIZES)[number]['id']

export type MetroXGameBackground = number | 'wide'

export interface MetroXPreferences {
  metroxTheme: MetroXThemeId
  accent: MetroXAccent
  backdrop: MetroXBackdrop
  artBrightness: MetroXArtBrightness
  motion: MetroXMotion
  titleSize: MetroXTitleSize
  cardSize: MetroXCardSize
  clockSize: MetroXClockSize
  hintSize: MetroXHintSize
  showClock: boolean
  showProfile: boolean
  showMeta: boolean
  showDescription: boolean
  showGenres: boolean
  showShelf: boolean
  soundsEnabled: boolean
  soundVolume: number
  vibrationEnabled: boolean
  /** Fixed controller navigation rumble strength in percent (3). */
  vibrationStrength: MetroXVibrationStrength
  /**
   * Per-game MetroX background selection. Numbers keep the original meaning:
   * the index of a sneak-peek screenshot. `'wide'` selects the game's 16:9
   * widescreen background art (legacy `'cover'` entries migrate to `'wide'`);
   * absent entries fall back to the default screenshot/wide art.
   */
  gameBackgrounds: Record<string, MetroXGameBackground>
}

export const DEFAULT_METROX_PREFERENCES: MetroXPreferences = {
  metroxTheme: 'joystation',
  accent: 'cyan',
  backdrop: 'cinematic',
  artBrightness: 'medium',
  motion: 'full',
  titleSize: 'standard',
  cardSize: 'standard',
  clockSize: 'standard',
  hintSize: 'standard',
  showClock: true,
  showProfile: true,
  showMeta: true,
  showDescription: true,
  showGenres: true,
  showShelf: true,
  soundsEnabled: true,
  soundVolume: 0.8,
  vibrationEnabled: true,
  vibrationStrength: 3,
  gameBackgrounds: {},
}

export const METROX_CARD_WIDTHS: Record<MetroXCardSize, string> = {
  compact: 'clamp(176px, 15vw, 236px)',
  standard: 'clamp(210px, 19vw, 292px)',
  cinema: 'clamp(256px, 23vw, 352px)',
}

const STORAGE_KEY = 'metro-metrox-ui'

function pickOption<T extends string>(
  options: readonly { id: T }[],
  value: unknown,
  fallback: T,
): T {
  return options.some((option) => option.id === value) ? (value as T) : fallback
}

function readBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback
}

function readGameBackgrounds(value: unknown): Record<string, MetroXGameBackground> {
  const result: Record<string, MetroXGameBackground> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result
  for (const [gameId, rawValue] of Object.entries(value as Record<string, unknown>)) {
    if (!gameId) continue
    // Older preferences stored the portrait original cover as 'cover'; the
    // background option is now the game's 16:9 widescreen variant.
    if (rawValue === 'wide' || rawValue === 'cover') {
      result[gameId] = 'wide'
      continue
    }
    if (typeof rawValue !== 'number' || !Number.isInteger(rawValue) || rawValue < 0) continue
    result[gameId] = rawValue
  }
  return result
}

function readVibrationStrength(value: unknown, fallback: MetroXVibrationStrength) {
  const numeric = Number(value)
  return METROX_VIBRATION_STRENGTHS.some((option) => option.id === numeric)
    ? (numeric as MetroXVibrationStrength)
    : fallback
}

/**
 * MetroX UI customization lives next to the launcher theme in localStorage, so
 * it survives restarts and upgrades without touching profiles or libraries.
 */
export function loadMetroXPreferences(): MetroXPreferences {
  const defaults = DEFAULT_METROX_PREFERENCES
  const fallback = { ...defaults, gameBackgrounds: {} }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Record<keyof MetroXPreferences, unknown>>
    if (!parsed || typeof parsed !== 'object') return fallback
    const volume = Number(parsed.soundVolume)
    return {
      metroxTheme: pickOption(METROX_THEMES, parsed.metroxTheme, defaults.metroxTheme),
      accent: pickOption(METROX_ACCENTS, parsed.accent, defaults.accent),
      backdrop: pickOption(METROX_BACKDROPS, parsed.backdrop, defaults.backdrop),
      artBrightness: pickOption(METROX_BRIGHTNESS, parsed.artBrightness, defaults.artBrightness),
      motion: pickOption(METROX_MOTION, parsed.motion, defaults.motion),
      titleSize: pickOption(METROX_TITLE_SIZES, parsed.titleSize, defaults.titleSize),
      cardSize: pickOption(METROX_CARD_SIZES, parsed.cardSize, defaults.cardSize),
      clockSize: pickOption(METROX_CLOCK_SIZES, parsed.clockSize, defaults.clockSize),
      hintSize: pickOption(METROX_HINT_SIZES, parsed.hintSize, defaults.hintSize),
      showClock: readBoolean(parsed.showClock, defaults.showClock),
      showProfile: readBoolean(parsed.showProfile, defaults.showProfile),
      showMeta: readBoolean(parsed.showMeta, defaults.showMeta),
      showDescription: readBoolean(parsed.showDescription, defaults.showDescription),
      showGenres: readBoolean(parsed.showGenres, defaults.showGenres),
      showShelf: readBoolean(parsed.showShelf, defaults.showShelf),
      soundsEnabled: readBoolean(parsed.soundsEnabled, defaults.soundsEnabled),
      soundVolume: Number.isFinite(volume)
        ? Math.min(1, Math.max(0, Math.round(volume * 100) / 100))
        : defaults.soundVolume,
      vibrationEnabled: readBoolean(parsed.vibrationEnabled, defaults.vibrationEnabled),
      vibrationStrength: readVibrationStrength(
        parsed.vibrationStrength,
        defaults.vibrationStrength,
      ),
      gameBackgrounds: readGameBackgrounds(parsed.gameBackgrounds),
    }
  } catch {
    return fallback
  }
}

export function saveMetroXPreferences(preferences: MetroXPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    /* customization is best effort and must never break MetroX */
  }
}

export function metroXAccentDefinition(id: MetroXAccent) {
  return METROX_ACCENTS.find((entry) => entry.id === id) ?? METROX_ACCENTS[0]
}

export function stepOption<T extends string>(
  options: readonly { id: T }[],
  current: T,
  direction: 1 | -1,
): T {
  const index = options.findIndex((entry) => entry.id === current)
  const next = options[(index + direction + options.length) % options.length]
  return next.id
}
