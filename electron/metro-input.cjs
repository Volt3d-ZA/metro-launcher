'use strict'

// Metro Input host integration: stores per-game controller profiles, runs the
// native MetroInput helper while a game launched from Metro is running, and
// coordinates HidHide so games see the virtual controller instead of the
// physical pad. See native/MetroInput/MetroInput.cs for the mapping engine.

const fs = require('fs')
const fsp = require('fs/promises')
const os = require('os')
const path = require('path')
const readline = require('readline')
const { spawn, spawnSync, execFile } = require('child_process')

const INPUT_BUTTONS = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'Back', 'Start', 'L3', 'R3',
  'Up', 'Down', 'Left', 'Right', 'Guide', 'Share', 'Touchpad',
]
const PAD_BUTTONS = new Set([
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'Back', 'Start', 'L3', 'R3',
  'Up', 'Down', 'Left', 'Right', 'Guide',
])

const KEYBOARD_MOUSE_BUTTONS = {
  A: ['key', 'SPACE'],
  B: ['key', 'CTRL'],
  X: ['key', 'R'],
  Y: ['key', 'E'],
  LB: ['key', 'Q'],
  RB: ['key', 'F'],
  Back: ['key', 'TAB'],
  Start: ['key', 'ESC'],
  L3: ['key', 'SHIFT'],
  R3: ['key', 'C'],
  Up: ['key', 'UP'],
  Down: ['key', 'DOWN'],
  Left: ['key', 'LEFT'],
  Right: ['key', 'RIGHT'],
  Guide: ['none', ''],
  Share: ['none', ''],
  Touchpad: ['none', ''],
}

function binding(mode, value = '') {
  return { mode, value }
}

function padButtons() {
  const buttons = {}
  for (const input of INPUT_BUTTONS) {
    buttons[input] = PAD_BUTTONS.has(input) ? binding('pad', input) : binding('none')
  }
  return buttons
}

function keyboardMouseButtons() {
  const buttons = {}
  for (const input of INPUT_BUTTONS) {
    const entry = KEYBOARD_MOUSE_BUTTONS[input] ?? ['none', '']
    buttons[input] = binding(entry[0], entry[1])
  }
  return buttons
}

function padStick() {
  return { mode: 'pad', deadzone: 0.18, sensitivity: 1, keys: { up: '', down: '', left: '', right: '' } }
}

function padTrigger() {
  return { mode: 'pad', key: '', threshold: 0.5 }
}

function makeProfile(id, name, template) {
  if (template === 'keyboard-mouse') {
    return {
      id, name, template, virtualController: 'none',
      buttons: keyboardMouseButtons(),
      leftStick: { mode: 'keys', deadzone: 0.2, sensitivity: 1, keys: { up: 'W', down: 'S', left: 'A', right: 'D' } },
      rightStick: { mode: 'mouse', deadzone: 0.18, sensitivity: 1, keys: { up: '', down: '', left: '', right: '' } },
      leftTrigger: { mode: 'mouseRight', key: '', threshold: 0.35 },
      rightTrigger: { mode: 'mouseLeft', key: '', threshold: 0.35 },
      shiftButton: 'none', shiftButtons: {},
    }
  }
  if (template === 'hybrid') {
    return {
      id, name, template, virtualController: 'xbox360',
      buttons: padButtons(),
      leftStick: padStick(),
      rightStick: { mode: 'mouse', deadzone: 0.18, sensitivity: 1, keys: { up: '', down: '', left: '', right: '' } },
      leftTrigger: { mode: 'mouseRight', key: '', threshold: 0.4 },
      rightTrigger: { mode: 'mouseLeft', key: '', threshold: 0.4 },
      shiftButton: 'none', shiftButtons: {},
    }
  }
  return {
    id, name, template: 'gamepad', virtualController: 'xbox360',
    buttons: padButtons(),
    leftStick: padStick(),
    rightStick: padStick(),
    leftTrigger: padTrigger(),
    rightTrigger: padTrigger(),
    shiftButton: 'none', shiftButtons: {},
  }
}

// Built-in mapping for ReComp launcher windows: the controller acts like a
// mouse and keyboard (cursor on both sticks, A/RT click, B/Back closes,
// D-pad arrows, Start/X confirm, LB/RB scroll). L3/R3 stay free for the
// click-both-sticks toggle back to the game's own profile. The virtual pad
// setting follows the game's profile so switching never disconnects and
// reconnects the virtual controller mid-game.
function launcherProfile(baseProfile) {
  const base = baseProfile && typeof baseProfile === 'object' ? baseProfile : {}
  const buttons = {}
  for (const input of INPUT_BUTTONS) buttons[input] = binding('none')
  buttons.A = binding('mouse', 'left')
  buttons.B = binding('key', 'ESC')
  buttons.X = binding('key', 'ENTER')
  buttons.Y = binding('key', 'TAB')
  buttons.Start = binding('key', 'ENTER')
  buttons.Back = binding('key', 'ESC')
  buttons.LB = binding('mouse', 'wheelUp')
  buttons.RB = binding('mouse', 'wheelDown')
  buttons.Up = binding('key', 'UP')
  buttons.Down = binding('key', 'DOWN')
  buttons.Left = binding('key', 'LEFT')
  buttons.Right = binding('key', 'RIGHT')
  return {
    id: `${String(base.id || 'game')}::launcher`,
    name: 'Launcher (Mouse & Keys)',
    template: 'custom',
    virtualController: base.virtualController === 'none' ? 'none' : 'xbox360',
    buttons,
    leftStick: { mode: 'mouse', deadzone: 0.2, sensitivity: 0.55, keys: { up: '', down: '', left: '', right: '' } },
    rightStick: { mode: 'mouse', deadzone: 0.16, sensitivity: 1.2, keys: { up: '', down: '', left: '', right: '' } },
    leftTrigger: { mode: 'mouseRight', key: '', threshold: 0.35 },
    rightTrigger: { mode: 'mouseLeft', key: '', threshold: 0.35 },
    shiftButton: 'none',
    shiftButtons: {},
  }
}

// Mapping for MetroX built-in web apps (YouTube / Netflix running in a
// dedicated browser app window): like the launcher mapping, but Back symbolises
// the browser Backspace (YouTube TV's back action) instead of Esc, because Esc
// exits Chromium's fullscreen app window.
function webAppProfile(baseProfile) {
  const profile = launcherProfile(baseProfile)
  profile.id = `${String((baseProfile && baseProfile.id) || 'metro-webapp')}::webapp`
  profile.name = 'Web App (Mouse & Keys)'
  profile.buttons.B = binding('key', 'BACKSPACE')
  profile.buttons.Back = binding('key', 'BACKSPACE')
  return profile
}

function createDefaultConfig() {
  return {
    version: 1,
    enabled: true,
    profiles: [
      makeProfile('metro-gamepad', 'Gamepad', 'gamepad'),
      makeProfile('metro-keyboard-mouse', 'Keyboard & Mouse', 'keyboard-mouse'),
      makeProfile('metro-hybrid', 'Hybrid', 'hybrid'),
    ],
    globalProfileId: 'metro-gamepad',
    gameProfiles: {},
  }
}

function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.profiles) || raw.profiles.length === 0) {
    return createDefaultConfig()
  }
  const profiles = []
  const seen = new Set()
  for (const entry of raw.profiles) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) continue
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    const template = ['gamepad', 'keyboard-mouse', 'hybrid', 'custom'].includes(entry.template)
      ? entry.template
      : 'custom'
    const buttons = {}
    for (const input of INPUT_BUTTONS) {
      const rawBinding = entry.buttons && typeof entry.buttons === 'object' ? entry.buttons[input] : null
      buttons[input] = {
        mode: rawBinding && typeof rawBinding.mode === 'string' ? rawBinding.mode : 'none',
        value: rawBinding && typeof rawBinding.value === 'string' ? rawBinding.value : '',
      }
    }
    const fallback = makeProfile(entry.id, String(entry.name || 'Profile'), template)
    profiles.push({
      ...fallback,
      ...entry,
      id: entry.id,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 60) : 'Profile',
      template,
      virtualController: entry.virtualController === 'none' ? 'none' : 'xbox360',
      buttons,
      leftStick: entry.leftStick && typeof entry.leftStick === 'object' ? entry.leftStick : fallback.leftStick,
      rightStick: entry.rightStick && typeof entry.rightStick === 'object' ? entry.rightStick : fallback.rightStick,
      leftTrigger: entry.leftTrigger && typeof entry.leftTrigger === 'object' ? entry.leftTrigger : fallback.leftTrigger,
      rightTrigger: entry.rightTrigger && typeof entry.rightTrigger === 'object' ? entry.rightTrigger : fallback.rightTrigger,
      shiftButton: typeof entry.shiftButton === 'string' ? entry.shiftButton : 'none',
      shiftButtons: entry.shiftButtons && typeof entry.shiftButtons === 'object' ? entry.shiftButtons : {},
    })
  }
  if (profiles.length === 0) return createDefaultConfig()
  const ids = new Set(profiles.map((profile) => profile.id))
  const globalProfileId =
    typeof raw.globalProfileId === 'string' &&
    (raw.globalProfileId === 'none' || ids.has(raw.globalProfileId))
      ? raw.globalProfileId
      : profiles[0].id
  const gameProfiles = {}
  if (raw.gameProfiles && typeof raw.gameProfiles === 'object' && !Array.isArray(raw.gameProfiles)) {
    for (const [gameId, profileId] of Object.entries(raw.gameProfiles)) {
      if (!gameId || typeof profileId !== 'string') continue
      if (profileId === 'none' || profileId === 'default' || ids.has(profileId)) {
        gameProfiles[gameId] = profileId
      }
    }
  }
  return {
    version: 1,
    enabled: raw.enabled !== false,
    profiles,
    globalProfileId,
    gameProfiles,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  }
}

function resolveProfileForGame(config, gameId, options = {}) {
  if (!config || !config.enabled) return null
  const selection = config.gameProfiles ? config.gameProfiles[gameId] : undefined
  if (selection === 'none') return null
  const useDefault = !selection || selection === 'default'
  if (useDefault) {
    if (!config.globalProfileId || config.globalProfileId === 'none') return null
    // Keyboard & mouse-only games have no native controller support. Do not
    // push a virtual controller or translated controller input to them; Metro
    // Input is simply skipped unless the user assigns a per-game override.
    if (options.controllerSupport === 'none') return null
    // Games that natively support PlayStation controllers pass the physical
    // DualShock / DualSense straight through so the game keeps its native
    // PlayStation button icons instead of seeing a virtual Xbox 360 pad.
    // An explicit per-game profile still overrides this automatic skip.
    if (options.playstationSupport === true) return null
    return config.profiles.find((profile) => profile.id === config.globalProfileId) ?? null
  }
  // Explicit per-game profile choices always win, even for KBM-only games.
  return config.profiles.find((profile) => profile.id === selection) ?? null
}

function helperProfile(profile) {
  return {
    id: profile.id,
    name: profile.name,
    virtualController: profile.virtualController === 'none' ? 'none' : 'xbox360',
    buttons: profile.buttons,
    leftStick: profile.leftStick,
    rightStick: profile.rightStick,
    leftTrigger: profile.leftTrigger,
    rightTrigger: profile.rightTrigger,
    shiftButton: profile.shiftButton || 'none',
    shiftButtons: profile.shiftButtons || {},
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function initialize({ ipcMain, userDataPath, isPackaged, resourcesPath, appRoot, log, padTestMode = false }) {
  const logLine = (message) => {
    try {
      void Promise.resolve(log ? log(message) : null).catch(() => undefined)
    } catch {
      /* diagnostics only */
    }
  }
  const configFilePath = () => path.join(userDataPath, 'input-config.json')
  const helperDir = () =>
    isPackaged ? path.join(resourcesPath, 'MetroInput') : path.join(appRoot, 'vendor', 'MetroInput')
  const helperPath = () => path.join(helperDir(), 'MetroInput.exe')
  const installerPath = (name) => path.join(helperDir(), 'drivers', name)

  function getConfigSync() {
    try {
      const raw = fs.readFileSync(configFilePath(), 'utf8')
      return normalizeConfig(JSON.parse(raw))
    } catch {
      return createDefaultConfig()
    }
  }

  async function getConfig() {
    return getConfigSync()
  }

  async function saveConfig(input) {
    const next = normalizeConfig(input)
    next.updatedAt = new Date().toISOString()
    await fsp.mkdir(userDataPath, { recursive: true })
    await fsp.writeFile(configFilePath(), JSON.stringify(next, null, 2), 'utf8')
    return next
  }

  function serviceRunning(name) {
    try {
      const result = spawnSync('sc.exe', ['query', name], { encoding: 'utf8', windowsHide: true, timeout: 8000 })
      return /RUNNING/i.test(result.stdout || '')
    } catch {
      return false
    }
  }

  function hidHideCliPath() {
    const bases = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    for (const base of bases) {
      const candidate = path.join(base, 'Nefarius Software Solutions', 'HidHide', 'x64', 'HidHideCLI.exe')
      if (fs.existsSync(candidate)) return candidate
    }
    return null
  }

  // HidHide's installer creates a "HidHide Configuration Client" shortcut on
  // the desktop. Metro installs HidHide automatically and configures it
  // inside Metro, so remove that shortcut after running the HidHide setup.
  function removeHidHideDesktopShortcut() {
    const directories = new Set()
    if (process.env.PUBLIC) directories.add(path.join(process.env.PUBLIC, 'Desktop'))
    if (process.env.OneDrive) directories.add(path.join(process.env.OneDrive, 'Desktop'))
    try {
      directories.add(path.join(os.homedir(), 'Desktop'))
    } catch {
      /* best effort for the current user profile */
    }
    for (const directory of directories) {
      try {
        fs.rmSync(path.join(directory, 'HidHide Configuration Client.lnk'), { force: true })
      } catch {
        /* removing the shortcut is best effort */
      }
    }
  }

  function programFilesPathExists(...parts) {
    const bases = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    return bases.some((base) => fs.existsSync(path.join(base, ...parts)))
  }

  function driverStatus() {
    const vigemInstaller = installerPath('ViGEmBus_Setup.exe')
    const hidHideInstaller = installerPath('HidHide_Setup.exe')
    // Require the installed driver files as well as the running service: an
    // uninstall without a reboot can leave the kernel service running even
    // though its files and uninstall entry are gone.
    const vigemInstalled =
      serviceRunning('ViGEmBus') &&
      programFilesPathExists('Nefarius Software Solutions', 'ViGEm Bus Driver', 'ViGEmBus.sys')
    const hidHideInstalled = serviceRunning('HidHide') && Boolean(hidHideCliPath())
    return {
      vigem: vigemInstalled,
      hidHide: hidHideInstalled,
      hidHideCli: hidHideCliPath(),
      helper: fs.existsSync(helperPath()),
      sdl: fs.existsSync(path.join(helperDir(), 'SDL3.dll')),
      vigemClient: fs.existsSync(path.join(helperDir(), 'ViGEmClient.dll')),
      installers: {
        vigem: fs.existsSync(vigemInstaller),
        hidHide: fs.existsSync(hidHideInstaller),
      },
    }
  }

  function runElevatedInstaller(file, args) {
    return new Promise((resolve) => {
      if (!fs.existsSync(file)) {
        resolve(false)
        return
      }
      const quote = (value) => `'${String(value).replace(/'/g, "''")}'`
      const script =
        `try { $p = Start-Process -FilePath ${quote(file)} -ArgumentList ${args.map(quote).join(', ')} ` +
        `-Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode } catch { exit 1 }`
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true, timeout: 180000 },
        (error) => {
          // 3010 / 1641 mean the installer succeeded and needs a reboot.
          const code = Number(error?.code)
          resolve(!error || code === 3010 || code === 1641)
        },
      )
    })
  }

  // Runs a PowerShell script elevated (one UAC prompt). Used for HidHide so
  // deleting the desktop shortcut happens with the same elevated token that
  // installed it; a non-elevated process cannot remove files from the public
  // desktop.
  function runElevatedPowerShell(script, timeout = 180000) {
    return new Promise((resolve) => {
      const encoded = Buffer.from(script, 'utf16le').toString('base64')
      const launcher =
        `try { $p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' ` +
        `-Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode } catch { exit 1 }`
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', launcher],
        { windowsHide: true, timeout },
        (error) => {
          const code = Number(error?.code)
          resolve(!error || code === 3010 || code === 1641)
        },
      )
    })
  }

  function installHidHide(file, args) {
    if (!fs.existsSync(file)) return Promise.resolve(false)
    const quote = (value) => `'${String(value).replace(/'/g, "''")}'`
    const inner = [
      `$ErrorActionPreference = 'Stop'`,
      `try {`,
      `  $p = Start-Process -FilePath ${quote(file)} -ArgumentList ${args.map(quote).join(', ')} -Wait -PassThru -WindowStyle Hidden`,
      `  $code = $p.ExitCode`,
      `} catch { $code = 1 }`,
      `foreach ($dir in @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Desktop'))) {`,
      `  try { Remove-Item -LiteralPath (Join-Path $dir 'HidHide Configuration Client.lnk') -Force -ErrorAction SilentlyContinue } catch {}`,
      `}`,
      `exit $code`,
    ].join('\n')
    return runElevatedPowerShell(inner)
  }

  async function installDrivers() {
    const before = driverStatus()
    // Both bundled setups are Advanced Installer bootstrappers: /exenoui hides
    // the bootstrapper UI and /qn hides the inner MSI UI.
    const silentArgs = ['/exenoui', '/qn', '/norestart']
    if (!before.vigem) {
      const ok = await runElevatedInstaller(installerPath('ViGEmBus_Setup.exe'), silentArgs)
      logLine(`[metro-input] ViGEmBus driver install ${ok ? 'finished' : 'did not complete'}`)
    }
    if (!before.hidHide) {
      const ok = await installHidHide(installerPath('HidHide_Setup.exe'), silentArgs)
      logLine(`[metro-input] HidHide driver install ${ok ? 'finished' : 'did not complete'}`)
    }
    removeHidHideDesktopShortcut()
    await delay(1200)
    return driverStatus()
  }

  function runHidHide(args, options = {}) {
    const cli = hidHideCliPath()
    if (!cli) return { ok: false, stdout: '', stderr: 'HidHide CLI not installed' }
    try {
      const result = spawnSync(cli, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: options.timeout ?? 8000,
      })
      return { ok: result.status === 0, stdout: result.stdout || '', stderr: result.stderr || '' }
    } catch (error) {
      return { ok: false, stdout: '', stderr: error?.message || String(error) }
    }
  }

  function getGamingDevicePaths() {
    const result = runHidHide(['--dev-gaming'])
    if (!result.stdout) return []
    const start = result.stdout.indexOf('[')
    const end = result.stdout.lastIndexOf(']')
    if (start < 0 || end <= start) return []
    try {
      const groups = JSON.parse(result.stdout.slice(start, end + 1))
      const paths = []
      for (const group of Array.isArray(groups) ? groups : []) {
        for (const device of Array.isArray(group?.devices) ? group.devices : []) {
          if (!device || device.present === false || device.gamingDevice === false) continue
          const pathValue = typeof device.deviceInstancePath === 'string' ? device.deviceInstancePath : ''
          if (pathValue && !paths.includes(pathValue)) paths.push(pathValue)
        }
      }
      return paths
    } catch {
      return []
    }
  }

  function parseHiddenDeviceList(output) {
    const hidden = new Set()
    const regex = /--dev-hide\s+"([^"]+)"/g
    let match
    while ((match = regex.exec(output || ''))) hidden.add(match[1])
    return hidden
  }

  function hidePhysicalDevices(session) {
    const cli = hidHideCliPath()
    if (!cli || !session.candidateDevices || session.candidateDevices.length === 0) return
    runHidHide(['--app-reg', helperPath()])
    // Keep Metro's own Chromium processes able to see the physical controller
    // while HidHide is cloaked. Otherwise Chromium marks the pad disconnected
    // and does not re-enumerate it after the game exits until a physical replug.
    try {
      if (process.execPath) runHidHide(['--app-reg', process.execPath])
    } catch {
      /* whitelisting Metro itself is best effort */
    }
    const beforeHidden = parseHiddenDeviceList(runHidHide(['--dev-list']).stdout)
    const cloakState = runHidHide(['--cloak-state']).stdout
    const wasCloaked = /--cloak-on/.test(cloakState)
    const added = session.candidateDevices.filter((device) => !beforeHidden.has(device))
    if (added.length === 0 && wasCloaked) {
      session.hidHideSkipped = true
      return
    }
    const args = []
    for (const device of added) args.push('--dev-hide', device)
    if (!wasCloaked) args.push('--cloak-on')
    const result = runHidHide(args)
    if (result.ok) {
      session.hiddenDevices = added
      session.cloakedByUs = !wasCloaked
    } else {
      logLine(`[metro-input] HidHide could not hide physical controllers: ${(result.stderr || result.stdout || '').trim()}`)
    }
  }

  function restoreHidHide(session) {
    if (!session) return
    const args = []
    for (const device of session.hiddenDevices || []) args.push('--dev-unhide', device)
    if (session.cloakedByUs) args.push('--cloak-off')
    session.hiddenDevices = []
    session.cloakedByUs = false
    if (args.length > 0) runHidHide(args)
  }

  function killChildSync(child) {
    if (!child || child.exitCode !== null) return
    try {
      if (process.platform === 'win32' && child.pid) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      } else {
        child.kill('SIGKILL')
      }
    } catch {
      /* already gone */
    }
  }

  let activeSession = null
  let padListener = null
  let padListenerDesired = false
  let padStateHandler = null
  let latestPadState = { connected: false }
  let padRestartTimer = null
  const testMode = Boolean(padTestMode)

  function publishPad(state, listener) {
    latestPadState = state
    if (listener) listener.padConnected = Boolean(state && state.connected)
    try {
      if (padStateHandler) padStateHandler(state)
    } catch (error) {
      logLine(`[controller-bridge] pad handler failed: ${error?.message || error}`)
    }
  }

  function disconnectPad(listener) {
    if (listener && !listener.padConnected && !latestPadState.connected) return
    publishPad({ connected: false }, listener)
  }

  function padListenerArgs() {
    // MetroInput.exe --guide-watch streams the physical pad through SDL3 for
    // MetroX's controller bridge. --test-guide also enables the test-pad
    // command used by automated tests.
    return testMode ? ['--guide-watch', '--test-guide'] : ['--guide-watch']
  }

  function startPadListener() {
    if (padListener) return
    if (!fs.existsSync(helperPath())) {
      logLine('[controller-bridge] native helper is missing; pad bridge unavailable')
      return
    }
    if (padRestartTimer) {
      clearTimeout(padRestartTimer)
      padRestartTimer = null
    }
    latestPadState = { connected: false }
    let child
    try {
      child = spawn(helperPath(), padListenerArgs(), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      logLine(`[controller-bridge] listener could not start: ${error?.message || error}`)
      return
    }
    const listener = {
      child,
      ready: false,
      sdl: null,
      stopping: false,
      stderr: '',
      padConnected: false,
    }
    padListener = listener
    const reader = readline.createInterface({ input: child.stdout })
    reader.on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return
      if (message.type === 'ready') {
        listener.ready = true
        listener.sdl = message.sdl !== false
        logLine(`[controller-bridge] listener ready (sdl=${listener.sdl}${testMode ? ', test mode' : ''})`)
        if (!listener.sdl) logLine('[controller-bridge] SDL gamepad input unavailable; native pad bridge cannot stream input')
      } else if (message.type === 'pad') {
        const state = message.connected
          ? {
              connected: true,
              id: message.id,
              name: typeof message.name === 'string' ? message.name : 'Controller',
              vendor: Number(message.vendor) || 0,
              product: Number(message.product) || 0,
              buttons: Array.isArray(message.buttons) ? message.buttons : [],
              axes: Array.isArray(message.axes) ? message.axes : [0, 0, 0, 0],
              triggers: Array.isArray(message.triggers) ? message.triggers : [0, 0],
            }
          : { connected: false }
        const wasConnected = listener.padConnected
        if (state.connected !== wasConnected) {
          logLine(
            state.connected
              ? `[controller-bridge] connected "${state.name}" (vendor=${state.vendor} product=${state.product})`
              : '[controller-bridge] disconnected',
          )
        }
        publishPad(state, listener)
      } else if (message.type === 'error') {
        logLine(`[controller-bridge] ${message.message || 'helper error'}`)
      } else if (message.type === 'log') {
        logLine(`[controller-bridge] ${message.message}`)
      }
      // Native "guide" events are ignored: the controller Home / Guide button
      // no longer opens MetroX.
    })
    child.stderr.on('data', (chunk) => {
      listener.stderr = (listener.stderr + String(chunk)).slice(-2000)
    })
    child.once('error', (error) => {
      logLine(`[controller-bridge] listener error: ${error?.message || error}`)
    })
    child.once('exit', (code) => {
      if (padListener === listener) padListener = null
      disconnectPad(listener)
      if (listener.stopping) return
      logLine(
        `[controller-bridge] listener exited unexpectedly (code ${code}${listener.stderr.trim() ? `; ${listener.stderr.trim()}` : ''})`,
      )
      if (padListenerDesired) {
        padRestartTimer = setTimeout(() => {
          padRestartTimer = null
          if (padListenerDesired && !padListener) startPadListener()
        }, 1500)
        padRestartTimer.unref?.()
      }
    })
  }

  function stopPadListener() {
    if (padRestartTimer) {
      clearTimeout(padRestartTimer)
      padRestartTimer = null
    }
    const listener = padListener
    if (!listener) return
    padListener = null
    listener.stopping = true
    disconnectPad(listener)
    try {
      if (listener.child.exitCode === null) {
        listener.child.stdin.write('{"type":"stop"}\n')
        listener.child.stdin.end()
      }
    } catch {
      /* helper already gone */
    }
    const timer = setTimeout(() => {
      if (listener.child.exitCode === null) killChildSync(listener.child)
    }, 900)
    timer.unref?.()
    logLine('[controller-bridge] listener stopped')
  }

  function stopPadListenerSync() {
    if (padRestartTimer) {
      clearTimeout(padRestartTimer)
      padRestartTimer = null
    }
    const listener = padListener
    if (!listener) return
    padListener = null
    listener.stopping = true
    disconnectPad(listener)
    try {
      if (listener.child.exitCode === null) {
        try {
          listener.child.stdin.write('{"type":"stop"}\n')
        } catch {
          /* ignore */
        }
        killChildSync(listener.child)
      }
    } catch {
      /* already gone */
    }
  }

  function configurePadBridge({ enabled, onPad } = {}) {
    if (typeof onPad === 'function') padStateHandler = onPad
    padListenerDesired = Boolean(enabled)
    if (!padListenerDesired) {
      stopPadListener()
      return
    }
    startPadListener()
  }

  function getControllerState() {
    return latestPadState || { connected: false }
  }

  function simulatePadForTest(input) {
    if (!testMode || !padListener || padListener.child.exitCode !== null) return false
    try {
      const payload = {
        type: 'test-pad',
        connected: input && input.connected !== false,
        buttons: Array.isArray(input && input.buttons) ? input.buttons.map(String) : [],
        axes: Array.isArray(input && input.axes) ? input.axes.map(Number) : [0, 0, 0, 0],
      }
      padListener.child.stdin.write(JSON.stringify(payload) + '\n')
      return true
    } catch {
      return false
    }
  }

  function waitForChildExit(child, timeoutMs) {
    return new Promise((resolve) => {
      if (!child || child.exitCode !== null) {
        resolve(true)
        return
      }
      let settled = false
      const finish = (exited) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(exited)
      }
      const timer = setTimeout(() => finish(false), timeoutMs)
      child.once('exit', () => finish(true))
    })
  }

  async function stopInputSession(session) {
    if (!session || session.stopping) return
    session.stopping = true
    if (activeSession === session) activeSession = null
    const child = session.child
    if (child && child.exitCode === null) {
      try {
        child.stdin.write('{"type":"stop"}\n')
        child.stdin.end()
      } catch {
        /* helper may already be gone */
      }
      const exited = await waitForChildExit(child, 1200)
      if (!exited) killChildSync(child)
    }
    restoreHidHide(session)
    logLine(
      `[metro-input] stopped for "${session.gameTitle || session.gameId || 'game'}"` +
        (session.hiddenDevices && session.hiddenDevices.length ? ` (restored ${session.hiddenDevices.length} hidden devices)` : ''),
    )
  }

  function stopInputSessionSync(session) {
    if (!session || session.stopping) return
    session.stopping = true
    if (activeSession === session) activeSession = null
    try {
      if (session.child && session.child.exitCode === null) {
        try {
          session.child.stdin.write('{"type":"stop"}\n')
        } catch {
          /* ignore */
        }
        killChildSync(session.child)
      }
    } catch {
      /* ignore */
    }
    restoreHidHide(session)
  }

  function stopAllSync() {
    stopPadListenerSync()
    if (activeSession) stopInputSessionSync(activeSession)
  }

  async function startInputSession({ profile, gameId, gameTitle, onHotkey }) {
    if (!profile || !fs.existsSync(helperPath())) {
      if (!fs.existsSync(helperPath())) logLine('[metro-input] native helper is missing; launching without mapping')
      return null
    }
    if (activeSession) await stopInputSession(activeSession)
    const helper = helperPath()
    const candidateDevices = getGamingDevicePaths()
    runHidHide(['--app-reg', helper])
    let child
    try {
      child = spawn(helper, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      logLine(`[metro-input] helper could not start: ${error?.message || error}`)
      return null
    }
    const session = {
      gameId,
      gameTitle,
      profileId: profile.id,
      profileName: profile.name,
      child,
      candidateDevices,
      hiddenDevices: [],
      cloakedByUs: false,
      events: [],
      hotkeys: [],
      mode: 'game',
      onHotkey: typeof onHotkey === 'function' ? onHotkey : null,
      errors: [],
      stderr: '',
      ready: null,
      status: null,
      virtual: false,
      vigem: false,
      slot: null,
      controller: null,
      stopping: false,
    }
    activeSession = session

    let resolveReady
    let resolveStatus
    const readyPromise = new Promise((resolve) => { resolveReady = resolve })
    const statusPromise = new Promise((resolve) => { resolveStatus = resolve })
    let settled = false

    const reader = readline.createInterface({ input: child.stdout })
    reader.on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return
      session.events.push(message)
      if (session.events.length > 60) session.events.shift()
      if (message.type === 'ready') {
        session.ready = message
        if (!settled) {
          settled = true
          resolveReady(message)
        }
      } else if (message.type === 'status') {
        // Status is also emitted after a live profile switch (for example to
        // the ReComp launcher mapping), so follow the helper's current mode
        // instead of only accepting the profile that started the session.
        session.status = message
        if (typeof message.profileId === 'string' && message.profileId) session.profileId = message.profileId
        if (typeof message.profileName === 'string' && message.profileName) session.profileName = message.profileName
        session.virtual = Boolean(message.virtual)
        session.vigem = Boolean(message.vigem)
        session.slot = Number.isInteger(message.slot) ? message.slot : null
        session.controller = message.controller ?? null
        resolveStatus(message)
      } else if (message.type === 'hotkey') {
        session.hotkeys.push(message)
        if (session.hotkeys.length > 20) session.hotkeys.shift()
        if (session.onHotkey) {
          try {
            session.onHotkey(message)
          } catch (error) {
            logLine(`[metro-input] hotkey handler failed: ${error?.message || error}`)
          }
        }
      } else if (message.type === 'controller') {
        session.controller = message.connected ? message.name ?? null : null
      } else if (message.type === 'error') {
        const text = typeof message.message === 'string' ? message.message : 'Metro Input helper error'
        session.errors.push(text)
        logLine(`[metro-input] ${text}`)
      } else if (message.type === 'log') {
        logLine(`[metro-input] ${message.message}`)
      }
    })
    child.stderr.on('data', (chunk) => {
      session.stderr = (session.stderr + String(chunk)).slice(-4000)
    })
    child.once('error', (error) => {
      session.errors.push(error?.message || String(error))
      if (!settled) {
        settled = true
        resolveReady(null)
      }
      resolveStatus(null)
    })
    child.once('exit', (code) => {
      session.exited = true
      if (!settled) {
        settled = true
        resolveReady(null)
      }
      resolveStatus(null)
      if (!session.stopping) {
        if (activeSession === session) activeSession = null
        restoreHidHide(session)
        logLine(`[metro-input] helper exited unexpectedly (code ${code})`)
      }
    })

    try {
      child.stdin.write(
        JSON.stringify({
          type: 'configure',
          profile: helperProfile(profile),
          profileId: profile.id,
          profileName: profile.name,
        }) + '\n',
      )
    } catch {
      /* handled by timeout/exit */
    }

    const timeout = (promise, ms) =>
      Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))])
    const ready = await timeout(readyPromise, 4000)
    if (!ready) {
      logLine(`[metro-input] helper did not become ready for "${gameTitle}" (${session.errors.join('; ') || session.stderr.trim() || 'timeout'})`)
      await stopInputSession(session)
      return null
    }
    // The helper waits for the virtual Xbox 360 pad to receive an XInput slot
    // before returning status, so FromSoftware games see it at launch.
    const status = await timeout(statusPromise, 8000)
    if (!status || !status.mapping) {
      logLine(`[metro-input] profile could not be applied for "${gameTitle}" (${session.errors.join('; ') || 'timeout'})`)
      await stopInputSession(session)
      return null
    }
    const canHide = ready.sdl !== false && (profile.virtualController === 'none' || status.virtual === true)
    if (canHide) hidePhysicalDevices(session)
    const slotNote = Number.isInteger(status.slot) ? ` slot=${status.slot}` : ''
    logLine(
      `[metro-input] active for "${gameTitle}": profile="${profile.name}" virtual=${status.virtual ? 'yes' : 'no'} ` +
        `controller=${session.controller ?? 'none'}${slotNote} hidden=${session.hiddenDevices.length}` +
        (profile.virtualController === 'xbox360' && !status.virtual ? ' (ViGEmBus unavailable; physical controller left visible)' : ''),
    )
    if (Number.isInteger(status.slot) && status.slot !== 0) {
      logLine(
        `[metro-input] warning: virtual Xbox 360 is XInput slot ${status.slot}, not slot 0; ` +
          'FromSoftware games may ignore it while another XInput device occupies slot 0.',
      )
    }
    return session
  }

  // Switches an already-running helper to another mapping without restarting
  // it, so the virtual pad slot and HidHide state stay intact. Used for the
  // ReComp launcher mouse-and-keys toggle and its automatic return to game
  // controls once the launcher hands off to the game.
  function applySessionProfile(session, profile) {
    if (!session || session.stopping || !profile || !session.child) return false
    if (session.child.exitCode !== null) return false
    try {
      session.child.stdin.write(
        JSON.stringify({
          type: 'configure',
          profile: helperProfile(profile),
          profileId: profile.id,
          profileName: profile.name,
        }) + '\n',
      )
      return true
    } catch {
      return false
    }
  }

  // Temporarily stops a running helper from injecting mouse/keys while the
  // Metro floating keyboard is open. The helper keeps reading the physical pad
  // so its L3 + R3 / exit hotkeys still work; switching the mode back resumes
  // mapping on the next frame.
  function setSessionSuspended(session, suspended) {
    if (!session || session.stopping || !session.child || session.child.exitCode !== null) return false
    try {
      session.suspended = Boolean(suspended)
      session.child.stdin.write(JSON.stringify({ type: 'suspend', suspended: Boolean(suspended) }) + '\n')
      return true
    } catch {
      return false
    }
  }

  function getActiveSessionInfo() {
    const session = activeSession
    if (!session) return null
    return {
      gameId: session.gameId,
      gameTitle: session.gameTitle,
      profileId: session.profileId,
      profileName: session.profileName,
      mode: session.mode || 'game',
      suspended: Boolean(session.suspended),
      virtual: session.virtual,
      vigem: session.vigem,
      slot: session.slot,
      controller: session.controller,
      hiddenDevices: session.hiddenDevices || [],
      cloakedByUs: Boolean(session.cloakedByUs),
      helperPid: session.child?.pid ?? null,
      errors: session.errors.slice(-4),
    }
  }

  async function resolveLaunchProfile(gameId, options = {}) {
    const config = getConfigSync()
    return resolveProfileForGame(config, gameId, options)
  }

  ipcMain.handle('input:get-config', () => getConfig())
  ipcMain.handle('input:save-config', (_event, config) => saveConfig(config))
  ipcMain.handle('input:get-status', async () => ({
    drivers: driverStatus(),
    active: getActiveSessionInfo(),
    configPath: configFilePath(),
  }))
  ipcMain.handle('input:install-drivers', async () => {
    await installDrivers()
    return driverStatus()
  })

  return {
    getConfig,
    saveConfig,
    driverStatus,
    installDrivers,
    resolveProfileForGame: resolveLaunchProfile,
    startInputSession,
    stopInputSession,
    applySessionProfile,
    setSessionSuspended,
    launcherProfile,
    webAppProfile,
    stopAllSync,
    getActiveSessionInfo,
    configurePadBridge,
    getControllerState,
    simulatePadForTest,
  }
}

module.exports = { initialize, createDefaultConfig, normalizeConfig, resolveProfileForGame }
