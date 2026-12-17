export const METROX_THEMES = [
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
  },
] as const

export type MetroXThemeId = (typeof METROX_THEMES)[number]['id']

export function metroXThemeDefinition(id: MetroXThemeId) {
  return METROX_THEMES.find((entry) => entry.id === id) ?? METROX_THEMES[0]
}
