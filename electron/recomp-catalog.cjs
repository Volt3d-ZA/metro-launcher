// Live ReComp catalog backed by recomp.party.
//
// recomp.party rebuilds its static data every six hours from the GitHub API:
//   https://recomp.party/projects.json -> every available recomp/port project
//   https://recomp.party/search.json   -> compact search index with cover paths
//   https://recomp.party/covers/<file> -> cover art (cached locally on add)
// Optional Wikidata metadata comes from the tracker's games.json on GitHub.
// The merged catalog is cached under userData/recomp-catalog-cache.json and
// cover art under userData/recomp-covers so the ReComps library still works
// offline when the source cannot be reached.

const fs = require('fs/promises')
const path = require('path')

const PROJECTS_URL = 'https://recomp.party/projects.json'
const SEARCH_URL = 'https://recomp.party/search.json'
const GAMES_URL = 'https://raw.githubusercontent.com/alfaiotadev/recomp.party/main/data/games.json'
// RecompLauncher's project map (GitHub repo -> Recomp Store id), used to link
// ReComp entries to their Recomp Achievements list.
const LAUNCHER_MAP_URL =
  'https://raw.githubusercontent.com/alfaiotadev/recomp.party/main/data/launcher.json'
const COVER_BASE = 'https://recomp.party'
const CACHE_VERSION = 2
const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 30000
const COVER_TIMEOUT_MS = 20000
const MAX_COVER_BYTES = 8 * 1024 * 1024

function errorMessage(error) {
  if (!error) return 'Unknown error'
  if (error.name === 'AbortError') return 'request timed out'
  return error instanceof Error ? error.message : String(error)
}

function coverMime(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  return 'image/webp'
}

function createRecompCatalog({ userDataPath, appVersion = '' }) {
  const cachePath = path.join(userDataPath, 'recomp-catalog-cache.json')
  const coverDir = path.join(userDataPath, 'recomp-covers')
  const userAgent = `Metro-Launcher/${appVersion || '0'} (+https://github.com/Volt3d-ZA/metro-launcher)`
  let memory = null
  let refreshPromise = null
  const coverMemory = new Map()

  async function fetchFromSource(url, { as = 'json', timeoutMs = FETCH_TIMEOUT_MS } = {}) {
    if (typeof fetch !== 'function') throw new Error('network fetch is unavailable')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': userAgent,
          Accept: as === 'json' ? 'application/json' : 'image/webp,image/*,*/*',
        },
        signal: controller.signal,
        redirect: 'follow',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`)
      if (as === 'json') return await response.json()
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > MAX_COVER_BYTES) throw new Error('cover art is too large')
      return buffer
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error('request timed out')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  function searchIndexMaps(searchList) {
    const byPath = new Map()
    const byRepo = new Map()
    if (!Array.isArray(searchList)) return { byPath, byRepo }
    for (const entry of searchList) {
      if (!entry || entry.t !== 'g' || typeof entry !== 'object') continue
      if (typeof entry.h === 'string') byPath.set(entry.h.toLowerCase(), entry)
      if (typeof entry.k === 'string') {
        const repo = entry.k.split('|')[0].trim().toLowerCase()
        if (repo.includes('/')) byRepo.set(repo, entry)
      }
    }
    return { byPath, byRepo }
  }

  function launcherIdMap(launcherPayload) {
    const byRepo = new Map()
    const games = launcherPayload && typeof launcherPayload.games === 'object' ? launcherPayload.games : null
    if (!games) return byRepo
    for (const [repo, entry] of Object.entries(games)) {
      const id = entry && typeof entry.id === 'string' ? entry.id.trim() : ''
      if (id && typeof repo === 'string') byRepo.set(repo.toLowerCase(), id)
    }
    return byRepo
  }

  function normalizeProjects(projectsPayload, searchList, gamesMap, launcherPayload, fetchedAt) {
    const { byPath, byRepo } = searchIndexMaps(searchList)
    const achievementsByRepo = launcherIdMap(launcherPayload)
    const projects = []
    const rawList = Array.isArray(projectsPayload?.projects) ? projectsPayload.projects : []
    let total = 0
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object' || typeof raw.repo !== 'string' || typeof raw.game !== 'string') continue
      total += 1
      if (raw.status && raw.status !== 'available') continue
      const repoLower = raw.repo.toLowerCase()
      let pagePath = ''
      try {
        pagePath = new URL(raw.page).pathname.toLowerCase()
      } catch {
        /* fall back to repo matching */
      }
      const search = byPath.get(pagePath) || byRepo.get(repoLower) || null
      const coverPath =
        typeof search?.c === 'string' && /^\/covers\/[A-Za-z0-9_.-]+$/.test(search.c) ? search.c : ''
      const qidMatch = coverPath.match(/\/covers\/(Q\d+)\./i)
      const qid = qidMatch ? qidMatch[1].toUpperCase() : ''
      const gameMeta = qid && gamesMap && typeof gamesMap === 'object' ? gamesMap[qid] : null
      const kind = raw.kind === 'source port' ? 'port' : 'recomp'
      const kindLabel =
        raw.kind === 'static recompilation'
          ? 'Static recompilation'
          : raw.kind === 'source port'
            ? 'Source port'
            : String(raw.kind || 'Project')
      const latestRaw = raw.latest_release && typeof raw.latest_release === 'object' ? raw.latest_release : null
      const latestRelease =
        latestRaw && latestRaw.tag
          ? {
              tag: String(latestRaw.tag),
              date: typeof latestRaw.date === 'string' ? latestRaw.date : undefined,
              url: typeof latestRaw.url === 'string' ? latestRaw.url : undefined,
              prerelease: Boolean(latestRaw.prerelease),
              runsOn: Array.isArray(latestRaw.runs_on)
                ? latestRaw.runs_on.filter((item) => typeof item === 'string')
                : [],
            }
          : undefined
      const developers = Array.isArray(gameMeta?.developers)
        ? gameMeta.developers.filter((item) => typeof item === 'string')
        : []
      const publishers = Array.isArray(gameMeta?.publishers)
        ? gameMeta.publishers.filter((item) => typeof item === 'string')
        : []
      const genres = Array.isArray(gameMeta?.genres)
        ? gameMeta.genres.filter((item) => typeof item === 'string')
        : []
      const series = Array.isArray(gameMeta?.series)
        ? gameMeta.series.filter((item) => typeof item === 'string')
        : []
      const originalReleaseYear =
        Number.isFinite(gameMeta?.year) ? Number(gameMeta.year) : Number.isFinite(raw.original_release_year) ? Number(raw.original_release_year) : undefined
      const description = typeof raw.description === 'string' ? raw.description.trim() : ''
      const keywords = [
        raw.game,
        raw.repo,
        raw.platform,
        raw.kind,
        raw.toolchain || '',
        description,
        raw.words || '',
        search?.k || '',
        developers.join(' '),
        publishers.join(' '),
        genres.join(' '),
        series.join(' '),
        originalReleaseYear ? String(originalReleaseYear) : '',
      ]
        .join(' ')
        .toLowerCase()
      projects.push({
        id: repoLower,
        repo: raw.repo,
        owner: raw.repo.split('/')[0] || '',
        title: raw.game,
        platform: String(raw.platform || 'Unknown'),
        kind,
        kindLabel,
        description,
        stars: Number.isFinite(Number(raw.stars)) ? Number(raw.stars) : 0,
        status: String(raw.status || 'available'),
        pageUrl: typeof raw.page === 'string' && raw.page ? raw.page : `https://recomp.party/p/${raw.repo}/`,
        githubUrl:
          typeof raw.github === 'string' && raw.github ? raw.github : `https://github.com/${raw.repo}`,
        coverPath: coverPath || undefined,
        coverUrl: coverPath ? `${COVER_BASE}${coverPath}` : undefined,
        firstRelease: typeof raw.first_release === 'string' ? raw.first_release : undefined,
        latestRelease,
        toolchain: typeof raw.toolchain === 'string' && raw.toolchain ? raw.toolchain : undefined,
        basedOn: Array.isArray(raw.based_on)
          ? raw.based_on.filter((item) => typeof item === 'string')
          : [],
        originalReleaseYear,
        developers,
        publishers,
        genres,
        series,
        achievementsId: achievementsByRepo.get(repoLower),
        keywords,
      })
    }
    projects.sort(
      (a, b) =>
        b.stars - a.stars ||
        a.title.localeCompare(b.title) ||
        a.repo.localeCompare(b.repo),
    )
    return { projects, total, skipped: total - projects.length }
  }

  function toPublicPayload(payload, stale, error) {
    return {
      source: 'recomp.party',
      sourceUrl: 'https://recomp.party',
      generatedAt: payload.generatedAt,
      fetchedAt: payload.fetchedAt,
      count: Array.isArray(payload.projects) ? payload.projects.length : 0,
      stale: Boolean(stale),
      ...(error ? { error } : {}),
      projects: Array.isArray(payload.projects) ? payload.projects : [],
    }
  }

  async function readDiskCache() {
    try {
      const parsed = JSON.parse(await fs.readFile(cachePath, 'utf-8'))
      if (
        parsed &&
        parsed.version === CACHE_VERSION &&
        Array.isArray(parsed.projects) &&
        Number.isFinite(parsed.fetchedAt)
      ) {
        return parsed
      }
    } catch {
      /* no cache yet */
    }
    return null
  }

  async function writeDiskCache(payload) {
    try {
      await fs.mkdir(path.dirname(cachePath), { recursive: true })
      const temporary = `${cachePath}.tmp`
      await fs.writeFile(temporary, JSON.stringify(payload), 'utf-8')
      await fs.rename(temporary, cachePath)
    } catch {
      /* cache is best effort */
    }
  }

  async function refreshCatalog() {
    const [projectsPayload, searchPayload, gamesResult, launcherResult] = await Promise.all([
      fetchFromSource(PROJECTS_URL, { as: 'json' }),
      fetchFromSource(SEARCH_URL, { as: 'json' }),
      fetchFromSource(GAMES_URL, { as: 'json', timeoutMs: 12000 }).catch(() => null),
      fetchFromSource(LAUNCHER_MAP_URL, { as: 'json', timeoutMs: 12000 }).catch(() => null),
    ])
    const fetchedAt = Date.now()
    const gamesMap = gamesResult && typeof gamesResult === 'object' ? gamesResult : null
    const { projects } = normalizeProjects(projectsPayload, searchPayload, gamesMap, launcherResult, fetchedAt)
    if (projects.length === 0) throw new Error('the catalog returned no available projects')
    const payload = {
      version: CACHE_VERSION,
      fetchedAt,
      generatedAt:
        typeof projectsPayload?.generated_at === 'string' && projectsPayload.generated_at
          ? projectsPayload.generated_at
          : new Date(fetchedAt).toISOString(),
      projects,
    }
    memory = payload
    await writeDiskCache(payload)
    return payload
  }

  async function getCatalog(options = {}) {
    const force = Boolean(options && options.force)
    const now = Date.now()
    if (!force && memory && now - memory.fetchedAt < CACHE_TTL_MS) {
      return toPublicPayload(memory, false)
    }
    if (!force) {
      const cached = await readDiskCache()
      if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
        memory = cached
        return toPublicPayload(cached, false)
      }
      if (cached) memory = memory || cached
    }
    if (refreshPromise) return refreshPromise
    refreshPromise = (async () => {
      try {
        const payload = await refreshCatalog()
        return toPublicPayload(payload, false)
      } catch (error) {
        const fallback = memory || (await readDiskCache())
        if (fallback && Array.isArray(fallback.projects) && fallback.projects.length > 0) {
          memory = fallback
          return toPublicPayload(fallback, true, `Could not refresh recomp.party: ${errorMessage(error)}. Showing cached catalog.`)
        }
        throw new Error(`Could not load the ReComp catalog from recomp.party: ${errorMessage(error)}`)
      } finally {
        refreshPromise = null
      }
    })()
    return refreshPromise
  }

  async function fetchCoverDataUrl(rawCoverPath) {
    if (typeof rawCoverPath !== 'string' || !rawCoverPath.trim()) {
      return { error: 'No cover art is listed for this project.' }
    }
    let pathname = rawCoverPath.trim()
    try {
      if (/^https?:\/\//i.test(pathname)) {
        const url = new URL(pathname)
        if (url.hostname.toLowerCase() !== 'recomp.party') return { error: 'Unsupported cover art source.' }
        pathname = url.pathname
      }
    } catch {
      return { error: 'Invalid cover art path.' }
    }
    const match = /^\/covers\/([A-Za-z0-9_.-]+)$/.exec(pathname)
    if (!match) return { error: 'Invalid cover art path.' }
    const fileName = match[1]
    const cached = coverMemory.get(fileName)
    if (cached) return cached
    const filePath = path.join(coverDir, fileName)
    try {
      const bytes = await fs.readFile(filePath)
      const result = { dataUrl: `data:${coverMime(filePath)};base64,${bytes.toString('base64')}` }
      coverMemory.set(fileName, result)
      return result
    } catch {
      /* download below */
    }
    try {
      const bytes = await fetchFromSource(`${COVER_BASE}/covers/${fileName}`, {
        as: 'buffer',
        timeoutMs: COVER_TIMEOUT_MS,
      })
      await fs.mkdir(coverDir, { recursive: true }).catch(() => undefined)
      await fs.writeFile(filePath, bytes).catch(() => undefined)
      const result = { dataUrl: `data:${coverMime(filePath)};base64,${bytes.toString('base64')}` }
      coverMemory.set(fileName, result)
      return result
    } catch (error) {
      return { error: `Could not download cover art: ${errorMessage(error)}` }
    }
  }

  return { getCatalog, fetchCoverDataUrl }
}

module.exports = { createRecompCatalog }
