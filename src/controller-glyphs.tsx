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
import psCircle from './assets/controllers/playstation/circle.png'
import psCreate from './assets/controllers/playstation/create.png'
import psCross from './assets/controllers/playstation/cross.png'
import psDpadDown from './assets/controllers/playstation/dpad-down.png'
import psDpadLeft from './assets/controllers/playstation/dpad-left.png'
import psDpadRight from './assets/controllers/playstation/dpad-right.png'
import psDpadUp from './assets/controllers/playstation/dpad-up.png'
import psL1 from './assets/controllers/playstation/l1.png'
import psR1 from './assets/controllers/playstation/r1.png'
import psSquare from './assets/controllers/playstation/square.png'
import psTriangle from './assets/controllers/playstation/triangle.png'

export type ControllerButton =
  | 'confirm'
  | 'back'
  | 'favorite'
  | 'metroInput'
  | 'view'
  | 'dpadUp'
  | 'dpadDown'
  | 'dpadLeft'
  | 'dpadRight'
  | 'bumperLeft'
  | 'bumperRight'

// Xbox pads show the console's own button artwork: the white outlined Xbox
// Series buttons, LB/RB, View and d-pad glyphs rendered from
// build/render-xbox-series-glyphs.cjs into src/assets/controllers/xbox/.
// PlayStation pads use the white PS5 button icons (extracted from
// build/controllers/playstation-sheet.png by build/extract-playstation-glyphs.ps1).
// Generic pads keep the original boxed hint-key badges.
const XBOX_ART: Record<ControllerButton, string> = {
  confirm: xboxA,
  back: xboxB,
  favorite: xboxX,
  metroInput: xboxY,
  view: xboxView,
  dpadUp: xboxDpadUp,
  dpadDown: xboxDpadDown,
  dpadLeft: xboxDpadLeft,
  dpadRight: xboxDpadRight,
  bumperLeft: xboxLb,
  bumperRight: xboxRb,
}

const PLAYSTATION_ART: Record<ControllerButton, string> = {
  confirm: psCross,
  back: psCircle,
  favorite: psSquare,
  metroInput: psTriangle,
  view: psCreate,
  dpadUp: psDpadUp,
  dpadDown: psDpadDown,
  dpadLeft: psDpadLeft,
  dpadRight: psDpadRight,
  bumperLeft: psL1,
  bumperRight: psR1,
}

const TEXT_GLYPHS: Record<GamepadKind, Record<ControllerButton, string>> = {
  xbox: {
    confirm: 'A',
    back: 'B',
    favorite: 'X',
    metroInput: 'Y',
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
    metroInput: '△',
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
    metroInput: 'Y',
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

/** The console button artwork for a hint, or null for pads that use text badges. */
export function controllerGlyphArt(
  kind: GamepadKind | null | undefined,
  button: ControllerButton,
): string | null {
  if (kind === 'xbox') return XBOX_ART[button]
  if (kind === 'playstation') return PLAYSTATION_ART[button]
  return null
}

/** A controller button hint: Xbox / PlayStation button art, or a boxed glyph for generic pads. */
export function ControllerGlyph({
  kind,
  button,
  className,
}: {
  kind: GamepadKind | null | undefined
  button: ControllerButton
  className?: string
}) {
  const art = controllerGlyphArt(kind, button)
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
