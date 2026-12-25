import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import {
  ensurePlayStationHid,
  playStationHidRumble,
  playStationPadInfo,
  stopPlayStationHidRumble,
} from './playstation-hid'
import type { NativeControllerState } from './types'

export type GamepadKind = 'xbox' | 'playstation' | 'generic'

export interface ConnectedGamepad {
  kind: GamepadKind
  label: string
}

export type GamepadAction =
  | { type: 'browse'; direction: 1 | -1 }
  | { type: 'filter'; direction: 1 | -1 }
  | { type: 'section'; direction: 1 | -1 }
  | { type: 'activate' }
  | { type: 'favorite' }
  | { type: 'metroInput' }
  | { type: 'settings' }
  | { type: 'menu' }
  | { type: 'exit' }

// Standard-mapping button indices, shared by Xbox (XInput) and PlayStation pads.
export const PAD_BUTTON = {
  confirm: 0, // A / Cross
  back: 1, // B / Circle
  favorite: 2, // X / Square
  metroInput: 3, // Y / Triangle toggles Metro Input for the focused game
  prevFilter: 4, // LB / L1
  nextFilter: 5, // RB / R1
  settings: 8, // View / Share opens the MetroX control deck
  menu: 9, // Menu / Start / Options opens the MetroX left sidebar
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const

export const STICK_DEADZONE = 0.62
const REPEAT_DELAY_MS = 330
const REPEAT_INTERVAL_MS = 125

// setInterval rather than requestAnimationFrame: Chromium pauses rAF whenever
// the compositor is idle or the window is occluded, which would silently stop
// controller polling.
const POLL_INTERVAL_MS = 16

export function gamepadKind(id: string): GamepadKind {
  const value = id.toLowerCase()
  if (value.includes('xbox') || value.includes('xinput') || value.includes('045e')) return 'xbox'
  if (
    value.includes('dualsense') ||
    value.includes('dualshock') ||
    value.includes('playstation') ||
    value.includes('wireless controller') ||
    value.includes('054c')
  ) {
    return 'playstation'
  }
  return 'generic'
}

export function gamepadLabel(kind: GamepadKind, id: string) {
  if (kind === 'xbox') return 'Xbox controller'
  if (kind === 'playstation') {
    const value = id.toLowerCase()
    if (value.includes('dualsense edge') || value.includes('0df2')) return 'DualSense Edge controller'
    if (value.includes('dualsense') || value.includes('0ce6')) return 'DualSense controller'
    if (
      value.includes('dualshock') ||
      value.includes('05c4') ||
      value.includes('09cc') ||
      value.includes('0ba0') ||
      value.includes('0e5f')
    ) {
      return 'DualShock 4 controller'
    }
    return 'PlayStation controller'
  }
  const base = id.replace(/\s*\(.*\)\s*$/, '').trim()
  return base || 'Controller'
}

function readGamepads(): Gamepad[] {
  try {
    if (typeof navigator.getGamepads !== 'function') return []
    return Array.from(navigator.getGamepads()).filter((entry): entry is Gamepad =>
      Boolean(entry && entry.connected),
    )
  } catch {
    return []
  }
}

// Native controller bridge: the MetroInput helper streams the physical pad
// through SDL3 (independently of Chromium's Gamepad API and HidHide). MetroX
// prefers this live pad so a controller keeps working after a game session,
// when Chromium's own gamepad enumeration can stay stuck until a replug.
const NATIVE_BUTTON_NAMES = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3',
  'Up', 'Down', 'Left', 'Right', 'Guide',
]

let nativePad: Gamepad | null = null
let nativeBridgeInstalled = false
let nativeStateSeq = 0

function hex4(value: number) {
  return (Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0)
    .toString(16)
    .padStart(4, '0')
}

function nativeStateToGamepad(state: NativeControllerState): Gamepad | null {
  if (!state || !state.connected) return null
  const pressed = new Set(
    (Array.isArray(state.buttons) ? state.buttons : []).map((name) => String(name).toLowerCase()),
  )
  const rawAxes = Array.isArray(state.axes) ? state.axes : []
  const rawTriggers = Array.isArray(state.triggers) ? state.triggers : []
  const clamp = (value: unknown) => {
    const number = Number(value)
    return Number.isFinite(number) ? Math.max(-1, Math.min(1, number)) : 0
  }
  const buttons = NATIVE_BUTTON_NAMES.map((name, index) => {
    let value = pressed.has(name.toLowerCase()) ? 1 : 0
    if (index === 6) value = clamp(rawTriggers[0])
    else if (index === 7) value = clamp(rawTriggers[1])
    return { pressed: value > 0.5, touched: value > 0, value }
  })
  const id = `${state.name || 'Controller'} (STANDARD GAMEPAD Vendor: ${hex4(state.vendor ?? 0)} Product: ${hex4(state.product ?? 0)})`
  return {
    id,
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    axes: [clamp(rawAxes[0]), clamp(rawAxes[1]), clamp(rawAxes[2]), clamp(rawAxes[3])],
    buttons,
  } as unknown as Gamepad
}

function applyNativeControllerState(state: NativeControllerState | null) {
  nativePad = state ? nativeStateToGamepad(state) : null
}

function ensureNativeControllerBridge() {
  if (nativeBridgeInstalled) return
  if (typeof window === 'undefined' || typeof api.getNativeControllerState !== 'function') return
  nativeBridgeInstalled = true
  try {
    api.onNativeControllerState((state) => {
      nativeStateSeq += 1
      applyNativeControllerState(state)
    })
    const seq = nativeStateSeq
    api
      .getNativeControllerState()
      .then((state) => {
        if (nativeStateSeq === seq) applyNativeControllerState(state)
      })
      .catch(() => undefined)
  } catch {
    nativeBridgeInstalled = false
  }
}

function readInputGamepads(): Gamepad[] {
  ensureNativeControllerBridge()
  // Keep Chromium's Gamepad API as the primary source when it can see a pad
  // (original behavior, real Xbox controllers, tests), and fall back to the
  // native SDL bridge when Chromium reports no controller (for example after
  // HidHide cloaking during a game session).
  const chromiumPads = readGamepads()
  if (chromiumPads.length > 0) return chromiumPads
  if (nativePad && nativePad.connected) return [nativePad]
  return []
}

interface HapticActuatorLike {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> | void
  reset?: () => Promise<unknown> | void
  effects?: () => string[]
}

let controllerInputDepth = 0
let vibrationEnabled = true
// Controller navigation rumble strength, as a 0..1 motor level (3% => 0.03).
// Fixed at 3% for MetroX UI navigation; the strength option is hidden.
let vibrationStrength = 0.03

/** True while a gamepad callback is dispatching an action (not keyboard/mouse input). */
export function isMetroXControllerInput() {
  return controllerInputDepth > 0
}

/** Applies the controller vibration option chosen in MetroX settings. */
export function configureMetroXVibration(enabled: boolean) {
  vibrationEnabled = Boolean(enabled)
  if (!vibrationEnabled) {
    stopMetroXVibration()
    stopPlayStationHidRumble()
  }
}

/** Applies the MetroX navigation rumble strength (fixed at 3 percent). */
export function configureMetroXVibrationStrength(value: number) {
  const strength = Number(value)
  vibrationStrength =
    Number.isFinite(strength) && strength > 0 && strength <= 100
      ? strength / 100
      : 0.03
}

function actuatorForPad(pad: Gamepad): HapticActuatorLike | null {
  try {
    const actuator = (pad as unknown as { vibrationActuator?: HapticActuatorLike | null })
      .vibrationActuator
    return actuator && typeof actuator.playEffect === 'function' ? actuator : null
  } catch {
    return null
  }
}

function actuatorEffectType(
  actuator: HapticActuatorLike,
): 'dual-rumble' | 'trigger-rumble' {
  let effects: string[] = []
  try {
    effects = typeof actuator.effects === 'function' ? actuator.effects() : []
  } catch {
    effects = []
  }
  if (effects.includes('dual-rumble')) return 'dual-rumble'
  if (effects.includes('trigger-rumble')) return 'trigger-rumble'
  // Older implementations omit `effects` and only understand dual-rumble.
  return 'dual-rumble'
}

function playViaActuator(pad: Gamepad, strength: number) {
  const actuator = actuatorForPad(pad)
  if (!actuator?.playEffect) return false
  const duration = Math.round(70 + strength * 80)
  try {
    const effectType = actuatorEffectType(actuator)
    const result =
      effectType === 'dual-rumble'
        ? actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration,
            strongMagnitude: strength,
            weakMagnitude: strength,
          })
        : actuator.playEffect('trigger-rumble', {
            startDelay: 0,
            duration,
            leftTrigger: strength,
            rightTrigger: strength,
          })
    if (result && typeof result.catch === 'function') result.catch(() => undefined)
    return true
  } catch {
    /* haptics are best-effort and must never interrupt input */
    return false
  }
}

/**
 * Rumble every controller at the fixed MetroX navigation strength (3%),
 * independent of the interface sound volume and cue levels. Xbox pads use the Gamepad API
 * vibration actuator; PlayStation pads use their HID output reports because
 * Chromium's Windows Gamepad API does not rumble DualSense motors.
 */
export function vibrateMetroX() {
  if (!vibrationEnabled) return
  const strength = vibrationStrength
  if (!(strength > 0)) return
  const pads = readInputGamepads()
  const sonyPads = pads.filter((pad) => playStationPadInfo(pad.id) !== null)
  const sonySent = sonyPads.length > 0 ? playStationHidRumble(strength) : false
  for (const pad of pads) {
    if (sonySent && playStationPadInfo(pad.id) !== null) continue
    playViaActuator(pad, strength)
  }
}

function stopMetroXVibration() {
  for (const pad of readInputGamepads()) {
    const actuator = actuatorForPad(pad)
    if (!actuator?.reset) continue
    try {
      const result = actuator.reset()
      if (result && typeof result.catch === 'function') result.catch(() => undefined)
    } catch {
      /* haptics are best-effort */
    }
  }
}

function describePad(pad: Gamepad) {
  return (
    `#${pad.index} "${pad.id}" mapping=${pad.mapping || 'none'} ` +
    `buttons=${pad.buttons.length} axes=${pad.axes.length}`
  )
}

function log(message: string) {
  try {
    void api.logGamepad(message).catch(() => undefined)
  } catch {
    /* diagnostics must never interrupt input */
  }
}

/**
 * Polls the Gamepad API while MetroX is open. Stick and d-pad navigation
 * auto-repeats; face and shoulder buttons fire once per press.
 */
export function useMetroXGamepad(
  onAction: (action: GamepadAction) => void,
  options: { manageBridge?: boolean } = {},
): ConnectedGamepad | null {
  const manageBridge = options?.manageBridge !== false
  const [connected, setConnected] = useState<ConnectedGamepad | null>(null)
  const actionRef = useRef(onAction)

  useEffect(() => {
    actionRef.current = onAction
  })

  useEffect(() => {
    let previous: boolean[] = []
    let activePad = ''
    let activeMapping = ''
    let seenInput = false
    let inputActive = false
    const holdStartedAt = new Map<string, number>()
    const lastRepeatAt = new Map<string, number>()

    const fire = (action: GamepadAction) => {
      const detail =
        'direction' in action ? ` ${action.direction > 0 ? '+' : '-'}1` : ''
      log(`action ${action.type}${detail}`)
      controllerInputDepth += 1
      try {
        actionRef.current(action)
      } finally {
        controllerInputDepth = Math.max(0, controllerInputDepth - 1)
      }
    }

    const repeat = (key: string, active: boolean, now: number, action: () => void) => {
      if (!active) {
        holdStartedAt.delete(key)
        lastRepeatAt.delete(key)
        return
      }
      const started = holdStartedAt.get(key)
      if (started === undefined) {
        holdStartedAt.set(key, now)
        lastRepeatAt.set(key, now)
        action()
        return
      }
      if (now - started < REPEAT_DELAY_MS) return
      if (now - (lastRepeatAt.get(key) ?? 0) >= REPEAT_INTERVAL_MS) {
        lastRepeatAt.set(key, now)
        action()
      }
    }

    const onConnected = (event: GamepadEvent) => {
      log(`gamepadconnected ${describePad(event.gamepad)}`)
      if (playStationPadInfo(event.gamepad.id)) void ensurePlayStationHid()
    }
    const onDisconnected = (event: GamepadEvent) => {
      log(`gamepaddisconnected #${event.gamepad.index} "${event.gamepad.id}"`)
    }
    window.addEventListener('gamepadconnected', onConnected)
    window.addEventListener('gamepaddisconnected', onDisconnected)

    // Ask the main process to keep the native SDL input bridge running while
    // MetroX is open.
    ensureNativeControllerBridge()
    if (manageBridge) void api.setControllerBridgeActive(true).catch(() => undefined)

    const initialPads = readInputGamepads()
    log(
      `MetroX opened; pads=${initialPads.length} focused=${document.hasFocus()}` +
        (initialPads.length ? `; ${initialPads.map(describePad).join(' | ')}` : ''),
    )
    if (initialPads.some((entry) => playStationPadInfo(entry.id))) void ensurePlayStationHid()

    const tick = () => {
      const now = performance.now()
      const pads = readInputGamepads()
      if (pads.some((entry) => playStationPadInfo(entry.id) !== null)) {
        void ensurePlayStationHid()
      }
      const pad = pads[0]
      if (!pad) {
        if (activePad) {
          log(`active pad lost: ${activePad}`)
          activePad = ''
          activeMapping = ''
          seenInput = false
          previous = []
          holdStartedAt.clear()
          lastRepeatAt.clear()
          setConnected(null)
        }
        return
      }

      const key = `${pad.index}:${pad.id}`
      if (key !== activePad) {
        activePad = key
        activeMapping = pad.mapping
        seenInput = false
        previous = []
        holdStartedAt.clear()
        lastRepeatAt.clear()
        const kind = gamepadKind(pad.id)
        setConnected({ kind, label: gamepadLabel(kind, pad.id) })
        log(`tracking ${describePad(pad)} kind=${kind}`)
        if (pad.mapping !== 'standard') {
          log(`warning: "${pad.id}" mapping=${pad.mapping || 'none'}; reading standard indices`)
        }
      } else if (pad.mapping !== activeMapping) {
        activeMapping = pad.mapping
        log(`mapping changed for "${pad.id}": ${pad.mapping || 'none'}`)
      }

      let pressed: boolean[]
      try {
        pressed = pad.buttons.map((button) => button.pressed || button.value > 0.5)
      } catch {
        return
      }
      const down = (index: number) => Boolean(pressed[index])
      const justPressed = (index: number) => down(index) && !previous[index]

      let axisX = 0
      let axisY = 0
      try {
        axisX = pad.axes[0] ?? 0
        axisY = pad.axes[1] ?? 0
      } catch {
        /* keep zeroes */
      }

      // Chromium freezes the gamepad snapshot when Metro loses focus, so a
      // button held at that instant would otherwise repeat forever. Only act
      // on live input, and require a fresh press after focus returns.
      if (!document.hasFocus()) {
        if (inputActive) {
          inputActive = false
          previous = []
          holdStartedAt.clear()
          lastRepeatAt.clear()
          log('window lost focus; controller input paused')
        }
        return
      }
      if (!inputActive) {
        inputActive = true
        previous = pressed
        holdStartedAt.clear()
        lastRepeatAt.clear()
        log('window focused; controller input active')
        return
      }

      if (
        !seenInput &&
        (pressed.some(Boolean) ||
          Math.abs(axisX) > STICK_DEADZONE ||
          Math.abs(axisY) > STICK_DEADZONE)
      ) {
        seenInput = true
        log(
          `first input from "${pad.id}": ` +
            `buttons=[${pressed.map((value, index) => (value ? index : -1)).filter((index) => index >= 0).join(',')}] ` +
            `axes=[${pad.axes.map((value) => value.toFixed(2)).join(',')}]`,
        )
      }

      if (justPressed(PAD_BUTTON.confirm)) fire({ type: 'activate' })
      else if (justPressed(PAD_BUTTON.back)) fire({ type: 'exit' })
      else if (justPressed(PAD_BUTTON.metroInput)) fire({ type: 'metroInput' })
      else if (justPressed(PAD_BUTTON.menu)) fire({ type: 'menu' })
      else if (justPressed(PAD_BUTTON.settings)) fire({ type: 'settings' })
      else if (justPressed(PAD_BUTTON.favorite)) fire({ type: 'favorite' })
      else if (justPressed(PAD_BUTTON.prevFilter)) fire({ type: 'section', direction: -1 })
      else if (justPressed(PAD_BUTTON.nextFilter)) fire({ type: 'section', direction: 1 })

      let horizontal = (down(PAD_BUTTON.right) ? 1 : 0) - (down(PAD_BUTTON.left) ? 1 : 0)
      let vertical = (down(PAD_BUTTON.down) ? 1 : 0) - (down(PAD_BUTTON.up) ? 1 : 0)
      if (horizontal === 0 && vertical === 0) {
        // Only one axis wins so a diagonal stick push cannot browse and
        // change filters at the same time.
        if (Math.abs(axisX) > Math.abs(axisY) && Math.abs(axisX) > STICK_DEADZONE) {
          horizontal = axisX > 0 ? 1 : -1
        } else if (Math.abs(axisY) > Math.abs(axisX) && Math.abs(axisY) > STICK_DEADZONE) {
          vertical = axisY > 0 ? 1 : -1
        }
      }

      repeat('left', horizontal < 0, now, () => fire({ type: 'browse', direction: -1 }))
      repeat('right', horizontal > 0, now, () => fire({ type: 'browse', direction: 1 }))
      repeat('up', vertical < 0, now, () => fire({ type: 'filter', direction: -1 }))
      repeat('down', vertical > 0, now, () => fire({ type: 'filter', direction: 1 }))

      previous = pressed
    }

    const timer = window.setInterval(tick, POLL_INTERVAL_MS)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('gamepadconnected', onConnected)
      window.removeEventListener('gamepaddisconnected', onDisconnected)
      if (manageBridge) void api.setControllerBridgeActive(false).catch(() => undefined)
    }
  }, [])

  return connected
}
