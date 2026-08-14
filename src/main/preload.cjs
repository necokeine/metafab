const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('metafab', {
  getState: () => ipcRenderer.invoke('state:get'),
  createAgent: (input) => ipcRenderer.invoke('agent:create', input),
  updateAgent: (id, input) => ipcRenderer.invoke('agent:update', id, input),
  cloneAgent: (id) => ipcRenderer.invoke('agent:clone', id),
  setAgentEnabled: (id, enabled) => ipcRenderer.invoke('agent:enabled', id, enabled),
  chooseDirectory: () => ipcRenderer.invoke('directory:choose'),
  startRun: (agentId, task, launchContext) => ipcRenderer.invoke('run:start', agentId, task, launchContext),
  cancelRun: (id) => ipcRenderer.invoke('run:cancel', id),
});
