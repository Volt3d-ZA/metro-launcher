import type { GamepadKind } from './gamepad'

export type ControllerButton = 'confirm' | 'back' | 'favorite' | 'library' | 'settings'

// The original MetroX controller glyphs, shared by every UI button hint so
// Xbox and PlayStation pads always render their own face-button art.
const CONTROLLER_GLYPHS: Record<'xbox' | 'playstation', Record<ControllerButton, string>> = {
  xbox: {
    confirm: 'A',
    back: 'B',
    favorite: 'X',
    library: 'Y',
    settings: 'VIEW',
  },
  playstation: {
    confirm: '✕',
    back: '○',
    favorite: '□',
    library: '△',
    settings: 'SHARE',
  },
}

export function controllerGlyph(
  kind: GamepadKind | null | undefined,
  button: ControllerButton,
): string {
  return kind === 'playstation' ? CONTROLLER_GLYPHS.playstation[button] : CONTROLLER_GLYPHS.xbox[button]
}

/** A controller button badge drawn with the original MetroX hint-key art. */
export function ControllerGlyph({
  kind,
  button,
  className,
}: {
  kind: GamepadKind | null | undefined
  button: ControllerButton
  className?: string
}) {
  return (
    <kbd
      className={className ? `controller-glyph ${className}` : 'controller-glyph'}
      aria-hidden="true"
    >
      {controllerGlyph(kind, button)}
    </kbd>
  )
}
