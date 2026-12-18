interface MetroXThemeDefinition {
  id: 'joystation' | 'metro'
  label: string
  summary: string
  swatch: string
  /** Kept out of the theme picker until the theme is ready to return. */
  hidden?: boolean
}

// All implemented themes. Hidden entries stay available in code so they can be
// brought back by removing the flag.
const ALL_METROX_THEMES: readonly MetroXThemeDefinition[] = [
  {
    id: 'joystation',
    label: 'JOYSTATION',
    summary: 'The MetroX console look',
    swatch: 'linear-gradient(135deg, #0b121a 46%, #66c0f4 46%)',
  },
  {
    id: 'metro',
    label: 'METRO',
    summary:
      'The Xbox 360 dashboard layout with green hub tiles, a spotlight tile, peeking tiles, lowercase navigation, and dashboard motion',
    swatch: 'linear-gradient(135deg, #8c8c8c 22%, #4caf38 58%, #107c10 100%)',
    hidden: true,
  },
]

export type MetroXThemeId = MetroXThemeDefinition['id']

/** Themes currently offered in the MetroX control deck. */
export const METROX_THEMES: readonly MetroXThemeDefinition[] = ALL_METROX_THEMES.filter(
  (entry) => !entry.hidden,
)

export function metroXThemeDefinition(id: MetroXThemeId) {
  return METROX_THEMES.find((entry) => entry.id === id) ?? METROX_THEMES[0]
}
