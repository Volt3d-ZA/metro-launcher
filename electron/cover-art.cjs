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
// Bump when art/info lookup improves so existing library games refresh once.
const ART_VERSION = 3

function request(url, { redirects = 0, binary = false, accept, method = 'GET', payload = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects during cover art lookup.'))
      return
    }

    const body = payload == null ? null : Buffer.from(JSON.stringify(payload), 'utf-8')
    const req = https.request(
      url,
      {
        method,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept || (binary ? 'image/*,*/*;q=0.8' : 'application/json'),
          ...(body
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(body.length),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume()
          const nextUrl = new URL(res.headers.location, url).toString()
          resolve(request(nextUrl, { redirects: redirects + 1, binary, accept, method, payload, headers }))
          return
        }

        if (status < 200 || status >= 300) {
          res.resume()
          reject(new Error(`Artwork lookup failed (HTTP ${status}).`))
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

    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('Artwork lookup timed out.')))
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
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

function imageDimensions(buffer) {
  if (!buffer || buffer.length < 24) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buffer[offset + 1]
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const length = buffer.readUInt16BE(offset + 2)
      if (marker >= 0xc0 && marker <= 0xc3) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
      }
      offset += 2 + length
    }
  }
  return null
}

async function downloadImage(url, { minWidth = 0 } = {}) {
  try {
    const { body, contentType } = await request(url, { binary: true })
    const mime = contentType.split(';')[0].trim().toLowerCase()
    if (!mime.startsWith('image/')) return null
    if (body.length < 1000) return null
    const dims = imageDimensions(body)
    if (minWidth > 0 && dims && dims.width < minWidth) return null
    return {
      dataUrl: `data:${mime};base64,${body.toString('base64')}`,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
    }
  } catch {
    return null
  }
}

const STEAM_ART_HOSTS = [
  'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps',
  'https://cdn.akamai.steamstatic.com/steam/apps',
  'https://cdn.cloudflare.steamstatic.com/steam/apps',
]

async function downloadSteamCover(appId, names, { minWidth = 0 } = {}) {
  for (const name of names) {
    for (const host of STEAM_ART_HOSTS) {
      const image = await downloadImage(`${host}/${appId}/${name}`, { minWidth })
      if (image) return image
    }
  }
  return null
}

function pickBestArtworkMatch(title, items, nameOf) {
  let best = null
  let bestScore = 0
  for (const item of items || []) {
    const score = scoreMatch(nameOf(item), title)
    if (score > bestScore) {
      best = item
      bestScore = score
    }
  }
  return bestScore >= 60 ? best : null
}

const artworkSearchCache = new Map()

function cachedArtworkSearch(key, loader) {
  if (artworkSearchCache.has(key)) return artworkSearchCache.get(key)
  const promise = Promise.resolve()
    .then(loader)
    .catch(() => null)
  artworkSearchCache.set(key, promise)
  return promise
}

const EPIC_ART_QUERY = `query searchStoreQuery($country: String!, $locale: String!, $keywords: String!, $count: Int!, $allowCountries: String!) {
  Catalog {
    searchStore(country: $country, locale: $locale, keywords: $keywords, count: $count, allowCountries: $allowCountries) {
      elements {
        title id namespace productSlug urlSlug
        keyImages { type url width height }
      }
    }
  }
}`

async function searchEpicArtwork(rawTitle) {
  const title = String(rawTitle ?? '').trim()
  if (title.length < 2) return null
  const key = `epic:${normalizeTitle(title)}`
  return cachedArtworkSearch(key, async () => {
    const { body } = await request('https://store.epicgames.com/graphql', {
      method: 'POST',
      payload: {
        query: EPIC_ART_QUERY,
        variables: {
          country: 'US',
          locale: 'en-US',
          keywords: title,
          count: 8,
          allowCountries: 'US',
        },
      },
      headers: {
        Origin: 'https://store.epicgames.com',
        Referer: 'https://store.epicgames.com/',
      },
    })
    const data = JSON.parse(body.toString('utf-8'))
    const elements = data?.data?.Catalog?.searchStore?.elements || []
    const best = pickBestArtworkMatch(title, elements, (element) => element.title)
    if (!best) return null
    const images = Array.isArray(best.keyImages) ? best.keyImages : []
    const pick = (types, minWidth) =>
      images
        .filter(
          (img) =>
            img &&
            types.includes(img.type) &&
            typeof img.url === 'string' &&
            img.url.startsWith('https://'),
        )
        .filter((img) => !minWidth || !img.width || Number(img.width) >= minWidth)
        .sort(
          (a, b) =>
            (Number(b.width) || 0) * (Number(b.height) || 0) -
            (Number(a.width) || 0) * (Number(a.height) || 0),
        )[0]
    const wide =
      pick(['OfferImageWide', 'DieselStoreFrontWide'], 1900) ||
      pick(['OfferImageWide', 'DieselStoreFrontWide'], 0)
    const tall =
      pick(['OfferImageTall', 'DieselStoreFrontTall', 'Thumbnail'], 900) ||
      pick(['OfferImageTall', 'DieselStoreFrontTall', 'Thumbnail'], 0)
    return {
      title: String(best.title || title),
      wideUrl: wide?.url || '',
      tallUrl: tall?.url || '',
    }
  })
}

async function searchGogArtwork(rawTitle) {
  const title = String(rawTitle ?? '').trim()
  if (title.length < 2) return null
  const key = `gog:${normalizeTitle(title)}`
  return cachedArtworkSearch(key, async () => {
    const query = normalizeTitle(title) || title
    const url = `https://catalog.gog.com/v1/catalog?query=${encodeURIComponent(query)}&countryCode=US&currencyCode=USD&locale=en-US&limit=20`
    const { body } = await request(url, {
      headers: { Origin: 'https://www.gog.com', Referer: 'https://www.gog.com/' },
    })
    const data = JSON.parse(body.toString('utf-8'))
    const products = (Array.isArray(data?.products) ? data.products : []).filter(
      (product) => product && product.productType !== 'dlc',
    )
    const best = pickBestArtworkMatch(title, products, (product) => product.title)
    if (!best) return null
    return {
      title: String(best.title || title),
      horizontalUrl:
        typeof best.coverHorizontal === 'string' && best.coverHorizontal.startsWith('https://')
          ? best.coverHorizontal
          : '',
      verticalUrl:
        typeof best.coverVertical === 'string' && best.coverVertical.startsWith('https://')
          ? best.coverVertical
          : '',
    }
  })
}

/**
 * Finds the highest-resolution portrait cover available across Steam, Epic
 * Games Store and GOG: Steam's 600x900 library cover first, then Epic's
 * 1200x1600 tall key art, then Steam's 300x450/header fallbacks, then GOG.
 */
async function resolveCoverArtwork({ steamAppId, epicArt, gogArt }) {
  if (steamAppId) {
    const highRes = await downloadSteamCover(steamAppId, ['library_600x900_2x.jpg'], {
      minWidth: 500,
    })
    if (highRes) return highRes
  }
  if (epicArt?.tallUrl) {
    const epicTall = await downloadImage(epicArt.tallUrl, { minWidth: 900 })
    if (epicTall) return epicTall
  }
  if (steamAppId) {
    const standard = await downloadSteamCover(steamAppId, ['library_600x900.jpg', 'header.jpg'])
    if (standard) return standard
  }
  if (gogArt?.verticalUrl) {
    const gogCover = await downloadImage(gogArt.verticalUrl, { minWidth: 300 })
    if (gogCover) return gogCover
  }
  return null
}

async function fetchCoverArt(rawTitle, rawAppId) {
  const title = String(rawTitle ?? '').trim()
  const requestedAppId = Number(rawAppId)
  const hasAppId = Number.isInteger(requestedAppId) && requestedAppId > 0
  if (!title && !hasAppId) return { error: 'Enter a game name before fetching cover art.' }

  try {
    let steamMatch = null
    if (hasAppId) {
      steamMatch = { id: requestedAppId, name: title || undefined }
    } else {
      try {
        steamMatch = await searchSteam(title)
      } catch {
        steamMatch = null
      }
    }

    const lookupTitle = title || steamMatch?.name || ''
    const [epicArt, gogArt] = await Promise.all([
      lookupTitle ? searchEpicArtwork(lookupTitle).catch(() => null) : Promise.resolve(null),
      lookupTitle ? searchGogArtwork(lookupTitle).catch(() => null) : Promise.resolve(null),
    ])
    if (!steamMatch && !epicArt && !gogArt) {
      return { error: 'No close Steam, Epic Games, or GOG match was found for this game.' }
    }

    const cover = await resolveCoverArtwork({ steamAppId: steamMatch?.id, epicArt, gogArt })
    const matchedName = steamMatch?.name || epicArt?.title || gogArt?.title || undefined
    if (!cover) {
      return {
        matchedName,
        appId: steamMatch?.id,
        error: `Matched "${matchedName || 'this game'}", but its cover art could not be downloaded.`,
      }
    }

    return {
      coverUrl: cover.dataUrl,
      matchedName,
      appId: steamMatch?.id,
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

async function fetchAppDetails(appId, filters = '') {
  const filterQuery = filters ? `&filters=${encodeURIComponent(filters)}` : ''
  const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&cc=US${filterQuery}`
  const { body } = await request(url)
  const data = JSON.parse(body.toString('utf-8'))
  const entry = data?.[String(appId)]
  if (!entry?.success || !entry.data) return null
  return entry.data
}

function readControllerCapabilities(categories) {
  const list = Array.isArray(categories) ? categories : []
  const hasFullControllerSupport = list.some(
    (category) =>
      Number(category?.id) === 28 || /full controller support/i.test(String(category?.description ?? '')),
  )
  const hasPartialControllerSupport = list.some(
    (category) =>
      Number(category?.id) === 27 ||
      /partial controller support/i.test(String(category?.description ?? '')),
  )
  const hasPlaystationSupport = list.some(
    (category) =>
      [55, 56, 57, 58].includes(Number(category?.id)) ||
      /dualshock|dualsense/i.test(String(category?.description ?? '')),
  )
  return {
    controllerSupport: hasFullControllerSupport
      ? 'full'
      : hasPartialControllerSupport
        ? 'partial'
        : 'none',
    playstationSupport: hasPlaystationSupport,
  }
}

// Lightweight category-only lookup used to upgrade existing library games with
// native PlayStation controller support metadata without refetching artwork.
async function fetchControllerSupport(rawAppId) {
  const appId = Number(rawAppId)
  if (!Number.isInteger(appId) || appId <= 0) return null
  try {
    const data = await fetchAppDetails(appId, 'categories')
    if (!data) return null
    return readControllerCapabilities(data.categories)
  } catch {
    return null
  }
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
    // Widescreen 16:9 art, highest resolution first:
    //  - Epic Games Store OfferImageWide / DieselStoreFrontWide (2560x1440)
    //  - Steam store page background page_bg_raw (1438x810)
    //  - GOG coverHorizontal (1600x740)
    //  - Steam widescreen store capsule (616x353)
    const providerTitle = title || data.name || matchedName || ''
    const [epicArt, gogArt] = await Promise.all([
      providerTitle ? searchEpicArtwork(providerTitle).catch(() => null) : Promise.resolve(null),
      providerTitle ? searchGogArtwork(providerTitle).catch(() => null) : Promise.resolve(null),
    ])
    const rawWide = String(data.background_raw ?? '').trim()
    // Steam returns a low-res generated storepage background for games without
    // real page_bg_raw artwork; use the widescreen store capsule instead there.
    const hasRawArt = Boolean(rawWide) && !/images\/storepagebackground/i.test(rawWide)
    const steamRawWide = hasRawArt
      ? rawWide.startsWith('//')
        ? `https:${rawWide}`
        : rawWide.replace(/^http:\/\//i, 'https://')
      : ''
    const steamCapsule = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_616x353.jpg`
    const wideArtUrl =
      epicArt?.wideUrl || steamRawWide || gogArt?.horizontalUrl || steamCapsule
    const cover = await resolveCoverArtwork({ steamAppId: appId, epicArt, gogArt })
    const { controllerSupport, playstationSupport } = readControllerCapabilities(data.categories)

    return {
      appId,
      matchedName: data.name || matchedName,
      description: description || undefined,
      genres,
      screenshots,
      wideArtUrl,
      coverUrl: cover?.dataUrl,
      artVersion: ART_VERSION,
      controllerSupport,
      playstationSupport,
    }
  } catch (error) {
    return { appId, matchedName, error: error instanceof Error ? error.message : 'Game details lookup failed.' }
  }
}

// ---------------------------------------------------------------- ReComp 16:9 artwork
// ReComp games are usually console ports without a Steam/Epic/GOG page, so their
// 16:9 key art comes from the original game's store listing when known:
//   PlayStation Store (stores.psn)  -> EDITION_KEY_ART / BACKGROUND (1920x1080 or 4K)
//   Microsoft Store (stores.msstore) -> SuperHeroArt / TitledHeroArt (16:9)
//   Steam (stores.steam or a title match) -> store page background / capsule
//   Epic / GOG by title as a last resort
const PSN_MEDIA_ROLES = ['EDITION_KEY_ART', 'BACKGROUND', 'GAMEHUB_COVER_ART', 'BACKGROUND_LAYER_ART']
const recompArtCache = new Map()

function psnWideArtFromHtml(html) {
  const text = String(html || '')
  const roles = new Map()
  const pattern =
    /"__typename":"Media","role":"([A-Z_]+)","type":"IMAGE","url":"(https:\/\/image\.api\.playstation\.com\/[^"]+)"/g
  let match
  while ((match = pattern.exec(text))) {
    const role = match[1]
    const url = match[2].replace(/\\\//g, '/')
    if (!roles.has(role)) roles.set(role, url)
  }
  for (const role of PSN_MEDIA_ROLES) {
    const url = roles.get(role)
    if (url) return url
  }
  return ''
}

async function findPsnWideArt(psnId) {
  const id = String(psnId || '').trim()
  if (!id) return ''
  try {
    const url = `https://store.playstation.com/en-us/product/${encodeURIComponent(id)}`
    const { body } = await request(url, {
      accept: 'text/html,application/xhtml+xml',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    })
    return psnWideArtFromHtml(body.toString('utf-8'))
  } catch {
    return ''
  }
}

async function findMicrosoftStoreWideArt(productId) {
  const id = String(productId || '').trim()
  if (!id) return ''
  try {
    const url = `https://displaycatalog.mp.microsoft.com/v7.0/products/${encodeURIComponent(id)}?market=US&languages=en-US&fieldsTemplate=Details`
    const { body } = await request(url)
    const data = JSON.parse(body.toString('utf-8'))
    const localized = Array.isArray(data?.Product?.LocalizedProperties)
      ? data.Product.LocalizedProperties
      : []
    const images = localized.flatMap((item) => (Array.isArray(item?.Images) ? item.Images : []))
    const pick = (purpose) =>
      images
        .filter(
          (img) =>
            img &&
            img.ImagePurpose === purpose &&
            typeof img.Uri === 'string' &&
            img.Uri.trim(),
        )
        .sort(
          (a, b) =>
            (Number(b.Width) || 0) * (Number(b.Height) || 0) -
            (Number(a.Width) || 0) * (Number(a.Height) || 0),
        )[0]?.Uri || ''
    const uri = pick('SuperHeroArt') || pick('TitledHeroArt') || pick('Hero') || ''
    if (!uri) return ''
    return uri.startsWith('//') ? `https:${uri}` : uri.replace(/^http:\/\//i, 'https://')
  } catch {
    return ''
  }
}

async function steamWideArtForApp(appId) {
  const data = await fetchAppDetails(appId).catch(() => null)
  if (!data) return ''
  const rawWide = String(data.background_raw ?? '').trim()
  // Steam returns a low-res generated storepage background for games without
  // real page_bg_raw artwork; use the widescreen store capsule instead there.
  const hasRawArt = Boolean(rawWide) && !/images\/storepagebackground/i.test(rawWide)
  if (hasRawArt) {
    return rawWide.startsWith('//')
      ? `https:${rawWide}`
      : rawWide.replace(/^http:\/\//i, 'https://')
  }
  return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_616x353.jpg`
}

async function fetchRecompWideArt({ title = '', stores = {} } = {}) {
  const gameTitle = String(title || '').trim()
  const ids = stores && typeof stores === 'object' ? stores : {}
  const cacheKey = JSON.stringify([gameTitle.toLowerCase(), ids.psn || '', ids.msstore || '', ids.steam || ''])
  if (recompArtCache.has(cacheKey)) return recompArtCache.get(cacheKey)
  const load = async () => {
    if (ids.psn) {
      const url = await findPsnWideArt(ids.psn)
      if (url) return { wideArtUrl: url, source: 'psn' }
    }
    if (ids.msstore) {
      const url = await findMicrosoftStoreWideArt(ids.msstore)
      if (url) return { wideArtUrl: url, source: 'microsoft-store' }
    }
    let steamAppId = Number(ids.steam)
    if (!Number.isInteger(steamAppId) || steamAppId <= 0) {
      steamAppId = 0
      if (gameTitle) {
        try {
          const match = await searchSteam(gameTitle)
          const id = Number(match?.id)
          if (Number.isInteger(id) && id > 0) steamAppId = id
        } catch {
          /* no Steam match */
        }
      }
    }
    if (steamAppId > 0) {
      const url = await steamWideArtForApp(steamAppId)
      if (url) return { wideArtUrl: url, source: 'steam' }
    }
    if (gameTitle) {
      const [epicArt, gogArt] = await Promise.all([
        searchEpicArtwork(gameTitle).catch(() => null),
        searchGogArtwork(gameTitle).catch(() => null),
      ])
      if (epicArt?.wideUrl) return { wideArtUrl: epicArt.wideUrl, source: 'epic' }
      if (gogArt?.horizontalUrl) return { wideArtUrl: gogArt.horizontalUrl, source: 'gog' }
    }
    return null
  }
  const pending = load()
    .catch(() => null)
    .then((result) => {
      // A failed or empty lookup is not kept, so an explicit refresh can retry.
      if (!result?.wideArtUrl) recompArtCache.delete(cacheKey)
      return result
    })
  recompArtCache.set(cacheKey, pending)
  return pending
}

module.exports = {
  fetchCoverArt,
  fetchGameInfo,
  fetchControllerSupport,
  searchSteamCatalog,
  fetchRecompWideArt,
  _internal: { psnWideArtFromHtml, findMicrosoftStoreWideArt },
}
