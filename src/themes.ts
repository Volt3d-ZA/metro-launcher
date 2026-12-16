export const THEMES = [
  { id: 'classic', label: 'CLASSIC' },
  { id: 'umbra', label: 'UMBRA' },
] as const

export type ThemeId = (typeof THEMES)[number]['id']
