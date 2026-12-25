import { api } from './api'

/**
 * PlayStation rumble over WebHID.
 *
 * Chromium's Gamepad API on Windows only drives rumble for Xbox pads and some
 * DualShock 4 firmware; a DualSense (PS5) exposes a `vibrationActuator` that
 * does not move its motors. Windows exposes every controller's HID output
 * reports through WebHID, so MetroX writes the same rumble reports the Linux
 * hid-playstation driver uses. Access is granted silently by the Electron main
 * process (see `select-hid-device` in electron/main.cjs).
 *
 * Supported pads:
 *  - DualSense (PS5): USB 0x054c:0x0ce6 / Bluetooth, output report 0x02 or 0x31
 *  - DualSense Edge:  0x054c:0x0df2
 *  - DualShock 4:     0x054c:0x05c4 / 0x09cc / 0x0ba0 / 0x0e5f
 */

export type PlayStationModel =
  | 'DualSense'
  | 'DualSense Edge'
  | 'DualShock 4'
  | 'PlayStation controller'

export interface PlayStationPadInfo {
  productId: number
  kind: 'dualsense' | 'dualshock4'
  model: PlayStationModel
}

const SONY_VENDOR_ID = 0x054c
const DUALSENSE_EDGE_PRODUCTS = new Set([0x0df2])
const DUALSENSE_PRODUCTS = new Set([0x0ce6, 0x0df2])
const DUALSOCK4_PRODUCTS = new Set([0x05c4, 0x09cc, 0x0ba0, 0x0e5f])

export function playStationModelName(productId: number): PlayStationModel {
  if (DUALSENSE_EDGE_PRODUCTS.has(productId)) return 'DualSense Edge'
  if (DUALSENSE_PRODUCTS.has(productId)) return 'DualSense'
  if (DUALSOCK4_PRODUCTS.has(productId)) return 'DualShock 4'
  return 'PlayStation controller'
}

export function playStationPadInfo(id: string): PlayStationPadInfo | null {
  const value = String(id ?? '').toLowerCase()
  // Xbox pads are also called "Wireless Controller" by Windows, so they must
  // be ruled out before the Sony name heuristics below.
  if (/xbox|xinput|microsoft|045e/.test(value)) return null
  const hasSonyVendor = /vendor:\s*054c/.test(value) || value.includes('054c')
  const looksSony =
    hasSonyVendor || /dualsense|dualshock|playstation|sony/.test(value) || value.includes('wireless controller')
  if (!looksSony) return null
  const productMatch = /product:\s*([0-9a-f]{4})/.exec(value)
  let productId = productMatch ? parseInt(productMatch[1], 16) : 0
  if (!productId) {
    if (/dualsense.*edge/.test(value) || value.includes('0df2')) productId = 0x0df2
    else if (/dualsense/.test(value) || value.includes('0ce6')) productId = 0x0ce6
    else if (value.includes('dualshock')) productId = 0x05c4
    else productId = 0x0ce6
  }
  const kind: 'dualsense' | 'dualshock4' = DUALSOCK4_PRODUCTS.has(productId)
    ? 'dualshock4'
    : 'dualsense'
  return { productId, kind, model: playStationModelName(productId) }
}

function isSupportedPlayStationProduct(productId: number) {
  return DUALSENSE_PRODUCTS.has(productId) || DUALSOCK4_PRODUCTS.has(productId)
}

interface HidReportInfo {
  reportId?: number
}

interface HidCollectionInfo {
  outputReports?: HidReportInfo[]
}

interface HidDeviceLike {
  vendorId: number
  productId: number
  productName?: string
  opened: boolean
  collections?: HidCollectionInfo[]
  open: () => Promise<void>
  close?: () => Promise<void>
  sendReport: (reportId: number, data: Uint8Array) => Promise<void>
}

interface HidLike {
  getDevices: () => Promise<HidDeviceLike[]>
  requestDevice: (options: {
    filters: { vendorId: number; productId?: number }[]
  }) => Promise<HidDeviceLike[]>
  addEventListener: (type: string, listener: (event: { device?: HidDeviceLike }) => void) => void
  removeEventListener: (type: string, listener: (event: { device?: HidDeviceLike }) => void) => void
}

declare global {
  interface Window {
    __metroxRequestPlayStationHid?: () => Promise<boolean>
  }
}

function hidApi(): HidLike | null {
  try {
    const nav = navigator as unknown as { hid?: HidLike }
    return nav.hid && typeof nav.hid.requestDevice === 'function' ? nav.hid : null
  } catch {
    return null
  }
}

/** installed once: lets the main process run requestDevice with a user gesture */
function installBridge() {
  if (typeof window === 'undefined') return
  if (!window.__metroxRequestPlayStationHid) {
    window.__metroxRequestPlayStationHid = async () => {
      const hid = hidApi()
      if (!hid) return false
      try {
        const devices = await hid.requestDevice({ filters: [{ vendorId: SONY_VENDOR_ID }] })
        return Array.isArray(devices) && devices.length > 0
      } catch {
        return false
      }
    }
  }
}

interface PlayStationReportCandidate {
  reportId: number
  wireless: boolean
  label: string
}

interface PlayStationConnection {
  device: HidDeviceLike
  kind: 'dualsense' | 'dualshock4'
  model: PlayStationModel
  candidates: PlayStationReportCandidate[]
  candidateIndex: number
  seq: number
}

const connections: PlayStationConnection[] = []
const stopTimers = new Map<PlayStationConnection, number>()
const openingDevices = new Set<HidDeviceLike>()
const lastOpenAttempt = new WeakMap<object, number>()
const PREVIOUS_LOG_AT = new Map<string, number>()
const CHECK_INTERVAL_MS = 1500
const REQUEST_INTERVAL_MS = 4000
const OPEN_RETRY_MS = 3500
let disconnectBound = false
let syncInFlight = false
let lastCheckAt = 0
let lastRequestAt = 0

function hex(value: number) {
  return `0x${value.toString(16).padStart(4, '0')}`
}

function logHid(message: string) {
  const now = Date.now()
  const previous = PREVIOUS_LOG_AT.get(message) ?? 0
  if (now - previous < 8000) return
  PREVIOUS_LOG_AT.set(message, now)
  void api.logGamepad(message).catch(() => undefined)
}

function describeError(error: unknown) {
  if (error instanceof Error) return error.message
  return String(error ?? 'unknown error')
}

function outputReportIds(device: HidDeviceLike): number[] {
  const ids: number[] = []
  try {
    for (const collection of device.collections ?? []) {
      for (const report of collection.outputReports ?? []) {
        if (typeof report.reportId === 'number') ids.push(report.reportId)
      }
    }
  } catch {
    /* descriptor details are advisory */
  }
  return ids
}

/**
 * Picks the output report layouts this device can accept, best first. The HID
 * descriptor tells USB and Bluetooth transports apart (DualSense 0x02 vs
 * 0x31, DualShock 4 0x05 vs 0x11). If a descriptor does not expose output
 * reports, both layouts are tried in order and a rejected write falls back
 * to the other one.
 */
function reportCandidates(
  device: HidDeviceLike,
  kind: 'dualsense' | 'dualshock4',
): PlayStationReportCandidate[] {
  const ids = outputReportIds(device)
  const candidates: PlayStationReportCandidate[] = []
  if (kind === 'dualsense') {
    if (ids.includes(0x31)) {
      candidates.push({ reportId: 0x31, wireless: true, label: 'Bluetooth 0x31' })
    }
    if (ids.includes(0x02)) {
      candidates.push({ reportId: 0x02, wireless: false, label: 'USB 0x02' })
    }
    if (ids.length === 0) {
      candidates.push({ reportId: 0x02, wireless: false, label: 'USB 0x02' })
      candidates.push({ reportId: 0x31, wireless: true, label: 'Bluetooth 0x31' })
    }
    return candidates
  }
  if (ids.includes(0x11)) {
    candidates.push({ reportId: 0x11, wireless: true, label: 'Bluetooth 0x11' })
  }
  if (ids.includes(0x05)) {
    candidates.push({ reportId: 0x05, wireless: false, label: 'USB 0x05' })
  }
  if (ids.length === 0) {
    candidates.push({ reportId: 0x05, wireless: false, label: 'USB 0x05' })
    candidates.push({ reportId: 0x11, wireless: true, label: 'Bluetooth 0x11' })
  }
  return candidates
}

function kindForDevice(device: HidDeviceLike): 'dualsense' | 'dualshock4' {
  return DUALSENSE_PRODUCTS.has(device.productId) ? 'dualsense' : 'dualshock4'
}

function bindDisconnect(hid: HidLike) {
  if (disconnectBound) return
  disconnectBound = true
  try {
    hid.addEventListener('disconnect', (event) => {
      const index = connections.findIndex((entry) => entry.device === event.device)
      if (index < 0) return
      const [connection] = connections.splice(index, 1)
      const timer = stopTimers.get(connection)
      if (timer !== undefined) {
        window.clearTimeout(timer)
        stopTimers.delete(connection)
      }
      logHid(`PlayStation HID disconnected: ${connection.model}`)
    })
  } catch {
    /* not all builds expose disconnect events */
  }
}

async function openSonyDevices(devices: HidDeviceLike[]) {
  const hid = hidApi()
  if (hid) bindDisconnect(hid)
  for (const device of devices) {
    if (device.vendorId !== SONY_VENDOR_ID || !isSupportedPlayStationProduct(device.productId)) {
      continue
    }
    if (
      connections.some((entry) => entry.device === device) ||
      openingDevices.has(device)
    ) {
      continue
    }
    const kind = kindForDevice(device)
    const model = playStationModelName(device.productId)
    const candidates = reportCandidates(device, kind)
    if (!candidates.length) {
      // A Sony HID interface with only unrelated reports (for example an
      // audio/control interface that shares the controller's USB IDs).
      logHid(`PlayStation HID ${model} ${hex(device.productId)} has no rumble output report; skipping`)
      continue
    }
    const lastAttempt = lastOpenAttempt.get(device) ?? 0
    if (Date.now() - lastAttempt < OPEN_RETRY_MS) continue
    lastOpenAttempt.set(device, Date.now())
    openingDevices.add(device)
    try {
      if (!device.opened) await device.open()
      connections.push({
        device,
        kind,
        model,
        candidates,
        candidateIndex: 0,
        seq: 0,
      })
      logHid(
        `PlayStation HID rumble ready: ${model} ${hex(device.productId)} via ${candidates[0].label}` +
          (device.productName ? ` "${device.productName}"` : ''),
      )
    } catch (error) {
      logHid(
        `PlayStation HID open failed for ${model} ${hex(device.productId)}: ${describeError(error)}`,
      )
    } finally {
      openingDevices.delete(device)
    }
  }
}

/**
 * Keeps every connected PlayStation pad open for HID output. Cheap to call on
 * every poll: device checks are throttled, already-open pads are skipped, and
 * a missing pad triggers the main-process permission bridge at most every 4s.
 */
export async function ensurePlayStationHid() {
  installBridge()
  const hid = hidApi()
  if (!hid || syncInFlight) return
  const now = Date.now()
  if (now - lastCheckAt < CHECK_INTERVAL_MS) return
  lastCheckAt = now
  syncInFlight = true
  try {
    let devices = await hid.getDevices().catch(() => [] as HidDeviceLike[])
    let sonyDevices = devices.filter(
      (device) =>
        device.vendorId === SONY_VENDOR_ID && isSupportedPlayStationProduct(device.productId),
    )
    if (!sonyDevices.length) {
      if (now - lastRequestAt < REQUEST_INTERVAL_MS) return
      lastRequestAt = now
      // The renderer cannot run requestDevice without a user gesture; the
      // main process executes the bridge function with one.
      await api.requestPlayStationHid().catch(() => false)
      devices = await hid.getDevices().catch(() => [] as HidDeviceLike[])
      sonyDevices = devices.filter(
        (device) =>
          device.vendorId === SONY_VENDOR_ID && isSupportedPlayStationProduct(device.productId),
      )
    }
    await openSonyDevices(sonyDevices)
  } catch {
    /* rumble is best effort */
  } finally {
    syncInFlight = false
  }
}

let crcTable: Uint32Array | null = null

function feedCrc(crc: number, byte: number) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
      let value = index
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      }
      crcTable[index] = value >>> 0
    }
  }
  return crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
}

/** CRC-32 as used by PlayStation Bluetooth reports: seed byte + report bytes. */
export function playStationCrc32(seed: number, bytes: Uint8Array) {
  let crc = 0xffffffff
  crc = feedCrc(crc, seed)
  for (let index = 0; index < bytes.length; index += 1) crc = feedCrc(crc, bytes[index])
  return (crc ^ 0xffffffff) >>> 0
}

function writeCrc(data: Uint8Array, reportId: number) {
  const covered = new Uint8Array(1 + 73)
  covered[0] = reportId
  covered.set(data.subarray(0, 73), 1)
  const crc = playStationCrc32(0xa2, covered)
  data[73] = crc & 0xff
  data[74] = (crc >>> 8) & 0xff
  data[75] = (crc >>> 16) & 0xff
  data[76] = (crc >>> 24) & 0xff
}

/**
 * Builds the output report that sets both motors to `strength` (0..1).
 * Layouts follow the Linux hid-playstation driver:
 *  - DualSense USB (0x02): [flags0, flags1, motorRight, motorLeft, ...]
 *  - DualSense BT  (0x31): [seqTag, tag=0x10, flags0, flags1, motorRight, motorLeft, ... crc]
 *  - DualShock 4 USB (0x05): [flags0, flags1, reserved, motorRight, motorLeft, ...]
 *  - DualShock 4 BT  (0x11): [hwControl, audioControl, flags0, flags1, reserved, motorRight, motorLeft, ... crc]
 */
export function buildPlayStationRumbleReport(
  kind: 'dualsense' | 'dualshock4',
  wireless: boolean,
  seq: number,
  strength: number,
) {
  const clamped = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0
  const value = Math.round(clamped * 255)
  if (kind === 'dualsense') {
    if (wireless) {
      const data = new Uint8Array(77)
      data[0] = ((seq & 0x0f) << 4) | 0x00
      data[1] = 0x10
      data[2] = 0x03 // HAPTICS_SELECT | COMPATIBLE_VIBRATION (classic rumble)
      data[3] = 0x00
      data[4] = value // motor_right (weak)
      data[5] = value // motor_left (strong)
      data[40] = 0x04 // valid_flag2: COMPATIBLE_VIBRATION2 (newer firmware)
      writeCrc(data, 0x31)
      return { reportId: 0x31, data }
    }
    const data = new Uint8Array(47)
    data[0] = 0x03
    data[1] = 0x00
    data[2] = value
    data[3] = value
    data[38] = 0x04 // valid_flag2: COMPATIBLE_VIBRATION2 (newer firmware)
    return { reportId: 0x02, data }
  }
  if (wireless) {
    const data = new Uint8Array(77)
    data[0] = 0xc0 // HID | CRC32 hardware control
    data[1] = 0x00 // audio control
    data[2] = 0x01 // MOTOR
    data[3] = 0x00
    data[4] = 0x00
    data[5] = value
    data[6] = value
    writeCrc(data, 0x11)
    return { reportId: 0x11, data }
  }
  const data = new Uint8Array(31)
  data[0] = 0x01 // MOTOR
  data[1] = 0x00
  data[2] = 0x00
  data[3] = value
  data[4] = value
  return { reportId: 0x05, data }
}

function send(connection: PlayStationConnection, strength: number, isFallback = false): boolean {
  const candidate = connection.candidates[connection.candidateIndex]
  if (!candidate) return false
  const fail = () => {
    if (!connections.includes(connection)) return
    if (!isFallback && connection.candidateIndex + 1 < connection.candidates.length) {
      // The preferred report layout was rejected (for example a Bluetooth
      // pad whose descriptor did not list its output report): try the next.
      connection.candidateIndex += 1
      connection.seq = 0
      send(connection, strength, true)
      return
    }
    logHid(
      `PlayStation HID rumble write failed on ${connection.model} ${hex(connection.device.productId)} (${candidate.label})`,
    )
    if (connection.candidateIndex !== 0) connection.candidateIndex = 0
  }
  try {
    const { reportId, data } = buildPlayStationRumbleReport(
      connection.kind,
      candidate.wireless,
      connection.seq,
      strength,
    )
    connection.seq = (connection.seq + 1) & 0x0f
    const result = connection.device.sendReport(reportId, data)
    if (result && typeof result.then === 'function') {
      result.then(undefined, fail)
    }
    return true
  } catch {
    fail()
    return false
  }
}

/**
 * Rumble every open PlayStation pad at `strength` for `durationMs`, then stop.
 * Returns true when at least one controller was sent a report.
 */
export function playStationHidRumble(strength: number, durationMs = 110): boolean {
  if (!connections.length) return false
  let sent = false
  for (const connection of connections) {
    const previous = stopTimers.get(connection)
    if (previous !== undefined) {
      window.clearTimeout(previous)
      stopTimers.delete(connection)
    }
    if (!send(connection, strength)) continue
    sent = true
    const timer = window.setTimeout(() => {
      stopTimers.delete(connection)
      if (connections.includes(connection)) send(connection, 0)
    }, Math.max(20, durationMs))
    stopTimers.set(connection, timer)
  }
  return sent
}

/** Immediately stops both motors on every open PlayStation pad. */
export function stopPlayStationHidRumble() {
  for (const connection of connections) {
    const timer = stopTimers.get(connection)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      stopTimers.delete(connection)
    }
    send(connection, 0)
  }
}
