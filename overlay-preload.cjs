const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('chatOverlay', {
  watch: callback => ipcRenderer.on('overlay:state', (_event, state) => callback(state)),
});
