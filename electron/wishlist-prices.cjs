'use strict'

// Wishlist price lookup for Steam, Epic Games Store, and GOG.
//
// Prices are requested for the Windows region/currency: the country comes
// from Windows' Home location (GeoId -> ISO-3166), falling back to the
// regional format culture, and the currency/locale/time zone come from the
// same Windows settings. Providers return prices formatted in that currency.

const { execFile } = require('child_process')

const PRICE_TTL_MS = 10 * 60 * 1000
const CONTEXT_TTL_MS = 60 * 1000
const FETCH_TIMEOUT_MS = 9000
const PLATFORM_LABELS = { steam: 'Steam', epic: 'Epic Games', gog: 'GOG' }

const REGION_CURRENCY = {
  US: 'USD', GB: 'GBP', ZA: 'ZAR', EU: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR',
  NL: 'EUR', PT: 'EUR', IE: 'EUR', AT: 'EUR', BE: 'EUR', FI: 'EUR', GR: 'EUR', AU: 'AUD',
  NZ: 'NZD', CA: 'CAD', JP: 'JPY', CN: 'CNY', IN: 'INR', BR: 'BRL', MX: 'MXN', PL: 'PLN',
  SE: 'SEK', NO: 'NOK', DK: 'DKK', CH: 'CHF', TR: 'TRY', KR: 'KRW', SG: 'SGD', HK: 'HKD',
  TW: 'TWD', MY: 'MYR', TH: 'THB', ID: 'IDR', PH: 'PHP', AE: 'AED', SA: 'SAR', IL: 'ILS',
  AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', CZ: 'CZK', HU: 'HUF', RO: 'RON', UA: 'UAH',
  RU: 'RUB', EG: 'EGP', NG: 'NGN', KE: 'KES',
}

const CONTEXT_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MetroGeoLookup {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern int GetGeoInfoW(int location, int geoType, StringBuilder data, int dataCount, ushort langId);
  public static string Iso2(int location) {
    var sb = new StringBuilder(16);
    return GetGeoInfoW(location, 4, sb, sb.Capacity, 0) > 0 ? sb.ToString() : null;
  }
}
"@
$culture = [Globalization.CultureInfo]::CurrentCulture
$formatRegion = $null
try { $formatRegion = New-Object System.Globalization.RegionInfo($culture.Name) } catch {}
$homeLoc = $null
try { $homeLoc = Get-WinHomeLocation } catch {}
$iso = $null
if ($homeLoc) { try { $iso = [MetroGeoLookup]::Iso2($homeLoc.GeoId) } catch {} }
if (-not $iso -and $formatRegion) { $iso = $formatRegion.TwoLetterISORegionName }
$regionInfo = $null
if ($iso) { try { $regionInfo = New-Object System.Globalization.RegionInfo($iso.ToUpperInvariant()) } catch {} }
$currency = if ($regionInfo) { $regionInfo.ISOCurrencySymbol } elseif ($formatRegion) { $formatRegion.ISOCurrencySymbol } else { 'USD' }
[pscustomobject]@{
  culture = $culture.Name
  country = if ($iso) { $iso.ToUpperInvariant() } else { '' }
  currency = $currency
  timeZone = [TimeZoneInfo]::Local.Id
  localTime = (Get-Date).ToString('HH:mm')
} | ConvertTo-Json -Compress
`

const EPIC_QUERY = `query searchStoreQuery($country: String!, $locale: String!, $keywords: String!, $count: Int!, $allowCountries: String!) {
  Catalog {
    searchStore(country: $country, locale: $locale, keywords: $keywords, count: $count, allowCountries: $allowCountries) {
      elements {
        title id namespace productSlug urlSlug
        price(country: $country) {
          totalPrice {
            discountPrice originalPrice currencyCode
            fmtPrice(locale: $locale) { originalPrice discountPrice intermediatePrice }
          }
        }
      }
    }
  }
}`

const priceCache = new Map()
let contextCache = null

function runPowerShell(script, timeoutMs = 9000) {
  return new Promise((resolve) => {
    let encoded
    try {
      encoded = Buffer.from(script, 'utf16le').toString('base64')
    } catch {
      resolve(null)
      return
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 128 * 1024 },
      (error, stdout) => resolve(error ? null : String(stdout || '').trim()),
    )
  })
}

function regionNameFor(country) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(country) || country
  } catch {
    return country
  }
}

function currencySymbolFor(locale, currency) {
  try {
    const parts = new Intl.NumberFormat(locale || 'en-US', {
      style: 'currency',
      currency,
    }).formatToParts(1)
    return parts.find((part) => part.type === 'currency')?.value || ''
  } catch {
    return ''
  }
}

function buildContext(raw) {
  const country = /^[A-Z]{2}$/.test(String(raw.country || '').toUpperCase())
    ? String(raw.country).toUpperCase()
    : ''
  if (!country) return null
  const locale = typeof raw.culture === 'string' && raw.culture ? raw.culture : 'en-US'
  const currency = /^[A-Z]{3}$/.test(String(raw.currency || '').toUpperCase())
    ? String(raw.currency).toUpperCase()
    : REGION_CURRENCY[country] || 'USD'
  return {
    country,
    currency,
    currencySymbol: currencySymbolFor(locale, currency),
    locale,
    regionName: regionNameFor(country),
    timeZone: String(raw.timeZone || 'Local time'),
    localTime: String(raw.localTime || ''),
  }
}

function fallbackContext() {
  let locale = 'en-US'
  let timeZone = 'Local time'
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions()
    locale = resolved.locale || 'en-US'
    timeZone = resolved.timeZone || 'Local time'
  } catch {
    /* keep defaults */
  }
  const region = (locale.split('-')[1] || 'US').toUpperCase()
  return buildContext({
    country: region,
    currency: REGION_CURRENCY[region] || 'USD',
    culture: locale,
    timeZone,
    localTime: '',
  }) || {
    country: 'US',
    currency: 'USD',
    currencySymbol: '$',
    locale: 'en-US',
    regionName: 'United States',
    timeZone,
    localTime: '',
  }
}

/** Windows region + regional-format context used for pricing. */
async function getRegionalContext(force = false) {
  if (!force && contextCache && Date.now() - contextCache.at < CONTEXT_TTL_MS) {
    return contextCache.value
  }
  let value = null
  const output = await runPowerShell(CONTEXT_SCRIPT)
  if (output) {
    const start = output.indexOf('{')
    const end = output.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        value = buildContext(JSON.parse(output.slice(start, end + 1)))
      } catch {
        value = null
      }
    }
  }
  if (!value) value = fallbackContext()
  contextCache = { at: Date.now(), value }
  return value
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[™®©]/g, ' ')
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function titleScore(query, candidate) {
  const left = normalizeTitle(query)
  const right = normalizeTitle(candidate)
  if (!left || !right) return 0
  if (left === right) return 1
  const a = new Set(left.split(' ').filter(Boolean))
  const b = new Set(right.split(' ').filter(Boolean))
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / (a.size + b.size - shared)
}

/** Keeps fuzzy store searches from matching a sequel or bundle instead of the wanted game. */
function pickBestMatch(query, entries, nameOf, minScore = 0.8) {
  let best = null
  let bestScore = 0
  for (const entry of entries || []) {
    const score = titleScore(query, nameOf(entry))
    if (score > bestScore) {
      best = entry
      bestScore = score
    }
  }
  return bestScore >= minScore ? best : null
}

async function fetchJson(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'MetroLauncher (Windows; wishlist pricing)',
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function cacheGet(key, force) {
  if (force) return undefined
  const entry = priceCache.get(key)
  if (!entry) return undefined
  if (Date.now() - entry.at > PRICE_TTL_MS) {
    priceCache.delete(key)
    return undefined
  }
  return entry.value
}

function cacheSet(key, value) {
  priceCache.set(key, { at: Date.now(), value })
  if (priceCache.size > 600) {
    const oldest = priceCache.keys().next().value
    if (oldest !== undefined) priceCache.delete(oldest)
  }
}

function unavailable(platform) {
  return { platform, label: PLATFORM_LABELS[platform], available: false }
}

function majorAmount(minorUnits) {
  return Math.round(Number(minorUnits)) / 100
}

function discountPercentFor(original, final) {
  if (!(original > 0) || !(final >= 0) || final >= original) return 0
  return Math.round(((original - final) / original) * 100)
}

async function fetchSteamPrice(item, ctx, force) {
  const key = `steam|${ctx.country}|${item.steamAppId ?? ''}|${normalizeTitle(item.title)}`
  const cached = cacheGet(key, force)
  if (cached) return cached
  let appId = Number.isInteger(item.steamAppId) && item.steamAppId > 0 ? item.steamAppId : null
  if (!appId) {
    const search = await fetchJson(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(item.title)}&l=english&cc=${ctx.country}`,
    )
    const match = pickBestMatch(item.title, search?.items || [], (entry) => entry.name)
    if (match && Number.isInteger(match.id)) appId = match.id
  }
  let result = unavailable('steam')
  if (appId) {
    const details = await fetchJson(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${ctx.country}&filters=price_overview,basic&l=english`,
    )
    const data = details?.[String(appId)]?.data
    const price = data?.price_overview
    const url = `https://store.steampowered.com/app/${appId}/`
    if (price && typeof price.final === 'number' && typeof price.initial === 'number') {
      const final = majorAmount(price.final)
      const original = majorAmount(price.initial)
      const discount = Number(price.discount_percent) || discountPercentFor(original, final)
      result = {
        platform: 'steam',
        label: 'Steam',
        available: true,
        amount: final,
        currency: price.currency || ctx.currency,
        formatted: price.final_formatted || String(final),
        originalAmount: discount > 0 ? original : null,
        originalFormatted: discount > 0 ? price.initial_formatted || String(original) : null,
        discountPercent: discount > 0 ? discount : 0,
        url,
      }
    } else if (data && data.is_free) {
      result = {
        platform: 'steam',
        label: 'Steam',
        available: true,
        amount: 0,
        currency: ctx.currency,
        formatted: 'Free',
        originalAmount: null,
        originalFormatted: null,
        discountPercent: 0,
        url,
      }
    }
  }
  cacheSet(key, result)
  return result
}

async function fetchEpicPrice(item, ctx, force) {
  const key = `epic|${ctx.country}|${normalizeTitle(item.title)}`
  const cached = cacheGet(key, force)
  if (cached) return cached
  const epicLocale = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(ctx.locale) ? ctx.locale : 'en-US'
  const request = (locale) =>
    fetchJson(
      'https://store.epicgames.com/graphql',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://store.epicgames.com',
          Referer: 'https://store.epicgames.com/',
        },
        body: JSON.stringify({
          query: EPIC_QUERY,
          variables: {
            country: ctx.country,
            locale,
            keywords: item.title,
            count: 10,
            allowCountries: ctx.country,
          },
        }),
      },
      FETCH_TIMEOUT_MS,
    )
  let data = await request(epicLocale)
  let elements = data?.data?.Catalog?.searchStore?.elements || []
  if (!elements.length && epicLocale !== 'en-US') {
    data = await request('en-US')
    elements = data?.data?.Catalog?.searchStore?.elements || []
  }
  const match = pickBestMatch(item.title, elements, (entry) => entry.title)
  let result = unavailable('epic')
  const total = match?.price?.totalPrice
  if (match && total && typeof total.discountPrice === 'number' && typeof total.originalPrice === 'number') {
    const final = majorAmount(total.discountPrice)
    const original = majorAmount(total.originalPrice)
    const discount = discountPercentFor(original, final)
    const slug = match.urlSlug || match.productSlug || ''
    const url = slug
      ? `https://store.epicgames.com/${epicLocale}/p/${slug}`
      : `https://store.epicgames.com/${epicLocale}/search?q=${encodeURIComponent(item.title)}`
    result = {
      platform: 'epic',
      label: 'Epic Games',
      available: true,
      amount: final,
      currency: total.currencyCode || ctx.currency,
      formatted: total.fmtPrice?.discountPrice || String(final),
      originalAmount: discount > 0 ? original : null,
      originalFormatted: discount > 0 ? total.fmtPrice?.originalPrice || String(original) : null,
      discountPercent: discount,
      url,
    }
  }
  cacheSet(key, result)
  return result
}

async function fetchGogPrice(item, ctx, force) {
  const key = `gog|${ctx.country}|${ctx.currency}|${normalizeTitle(item.title)}`
  const cached = cacheGet(key, force)
  if (cached) return cached
  const locale = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(ctx.locale) ? ctx.locale : 'en-US'
  const gogQuery = normalizeTitle(item.title) || item.title
  const data = await fetchJson(
    `https://catalog.gog.com/v1/catalog?query=${encodeURIComponent(gogQuery)}&countryCode=${ctx.country}&currencyCode=${ctx.currency}&locale=${encodeURIComponent(locale)}&limit=30`,
  )
  const products = Array.isArray(data?.products) ? data.products : []
  const match = pickBestMatch(item.title, products, (entry) => entry.title)
  let result = unavailable('gog')
  const price = match?.price
  if (match && price?.finalMoney && typeof price.finalMoney.amount !== 'undefined') {
    const final = Number(price.finalMoney.amount)
    const original = Number(price.baseMoney?.amount ?? price.finalMoney.amount)
    if (Number.isFinite(final) && Number.isFinite(original)) {
      const discount = discountPercentFor(original, final)
      result = {
        platform: 'gog',
        label: 'GOG',
        available: true,
        amount: final,
        currency: price.finalMoney.currency || ctx.currency,
        formatted: price.final || String(final),
        originalAmount: discount > 0 ? original : null,
        originalFormatted: discount > 0 ? price.base || String(original) : null,
        discountPercent: discount,
        url: match.storeLink || `https://www.gog.com/en/games?query=${encodeURIComponent(item.title)}`,
      }
    }
  }
  cacheSet(key, result)
  return result
}

/** Formats a store price under the Windows regional locale so every store row matches. */
function formatMoney(locale, currency, amount, fallback) {
  try {
    const text = new Intl.NumberFormat(locale || 'en-US', { style: 'currency', currency }).format(amount)
    if (text) return text.replace(/\u00a0/g, ' ')
  } catch {
    /* fall back to the storefront's string */
  }
  return fallback || String(amount)
}

function formatPlatforms(raw, ctx) {
  const platforms = {}
  for (const [platform, value] of Object.entries(raw || {})) {
    const entry = { ...value }
    if (entry.available && Number.isFinite(entry.amount) && entry.formatted !== 'Free') {
      const currency = /^[A-Z]{3}$/.test(String(entry.currency || '')) ? entry.currency : ctx.currency
      entry.currency = currency
      entry.formatted = formatMoney(ctx.locale, currency, entry.amount, entry.formatted)
      if (entry.discountPercent > 0 && Number.isFinite(entry.originalAmount)) {
        entry.originalFormatted = formatMoney(ctx.locale, currency, entry.originalAmount, entry.originalFormatted)
      } else {
        entry.originalAmount = null
        entry.originalFormatted = null
        entry.discountPercent = 0
      }
    }
    platforms[platform] = entry
  }
  return platforms
}

async function fetchWishlistPrices(items, options = {}) {
  const ctx = await getRegionalContext(Boolean(options.forceContext))
  const force = Boolean(options.force)
  const list = (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string' && item.title.trim())
    .slice(0, 120)
    .map((item) => ({
      id: item.id,
      title: item.title.trim().slice(0, 160),
      steamAppId: Number.isInteger(item.steamAppId) && item.steamAppId > 0 ? item.steamAppId : undefined,
    }))
  const results = {}
  let cursor = 0
  const worker = async () => {
    while (cursor < list.length) {
      const item = list[cursor++]
      const [steam, epic, gog] = await Promise.all([
        fetchSteamPrice(item, ctx, force).catch(() => unavailable('steam')),
        fetchEpicPrice(item, ctx, force).catch(() => unavailable('epic')),
        fetchGogPrice(item, ctx, force).catch(() => unavailable('gog')),
      ])
      results[item.id] = { platforms: formatPlatforms({ steam, epic, gog }, ctx) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, list.length)) }, worker))
  return { region: ctx, fetchedAt: new Date().toISOString(), items: results }
}

module.exports = { fetchWishlistPrices, getRegionalContext, normalizeTitle, titleScore, buildContext }
