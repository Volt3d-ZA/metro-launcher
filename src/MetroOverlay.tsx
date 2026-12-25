import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { ControllerGlyph } from './controller-glyphs'
import { useMetroXGamepad } from './gamepad'
import type { OverlayContext } from './types'

type OverlayAction = 'resume' | 'stop'

const ITEMS: { id: OverlayAction; label: string; description: string }[] = [
  { id: 'resume', label: 'RESUME GAME', description: 'Close the overlay and return to the game.' },
  { id: 'stop', label: 'STOP GAME', description: 'Close the game and return to Metro.' },
]

function ActionIcon({ action }: { action: OverlayAction }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      fill="currentColor"
      aria-hidden="true"
    >
      {action === 'resume' ? (
        <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
      ) : (
        <rect x="6.5" y="6.5" width="11" height="11" rx="1.8" />
      )}
    </svg>
  )
}

export default function MetroOverlay() {
  const [context, setContext] = useState<OverlayContext>({ visible: false, game: null })
  const [focusIndex, setFocusIndex] = useState(0)
  const focusRef = useRef(0)
  focusRef.current = focusIndex
  const stoppingRef = useRef(false)

  useEffect(() => {
    let active = true
    api.overlay
      .getContext()
      .then((next) => {
        if (!active || !next) return
        setContext(next)
        setFocusIndex(0)
      })
      .catch(() => undefined)
    const unsubscribe = api.overlay.onContext((next) => {
      if (!next) return
      setContext(next)
      setFocusIndex(0)
    })
    return () => {
      active = false
      try {
        unsubscribe?.()
      } catch {
        /* preload unavailable */
      }
    }
  }, [])

  const closeOverlay = async () => {
    try {
      await api.overlay.close()
    } catch {
      /* best effort */
    }
  }

  const runAction = async (action: OverlayAction) => {
    if (action === 'resume') {
      void closeOverlay()
      return
    }
    if (stoppingRef.current) return
    stoppingRef.current = true
    const game = context.game
    try {
      if (game) await api.stopGame(game.profileId, game.gameId)
    } catch {
      /* handled by main */
    } finally {
      stoppingRef.current = false
      await closeOverlay()
    }
  }

  const moveFocus = (direction: 1 | -1) => {
    setFocusIndex((current) => (current + direction + ITEMS.length) % ITEMS.length)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        void closeOverlay()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault()
        moveFocus(1)
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault()
        moveFocus(-1)
        return
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        void runAction(ITEMS[focusRef.current]?.id ?? 'resume')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // runAction/closeOverlay read the latest context/game through component scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context.game])

  const controller = useMetroXGamepad(
    (action) => {
      if (action.type === 'browse' || action.type === 'filter' || action.type === 'section') {
        moveFocus(action.direction)
      } else if (action.type === 'activate') {
        void runAction(ITEMS[focusRef.current]?.id ?? 'resume')
      } else if (action.type === 'exit' || action.type === 'menu' || action.type === 'settings') {
        void closeOverlay()
      }
    },
    { manageBridge: false },
  )

  const title = context.game?.title || 'In Game'

  return (
    <div className="metro-overlay" role="dialog" aria-modal="true" aria-label="Metro in-game overlay">
      <div className="metro-overlay-scrim" />
      <section className="metro-overlay-panel">
        <header className="metro-overlay-head">
          <span className="metro-overlay-brand">
            METRO<span> OVERLAY</span>
          </span>
          <span className="metro-overlay-live">
            <i />
            IN GAME
          </span>
        </header>

        <div className="metro-overlay-title-block">
          <span className="metro-overlay-kicker">NOW PLAYING</span>
          <h1>{title}</h1>
        </div>

        <nav className="metro-overlay-menu" aria-label="In-game menu">
          {ITEMS.map((item, index) => {
            const focused = focusIndex === index
            return (
              <button
                key={item.id}
                type="button"
                className={`metro-overlay-item${focused ? ' is-focused' : ''}`}
                data-overlay-action={item.id}
                data-focused={focused ? 'true' : undefined}
                onMouseEnter={() => setFocusIndex(index)}
                onFocus={() => setFocusIndex(index)}
                onClick={() => void runAction(item.id)}
              >
                <span className="metro-overlay-item-icon" aria-hidden="true">
                  <ActionIcon action={item.id} />
                </span>
                <span className="metro-overlay-item-copy">
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </span>
                <span className="metro-overlay-item-arrow" aria-hidden="true">
                  →
                </span>
              </button>
            )
          })}
        </nav>

        <footer className="metro-overlay-foot">
          {controller ? (
            <>
              <span className="metro-overlay-hint">
                <ControllerGlyph kind={controller.kind} button="dpadUp" />
                <ControllerGlyph kind={controller.kind} button="dpadDown" />
                <span>Navigate</span>
              </span>
              <span className="metro-overlay-hint">
                <ControllerGlyph kind={controller.kind} button="confirm" />
                <span>Select</span>
              </span>
              <span className="metro-overlay-hint">
                <ControllerGlyph kind={controller.kind} button="back" />
                <span>Resume</span>
              </span>
              <span className="metro-overlay-hint">
                <ControllerGlyph kind={controller.kind} button="view" />
                <span>Close</span>
              </span>
            </>
          ) : (
            <>
              <span className="metro-overlay-hint">
                <kbd>↑</kbd>
                <kbd>↓</kbd>
                <span>Navigate</span>
              </span>
              <span className="metro-overlay-hint">
                <kbd>ENTER</kbd>
                <span>Select</span>
              </span>
              <span className="metro-overlay-hint">
                <kbd>ESC</kbd>
                <span>Resume</span>
              </span>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
