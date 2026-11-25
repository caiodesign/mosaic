// Bridge between the app's own UI page and the main process. Game panels never get this.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('roMulti', {
  onState: (callback) => ipcRenderer.on('ui:state', (_event, state) => callback(state)),
  add: () => ipcRenderer.invoke('ui:add'),
  rename: (id, label) => ipcRenderer.invoke('ui:rename', String(id), String(label)),
  remove: (id) => ipcRenderer.invoke('ui:remove', String(id)),
  toggleEnlarge: (id) => ipcRenderer.invoke('ui:toggle-enlarge', String(id)),
  reload: (id) => ipcRenderer.invoke('ui:reload', String(id)),
  onPlugins: (callback) => ipcRenderer.on('ui:plugins', (_event, plugins) => callback(plugins)),
  setPluginActive: (id, pluginId, active) => ipcRenderer.invoke('ui:plugin-active', String(id), String(pluginId), Boolean(active)),
  setPluginOpen: (id, pluginId, open) => ipcRenderer.invoke('ui:plugin-open', String(id), String(pluginId), Boolean(open)),
  pluginAction: (id, pluginId, name) => ipcRenderer.invoke('ui:plugin-action', String(id), String(pluginId), String(name)),
});
