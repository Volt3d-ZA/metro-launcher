// Renders the white Xbox Series button glyphs used by MetroX controller hints.
// Run with the bundled Electron (no browser install needed):
//   node_modules/electron/dist/electron.exe build/render-xbox-series-glyphs.cjs
const fs = require('fs')
const path = require('path')
const { app, BrowserWindow } = require('electron')

const OUT_DIR = path.join(__dirname, '..', 'src', 'assets', 'controllers', 'xbox')
const FACE = `font-family="Arial, Helvetica, sans-serif" font-weight="800"`

function faceSvg(letter) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <circle cx="64" cy="64" r="49" fill="none" stroke="#fff" stroke-width="8.5"/>
  <text x="64" y="66" text-anchor="middle" dominant-baseline="central" ${FACE} font-size="58" fill="#fff">${letter}</text>
</svg>`
}

const VIEW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <defs>
    <mask id="knock">
      <rect width="128" height="128" fill="#fff"/>
      <rect x="55" y="53" width="31" height="29" rx="3" fill="#000"/>
    </mask>
  </defs>
  <circle cx="64" cy="64" r="49" fill="none" stroke="#fff" stroke-width="8.5"/>
  <g mask="url(#knock)">
    <rect x="42" y="42" width="31" height="29" rx="3" fill="none" stroke="#fff" stroke-width="6.5"/>
  </g>
  <rect x="55" y="53" width="31" height="29" rx="3" fill="none" stroke="#fff" stroke-width="6.5"/>
</svg>`

const MENU_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <circle cx="64" cy="64" r="49" fill="none" stroke="#fff" stroke-width="8.5"/>
  <g stroke="#fff" stroke-width="7" stroke-linecap="round">
    <path d="M41 47h46"/>
    <path d="M41 64h46"/>
    <path d="M41 81h46"/>
  </g>
</svg>`

const PLUS_PATH =
  'M54 14H74Q80 14 80 20V48H108Q114 48 114 54V74Q114 80 108 80H80V108Q80 114 74 114H54Q48 114 48 108V80H20Q14 80 14 74V54Q14 48 20 48H48V20Q48 14 54 14Z'

function dpadSvg(direction) {
  const arm = {
    up: 'M48 64V20Q48 14 54 14H74Q80 14 80 20V64Z',
    down: 'M48 64H80V108Q80 114 74 114H54Q48 114 48 108Z',
    left: 'M64 48H20Q14 48 14 54V74Q14 80 20 80H64Z',
    right: 'M64 48H108Q114 48 114 54V74Q114 80 108 80H64Z',
  }[direction]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <path d="${PLUS_PATH}" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>
  <path d="${arm}" fill="#fff"/>
</svg>`
}

const BUMPER_PATH_LEFT =
  'M14 37C14 22 25 14 41 14L186 29C215 32 236 47 236 68V83C236 98 224 110 208 110H31C20 110 14 102 14 89Z'
const BUMPER_PATH_RIGHT =
  'M236 37C236 22 225 14 209 14L64 29C35 32 14 47 14 68V83C14 98 26 110 42 110H219C230 110 236 102 236 89Z'

function bumperSvg(label, mirrored) {
  const path = mirrored ? BUMPER_PATH_RIGHT : BUMPER_PATH_LEFT
  return `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="128" viewBox="0 0 250 128">
  <defs>
    <mask id="knock">
      <rect width="250" height="128" fill="#fff"/>
      <text x="125" y="69" text-anchor="middle" dominant-baseline="central" ${FACE} font-size="59" letter-spacing="1" fill="#000">${label}</text>
    </mask>
  </defs>
  <path d="${path}" fill="#fff" mask="url(#knock)"/>
</svg>`
}

const ASSETS = [
  ['a.png', faceSvg('A')],
  ['b.png', faceSvg('B')],
  ['x.png', faceSvg('X')],
  ['y.png', faceSvg('Y')],
  ['view.png', VIEW_SVG],
  ['menu.png', MENU_SVG],
  ['dpad-up.png', dpadSvg('up')],
  ['dpad-down.png', dpadSvg('down')],
  ['dpad-left.png', dpadSvg('left')],
  ['dpad-right.png', dpadSvg('right')],
  ['lb.png', bumperSvg('LB', false)],
  ['rb.png', bumperSvg('RB', true)],
]

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      show: false,
      width: 300,
      height: 200,
      webPreferences: { offscreen: true, sandbox: false },
    })
    await win.loadURL('data:text/html;charset=utf-8,<html><body></body></html>')
    fs.mkdirSync(OUT_DIR, { recursive: true })
    for (const [name, svg] of ASSETS) {
      const png = await win.webContents.executeJavaScript(`(async () => {
        const svg = ${JSON.stringify(svg)};
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
      })()`)
      const buffer = Buffer.from(png.split(',')[1], 'base64')
      fs.writeFileSync(path.join(OUT_DIR, name), buffer)
      console.log(`${name}: ${buffer.length} bytes`)
    }
    win.destroy()
    app.quit()
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
