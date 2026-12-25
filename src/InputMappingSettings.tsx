import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import {
  INPUT_BUTTONS,
  INPUT_TEMPLATES,
  KEY_OPTIONS,
  MOUSE_BUTTON_OPTIONS,
  PAD_BUTTON_OPTIONS,
  applyTemplate,
  cloneProfile,
  createTemplateProfile,
  makeProfileId,
  normalizeInputConfig,
} from './input-profiles'
import type {
  BindingMode,
  ButtonBinding,
  ControllerProfile,
  InputButtonName,
  InputConfig,
  ProfileTemplate,
  StickConfig,
  StickMode,
  TriggerConfig,
  TriggerMode,
} from './input-profiles'
import type { Game, InputServiceStatus } from './types'

type TemplateChoice = Exclude<ProfileTemplate, 'custom'>

function defaultBindingValue(mode: BindingMode, input: InputButtonName, current: string) {
  if (mode === 'none') return ''
  if (mode === 'pad') {
    if (PAD_BUTTON_OPTIONS.some((option) => option.value === current)) return current
    return PAD_BUTTON_OPTIONS.find((option) => option.value === input)?.value ?? 'A'
  }
  if (mode === 'key') {
    return KEY_OPTIONS.some((option) => option.value === current) ? current : 'SPACE'
  }
  return MOUSE_BUTTON_OPTIONS.some((option) => option.value === current) ? current : 'left'
}

function templateLabel(template: ProfileTemplate) {
  return INPUT_TEMPLATES.find((entry) => entry.id === template)?.label ?? 'CUSTOM'
}

function templateChoiceFor(profile: ControllerProfile): TemplateChoice {
  return profile.template === 'keyboard-mouse' || profile.template === 'hybrid'
    ? profile.template
    : 'gamepad'
}

function BindingValueSelect({
  mode,
  value,
  input,
  onChange,
}: {
  mode: BindingMode
  value: string
  input: InputButtonName
  onChange: (value: string) => void
}) {
  if (mode === 'none') return <span className="input-binding-none">No output</span>
  const options =
    mode === 'pad' ? PAD_BUTTON_OPTIONS : mode === 'key' ? KEY_OPTIONS : MOUSE_BUTTON_OPTIONS
  return (
    <select
      className="input-select"
      value={options.some((option) => option.value === value) ? value : ''}
      onChange={(event) => onChange(event.target.value)}
      aria-label={`${input} output`}
    >
      <option value="">Choose…</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

export default function InputMappingSettings({
  onConfigChange,
}: {
  onConfigChange?: (config: InputConfig) => void
} = {}) {
  const onConfigChangeRef = useRef(onConfigChange)
  onConfigChangeRef.current = onConfigChange
  const [config, setConfig] = useState<InputConfig | null>(null)
  const [status, setStatus] = useState<InputServiceStatus | null>(null)
  const [games, setGames] = useState<Game[]>([])
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null)
  const [templateChoice, setTemplateChoice] = useState<TemplateChoice>('gamepad')
  const [saveLabel, setSaveLabel] = useState('Loaded')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const saveSequence = useRef(0)
  const loaded = useRef(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [loadedConfig, loadedStatus, profiles] = await Promise.all([
          api.getInputConfig(),
          api.getInputStatus().catch(() => null),
          api.getProfiles(),
        ])
        let library: Game[] = []
        try {
          library = await api.getLibrary(profiles.activeId)
        } catch {
          library = []
        }
        if (cancelled) return
        const configValue = normalizeInputConfig(loadedConfig)
        setConfig(configValue)
        onConfigChangeRef.current?.(configValue)
        setStatus(loadedStatus)
        setGames([...library].sort((a, b) => a.title.localeCompare(b.title)))
        setSelectedProfileId(configValue.profiles[0]?.id ?? null)
        setSaveLabel('Saved')
        loaded.current = true
      } catch {
        if (!cancelled) setSaveLabel('Could not load controller profiles')
      }
    }
    void load()
    const timer = window.setInterval(() => {
      api
        .getInputStatus()
        .then((next) => {
          if (!cancelled) setStatus(next)
        })
        .catch(() => undefined)
    }, 2500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  const selectedProfile =
    config?.profiles.find((profile) => profile.id === selectedProfileId) ?? config?.profiles[0] ?? null

  useEffect(() => {
    if (selectedProfile) {
      setTemplateChoice(templateChoiceFor(selectedProfile))
    }
  }, [selectedProfile?.id])

  const save = (next: InputConfig, note?: string) => {
    setConfig(next)
    onConfigChangeRef.current?.(next)
    setSaveLabel('Saving…')
    const sequence = ++saveSequence.current
    api
      .saveInputConfig(next)
      .then(() => {
        if (saveSequence.current === sequence) setSaveLabel('Saved')
      })
      .catch(() => {
        if (saveSequence.current === sequence) setSaveLabel('Could not save')
      })
    if (note) setMessage(note)
  }

  const patchProfile = (profileId: string, patch: Partial<ControllerProfile>, note?: string) => {
    if (!config) return
    save(
      {
        ...config,
        profiles: config.profiles.map((profile) =>
          profile.id === profileId ? { ...profile, ...patch } : profile,
        ),
      },
      note,
    )
  }

  const patchButton = (profile: ControllerProfile, input: InputButtonName, next: ButtonBinding) => {
    patchProfile(profile.id, { buttons: { ...profile.buttons, [input]: next } })
  }

  const patchStick = (
    profile: ControllerProfile,
    side: 'leftStick' | 'rightStick',
    patch: Partial<StickConfig>,
  ) => {
    patchProfile(profile.id, { [side]: { ...profile[side], ...patch } })
  }

  const patchTrigger = (
    profile: ControllerProfile,
    side: 'leftTrigger' | 'rightTrigger',
    patch: Partial<TriggerConfig>,
  ) => {
    patchProfile(profile.id, { [side]: { ...profile[side], ...patch } })
  }

  const addProfile = (duplicate: boolean) => {
    if (!config) return
    let profile: ControllerProfile
    if (duplicate && selectedProfile) {
      profile = cloneProfile(selectedProfile)
    } else {
      profile = createTemplateProfile('gamepad', makeProfileId(), 'Custom Profile')
    }
    const next = { ...config, profiles: [...config.profiles, profile] }
    setSelectedProfileId(profile.id)
    save(next, duplicate ? `Duplicated ${selectedProfile?.name ?? 'profile'}.` : 'New profile created.')
  }

  const removeProfile = () => {
    if (!config || !selectedProfile || config.profiles.length <= 1) return
    const removedId = selectedProfile.id
    const remaining = config.profiles.filter((profile) => profile.id !== removedId)
    const fallbackId = remaining[0].id
    const gameProfiles = { ...config.gameProfiles }
    for (const [gameId, profileId] of Object.entries(gameProfiles)) {
      if (profileId === removedId) delete gameProfiles[gameId]
    }
    const next: InputConfig = {
      ...config,
      profiles: remaining,
      globalProfileId: config.globalProfileId === removedId ? fallbackId : config.globalProfileId,
      gameProfiles,
    }
    setSelectedProfileId(fallbackId)
    save(next, `Deleted ${selectedProfile.name}.`)
  }

  const installDrivers = async () => {
    if (busy) return
    setBusy(true)
    setMessage('Installing ViGEmBus and HidHide. Approve the Windows prompt if one appears…')
    try {
      await api.installInputDrivers()
      const next = await api.getInputStatus().catch(() => null)
      if (next) setStatus(next)
      setMessage('Driver setup finished. Driver status refreshed. Reconnect any connected controllers if hiding has no effect yet.')
    } catch {
      setMessage('Driver installation could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  if (!config) {
    return (
      <div className="input-settings">
        <h2>METRO INPUT</h2>
        <p className="muted-copy settings-copy">{saveLabel}</p>
      </div>
    )
  }

  const drivers = status?.drivers
  const active = status?.active
  const driverReady = Boolean(drivers?.vigem && drivers?.hidHide)
  const profile = selectedProfile

  return (
    <div className="input-settings">
      <div className="input-heading-row">
        <div>
          <h2>METRO INPUT</h2>
          <p className="muted-copy settings-copy">
            A Steam Input-style controller layer for games launched from Metro. Choose a profile per
            game (or use the default); profiles can present a virtual Xbox 360 controller, keyboard
            and mouse, or both while the game runs. Only active for games started from Metro. Games
            with no native controller support are skipped automatically so no controller is pushed
            to them. Games with native PlayStation controller support are skipped by default so the
            controller is passed through natively and the game keeps its PlayStation button icons;
            an explicit per-game choice overrides both automatic modes.
          </p>
        </div>
        <span className={`input-save-state is-${saveLabel.toLowerCase().replace(/[^a-z]/g, '')}`}>
          {saveLabel}
        </span>
      </div>

      <div className="input-status-grid">
        <div className={`input-status-card ${config.enabled ? 'is-on' : ''}`}>
          <span>METRO INPUT</span>
          <strong>{config.enabled ? 'ENABLED' : 'DISABLED'}</strong>
          <button className="secondary-button input-small-button" onClick={() => save({ ...config, enabled: !config.enabled })}>
            {config.enabled ? 'TURN OFF' : 'TURN ON'}
          </button>
        </div>
        <div className={`input-status-card ${drivers?.vigem ? 'is-on' : 'is-warn'}`}>
          <span>ViGEmBus DRIVER</span>
          <strong>{drivers?.vigem ? 'INSTALLED' : 'MISSING'}</strong>
          <small>Virtual Xbox 360 controller</small>
        </div>
        <div className={`input-status-card ${drivers?.hidHide ? 'is-on' : 'is-warn'}`}>
          <span>HIDHIDE DRIVER</span>
          <strong>{drivers?.hidHide ? 'INSTALLED' : 'MISSING'}</strong>
          <small>Hides the physical pad from games</small>
        </div>
        <div className={`input-status-card ${drivers?.helper && drivers?.sdl ? 'is-on' : 'is-warn'}`}>
          <span>METRO INPUT HELPER</span>
          <strong>{drivers?.helper && drivers?.sdl ? 'READY' : 'MISSING'}</strong>
          <small>SDL3 capture + keyboard/mouse output</small>
        </div>
      </div>

      {!driverReady && (
        <div className="input-driver-banner">
          <div>
            <strong>Controller drivers are not fully installed.</strong>
            <p>
              Metro installs the bundled ViGEmBus and HidHide drivers automatically during setup.
              If they are still missing, install them here with Windows administrator approval, then
              reconnect any controller that was connected during setup (or restart Windows) so
              HidHide can filter it. The game still launches without the drivers.
            </p>
          </div>
          <button className="primary-button" disabled={busy} onClick={() => void installDrivers()}>
            {busy ? 'INSTALLING…' : 'INSTALL DRIVERS'}
          </button>
        </div>
      )}
      {active && (
        <div className="input-active-banner">
          <strong>ACTIVE</strong>
          <span>
            {active.gameTitle || active.gameId} · {active.profileName} · controller:{' '}
            {active.controller ?? 'none'} · virtual pad: {active.virtual ? 'on' : 'off'} · hidden pads:{' '}
            {active.hiddenDevices?.length ?? 0}
          </span>
        </div>
      )}
      {message && <p className="input-inline-message">{message}</p>}

      <div className="input-section-block">
        <h3>GAME PROFILES</h3>
        <div className="input-assignment-row input-assignment-default">
          <label htmlFor="input-default-profile">Default profile</label>
          <select
            id="input-default-profile"
            className="input-select"
            value={config.globalProfileId}
            onChange={(event) => save({ ...config, globalProfileId: event.target.value })}
          >
            <option value="none">Off — no controller mapping</option>
            {config.profiles.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <span className="input-assignment-hint">Used by games without their own selection</span>
        </div>
        <div className="input-game-list">
          {games.length === 0 && <p className="muted-copy">Add games to your library to assign per-game profiles.</p>}
          {games.map((game) => {
            const selection = config.gameProfiles[game.id] ?? 'default'
            const nativePlaystation = game.playstationSupport === true
            const autoOff =
              game.controllerSupport === 'none' || (nativePlaystation && selection === 'default')
            const supportHint =
              game.controllerSupport === 'none'
                ? selection === 'default'
                  ? 'No native controller support: Metro Input is off (no controller is pushed)'
                  : 'No native controller support: explicit profile override'
                : nativePlaystation
                  ? selection === 'default'
                    ? 'Native PlayStation controller support: Metro Input is off (controller passed through natively)'
                    : 'Native PlayStation controller support: explicit profile override'
                  : game.controllerSupport === 'full'
                    ? 'Native controller support'
                    : game.controllerSupport === 'partial'
                      ? 'Partial controller support'
                      : ''
            return (
              <div className="input-assignment-row" key={game.id}>
                <label htmlFor={`input-game-${game.id}`} title={game.title}>
                  {game.title}
                </label>
                <select
                  id={`input-game-${game.id}`}
                  className="input-select"
                  value={selection}
                  onChange={(event) => {
                    const gameProfiles = { ...config.gameProfiles }
                    if (event.target.value === 'default') delete gameProfiles[game.id]
                    else gameProfiles[game.id] = event.target.value
                    save({ ...config, gameProfiles })
                  }}
                >
                  <option value="default">Use default</option>
                  <option value="none">Off</option>
                  {config.profiles.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <span
                  className={`input-assignment-hint${
                    autoOff ? (game.controllerSupport === 'none' ? ' is-kbm' : ' is-auto-off') : ''
                  }`}
                >
                  {supportHint}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="input-section-block">
        <div className="input-profile-toolbar">
          <h3>PROFILE EDITOR</h3>
          <div className="input-profile-actions">
            <select
              className="input-select"
              value={profile?.id ?? ''}
              onChange={(event) => setSelectedProfileId(event.target.value)}
              aria-label="Profile to edit"
            >
              {config.profiles.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} · {templateLabel(entry.template)}
                </option>
              ))}
            </select>
            <button className="secondary-button input-small-button" onClick={() => addProfile(false)}>
              NEW
            </button>
            <button className="secondary-button input-small-button" onClick={() => addProfile(true)}>
              DUPLICATE
            </button>
            <button
              className="secondary-button input-small-button"
              disabled={config.profiles.length <= 1}
              onClick={removeProfile}
            >
              DELETE
            </button>
          </div>
        </div>

        {profile && (
          <>
            <div className="input-profile-meta">
              <label>
                Profile name
                <input
                  className="input-text"
                  value={profile.name}
                  maxLength={60}
                  onChange={(event) => patchProfile(profile.id, { name: event.target.value })}
                />
              </label>
              <label>
                Virtual controller
                <select
                  className="input-select"
                  value={profile.virtualController}
                  onChange={(event) =>
                    patchProfile(profile.id, {
                      virtualController: event.target.value === 'none' ? 'none' : 'xbox360',
                    })
                  }
                >
                  <option value="xbox360">Xbox 360 controller (ViGEmBus)</option>
                  <option value="none">None — keyboard &amp; mouse only</option>
                </select>
              </label>
              <label>
                Start from template
                <div className="input-template-apply">
                  <select
                    className="input-select"
                    value={templateChoice}
                    onChange={(event) => setTemplateChoice(event.target.value as TemplateChoice)}
                  >
                    {INPUT_TEMPLATES.filter((entry) => entry.id !== 'custom').map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secondary-button input-small-button"
                    onClick={() => {
                      if (!profile) return
                      const nextTemplate = templateChoice
                      patchProfile(profile.id, applyTemplate({ ...profile }, nextTemplate), `${templateLabel(nextTemplate)} template applied.`)
                    }}
                  >
                    APPLY
                  </button>
                </div>
              </label>
            </div>
            <p className="input-template-description">
              {INPUT_TEMPLATES.find((entry) => entry.id === templateChoice)?.description}
            </p>

            <h4>STICKS</h4>
            {(['leftStick', 'rightStick'] as const).map((side) => {
              const stick = profile[side]
              return (
                <div className="input-stick-card" key={side}>
                  <div className="input-stick-head">
                    <strong>{side === 'leftStick' ? 'Left stick' : 'Right stick'}</strong>
                    <label>
                      Mode
                      <select
                        className="input-select"
                        value={stick.mode}
                        onChange={(event) =>
                          patchStick(profile, side, { mode: event.target.value as StickMode })
                        }
                      >
                        <option value="none">Unused</option>
                        <option value="pad">Virtual stick ({side === 'leftStick' ? 'left' : 'right'})</option>
                        <option value="mouse">Mouse movement</option>
                        <option value="keys">Keyboard keys (4-way)</option>
                      </select>
                    </label>
                    <label>
                      Deadzone
                      <input
                        className="input-number"
                        type="number"
                        min={0}
                        max={0.9}
                        step={0.01}
                        value={stick.deadzone}
                        onChange={(event) =>
                          patchStick(profile, side, {
                            deadzone: Math.min(0.9, Math.max(0, Number(event.target.value) || 0)),
                          })
                        }
                      />
                    </label>
                    {stick.mode === 'mouse' && (
                      <label>
                        Sensitivity
                        <input
                          className="input-number"
                          type="number"
                          min={0.1}
                          max={10}
                          step={0.1}
                          value={stick.sensitivity}
                          onChange={(event) =>
                            patchStick(profile, side, {
                              sensitivity: Math.min(10, Math.max(0.05, Number(event.target.value) || 1)),
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                  {stick.mode === 'keys' && (
                    <div className="input-stick-keys">
                      {(['up', 'down', 'left', 'right'] as const).map((direction) => (
                        <label key={direction}>
                          {direction}
                          <select
                            className="input-select"
                            value={stick.keys[direction]}
                            onChange={(event) =>
                              patchStick(profile, side, {
                                keys: { ...stick.keys, [direction]: event.target.value },
                              })
                            }
                          >
                            <option value="">None</option>
                            {KEY_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}

            <h4>TRIGGERS</h4>
            <div className="input-trigger-row">
              {(['leftTrigger', 'rightTrigger'] as const).map((side) => {
                const trigger = profile[side]
                return (
                  <div className="input-trigger-card" key={side}>
                    <strong>{side === 'leftTrigger' ? 'Left trigger (LT / L2)' : 'Right trigger (RT / R2)'}</strong>
                    <label>
                      Mode
                      <select
                        className="input-select"
                        value={trigger.mode}
                        onChange={(event) =>
                          patchTrigger(profile, side, { mode: event.target.value as TriggerMode })
                        }
                      >
                        <option value="none">Unused</option>
                        <option value="pad">Virtual trigger</option>
                        <option value="key">Keyboard key</option>
                        <option value="mouseLeft">Mouse left click</option>
                        <option value="mouseRight">Mouse right click</option>
                      </select>
                    </label>
                    {trigger.mode === 'key' && (
                      <label>
                        Key
                        <select
                          className="input-select"
                          value={trigger.key}
                          onChange={(event) => patchTrigger(profile, side, { key: event.target.value })}
                        >
                          <option value="">Choose…</option>
                          {KEY_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {trigger.mode !== 'pad' && trigger.mode !== 'none' && (
                      <label>
                        Threshold
                        <input
                          className="input-number"
                          type="number"
                          min={0.05}
                          max={0.95}
                          step={0.05}
                          value={trigger.threshold}
                          onChange={(event) =>
                            patchTrigger(profile, side, {
                              threshold: Math.min(0.95, Math.max(0.05, Number(event.target.value) || 0.5)),
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                )
              })}
            </div>

            <h4>BUTTONS</h4>
            <div className="input-button-grid">
              {INPUT_BUTTONS.map((input) => {
                const current = profile.buttons[input.id] ?? { mode: 'none', value: '' }
                return (
                  <div className="input-binding-row" key={input.id}>
                    <span className="input-binding-label">{input.label}</span>
                    <select
                      className="input-select"
                      value={current.mode}
                      onChange={(event) => {
                        const mode = event.target.value as BindingMode
                        patchButton(profile, input.id, {
                          mode,
                          value: defaultBindingValue(mode, input.id, current.value),
                        })
                      }}
                      aria-label={`${input.label} mode`}
                    >
                      <option value="pad">Virtual pad button</option>
                      <option value="key">Keyboard key</option>
                      <option value="mouse">Mouse button / wheel</option>
                      <option value="none">Unused</option>
                    </select>
                    <BindingValueSelect
                      mode={current.mode}
                      value={current.value}
                      input={input.id}
                      onChange={(value) => patchButton(profile, input.id, { ...current, value })}
                    />
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
