// Built-in MetroX web apps (YouTube and Netflix).
//
// Both apps open in a dedicated Chromium browser app window (Google Chrome when
// installed, otherwise Microsoft Edge) with their own persistent profile under
// userData/web-apps/<id>. Chrome is preferred for YouTube because it honours the
// PS4/Leanback user agent that unlocks YouTube's TV interface; Edge ignores
// --user-agent, so YouTube falls back to the normal site there while Netflix
// works in either browser (Widevine DRM is built into Chrome and Edge).
//
// Controller input is handled by Metro Input (browser window focused + a
// launcher-style mouse & keys mapping), the floating Metro keyboard types into
// the focused window, and Metro's existing handoff/minimize logic minimizes
// MetroX while the app window is open and restores it when the browser exits.

const fs = require('fs')
const path = require('path')

const TV_USER_AGENT = 'Mozilla/5.0 (PS4; Leanback Shell) Cobalt/26.lts.0-qa; compatible;'

const WEB_APPS = {
  youtube: {
    id: 'youtube',
    gameId: 'builtin:youtube',
    title: 'YouTube',
    url: 'https://www.youtube.com/tv#/',
    fallbackUrl: 'https://www.youtube.com/',
    tvUserAgent: TV_USER_AGENT,
    profileName: 'youtube',
  },
  netflix: {
    id: 'netflix',
    gameId: 'builtin:netflix',
    title: 'Netflix',
    url: 'https://www.netflix.com/browse',
    fallbackUrl: 'https://www.netflix.com/browse',
    tvUserAgent: '',
    profileName: 'netflix',
  },
}

function existingFile(candidate) {
  try {
    return candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

function browserCandidates() {
  const local = process.env.LOCALAPPDATA || ''
  const pf = process.env.ProgramFiles || ''
  const pf86 = process.env['ProgramFiles(x86)'] || ''
  const chrome = [
    local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pf && path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pf86 && path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean)
  const edge = [
    pf86 && path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    pf && path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    local && path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean)
  return { chrome, edge }
}

function createWebApps({ userDataPath }) {
  // Tests can redirect browser profiles to a disposable directory so they
  // never touch the player's saved YouTube / Netflix sessions.
  const appsRoot = process.env.METRO_WEBAPP_PROFILE_ROOT
    ? path.resolve(process.env.METRO_WEBAPP_PROFILE_ROOT)
    : path.join(userDataPath, 'web-apps')

  function get(id) {
    return WEB_APPS[id] || null
  }

  function findBrowser() {
    const override = process.env.METRO_WEBAPP_BROWSER
    if (override && existingFile(override)) {
      const kind = /msedge/i.test(path.basename(override)) ? 'edge' : 'chrome'
      return { path: override, kind }
    }
    const { chrome, edge } = browserCandidates()
    const chromePath = chrome.find(existingFile)
    if (chromePath) return { path: chromePath, kind: 'chrome' }
    const edgePath = edge.find(existingFile)
    if (edgePath) return { path: edgePath, kind: 'edge' }
    return null
  }

  // Builds a launch description for one of the built-in web apps. The caller
  // spawns browserPath with args and tracks the resulting process.
  function resolve(id, { displayBounds } = {}) {
    const app = get(id)
    if (!app) return { ok: false, error: 'Unknown Metro web app.' }
    const browser = findBrowser()
    if (!browser) {
      return {
        ok: false,
        error: `${app.title} needs Google Chrome or Microsoft Edge installed to open.`,
      }
    }
    const profileDir = path.join(appsRoot, app.profileName)
    const envUrl = process.env[`METRO_WEBAPP_${app.id.toUpperCase()}_URL`]
    const tvLike = app.id === 'youtube' && browser.kind === 'chrome' && !envUrl
    const url = envUrl || (app.id === 'youtube' && browser.kind !== 'chrome' ? app.fallbackUrl : app.url)
    const width = Math.max(640, Math.round(Number(displayBounds?.width) || 1280))
    const height = Math.max(480, Math.round(Number(displayBounds?.height) || 720))
    const x = Math.round(Number(displayBounds?.x) || 0)
    const y = Math.round(Number(displayBounds?.y) || 0)
    const args = [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-mode',
      '--disable-sync',
      '--autoplay-policy=no-user-gesture-required',
      '--start-fullscreen',
      `--window-size=${width},${height}`,
      `--window-position=${x},${y}`,
    ]
    if (tvLike) args.push(`--user-agent=${app.tvUserAgent}`)
    if (process.env.METRO_WEBAPP_TEST_PORT) {
      args.push(`--remote-debugging-port=${Number(process.env.METRO_WEBAPP_TEST_PORT) || 0}`)
    }
    return {
      ok: true,
      app,
      browser,
      url,
      tvLike,
      profileDir,
      browserPath: browser.path,
      args,
    }
  }

  return { get, findBrowser, resolve, appsRoot }
}

// Stops any leftover browser process still using this app's private profile
// directory (for example after a crash) so the newly spawned process is the
// real browser window process that Metro can track.
function killProfileBrowsers(profileDir) {
  if (process.platform !== 'win32') return Promise.resolve(false)
  return new Promise((resolve) => {
    try {
      const { spawn } = require('child_process')
      const dir = String(profileDir || '').replace(/'/g, "''")
      const script = [
        `$dir = '${dir}'`,
        `$procs = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 })`,
        `foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }`,
        `if ($procs.Count -gt 0) { 'killed=' + $procs.Count }`,
      ].join('\n')
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true, stdio: 'ignore' },
      )
      proc.once('error', () => resolve(false))
      proc.once('exit', (code) => resolve(code === 0))
    } catch {
      resolve(false)
    }
  })
}

module.exports = { createWebApps, killProfileBrowsers, WEB_APPS, TV_USER_AGENT }
