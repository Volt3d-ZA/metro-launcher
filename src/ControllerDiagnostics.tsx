import { useEffect, useState } from 'react'
import { api } from './api'
import { gamepadKind, gamepadLabel } from './gamepad'
import type { GamepadKind } from './gamepad'

interface PadView {
  index: number
  id: string
  kind: GamepadKind
  label: string
  mapping: string
  buttons: { pressed: boolean; value: number }[]
  axes: number[]
}

const LABELS: Record<GamepadKind, Record<number, string>> = {
  xbox: {
    0: 'A',
    1: 'B',
    2: 'X',
    3: 'Y',
    4: 'LB',
    5: 'RB',
    6: 'LT',
    7: 'RT',
    8: 'VIEW',
    9: 'MENU',
    10: 'L3',
    11: 'R3',
    12: 'D-PAD ↑',
    13: 'D-PAD ↓',
    14: 'D-PAD ←',
    15: 'D-PAD →',
    16: 'GUIDE',
  },
  playstation: {
    0: '✕',
    1: '○',
    2: '□',
    3: '△',
    4: 'L1',
    5: 'R1',
    6: 'L2',
    7: 'R2',
    8: 'SHARE',
    9: 'OPTIONS',
    10: 'L3',
    11: 'R3',
    12: 'D-PAD ↑',
    13: 'D-PAD ↓',
    14: 'D-PAD ←',
    15: 'D-PAD →',
    16: 'PS',
  },
  generic: {
    0: '0',
    1: '1',
    2: '2',
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: '8',
    9: '9',
    10: '10',
    11: '11',
    12: 'D-PAD ↑',
    13: 'D-PAD ↓',
    14: 'D-PAD ←',
    15: 'D-PAD →',
    16: '16',
  },
}

function snapshot(): PadView[] {
  try {
    if (typeof navigator.getGamepads !== 'function') return []
    return Array.from(navigator.getGamepads())
      .filter((pad): pad is Gamepad => Boolean(pad && pad.connected))
      .map((pad) => {
        const kind = gamepadKind(pad.id)
        return {
          index: pad.index,
          id: pad.id,
          kind,
          label: gamepadLabel(kind, pad.id),
          mapping: pad.mapping || 'none',
          buttons: pad.buttons.map((button) => ({
            pressed: button.pressed,
            value: Math.round(button.value * 100) / 100,
          })),
          axes: pad.axes.map((axis) => Math.round(axis * 100) / 100),
        }
      })
  } catch {
    return []
  }
}

export default function ControllerDiagnostics() {
  const [pads, setPads] = useState<PadView[]>(() => snapshot())
  const [message, setMessage] = useState('')

  useEffect(() => {
    let last = JSON.stringify(snapshot())
    const timer = window.setInterval(() => {
      const next = JSON.stringify(snapshot())
      if (next === last) return
      last = next
      setPads(JSON.parse(next) as PadView[])
    }, 50)
    return () => window.clearInterval(timer)
  }, [])

  const copyDiagnostics = async () => {
    let logPath = ''
    try {
      logPath = `${await api.getUserDataPath()}\\gamepad.log`
    } catch {
      logPath = 'gamepad.log'
    }
    const payload = {
      at: new Date().toISOString(),
      focused: document.hasFocus(),
      visibility: document.visibilityState,
      userAgent: navigator.userAgent,
      logPath,
      pads,
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
      setMessage('Diagnostics copied to the clipboard.')
    } catch {
      setMessage('Could not copy diagnostics to the clipboard.')
    }
  }

  return (
    <div className="controller-settings">
      <h2>CONTROLLERS</h2>
      <p className="muted-copy settings-copy">
        Xbox, PlayStation 5 DualSense (including DualSense Edge), and DualShock 4 controllers
        navigate MetroX. Use the d-pad or left stick to browse and switch filters, A / Cross to play
        or stop, X / Square to favorite, Y / Triangle for your library, and B / Circle to go back.
      </p>

      {pads.length === 0 ? (
        <div className="controller-empty">
          <strong>NO CONTROLLER DETECTED</strong>
          <p>
            Connect a controller by USB or Bluetooth and press a button or move a stick. If it still
            does not appear, close Steam Input or any controller remapper, reconnect the controller,
            then reopen this page.
          </p>
        </div>
      ) : (
        <div className="controller-list">
          {pads.map((pad) => (
            <div className="controller-card" key={pad.index}>
              <div className="controller-card-head">
                <span className={`metrox-pad-dot ${pad.kind}`} />
                <strong>{pad.label.toUpperCase()}</strong>
                <span>CONTROLLER {pad.index + 1} · MAPPING {pad.mapping.toUpperCase()}</span>
              </div>
              <div className="controller-id">{pad.id}</div>

              {pad.axes.length > 0 && (
                <div className="controller-axes">
                  {pad.axes.map((value, index) => (
                    <div className="controller-axis" key={index}>
                      <span>AXIS {index}</span>
                      <b>{value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2)}</b>
                      <i>
                        <em style={{ left: `${Math.round(((Math.max(-1, Math.min(1, value)) + 1) / 2) * 100)}%` }} />
                      </i>
                    </div>
                  ))}
                </div>
              )}

              <div className="controller-buttons">
                {pad.buttons.map((button, index) => (
                  <span
                    key={index}
                    className={`controller-btn ${
                      button.pressed || button.value > 0.5 ? 'active' : ''
                    }`}
                    title={`Button ${index}${button.value > 0 ? ` · value ${button.value.toFixed(2)}` : ''}`}
                  >
                    <b>{index}</b>
                    <span>{LABELS[pad.kind][index] ?? `B${index}`}</span>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="settings-actions controller-actions">
        <button className="secondary-button" onClick={() => void copyDiagnostics()}>
          COPY DIAGNOSTICS
        </button>
      </div>
      {message && <p className="muted-copy settings-copy">{message}</p>}
    </div>
  )
}
