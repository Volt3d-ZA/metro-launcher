// Renders the Metro brand SVGs into the PNG assets used by the app and installer.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const jobs = [
  { svg: 'build/icon.svg', png: 'build/icon.png', size: 512, background: '#00000000' },
  { svg: 'build/logo.svg', png: 'build/logo.png', size: 512, background: '#00000000' },
  { svg: 'build/tray.svg', png: 'build/tray.png', size: 64, background: '#00000000' },
]

app.disableHardwareAcceleration()
app.on('window-all-closed', () => {
  // Keep rendering the remaining assets.
})

app.whenReady().then(async () => {
  try {
    for (const job of jobs) {
      const window = new BrowserWindow({
        width: job.size,
        height: job.size,
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: job.background,
        webPreferences: {
          offscreen: true,
          backgroundThrottling: false,
        },
      })
      await window.loadFile(path.join(root, job.svg))
      await new Promise((resolve) => setTimeout(resolve, 400))
      const image = await window.webContents.capturePage({
        x: 0,
        y: 0,
        width: job.size,
        height: job.size,
      })
      fs.writeFileSync(path.join(root, job.png), image.toPNG())
      console.log(`rendered ${job.png} (${job.size}x${job.size})`)
      window.destroy()
    }
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    app.quit()
  }
})
