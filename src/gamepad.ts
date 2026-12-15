import { useEffect, useRef, useState } from 'react'

export type GamepadKind = 'xbox' | 'playstation' | 'generic'

export interface ConnectedGamepad {
  kind: GamepadKind
  label: string
}

export type GamepadAction =
  | { type: 'browse'; direction: 1 | -1 }
  | { type: 'filter'; direction: 1 | -1 }
  | { type: 'activate' }
  | { type: 'favorite' }
  | { type: 'library' }
  | { type: 'exit' }

// Standard-mapping button indices, shared by Xbox (XInput) and PlayStation pads.
const BUTTON = {
  confirm: 0, // A / Cross
  back: 1, // B / Circle
  favorite: 2, // X / Square
  library: 3, // Y / Triangle
  prevFilter: 4, // LB / L1
  nextFilter: 5, // RB / R1
  share: 8, // View / Share
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const

const STICK_DEADZONE = 0.62
const REPEAT_DELAY_MS = 330
const REPEAT_INTERVAL_MS = 125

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

function gamepadLabel(kind: GamepadKind, id: string) {
  if (kind === 'xbox') return 'Xbox controller'
  if (kind === 'playstation') return 'PlayStation controller'
  const base = id.replace(/\s*\(.*\)\s*$/, '').trim()
  return base || 'Controller'
}

/**
 * Polls the Gamepad API while MetroX is open. Stick and d-pad navigation
 * auto-repeats; face and shoulder buttons fire once per press.
 */
export function useMetroXGamepad(
  onAction: (action: GamepadAction) => void,
): ConnectedGamepad | null {
  const [connected, setConnected] = useState<ConnectedGamepad | null>(null)
  const actionRef = useRef(onAction)

  useEffect(() => {
    actionRef.current = onAction
  })

  useEffect(() => {
    let frame = 0
    let previous: boolean[] = []
    let activePad = ''
    const holdStartedAt = new Map<string, number>()
    const lastRepeatAt = new Map<string, number>()

    const fire = (action: GamepadAction) => actionRef.current(action)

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

    const step = (now: number) => {
      frame = window.requestAnimationFrame(step)

      const gamepads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []
      const pad = Array.from(gamepads).find((entry): entry is Gamepad =>
        Boolean(entry && entry.connected),
      )

      if (!pad) {
        if (activePad) {
          activePad = ''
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
        previous = []
        const kind = gamepadKind(pad.id)
        setConnected({ kind, label: gamepadLabel(kind, pad.id) })
      }

      const pressed = pad.buttons.map((button) => button.pressed || button.value > 0.5)
      const down = (index: number) => Boolean(pressed[index])
      const justPressed = (index: number) => down(index) && !previous[index]

      if (justPressed(BUTTON.confirm)) fire({ type: 'activate' })
      else if (justPressed(BUTTON.back) || justPressed(BUTTON.share)) fire({ type: 'exit' })
      else if (justPressed(BUTTON.favorite)) fire({ type: 'favorite' })
      else if (justPressed(BUTTON.library)) fire({ type: 'library' })
      else if (justPressed(BUTTON.prevFilter)) fire({ type: 'filter', direction: -1 })
      else if (justPressed(BUTTON.nextFilter)) fire({ type: 'filter', direction: 1 })

      const axisX = pad.axes[0] ?? 0
      const axisY = pad.axes[1] ?? 0
      let horizontal = (down(BUTTON.right) ? 1 : 0) - (down(BUTTON.left) ? 1 : 0)
      let vertical = (down(BUTTON.down) ? 1 : 0) - (down(BUTTON.up) ? 1 : 0)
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

    frame = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(frame)
  }, [])

  return connected
}
