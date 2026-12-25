// In-process DirectX 11 overlay bridge for Metro.
//
// Creates a per-game named pipe server (\\.\pipe\metro-overlay-<pid>), injects
// MetroOverlayHook.dll into the launched game process, then forwards SHOW/HIDE
// commands and receives ACTION resume|stop from the hook. The native hook draws
// directly into the game's swapchain so it also works in exclusive fullscreen.

const fs = require('fs')
const net = require('net')
const path = require('path')
const { spawnSync } = require('child_process')

function overlayHelperPaths(app) {
  const base =
    app && app.isPackaged
      ? path.join(process.resourcesPath, 'MetroOverlay')
      : path.join(__dirname, '..', 'vendor', 'MetroOverlay')
  return {
    dir: base,
    injector: path.join(base, 'MetroOverlayInjector.exe'),
    hookDll: path.join(base, 'MetroOverlayHook.dll'),
  }
}

function createOverlayHook(entry, options = {}) {
  const { app, log = () => {}, onAction = () => {}, onStateChange = () => {} } = options
  const pid = Number(entry && entry.child ? entry.child.pid : 0) || 0
  const title = String((entry && entry.title) || 'In Game')
  const logLine = (message) => {
    try {
      log(message)
    } catch {
      /* logging is best effort */
    }
  }
  const notify = () => {
    if (state.disposed) return
    try {
      onStateChange()
    } catch {
      /* listener errors must not break the pipe loop */
    }
  }

  const state = {
    pid,
    title,
    disposed: false,
    server: null,
    socket: null,
    buffer: '',
    connected: false,
    injected: false,
    injectError: null,
    d3d11: false,
    present: false,
    xinput: 0,
    input: false,
    visible: false,
    drawn: false,
    drawnCount: 0,
    shownCount: 0,
    pendingShow: null,
    lastEvents: [],
  }

  const helpers = overlayHelperPaths(app)
  if (!pid || process.platform !== 'win32') {
    state.injectError = 'unsupported process or platform'
    return makeApi()
  }

  const pipePath = `\\\\.\\pipe\\metro-overlay-${pid}`

  function sendLine(line) {
    const socket = state.socket
    if (!socket || socket.destroyed || !state.connected) return false
    try {
      socket.write(`${line}\n`)
      return true
    } catch (error) {
      logLine(`[overlay-hook] pipe write failed: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  function pushEvent(line) {
    state.lastEvents.push({ at: Date.now(), line })
    if (state.lastEvents.length > 40) state.lastEvents.shift()
  }

  function handleLine(rawLine) {
    const line = String(rawLine || '').trim()
    if (!line) return
    pushEvent(line)
    if (line.startsWith('HELLO')) {
      state.connected = true
      logLine(`[overlay-hook] connected to game process ${pid}`)
      notify()
      return
    }
    if (line.startsWith('HOOKS')) {
      state.connected = true
      for (const token of line.split(/\s+/).slice(1)) {
        const [key, value] = token.split('=')
        if (key === 'd3d11') state.d3d11 = value === '1'
        else if (key === 'present') state.present = value === '1'
        else if (key === 'xinput') state.xinput = Number(value) || 0
        else if (key === 'input') state.input = value === '1'
      }
      logLine(
        `[overlay-hook] hooks ready for pid ${pid}: d3d11=${state.d3d11 ? 'yes' : 'no'} ` +
          `present=${state.present ? 'yes' : 'no'} xinput=${state.xinput} input=${state.input ? 'yes' : 'no'}`,
      );
      if (!state.d3d11) {
        logLine('[overlay-hook] D3D11 hook unavailable; Electron overlay will be used as fallback')
      }
      if (state.pendingShow && state.d3d11 && state.present) {
        const pending = state.pendingShow;
        state.pendingShow = null
        show(pending)
      } else {
        notify()
      }
      return
    }
    if (line === 'EVENT present') {
      state.present = true
      if (state.d3d11) logLine(`[overlay-hook] game is presenting through D3D11 (pid ${pid})`)
      if (state.pendingShow && state.d3d11) {
        const pending = state.pendingShow
        state.pendingShow = null
        show(pending)
      } else {
        notify()
      }
      return
    }
    if (line === 'EVENT shown') {
      state.visible = true
      state.shownCount += 1
      notify()
      return
    }
    if (line === 'EVENT drawn') {
      state.drawn = true
      state.drawnCount += 1
      if (state.drawnCount === 1) logLine(`[overlay-hook] native overlay drew its first frame (pid ${pid})`)
      notify()
      return
    }
    if (line === 'EVENT hidden') {
      state.visible = false
      notify()
      return
    }
    if (line.startsWith('ACTION ')) {
      const action = line.slice(7).trim().toLowerCase()
      if (action === 'resume' || action === 'stop') {
        state.visible = false
        state.pendingShow = null
        logLine(`[overlay-hook] native overlay action "${action}" (pid ${pid})`)
        notify()
        try {
          onAction(action)
        } catch (error) {
          logLine(`[overlay-hook] action handler failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return
    }
    if (line === 'PONG') return
    logLine(`[overlay-hook] ${line}`)
  }

  function attachSocket(socket) {
    if (state.socket && state.socket !== socket) {
      try {
        state.socket.destroy()
      } catch {
        /* replace stale connection */
      }
    }
    state.socket = socket
    state.buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      state.buffer += chunk
      let index
      while ((index = state.buffer.indexOf('\n')) >= 0) {
        const line = state.buffer.slice(0, index)
        state.buffer = state.buffer.slice(index + 1)
        try {
          handleLine(line)
        } catch (error) {
          logLine(`[overlay-hook] message handler failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (state.buffer.length > 128 * 1024) state.buffer = ''
    })
    socket.on('error', (error) => {
      if (state.disposed) return
      logLine(`[overlay-hook] pipe error: ${error instanceof Error ? error.message : String(error)}`)
    })
    socket.on('close', () => {
      if (state.socket !== socket) return
      state.socket = null
      const wasConnected = state.connected
      const wasVisible = state.visible
      state.connected = false
      state.visible = false
      state.pendingShow = null
      if (!state.disposed && wasConnected) {
        logLine(`[overlay-hook] game overlay pipe closed (pid ${pid})`)
      }
      if (wasVisible) notify()
    })
  }

  function startInjection() {
    if (state.disposed) return
    if (!fs.existsSync(helpers.injector) || !fs.existsSync(helpers.hookDll)) {
      state.injectError = 'MetroOverlayInjector.exe or MetroOverlayHook.dll is missing'
      logLine(`[overlay-hook] ${state.injectError}`)
      notify()
      return
    }
    let result
    try {
      result = spawnSync(helpers.injector, [String(pid), helpers.hookDll], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 12000,
      })
    } catch (error) {
      state.injectError = error instanceof Error ? error.message : String(error)
      logLine(`[overlay-hook] injector could not run for pid ${pid}: ${state.injectError}`)
      notify()
      return
    }
    if (result.error || result.status !== 0) {
      const detail = String(result.stderr || result.stdout || (result.error && result.error.message) || '').trim()
      state.injectError = detail || `injector exited with code ${result.status}`
      state.injected = false
      logLine(`[overlay-hook] injection skipped for pid ${pid}: ${state.injectError}`)
      notify()
      return
    }
    state.injected = true
    logLine(`[overlay-hook] injected overlay hook into pid ${pid}`)
    notify()
  }

  function isReady() {
    return !state.disposed && state.connected && state.d3d11 && state.present
  }

  function show(nextTitle) {
    if (state.disposed) return false
    if (typeof nextTitle === 'string' && nextTitle.trim()) {
      state.title = nextTitle
      if (entry) entry.title = entry.title || nextTitle
    }
    if (!isReady() || !state.socket) {
      state.pendingShow = state.title
      return false
    }
    const encoded = Buffer.from(state.title, 'utf8').toString('base64')
    if (!sendLine(`SHOW ${encoded}`)) {
      state.pendingShow = state.title
      return false
    }
    state.pendingShow = null
    state.visible = true
    state.drawn = false
    state.drawnCount = 0
    notify()
    return true
  }

  function hide() {
    if (state.disposed) return false
    state.pendingShow = null
    const wasVisible = state.visible
    state.visible = false
    const sent = state.connected ? sendLine('HIDE') : false
    if (wasVisible) notify()
    return sent
  }

  function dispose() {
    if (state.disposed) return
    state.disposed = true
    state.pendingShow = null
    const wasVisible = state.visible
    if (state.connected) {
      try {
        state.socket?.write('HIDE\n')
      } catch {
        /* game may already be exiting */
      }
    }
    state.visible = false
    state.connected = false
    try {
      state.socket?.destroy()
    } catch {
      /* ignore */
    }
    state.socket = null
    try {
      state.server?.close()
    } catch {
      /* ignore */
    }
    state.server = null
    if (wasVisible) notify()
  }

  function makeApi() {
    const api = {
      pid,
      isReady,
      show,
      hide,
      dispose,
      getState: () => ({
        pid,
        injected: state.injected,
        injectError: state.injectError,
        connected: state.connected,
        d3d11: state.d3d11,
        present: state.present,
        xinput: state.xinput,
        input: state.input,
        visible: state.visible,
        drawnCount: state.drawnCount,
        shownCount: state.shownCount,
        title: state.title,
      }),
      get lastEvents() {
        return state.lastEvents
      },
    }
    Object.defineProperty(api, 'visible', {
      enumerable: true,
      get: () => state.visible,
      set: (value) => {
        state.visible = Boolean(value)
      },
    })
    return api
  }

  try {
    const server = net.createServer((socket) => {
      if (state.disposed) {
        socket.destroy()
        return
      }
      attachSocket(socket)
    })
    state.server = server
    server.on('error', (error) => {
      state.injectError = error instanceof Error ? error.message : String(error)
      if (!state.disposed) logLine(`[overlay-hook] pipe server error: ${state.injectError}`)
      notify()
    })
    server.listen(pipePath, () => {
      if (state.disposed) return
      startInjection()
    })
  } catch (error) {
    state.injectError = error instanceof Error ? error.message : String(error)
    logLine(`[overlay-hook] could not create pipe server: ${state.injectError}`)
  }

  return makeApi()
}

module.exports = { createOverlayHook, overlayHelperPaths }
