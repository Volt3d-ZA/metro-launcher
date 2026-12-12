'use strict'

// Achievement Watcher-style local achievement watcher.
//
// No Steam Web API key is used. Names/descriptions/icons come from the public
// Steam Community achievements page, with Steam's local schema file as a
// fallback. Unlock state is read directly from Steam's local
// UserGameStats_<account>_<app>.bin files, so it works with private profiles,
// and from local Steam emulator save files.

const https = require('https')
const fs = require('fs/promises')
const path = require('path')
const crypto = require('crypto')
const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

const APP_VERSION = (() => {
  try {
    return require('../package.json').version
  } catch {
    return '0.0.0'
  }
})()

const USER_AGENT = `Metro Launcher/${APP_VERSION} (local achievement watcher)`
const STEAM_ID64_BASE = 76561197960265728n
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 20000
const SCHEMA_FAILURE_TTL_MS = 30 * 60 * 1000
const STEAM_PATH_TTL_MS = 60 * 1000

const EMULATOR_FILES = [
  'achievements.json',
  'achievements.ini',
  'achiev.ini',
  'stats.ini',
  'Achievements.Bin',
  'achieve.dat',
  'Achievements.ini',
  'stats/achievements.ini',
  'stats.bin',
  'stats/CreamAPI.Achievements.cfg',
]

const schemaCache = new Map()
const schemaFailureCache = new Map()
const schemaInFlight = new Map()
const sourceCache = new Map()
let sourceScanCache = null
let scanCount = 0
let steamPathCache = { at: 0, value: null }

function request(url, { redirects = 0, accept = 'text/html,application/json' } = {}) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects while contacting Steam.'))
      return
    }

    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept,
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'birthtime=662716801; wants_mature_content=1',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          resolve(request(new URL(res.headers.location, url).toString(), { redirects: redirects + 1, accept }))
          return
        }

        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf-8')
          if (status < 200 || status >= 300) {
            reject(new Error(`Steam returned HTTP ${status}.`))
            return
          }
          resolve(body)
        })
        res.on('error', reject)
      },
    )

    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('Steam request timed out.')))
    req.on('error', reject)
  })
}

async function requestJson(url) {
  const body = await request(url, { accept: 'application/json' })
  try {
    return JSON.parse(body)
  } catch {
    throw new Error('Steam returned an invalid response.')
  }
}

function normalizeTitle(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function scoreMatch(candidate, target) {
  const a = normalizeTitle(candidate)
  const b = normalizeTitle(target)
  if (!a || !b) return 0

  const blocked = ['soundtrack', 'ost', 'demo', 'dlc']
  if (blocked.some((word) => a.includes(word)) && !blocked.some((word) => b.includes(word))) return 0
  if (a === b) return 100
  if (a.includes(b) || b.includes(a)) return 80

  const candidateTokens = a.split(' ')
  const targetTokens = b.split(' ')
  const shared = targetTokens.filter((token) => candidateTokens.includes(token)).length
  return Math.round((shared / Math.max(candidateTokens.length, targetTokens.length)) * 60)
}

async function lookupSteamGame(rawTitle) {
  const title = String(rawTitle ?? '').trim()
  if (!title) return { error: 'Enter a game name before looking it up.' }

  try {
    const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=en&cc=US`
    const data = await requestJson(url)
    const items = Array.isArray(data?.items) ? data.items : []
    const matches = items
      .filter((item) => item?.type === 'app' && item?.id && item?.name)
      .map((item) => ({ ...item, score: scoreMatch(item.name, title) }))
      .sort((a, b) => b.score - a.score)

    const best = matches[0]
    if (!best || best.score < 60) return { error: 'No close Steam match was found for this game.' }
    return { appId: best.id, matchedName: best.name }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Steam lookup failed.' }
  }
}

function parseCommunityQueries(html) {
  const match = html.match(/<script type="application\/json" id="valve-ssr-data"[^>]*>([\s\S]*?)<\/script>/)
  if (!match) return []

  try {
    const ssr = JSON.parse(match[1])
    const raw = ssr?.renderContext?.queryData
    const queryData = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(queryData?.queries) ? queryData.queries : []
  } catch {
    return []
  }
}

async function readSchemaCache(appId) {
  const cached = schemaCache.get(appId)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.schema

  return null
}

async function fetchSchemaFromCommunity(appId, cacheDir) {
  const html = await request(`https://steamcommunity.com/stats/${appId}/achievements/?l=english`)
  const queries = parseCommunityQueries(html)
  const schemaQuery = queries.find(
    (query) =>
      query?.queryKey?.[0] === 'achievements' &&
      (query.queryKey.includes('schema_v2') || Array.isArray(query?.state?.data?.groups)),
  )

  const groups = schemaQuery?.state?.data?.groups
  if (!Array.isArray(groups)) {
    throw new Error('This game does not expose achievements on Steam Community.')
  }

  const achievements = groups
    .flatMap((group) => (Array.isArray(group?.achievements) ? group.achievements : []))
    .filter((achievement) => achievement?.api_name || achievement?.name)
    .map((achievement) => ({
      apiName: String(achievement.api_name ?? achievement.name),
      name: String(achievement.name ?? achievement.api_name ?? 'Achievement'),
      description: String(achievement.description ?? ''),
      hidden: Boolean(achievement.hidden),
    }))

  if (achievements.length === 0) {
    throw new Error('This game does not expose achievements on Steam Community.')
  }

  const schema = { appId, achievements }
  schemaCache.set(appId, { at: Date.now(), schema })

  try {
    await fs.mkdir(cacheDir, { recursive: true })
    await fs.writeFile(path.join(cacheDir, `schema-${appId}.json`), JSON.stringify(schema, null, 2), 'utf-8')
  } catch {
    // The in-memory cache is enough if the cache directory is not writable.
  }

  return schema
}

async function getSchema(appId, cacheDir) {
  const memory = await readSchemaCache(appId)
  if (memory) {
    schemaFailureCache.delete(appId)
    return memory
  }

  // Games without a Steam Community achievement page would otherwise be
  // requested again on every watcher tick. Back off for a few minutes instead.
  const failure = schemaFailureCache.get(appId)
  if (failure && Date.now() - failure.at < SCHEMA_FAILURE_TTL_MS) {
    throw new Error(failure.message)
  }

  try {
    const file = path.join(cacheDir, `schema-${appId}.json`)
    const stat = await fs.stat(file)
    if (Date.now() - stat.mtimeMs < CACHE_TTL_MS) {
      const schema = JSON.parse(await fs.readFile(file, 'utf-8'))
      if (Array.isArray(schema?.achievements) && schema.achievements.length > 0) {
        schemaCache.set(appId, { at: Date.now(), schema })
        schemaFailureCache.delete(appId)
        return schema
      }
    }
  } catch {
    // Fetch from Steam Community below.
  }

  const pending = schemaInFlight.get(appId)
  if (pending) return pending

  const task = fetchSchemaFromCommunity(appId, cacheDir)
    .then((schema) => {
      schemaFailureCache.delete(appId)
      return schema
    })
    .catch((error) => {
      schemaFailureCache.set(appId, {
        at: Date.now(),
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    })
    .finally(() => {
      if (schemaInFlight.get(appId) === task) schemaInFlight.delete(appId)
    })

  schemaInFlight.set(appId, task)
  return task
}

function toUnlockTime(value) {
  let seconds = Number(value ?? 0)
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined
  if (seconds > 1000000000000) seconds /= 1000
  return new Date(seconds * 1000).toISOString()
}

// Steam stores achievements in binary KeyValues files under appcache/stats:
//   UserGameStatsSchema_<appid>.bin       the achievement list (stat blocks with one bit per achievement)
//   UserGameStats_<accountid>_<appid>.bin this account's progress (a bitfield plus unlock times)
// Reading them works offline and does not need a Steam Web API key.
const KV_MAP = 0
const KV_STRING = 1
const KV_INT32 = 2
const KV_FLOAT32 = 3
const KV_POINTER = 4
const KV_WSTRING = 5
const KV_COLOR = 6
const KV_UINT64 = 7
const KV_END = 8
const KV_INT64 = 10
const KV_END_ALT = 11

function parseBinaryKv(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 2) throw new Error('Invalid stats file')

  let offset = 0

  function readCString() {
    const end = buffer.indexOf(0, offset)
    if (end < 0) throw new Error('Truncated stats string')
    const value = buffer.toString('utf-8', offset, end)
    offset = end + 1
    return value
  }

  function readMap(depth) {
    if (depth > 32) throw new Error('Stats file is nested too deeply')
    const result = {}

    while (offset < buffer.length) {
      const type = buffer[offset]
      offset += 1
      if (type === KV_END || type === KV_END_ALT) return result

      const key = readCString()
      switch (type) {
        case KV_MAP:
          result[key] = readMap(depth + 1)
          break
        case KV_STRING:
          result[key] = readCString()
          break
        case KV_INT32:
        case KV_POINTER:
        case KV_COLOR:
          result[key] = buffer.readInt32LE(offset)
          offset += 4
          break
        case KV_FLOAT32:
          result[key] = buffer.readFloatLE(offset)
          offset += 4
          break
        case KV_WSTRING: {
          // UTF-16LE strings end with a single 16-bit null, i.e. two zero
          // bytes at a 2-byte-aligned offset (relative to the string start).
          let end = offset
          while (end + 1 < buffer.length && !(buffer[end] === 0 && buffer[end + 1] === 0)) {
            end += 2
          }
          const stop = Math.min(end, buffer.length - ((buffer.length - offset) % 2))
          result[key] = buffer.toString('utf-16le', offset, stop)
          offset = Math.min(end + 2, buffer.length)
          break
        }
        case KV_UINT64:
          result[key] = buffer.readBigUInt64LE(offset).toString()
          offset += 8
          break
        case KV_INT64:
          result[key] = buffer.readBigInt64LE(offset).toString()
          offset += 8
          break
        default:
          throw new Error(`Unsupported stats value type ${type}`)
      }
    }
    return result
  }

  let root
  if (buffer[0] === KV_MAP) {
    offset = 1
    readCString()
    root = readMap(0)
  } else {
    root = readMap(0)
  }
  return root
}

function displayText(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') return value.english ?? Object.values(value)[0] ?? ''
  return ''
}

function localSchemaAchievements(root, appId) {
  const app = root?.[String(appId)] ?? Object.values(root ?? {})[0] ?? {}
  const stats = app?.stats
  if (!stats || typeof stats !== 'object') return []

  const achievements = []
  for (const [statId, stat] of Object.entries(stats)) {
    const bits = stat?.bits
    if (!bits || typeof bits !== 'object') continue
    for (const [bitKey, bit] of Object.entries(bits)) {
      if (!bit || typeof bit !== 'object' || typeof bit.name !== 'string' || !bit.name) continue
      const display = bit.display && typeof bit.display === 'object' ? bit.display : {}
      achievements.push({
        apiName: bit.name,
        name: displayText(display.name) || bit.name,
        description: displayText(display.desc) || '',
        hidden: display.hidden === 1 || display.hidden === '1' || display.hidden === true,
        statId,
        bit: Number(bit.bit ?? bitKey),
      })
    }
  }
  return achievements.filter((achievement) => Number.isInteger(achievement.bit))
}

function localUnlockStates(root, achievements) {
  const stats = root?.cache && typeof root.cache === 'object' ? root.cache : root
  const states = new Map()

  for (const achievement of achievements) {
    const stat = stats?.[String(achievement.statId)]
    if (!stat || typeof stat !== 'object') continue
    const data = Number(stat.data) >>> 0
    if (((data >>> achievement.bit) & 1) !== 1) continue

    const times =
      stat.AchievementTimes ??
      stat.achievementTimes ??
      stat.achievementtimes ??
      stat.AchievementsTimes ??
      stat.achievement_times
    states.set(achievement.apiName, {
      achieved: true,
      unlockTime: toUnlockTime(Array.isArray(times) ? times[achievement.bit] : times?.[String(achievement.bit)]),
    })
  }
  return states
}

async function readLocalSteamData(steamPath, appId, accountIds) {
  const statsDir = path.join(steamPath, 'appcache', 'stats')
  const schemaFile = path.join(statsDir, `UserGameStatsSchema_${appId}.bin`)

  let schemaStat
  try {
    schemaStat = await fs.stat(schemaFile)
  } catch {
    return null
  }

  let achievements
  try {
    achievements = localSchemaAchievements(parseBinaryKv(await fs.readFile(schemaFile)), appId)
  } catch {
    return null
  }
  if (achievements.length === 0) return null

  const unlocked = new Map()
  let signatureValue = `${Math.round(schemaStat.mtimeMs)}:${achievements.length}`

  for (const accountId of accountIds) {
    const file = path.join(statsDir, `UserGameStats_${accountId}_${appId}.bin`)
    try {
      const stat = await fs.stat(file)
      signatureValue += `;${accountId}:${Math.round(stat.mtimeMs)}`
      const states = localUnlockStates(parseBinaryKv(await fs.readFile(file)), achievements)
      for (const [apiName, state] of states) {
        const previous = unlocked.get(apiName)
        unlocked.set(apiName, {
          achieved: Boolean(previous?.achieved || state.achieved),
          unlockTime: [previous?.unlockTime, state.unlockTime].filter(Boolean).sort()[0],
        })
      }
    } catch {
      signatureValue += `;${accountId}:missing`
    }
  }

  return { achievements, unlocked, signature: `local:${signatureValue}` }
}

async function readLocalSteamSchema(steamPath, appId) {
  const file = path.join(steamPath, 'appcache', 'stats', `UserGameStatsSchema_${appId}.bin`)
  try {
    return localSchemaAchievements(parseBinaryKv(await fs.readFile(file)), appId)
  } catch {
    return null
  }
}

async function fetchUserState(steamId64, appId) {
  const html = await request(
    `https://steamcommunity.com/profiles/${steamId64}/stats/${appId}/achievements/?l=english`,
  )
  const queries = parseCommunityQueries(html)
  const stateQuery = queries.find(
    (query) => query?.queryKey?.[0] === 'achievements' && query.queryKey.includes('user_achievements'),
  )
  const raw = stateQuery?.state?.data?.achievements
  if (!raw) return new Map()

  const entries = Array.isArray(raw)
    ? raw
    : Object.entries(raw).map(([name, value]) =>
        typeof value === 'object' && value !== null ? { ...value, name } : { name, achieved: value },
      )

  const result = new Map()
  for (const entry of entries) {
    const apiName = String(entry?.api_name ?? entry?.apiname ?? entry?.name ?? entry?.id ?? '')
    if (!apiName) continue
    const achieved =
      entry?.achieved === 1 ||
      entry?.achieved === true ||
      entry?.unlocked === 1 ||
      entry?.unlocked === true ||
      entry?.state === 1
    result.set(apiName, {
      achieved,
      unlockTime: achieved ? toUnlockTime(entry?.unlock_time ?? entry?.unlocktime ?? entry?.Time ?? entry?.time) : undefined,
    })
  }
  return result
}

async function regQuery(root, key, name) {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', `${root}\\${key}`, '/v', name], {
      windowsHide: true,
      timeout: 4000,
    })
    const match = stdout.match(new RegExp(`${name}\\s+REG_SZ\\s+(.+)`, 'i'))
    return match?.[1]?.trim() || null
  } catch {
    return null
  }
}

async function regList(root, key) {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', `${root}\\${key}`], {
      windowsHide: true,
      timeout: 4000,
    })
    const values = []
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      // Subkeys are listed as full registry paths that end with the account id.
      const match = trimmed.match(/\\(\d+)$/)
      if (match) values.push(match[1])
      else if (/^\d+$/.test(trimmed)) values.push(trimmed)
    }
    return values
  } catch {
    return []
  }
}

async function findSteamPath() {
  if (steamPathCache.at && Date.now() - steamPathCache.at < STEAM_PATH_TTL_MS) {
    return steamPathCache.value
  }

  const candidates = [
    await regQuery('HKCU', 'Software\\Valve\\Steam', 'SteamPath'),
    await regQuery('HKLM', 'SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Steam'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Steam'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'steam.exe'))
      steamPathCache = { at: Date.now(), value: candidate }
      return candidate
    } catch {
      // Try the next candidate.
    }
  }
  steamPathCache = { at: Date.now(), value: null }
  return null
}

function steamId64FromId3(id3) {
  const account = BigInt(id3) & 0xffffffffn
  return (STEAM_ID64_BASE + account).toString()
}

async function findSteamUsers(steamPath) {
  const ids = await regList('HKCU', 'Software\\Valve\\Steam\\Users')

  try {
    const entries = await fs.readdir(path.join(steamPath, 'userdata'), { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory() && /^\d+$/.test(entry.name) && !ids.includes(entry.name)) ids.push(entry.name)
    }
  } catch {
    // Steam userdata is optional.
  }

  if (ids.length === 0) {
    try {
      const vdf = await fs.readFile(path.join(steamPath, 'config', 'loginusers.vdf'), 'utf-8')
      for (const match of vdf.matchAll(/"(\d{17})"\s*\{/g)) {
        const id64 = match[1]
        if (!ids.some((id) => steamId64FromId3(id) === id64)) ids.push((BigInt(id64) - STEAM_ID64_BASE).toString())
      }
    } catch {
      // No logged-in Steam users.
    }
  }

  return [...new Set(ids)]
    .filter((id) => id !== '0' && /^\d+$/.test(id))
    .map((id3) => ({ id3, id64: steamId64FromId3(id3) }))
}

async function findSteamStatsSources() {
  const result = new Map()
  const steamPath = await findSteamPath()
  if (!steamPath) return result

  const users = await findSteamUsers(steamPath)
  const statsDir = path.join(steamPath, 'appcache', 'stats')
  let entries = []
  try {
    entries = await fs.readdir(statsDir, { withFileTypes: true })
  } catch {
    return result
  }

  const schemaTimes = new Map()
  for (const entry of entries) {
    const match = entry.name.match(/^UserGameStatsSchema_(\d+)\.bin$/i)
    if (!entry.isFile() || !match) continue
    try {
      schemaTimes.set(match[1], (await fs.stat(path.join(statsDir, entry.name))).mtimeMs)
    } catch {
      /* schema timestamp is optional */
    }
  }

  for (const entry of entries) {
    const match = entry.name.match(/^UserGameStats_(\d+)_(\d+)\.bin$/i)
    if (!entry.isFile() || !match) continue

    // The file name holds the 32-bit account id, which is what Steam writes.
    const accountId = match[1]
    const appId = Number(match[2])
    const steamId64 = steamId64FromId3(accountId)
    let mtimeMs = 0
    try {
      mtimeMs = (await fs.stat(path.join(statsDir, entry.name))).mtimeMs
    } catch {
      continue
    }

    if (
      users.length > 0 &&
      !users.some((user) => user.id3 === accountId || user.id64 === steamId64)
    ) {
      continue
    }

    const current =
      result.get(appId) ?? {
        kind: 'steam',
        appId,
        steamPath,
        accountIds: [],
        steamIds: [],
        signatureValue: 0,
        schemaValue: 0,
      }
    if (!current.accountIds.includes(accountId)) current.accountIds.push(accountId)
    if (!current.steamIds.includes(steamId64)) current.steamIds.push(steamId64)
    current.signatureValue = Math.max(current.signatureValue, mtimeMs)
    current.schemaValue = Math.max(current.schemaValue, schemaTimes.get(match[2]) ?? 0)
    result.set(appId, current)
  }

  for (const source of result.values()) {
    source.signature = `steam:${source.accountIds.join(',')}:${Math.round(source.signatureValue)}:${Math.round(source.schemaValue)}`
    source.label = 'Steam'
  }
  return result
}

function parseIni(text) {
  const result = {}
  let current = result
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue

    if (line.startsWith('[') && line.endsWith(']')) {
      const section = line.slice(1, -1).trim()
      current = result[section] = result[section] ?? {}
      continue
    }

    const separator = line.indexOf('=')
    if (separator < 0) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key) current[key] = value
  }
  return result
}

function parseSse(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) throw new Error('Invalid stats.bin file')

  const length = 24
  const expected = buffer.readInt32LE(0)
  const chunks = []
  for (let i = 4; i + length <= buffer.length; i += length) {
    chunks.push(buffer.subarray(i, i + length))
  }
  if (chunks.length !== expected) throw new Error('Unexpected stats.bin entry count')

  return chunks
    .map((chunk) => {
      const value = chunk.readInt32LE(20)
      if (value > 1) return null
      return {
        crc: Buffer.from(chunk.subarray(0, 4)).reverse().toString('hex'),
        Achieved: value,
        UnlockTime: chunk.readInt32LE(8),
      }
    })
    .filter(Boolean)
}

function createCrc32Table() {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let k = 0; k < 8; k += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[n] = value >>> 0
  }
  return table
}

const CRC_TABLE = createCrc32Table()
function crc32(value) {
  let crc = 0xffffffff
  for (const byte of Buffer.from(String(value), 'utf-8')) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function decodeHexNumber(value) {
  if (typeof value !== 'string') return Number(value ?? 0)
  if (!/^[0-9a-f]+$/i.test(value)) return Number(value)
  const bytes = Buffer.from(value, 'hex')
  if (bytes.length < 4) return Number.parseInt(value, 16) || 0
  return bytes.readUInt32LE(0)
}

function isAchieved(record) {
  return (
    record?.Achieved == 1 ||
    record?.achieved == 1 ||
    record?.achieved === true ||
    record?.State == 1 ||
    record?.HaveAchieved == 1 ||
    record?.Unlocked == 1 ||
    record?.unlocked === true ||
    record?.earned === true ||
    record?.value === '1'
  )
}

function normalizeLocalRecords(local) {
  let source = local
  if (local?.AchievementsUnlockTimes && local?.Achievements) {
    source = Object.fromEntries(
      Object.entries(local.Achievements).map(([key, value]) => [
        key,
        { Achieved: value, UnlockTime: local.AchievementsUnlockTimes[key] },
      ]),
    )
  } else if (local?.State && local?.Time) {
    source = Object.fromEntries(
      Object.entries(local.State).map(([key, value]) => [
        key,
        { Achieved: value === '0101' ? 1 : 0, UnlockTime: decodeHexNumber(local.Time[key]) },
      ]),
    )
  } else {
    source = local?.ACHIEVE_DATA ?? local
  }

  const entries = Array.isArray(source)
    ? source.map((record, index) => [String(index), record])
    : Object.entries(source ?? {})

  return entries
    .filter(([key]) => !['SteamAchievements', 'Steam64', 'Steam'].includes(key))
    .map(([key, value]) => {
      const record = typeof value === 'object' && value !== null ? { ...value } : { Achieved: value }
      // SmartSteamEmu writes "0101" for an unlocked achievement, while other
      // emulators store a little-endian hex number (e.g. "01000000").
      const state = record.State === '0101' ? 1 : decodeHexNumber(record.State)
      if (state) {
        record.State = state
        if (record.CurProgress) record.CurProgress = decodeHexNumber(record.CurProgress)
        if (record.MaxProgress) record.MaxProgress = decodeHexNumber(record.MaxProgress)
        if (record.Time) record.Time = decodeHexNumber(record.Time)
      }
      if (typeof record.unlocktime === 'string' && record.unlocktime.length === 7) {
        record.unlocktime = Number(record.unlocktime) * 1000
      }

      const achieved =
        isAchieved(record) ||
        (Number(record.MaxProgress) > 0 &&
          Number(record.CurProgress) > 0 &&
          Number(record.CurProgress) === Number(record.MaxProgress))

      return {
        key,
        crc: record.crc ? String(record.crc) : undefined,
        apiName: record.id ?? record.apiname ?? record.name ?? key,
        achieved,
        unlockTime: toUnlockTime(
          record.UnlockTime ?? record.unlocktime ?? record.HaveAchievedTime ?? record.HaveHaveAchievedTime ?? record.Time ?? record.earned_time,
        ),
      }
    })
}

async function readLocalAchievementData(dir) {
  for (const file of EMULATOR_FILES) {
    const target = path.join(dir, ...file.split('/'))
    try {
      const bytes = await fs.readFile(target)
      let parsed
      if (path.extname(target).toLowerCase() === '.json') {
        parsed = JSON.parse(bytes.toString('utf-8'))
      } else if (path.basename(target).toLowerCase() === 'stats.bin') {
        parsed = parseSse(bytes)
      } else {
        parsed = parseIni(bytes.toString('utf-8'))
      }

      const records = normalizeLocalRecords(parsed)
      const signature = crypto.createHash('sha1').update(bytes).digest('hex')
      return { records, signature, file: target }
    } catch {
      // Try the next supported file, just like Achievement Watcher.
    }
  }
  return null
}

function emulatorRoots(customDirs = []) {
  const roots = [
    path.join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Documents', 'Steam', 'CODEX'),
    path.join(process.env.APPDATA ?? '', 'Goldberg SteamEmu Saves'),
    path.join(process.env.APPDATA ?? '', 'EMPRESS'),
    path.join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Documents', 'EMPRESS'),
    path.join(process.env.APPDATA ?? '', 'Steam', 'CODEX'),
    path.join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'Steam'),
    path.join(process.env.LOCALAPPDATA ?? '', 'SKIDROW'),
    path.join(process.env.APPDATA ?? '', 'SmartSteamEmu'),
    path.join(process.env.APPDATA ?? '', 'CreamAPI'),
    ...customDirs,
  ].filter(Boolean)
  return [...new Set(roots)]
}

async function findEmulatorSources(customDirs = []) {
  const result = new Map()

  for (const root of emulatorRoots(customDirs)) {
    let entries = []
    try {
      entries = await fs.readdir(root, { withFileTypes: true })
    } catch {
      continue
    }

    const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(root, entry.name))
    for (const dir of dirs) {
      const appId = Number(path.basename(dir))
      if (!Number.isInteger(appId) || appId <= 0) continue

      const data = await readLocalAchievementData(dir)
      if (!data) continue

      const current = result.get(appId) ?? { kind: 'emulator', appId, records: [], signatureValue: '' }
      current.records.push(...data.records)
      current.signatureValue += `${data.file}:${data.signature};`
      current.label = path.basename(root)
      result.set(appId, current)
    }
  }

  for (const source of result.values()) {
    source.signature = `emulator:${crypto.createHash('sha1').update(source.signatureValue).digest('hex')}`
  }
  return result
}

function matchesRecord(definition, record) {
  if (record.crc) {
    const expected = crc32(definition.apiName).toString(16).toLowerCase()
    const observed = String(record.crc).toLowerCase()
    if (observed.includes(expected) || expected.includes(observed)) return true
  }

  const candidate = String(record.apiName ?? '').toLowerCase()
  const apiName = definition.apiName.toLowerCase()
  const displayName = definition.name.toLowerCase()
  return candidate === apiName || candidate === displayName
}

function buildAchievements(schema, stateMap, records = []) {
  return schema.achievements.map((definition) => {
    let state = stateMap?.get(definition.apiName)
    if (!state && records.length > 0) {
      const matched = records.filter((record) => matchesRecord(definition, record))
      if (matched.length > 0) {
        state = {
          achieved: matched.some((record) => record.achieved),
          unlockTime: matched.map((record) => record.unlockTime).filter(Boolean).sort()[0],
        }
      }
    }

    return {
      apiName: definition.apiName,
      name: definition.name,
      description: definition.description,
      hidden: definition.hidden,
      achieved: Boolean(state?.achieved),
      unlockTime: state?.unlockTime,
    }
  })
}

async function scanSources(customDirs = []) {
  const key = [...customDirs].sort().join('|')
  if (sourceScanCache && sourceScanCache.key === key && Date.now() - sourceScanCache.at < 3000) {
    return sourceScanCache.value
  }

  const [steamSources, emulatorSources] = await Promise.all([
    findSteamStatsSources(),
    findEmulatorSources(customDirs),
  ])
  const value = { steamSources, emulatorSources }
  sourceScanCache = { at: Date.now(), key, value }
  return value
}

async function getAchievementData(appId, cacheDir, customDirs = []) {
  scanCount += 1
  const appIdNumber = Number(appId)
  if (!Number.isInteger(appIdNumber) || appIdNumber <= 0) {
    return { status: 'error', error: 'This game is not linked to a Steam AppID.' }
  }

  const { steamSources, emulatorSources } = await scanSources(customDirs)

  const emulator = emulatorSources.get(appIdNumber)
  const steam = steamSources.get(appIdNumber)
  const local = steam
    ? await readLocalSteamData(steam.steamPath, appIdNumber, steam.accountIds ?? []).catch(() => null)
    : null

  let schema
  try {
    schema = await getSchema(appIdNumber, cacheDir)
  } catch (error) {
    const fallback =
      local?.achievements ??
      (steam ? await readLocalSteamSchema(steam.steamPath, appIdNumber) : null)
    if (!fallback || fallback.length === 0) throw error
    schema = {
      appId: appIdNumber,
      achievements: fallback.map(({ apiName, name, description, hidden }) => ({
        apiName,
        name,
        description,
        hidden,
      })),
    }
  }

  let source
  let achievements

  if (emulator) {
    source = { kind: 'emulator', label: emulator.label ?? 'Steam emulator', signature: emulator.signature }
    achievements = buildAchievements(schema, null, emulator.records)
  } else if (steam) {
    const states = new Map()
    let signature = steam.signature

    if (local) {
      // Local Steam stats are authoritative and work with private profiles.
      for (const [apiName, state] of local.unlocked) states.set(apiName, state)
      signature += `:${local.signature}`
    } else {
      for (const steamId64 of steam.steamIds) {
        try {
          const userState = await fetchUserState(steamId64, appIdNumber)
          for (const [apiName, state] of userState) {
            const previous = states.get(apiName)
            states.set(apiName, {
              achieved: Boolean(previous?.achieved || state.achieved),
              unlockTime: [previous?.unlockTime, state.unlockTime].filter(Boolean).sort()[0],
            })
          }
        } catch {
          // A private or unavailable profile simply shows as locked.
        }
      }
    }

    source = {
      kind: 'steam',
      label: 'Steam',
      steamIds: steam.steamIds,
      signature,
    }
    achievements = buildAchievements(schema, states)
  } else {
    source = { kind: 'schema', label: 'Steam Community', signature: `none:${scanCount}` }
    achievements = buildAchievements(schema, null)
  }

  const signature = `${source.kind}:${source.signature}:${schema.achievements.length}`
  const cached = sourceCache.get(appIdNumber)
  if (cached && cached.signature === signature && source.kind !== 'schema') {
    return { status: 'unchanged', achievements: cached.achievements, source }
  }

  sourceCache.set(appIdNumber, { signature, achievements })
  return { status: 'ok', achievements, source }
}

async function getScanStatus(customDirs = []) {
  const { steamSources, emulatorSources } = await scanSources(customDirs)
  return {
    steamInstalled: Boolean(await findSteamPath()),
    steamGames: steamSources.size,
    emulatorGames: emulatorSources.size,
    appIds: [...new Set([...steamSources.keys(), ...emulatorSources.keys()])],
  }
}

function clearCaches() {
  schemaCache.clear()
  schemaFailureCache.clear()
  schemaInFlight.clear()
  sourceCache.clear()
  sourceScanCache = null
  steamPathCache = { at: 0, value: null }
}

module.exports = {
  lookupSteamGame,
  getAchievementData,
  getScanStatus,
  clearCaches,
  findSteamPath,
  findSteamUsers,
  emulatorRoots,
  // Exposed for diagnostics and local tests.
  parseBinaryKv,
  localSchemaAchievements,
  localUnlockStates,
}
