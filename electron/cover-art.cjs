const https = require('https')

const APP_VERSION = (() => {
  try {
    return require('../package.json').version
  } catch {
    return '0.0.0'
  }
})()

const USER_AGENT = `Metro Launcher/${APP_VERSION} (local game library)`
const TIMEOUT_MS = 12000

function request(url, { redirects = 0, binary = false, accept } = {}) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects during cover art lookup.'))
      return
    }

    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept || (binary ? 'image/*,*/*;q=0.8' : 'application/json'),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          const nextUrl = new URL(res.headers.location, url).toString()
          resolve(request(nextUrl, { redirects: redirects + 1, binary, accept }))
          return
        }

        if (status < 200 || status >= 300) {
          res.resume()
          reject(new Error(`Steam lookup failed (HTTP ${status}).`))
          return
        }

        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            body: Buffer.concat(chunks),
            contentType: String(res.headers['content-type'] || ''),
          })
        })
        res.on('error', reject)
      },
    )

    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('Steam lookup timed out.')))
    req.on('error', reject)
  })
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

const HARDWARE_TERMS = [
  'steam deck',
  'steam controller',
  'steam link',
  'steam machine',
  'steam frame',
  'valve index',
]

function isHardwareName(name) {
  const normalized = ` ${normalizeTitle(name)} `
  return HARDWARE_TERMS.some((term) => normalized.includes(` ${term} `))
}

async function fetchStoreSearchItems(term) {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=en&cc=US`
  const { body } = await request(url)
  const data = JSON.parse(body.toString('utf-8'))
  const items = Array.isArray(data?.items) ? data.items : []
  return items.map((item) => ({
    type: item?.type,
    id: item?.id,
    name: item?.name,
    tiny_image: item?.tiny_image,
  }))
}

async function fetchCommunitySearchItems(term) {
  const url = `https://steamcommunity.com/actions/SearchApps/${encodeURIComponent(term)}`
  const { body } = await request(url)
  const data = JSON.parse(body.toString('utf-8'))
  return (Array.isArray(data) ? data : []).map((item) => ({
    type: 'app',
    id: item?.appid,
    name: item?.name,
    tiny_image: item?.logo || item?.icon,
  }))
}

// The Store search API is normally enough, but some networks and regions block
// it. Fall back to the public community search endpoint before giving up.
async function loadSearchItems(term) {
  let storeItems = null
  try {
    storeItems = await fetchStoreSearchItems(term)
  } catch {
    storeItems = null
  }

  if (storeItems && storeItems.length > 0) return storeItems

  try {
    return await fetchCommunitySearchItems(term)
  } catch (error) {
    if (storeItems) return storeItems
    throw error
  }
}

async function searchSteam(title) {
  const items = await loadSearchItems(title)

  const matches = items
    .filter((item) => item?.type === 'app' && item?.id && item?.name)
    .map((item) => ({ ...item, score: scoreMatch(item.name, title) }))
    .sort((a, b) => b.score - a.score)

  const best = matches[0]
  if (!best || best.score < 60) return null
  return best
}

async function searchSteamCatalog(rawTerm) {
  const term = String(rawTerm ?? '').trim()
  if (term.length < 2) return []

  const items = await loadSearchItems(term)
  const normalizedTerm = ` ${normalizeTitle(term)} `
  const blockedWords = ['soundtrack', 'ost', 'demo', 'dlc', 'artbook', 'season pass']
  const allowBlocked = blockedWords.some((word) => normalizedTerm.includes(` ${word} `))

  const seen = new Set()
  const results = []
  for (const item of items) {
    if (item?.type !== 'app' || !item?.id || !item?.name) continue
    const appId = Number(item.id)
    if (!Number.isInteger(appId) || appId <= 0 || seen.has(appId)) continue

    const name = String(item.name).trim()
    if (isHardwareName(name)) continue
    const normalizedName = ` ${normalizeTitle(name)} `
    if (!allowBlocked && blockedWords.some((word) => normalizedName.includes(` ${word} `))) continue

    seen.add(appId)
    results.push({
      appId,
      name,
      image: String(item.tiny_image || item.header_image || '').trim() || undefined,
    })
    if (results.length >= 8) break
  }

  return results
}

async function downloadCover(appId) {
  const candidates = [
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`,
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`,
  ]

  for (const url of candidates) {
    try {
      const { body, contentType } = await request(url, { binary: true })
      if (!contentType.toLowerCase().startsWith('image/')) continue
      if (body.length < 1000) continue
      const mime = contentType.split(';')[0].trim()
      return `data:${mime};base64,${body.toString('base64')}`
    } catch {
      // Try the next known Steam image location.
    }
  }

  return null
}

async function fetchCoverArt(rawTitle, rawAppId) {
  const title = String(rawTitle ?? '').trim()
  const requestedAppId = Number(rawAppId)
  const hasAppId = Number.isInteger(requestedAppId) && requestedAppId > 0
  if (!title && !hasAppId) return { error: 'Enter a game name before fetching cover art.' }

  try {
    let match
    if (hasAppId) {
      match = { id: requestedAppId, name: title }
    } else {
      match = await searchSteam(title)
      if (!match) return { error: 'No close Steam match was found for this game.' }
    }

    const coverUrl = await downloadCover(match.id)
    if (!coverUrl) {
      return {
        matchedName: match.name,
        appId: match.id,
        error: `Matched "${match.name || 'this game'}", but its cover art could not be downloaded.`,
      }
    }

    return {
      coverUrl,
      matchedName: match.name || undefined,
      appId: match.id,
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Cover art lookup failed.' }
  }
}

function stripHtml(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|li|div|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchAppDetails(appId) {
  const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&cc=US`
  const { body } = await request(url)
  const data = JSON.parse(body.toString('utf-8'))
  const entry = data?.[String(appId)]
  if (!entry?.success || !entry.data) return null
  return entry.data
}

async function fetchGameInfo(rawTitle, rawAppId) {
  const title = String(rawTitle ?? '').trim()
  let appId = Number(rawAppId)
  let matchedName

  if (!Number.isInteger(appId) || appId <= 0) {
    if (!title) return { error: 'Enter a game name before fetching details.' }

    try {
      const match = await searchSteam(title)
      if (!match) return { error: 'No close Steam match was found for this game.' }
      appId = Number(match.id)
      matchedName = match.name
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Game details lookup failed.' }
    }
  }

  try {
    const data = await fetchAppDetails(appId)
    if (!data) {
      return { appId, matchedName, error: 'Steam did not return details for this game.' }
    }

    const description = stripHtml(data.short_description || data.detailed_description || '')
    const genres = (Array.isArray(data.genres) ? data.genres : [])
      .map((genre) => String(genre?.description ?? '').trim())
      .filter(Boolean)
      .slice(0, 4)
    const screenshots = (Array.isArray(data.screenshots) ? data.screenshots : [])
      .map((shot) => String(shot?.path_full ?? '').trim())
      .filter(Boolean)
      .slice(0, 3)
      .map((url) => url.replace(/^http:\/\//i, 'https://'))
    // Steam's store-page hero artwork is 16:9 (typically 1438x810) and works
    // as a fullscreen widescreen title card. Games without a raw store
    // background fall back to the 616x353 widescreen store capsule.
    const rawWide = String(data.background_raw ?? '').trim()
    // Steam returns a low-res generated storepage background for games without
    // real page_bg_raw artwork; use the widescreen store capsule instead there.
    const hasRawArt = Boolean(rawWide) && !/images\/storepagebackground/i.test(rawWide)
    const wideArtUrl = hasRawArt
      ? rawWide.startsWith('//')
        ? `https:${rawWide}`
        : rawWide.replace(/^http:\/\//i, 'https://')
      : `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_616x353.jpg`

    return {
      appId,
      matchedName: data.name || matchedName,
      description: description || undefined,
      genres,
      screenshots,
      wideArtUrl,
    }
  } catch (error) {
    return { appId, matchedName, error: error instanceof Error ? error.message : 'Game details lookup failed.' }
  }
}

module.exports = { fetchCoverArt, fetchGameInfo, searchSteamCatalog }
