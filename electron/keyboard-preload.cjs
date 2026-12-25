const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('metroKeyboard', {
  onOpen: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('keyboard:open', listener)
    return () => ipcRenderer.removeListener('keyboard:open', listener)
  },
  onPad: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('keyboard:pad', listener)
    return () => ipcRenderer.removeListener('keyboard:pad', listener)
  },
  submit: (payload) => ipcRenderer.send('keyboard:submit', payload),
  dismiss: () => ipcRenderer.send('keyboard:dismiss'),
})
