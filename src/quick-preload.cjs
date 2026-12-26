'use strict';
// The quick entry box's only bridge (0.91): hand over text, close, or open Maxwell.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('quickBridge', {
  submit: (text, temporary) => ipcRenderer.send('maxwell:quick-submit', { text: String(text), temporary: temporary === true }),
  cancel: () => ipcRenderer.send('maxwell:quick-cancel'),
  open: () => ipcRenderer.send('maxwell:quick-open'),
  onShow: fn => ipcRenderer.on('maxwell:quick-show', (_event, info) => fn(info))
});
