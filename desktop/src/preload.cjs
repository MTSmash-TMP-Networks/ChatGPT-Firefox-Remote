'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  command: (name, value) => ipcRenderer.invoke('bridge:cmd', name, value),
  listen: callback => ipcRenderer.on('bridge:state', (_event, state) => callback(state))
});
