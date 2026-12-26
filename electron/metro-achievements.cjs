// Metro Achievements for ReComp games — Metro's own local achievement engine.
//
// No external account or service is used. Sets live in electron/achievements/*.json
// (bundled) and %APPDATA%\metro-launcher\achievements\*.json (extra/overrides).
//
// List format (format 1):
//   {
//     "format": 1,
//     "id": "bloodborne",
//     "name": "Bloodborne",
//     "titles": ["Bloodborne"],
//     "platforms": ["PlayStation 4"],
//     "repos": ["Awakenchan/LanternEngine"],            (optional preferred match)
//     "detect": { "trophiesLog": true },
//     "achievements": [
//       { "id": 1, "name": "...", "description": "...", "points": 25,
//         "type": "win|progression|missable",
//         "event": "beat_boss",        (SDK event name)
//         "trigger": "0xH0010=7",      (rcheevos memory rule sent to the game's SDK)
//         "native": 12,                (native Xbox achievement id)
//         "trophy": 1 }                (trophy log id; defaults to id)
//     ]
//   }
//
// Unlock sources:
//   - The game's own local trophy log (`trophies.log`, written by Awakenchan/LanternEngine):
//     "<trophy-id> <unix-time>" lines. Read on sync/launch and polled while the game runs.
//   - A local named pipe opened for every ReComp launch. Both RL_SESSION (what builds using
//     the Recomp Achievements SDK connect to) and METRO_ACH_SESSION (Metro's own SDK) are set
//     to it. Messages are JSON lines:
//       from the game: hello, native_list, unlock, event, native, progress, save_loaded,
//                      casual, broken, lboard, presence (unknown lines are ignored)
//       to the game:   quiet, list (memory rules "trigger" + already unlocked ids)
//     native_list works with no list at all: Xbox 360 / native achievements are taken from
//     the game's own runtime (id, title, description, gamerscore).

const fs = require('fs/promises')
const fsSync = require('fs')
const path = require('path')
const net = require('net')
const crypto = require('crypto')

const TROPHY_POLL_MS = 1500
const MAX_LINE_BYTES = 1024 * 1024
const NATIVE_ID_MAX = 0xffff

function errorText(error) {
  if (!error) return 'Unknown error'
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

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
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
    if (!Number.isInteger(id) || id < 0 || !Number.isFinite(when)) continue
    const previous = out.get(id)
    if (previous == null || when < previous) out.set(id, when)
  }
  return out
}

// Map an Xbox gamerscore to Metro's 5/10/25/50 point scale.
function pointsFromGamerscore(gamerscore) {
  const value = Number(gamerscore) || 0
  if (value <= 0) return 0
  if (value <= 10) return 5
  if (value <= 25) return 10
  if (value <= 50) return 25
  return 50
}

function nativeAchievementKey(nativeId) {
  return `metro:native:${nativeId}`
}

function isMetroAchievement(achievement) {
  return Boolean(
    achievement &&
      (achievement.source === 'metro' || achievement.source === 'recompachievements'),
  )
}

function achievementApiKey(achievement) {
  return typeof achievement?.apiName === 'string' ? achievement.apiName : ''
}

function achievementNumericId(achievement) {
  const key = achievementApiKey(achievement)
  const listMatch = /^metro:(\d+)$/.exec(key)
  if (listMatch) return Number(listMatch[1])
  const legacyMatch = /^recomp:(\d+)$/.exec(key)
  if (legacyMatch) return Number(legacyMatch[1])
  return null
}

function normalizeList(raw, fileName = '') {
  if (!raw || typeof raw !== 'object') return null
  if (raw.format !== 1) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const name = typeof raw.name === 'string' ? raw.name.trim() : id
  if (!id || !name) return null
  const achievements = []
  const seen = new Set()
  for (const entry of Array.isArray(raw.achievements) ? raw.achievements : []) {
    const aid = num(entry?.id)
    if (aid == null || !Number.isInteger(aid) || seen.has(aid)) continue
    const title =
      typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : `Achievement ${aid}`
    seen.add(aid)
    const normalized = {
      id: aid,
      name: title,
      description: typeof entry.description === 'string' ? entry.description.trim() : '',
      points: Math.max(0, Math.floor(num(entry.points) || 0)),
      type: typeof entry.type === 'string' ? entry.type : '',
    }
    if (typeof entry.event === 'string' && entry.event) normalized.event = entry.event
    if (typeof entry.trigger === 'string' && entry.trigger.trim()) {
      normalized.trigger = entry.trigger.trim()
    }
    const nativeId = num(entry.native)
    if (nativeId != null && Number.isInteger(nativeId) && nativeId >= 0) {
      normalized.native = nativeId
    }
    const trophyId = num(entry.trophy)
    if (trophyId != null && Number.isInteger(trophyId) && trophyId >= 0) {
      normalized.trophy = trophyId
    }
    achievements.push(normalized)
  }
  if (achievements.length === 0) return null
  return {
    id,
    name,
    titles: (Array.isArray(raw.titles) ? raw.titles : []).filter(
      (item) => typeof item === 'string' && item.trim(),
    ),
    platforms: (Array.isArray(raw.platforms) ? raw.platforms : []).filter(
      (item) => typeof item === 'string' && item.trim(),
    ),
    repos: (Array.isArray(raw.repos) ? raw.repos : []).filter(
      (item) => typeof item === 'string' && item.trim(),
    ),
    detect: raw.detect && typeof raw.detect === 'object' ? raw.detect : {},
    achievements,
    fileName,
  }
}

function createMetroAchievements({
  userDataPath,
  listDirs,
  listDir,
  appVersion = '',
  lanternConfigDir = process.env.METRO_LANTERN_CONFIG_DIR || '',
  onUnlock = null,
  onNativeList = null,
  log = () => {},
} = {}) {
  void appVersion
  const envDirs = String(process.env.METRO_ACHIEVEMENTS_DIR || '')
    .split(path.delimiter)
    .map((item) => item.trim())
    .filter(Boolean)
  const resolvedDirs = (() => {
    if (Array.isArray(listDirs) && listDirs.length > 0) return listDirs.filter(Boolean)
    if (typeof listDir === 'string' && listDir) return [listDir]
    if (envDirs.length > 0) return envDirs
    const dirs = [path.join(__dirname, 'achievements')]
    if (userDataPath) dirs.push(path.join(userDataPath, 'achievements'))
    return dirs
  })()
  let listsCache = null
  let listsCacheKey = ''

  function note(message) {
    try {
      log(message)
    } catch {
      /* logging is best effort */
    }
  }

  async function loadLists() {
    const dirsKey = resolvedDirs.join('\n')
    if (listsCache && listsCacheKey === dirsKey) return listsCache
    const byId = new Map()
    const order = []
    for (const dir of resolvedDirs) {
      let files = []
      try {
        files = (await fs.readdir(dir)).filter((name) => /\.json$/i.test(name)).sort()
      } catch {
        files = []
      }
      for (const file of files) {
        try {
          const raw = JSON.parse(await fs.readFile(path.join(dir, file), 'utf8'))
          const list = normalizeList(raw, file)
          if (!list) continue
          if (!byId.has(list.id)) order.push(list.id)
          byId.set(list.id, list)
        } catch (error) {
          note(`could not read achievement list ${file}: ${errorText(error)}`)
        }
      }
    }
    listsCache = order.map((id) => byId.get(id)).filter(Boolean)
    listsCacheKey = dirsKey
    return listsCache
  }

  function platformMatches(gamePlatform, listPlatforms) {
    if (!Array.isArray(listPlatforms) || listPlatforms.length === 0) return true
    const have = normalizeText(gamePlatform)
    if (!have) return true
    return listPlatforms.some((candidate) => normalizeText(candidate) === have)
  }

  function titleMatches(game, list) {
    if (!Array.isArray(list.titles) || list.titles.length === 0) return false
    const keys = new Set()
    for (const candidate of [game?.recomp?.title, game?.title]) {
      const key = normalizeText(candidate)
      if (key) keys.add(key)
    }
    return list.titles.some((title) => keys.has(normalizeText(title)))
  }

  async function matchList(game) {
    if (!game) return null
    const lists = await loadLists()
    const repo = String(game.recomp?.repo || '').trim().toLowerCase()
    const platform = game.recomp?.platform || ''
    let best = null
    let bestScore = -1
    for (const list of lists) {
      if (!titleMatches(game, list)) continue
      if (!platformMatches(platform, list.platforms)) continue
      let score = 1
      if (repo && list.repos.some((item) => item.trim().toLowerCase() === repo)) score += 10
      if (list.repos.length > 0 && score === 1) score = 0.5
      if (score > bestScore) {
        best = list
        bestScore = score
      }
    }
    return best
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

  // Lantern Engine keeps its trophy log in the profile's saves folder. Older packages
  // put it in <user>/savedata/trophies.log; current ones use <user>/trophies.log.
  // Return every plausible location so both layouts (and a file that appears after
  // launch) are covered.
  function lanternTrophyLogPaths(game, executablePath) {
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
    const addCandidate = (file) => {
      const key = file.toLowerCase()
      if (!candidates.some((item) => item.toLowerCase() === key)) candidates.push(file)
    }
    for (const root of roots) {
      const profileRoot = isMain
        ? root
        : path.join(root, 'profiles', profile.replace(/[<>:"/\\|?*]/g, ''))
      addCandidate(path.join(profileRoot, 'savedata', 'trophies.log'))
      addCandidate(path.join(profileRoot, 'trophies.log'))
    }
    return candidates
  }

  function lanternTrophyLogPath(game, executablePath) {
    const candidates = lanternTrophyLogPaths(game, executablePath)
    let best = null
    for (const candidate of candidates) {
      try {
        const stat = fsSync.statSync(candidate)
        if (stat.isFile() && (!best || stat.mtimeMs > best.mtimeMs)) {
          best = { file: candidate, mtimeMs: stat.mtimeMs }
        }
      } catch {
        /* the file may not exist yet */
      }
    }
    return best ? best.file : candidates[0] || null
  }

  async function readTrophies(game, executablePath) {
    const files = lanternTrophyLogPaths(game, executablePath)
    if (files.length === 0) return null
    const merged = new Map()
    for (const file of files) {
      let text = null
      try {
        text = await fs.readFile(file, 'utf8')
      } catch {
        continue
      }
      for (const [id, when] of parseTrophyLog(text)) {
        const previous = merged.get(id)
        if (previous == null || when < previous) merged.set(id, when)
      }
    }
    return { files, map: merged }
  }

  // ------------------------------------------------------------ sync

  function buildLink(list, previousLink) {
    const total = list.achievements.length
    const points = list.achievements.reduce((sum, entry) => sum + entry.points, 0)
    const detectedBy = list.detect?.trophiesLog ? 'trophies-log' : 'pipe'
    return {
      listId: list.id,
      name: list.name,
      total,
      points,
      detectedBy,
      linkedAt:
        previousLink && previousLink.listId === list.id && previousLink.linkedAt
          ? previousLink.linkedAt
          : new Date().toISOString(),
    }
  }

  async function syncGame(game, { force = false } = {}) {
    void force
    try {
      if (!game || game.category !== 'recomp') return { status: 'unavailable' }
      const list = await matchList(game)
      if (!list) return { status: 'unavailable', reason: 'no-list' }
      const trophies = list.detect?.trophiesLog
        ? (await readTrophies(game, game.executablePath).catch(() => null))?.map || null
        : null
      const previousByKey = new Map()
      const previousById = new Map()
      const previousList = Array.isArray(game.achievements) ? game.achievements : []
      for (const achievement of previousList) {
        if (!isMetroAchievement(achievement)) continue
        const key = achievementApiKey(achievement)
        if (key) previousByKey.set(key, achievement)
        const id = achievementNumericId(achievement)
        if (id != null) previousById.set(id, achievement)
      }
      const unlockEvents = []
      const imported = []
      for (const entry of list.achievements) {
        const key = `metro:${entry.id}`
        const old = previousByKey.get(key) || previousById.get(entry.id)
        const trophyId = entry.trophy ?? entry.id
        const trophyAt = trophies?.get(trophyId)
        const unlockedAt =
          old?.unlockedAt ||
          (trophyAt != null ? new Date(trophyAt * 1000).toISOString() : undefined)
        if (unlockedAt && old && !old.unlockedAt) {
          unlockEvents.push({
            gameTitle: game.title,
            name: entry.name,
            description: entry.description || '',
            coverUrl: game.coverUrl,
            unlockedAt,
          })
        }
        imported.push({
          id: `metro-${list.id}-${entry.id}`,
          apiName: key,
          name: entry.name,
          ...(entry.description ? { description: entry.description } : {}),
          ...(entry.points > 0 ? { points: entry.points } : {}),
          ...(unlockedAt ? { unlockedAt } : {}),
          source: 'metro',
        })
      }
      // Keep dynamic native achievements reported by the game's runtime, if any.
      const dynamic = previousList.filter(
        (achievement) => isMetroAchievement(achievement) && achievement.nativeId != null,
      )
      const manual = previousList.filter((achievement) => !achievement.source && !achievement.auto)
      return {
        status: 'ok',
        link: buildLink(list, game.recompAchievements),
        achievements: imported,
        dynamic,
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

  function unlockedKeysFromGame(game) {
    const keys = new Set()
    for (const achievement of Array.isArray(game?.achievements) ? game.achievements : []) {
      if (!isMetroAchievement(achievement) || !achievement.unlockedAt) continue
      const key = achievementApiKey(achievement)
      if (key) keys.add(key)
    }
    return keys
  }

  function listRef(list, entry) {
    const key = `metro:${entry.id}`
    return {
      key,
      name: entry.name,
      description: entry.description || '',
      points: entry.points || 0,
      numericId: entry.id,
      nativeId: entry.native,
    }
  }

  function nativeRef(list, nativeId) {
    const listEntry = list
      ? list.achievements.find((entry) => entry.native === nativeId)
      : null
    if (listEntry) return listRef(list, listEntry)
    return null
  }

  async function prepareSession(input = {}) {
    try {
      const game = input.game
      if (!game || game.category !== 'recomp') return null
      const list = await matchList(game).catch(() => null)
      const startedAt = Date.now()
      const localId = crypto.randomBytes(8).toString('hex')
      const session = {
        profileId: input.profileId,
        gameId: input.gameId,
        title: input.title || game.title,
        coverUrl: input.coverUrl || game.coverUrl || '',
        list: list || null,
        listId: list?.id || '',
        achievementById: new Map((list?.achievements || []).map((entry) => [entry.id, entry])),
        nativeAchievements: new Map(),
        unlockedKeys: unlockedKeysFromGame(game),
        startedAt,
        localId,
        env: null,
        pipeName: null,
        server: null,
        sockets: new Set(),
        trophyPaths: [],
        trophiesSeen: new Map(),
        trophyTimer: null,
        trophyPolling: false,
        ended: false,
        connected: false,
      }

      const pipeName = `\\\\.\\pipe\\MetroAchievements-${localId}`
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
        server.on('error', (error) => note(`achievement pipe error: ${errorText(error)}`))
        session.pipeName = pipeName
        session.server = server
        // RL_SESSION is what builds using the Recomp Achievements SDK connect to;
        // METRO_ACH_SESSION is Metro's own name for the same pipe protocol.
        session.env = { RL_SESSION: pipeName, METRO_ACH_SESSION: pipeName }
      } catch (error) {
        note(`could not open the Metro achievements pipe: ${errorText(error)}`)
        session.env = null
      }

      if (list?.detect?.trophiesLog) {
        const logPaths = lanternTrophyLogPaths(game, input.executablePath)
        if (logPaths.length > 0) {
          session.trophyPaths = logPaths
          session.trophiesSeen =
            (await readTrophies(game, input.executablePath).catch(() => null))?.map || new Map()
          session.trophyTimer = setInterval(() => {
            void pollTrophies(session)
          }, TROPHY_POLL_MS)
          session.trophyTimer.unref?.()
        }
      }

      if (!session.server && session.trophyPaths.length === 0) {
        await endSession(session)
        return null
      }
      note(
        `session ready for "${session.title}" (${list ? `${list.id}: ${list.achievements.length} achievements` : 'native achievements only'}` +
          `${session.server ? ', pipe' : ''}${session.trophyPaths.length > 0 ? ', trophy log' : ''})`,
      )
      return session
    } catch (error) {
      note(`could not prepare the achievements session: ${errorText(error)}`)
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
      note(`game connected to the Metro achievements pipe for "${session.title}"`)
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
            /* ignore malformed lines */
          }
        }
        newline = buffer.indexOf('\n')
      }
    })
  }

  function listUnlockedIds(session) {
    const ids = []
    const entries = session.list?.achievements || []
    for (const entry of entries) {
      if (session.unlockedKeys.has(`metro:${entry.id}`)) ids.push(entry.id)
    }
    ids.sort((a, b) => a - b)
    return ids
  }

  function handleHello(session, socket, message) {
    if (message.sdk === 'metro') {
      // Metro's own SDK handshake: send the whole set (metadata + unlocks).
      sendLine(socket, {
        t: 'achievements',
        listId: session.listId || null,
        achievements: (session.list?.achievements || []).map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: entry.description,
          points: entry.points,
          type: entry.type,
          event: entry.event || '',
          trigger: entry.trigger || '',
        })),
        unlocked: listUnlockedIds(session),
      })
      return
    }
    // Recomp Achievements SDK handshake: quiet the game's own toasts and send
    // the memory rules to check (events/native unlock messages need no list).
    sendLine(socket, { t: 'quiet' })
    const rules = (session.list?.achievements || [])
      .filter((entry) => typeof entry.trigger === 'string' && entry.trigger)
      .map((entry) => ({ id: entry.id, trigger: entry.trigger }))
    if (rules.length > 0) {
      sendLine(socket, {
        t: 'list',
        achievements: rules,
        unlocked: listUnlockedIds(session),
      })
    }
  }

  function handleNativeList(session, message) {
    const dynamicEntries = []
    for (const item of Array.isArray(message.achievements) ? message.achievements : []) {
      const nativeId = num(item?.id)
      if (nativeId == null || !Number.isInteger(nativeId) || nativeId < 0) continue
      if (nativeId > NATIVE_ID_MAX) continue
      const name =
        typeof item.title === 'string' && item.title.trim()
          ? item.title.trim()
          : `Achievement ${nativeId}`
      const description = typeof item.description === 'string' ? item.description.trim() : ''
      const points = pointsFromGamerscore(num(item.gamerscore))
      session.nativeAchievements.set(nativeId, { nativeId, name, description, points })
      if (!nativeRef(session.list, nativeId)) {
        dynamicEntries.push({ nativeId, name, description, points })
      }
    }
    if (dynamicEntries.length === 0) return
    dynamicEntries.sort((a, b) => a.nativeId - b.nativeId)
    if (typeof onNativeList === 'function') {
      Promise.resolve(
        onNativeList({
          profileId: session.profileId,
          gameId: session.gameId,
          listId: session.listId || '',
          listName: session.list?.name || '',
          entries: dynamicEntries,
          points: dynamicEntries.reduce((sum, entry) => sum + entry.points, 0),
        }),
      ).catch((error) => note(`could not store native achievements: ${errorText(error)}`))
    }
  }

  function handleMessage(session, socket, message) {
    const type = typeof message.t === 'string' ? message.t : ''
    switch (type) {
      case 'hello': {
        handleHello(session, socket, message)
        break
      }
      case 'native_list': {
        handleNativeList(session, message)
        break
      }
      case 'unlock': {
        const id = num(message.id)
        if (id == null) break
        const entry = session.achievementById.get(id)
        if (entry) {
          void recordUnlock(session, listRef(session.list, entry), { source: 'memory' })
        } else {
          note(`unlock ${id} has no matching Metro achievement in "${session.title}"`)
        }
        break
      }
      case 'event': {
        const name = typeof message.name === 'string' ? message.name : ''
        const entry = (session.list?.achievements || []).find(
          (item) => typeof item.event === 'string' && item.event === name,
        )
        if (!entry) {
          note(`no Metro achievement for event "${name}" in "${session.title}"`)
          break
        }
        void recordUnlock(session, listRef(session.list, entry), {
          source: 'event',
          earlier: Boolean(message.earlier),
        })
        break
      }
      case 'native': {
        const nativeId = num(message.id)
        if (nativeId == null || !Number.isInteger(nativeId)) break
        const ref =
          nativeRef(session.list, nativeId) ||
          (() => {
            const known = session.nativeAchievements.get(nativeId)
            if (!known) return null
            return {
              key: nativeAchievementKey(nativeId),
              name: known.name,
              description: known.description,
              points: known.points,
              numericId: null,
              nativeId,
            }
          })()
        if (!ref) {
          note(`native achievement ${nativeId} is not defined for "${session.title}"`)
          break
        }
        void recordUnlock(session, ref, {
          source: 'native',
          earlier: Boolean(message.earlier),
        })
        break
      }
      case 'save_loaded':
      case 'casual':
      case 'progress':
      case 'presence':
      case 'lboard':
      case 'lboard_start':
      case 'lboard_cancel':
      case 'broken':
      case 'list_ok':
      case 'mem':
        break
      default:
        break
    }
  }

  function achievementRefFromKey(session, key) {
    if (!key) return null
    const listMatch = /^metro:(\d+)$/.exec(key)
    if (listMatch && session.list) {
      const entry = session.achievementById.get(Number(listMatch[1]))
      if (entry) return listRef(session.list, entry)
    }
    const nativeMatch = /^metro:native:(\d+)$/.exec(key)
    if (nativeMatch) {
      const known = session.nativeAchievements.get(Number(nativeMatch[1]))
      if (known) {
        return {
          key,
          name: known.name,
          description: known.description,
          points: known.points,
          numericId: null,
          nativeId: known.nativeId,
        }
      }
    }
    return null
  }

  async function pollTrophies(session) {
    if (session.trophyPaths.length === 0 || session.trophyPolling || session.ended) return
    session.trophyPolling = true
    try {
      const found = new Map()
      for (const file of session.trophyPaths) {
        const text = await fs.readFile(file, 'utf8').catch(() => null)
        if (text == null) continue
        for (const [id, when] of parseTrophyLog(text)) {
          const previous = found.get(id)
          if (previous == null || when < previous) found.set(id, when)
        }
      }
      for (const [trophyId, when] of found) {
        if (session.trophiesSeen.has(trophyId)) continue
        session.trophiesSeen.set(trophyId, when)
        const entry = (session.list?.achievements || []).find(
          (item) => (item.trophy ?? item.id) === trophyId,
        )
        if (!entry) continue
        const earlier = when * 1000 < session.startedAt - 60000
        void recordUnlock(session, listRef(session.list, entry), {
          source: 'trophy',
          atSeconds: when,
          earlier,
        })
      }
    } finally {
      session.trophyPolling = false
    }
  }

  async function recordUnlock(session, ref, options = {}) {
    if (!ref || !ref.key) return
    if (session.unlockedKeys.has(ref.key)) return
    session.unlockedKeys.add(ref.key)
    const atMs = options.atSeconds != null ? Number(options.atSeconds) * 1000 : Date.now()
    const unlockDate = new Date(Number.isFinite(atMs) ? atMs : Date.now())
    const earlier = Boolean(options.earlier)
    const payload = {
      profileId: session.profileId,
      gameId: session.gameId,
      listId: session.listId || 'native',
      achievementId: ref.numericId ?? ref.nativeId ?? null,
      achievementKey: ref.key,
      nativeId: ref.nativeId != null ? ref.nativeId : null,
      unlockedAt: unlockDate.toISOString(),
      name: ref.name,
      description: ref.description || '',
      points: ref.points || 0,
      source: options.source || 'pipe',
      earlier,
    }
    if (typeof onUnlock === 'function') {
      try {
        await onUnlock(payload)
      } catch (error) {
        note(`could not store unlock for "${session.title}": ${errorText(error)}`)
      }
    }
  }

  async function endSession(session) {
    if (!session || session.ended) return
    session.ended = true
    if (session.trophyTimer) {
      clearInterval(session.trophyTimer)
      session.trophyTimer = null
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
  }

  return {
    loadLists,
    matchList,
    syncGame,
    prepareSession,
    endSession,
    _internal: {
      parseTrophyLog,
      normalizeList,
      lanternTrophyLogPath,
      lanternTrophyLogPaths,
      pointsFromGamerscore,
      nativeAchievementKey,
      achievementRefFromKey,
      listDirs: resolvedDirs,
    },
  }
}

module.exports = { createMetroAchievements }
