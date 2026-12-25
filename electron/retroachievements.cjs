// Optional RetroAchievements sync for ReComp games.
//
// ReComp builds that include RetroAchievements support (casual mode) unlock
// achievements on retroachievements.org directly from the game. Metro can read
// the player's progress with their own username + Web API key and show the real
// achievement list in the library and MetroX. Credentials are stored only in
// userData/retroachievements.json on this PC and are sent only to
// retroachievements.org.
//
// Auto-linking uses the game's platform (recomp.party) to pick RetroAchievements
// console IDs and matches the canonical game title against that console's game
// list (cached for 24h). A ReComp's saved retroAchievements.gameId always wins,
// so users can override an auto-match from Edit ReComp.

const fs = require('fs/promises')
const path = require('path')

const API_BASE = 'https://retroachievements.org/API/'
const MEDIA_BASE = 'https://media.retroachievements.org'
const SETTINGS_FILE = 'retroachievements.json'
const GAME_LIST_TTL_MS = 24 * 60 * 60 * 1000
const SYNC_THROTTLE_MS = 5 * 60 * 1000
const REQUEST_SPACING_MS = 1100

const EMPTY_SETTINGS = { enabled: false, username: '', apiKey: '' }

// RetroAchievements console IDs. Entries for disc-era consoles (GameCube, Wii,
// Wii U, PS3, Xbox, Switch) are intentionally absent: RA does not run sets for
// them, and the ReComp Achievements docs note Xbox 360 is not covered either.
const PLATFORM_CONSOLES = [
  [/playstation 3|\bps3\b|xbox|switch|game ?cube|wii ?u|^wii$|nintendo wii|\b3ds\b|nintendo 3ds/i, []],
  [/nintendo 64|\bn64\b/i, [2]],
  [/snes|super nintendo|super famicom|super nes/i, [3]],
  [/game boy advance|\bgba\b/i, [5]],
  [/game boy color|\bgbc\b/i, [6]],
  [/game boy|\bgb\b/i, [4]],
  [/\bnes\b|famicom/i, [7]],
  [/playstation 2|\bps2\b/i, [21]],
  [/playstation portable|\bpsp\b/i, [41]],
  [/playstation|\bps1\b|\bpsx\b/i, [12]],
  [/dreamcast/i, [40]],
  [/saturn/i, [39]],
  [/sega cd|mega cd/i, [9]],
  [/32x/i, [10]],
  [/genesis|mega drive/i, [1]],
  [/master system/i, [11]],
  [/game gear/i, [15]],
  [/nintendo ds\b|\bnds\b/i, [18]],
  [/\bdsi\b/i, [78]],
  [/pc engine|turbografx/i, [8, 76]],
  [/neo geo pocket/i, [14]],
  [/wonderswan/i, [53]],
  [/virtual boy/i, [28]],
  [/atari 2600/i, [25]],
  [/atari 7800/i, [51]],
  [/atari lynx/i, [13]],
  [/atari jaguar/i, [17]],
  [/colecovision/i, [44]],
  [/intellivision/i, [45]],
  [/vectrex/i, [46]],
  [/msx/i, [29]],
  [/amiga/i, [35]],
  [/atari st/i, [36]],
  [/amstrad/i, [37]],
  [/apple ii/i, [38]],
  [/commodore 64|\bc64\b/i, [30]],
  [/pc-?fx/i, [49]],
  [/sg-?1000/i, [33]],
  [/ms-?dos|^dos\b/i, [26]],
  [/arcade/i, [27]],
  [/pokemon mini/i, [24]],
  [/sega pico/i, [68]],
  [/uzebox/i, [80]],
  [/wasm-?4/i, [72]],
  [/arduboy/i, [71]],
  [/tic-?80/i, [65]],
  [/mega duck/i, [69]],
  [/n-gage/i, [61]],
  [/watara/i, [63]],
]

const TITLE_STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and'])

function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    enabled: Boolean(source.enabled),
    username: typeof source.username === 'string' ? source.username.trim().slice(0, 60) : '',
    apiKey: typeof source.apiKey === 'string' ? source.apiKey.trim().slice(0, 120) : '',
  }
}

function hasCredentials(settings) {
  return Boolean(settings && settings.enabled && settings.username && settings.apiKey)
}

function pick(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key]
  }
  const lower = new Map(Object.keys(obj).map((key) => [key.toLowerCase(), key]))
  for (const key of keys) {
    const actual = lower.get(key.toLowerCase())
    if (actual !== undefined && obj[actual] !== undefined && obj[actual] !== null) return obj[actual]
  }
  return undefined
}

function toText(value) {
  if (value === undefined || value === null) return ''
  return String(value)
}

function toNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function mediaUrl(value, mediaBase = MEDIA_BASE) {
  const text = toText(value).trim()
  if (!text) return ''
  if (/^https?:\/\//i.test(text)) return text
  return `${MEDIA_BASE}${text.startsWith('/') ? '' : '/'}${text}`
}

function badgeUrls(badgeName, mediaBase = MEDIA_BASE) {
  const name = toText(badgeName).trim()
  if (!name) return { iconUrl: '', lockedIconUrl: '' }
  const safe = name.replace(/[^A-Za-z0-9_-]/g, '')
  if (!safe) return { iconUrl: '', lockedIconUrl: '' }
  return {
    iconUrl: `${mediaBase}/Badge/${safe}.png`,
    lockedIconUrl: `${mediaBase}/Badge/${safe}_lock.png`,
  }
}

// Parses RetroAchievements datetimes ("YYYY-MM-DD HH:mm:SS") as UTC.
function parseRaDate(value) {
  const text = toText(value).trim()
  if (!text) return undefined
  const parsed = new Date(text.includes('T') ? text : `${text.replace(' ', 'T')}Z`)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

function titleTokens(raw) {
  return toText(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => token && !TITLE_STOP_WORDS.has(token))
}

function titleScore(left, right) {
  const a = titleTokens(left)
  const b = titleTokens(right)
  if (a.length === 0 || b.length === 0) return 0
  const setA = new Set(a)
  const setB = new Set(b)
  let shared = 0
  for (const token of setA) if (setB.has(token)) shared += 1
  const dice = (2 * shared) / (setA.size + setB.size)
  const exact = a.join(' ') === b.join(' ') ? 0.04 : 0
  // Prefer the match whose token count is closest when the Dice score ties.
  const lengthPenalty = Math.min(0.03, Math.abs(setA.size - setB.size) * 0.004)
  return Math.max(0, dice + exact - lengthPenalty)
}

function consoleIdsForPlatform(platform) {
  const label = toText(platform).trim()
  if (!label) return []
  for (const [pattern, ids] of PLATFORM_CONSOLES) {
    if (pattern.test(label)) return ids
  }
  return []
}

function createRetroAchievements({ userDataPath, cacheDir, appVersion = '', apiBase = API_BASE, mediaBase = MEDIA_BASE }) {
  const settingsPath = path.join(userDataPath, SETTINGS_FILE)
  const gameListDir = path.join(cacheDir, 'retroachievements')
  const userAgent = `Metro-Launcher/${appVersion || '0'} (+https://github.com/Volt3d-ZA/metro-launcher)`
  const lastAttemptByGame = new Map()
  let nextRequestAt = 0
  let requestChain = Promise.resolve()

  async function readSettings() {
    try {
      const parsed = JSON.parse(await fs.readFile(settingsPath, 'utf-8'))
      return normalizeSettings(parsed)
    } catch {
      return { ...EMPTY_SETTINGS }
    }
  }

  async function saveSettings(input) {
    const current = await readSettings()
    const next = normalizeSettings({
      enabled: input && typeof input === 'object' && 'enabled' in input ? input.enabled : current.enabled,
      username:
        input && typeof input === 'object' && 'username' in input ? input.username : current.username,
      apiKey: input && typeof input === 'object' && 'apiKey' in input ? input.apiKey : current.apiKey,
    })
    await fs.mkdir(userDataPath, { recursive: true })
    await fs.writeFile(settingsPath, JSON.stringify(next, null, 2), 'utf-8')
    return next
  }

  async function throttle() {
    // Serialize requests and keep at least ~1 request per second, matching
    // RetroAchievements' documented Web API rate limit.
    const run = async () => {
      const wait = nextRequestAt - Date.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      nextRequestAt = Date.now() + REQUEST_SPACING_MS
    }
    const next = requestChain.then(run, run)
    requestChain = next.catch(() => {})
    return next
  }

  class RaError extends Error {}

  async function apiRequest(endpoint, params, settings) {
    const auth = normalizeSettings(settings)
    const query = new URLSearchParams({ z: auth.username, y: auth.apiKey })
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null) query.set(key, String(value))
    }
    const url = `${apiBase}${endpoint}?${query.toString()}`
    await throttle()
    let response
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      })
    } catch (error) {
      const reason =
        error && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'request timed out'
          : error instanceof Error
            ? error.message
            : String(error)
      throw new RaError(`RetroAchievements could not be reached (${reason}).`)
    }
    const text = await response.text().catch(() => '')
    let payload = null
    try {
      payload = text ? JSON.parse(text) : null
    } catch {
      payload = null
    }
    if (response.status === 401 || response.status === 403) {
      throw new RaError('RetroAchievements rejected the username or Web API key.')
    }
    if (!response.ok) {
      const message =
        payload && typeof payload === 'object'
          ? toText(pick(payload, 'error', 'message', 'Error', 'Message'))
          : ''
      throw new RaError(
        `RetroAchievements returned HTTP ${response.status}${message ? `: ${message}` : ''}`,
      )
    }
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const error = pick(payload, 'error', 'Error')
      const success = pick(payload, 'success', 'Success')
      if (success === false || (typeof error === 'string' && error.trim())) {
        throw new RaError(`RetroAchievements error: ${toText(error).trim() || 'request failed'}`)
      }
    }
    return payload
  }

  async function testConnection(override) {
    const saved = await readSettings()
    const effective = normalizeSettings({ ...saved, ...(override || {}), enabled: true })
    if (!effective.username || !effective.apiKey) {
      return { ok: false, error: 'Enter your RetroAchievements username and Web API key.' }
    }
    try {
      const consoles = await apiRequest('API_GetConsoleIDs.php', {}, effective)
      const count = Array.isArray(consoles)
        ? consoles.length
        : Array.isArray(pick(consoles, 'Consoles', 'consoles'))
          ? pick(consoles, 'Consoles', 'consoles').length
          : 0
      return { ok: true, consoles: count }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function readGameListCache(consoleId) {
    try {
      const parsed = JSON.parse(
        await fs.readFile(path.join(gameListDir, `games-${consoleId}.json`), 'utf-8'),
      )
      if (parsed && Array.isArray(parsed.games)) return parsed
    } catch {
      /* no cache yet */
    }
    return null
  }

  async function fetchGameList(consoleId, settings, force = false) {
    const cached = await readGameListCache(consoleId)
    if (!force && cached && Date.now() - toNumber(cached.fetchedAt) < GAME_LIST_TTL_MS) {
      return cached.games
    }
    try {
      const payload = await apiRequest('API_GetGameList.php', { i: consoleId, f: 1 }, settings)
      const games = (Array.isArray(payload) ? payload : [])
        .map((item) => ({
          id: toNumber(pick(item, 'ID', 'id')),
          title: toText(pick(item, 'Title', 'title')),
          consoleId: toNumber(pick(item, 'ConsoleID', 'consoleId'), consoleId),
          consoleName: toText(pick(item, 'ConsoleName', 'consoleName')),
          imageIcon: toText(pick(item, 'ImageIcon', 'imageIcon')),
          numAchievements: toNumber(pick(item, 'NumAchievements', 'numAchievements')),
          points: toNumber(pick(item, 'Points', 'points')),
        }))
        .filter((game) => game.id > 0 && game.numAchievements > 0)
      await fs.mkdir(gameListDir, { recursive: true })
      await fs.writeFile(
        path.join(gameListDir, `games-${consoleId}.json`),
        JSON.stringify({ fetchedAt: Date.now(), consoleId, games }),
        'utf-8',
      )
      return games
    } catch (error) {
      if (cached) return cached.games
      throw error
    }
  }

  async function autoMatch(game, settings) {
    const platform = game?.recomp?.platform || ''
    const consoleIds = consoleIdsForPlatform(platform)
    if (consoleIds.length === 0) return null
    const title = toText(game?.title).trim() || toText(game?.recomp?.title).trim()
    if (!title) return null
    const candidates = []
    for (const consoleId of consoleIds) {
      const games = await fetchGameList(consoleId, settings)
      for (const candidate of games) {
        const score = titleScore(title, candidate.title)
        if (score >= 0.76) candidates.push({ ...candidate, score })
      }
    }
    if (candidates.length === 0) return null
    const targetLength = titleTokens(title).length
    candidates.sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs(titleTokens(a.title).length - targetLength) -
          Math.abs(titleTokens(b.title).length - targetLength) ||
        b.numAchievements - a.numAchievements,
    )
    const best = candidates[0]
    const second = candidates[1]
    if (second && best.score - second.score < 0.015 && best.score < 1) {
      // Two different RA games match about equally well; do not guess.
      return null
    }
    return best
  }

  function linkFromProgress(progress, fallbackTitle, auto) {
    const gameId = toNumber(pick(progress, 'ID', 'id'))
    const title = toText(pick(progress, 'Title', 'title')) || fallbackTitle
    const imageIcon = toText(pick(progress, 'ImageIcon', 'imageIcon'))
    let iconUrl = mediaUrl(imageIcon, mediaBase)
    return {
      gameId,
      title,
      consoleId: toNumber(pick(progress, 'ConsoleID', 'consoleId')),
      consoleName: toText(pick(progress, 'ConsoleName', 'consoleName')),
      imageIcon,
      iconUrl,
      numAchievements: toNumber(pick(progress, 'NumAchievements', 'numAchievements')),
      auto: Boolean(auto),
      matchedAt: new Date().toISOString(),
    }
  }

  function normalizeAchievements(progress, gameId) {
    const raw = pick(progress, 'Achievements', 'achievements')
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object'
        ? Object.values(raw)
        : []
    const achievements = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const achievementId = toNumber(pick(item, 'ID', 'id'))
      if (achievementId <= 0) continue
      const title = toText(pick(item, 'Title', 'title')).trim()
      if (!title) continue
      const badgeName = toText(pick(item, 'BadgeName', 'badgeName'))
      const { iconUrl, lockedIconUrl } = badgeUrls(badgeName, mediaBase)
      achievements.push({
        id: `ra-${gameId}-${achievementId}`,
        apiName: String(achievementId),
        name: title,
        description: toText(pick(item, 'Description', 'description')).trim() || undefined,
        points: toNumber(pick(item, 'Points', 'points')),
        unlockedAt: parseRaDate(pick(item, 'DateEarned', 'dateEarned')),
        iconUrl: iconUrl || undefined,
        lockedIconUrl: lockedIconUrl || undefined,
        source: 'retroachievements',
      })
    }
    achievements.sort((a, b) => toNumber(a.apiName) - toNumber(b.apiName))
    return achievements
  }

  async function fetchProgress(gameId, settings) {
    const auth = normalizeSettings(settings)
    const progress = await apiRequest(
      'API_GetGameInfoAndUserProgress.php',
      { u: auth.username, g: gameId },
      auth,
    )
    if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
      throw new RaError('RetroAchievements returned an unexpected response.')
    }
    const id = toNumber(pick(progress, 'ID', 'id'))
    if (id <= 0) throw new RaError('RetroAchievements did not recognize that game ID.')
    return progress
  }

  // Resolves RA metadata + user progress for one ReComp. Returns one of:
  //   { status: 'unconfigured' }
  //   { status: 'throttled' }
  //   { status: 'nomatch', error }
  //   { status: 'error', error }
  //   { status: 'ok', link, achievements, numAchievements, numAwarded, completion }
  async function syncGame(game, { force = false } = {}) {
    const settings = await readSettings()
    if (!hasCredentials(settings)) return { status: 'unconfigured' }
    const now = Date.now()
    const previousAttempt = lastAttemptByGame.get(game.id) || 0
    if (!force && now - previousAttempt < SYNC_THROTTLE_MS) return { status: 'throttled' }
    lastAttemptByGame.set(game.id, now)

    try {
      const existing = game.retroAchievements
      let gameId = toNumber(existing?.gameId)
      let auto = Boolean(existing?.auto)
      let link = null
      if (!(gameId > 0)) {
        const match = await autoMatch(game, settings)
        if (!match) {
          return {
            status: 'nomatch',
            error: 'no RetroAchievements game matched automatically. Edit the ReComp and enter its RetroAchievements game ID, then sync again.',
          }
        }
        gameId = match.id
        auto = true
        link = {
          gameId: match.id,
          title: match.title,
          consoleId: match.consoleId,
          consoleName: match.consoleName,
          imageIcon: match.imageIcon,
          iconUrl: mediaUrl(match.imageIcon, mediaBase),
          numAchievements: match.numAchievements,
          auto: true,
          matchedAt: new Date(now).toISOString(),
        }
      }
      const progress = await fetchProgress(gameId, settings)
      const resolved = linkFromProgress(progress, existing?.title || game.title, auto)
      const achievements = normalizeAchievements(progress, gameId)
      if (achievements.length === 0) {
        return { status: 'error', error: 'RetroAchievements has no achievements listed for the linked game.' }
      }
      return {
        status: 'ok',
        link: resolved,
        achievements,
        numAchievements: achievements.length,
        numAwarded: achievements.filter((achievement) => achievement.unlockedAt).length,
        completion: toText(pick(progress, 'UserCompletion', 'userCompletion')),
        gameTitle: toText(pick(progress, 'Title', 'title')),
      }
    } catch (error) {
      return {
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  return {
    getSettings: readSettings,
    saveSettings,
    testConnection,
    syncGame,
  }
}

module.exports = {
  createRetroAchievements,
  consoleIdsForPlatform,
  titleScore,
}
