'use strict';
// The MCP App window's only bridge (0.97): Maxwell's host page asks the main process,
// which checks the request came from this window's own top frame.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('appBridge', {
  call: async (op, data) => {
    const r = await ipcRenderer.invoke('maxwell:app', String(op), data && typeof data === 'object' ? data : {});
    if (r && r.error) throw Error(r.error);
    return r ? r.value : undefined;
  }
});
