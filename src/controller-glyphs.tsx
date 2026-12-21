import type { GamepadKind } from './gamepad'
import xboxA from './assets/controllers/xbox/a.png'
import xboxB from './assets/controllers/xbox/b.png'
import xboxDpadDown from './assets/controllers/xbox/dpad-down.png'
import xboxDpadLeft from './assets/controllers/xbox/dpad-left.png'
import xboxDpadRight from './assets/controllers/xbox/dpad-right.png'
import xboxDpadUp from './assets/controllers/xbox/dpad-up.png'
import xboxLb from './assets/controllers/xbox/lb.png'
import xboxRb from './assets/controllers/xbox/rb.png'
import xboxView from './assets/controllers/xbox/view.png'
import xboxX from './assets/controllers/xbox/x.png'
import xboxY from './assets/controllers/xbox/y.png'

export type ControllerButton =
  | 'confirm'
  | 'back'
  | 'favorite'
  | 'settings'
  | 'view'
  | 'dpadUp'
  | 'dpadDown'
  | 'dpadLeft'
  | 'dpadRight'
  | 'bumperLeft'
  | 'bumperRight'

// Xbox pads show the console's own button artwork (extracted from
// build/controllers/xbox-sheet.png by build/extract-xbox-glyphs.ps1).
// PlayStation and generic pads keep the original boxed hint-key badges.
const XBOX_ART: Record<ControllerButton, string> = {
  confirm: xboxA,
  back: xboxB,
  favorite: xboxX,
  settings: xboxY,
  view: xboxView,
  dpadUp: xboxDpadUp,
  dpadDown: xboxDpadDown,
  dpadLeft: xboxDpadLeft,
  dpadRight: xboxDpadRight,
  bumperLeft: xboxLb,
  bumperRight: xboxRb,
}

const TEXT_GLYPHS: Record<GamepadKind, Record<ControllerButton, string>> = {
  xbox: {
    confirm: 'A',
    back: 'B',
    favorite: 'X',
    settings: 'Y',
    view: 'VIEW',
    dpadUp: '▲',
    dpadDown: '▼',
    dpadLeft: '◀',
    dpadRight: '▶',
    bumperLeft: 'LB',
    bumperRight: 'RB',
  },
  playstation: {
    confirm: '✕',
    back: '○',
    favorite: '□',
    settings: '△',
    view: 'SHARE',
    dpadUp: '▲',
    dpadDown: '▼',
    dpadLeft: '◀',
    dpadRight: '▶',
    bumperLeft: 'L1',
    bumperRight: 'R1',
  },
  generic: {
    confirm: 'A',
    back: 'B',
    favorite: 'X',
    settings: 'Y',
    view: 'VIEW',
    dpadUp: '▲',
    dpadDown: '▼',
    dpadLeft: '◀',
    dpadRight: '▶',
    bumperLeft: 'LB',
    bumperRight: 'RB',
  },
}

export function controllerGlyph(
  kind: GamepadKind | null | undefined,
  button: ControllerButton,
): string {
  const glyphs = kind ? TEXT_GLYPHS[kind] : TEXT_GLYPHS.xbox
  return (glyphs ?? TEXT_GLYPHS.xbox)[button]
}

/** The Xbox button artwork for a hint, or null for pads that use text badges. */
export function xboxGlyphArt(
  kind: GamepadKind | null | undefined,
  button: ControllerButton,
): string | null {
  return kind === 'xbox' ? XBOX_ART[button] : null
}

/** A controller button hint: Xbox button art, or a boxed glyph for PlayStation. */
export function ControllerGlyph({
  kind,
  button,
  className,
}: {
  kind: GamepadKind | null | undefined
  button: ControllerButton
  className?: string
}) {
  const art = xboxGlyphArt(kind, button)
  const classes = ['controller-glyph', art ? 'has-art' : '', className ?? '']
    .filter(Boolean)
    .join(' ')

  return (
    <kbd className={classes} data-glyph={button} aria-hidden="true">
      {art ? (
        <img className="controller-glyph-art" src={art} alt="" draggable={false} />
      ) : (
        controllerGlyph(kind, button)
      )}
    </kbd>
  )
}
