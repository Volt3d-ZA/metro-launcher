import { api } from './api'

/**
 * PlayStation rumble over WebHID.
 *
 * Chromium's Gamepad API on Windows only drives rumble for Xbox pads and the
 * DualShock 4; a DualSense exposes a `vibrationActuator` that never moves its
 * motors. Windows exposes the pad's HID output reports through WebHID, so the
 * MetroX controller feedback writes the same rumble reports the Linux
 * hid-playstation driver uses. Access is granted silently by the Electron main
 * process (see `select-hid-device` in electron/main.cjs).
 */

export interface PlayStationPadInfo {
  productId: number
  kind: 'dualsense' | 'dualshock4'
}

const SONY_VENDOR_ID = 0x054c
const DUALSENSE_PRODUCTS = new Set([0x0ce6, 0x0df2])
const DUALSOCK4_PRODUCTS = new Set([0x05c4, 0x09cc, 0x0ba0])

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
  const productId = productMatch ? parseInt(productMatch[1], 16) : 0x0ce6
  if (DUALSOCK4_PRODUCTS.has(productId)) return { productId, kind: 'dualshock4' }
  // Unknown Sony hardware: DualSense is the current default layout.
  return { productId, kind: 'dualsense' }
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

interface PlayStationConnection {
  device: HidDeviceLike
  kind: 'dualsense' | 'dualshock4'
  reportId: number
  wireless: boolean
  seq: number
}

const connections: PlayStationConnection[] = []
const stopTimers = new Map<PlayStationConnection, number>()
let disconnectBound = false
let syncInFlight = false
let lastAttemptAt = 0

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

function pickReport(device: HidDeviceLike, kind: 'dualsense' | 'dualshock4') {
  const ids = outputReportIds(device)
  if (kind === 'dualsense') {
    if (ids.includes(0x31)) return { reportId: 0x31, wireless: true }
    return { reportId: 0x02, wireless: false }
  }
  if (ids.includes(0x11)) return { reportId: 0x11, wireless: true }
  return { reportId: 0x05, wireless: false }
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
    })
  } catch {
    /* not all builds expose disconnect events */
  }
}

async function openSonyDevices(devices: HidDeviceLike[]) {
  bindDisconnect(hidApi() as HidLike)
  for (const device of devices) {
    if (device.vendorId !== SONY_VENDOR_ID || !isSupportedPlayStationProduct(device.productId)) {
      continue
    }
    if (connections.some((entry) => entry.device === device)) continue
    try {
      if (!device.opened) await device.open()
      const kind = kindForDevice(device)
      const { reportId, wireless } = pickReport(device, kind)
      connections.push({ device, kind, reportId, wireless, seq: 0 })
    } catch {
      /* another process may hold the interface; Gamepad API remains a fallback */
    }
  }
}

/**
 * Makes sure any connected PlayStation pad is open for HID output. Cheap to
 * call on every poll: it returns immediately once a connection is open and
 * throttles permission requests while waiting for a pad to appear.
 */
export async function ensurePlayStationHid() {
  installBridge()
  const hid = hidApi()
  if (!hid || syncInFlight || connections.length > 0) return
  const now = Date.now()
  if (now - lastAttemptAt < 4000) return
  lastAttemptAt = now
  syncInFlight = true
  try {
    let devices = await hid.getDevices().catch(() => [] as HidDeviceLike[])
    if (
      !devices.some(
        (device) =>
          device.vendorId === SONY_VENDOR_ID &&
          isSupportedPlayStationProduct(device.productId),
      )
    ) {
      // The renderer cannot run requestDevice without a user gesture; the
      // main process executes the bridge function with one.
      await api.requestPlayStationHid().catch(() => false)
      devices = await hid.getDevices().catch(() => [] as HidDeviceLike[])
    }
    await openSonyDevices(devices)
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
      data[2] = 0x03 // HAPTICS_SELECT | COMPATIBLE_VIBRATION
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

function send(connection: PlayStationConnection, strength: number) {
  try {
    const { reportId, data } = buildPlayStationRumbleReport(
      connection.kind,
      connection.wireless,
      connection.seq,
      strength,
    )
    connection.seq = (connection.seq + 1) & 0x0f
    const result = connection.device.sendReport(reportId, data)
    if (result && typeof result.catch === 'function') result.catch(() => undefined)
    return true
  } catch {
    return false
  }
}

/**
 * Rumble every open PlayStation pad at `strength` for `durationMs`, then stop.
 * Returns true when at least one controller was actually sent a report.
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
