const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktopUpdates', {
  read: () => ipcRenderer.invoke('updates:read'),
  check: () => ipcRenderer.invoke('updates:check'),
  enable: value => ipcRenderer.invoke('updates:enable', value),
  subscribe: callback => {
    const receive = (_event, state) => callback(state)
    ipcRenderer.on('updates:state', receive)
    return () => ipcRenderer.removeListener('updates:state', receive)
  },
})
