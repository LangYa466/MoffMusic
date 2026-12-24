const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('roomActive', (active) => ipcRenderer.send('room:active', active))
contextBridge.exposeInMainWorld('onAccountChanged', (callback) => {
  const receive = () => callback()
  ipcRenderer.on('account:changed', receive)
  return () => {
    ipcRenderer.removeListener('account:changed', receive)
  }
})

if (process.platform === 'linux' && process.argv.includes('--moff-mpris')) {
  contextBridge.exposeInMainWorld('linuxPlayer', {
    publish: (state) => ipcRenderer.send('media:state', state),
    listen: (handler) => {
      ipcRenderer.on('media:command', (_event, command, value) => handler(command, value))
    },
  })
}

contextBridge.exposeInMainWorld('desktopUpdates', {
  read: () => ipcRenderer.invoke('updates:read'),
  check: () => ipcRenderer.invoke('updates:check'),
  enable: (value) => ipcRenderer.invoke('updates:enable', value),
  subscribe: (callback) => {
    const receive = (_event, state) => callback(state)
    ipcRenderer.on('updates:state', receive)
    return () => ipcRenderer.removeListener('updates:state', receive)
  },
})
