import browseUrl from './assets/sounds/metrox-browse.wav'
import confirmUrl from './assets/sounds/metrox-confirm.wav'
import accentUrl from './assets/sounds/metrox-accent.wav'
import backUrl from './assets/sounds/metrox-back.wav'
import { isMetroXControllerInput, vibrateMetroX } from './gamepad'

export type MetroXSound = 'browse' | 'confirm' | 'accent' | 'back'

interface SoundSpec {
  url: string
  volume: number
}

// Short UI clips extracted from the JoySystem reference video's launcher audio:
// browse    - the tonal tick played on every selection / filter move
// accent    - the brighter layered chime from a highlighted selection change
// confirm   - the rising multi-tone cue played when opening a game's details
// back      - the soft click played when closing back out of a view
// Keep relative levels close to the recording: accent is the boldest cue and
// back stays soft and brief.
const SOUNDS: Record<MetroXSound, SoundSpec> = {
  browse: { url: browseUrl, volume: 0.5 },
  accent: { url: accentUrl, volume: 0.72 },
  confirm: { url: confirmUrl, volume: 0.62 },
  back: { url: backUrl, volume: 0.32 },
}

const players = new Map<MetroXSound, HTMLAudioElement>()

let interfaceSoundsEnabled = true
let interfaceVolume = 1

/** Applies the sound options chosen in MetroX settings. */
export function configureMetroXSound(enabled: boolean, volume: number) {
  interfaceSoundsEnabled = Boolean(enabled)
  interfaceVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
}

function getPlayer(name: MetroXSound) {
  let player = players.get(name)
  if (!player) {
    const spec = SOUNDS[name]
    player = new Audio(spec.url)
    player.preload = 'auto'
    player.volume = spec.volume
    players.set(name, player)
  }
  return player
}

/** Warm the clips when MetroX opens so the first input is not delayed by decoding. */
export function preloadMetroXSounds() {
  for (const name of Object.keys(SOUNDS) as MetroXSound[]) {
    const player = getPlayer(name)
    try {
      player.load()
    } catch {
      /* a missing sound must never block navigation */
    }
  }
}

/**
 * Fire-and-forget UI sound. Replaying the same cue restarts it immediately so
 * held-stick key repeat stays crisp instead of queueing overlapping copies.
 */
export function playMetroXSound(
  name: MetroXSound,
  options: { force?: boolean; volume?: number } = {},
) {
  const spec = SOUNDS[name]
  const master =
    options.volume === undefined
      ? interfaceVolume
      : Number.isFinite(options.volume)
        ? Math.min(1, Math.max(0, options.volume))
        : interfaceVolume
  // Controller rumble follows the cue that is being played: the effective cue
  // volume (its relative level multiplied by the master volume) becomes the
  // vibration percentage. Haptics stay independent of the sound mute toggle.
  if (isMetroXControllerInput()) vibrateMetroX(Math.max(0, Math.min(1, spec.volume * master)))
  if (!interfaceSoundsEnabled && !options.force) return
  const player = getPlayer(name)
  try {
    if (!player.paused) player.pause()
    player.currentTime = 0
    player.volume = Math.max(0, Math.min(1, spec.volume * master))
    const result = player.play()
    if (result && typeof result.catch === 'function') result.catch(() => undefined)
  } catch {
    /* audio is best-effort; never interrupt controller or keyboard input */
  }
}
