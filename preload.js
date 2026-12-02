'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  pickBrowser: () => ipcRenderer.invoke('browser:pick'),
  openBrowser: (o) => ipcRenderer.invoke('browser:open', o),
  leggiLista: (o) => ipcRenderer.invoke('lista:leggi', o),
  start: (o) => ipcRenderer.invoke('run:start', o),
  pause: () => ipcRenderer.invoke('run:pause'),
  resume: () => ipcRenderer.invoke('run:resume'),
  stop: () => ipcRenderer.invoke('run:stop'),
  openData: () => ipcRenderer.invoke('open-data'),
  onLog: (cb) => on('log', cb),
  onStats: (cb) => on('stats', cb),
  onState: (cb) => on('state', cb),
  onStatus: (cb) => on('status', cb),
  onAggiornamento: (cb) => on('aggiornamento', cb),
  apriLink: (url) => ipcRenderer.invoke('apri-link', url),
  esportaMessaggi: (m) => ipcRenderer.invoke('messaggi:esporta', m),
  importaMessaggi: () => ipcRenderer.invoke('messaggi:importa'),
});
