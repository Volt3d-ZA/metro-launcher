import type { BuiltinWebAppId, Game } from './types'

export interface BuiltinWebAppDefinition {
  id: BuiltinWebAppId
  gameId: string
  title: string
  description: string
  genres: string[]
  coverUrl: string
  wideArtUrl: string
}

function svgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const YOUTUBE_LOGO = (x: number, y: number, w: number, h: number) => {
  const r = h * 0.28
  const triX = x + w * 0.4
  const triY = y + h * 0.28
  const triW = w * 0.24
  const triH = h * 0.44
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#ff0033"/>
    <path d="M${triX} ${triY} L${triX + triW} ${triY + triH / 2} L${triX} ${triY + triH} Z" fill="#ffffff"/>`
}

const youtubeCover = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#11151c"/><stop offset="0.55" stop-color="#090c11"/><stop offset="1" stop-color="#1c070b"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.34" r="0.48">
      <stop offset="0" stop-color="#ff0033" stop-opacity="0.34"/><stop offset="1" stop-color="#ff0033" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="600" height="900" fill="url(#bg)"/>
  <rect width="600" height="900" fill="url(#glow)"/>
  <g opacity="0.12" stroke="#ffffff" stroke-width="1">
    <path d="M0 150H600M0 300H600M0 450H600M0 600H600M0 750H600M150 0V900M300 0V900M450 0V900"/>
  </g>
  ${YOUTUBE_LOGO(180, 270, 240, 168)}
  <text x="300" y="560" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="88" font-weight="700" fill="#ffffff" letter-spacing="-2">YouTube</text>
  <text x="300" y="618" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="700" fill="#9fb2c8" letter-spacing="9">ON TV</text>
  <rect x="160" y="740" width="280" height="52" rx="26" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.2"/>
  <text x="300" y="773" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="21" font-weight="700" fill="#dfeaf5" letter-spacing="2">METROX APP</text>
</svg>`)

const youtubeWide = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#131922"/><stop offset="0.55" stop-color="#080b10"/><stop offset="1" stop-color="#1f070c"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.3" cy="0.45" r="0.5">
      <stop offset="0" stop-color="#ff0033" stop-opacity="0.38"/><stop offset="1" stop-color="#ff0033" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect width="1280" height="720" fill="url(#glow)"/>
  <g opacity="0.1" stroke="#ffffff" stroke-width="1">
    <path d="M0 120H1280M0 240H1280M0 360H1280M0 480H1280M0 600H1280M160 0V720M320 0V720M480 0V720M640 0V720M800 0V720M960 0V720M1120 0V720"/>
  </g>
  ${YOUTUBE_LOGO(170, 260, 250, 176)}
  <text x="470" y="382" font-family="Arial, Helvetica, sans-serif" font-size="122" font-weight="700" fill="#ffffff" letter-spacing="-3">YouTube</text>
  <text x="472" y="446" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#a7bbd0" letter-spacing="11">ON TV · METROX APP</text>
</svg>`)

const netflixCover = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#101013"/><stop offset="0.55" stop-color="#050506"/><stop offset="1" stop-color="#1c0305"/>
    </linearGradient>
    <linearGradient id="red" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f40612"/><stop offset="0.55" stop-color="#d90713"/><stop offset="1" stop-color="#8f040d"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.42" r="0.5">
      <stop offset="0" stop-color="#e50914" stop-opacity="0.3"/><stop offset="1" stop-color="#e50914" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="600" height="900" fill="url(#bg)"/>
  <rect width="600" height="900" fill="url(#glow)"/>
  <path d="M0 740 Q300 640 600 760 V900 H0Z" fill="#e50914" fill-opacity="0.08"/>
  <g transform="translate(180 180) scale(2.4)">
    <path d="M0 0 H22 L78 140 V0 H100 V200 H78 L22 60 V200 H0 Z" fill="url(#red)"/>
    <path d="M0 0 L22 0 L78 140 L78 164 Z" fill="#7a030a" fill-opacity="0.65"/>
  </g>
  <text x="300" y="730" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="66" font-weight="900" fill="#e50914" letter-spacing="5">NETFLIX</text>
  <rect x="160" y="790" width="280" height="52" rx="26" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.2"/>
  <text x="300" y="823" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="21" font-weight="700" fill="#dfeaf5" letter-spacing="2">METROX APP</text>
</svg>`)

const netflixWide = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="0.8">
      <stop offset="0" stop-color="#101013"/><stop offset="0.55" stop-color="#050506"/><stop offset="1" stop-color="#1e0306"/>
    </linearGradient>
    <linearGradient id="red" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f40612"/><stop offset="0.55" stop-color="#d90713"/><stop offset="1" stop-color="#8f040d"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.3" cy="0.45" r="0.5">
      <stop offset="0" stop-color="#e50914" stop-opacity="0.32"/><stop offset="1" stop-color="#e50914" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect width="1280" height="720" fill="url(#glow)"/>
  <path d="M0 620 Q640 520 1280 640 V720 H0Z" fill="#e50914" fill-opacity="0.09"/>
  <g transform="translate(150 210) scale(1.55)">
    <path d="M0 0 H22 L78 140 V0 H100 V200 H78 L22 60 V200 H0 Z" fill="url(#red)"/>
    <path d="M0 0 L22 0 L78 140 L78 164 Z" fill="#7a030a" fill-opacity="0.65"/>
  </g>
  <text x="520" y="372" font-family="Arial, Helvetica, sans-serif" font-size="112" font-weight="900" fill="#e50914" letter-spacing="8">NETFLIX</text>
  <text x="526" y="434" font-family="Arial, Helvetica, sans-serif" font-size="28" font-weight="700" fill="#a7b3c2" letter-spacing="10">METROX APP</text>
</svg>`)

export const BUILTIN_WEB_APPS: BuiltinWebAppDefinition[] = [
  {
    id: 'youtube',
    gameId: 'builtin:youtube',
    title: 'YouTube',
    description:
      'YouTube on the big screen with controller navigation. Opens the YouTube TV interface in Google Chrome (or regular YouTube in Microsoft Edge when Chrome is not installed). Click L3 + R3 for the floating Metro keyboard, and hold View + Menu to exit the app.',
    genres: ['Video', 'Streaming'],
    coverUrl: youtubeCover,
    wideArtUrl: youtubeWide,
  },
  {
    id: 'netflix',
    gameId: 'builtin:netflix',
    title: 'Netflix',
    description:
      'Watch Netflix in a fullscreen app window with controller navigation. Uses Microsoft Edge or Google Chrome with its own saved Netflix login. Click L3 + R3 for the floating Metro keyboard, and hold View + Menu to exit the app.',
    genres: ['Movies', 'TV', 'Streaming'],
    coverUrl: netflixCover,
    wideArtUrl: netflixWide,
  },
]

/** Synthesises the virtual library entries MetroX shows in its APPS tab. */
export function createBuiltinWebAppGames(): Game[] {
  return BUILTIN_WEB_APPS.map((app) => ({
    id: app.gameId,
    title: app.title,
    executablePath: '',
    coverUrl: app.coverUrl,
    wideArtUrl: app.wideArtUrl,
    favorite: false,
    category: 'app',
    builtinApp: app.id,
    addedAt: '2026-12-25T00:00:00.000Z',
    totalPlaySeconds: 0,
    achievements: [],
    description: app.description,
    genres: app.genres,
  }))
}
