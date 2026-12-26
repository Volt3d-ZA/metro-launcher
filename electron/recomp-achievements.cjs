// Recomp Achievements (recompstore.com / RecompLauncher) support for ReComp entries.
//
// Public metadata and achievement definitions come from recompstore.com/api/ach.php:
//   ?a=games            every game with a Recomp Achievements list (public)
//   ?a=game&game=<id>   one game's achievement definitions (public)
//   ?a=list&game=<id>   the full list with memory/event rules (launcher token)
//   ?a=mine&game=<id>   the signed-in account's unlocks for a game (launcher token)
//
// Sign-in uses RecompLauncher's device link (api/launcher.php?a=link-start and
// link-poll). A launcher token also lets Metro host the game's achievement
// channel (`RL_SESSION`, a local named pipe): the game reports unlocks there
// and Metro records them, shows its achievement toast and (for a project's own
// list) sends the session and unlocks to the player's RecompLauncher account.
//
// Some ReComp builds do not use the SDK pipe yet and keep their own trophy log
// instead (Awakenchan/LanternEngine writes `trophies.log`, one "id unix-time"
// line per unlock). When the linked list matches the game's platform, Metro
// also watches that log and records/toasts those unlocks.

const fs = require('fs/promises')
const fsSync = require('fs')
const path = require('path')
const net = require('net')
const crypto = require('crypto')

const DEFAULT_API_BASE = 'https://recompstore.com/api/ach.php'
const DEFAULT_LAUNCHER_API_BASE = 'https://recompstore.com/api/launcher.php'
const DEFAULT_REPO_MAP_URL =
  'https://raw.githubusercontent.com/alfaiotadev/recomp.party/main/data/launcher.json'
const STORE_MEDIA_BASE = 'https://recompstore.com'
const CACHE_DIR_NAME = 'recomp-achievements'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 20000
const TROPHY_POLL_MS = 1500
const CHECKIN_MS = 180000
const MAX_LINE_BYTES = 4 * 1024 * 1024
const AFTER_LOAD_CASUAL_MS = 10000

const PLATFORM_CONSOLES = [
  [/playstation\s*4|\bps4\b/i, 'ps4'],
  [/playstation\s*5|\bps5\b/i, 'ps5'],
  [/playstation\s*3|\bps3\b/i, 'ps3'],
  [/playstation\s*2|\bps2\b/i, 'ps2'],
  [/playstation|\bps1\b|\bpsx\b/i, 'psx'],
  [/nintendo\s*64|\bn64\b/i, 'n64'],
  [/game\s*cube|\bngc\b|\bgc\b/i, 'gc'],
  [/wii\s*u/i, 'wiiu'],
  [/\bwii\b/i, 'wii'],
  [/super\s*nintendo|snes/i, 'snes'],
  [/nintendo\s*entertainment|\bnes\b|famicom/i, 'nes'],
  [/game\s*boy\s*advance|\bgba\b/i, 'gba'],
  [/game\s*boy\s*color|\bgbc\b/i, 'gbc'],
  [/game\s*boy|\bgb\b/i, 'gb'],
  [/nintendo\s*ds|\bnds\b/i, 'nds'],
  [/\b3ds\b/i, '3ds'],
  [/xbox\s*360|x360/i, 'x360'],
  [/xbox|xbox\s*one|series/i, 'xbox'],
  [/dreamcast|\bdc\b/i, 'dc'],
  [/saturn/i, 'saturn'],
  [/mega\s*drive|genesis|\bmd\b/i, 'md'],
  [/master\s*system|\bsms\b/i, 'sms'],
  [/game\s*gear|\bgg\b/i, 'gg'],
  [/pc\s*engine|\bpce\b/i, 'pce'],
  [/arcade|mame/i, 'arcade'],
  [/switch/i, 'switch'],
]

function errorText(error) {
  if (!error) return 'Unknown error'
  if (error.name === 'AbortError') return 'request timed out'
  return error instanceof Error ? error.message : String(error)
}

function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function safeFilePart(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120)
}

function slugKey(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '')
}

function titleKey(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function consoleForPlatform(platform) {
  const text = String(platform || '')
  if (!text) return ''
  for (const [pattern, key] of PLATFORM_CONSOLES) {
    if (pattern.test(text)) return key
  }
  return ''
}

function similarity(a, b) {
  const A = String(a || '')
  const B = String(b || '')
  if (!A || !B) return 0
  if (A === B) return 1
  if (A.includes(B) || B.includes(A)) {
    return (Math.min(A.length, B.length) / Math.max(A.length, B.length)) * 0.9
  }
  const grams = (s) => {
    const set = new Set()
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2))
    return set
  }
  const ga = grams(A)
  const gb = grams(B)
  if (ga.size === 0 || gb.size === 0) return 0
  let shared = 0
  for (const g of ga) if (gb.has(g)) shared += 1
  return (2 * shared) / (ga.size + gb.size)
}

function uploadedIconUrl(icon) {
  if (typeof icon !== 'string' || !icon) return undefined
  const value = icon.trim()
  if (/^\/media\/ach\/[a-z0-9][a-z0-9-]{0,79}\/[a-f0-9]{16}\.(svg|png|webp)$/i.test(value)) {
    return `${STORE_MEDIA_BASE}${value}`
  }
  if (/^https:\/\/recompstore\.com\/media\/ach\//i.test(value)) return value
  return undefined
}

// Version spec check, matching RecompLauncher's rules: ">=1.4.0", "1.4.x",
// "1.4.0, 1.4.2", ">=1.2 <2.0" (spaces AND, commas or "||" either-or).
function versionKey(tag) {
  const parts = String(tag || '')
    .trim()
    .replace(/^[vV]/, '')
    .split(/[.\-+_ ]+/)
    .map((part) => {
      const match = /^\d+/.exec(part)
      return match ? Number(match[0]) : 0
    })
  while (parts.length < 4) parts.push(0)
  return parts
}

function compareVersion(a, b) {
  const A = versionKey(a)
  const B = versionKey(b)
  for (let i = 0; i < 4; i++) {
    if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1
  }
  return 0
}

function versionOk(spec, tag) {
  const raw = String(spec || '').trim()
  if (!raw || raw === '*') return true
  const have = String(tag || '').trim()
  if (!have) return true
  return raw
    .split(/[,|]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .some((alternative) =>
      alternative.split(/\s+/).every((one) => {
        const opMatch = /^(>=|<=|>|<|=)(.+)$/.exec(one)
        const op = opMatch ? opMatch[1] : '='
        const value = (opMatch ? opMatch[2] : one).trim()
        if (!value) return true
        if (/[xX*]/.test(value)) {
          const want = value.replace(/^[vV]/, '').split('.')
          const parts = have.replace(/^[vV]/, '').split(/[.\-]/)
          return want.every(
            (part, index) =>
              part === 'x' || part === 'X' || part === '*' || parts[index] === part,
          )
        }
        const cmp = compareVersion(have, value)
        if (op === '>=') return cmp >= 0
        if (op === '<=') return cmp <= 0
        if (op === '>') return cmp > 0
        if (op === '<') return cmp < 0
        return compareVersion(have, value) === 0
      }),
    )
}

function expandEnvPath(raw) {
  let value = String(raw || '').trim()
  if (!value) return ''
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  value = value.replace(/%([^%]+)%/g, (match, name) => process.env[name] ?? match)
  value = value.replace(/\$\{([^}]+)\}/g, (match, name) => process.env[name] ?? match)
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
    const home = process.env.USERPROFILE || process.env.HOME || ''
    value = home + value.slice(1)
  }
  return value.replace(/[\\/]+$/, '')
}

function parseTrophyLog(text) {
  const out = new Map()
  for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 2) continue
    const id = Number(parts[0])
    const when = Number(parts[1])
    if (!Number.isFinite(id) || !Number.isFinite(when)) continue
    const previous = out.get(id)
    if (previous == null || when < previous) out.set(id, when)
  }
  return out
}

function createRecompAchievements({
  userDataPath,
  cacheDir,
  appVersion = '',
  apiBase = process.env.METRO_RECOMP_ACH_API_BASE || DEFAULT_API_BASE,
  launcherApiBase = process.env.METRO_RECOMP_LAUNCHER_API_BASE || DEFAULT_LAUNCHER_API_BASE,
  repoMapUrl = process.env.METRO_RECOMP_MAP_URL || DEFAULT_REPO_MAP_URL,
  lanternConfigDir = process.env.METRO_LANTERN_CONFIG_DIR || '',
  onUnlock = null,
  log = () => {},
} = {}) {
  const userAgent = `Metro-Launcher/${appVersion || '0'} (+https://github.com/Volt3d-ZA/metro-launcher)`
  const settingsPath = path.join(userDataPath, 'recompachievements.json')
  const cacheRoot = path.join(cacheDir || path.join(userDataPath, 'achievement-cache'), CACHE_DIR_NAME)
  const gamesCachePath = path.join(cacheRoot, 'games.json')
  const repoMapCachePath = path.join(cacheRoot, 'repo-map.json')
  const detailsDir = path.join(cacheRoot, 'games')
  const listsDir = path.join(cacheRoot, 'lists')

  let settingsCache
  let pendingLink = null

  function note(message) {
    try {
      log(message)
    } catch {
      /* logging is best effort */
    }
  }

  async function requestJson(url, options = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS)
    try {
      const headers = {
        'User-Agent': userAgent,
        Accept: 'application/json',
        ...(options.headers || {}),
      }
      const init = { method: options.method || 'GET', headers, signal: controller.signal }
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json'
        init.body = JSON.stringify(options.body)
      }
      const response = await fetch(url, init)
      const text = await response.text()
      let json = null
      try {
        json = text ? JSON.parse(text) : null
      } catch {
        /* non-JSON body (proxy page, etc.) */
      }
      return { status: response.status, ok: response.ok, json, text }
    } catch (error) {
      throw new Error(errorText(error))
    } finally {
      clearTimeout(timer)
    }
  }

  function apiUrl(base, params) {
    const url = new URL(base)
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
    }
    return url.toString()
  }

  function apiCall(method, action, query, body, token) {
    const url = apiUrl(apiBase, { a: action, ...(query || {}) })
    const headers = token ? { 'X-RL-Token': token, Authorization: `Bearer ${token}` } : {}
    return requestJson(url, {
      method: method === 'POST' ? 'POST' : 'GET',
      headers,
      body: method === 'POST' ? body ?? {} : undefined,
    })
  }

  async function readJsonFile(filePath) {
    try {
      return JSON.parse(await fs.readFile(filePath, 'utf8'))
    } catch {
      return null
    }
  }

  async function writeJsonFile(filePath, value) {
    try {
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      const temporary = `${filePath}.${process.pid}.tmp`
      await fs.writeFile(temporary, JSON.stringify(value), 'utf8')
      await fs.rename(temporary, filePath)
    } catch {
      /* cache writes are best effort */
    }
  }

  // ------------------------------------------------------------ settings / account

  async function readRawSettings() {
    if (settingsCache !== undefined) return settingsCache
    const parsed = await readJsonFile(settingsPath)
    settingsCache = parsed && typeof parsed === 'object' ? parsed : {}
    return settingsCache
  }

  async function writeSettings(value) {
    settingsCache = value && typeof value === 'object' ? value : {}
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(settingsPath, JSON.stringify(settingsCache, null, 2), 'utf8')
  }

  async function readSettings() {
    const raw = await readRawSettings()
    return raw && typeof raw.token === 'string' && raw.token ? raw : null
  }

  function publicAccount(account) {
    if (!account || typeof account !== 'object') return null
    const username = String(account.username || account.name || '').trim()
    if (!username) return null
    return {
      uid: account.uid ?? account.id ?? undefined,
      username,
      avatar: typeof account.avatar === 'string' ? account.avatar : undefined,
    }
  }

  async function getSettings() {
    const raw = await readRawSettings()
    const signedIn = Boolean(raw && typeof raw.token === 'string' && raw.token)
    return {
      signedIn,
      account: signedIn ? publicAccount(raw.account) : null,
      linkedAt: signedIn ? raw.linkedAt || null : null,
    }
  }

  async function getDeviceId() {
    const raw = await readRawSettings()
    if (typeof raw.device === 'string' && raw.device) return raw.device
    const device = crypto.randomBytes(16).toString('hex')
    await writeSettings({ ...raw, device })
    return device
  }

  function cancelLink() {
    pendingLink = null
  }

  async function startLink() {
    cancelLink()
    const device = await getDeviceId()
    const response = await requestJson(apiUrl(launcherApiBase, { a: 'link-start' }), {
      method: 'POST',
      body: { device, os: 'windows', version: appVersion || '0' },
    })
    const json = response.json
    if (!response.ok || !json || !json.ok || !json.poll) {
      throw new Error(
        (json && typeof json.error === 'string' && json.error) ||
          `RecompLauncher sign-in could not start (HTTP ${response.status}).`,
      )
    }
    pendingLink = {
      poll: String(json.poll),
      code: String(json.code || ''),
      url: String(json.url || ''),
      intervalMs: Math.max(1, Number(json.interval) || 3) * 1000,
      expiresAt: Date.now() + (Number(json.expires) || 600) * 1000,
    }
    return {
      ok: true,
      code: pendingLink.code,
      url: pendingLink.url,
      intervalMs: pendingLink.intervalMs,
      expiresIn: Number(json.expires) || 600,
    }
  }

  async function pollLink() {
    if (!pendingLink) return { status: 'expired' }
    if (Date.now() > pendingLink.expiresAt) {
      pendingLink = null
      return { status: 'expired' }
    }
    const response = await requestJson(apiUrl(launcherApiBase, { a: 'link-poll' }), {
      method: 'POST',
      body: { poll: pendingLink.poll },
    })
    const json = response.json || {}
    if (json.token) {
      const account = publicAccount(json.account)
      const raw = await readRawSettings()
      await writeSettings({
        ...raw,
        token: String(json.token),
        account: account || undefined,
        linkedAt: new Date().toISOString(),
      })
      pendingLink = null
      note(`signed in${account?.username ? ` as ${account.username}` : ''}`)
      return { status: 'ok', account }
    }
    const status = String(json.status || '').toLowerCase()
    if (status === 'denied' || json.denied === true) {
      pendingLink = null
      return { status: 'denied' }
    }
    if (status === 'expired' || json.expired === true) {
      pendingLink = null
      return { status: 'expired' }
    }
    if (status === 'ok' || status === 'pending' || !status) {
      if (!response.ok && json.error) return { status: 'error', error: String(json.error) }
      return { status: 'pending' }
    }
    if (json.error) return { status: 'error', error: String(json.error) }
    return { status: 'pending' }
  }

  async function signOut() {
    const raw = await readRawSettings()
    const token = typeof raw.token === 'string' ? raw.token : ''
    pendingLink = null
    if (token) {
      try {
        await requestJson(apiUrl(launcherApiBase, { a: 'signout' }), {
          method: 'POST',
          headers: { 'X-RL-Token': token, Authorization: `Bearer ${token}` },
          body: {},
        })
      } catch {
        /* signing out locally still works offline */
      }
    }
    delete raw.token
    delete raw.account
    delete raw.linkedAt
    await writeSettings(raw)
    return { ok: true }
  }

  // ------------------------------------------------------------ public store data

  async function fetchStoreGames({ force = false } = {}) {
    const cached = await readJsonFile(gamesCachePath)
    if (
      !force &&
      cached &&
      Array.isArray(cached.games) &&
      Date.now() - Number(cached.fetchedAt) < CACHE_TTL_MS
    ) {
      return cached.games
    }
    try {
      const response = await apiCall('GET', 'games')
      const games = Array.isArray(response.json?.games) ? response.json.games : null
      if (!response.ok || !games) throw new Error(`Recomp Store returned HTTP ${response.status}`)
      await writeJsonFile(gamesCachePath, { fetchedAt: Date.now(), games })
      return games
    } catch (error) {
      if (cached && Array.isArray(cached.games)) return cached.games
      throw new Error(`Could not load Recomp Achievements games: ${errorText(error)}`)
    }
  }

  async function fetchStoreGame(gameId, { force = false } = {}) {
    const id = String(gameId || '').trim()
    if (!id) return null
    const filePath = path.join(detailsDir, `${safeFilePart(id)}.json`)
    const cached = await readJsonFile(filePath)
    if (!force && cached && Date.now() - Number(cached.fetchedAt) < CACHE_TTL_MS) {
      return cached.data || null
    }
    try {
      const response = await apiCall('GET', 'game', { game: id })
      if (response.status === 404 || response.json?.ok === false) {
        const reason = String(response.json?.error || '')
        if (response.status === 404 || !reason || /not found|no (achievement|list)/i.test(reason)) {
          await writeJsonFile(filePath, { fetchedAt: Date.now(), data: null })
          return null
        }
      }
      if (!response.ok || !response.json?.ok || !response.json.game) {
        throw new Error(`Recomp Store returned HTTP ${response.status}`)
      }
      await writeJsonFile(filePath, { fetchedAt: Date.now(), data: response.json })
      return response.json
    } catch (error) {
      if (cached && cached.data) return cached.data
      throw error
    }
  }

  async function getRepoMap({ force = false } = {}) {
    const cached = await readJsonFile(repoMapCachePath)
    if (
      !force &&
      cached &&
      cached.games &&
      Date.now() - Number(cached.fetchedAt) < CACHE_TTL_MS
    ) {
      return cached.games
    }
    try {
      const response = await requestJson(repoMapUrl, { timeoutMs: 15000 })
      if (!response.ok || !response.json?.games) throw new Error(`HTTP ${response.status}`)
      await writeJsonFile(repoMapCachePath, {
        fetchedAt: Date.now(),
        generatedAt: response.json.generatedAt || null,
        games: response.json.games,
      })
      return response.json.games
    } catch (error) {
      if (cached && cached.games) return cached.games
      note(`could not load the RecompLauncher project map: ${errorText(error)}`)
      return null
    }
  }

  async function readListCache(gameId) {
    const cached = await readJsonFile(path.join(listsDir, `${safeFilePart(gameId)}.json`))
    if (cached && cached.list && Array.isArray(cached.list.achievements)) {
      return { fetchedAt: Number(cached.fetchedAt) || 0, list: cached.list }
    }
    return null
  }

  async function getList(gameId, { force = false, token = '' } = {}) {
    const id = String(gameId || '').trim()
    if (!id) return null
    const cached = await readListCache(id)
    if (!token) return cached?.list || null
    if (!force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.list
    try {
      const response = await apiCall('GET', 'list', { game: id }, null, token)
      const list = response.json?.list
      if (!response.ok || !response.json?.ok || !list || !Array.isArray(list.achievements)) {
        if (response.status === 404 || response.status === 403) return cached?.list || null
        throw new Error(`HTTP ${response.status}`)
      }
      await writeJsonFile(path.join(listsDir, `${safeFilePart(id)}.json`), {
        fetchedAt: Date.now(),
        list,
      })
      return list
    } catch (error) {
      note(`could not load achievement list for ${id}: ${errorText(error)}`)
      return cached?.list || null
    }
  }

  // ------------------------------------------------------------ matching

  function findTitleMatch(storeGames, game) {
    const keys = new Set()
    for (const candidate of [game?.recomp?.title, game?.title]) {
      const key = titleKey(candidate)
      if (key) keys.add(key)
    }
    if (keys.size === 0) return null
    let matches = storeGames.filter(
      (entry) => keys.has(titleKey(entry?.game)) || keys.has(titleKey(entry?.label)),
    )
    if (matches.length <= 1) return matches[0] || null
    const consoleKey = consoleForPlatform(game?.recomp?.platform)
    if (consoleKey) {
      const sameConsole = matches.filter((entry) => String(entry?.console || '').toLowerCase() === consoleKey)
      if (sameConsole.length === 1) return sameConsole[0]
      if (sameConsole.length > 1) matches = sameConsole
      else return null
    }
    const repoSlug = slugKey(String(game?.recomp?.repo || '').split('/').pop() || '')
    if (!repoSlug) return null
    const ranked = matches
      .map((entry) => ({
        entry,
        score: Math.max(similarity(repoSlug, slugKey(entry.id)), similarity(repoSlug, slugKey(entry.name))),
      }))
      .sort((a, b) => b.score - a.score)
    if (ranked[0].score >= 0.8 && ranked[0].score - (ranked[1]?.score || 0) >= 0.15) {
      return ranked[0].entry
    }
    return null
  }

  async function resolveLink(game, { force = false } = {}) {
    const storeGames = await fetchStoreGames({ force })
    const byId = new Map(storeGames.map((entry) => [String(entry.id).toLowerCase(), entry]))
    let projectId = ''
    if (typeof game?.recomp?.achievementsId === 'string') {
      projectId = game.recomp.achievementsId.trim().toLowerCase()
    }
    if (!projectId) {
      const repo = String(game?.recomp?.repo || '').trim().toLowerCase()
      if (repo) {
        const repoMap = await getRepoMap({ force })
        if (repoMap) {
          const direct = repoMap[repo]
          const entry =
            direct ||
            Object.entries(repoMap).find(([key]) => key.toLowerCase() === repo)?.[1]
          if (entry && entry.id) projectId = String(entry.id).toLowerCase()
        }
        if (!projectId) {
          const repoSlug = slugKey(repo.split('/').pop() || '')
          if (repoSlug) {
            for (const entry of storeGames) {
              if (slugKey(entry.id) === repoSlug) {
                projectId = String(entry.id).toLowerCase()
                break
              }
            }
          }
        }
      }
    }
    if (projectId && byId.has(projectId)) {
      return { storeId: byId.get(projectId).id, matchedBy: 'project', storeGame: byId.get(projectId) }
    }
    const match = findTitleMatch(storeGames, game)
    if (match) return { storeId: match.id, matchedBy: 'title', storeGame: match }
    return null
  }

  // ------------------------------------------------------------ Lantern Engine trophies.log

  function lanternSettings() {
    const dirs = lanternConfigDir
      ? [lanternConfigDir]
      : [
          path.join(process.env.APPDATA || '', 'Lantern Engine'),
          path.join(process.env.APPDATA || '', 'bbport-launcher'),
        ].filter((dir) => dir && dir !== path.join('', ''))
    for (const dir of dirs) {
      try {
        const file = path.join(dir, 'settings.json')
        if (fsSync.existsSync(file)) {
          const parsed = JSON.parse(fsSync.readFileSync(file, 'utf8'))
          if (parsed && typeof parsed === 'object') return parsed
        }
      } catch {
        /* try the next settings folder */
      }
    }
    return null
  }

  function lanternTrophyLogPath(game, executablePath) {
    const settings = lanternSettings() || {}
    const exe = String(executablePath || game?.executablePath || '')
    const exeDir = exe ? path.dirname(exe) : ''
    const dataDirs = []
    const addData = (dir) => {
      const value = expandEnvPath(dir)
      if (value && !dataDirs.some((item) => item.toLowerCase() === value.toLowerCase())) {
        dataDirs.push(value)
      }
    }
    addData(process.env.BB_DATA_DIR || '')
    addData(settings.port_dir)
    if (exeDir) {
      addData(exeDir)
      addData(path.dirname(exeDir))
    }
    const roots = []
    const addRoot = (dir) => {
      const value = expandEnvPath(dir)
      if (value && !roots.some((item) => item.toLowerCase() === value.toLowerCase())) {
        roots.push(value)
      }
    }
    addRoot(settings.user_dir)
    for (const dir of dataDirs) addRoot(path.join(dir, 'user'))
    const profile = String(settings.player_profile || '').trim()
    const isMain = !profile || profile.toLowerCase() === 'main'
    const candidates = []
    for (const root of roots) {
      const profileRoot = isMain
        ? root
        : path.join(root, 'profiles', profile.replace(/[<>:"/\\|?*]/g, ''))
      candidates.push(path.join(profileRoot, 'trophies.log'))
    }
    let best = null
    for (const candidate of candidates) {
      try {
        const stat = fsSync.statSync(candidate)
        if (stat.isFile() && (!best || stat.mtimeMs > best.mtimeMs)) {
          best = { file: candidate, mtimeMs: stat.mtimeMs }
        }
      } catch {
        /* file may not exist yet */
      }
    }
    return best ? best.file : candidates[0] || null
  }

  function shouldUseTrophies(game, link, details) {
    if (!game || !link) return false
    const repo = String(game.recomp?.repo || '')
    const consoleName = String(
      details?.game?.console || link.storeGame?.console || '',
    ).toLowerCase()
    return link.matchedBy === 'title' || /awakenchan\/lanternengine/i.test(repo) || consoleName === 'ps4'
  }

  async function readLanternTrophies(game, executablePath) {
    const file = lanternTrophyLogPath(game, executablePath)
    if (!file) return null
    try {
      const text = await fs.readFile(file, 'utf8')
      return { file, map: parseTrophyLog(text) }
    } catch {
      return { file, map: new Map() }
    }
  }

  // ------------------------------------------------------------ sync

  async function syncGame(game, { force = false } = {}) {
    try {
      if (!game || game.category !== 'recomp') return { status: 'unavailable' }
      const link = await resolveLink(game, { force })
      if (!link) return { status: 'unavailable', reason: 'no-list' }
      const details = await fetchStoreGame(link.storeId, { force })
      if (!details) return { status: 'unavailable', reason: 'no-list' }
      const storeAchievements = Array.isArray(details.achievements) ? details.achievements : []
      if (storeAchievements.length === 0) return { status: 'unavailable', reason: 'no-list' }

      const settings = await readSettings()
      const token = settings?.token || ''
      let mine = null
      if (token && link.matchedBy === 'project') {
        const mineResponse = await apiCall('GET', 'mine', { game: link.storeId }, null, token).catch(
          () => null,
        )
        if (mineResponse && mineResponse.ok && Array.isArray(mineResponse.json?.unlocks)) {
          mine = mineResponse.json
        }
      }
      if (token) void getList(link.storeId, { force, token }).catch(() => null)
      const trophies = shouldUseTrophies(game, link, details)
        ? (await readLanternTrophies(game).catch(() => null))?.map || null
        : null

      const previous = new Map()
      const previousList = Array.isArray(game.achievements) ? game.achievements : []
      for (const achievement of previousList) {
        if (achievement?.source === 'recompachievements' && achievement.apiName) {
          previous.set(achievement.apiName, achievement)
        }
      }
      const mineAt = new Map()
      for (const item of Array.isArray(mine?.unlocks) ? mine.unlocks : []) {
        const id = num(item?.id)
        if (id == null) continue
        const at = num(item?.at)
        mineAt.set(
          id,
          at && at > 0 ? new Date(at * 1000).toISOString() : new Date().toISOString(),
        )
      }

      const unlockEvents = []
      const imported = []
      for (const entry of storeAchievements) {
        const id = num(entry?.id)
        if (id == null) continue
        const apiName = `recomp:${id}`
        const old = previous.get(apiName)
        const trophyAt = trophies?.get(id)
        const unlockedAt =
          mineAt.get(id) ||
          old?.unlockedAt ||
          (trophyAt != null ? new Date(trophyAt * 1000).toISOString() : undefined)
        if (unlockedAt && old && !old.unlockedAt) {
          unlockEvents.push({
            gameTitle: game.title,
            name: entry.title || `Achievement ${id}`,
            description: entry.description || '',
            coverUrl: game.coverUrl,
            unlockedAt,
          })
        }
        const iconUrl = uploadedIconUrl(entry.icon)
        const points = num(entry.points)
        imported.push({
          id: `recomp-${link.storeId}-${id}`,
          apiName,
          name: entry.title || `Achievement ${id}`,
          description: entry.description || undefined,
          unlockedAt,
          ...(points != null ? { points } : {}),
          ...(iconUrl ? { iconUrl, lockedIconUrl: iconUrl } : {}),
          source: 'recompachievements',
        })
      }
      if (imported.length === 0) return { status: 'unavailable', reason: 'no-list' }

      const previousLink = game.recompAchievements
      const linkInfo = {
        gameId: link.storeId,
        name: details.game?.name || link.storeGame?.name || link.storeId,
        title: details.game?.label || details.game?.game || link.storeGame?.label || game.title,
        ...(details.game?.console || link.storeGame?.console
          ? { console: details.game?.console || link.storeGame?.console }
          : {}),
        ...(details.game?.source || link.storeGame?.source
          ? { source: details.game?.source || link.storeGame?.source }
          : {}),
        total: imported.length,
        points: imported.reduce((sum, item) => sum + (item.points || 0), 0),
        matchedBy: link.matchedBy,
        linkedAt:
          previousLink &&
          previousLink.gameId === link.storeId &&
          previousLink.matchedBy === link.matchedBy &&
          previousLink.linkedAt
            ? previousLink.linkedAt
            : new Date().toISOString(),
      }
      const manual = previousList.filter((achievement) => !achievement.source && !achievement.auto)
      return {
        status: 'ok',
        link: linkInfo,
        achievements: imported,
        manual,
        unlockEvents,
      }
    } catch (error) {
      return { status: 'error', error: errorText(error) }
    }
  }

  // ------------------------------------------------------------ launch sessions

  function sendLine(socket, message) {
    try {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
    } catch {
      /* the game may already be gone */
    }
  }

  function buildAchievementLookup(storeAchievements, list) {
    const byId = new Map()
    const knownIds = new Set()
    for (const entry of Array.isArray(storeAchievements) ? storeAchievements : []) {
      const id = num(entry?.id)
      if (id == null) continue
      knownIds.add(id)
      byId.set(id, {
        id,
        title: entry.title || `Achievement ${id}`,
        description: entry.description || '',
        points: num(entry.points) || 0,
      })
    }
    for (const entry of Array.isArray(list?.achievements) ? list.achievements : []) {
      const id = num(entry?.id)
      if (id == null) continue
      knownIds.add(id)
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          title: entry.title || `Achievement ${id}`,
          description: entry.description || '',
          points: num(entry.points) || 0,
        })
      }
    }
    return { byId, knownIds }
  }

  function unlockedIdsFromGame(game) {
    const ids = new Set()
    for (const achievement of Array.isArray(game?.achievements) ? game.achievements : []) {
      if (achievement?.source !== 'recompachievements' || !achievement.unlockedAt) continue
      const match = /^recomp:(\d+)$/.exec(String(achievement.apiName || ''))
      if (match) ids.add(Number(match[1]))
    }
    return ids
  }

  async function prepareSession(input = {}) {
    try {
      const game = input.game
      if (!game || game.category !== 'recomp') return null
      const link = await resolveLink(game, { force: false }).catch(() => null)
      if (!link) {
        note(`no Recomp Achievements link for "${input.title || game.title}"`)
        return null
      }
      const details = await fetchStoreGame(link.storeId, { force: false }).catch(() => null)
      const storeAchievements = Array.isArray(details?.achievements) ? details.achievements : []
      const settings = await readSettings()
      const token = settings?.token || ''
      const list = await getList(link.storeId, { force: false, token }).catch(() => null)
      const source = String(
        details?.game?.source || link.storeGame?.source || list?.source || '',
      ).toLowerCase()
      const listSource = String(list?.source || source).toLowerCase()
      const wantPipe = Boolean(
        storeAchievements.length > 0 && (list || listSource === 'native' || source === 'native'),
      )
      const useTrophies =
        storeAchievements.length > 0 && shouldUseTrophies(game, link, details)
      if (!wantPipe && !useTrophies) {
        note(
          `no achievement channel for "${input.title || game.title}" (${link.storeId}, source=${source || listSource}${list ? ', list' : ''}, achievements=${storeAchievements.length})`,
        )
        return null
      }

      const startedAt = Date.now()
      const localId = crypto.randomBytes(8).toString('hex')
      const lookup = buildAchievementLookup(storeAchievements, list)
      const session = {
        profileId: input.profileId,
        gameId: input.gameId,
        title: input.title || game.title,
        coverUrl: input.coverUrl || game.coverUrl || '',
        storeId: link.storeId,
        matchedBy: link.matchedBy,
        source: source || listSource,
        token,
        list,
        storeGame: details?.game || link.storeGame || null,
        achievementById: lookup.byId,
        knownIds: lookup.knownIds,
        unlockedIds: unlockedIdsFromGame(game),
        startedAt,
        localId,
        env: null,
        pipeName: null,
        server: null,
        sockets: new Set(),
        trophyPath: null,
        trophiesSeen: new Map(),
        trophyTimer: null,
        trophyPolling: false,
        checkinTimer: null,
        uploadPromise: null,
        uploadServer: null,
        uploadDisabled: false,
        pendingUploads: [],
        uploading: false,
        saveLoadedAt: 0,
        casualReason: '',
        ended: false,
        connected: false,
      }

      if (useTrophies) {
        const logPath = lanternTrophyLogPath(game, input.executablePath)
        if (logPath) {
          session.trophyPath = logPath
          try {
            session.trophiesSeen = parseTrophyLog(await fs.readFile(logPath, 'utf8'))
          } catch {
            session.trophiesSeen = new Map()
          }
        }
      }

      if (wantPipe) {
        const pipeName = `\\\\.\\pipe\\RecompLauncher-${localId}`
        try {
          const server = net.createServer((socket) => attachSocket(session, socket))
          await new Promise((resolve, reject) => {
            const onError = (error) => reject(error)
            server.once('error', onError)
            server.listen(pipeName, () => {
              server.removeListener('error', onError)
              resolve()
            })
          })
          server.on('error', (error) => note(`achievement channel error: ${errorText(error)}`))
          session.pipeName = pipeName
          session.server = server
          session.env = { RL_SESSION: pipeName }
        } catch (error) {
          note(`could not open the achievement channel: ${errorText(error)}`)
          session.env = null
        }
      }

      if (session.trophyPath) {
        session.trophyTimer = setInterval(() => {
          void pollTrophies(session)
        }, TROPHY_POLL_MS)
        session.trophyTimer.unref?.()
      }
      session.checkinTimer = setInterval(() => {
        void uploadCheckin(session)
      }, CHECKIN_MS)
      session.checkinTimer.unref?.()

      note(
        `session ready for "${session.title}" (${link.storeId}, ${link.matchedBy}` +
          `${session.env ? ', channel' : ''}${session.trophyPath ? ', trophy log' : ''})`,
      )
      return session
    } catch (error) {
      note(`could not prepare the achievement session: ${errorText(error)}`)
      return null
    }
  }

  function attachSocket(session, socket) {
    if (session.ended) {
      socket.destroy()
      return
    }
    session.sockets.add(socket)
    if (!session.connected) {
      session.connected = true
      note(`game connected to the achievement channel for "${session.title}"`)
    }
    socket.on('error', () => {})
    socket.on('close', () => session.sockets.delete(socket))
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      if (buffer.length > MAX_LINE_BYTES) {
        buffer = ''
        return
      }
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line.trim()) {
          try {
            const message = JSON.parse(line)
            if (message && typeof message === 'object' && !Array.isArray(message)) {
              handleMessage(session, socket, message)
            }
          } catch {
            /* ignore malformed lines from the game */
          }
        }
        newline = buffer.indexOf('\n')
      }
    })
  }

  function matchingListEntry(session, predicate) {
    const entries = Array.isArray(session.list?.achievements) ? session.list.achievements : []
    return entries.find(predicate) || null
  }

  function handleMessage(session, socket, message) {
    const type = typeof message.t === 'string' ? message.t : ''
    switch (type) {
      case 'hello': {
        const version = typeof message.version === 'string' ? message.version.trim() : ''
        sendLine(socket, { t: 'quiet' })
        const list = session.list
        if (list) {
          const checked = typeof list.versions === 'string' ? list.versions : ''
          if (checked && version && !versionOk(checked, version)) {
            note(`achievement list paused for "${session.title}": rules were checked on ${checked}, game is ${version}`)
          } else {
            const rules = []
            for (const entry of Array.isArray(list.achievements) ? list.achievements : []) {
              const id = num(entry?.id)
              const trigger = typeof entry?.trigger === 'string' ? entry.trigger.trim() : ''
              if (id != null && trigger) rules.push({ id, trigger })
            }
            const boards =
              Array.isArray(list.leaderboards) && list.leaderboards.length > 0
                ? list.leaderboards
                : null
            const presence = list.rich_presence != null ? list.rich_presence : null
            if (rules.length > 0 || boards || presence) {
              const out = {
                t: 'list',
                achievements: rules,
                unlocked: [...session.unlockedIds].sort((a, b) => a - b),
              }
              if (boards) out.leaderboards = boards
              if (presence != null) out.rich_presence = presence
              sendLine(socket, out)
            }
          }
        }
        ensureUploadSession(session, version)
        break
      }
      case 'native_list': {
        for (const item of Array.isArray(message.achievements) ? message.achievements : []) {
          const id = num(item?.id)
          if (id == null) continue
          session.knownIds.add(id)
          if (!session.achievementById.has(id)) {
            session.achievementById.set(id, {
              id,
              title: String(item.title || `Achievement ${id}`),
              description: String(item.description || ''),
              points: num(item.gamerscore) != null ? Number(item.gamerscore) : 0,
            })
          }
        }
        break
      }
      case 'unlock': {
        const id = num(message.id)
        if (id != null) {
          void recordUnlock(session, id, {
            source: 'memory',
            frame: num(message.frame),
          })
        }
        break
      }
      case 'native': {
        const nativeId = num(message.id)
        if (nativeId == null) break
        const entry = matchingListEntry(
          session,
          (item) => num(item?.native) === nativeId,
        )
        const mapped = entry ? num(entry.id) ?? nativeId : nativeId
        void recordUnlock(session, mapped, {
          source: 'native',
          frame: num(message.frame),
          earlier: Boolean(message.earlier),
        })
        break
      }
      case 'event': {
        const name = typeof message.name === 'string' ? message.name : ''
        const entry = matchingListEntry(
          session,
          (item) => typeof item?.event === 'string' && item.event === name,
        )
        const id = entry ? num(entry.id) : null
        if (id == null) {
          note(`no achievement for event "${name}" in "${session.title}"`)
          break
        }
        void recordUnlock(session, id, {
          source: 'event',
          frame: num(message.frame),
          earlier: Boolean(message.earlier),
        })
        break
      }
      case 'progress': {
        // Progress is drawn by the game itself; nothing to record here.
        break
      }
      case 'save_loaded': {
        session.saveLoadedAt = Date.now()
        void uploadCheckin(session, { save_loaded: true })
        break
      }
      case 'casual': {
        session.casualReason =
          typeof message.reason === 'string' && message.reason ? message.reason.slice(0, 40) : 'casual'
        void uploadCheckin(session, { casual: session.casualReason })
        break
      }
      case 'list_ok':
      case 'presence':
      case 'lboard_start':
      case 'lboard_cancel':
      case 'lboard':
      case 'mem':
        break
      case 'broken': {
        note(`achievement rule not usable in "${session.title}": ${message.why || 'unknown'}`)
        break
      }
      default:
        break
    }
  }

  async function pollTrophies(session) {
    if (!session.trophyPath || session.trophyPolling || session.ended) return
    session.trophyPolling = true
    try {
      const text = await fs.readFile(session.trophyPath, 'utf8').catch(() => null)
      if (text == null) return
      const found = parseTrophyLog(text)
      for (const [id, when] of found) {
        if (session.trophiesSeen.has(id)) continue
        session.trophiesSeen.set(id, when)
        if (id <= 0) continue
        const earlier = when * 1000 < session.startedAt - 60000
        void recordUnlock(session, id, { source: 'trophy', atSeconds: when, earlier })
      }
    } finally {
      session.trophyPolling = false
    }
  }

  async function recordUnlock(session, rawId, options = {}) {
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) return
    if (!session.knownIds.has(id) && !session.achievementById.has(id)) return
    if (session.unlockedIds.has(id)) return
    session.unlockedIds.add(id)
    const achievement = session.achievementById.get(id)
    const atMs = options.atSeconds != null ? Number(options.atSeconds) * 1000 : Date.now()
    const unlockDate = new Date(Number.isFinite(atMs) ? atMs : Date.now())
    const unlockedAt = unlockDate.toISOString()
    const earlier = Boolean(options.earlier)
    let reason = ''
    if (earlier) reason = 'earlier'
    else if (session.casualReason) reason = session.casualReason
    else if (session.saveLoadedAt && Date.now() - session.saveLoadedAt < AFTER_LOAD_CASUAL_MS) {
      reason = 'save_loaded'
    }
    const casual = Boolean(reason)
    const payload = {
      profileId: session.profileId,
      gameId: session.gameId,
      storeId: session.storeId,
      achievementId: id,
      achievementKey: `recomp:${id}`,
      unlockedAt,
      name: achievement?.title || `Achievement ${id}`,
      description: achievement?.description || '',
      points: achievement?.points || 0,
      source: options.source || 'memory',
      earlier,
      casual,
      reason,
    }
    if (typeof onUnlock === 'function') {
      try {
        await onUnlock(payload)
      } catch (error) {
        note(`could not store unlock ${id} for "${session.title}": ${errorText(error)}`)
      }
    }
    if (session.token && session.matchedBy === 'project' && !session.uploadDisabled) {
      const item = {
        id,
        source: options.source || 'memory',
        at: Math.floor(unlockDate.getTime() / 1000),
      }
      if (options.frame != null && Number.isFinite(Number(options.frame))) {
        item.frame = Math.floor(Number(options.frame))
      }
      if (casual) {
        item.casual = true
        item.reason = reason
      }
      if (earlier) item.earlier = true
      session.pendingUploads.push(item)
      ensureUploadSession(session, '')
      void flushUploads(session)
    }
  }

  function ensureUploadSession(session, version) {
    if (!session.token || session.matchedBy !== 'project' || session.uploadDisabled) return
    if (session.uploadServer || session.uploadPromise) return
    const started = Math.floor(session.startedAt / 1000)
    const body = {
      game: session.storeId,
      version: version || '0',
      started,
      checkins: [started],
      local: session.localId,
    }
    if (session.casualReason) body.casual = session.casualReason
    session.uploadPromise = apiCall('POST', 'session-start', {}, body, session.token)
      .then((response) => {
        if (response.status === 401 || response.status === 403) {
          session.uploadDisabled = true
          return
        }
        const serverId = response.json?.session
        if (response.ok && serverId != null) {
          session.uploadServer = String(serverId)
          void flushUploads(session)
        }
      })
      .catch((error) => note(`session-start failed: ${errorText(error)}`))
      .finally(() => {
        session.uploadPromise = null
      })
  }

  async function flushUploads(session) {
    if (session.uploading || session.ended || !session.uploadServer || session.pendingUploads.length === 0) {
      return
    }
    session.uploading = true
    try {
      const batch = session.pendingUploads.splice(0, 100)
      const response = await apiCall(
        'POST',
        'unlocks',
        {},
        { session: session.uploadServer, unlocks: batch },
        session.token,
      )
      if (response.status === 401 || response.status === 403) {
        session.uploadDisabled = true
      } else if (!response.ok) {
        note(`unlock sync returned HTTP ${response.status}`)
      }
    } catch (error) {
      note(`unlock sync failed: ${errorText(error)}`)
    } finally {
      session.uploading = false
      if (session.pendingUploads.length > 0 && session.uploadServer && !session.ended) {
        void flushUploads(session)
      }
    }
  }

  async function uploadCheckin(session, extra = {}) {
    if (!session.uploadServer || session.uploadDisabled || session.ended) return
    const times = [Math.floor(Date.now() / 1000)]
    try {
      await apiCall(
        'POST',
        'checkin',
        {},
        { session: session.uploadServer, times, ...extra },
        session.token,
      )
    } catch {
      /* check-ins are best effort */
    }
  }

  async function endSession(session) {
    if (!session || session.ended) return
    session.ended = true
    if (session.pendingUploads.length > 0 && session.uploadServer && !session.uploadDisabled) {
      const batch = session.pendingUploads.splice(0)
      apiCall(
        'POST',
        'unlocks',
        {},
        { session: session.uploadServer, unlocks: batch },
        session.token,
      ).catch(() => {})
    }
    if (session.trophyTimer) {
      clearInterval(session.trophyTimer)
      session.trophyTimer = null
    }
    if (session.checkinTimer) {
      clearInterval(session.checkinTimer)
      session.checkinTimer = null
    }
    for (const socket of session.sockets) {
      try {
        socket.destroy()
      } catch {
        /* ignore */
      }
    }
    session.sockets.clear()
    if (session.server) {
      try {
        session.server.close()
      } catch {
        /* ignore */
      }
      session.server = null
    }
    if (session.uploadServer && !session.uploadDisabled) {
      const times = [Math.floor(Date.now() / 1000)]
      apiCall('POST', 'checkin', {}, { session: session.uploadServer, times }, session.token).catch(
        () => {},
      )
      if (session.pendingUploads.length > 0) void flushUploads(session)
    }
  }

  return {
    getSettings,
    startLink,
    pollLink,
    cancelLink,
    signOut,
    syncGame,
    prepareSession,
    endSession,
    // exported for tests
    _internal: {
      versionOk,
      parseTrophyLog,
      titleKey,
      findTitleMatch,
      lanternTrophyLogPath,
    },
  }
}

module.exports = { createRecompAchievements }
