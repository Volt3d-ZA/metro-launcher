// Small host for `MetroInput.exe --key-helper`: foreground inspection, window
// focusing, Unicode text typing and clean WM_CLOSE requests for the Metro
// floating keyboard. Keeps one lightweight helper process alive and restarts it
// if it exits.

const { spawn } = require('child_process')
const readline = require('readline')

function createKeyHelper({ resolveHelperPath, log }) {
  const logLine = (message) => {
    try {
      void Promise.resolve(log ? log(message) : null).catch(() => undefined)
    } catch {
      /* diagnostics only */
    }
  }
  let child = null
  let reader = null
  let readyPromise = null
  let nextId = 1
  const pending = new Map()

  function settleAll(error) {
    for (const [id, entry] of pending) {
      pending.delete(id)
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(error)
    }
  }

  function rejectPending(error) {
    settleAll(error instanceof Error ? error : new Error(String(error || 'key helper closed')))
  }

  function stop() {
    const current = child
    child = null
    readyPromise = null
    if (reader) {
      try {
        reader.close()
      } catch {
        /* ignore */
      }
      reader = null
    }
    rejectPending(new Error('key helper stopped'))
    if (!current) return
    try {
      if (current.exitCode === null) {
        current.stdin.write('{"type":"stop"}\n')
        current.stdin.end()
      }
    } catch {
      /* already closed */
    }
    try {
      if (current.exitCode === null) current.kill()
    } catch {
      /* already gone */
    }
  }

  function start() {
    if (child && child.exitCode === null && readyPromise) return readyPromise
    const helper = resolveHelperPath()
    let proc
    try {
      proc = spawn(helper, ['--key-helper'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      return Promise.reject(error)
    }
    child = proc
    let readyResolve = null
    let readyReject = null
    let readySettled = false
    const ready = new Promise((resolve, reject) => {
      readyResolve = resolve
      readyReject = reject
    })
    readyPromise = ready
    const readyTimer = setTimeout(() => {
      if (readySettled) return
      readySettled = true
      readyReject(new Error('key helper did not start'))
      try {
        proc.kill()
      } catch {
        /* ignore */
      }
    }, 2500)
    readyTimer.unref?.()

    reader = readline.createInterface({ input: proc.stdout })
    reader.on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return
      if (message.type === 'ready') {
        if (!readySettled) {
          readySettled = true
          clearTimeout(readyTimer)
          readyResolve(message)
        }
        return
      }
      if (message.type === 'error') {
        logLine(`[key-helper] ${String(message.message || 'helper error').slice(0, 200)}`)
        return
      }
      const id = Number(message.id)
      if (id && pending.has(id)) {
        const entry = pending.get(id)
        pending.delete(id)
        if (entry.timer) clearTimeout(entry.timer)
        entry.resolve(message)
      }
    })
    proc.stderr.on('data', (chunk) => {
      const text = String(chunk).trim()
      if (text) logLine(`[key-helper] ${text.slice(0, 300)}`)
    })
    const fail = (error) => {
      if (!readySettled) {
        readySettled = true
        clearTimeout(readyTimer)
        readyReject(error)
      }
      if (proc === child) {
        child = null
        readyPromise = null
      }
      for (const [id, entry] of pending) {
        if (entry.timer) clearTimeout(entry.timer)
        entry.reject(error)
        pending.delete(id)
      }
    }
    proc.once('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
    proc.once('exit', () => fail(new Error('key helper exited')))
    return ready
  }

  async function request(payload, timeoutMs = 2500) {
    await start()
    const proc = child
    if (!proc || proc.exitCode !== null) throw new Error('key helper is not running')
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('key helper timed out'))
      }, timeoutMs)
      pending.set(id, {
        timer,
        resolve: (message) => {
          clearTimeout(timer)
          resolve(message)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      try {
        proc.stdin.write(JSON.stringify({ ...payload, id }) + '\n')
      } catch (error) {
        pending.delete(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  return {
    async inspectForeground() {
      try {
        const result = await request({ type: 'foreground' }, 1800)
        return {
          hwnd: Number(result.hwnd) || 0,
          pid: Number(result.pid) || 0,
          title: typeof result.title === 'string' ? result.title : '',
        }
      } catch {
        return null
      }
    },
    async focus(hwnd) {
      const value = Number(hwnd) || 0
      if (!value) return false
      try {
        const result = await request({ type: 'focus', hwnd: value }, 2200)
        return Boolean(result.ok)
      } catch {
        return false
      }
    },
    async send({ hwnd, text = '', enter = false }) {
      const value = Number(hwnd) || 0
      if (!value) return { focused: false, hwnd: 0 }
      try {
        const result = await request(
          { type: 'send', hwnd: value, text: String(text ?? ''), enter: Boolean(enter) },
          5000,
        )
        return { focused: Boolean(result.focused), hwnd: Number(result.hwnd) || 0 }
      } catch {
        return { focused: false, hwnd: 0 }
      }
    },
    async findMainWindow(pid) {
      const value = Number(pid) || 0
      if (!value) return 0
      try {
        const result = await request({ type: 'findwindow', pid: value }, 2000)
        return Number(result.hwnd) || 0
      } catch {
        return 0
      }
    },
    async closeWindowForPid(pid) {
      const value = Number(pid) || 0
      if (!value) return false
      try {
        const result = await request({ type: 'close', pid: value }, 2000)
        return Boolean(result.closed)
      } catch {
        return false
      }
    },
    stop,
  }
}

module.exports = { createKeyHelper }
