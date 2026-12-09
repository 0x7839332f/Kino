const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

function subscribePcm(callback) {
  const listener = (_event, pid, bytes, token) => {
    try {
      callback(pid, bytes);
    } finally {
      ipcRenderer.send('audio:ack', pid, token);
    }
  };
  ipcRenderer.on('audio:pcm', listener);
  return () => ipcRenderer.removeListener('audio:pcm', listener);
}

contextBridge.exposeInMainWorld('seyir', {
  listDesktop: () => ipcRenderer.invoke('desktop:list'),
  selectDesktop: id => ipcRenderer.invoke('desktop:select', id),
  onDisplaysChanged: callback => subscribe('desktop:displays-changed', callback),
  listAudio: () => ipcRenderer.invoke('audio:list'),
  startAudio: pid => ipcRenderer.invoke('audio:start', pid),
  stopAudio: pid => ipcRenderer.invoke('audio:stop', pid),
  onPcm: subscribePcm,
  onAudioEnded: callback => subscribe('audio:ended', callback),
  hostRelay: () => ipcRenderer.invoke('room:host'),
  internetRelay: () => ipcRenderer.invoke('room:host-internet'),
  stopInternet: () => ipcRenderer.invoke('room:close-internet'),
  onInternetProgress: callback => subscribe('room:internet-progress', callback),
  resolveInvite: code => ipcRenderer.invoke('invite:resolve', code),
  onFriendNetworkClosed: callback => subscribe('room:friend-network-closed', callback),
  config: () => ipcRenderer.invoke('room:config'),
  overlay: state => ipcRenderer.invoke('overlay:show', state),
  copy: text => ipcRenderer.invoke('clipboard:write', text),
  info: () => ipcRenderer.invoke('app:info'),
  setLang: language => ipcRenderer.invoke('app:set-lang', language),
  importGroup: () => ipcRenderer.invoke('group:import'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  startUpdate: () => ipcRenderer.invoke('update:start'),
  onUpdateStatus: callback => subscribe('update:status', callback),
});
