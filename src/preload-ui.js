// Bridge between the app's own UI page and the main process. Game panels never get this.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mosaic', {
  onState: (callback) => ipcRenderer.on('ui:state', (_event, state) => callback(state)),
  add: () => ipcRenderer.invoke('ui:add'),
  rename: (id, label) => ipcRenderer.invoke('ui:rename', String(id), String(label)),
  setUrl: (id, url) => ipcRenderer.invoke('ui:set-url', String(id), String(url)),
  remove: (id) => ipcRenderer.invoke('ui:remove', String(id)),
  setTab: (tab) => ipcRenderer.invoke('ui:set-tab', String(tab)),
  toggleEnlarge: (id) => ipcRenderer.invoke('ui:toggle-enlarge', String(id)),
  reload: (id) => ipcRenderer.invoke('ui:reload', String(id)),
  onPlugins: (callback) => ipcRenderer.on('ui:plugins', (_event, plugins) => callback(plugins)),
  setPluginActive: (id, pluginId, active) => ipcRenderer.invoke('ui:plugin-active', String(id), String(pluginId), Boolean(active)),
  setPluginEnabled: (pluginId, enabled) => ipcRenderer.invoke('ui:plugin-enabled', String(pluginId), Boolean(enabled)),
  setPluginOpen: (id, pluginId, open) => ipcRenderer.invoke('ui:plugin-open', String(id), String(pluginId), Boolean(open)),
  pluginAction: (id, pluginId, name) => ipcRenderer.invoke('ui:plugin-action', String(id), String(pluginId), String(name)),
});
