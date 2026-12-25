import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { api } from './api'
import type { ConnectedGamepad } from './gamepad'
import { configureMetroXVibration, configureMetroXVibrationStrength } from './gamepad'
import { configureMetroXSound, playMetroXSound } from './metrox-sounds'
import type { MetroXSound } from './metrox-sounds'
import {
  DEFAULT_METROX_PREFERENCES,
  METROX_ACCENTS,
  METROX_BACKDROPS,
  METROX_BRIGHTNESS,
  METROX_CARD_SIZES,
  METROX_CLOCK_SIZES,
  METROX_HINT_SIZES,
  METROX_MOTION,
  METROX_TITLE_SIZES,
  METROX_VIBRATION_STRENGTHS,
  metroXAccentDefinition,
  stepOption,
} from './metrox-prefs'
import type { MetroXPreferences, MetroXVibrationStrength } from './metrox-prefs'
import { METRO_ICONS } from './metrox-icons'
import { METROX_THEMES, metroXThemeDefinition } from './metrox-themes'
import { ControllerGlyph } from './controller-glyphs'
import { THEMES } from './themes'
import type { ThemeId } from './themes'
import type { Game, UpdateStatus } from './types'

type SettingsSection = 'appearance' | 'hud' | 'audio' | 'system'

const SECTIONS: {
  key: SettingsSection
  label: string
  hint: string
  description: string
}[] = [
  {
    key: 'appearance',
    label: 'APPEARANCE',
    hint: 'Theme, accent & motion',
    description:
      'Pick a MetroX-only theme and shape how the console overlay looks. Every change previews live and applies when you go back.',
  },
  {
    key: 'hud',
    label: 'HUD & SHELF',
    hint: 'What shows on screen',
    description: 'Choose which parts of the MetroX interface appear around the hero art.',
  },
  {
    key: 'audio',
    label: 'AUDIO',
    hint: 'Interface sounds & rumble',
    description:
      'Navigation ticks and cues are taken from the reference launcher recording. Controller vibration can be turned off here and has its own 5%, 10%, or 15% strength, independent of the interface sound volume.',
  },
  {
    key: 'system',
    label: 'SYSTEM',
    hint: 'Startup, theme & updates',
    description: 'Launcher-level options that live alongside your MetroX customization.',
  },
]

interface SettingsRow {
  key: string
  label: string
  description: string
  kind: 'toggle' | 'choice' | 'action'
  value: ReactNode
  activate: () => void
  adjust?: (direction: 1 | -1) => void
  /** Overrides the default cue; use 'none' when the handler plays its own. */
  sound?: MetroXSound | 'none'
}

export type MetroXSettingsCommand =
  | { type: 'move'; direction: 1 | -1 }
  | { type: 'adjust'; direction: 1 | -1 }
  | { type: 'activate' }
  | { type: 'section'; direction: 1 | -1 }
  | { type: 'back' }

export interface MetroXSettingsHandle {
  handleCommand: (command: MetroXSettingsCommand) => void
}

interface MetroXSettingsProps {
  appVersion: string
  controller: ConnectedGamepad | null
  preferences: MetroXPreferences
  onPreferencesChange: (patch: Partial<MetroXPreferences>) => void
  previewGame: Game | null
  profileName: string
  profileColor: string
  theme: ThemeId
  onThemeChange: (theme: ThemeId) => void
  onClose: () => void
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
}

function optionLabel<T extends string>(
  options: readonly { id: T; label: string }[],
  id: T,
) {
  return options.find((entry) => entry.id === id)?.label ?? id.toUpperCase()
}

function stepVibrationStrength(current: MetroXVibrationStrength, direction: 1 | -1) {
  const index = METROX_VIBRATION_STRENGTHS.findIndex((option) => option.id === current)
  return METROX_VIBRATION_STRENGTHS[
    (index + direction + METROX_VIBRATION_STRENGTHS.length) % METROX_VIBRATION_STRENGTHS.length
  ].id
}

const MetroXSettings = forwardRef<MetroXSettingsHandle, MetroXSettingsProps>(
  function MetroXSettings(
    {
      appVersion,
      controller,
      preferences,
      onPreferencesChange,
      previewGame,
      profileName,
      profileColor,
      theme,
      onThemeChange,
      onClose,
    },
    ref,
  ) {
    const [section, setSection] = useState<SettingsSection>('appearance')
    const [rowIndex, setRowIndex] = useState(0)
    const [runOnStartup, setRunOnStartup] = useState(false)
    const [startupBlocked, setStartupBlocked] = useState(false)
    const [startMinimized, setStartMinimized] = useState(false)
    const [launchIntoMetroX, setLaunchIntoMetroX] = useState(false)
    const [update, setUpdate] = useState<UpdateStatus | null>(null)
    const [updateBusy, setUpdateBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const layerRef = useRef<HTMLDivElement>(null)
    const mainRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
      layerRef.current?.focus()
    }, [])

    useEffect(() => {
      let cancelled = false
      api
        .getLoginSettings()
        .then((settings) => {
          if (cancelled) return
          setRunOnStartup(Boolean(settings?.openAtLogin))
          setStartupBlocked(Boolean(settings?.blocked))
        })
        .catch(() => undefined)
      api
        .getPreferences()
        .then((saved) => {
          if (cancelled) return
          setStartMinimized(Boolean(saved?.startMinimized))
          setLaunchIntoMetroX(Boolean(saved?.launchIntoMetroX))
        })
        .catch(() => undefined)
      api
        .getUpdateStatus()
        .then((status) => {
          if (!cancelled) setUpdate(status)
        })
        .catch(() => undefined)
      const unsubscribe = api.onUpdateStatus((status) => {
        if (!cancelled) setUpdate(status)
      })
      return () => {
        cancelled = true
        unsubscribe()
      }
    }, [])

    useEffect(() => {
      setRowIndex(0)
      setNotice('')
      mainRef.current?.scrollTo({ top: 0 })
    }, [section])

    useEffect(() => {
      // Keep the highlighted row on screen when the window is short and the
      // list scrolls. Scroll only the list, never the fullscreen overlay.
      const main = mainRef.current
      const row = main?.querySelector<HTMLElement>('.metrox-setting-row.active')
      if (!main || !row) return
      const mainRect = main.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      const rowTop = rowRect.top - mainRect.top + main.scrollTop
      const rowBottom = rowTop + rowRect.height
      if (rowTop < main.scrollTop + 8) {
        main.scrollTo({ top: Math.max(0, rowTop - 8) })
      } else if (rowBottom > main.scrollTop + main.clientHeight - 8) {
        main.scrollTo({ top: rowBottom - main.clientHeight + 8 })
      }
    }, [rowIndex, section])

    const closeSettings = useCallback(() => {
      playMetroXSound('back')
      onClose()
    }, [onClose])

    const applyStartup = async (next: boolean) => {
      if (next === runOnStartup) return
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

    const applyStartMinimized = async (next: boolean) => {
      if (next === startMinimized) return
      setStartMinimized(next)
      try {
        const saved = await api.setStartMinimized(next)
        setStartMinimized(Boolean(saved?.startMinimized))
      } catch {
        setStartMinimized(!next)
      }
    }

    const applyLaunchIntoMetroX = async (next: boolean) => {
      if (next === launchIntoMetroX) return
      setLaunchIntoMetroX(next)
      try {
        const saved = await api.setLaunchIntoMetroX(next)
        setLaunchIntoMetroX(Boolean(saved?.launchIntoMetroX))
      } catch {
        setLaunchIntoMetroX(!next)
      }
    }

    const checkForUpdates = async () => {
      setUpdateBusy(true)
      setNotice('')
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

    const runUpdateAction = () => {
      if (update?.state === 'downloaded') {
        void api.installUpdate().catch(() => undefined)
        return
      }
      if (updateBusy || update?.state === 'checking' || update?.state === 'downloading') return
      void checkForUpdates()
    }

    const setSoundVolume = (raw: number) => {
      const next = Math.min(1, Math.max(0, Math.round(raw * 10) / 10))
      onPreferencesChange({ soundVolume: next })
      configureMetroXSound(preferences.soundsEnabled, next)
      playMetroXSound('browse', { force: true, volume: next })
    }

    const setSoundsEnabled = (next: boolean) => {
      onPreferencesChange({ soundsEnabled: next })
      configureMetroXSound(next, preferences.soundVolume)
      if (next) playMetroXSound('confirm', { force: true, volume: preferences.soundVolume })
    }

    const setVibrationEnabled = (next: boolean) => {
      onPreferencesChange({ vibrationEnabled: next })
      configureMetroXVibration(next)
    }

    const setVibrationStrength = (next: MetroXVibrationStrength) => {
      onPreferencesChange({ vibrationStrength: next })
      configureMetroXVibrationStrength(next)
    }

    const resetCustomization = () => {
      onPreferencesChange({ ...DEFAULT_METROX_PREFERENCES })
      configureMetroXSound(
        DEFAULT_METROX_PREFERENCES.soundsEnabled,
        DEFAULT_METROX_PREFERENCES.soundVolume,
      )
      configureMetroXVibration(DEFAULT_METROX_PREFERENCES.vibrationEnabled)
      configureMetroXVibrationStrength(DEFAULT_METROX_PREFERENCES.vibrationStrength)
      setNotice('MetroX customization restored to defaults.')
    }

    const toggleRow = (
      key:
        | 'showClock'
        | 'showProfile'
        | 'showMeta'
        | 'showDescription'
        | 'showGenres'
        | 'showShelf',
      label: string,
      description: string,
    ): SettingsRow => {
      const setValue = (value: boolean) => {
        const next: Partial<MetroXPreferences> = {}
        next[key] = value
        onPreferencesChange(next)
      }
      const enabled = preferences[key]
      return {
        key,
        label,
        description,
        kind: 'toggle',
        value: (
          <span className={`metrox-setting-toggle ${enabled ? 'is-on' : ''}`}>
            <i />
            {enabled ? 'ON' : 'OFF'}
          </span>
        ),
        activate: () => setValue(!enabled),
        adjust: (direction) => setValue(direction > 0),
      }
    }

    const accentDef = metroXAccentDefinition(preferences.accent)
    const metroxThemeDef = metroXThemeDefinition(preferences.metroxTheme)
    const updateLabel =
      update?.state === 'downloaded'
        ? 'INSTALL'
        : updateBusy || update?.state === 'checking'
          ? 'CHECKING…'
          : 'CHECK'
    const updateDescription =
      update?.state === 'downloaded'
        ? `Version ${update.availableVersion ?? 'unknown'} is ready to install.`
        : update?.message || 'Check GitHub releases for a newer Metro build.'

    const rows: SettingsRow[] =
      section === 'appearance'
        ? [
            {
              key: 'metroxTheme',
              label: 'METROX THEME',
              description: `${metroxThemeDef.summary}. MetroX-only theme; the launcher keeps its own theme.`,
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  <span
                    className="metrox-setting-swatch metrox-theme-swatch"
                    style={{ background: metroxThemeDef.swatch }}
                  />
                  {metroxThemeDef.label}
                </span>
              ),
              activate: () => {
                if (METROX_THEMES.length < 2) return
                onPreferencesChange({
                  metroxTheme: stepOption(METROX_THEMES, preferences.metroxTheme, 1),
                })
              },
              adjust:
                METROX_THEMES.length > 1
                  ? (direction) =>
                      onPreferencesChange({
                        metroxTheme: stepOption(METROX_THEMES, preferences.metroxTheme, direction),
                      })
                  : undefined,
            },
            {
              key: 'accent',
              label: 'ACCENT COLOR',
              description: 'Chrome, highlights, and active states across MetroX.',
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  <span
                    className="metrox-setting-swatch"
                    style={{ background: accentDef.color, boxShadow: `0 0 12px ${accentDef.color}` }}
                  />
                  {accentDef.label}
                </span>
              ),
              activate: () =>
                onPreferencesChange({
                  accent: stepOption(METROX_ACCENTS, preferences.accent, 1),
                }),
              adjust: (direction) =>
                onPreferencesChange({
                  accent: stepOption(METROX_ACCENTS, preferences.accent, direction),
                }),
            },
            {
              key: 'backdrop',
              label: 'BACKDROP STYLE',
              description:
                'Cinematic keeps full-bleed key art, Spotlight adds a vignette, Minimal drops art for a clean glow.',
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  {optionLabel(METROX_BACKDROPS, preferences.backdrop)}
                </span>
              ),
              activate: () =>
                onPreferencesChange({
                  backdrop: stepOption(METROX_BACKDROPS, preferences.backdrop, 1),
                }),
              adjust: (direction) =>
                onPreferencesChange({
                  backdrop: stepOption(METROX_BACKDROPS, preferences.backdrop, direction),
                }),
            },
            {
              key: 'brightness',
              label: 'ART BRIGHTNESS',
              description: 'How bright hero art, key art, and the ambient glow appear.',
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  {optionLabel(METROX_BRIGHTNESS, preferences.artBrightness)}
                </span>
              ),
              activate: () =>
                onPreferencesChange({
                  artBrightness: stepOption(METROX_BRIGHTNESS, preferences.artBrightness, 1),
                }),
              adjust: (direction) =>
                onPreferencesChange({
                  artBrightness: stepOption(METROX_BRIGHTNESS, preferences.artBrightness, direction),
                }),
            },
            {
              key: 'motion',
              label: 'MOTION',
              description: 'Calm disables interface motion, art fades, card motion, and smooth shelf scrolling.',
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  {optionLabel(METROX_MOTION, preferences.motion)}
                </span>
              ),
              activate: () =>
                onPreferencesChange({
                  motion: stepOption(METROX_MOTION, preferences.motion, 1),
                }),
              adjust: (direction) =>
                onPreferencesChange({
                  motion: stepOption(METROX_MOTION, preferences.motion, direction),
                }),
            },
            {
              key: 'titleSize',
              label: 'TITLE SIZE',
              description: 'Cinema makes the game title larger for a bolder hero layout.',
              kind: 'choice',
              value: (
                <span className="metrox-setting-choice">
                  {optionLabel(METROX_TITLE_SIZES, preferences.titleSize)}
                </span>
              ),
              activate: () =>
                onPreferencesChange({
                  titleSize: stepOption(METROX_TITLE_SIZES, preferences.titleSize, 1),
                }),
              adjust: (direction) =>
                onPreferencesChange({
                  titleSize: stepOption(METROX_TITLE_SIZES, preferences.titleSize, direction),
                }),
            },
          ]
        : section === 'hud'
          ? [
              toggleRow('showClock', 'CLOCK', 'Show the time in the top-right corner.'),
              {
                key: 'clockSize',
                label: 'CLOCK SIZE',
                description: 'Small, Standard, or Large size for the top-right HUD clock.',
                kind: 'choice',
                value: (
                  <span className="metrox-setting-choice">
                    {optionLabel(METROX_CLOCK_SIZES, preferences.clockSize)}
                  </span>
                ),
                activate: () =>
                  onPreferencesChange({
                    clockSize: stepOption(METROX_CLOCK_SIZES, preferences.clockSize, 1),
                  }),
                adjust: (direction) =>
                  onPreferencesChange({
                    clockSize: stepOption(METROX_CLOCK_SIZES, preferences.clockSize, direction),
                  }),
              },
              toggleRow('showProfile', 'PROFILE BADGE', 'Show the active profile badge in the HUD.'),
              toggleRow(
                'showMeta',
                'GAME DETAILS ROW',
                'Version, play time, last played, and trophy progress under the title.',
              ),
              toggleRow('showDescription', 'DESCRIPTION', 'Show the game summary under the title.'),
              toggleRow('showGenres', 'GENRE TAGS', 'Show genre pills under the description.'),
              toggleRow(
                'showShelf',
                'GAME SHELF',
                'Show the horizontal shelf of games along the bottom.',
              ),
              {
                key: 'cardSize',
                label: 'SHELF CARD SIZE',
                description: 'Compact, Standard, or Cinema artwork size for shelf tiles.',
                kind: 'choice',
                value: (
                  <span className="metrox-setting-choice">
                    {optionLabel(METROX_CARD_SIZES, preferences.cardSize)}
                  </span>
                ),
                activate: () =>
                  onPreferencesChange({
                    cardSize: stepOption(METROX_CARD_SIZES, preferences.cardSize, 1),
                  }),
                adjust: (direction) =>
                  onPreferencesChange({
                    cardSize: stepOption(METROX_CARD_SIZES, preferences.cardSize, direction),
                  }),
              },
              {
                key: 'hintSize',
                label: 'HINT BUTTON SIZE',
                description: 'Small, Standard, or Large size for keyboard and controller hint badges.',
                kind: 'choice',
                value: (
                  <span className="metrox-setting-choice">
                    {optionLabel(METROX_HINT_SIZES, preferences.hintSize)}
                  </span>
                ),
                activate: () =>
                  onPreferencesChange({
                    hintSize: stepOption(METROX_HINT_SIZES, preferences.hintSize, 1),
                  }),
                adjust: (direction) =>
                  onPreferencesChange({
                    hintSize: stepOption(METROX_HINT_SIZES, preferences.hintSize, direction),
                  }),
              },
            ]
          : section === 'audio'
            ? [
                {
                  key: 'soundsEnabled',
                  label: 'INTERFACE SOUNDS',
                  description: 'Play ticks, chimes, and clicks while navigating MetroX.',
                  kind: 'toggle',
                  sound: 'none',
                  value: (
                    <span className={`metrox-setting-toggle ${preferences.soundsEnabled ? 'is-on' : ''}`}>
                      <i />
                      {preferences.soundsEnabled ? 'ON' : 'OFF'}
                    </span>
                  ),
                  activate: () => setSoundsEnabled(!preferences.soundsEnabled),
                  adjust: (direction) => setSoundsEnabled(direction > 0),
                },
                {
                  key: 'soundVolume',
                  label: 'SOUND VOLUME',
                  description: 'Master level for all MetroX interface sounds.',
                  kind: 'choice',
                  sound: 'none',
                  value: (
                    <span className="metrox-setting-volume">
                      <span className="metrox-setting-meter" aria-hidden="true">
                        <i style={{ width: `${Math.round(preferences.soundVolume * 100)}%` }} />
                      </span>
                      {Math.round(preferences.soundVolume * 100)}%
                    </span>
                  ),
                  activate: () =>
                    setSoundVolume(preferences.soundVolume >= 1 ? 0 : preferences.soundVolume + 0.1),
                  adjust: (direction) => setSoundVolume(preferences.soundVolume + direction * 0.1),
                },
                {
                  key: 'testSound',
                  label: 'TEST SOUND',
                  description: 'Play the accent cue at the current volume.',
                  kind: 'action',
                  sound: 'none',
                  value: <span className="metrox-setting-action">PLAY</span>,
                  activate: () =>
                    playMetroXSound('accent', {
                      force: true,
                      volume: preferences.soundVolume,
                    }),
                },
                {
                  key: 'vibrationEnabled',
                  label: 'CONTROLLER VIBRATION',
                  description:
                    'Rumble while navigating with a controller. Independent of the interface sound volume.',
                  kind: 'toggle',
                  sound: 'none',
                  value: (
                    <span
                      className={`metrox-setting-toggle ${
                        preferences.vibrationEnabled ? 'is-on' : ''
                      }`}
                    >
                      <i />
                      {preferences.vibrationEnabled ? 'ON' : 'OFF'}
                    </span>
                  ),
                  activate: () => setVibrationEnabled(!preferences.vibrationEnabled),
                  adjust: (direction) => setVibrationEnabled(direction > 0),
                },
                {
                  key: 'vibrationStrength',
                  label: 'VIBRATION STRENGTH',
                  description:
                    'Controller rumble level in percent, independent of the interface sound volume.',
                  kind: 'choice',
                  sound: 'none',
                  value: (
                    <span className="metrox-setting-choice">
                      {METROX_VIBRATION_STRENGTHS.find((option) => option.id === preferences.vibrationStrength)
                        ?.label ?? String(preferences.vibrationStrength)}
                    </span>
                  ),
                  activate: () =>
                    setVibrationStrength(stepVibrationStrength(preferences.vibrationStrength, 1)),
                  adjust: (direction) =>
                    setVibrationStrength(
                      stepVibrationStrength(preferences.vibrationStrength, direction),
                    ),
                },
              ]
            : [
                {
                  key: 'launcherTheme',
                  label: 'LAUNCHER THEME',
                  description:
                    'Theme used outside MetroX. MetroX keeps its own theme from APPEARANCE.',
                  kind: 'choice',
                  value: (
                    <span className="metrox-setting-choice">{optionLabel(THEMES, theme)}</span>
                  ),
                  activate: () => onThemeChange(stepOption(THEMES, theme, 1)),
                  adjust: (direction) => onThemeChange(stepOption(THEMES, theme, direction)),
                },
                {
                  key: 'startup',
                  label: 'RUN ON STARTUP',
                  description: 'Launch Metro automatically when you sign in to Windows.',
                  kind: 'toggle',
                  value: (
                    <span className={`metrox-setting-toggle ${runOnStartup ? 'is-on' : ''}`}>
                      <i />
                      {runOnStartup ? 'ON' : 'OFF'}
                    </span>
                  ),
                  activate: () => void applyStartup(!runOnStartup),
                  adjust: (direction) => void applyStartup(direction > 0),
                },
                {
                  key: 'launchIntoMetroX',
                  label: 'LAUNCH INTO METROX',
                  description:
                    'Open MetroX fullscreen automatically whenever Metro launches. Takes priority over Start minimized.',
                  kind: 'toggle',
                  value: (
                    <span
                      className={`metrox-setting-toggle ${launchIntoMetroX ? 'is-on' : ''}`}
                    >
                      <i />
                      {launchIntoMetroX ? 'ON' : 'OFF'}
                    </span>
                  ),
                  activate: () => void applyLaunchIntoMetroX(!launchIntoMetroX),
                  adjust: (direction) => void applyLaunchIntoMetroX(direction > 0),
                },
                {
                  key: 'minimized',
                  label: 'START MINIMIZED',
                  description: 'Start Metro in the notification area instead of opening the window.',
                  kind: 'toggle',
                  value: (
                    <span className={`metrox-setting-toggle ${startMinimized ? 'is-on' : ''}`}>
                      <i />
                      {startMinimized ? 'ON' : 'OFF'}
                    </span>
                  ),
                  activate: () => void applyStartMinimized(!startMinimized),
                  adjust: (direction) => void applyStartMinimized(direction > 0),
                },
                {
                  key: 'updates',
                  label: update?.state === 'downloaded' ? 'INSTALL UPDATE' : 'CHECK FOR UPDATES',
                  description: updateDescription,
                  kind: 'action',
                  value: <span className="metrox-setting-action">{updateLabel}</span>,
                  activate: runUpdateAction,
                },
                {
                  key: 'reset',
                  label: 'RESET METROX CUSTOMIZATION',
                  description:
                    'Restore the MetroX theme, accent, backdrop, HUD, shelf, hint sizes, and audio options to defaults.',
                  kind: 'action',
                  value: <span className="metrox-setting-action">RESET</span>,
                  activate: resetCustomization,
                },
              ]

    const moveRow = (direction: 1 | -1) => {
      if (!rows.length) return
      playMetroXSound('browse')
      setRowIndex((current) => (current + direction + rows.length) % rows.length)
    }

    const adjustRowAt = (index: number, direction: 1 | -1) => {
      const row = rows[index]
      if (!row?.adjust) return
      const sound = row.sound ?? 'browse'
      if (sound !== 'none') playMetroXSound(sound)
      row.adjust(direction)
    }

    const activateRowAt = (index: number) => {
      const row = rows[index]
      if (!row) return
      const sound = row.sound ?? (row.kind === 'action' ? 'confirm' : 'browse')
      if (sound !== 'none') playMetroXSound(sound)
      row.activate()
    }

    const changeSection = (direction: 1 | -1) => {
      playMetroXSound('browse')
      const index = SECTIONS.findIndex((entry) => entry.key === section)
      setSection(SECTIONS[(index + direction + SECTIONS.length) % SECTIONS.length].key)
    }

    const selectSection = (key: SettingsSection) => {
      if (key === section) return
      playMetroXSound('browse')
      setSection(key)
    }

    const handleCommand = useCallback(
      (command: MetroXSettingsCommand) => {
        if (command.type === 'back') closeSettings()
        else if (command.type === 'section') changeSection(command.direction)
        else if (command.type === 'move') moveRow(command.direction)
        else if (command.type === 'adjust') adjustRowAt(rowIndex, command.direction)
        else activateRowAt(rowIndex)
      },
      // Row handlers close over current preferences and system state.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        closeSettings,
        section,
        rowIndex,
        rows,
        preferences,
        runOnStartup,
        startMinimized,
        launchIntoMetroX,
        update,
        updateBusy,
        theme,
      ],
    )

    useImperativeHandle(ref, () => ({ handleCommand }), [handleCommand])

    useEffect(() => {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented) return
        const target = event.target instanceof HTMLElement ? event.target : null
        if (target && /^(input|textarea|select)$/i.test(target.tagName)) return
        if (event.key === 'Escape' || event.key === 'Backspace') {
          event.preventDefault()
          closeSettings()
          return
        }
        if (event.key === 'Tab') {
          event.preventDefault()
          changeSection(event.shiftKey ? -1 : 1)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          moveRow(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          adjustRowAt(rowIndex, event.key === 'ArrowRight' ? 1 : -1)
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          if (target?.closest('button')) return
          event.preventDefault()
          activateRowAt(rowIndex)
        }
      }
      window.addEventListener('keydown', onKeyDown)
      return () => window.removeEventListener('keydown', onKeyDown)
    })

    const activeSection = SECTIONS.find((entry) => entry.key === section) ?? SECTIONS[0]

    const previewArt =
      previewGame?.screenshots?.[0] || previewGame?.coverUrl || ''
    const previewTitle = previewGame?.title ?? 'YOUR LIBRARY'
    const previewDescription =
      previewGame?.description?.trim() ||
      'A fullscreen, controller-first way to play. Customize the accent, backdrop, HUD, and shelf right here.'
    const previewGenres = (previewGame?.genres?.filter(Boolean) ?? []).slice(0, 2)
    const previewGenreList = previewGenres.length > 0 ? previewGenres : ['ACTION', 'ADVENTURE']
    const previewHours = Math.max(0, Math.round((previewGame?.totalPlaySeconds ?? 0) / 360) / 10)
    const unlocked = previewGame?.achievements?.filter((entry) => entry.unlockedAt).length ?? 0
    const achievements = previewGame?.achievements?.length ?? 0
    const metaParts = [
      `${previewHours > 0 ? previewHours : 0}H PLAYED`,
      'LAST PLAYED TODAY',
      achievements > 0 ? `${unlocked}/${achievements} TROPHIES` : '0 TROPHIES',
    ]
    const metroPreview = preferences.metroxTheme === 'metro'

    return (
      <div
        ref={layerRef}
        className="metrox-settings-layer"
        data-metrox-theme={preferences.metroxTheme}
        role="dialog"
        aria-modal="true"
        aria-label="MetroX control deck"
        tabIndex={-1}
      >
        {previewArt && (
          <div
            className="metrox-settings-ambient"
            style={{ backgroundImage: `url("${previewArt}")` }}
            aria-hidden="true"
          />
        )}

        <header className="metrox-settings-bar">
          <button className="metrox-settings-back" onClick={closeSettings}>
            {controller ? (
              <ControllerGlyph kind={controller.kind} button="back" />
            ) : (
              <span className="metrox-key">ESC</span>
            )}
            BACK
          </button>
          <div className="metrox-settings-title">
            <span>METROX CONTROL DECK</span>
            <h1>CUSTOMIZE METROX</h1>
          </div>
          <div className="metrox-settings-meta">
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
            <span>v{appVersion}</span>
          </div>
        </header>

        <nav className="metrox-settings-tabs" aria-label="MetroX settings sections">
          {SECTIONS.map((entry, index) => (
            <button
              key={entry.key}
              className={`metrox-settings-tab ${section === entry.key ? 'active' : ''}`}
              onClick={() => selectSection(entry.key)}
              aria-current={section === entry.key ? 'page' : undefined}
            >
              <span className="metrox-settings-tab-index">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="metrox-settings-tab-copy">
                <strong>{entry.label}</strong>
                <span>{entry.hint}</span>
              </span>
            </button>
          ))}
        </nav>

        <div className="metrox-settings-body">
          <div className="metrox-settings-main" ref={mainRef}>
            <div className="metrox-settings-panel-head">
              <h2>{activeSection.label}</h2>
              <p>{activeSection.description}</p>
            </div>

            {section === 'system' && (
              <div className="metrox-settings-info">
                <div>
                  <span>INSTALLED VERSION</span>
                  <strong>v{update?.currentVersion ?? appVersion}</strong>
                </div>
                <div>
                  <span>STARTUP</span>
                  <strong>
                    {startupBlocked ? 'BLOCKED BY WINDOWS' : runOnStartup ? 'ENABLED' : 'OFF'}
                  </strong>
                </div>
                <div>
                  <span>ACTIVE PROFILE</span>
                  <strong>{profileName}</strong>
                </div>
              </div>
            )}

            {startupBlocked && section === 'system' && (
              <p className="metrox-settings-note">
                Windows has this startup item disabled in Task Manager. Turn Run on startup off and
                on again to re-enable it.
              </p>
            )}

            <div className="metrox-settings-rows">
              {rows.map((row, index) => (
                <button
                  key={row.key}
                  type="button"
                  className={`metrox-setting-row ${row.kind} ${
                    index === rowIndex ? 'active' : ''
                  }`}
                  onClick={() => {
                    setRowIndex(index)
                    activateRowAt(index)
                  }}
                  onMouseEnter={() => setRowIndex(index)}
                >
                  <span className="metrox-setting-copy">
                    <strong>{row.label}</strong>
                    <span>{row.description}</span>
                  </span>
                  <span className="metrox-setting-value">
                    {row.adjust && (
                      <span className="metrox-setting-chevron" aria-hidden="true">
                        ‹
                      </span>
                    )}
                    {row.value}
                    {row.adjust && (
                      <span className="metrox-setting-chevron" aria-hidden="true">
                        ›
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>

            {notice && <p className="metrox-settings-note">{notice}</p>}
          </div>

          <aside className="metrox-settings-preview">
            <div className="metrox-settings-preview-head">
              <span>LIVE PREVIEW</span>
              <span className="metrox-settings-preview-live">
                <i />
                LIVE
              </span>
            </div>

            <div
              className="metrox-preview"
              data-metrox-theme={preferences.metroxTheme}
              data-backdrop={preferences.backdrop}
              data-art-brightness={preferences.artBrightness}
              data-title-size={preferences.titleSize}
              data-card-size={preferences.cardSize}
              data-clock-size={preferences.clockSize}
              data-hint-size={preferences.hintSize}
              data-shelf={preferences.showShelf ? 'on' : 'off'}
              data-motion={preferences.motion}
              style={
                previewArt
                  ? ({ '--metrox-preview-art': `url("${previewArt}")` } as CSSProperties)
                  : undefined
              }
              aria-hidden="true"
            >
              {!metroPreview && previewArt && (
                <div
                  className="metrox-preview-art"
                  style={{ backgroundImage: `url("${previewArt}")` }}
                />
              )}
              {!metroPreview && <div className="metrox-preview-shade" />}
              <div className="metrox-preview-ui">
                {metroPreview ? (
                  <>
                    <div className="metrox-preview-nav">
                      <span>home</span>
                      <span>favorites</span>
                      <b>games</b>
                      <span>recent</span>
                      <span>library</span>
                      <span>settings</span>
                    </div>

                    <div className="metrox-preview-bar-right">
                      {preferences.showClock && <em>18:42</em>}
                      {preferences.showProfile && (
                        <>
                          <span className="metrox-preview-account">
                            <strong>{profileName || 'Player'}</strong>
                            <span>{preferences.showClock ? 'offline · 18:42' : 'offline'}</span>
                          </span>
                          <b
                            className="metrox-preview-profile"
                            style={{ background: profileColor }}
                          />
                        </>
                      )}
                    </div>

                    {preferences.showShelf && (
                      <div className="metrox-preview-peek left">
                        <span className="metrox-preview-hub green faded">
                          <i className="metrox-preview-glyph">{METRO_ICONS.clock}</i>
                          <em>Recent</em>
                        </span>
                        <span className="metrox-preview-hub dark">
                          <i className="metrox-preview-glyph">{METRO_ICONS.grid}</i>
                          <em>Library</em>
                        </span>
                      </div>
                    )}

                    <div
                      className={`metrox-preview-board${preferences.showShelf ? '' : ' no-shelf'}`}
                    >
                      <div className="metrox-preview-hubcol">
                        <span className="metrox-preview-hub green active">
                          <i className="metrox-preview-glyph">{METRO_ICONS.pad}</i>
                          <em>My Games</em>
                        </span>
                        <span className="metrox-preview-hub green">
                          <i className="metrox-preview-glyph">{METRO_ICONS.star}</i>
                          <em>
                            Favorite
                            <br />
                            Games
                          </em>
                        </span>
                      </div>

                      <div className="metrox-preview-stage">
                        <strong className="metrox-preview-title">{previewTitle}</strong>
                        {preferences.showMeta && (
                          <span className="metrox-preview-meta">{metaParts.join(' · ')}</span>
                        )}
                        {preferences.showDescription && (
                          <p className="metrox-preview-desc">{previewDescription}</p>
                        )}
                        {preferences.showGenres && (
                          <span className="metrox-preview-genres">
                            {previewGenreList.map((genre) => (
                              <em key={genre}>{genre}</em>
                            ))}
                          </span>
                        )}
                      </div>

                      {preferences.showShelf && (
                        <div className="metrox-preview-shelf">
                          <span
                            className="metrox-preview-card"
                            style={
                              previewArt ? { backgroundImage: `url("${previewArt}")` } : undefined
                            }
                          >
                            <em>Game Two</em>
                          </span>
                          <span
                            className="metrox-preview-card"
                            style={
                              previewArt ? { backgroundImage: `url("${previewArt}")` } : undefined
                            }
                          >
                            <em>Game Three</em>
                          </span>
                        </div>
                      )}
                    </div>

                    {preferences.showShelf && (
                      <div className="metrox-preview-peek right">
                        <span className="metrox-preview-hub green faded">
                          <i className="metrox-preview-glyph">{METRO_ICONS.gear}</i>
                          <em>Settings</em>
                        </span>
                        <span className="metrox-preview-hub green faded">
                          <i className="metrox-preview-glyph">{METRO_ICONS.bag}</i>
                          <em>Add Game</em>
                        </span>
                      </div>
                    )}

                  </>
                ) : (
                  <>
                    <div className="metrox-preview-bar">
                      <span className="metrox-preview-brand">
                        <i />
                        METRO<span>X</span>
                      </span>
                      <span className="metrox-preview-tabs">
                        <em>HOME</em>
                        <em>FAVORITES</em>
                        <b>GAME SHELF</b>
                        <em>RECENT</em>
                      </span>
                      <span className="metrox-preview-bar-right">
                        {preferences.showClock && <em>18:42</em>}
                        {preferences.showProfile && (
                          <b
                            className="metrox-preview-profile"
                            style={{ background: profileColor }}
                          >
                            {initials(profileName)}
                          </b>
                        )}
                        <i className="metrox-preview-gear" />
                      </span>
                    </div>

                    <div className="metrox-preview-stage">
                      <span className="metrox-preview-eyebrow">READY TO PLAY</span>
                      <strong className="metrox-preview-title">{previewTitle}</strong>
                      {preferences.showMeta && (
                        <span className="metrox-preview-meta">{metaParts.join(' · ')}</span>
                      )}
                      {preferences.showDescription && (
                        <p className="metrox-preview-desc">{previewDescription}</p>
                      )}
                      {preferences.showGenres && (
                        <span className="metrox-preview-genres">
                          {previewGenreList.map((genre) => (
                            <em key={genre}>{genre}</em>
                          ))}
                        </span>
                      )}
                      <span className="metrox-preview-actions">
                        <b>▶ PLAY</b>
                        <i>☆</i>
                      </span>
                    </div>

                    {preferences.showShelf && (
                      <div className="metrox-preview-shelf">
                        {[0, 1, 2].map((index) => (
                          <span
                            key={index}
                            className={`metrox-preview-card ${index === 1 ? 'active' : ''}`}
                            style={
                              previewArt ? { backgroundImage: `url("${previewArt}")` } : undefined
                            }
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="metrox-settings-preview-foot">
              <span>METROX THEME</span>
              <strong>{metroxThemeDef.label}</strong>
              <span>METROX ACCENT</span>
              <strong>{accentDef.label}</strong>
            </div>
            <p className="metrox-settings-preview-note">
              Changes apply instantly to MetroX. Press BACK to see your layout fullscreen.
            </p>
          </aside>
        </div>

        <footer className="metrox-settings-foot">
          <span className="metrox-settings-foot-label">METROX · CONSOLE CONTROL DECK</span>
          <div className="metrox-settings-hints">
            {controller ? (
              <>
                <div className="metrox-hint">
                  <ControllerGlyph kind={controller.kind} button="dpadUp" />
                  <ControllerGlyph kind={controller.kind} button="dpadDown" />
                  <span>NAVIGATE</span>
                </div>
                <div className="metrox-hint">
                  <ControllerGlyph kind={controller.kind} button="dpadLeft" />
                  <ControllerGlyph kind={controller.kind} button="dpadRight" />
                  <span>CHANGE</span>
                </div>
                <div className="metrox-hint">
                  <ControllerGlyph kind={controller.kind} button="confirm" />
                  <span>SELECT</span>
                </div>
                <div className="metrox-hint">
                  <ControllerGlyph kind={controller.kind} button="bumperLeft" />
                  <ControllerGlyph kind={controller.kind} button="bumperRight" />
                  <span>SECTION</span>
                </div>
                <div className="metrox-hint">
                  <ControllerGlyph kind={controller.kind} button="back" />
                  <span>BACK</span>
                </div>
              </>
            ) : (
              <>
                <div className="metrox-hint">
                  <kbd>▲</kbd>
                  <kbd>▼</kbd>
                  <span>NAVIGATE</span>
                </div>
                <div className="metrox-hint">
                  <kbd>◀</kbd>
                  <kbd>▶</kbd>
                  <span>CHANGE</span>
                </div>
                <div className="metrox-hint">
                  <kbd>↵</kbd>
                  <span>SELECT</span>
                </div>
                <div className="metrox-hint">
                  <kbd>TAB</kbd>
                  <span>SECTION</span>
                </div>
                <div className="metrox-hint">
                  <kbd>ESC</kbd>
                  <span>BACK</span>
                </div>
              </>
            )}
          </div>
        </footer>
      </div>
    )
  },
)

export default MetroXSettings
