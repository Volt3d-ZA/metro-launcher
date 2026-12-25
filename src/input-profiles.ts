/**
 * Metro Input: Steam Input-style controller profiles and mapping templates.
 *
 * A profile describes how a physical gamepad is translated while a game
 * launched from Metro is running: physical buttons/sticks/triggers can drive
 * a virtual Xbox 360 controller (ViGEmBus), keyboard keys and mouse
 * movement/buttons (SendInput). The native MetroInput helper executes the
 * mapping; this module owns the shared schema, templates and sanitization.
 */

export type InputButtonName =
  | 'A'
  | 'B'
  | 'X'
  | 'Y'
  | 'LB'
  | 'RB'
  | 'Back'
  | 'Start'
  | 'L3'
  | 'R3'
  | 'Up'
  | 'Down'
  | 'Left'
  | 'Right'
  | 'Guide'
  | 'Share'
  | 'Touchpad'

export type BindingMode = 'pad' | 'key' | 'mouse' | 'none'
export type StickMode = 'pad' | 'mouse' | 'keys' | 'none'
export type TriggerMode = 'pad' | 'key' | 'mouseLeft' | 'mouseRight' | 'none'
export type VirtualControllerType = 'xbox360' | 'none'
export type ProfileTemplate = 'gamepad' | 'keyboard-mouse' | 'hybrid' | 'custom'

export interface ButtonBinding {
  mode: BindingMode
  value: string
}

export interface StickConfig {
  mode: StickMode
  deadzone: number
  sensitivity: number
  keys: { up: string; down: string; left: string; right: string }
}

export interface TriggerConfig {
  mode: TriggerMode
  key: string
  threshold: number
}

export interface ControllerProfile {
  id: string
  name: string
  template: ProfileTemplate
  virtualController: VirtualControllerType
  buttons: Record<InputButtonName, ButtonBinding>
  leftStick: StickConfig
  rightStick: StickConfig
  leftTrigger: TriggerConfig
  rightTrigger: TriggerConfig
  shiftButton: 'none' | InputButtonName
  shiftButtons: Partial<Record<InputButtonName, ButtonBinding>>
}

export interface InputConfig {
  version: 1
  enabled: boolean
  profiles: ControllerProfile[]
  globalProfileId: string
  gameProfiles: Record<string, string>
  updatedAt?: string
}

export const INPUT_TEMPLATES: { id: ProfileTemplate; label: string; description: string }[] = [
  {
    id: 'gamepad',
    label: 'GAMEPAD',
    description: 'Presents the controller as a virtual Xbox 360 pad. Use it to remap buttons or pass everything through.',
  },
  {
    id: 'keyboard-mouse',
    label: 'KEYBOARD & MOUSE',
    description: 'Left stick drives WASD, right stick moves the mouse, triggers are right/left click. No virtual pad.',
  },
  {
    id: 'hybrid',
    label: 'HYBRID',
    description: 'Gamepad buttons and left stick with mouse aiming on the right stick and mouse clicks on the triggers.',
  },
  {
    id: 'custom',
    label: 'CUSTOM',
    description: 'A profile with custom bindings.',
  },
]

// Physical controller inputs and how they read on screen.
export const INPUT_BUTTONS: { id: InputButtonName; label: string }[] = [
  { id: 'A', label: 'A / Cross' },
  { id: 'B', label: 'B / Circle' },
  { id: 'X', label: 'X / Square' },
  { id: 'Y', label: 'Y / Triangle' },
  { id: 'LB', label: 'LB / L1' },
  { id: 'RB', label: 'RB / R1' },
  { id: 'Back', label: 'Back / Share / Create' },
  { id: 'Start', label: 'Start / Options' },
  { id: 'L3', label: 'L3 (left stick click)' },
  { id: 'R3', label: 'R3 (right stick click)' },
  { id: 'Up', label: 'D-pad Up' },
  { id: 'Down', label: 'D-pad Down' },
  { id: 'Left', label: 'D-pad Left' },
  { id: 'Right', label: 'D-pad Right' },
  { id: 'Guide', label: 'Guide / PS button' },
  { id: 'Share', label: 'Share / Mic button' },
  { id: 'Touchpad', label: 'Touchpad click' },
]

export const PAD_BUTTON_OPTIONS: { value: string; label: string }[] = [
  { value: 'A', label: 'A (Cross)' },
  { value: 'B', label: 'B (Circle)' },
  { value: 'X', label: 'X (Square)' },
  { value: 'Y', label: 'Y (Triangle)' },
  { value: 'LB', label: 'LB (L1)' },
  { value: 'RB', label: 'RB (R1)' },
  { value: 'Back', label: 'Back / Share' },
  { value: 'Start', label: 'Start / Options' },
  { value: 'L3', label: 'L3' },
  { value: 'R3', label: 'R3' },
  { value: 'Up', label: 'D-pad Up' },
  { value: 'Down', label: 'D-pad Down' },
  { value: 'Left', label: 'D-pad Left' },
  { value: 'Right', label: 'D-pad Right' },
  { value: 'Guide', label: 'Guide / PS' },
]

export const MOUSE_BUTTON_OPTIONS: { value: string; label: string }[] = [
  { value: 'left', label: 'Left click' },
  { value: 'right', label: 'Right click' },
  { value: 'middle', label: 'Middle click' },
  { value: 'back', label: 'Mouse back' },
  { value: 'forward', label: 'Mouse forward' },
  { value: 'wheelUp', label: 'Wheel up' },
  { value: 'wheelDown', label: 'Wheel down' },
]

// Keys supported by the native injector (scancode based for DirectInput games).
export const KEY_OPTIONS: { value: string; label: string }[] = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => ({ value: letter, label: letter })),
  ...'0123456789'.split('').map((digit) => ({ value: digit, label: digit })),
  { value: 'SPACE', label: 'Space' },
  { value: 'ENTER', label: 'Enter' },
  { value: 'ESC', label: 'Escape' },
  { value: 'TAB', label: 'Tab' },
  { value: 'BACKSPACE', label: 'Backspace' },
  { value: 'SHIFT', label: 'Left Shift' },
  { value: 'CTRL', label: 'Left Ctrl' },
  { value: 'ALT', label: 'Left Alt' },
  { value: 'RCTRL', label: 'Right Ctrl' },
  { value: 'RALT', label: 'Right Alt' },
  { value: 'CAPSLOCK', label: 'Caps Lock' },
  { value: 'UP', label: 'Up arrow' },
  { value: 'DOWN', label: 'Down arrow' },
  { value: 'LEFT', label: 'Left arrow' },
  { value: 'RIGHT', label: 'Right arrow' },
  { value: 'INSERT', label: 'Insert' },
  { value: 'DELETE', label: 'Delete' },
  { value: 'HOME', label: 'Home' },
  { value: 'END', label: 'End' },
  { value: 'PAGEUP', label: 'Page Up' },
  { value: 'PAGEDOWN', label: 'Page Down' },
  { value: 'TILDE', label: '~ / `' },
  { value: 'MINUS', label: '- / _' },
  { value: 'EQUALS', label: '= / +' },
  { value: 'LBRACKET', label: '[ / {' },
  { value: 'RBRACKET', label: '] / }' },
  { value: 'BACKSLASH', label: '\\ / |' },
  { value: 'SEMICOLON', label: '; / :' },
  { value: 'APOSTROPHE', label: "' / \"" },
  { value: 'COMMA', label: ', / <' },
  { value: 'PERIOD', label: '. / >' },
  { value: 'SLASH', label: '/ / ?' },
  { value: 'PRINTSCREEN', label: 'Print Screen' },
  { value: 'PAUSE', label: 'Pause' },
  { value: 'SCROLLLOCK', label: 'Scroll Lock' },
  { value: 'NUMLOCK', label: 'Num Lock' },
  ...Array.from({ length: 12 }, (_, index) => ({
    value: `F${index + 1}`,
    label: `F${index + 1}`,
  })),
  ...Array.from({ length: 10 }, (_, index) => ({
    value: `NUM${index}`,
    label: `Numpad ${index}`,
  })),
  { value: 'NUMPLUS', label: 'Numpad +' },
  { value: 'NUMMINUS', label: 'Numpad -' },
  { value: 'NUMMULTIPLY', label: 'Numpad *' },
  { value: 'NUMDIVIDE', label: 'Numpad /' },
  { value: 'NUMDECIMAL', label: 'Numpad .' },
  { value: 'NUMENTER', label: 'Numpad Enter' },
]

const VALID_KEYS = new Set(KEY_OPTIONS.map((option) => option.value))
const VALID_MOUSE = new Set(MOUSE_BUTTON_OPTIONS.map((option) => option.value))
const VALID_PAD = new Set(PAD_BUTTON_OPTIONS.map((option) => option.value))
const VALID_INPUT_NAMES = new Set(INPUT_BUTTONS.map((option) => option.id))

export function binding(mode: BindingMode, value = ''): ButtonBinding {
  return { mode, value }
}

export function gamepadButtonBindings(): Record<InputButtonName, ButtonBinding> {
  const buttons = {} as Record<InputButtonName, ButtonBinding>
  for (const input of INPUT_BUTTONS) {
    buttons[input.id] = VALID_PAD.has(input.id)
      ? binding('pad', input.id)
      : binding('none')
  }
  return buttons
}

function padStick(): StickConfig {
  return {
    mode: 'pad',
    deadzone: 0.18,
    sensitivity: 1,
    keys: { up: '', down: '', left: '', right: '' },
  }
}

function padTrigger(): TriggerConfig {
  return { mode: 'pad', key: '', threshold: 0.5 }
}

function keyboardMouseBindings(): Record<InputButtonName, ButtonBinding> {
  return {
    A: binding('key', 'SPACE'),
    B: binding('key', 'CTRL'),
    X: binding('key', 'R'),
    Y: binding('key', 'E'),
    LB: binding('key', 'Q'),
    RB: binding('key', 'F'),
    Back: binding('key', 'TAB'),
    Start: binding('key', 'ESC'),
    L3: binding('key', 'SHIFT'),
    R3: binding('key', 'C'),
    Up: binding('key', 'UP'),
    Down: binding('key', 'DOWN'),
    Left: binding('key', 'LEFT'),
    Right: binding('key', 'RIGHT'),
    Guide: binding('none'),
    Share: binding('none'),
    Touchpad: binding('none'),
  }
}

function templateFields(template: Exclude<ProfileTemplate, 'custom'>) {
  if (template === 'keyboard-mouse') {
    return {
      template: 'keyboard-mouse' as const,
      virtualController: 'none' as const,
      buttons: keyboardMouseBindings(),
      leftStick: {
        mode: 'keys' as const,
        deadzone: 0.2,
        sensitivity: 1,
        keys: { up: 'W', down: 'S', left: 'A', right: 'D' },
      },
      rightStick: {
        mode: 'mouse' as const,
        deadzone: 0.18,
        sensitivity: 1,
        keys: { up: '', down: '', left: '', right: '' },
      },
      leftTrigger: { mode: 'mouseRight' as const, key: '', threshold: 0.35 },
      rightTrigger: { mode: 'mouseLeft' as const, key: '', threshold: 0.35 },
    }
  }
  if (template === 'hybrid') {
    return {
      template: 'hybrid' as const,
      virtualController: 'xbox360' as const,
      buttons: gamepadButtonBindings(),
      leftStick: padStick(),
      rightStick: {
        mode: 'mouse' as const,
        deadzone: 0.18,
        sensitivity: 1,
        keys: { up: '', down: '', left: '', right: '' },
      },
      leftTrigger: { mode: 'mouseRight' as const, key: '', threshold: 0.4 },
      rightTrigger: { mode: 'mouseLeft' as const, key: '', threshold: 0.4 },
    }
  }
  return {
    template: 'gamepad' as const,
    virtualController: 'xbox360' as const,
    buttons: gamepadButtonBindings(),
    leftStick: padStick(),
    rightStick: padStick(),
    leftTrigger: padTrigger(),
    rightTrigger: padTrigger(),
  }
}

export function createTemplateProfile(
  template: Exclude<ProfileTemplate, 'custom'> = 'gamepad',
  id = makeProfileId(template),
  name = defaultProfileName(template),
): ControllerProfile {
  return {
    id,
    name,
    ...templateFields(template),
    shiftButton: 'none',
    shiftButtons: {},
  }
}

export function applyTemplate(profile: ControllerProfile, template: Exclude<ProfileTemplate, 'custom'>) {
  const fields = templateFields(template)
  profile.template = template
  profile.virtualController = fields.virtualController
  profile.buttons = fields.buttons
  profile.leftStick = fields.leftStick
  profile.rightStick = fields.rightStick
  profile.leftTrigger = fields.leftTrigger
  profile.rightTrigger = fields.rightTrigger
  profile.shiftButton = 'none'
  profile.shiftButtons = {}
  return profile
}

export function defaultProfileName(template: ProfileTemplate) {
  if (template === 'keyboard-mouse') return 'Keyboard & Mouse'
  if (template === 'hybrid') return 'Hybrid'
  if (template === 'gamepad') return 'Gamepad'
  return 'Custom Profile'
}

export function makeProfileId(prefix = 'profile') {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 0x10000)
    .toString(16)
    .padStart(4, '0')}`
}

export function cloneProfile(profile: ControllerProfile, name = `${profile.name} Copy`): ControllerProfile {
  return {
    ...profile,
    id: makeProfileId('profile'),
    name,
    buttons: Object.fromEntries(
      Object.entries(profile.buttons).map(([key, value]) => [key, { ...value }]),
    ) as Record<InputButtonName, ButtonBinding>,
    leftStick: { ...profile.leftStick, keys: { ...profile.leftStick.keys } },
    rightStick: { ...profile.rightStick, keys: { ...profile.rightStick.keys } },
    leftTrigger: { ...profile.leftTrigger },
    rightTrigger: { ...profile.rightTrigger },
    shiftButtons: Object.fromEntries(
      Object.entries(profile.shiftButtons ?? {}).map(([key, value]) => [key, { ...(value as ButtonBinding) }]),
    ),
  }
}

export function defaultInputConfig(): InputConfig {
  return {
    version: 1,
    enabled: true,
    profiles: [
      createTemplateProfile('gamepad', 'metro-gamepad', 'Gamepad'),
      createTemplateProfile('keyboard-mouse', 'metro-keyboard-mouse', 'Keyboard & Mouse'),
      createTemplateProfile('hybrid', 'metro-hybrid', 'Hybrid'),
    ],
    globalProfileId: 'metro-gamepad',
    gameProfiles: {},
  }
}

function numeric(value: unknown, fallback: number, min: number, max: number) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

function cleanBinding(value: unknown, fallback: ButtonBinding): ButtonBinding {
  if (!value || typeof value !== 'object') return { ...fallback }
  const raw = value as Partial<ButtonBinding>
  const mode: BindingMode =
    raw.mode === 'pad' || raw.mode === 'key' || raw.mode === 'mouse' || raw.mode === 'none'
      ? raw.mode
      : fallback.mode
  let output = typeof raw.value === 'string' ? raw.value.trim() : fallback.value
  if (mode === 'pad' && !VALID_PAD.has(output)) output = ''
  if (mode === 'key' && !VALID_KEYS.has(output.toUpperCase())) output = ''
  if (mode === 'mouse' && !VALID_MOUSE.has(output)) output = ''
  if (mode === 'key') output = output.toUpperCase()
  return { mode, value: output }
}

function cleanStick(value: unknown, fallback: StickConfig): StickConfig {
  if (!value || typeof value !== 'object') return fallback
  const raw = value as Partial<StickConfig>
  const mode: StickMode =
    raw.mode === 'pad' || raw.mode === 'mouse' || raw.mode === 'keys' || raw.mode === 'none'
      ? raw.mode
      : fallback.mode
  const rawKeys = (raw.keys ?? {}) as Record<string, unknown>
  const cleanKey = (key: unknown, fallbackKey: string) => {
    if (key === undefined) return fallbackKey
    const name = typeof key === 'string' ? key.trim().toUpperCase() : ''
    return name && VALID_KEYS.has(name) ? name : ''
  }
  return {
    mode,
    deadzone: numeric(raw.deadzone, fallback.deadzone, 0, 0.95),
    sensitivity: numeric(raw.sensitivity, fallback.sensitivity, 0.05, 10),
    keys: {
      up: cleanKey(rawKeys.up, fallback.keys.up),
      down: cleanKey(rawKeys.down, fallback.keys.down),
      left: cleanKey(rawKeys.left, fallback.keys.left),
      right: cleanKey(rawKeys.right, fallback.keys.right),
    },
  }
}

function cleanTrigger(value: unknown, fallback: TriggerConfig): TriggerConfig {
  if (!value || typeof value !== 'object') return fallback
  const raw = value as Partial<TriggerConfig>
  const mode: TriggerMode =
    raw.mode === 'pad' ||
    raw.mode === 'key' ||
    raw.mode === 'mouseLeft' ||
    raw.mode === 'mouseRight' ||
    raw.mode === 'none'
      ? raw.mode
      : fallback.mode
  const key = typeof raw.key === 'string' && VALID_KEYS.has(raw.key.toUpperCase()) ? raw.key.toUpperCase() : ''
  return {
    mode,
    key,
    threshold: numeric(raw.threshold, fallback.threshold, 0.05, 0.95),
  }
}

function cleanProfile(value: unknown, fallbackName = 'Custom Profile'): ControllerProfile {
  const base = createTemplateProfile('gamepad', makeProfileId(), fallbackName)
  if (!value || typeof value !== 'object') return base
  const raw = value as Partial<ControllerProfile>
  const template: ProfileTemplate =
    raw.template === 'gamepad' ||
    raw.template === 'keyboard-mouse' ||
    raw.template === 'hybrid' ||
    raw.template === 'custom'
      ? raw.template
      : 'custom'
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : base.id
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : fallbackName
  const buttons = {} as Record<InputButtonName, ButtonBinding>
  const rawButtons = (raw.buttons ?? {}) as Record<string, unknown>
  for (const input of INPUT_BUTTONS) {
    buttons[input.id] = cleanBinding(rawButtons[input.id], binding('none'))
  }
  const shiftButton =
    typeof raw.shiftButton === 'string' && VALID_INPUT_NAMES.has(raw.shiftButton as InputButtonName)
      ? (raw.shiftButton as InputButtonName)
      : 'none'
  const shiftButtons: Partial<Record<InputButtonName, ButtonBinding>> = {}
  if (raw.shiftButtons && typeof raw.shiftButtons === 'object') {
    for (const [key, entry] of Object.entries(raw.shiftButtons)) {
      if (VALID_INPUT_NAMES.has(key as InputButtonName)) {
        shiftButtons[key as InputButtonName] = cleanBinding(entry, binding('none'))
      }
    }
  }
  return {
    id,
    name,
    template,
    virtualController: raw.virtualController === 'none' ? 'none' : 'xbox360',
    buttons,
    leftStick: cleanStick(raw.leftStick, base.leftStick),
    rightStick: cleanStick(raw.rightStick, base.rightStick),
    leftTrigger: cleanTrigger(raw.leftTrigger, base.leftTrigger),
    rightTrigger: cleanTrigger(raw.rightTrigger, base.rightTrigger),
    shiftButton,
    shiftButtons,
  }
}

export function normalizeInputConfig(value: unknown): InputConfig {
  const defaults = defaultInputConfig()
  if (!value || typeof value !== 'object') return defaults
  const raw = value as Partial<InputConfig>
  const profiles: ControllerProfile[] = []
  if (Array.isArray(raw.profiles)) {
    const seen = new Set<string>()
    for (const entry of raw.profiles) {
      const profile = cleanProfile(entry)
      if (seen.has(profile.id)) profile.id = makeProfileId('profile')
      seen.add(profile.id)
      profiles.push(profile)
    }
  }
  if (profiles.length === 0) profiles.push(...defaults.profiles)
  const ids = new Set(profiles.map((profile) => profile.id))
  const globalProfileId =
    typeof raw.globalProfileId === 'string' &&
    (raw.globalProfileId === 'none' || ids.has(raw.globalProfileId))
      ? raw.globalProfileId
      : profiles[0].id
  const gameProfiles: Record<string, string> = {}
  if (raw.gameProfiles && typeof raw.gameProfiles === 'object' && !Array.isArray(raw.gameProfiles)) {
    for (const [gameId, profileId] of Object.entries(raw.gameProfiles)) {
      if (!gameId || typeof profileId !== 'string') continue
      if (profileId === 'none' || profileId === 'default' || ids.has(profileId)) {
        gameProfiles[gameId] = profileId
      }
    }
  }
  return {
    version: 1,
    enabled: raw.enabled !== false,
    profiles,
    globalProfileId,
    gameProfiles,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  }
}

/** Picks the profile that should be applied when launching gameId, or null when mapping is off. */
export function resolveProfileForGame(
  config: InputConfig | null | undefined,
  gameId: string,
): ControllerProfile | null {
  if (!config || !config.enabled) return null
  const selection = config.gameProfiles?.[gameId]
  if (selection === 'none') return null
  const wanted = selection && selection !== 'default' ? selection : config.globalProfileId
  if (!wanted || wanted === 'none') return null
  return config.profiles.find((profile) => profile.id === wanted) ?? null
}

export interface MetroInputGameCapabilities {
  id: string
  controllerSupport?: 'full' | 'partial' | 'none'
  playstationSupport?: boolean
}

/**
 * Effective per-game state shown by the Metro / MetroX Metro Input toggle:
 * explicit per-game choices win, otherwise the global default applies unless
 * the game auto-skips Metro Input (KBM-only or native PlayStation support).
 */
export function isMetroInputEnabledForGame(
  config: InputConfig | null | undefined,
  game: MetroInputGameCapabilities,
): boolean {
  if (!config || !config.enabled) return false
  const selection = config.gameProfiles?.[game.id]
  if (selection === 'none') return false
  if (selection && selection !== 'default') {
    return config.profiles.some((profile) => profile.id === selection)
  }
  if (!config.globalProfileId || config.globalProfileId === 'none') return false
  if (game.controllerSupport === 'none' || game.playstationSupport === true) return false
  return config.profiles.some((profile) => profile.id === config.globalProfileId)
}

/**
 * Flip a single game's Metro Input toggle. Turning off stores an explicit
 * per-game `'none'`; turning on restores `'default'` when that would actually
 * run, otherwise assigns the global/default profile explicitly so the button
 * can also opt KBM-only or native-PlayStation games into Metro Input.
 */
export function toggleMetroInputForGame(
  config: InputConfig,
  game: MetroInputGameCapabilities,
): InputConfig {
  const enabled = isMetroInputEnabledForGame(config, game)
  const gameProfiles = { ...config.gameProfiles }
  if (enabled) {
    gameProfiles[game.id] = 'none'
  } else {
    const defaultProfile = config.profiles.find((profile) => profile.id === config.globalProfileId)
    const canUseDefault =
      Boolean(config.enabled) &&
      Boolean(defaultProfile) &&
      game.controllerSupport !== 'none' &&
      game.playstationSupport !== true
    if (canUseDefault) {
      delete gameProfiles[game.id]
    } else {
      const fallback = defaultProfile ?? config.profiles[0]
      if (fallback) gameProfiles[game.id] = fallback.id
      else delete gameProfiles[game.id]
    }
  }
  return { ...config, gameProfiles }
}

/** The profile sent to the native helper (drops editor-only metadata). */
export function helperProfile(profile: ControllerProfile) {
  return {
    id: profile.id,
    name: profile.name,
    virtualController: profile.virtualController,
    buttons: profile.buttons,
    leftStick: profile.leftStick,
    rightStick: profile.rightStick,
    leftTrigger: profile.leftTrigger,
    rightTrigger: profile.rightTrigger,
    shiftButton: profile.shiftButton,
    shiftButtons: profile.shiftButtons,
  }
}
