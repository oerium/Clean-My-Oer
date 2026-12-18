/**
 * Clean My OER — Güvenli Electron Preload Köprüsü
 * Yalnızca tanımlı 4 IPC fonksiyonunu arayüze açar; Node API sızıntısı sıfırdır.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('OERBridge', {
  mode: 'electron-ipc',
  callApi: (route, payload = {}, query = {}) => ipcRenderer.invoke('oer:api', { route, payload, query }),
  pickDirectory: () => ipcRenderer.invoke('oer:pick-directory'),
  pickFiles: () => ipcRenderer.invoke('oer:pick-files'),
  openExternal: (url) => ipcRenderer.invoke('oer:open-external', url),
  checkUpdate: () => ipcRenderer.invoke('oer:update-check'),
});
