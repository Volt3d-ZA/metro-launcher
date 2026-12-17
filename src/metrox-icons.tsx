import type { ReactElement } from 'react'

// Dashboard tile glyphs shared by the METRO theme overlay and its live preview.
export const METRO_ICONS: Record<
  'pad' | 'star' | 'clock' | 'grid' | 'gear' | 'bag',
  ReactElement
> = {
  pad: (
    <svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <path d="M21 17.5h22c7.4 0 13 5.6 15 13.1l2.6 10.2c1.6 6.4-2.6 11.7-8 11.7-3.8 0-6.6-2-9-5.6l-3.2-4.9H23.6l-3.2 4.9c-2.4 3.6-5.2 5.6-9 5.6-5.4 0-9.6-5.3-8-11.7l2.6-10.2c2-7.5 7.6-13.1 15-13.1Z" />
      <path
        d="M19.2 27.6h4v-4h4.4v4h4v4.4h-4v4h-4.4v-4h-4z"
        fill="var(--metro-hub-cutout, #4fa912)"
      />
      <circle cx="43.4" cy="29.2" r="2.8" fill="var(--metro-hub-cutout, #4fa912)" />
      <circle cx="49.2" cy="35" r="2.8" fill="var(--metro-hub-cutout, #4fa912)" />
      <circle cx="37.6" cy="35" r="2.8" fill="var(--metro-hub-cutout, #4fa912)" />
      <circle cx="43.4" cy="40.8" r="2.8" fill="var(--metro-hub-cutout, #4fa912)" />
    </svg>
  ),
  star: (
    <svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <path d="M32 7.5 40 24l18.2 2.6L45.2 39.5 49.5 57.6 32 48.3 14.5 57.6l4.3-18.1L5.8 26.6 24 24Z" />
    </svg>
  ),
  clock: (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="4.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="32" cy="32" r="22" />
      <path d="M32 18.5V33l9.5 5.5" />
    </svg>
  ),
  grid: (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="4.5"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="12" y="12" width="17" height="17" />
      <rect x="35" y="12" width="17" height="17" />
      <rect x="12" y="35" width="17" height="17" />
      <rect x="35" y="35" width="17" height="17" />
    </svg>
  ),
  gear: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
  bag: (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="4.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 23h36l-3 29H17Z" />
      <path d="M23 23v-3.5a9 9 0 0 1 18 0V23" />
      <path d="M32 32v12M26 38h12" />
    </svg>
  ),
}
