const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Auth
  isFirstRun: () => ipcRenderer.invoke('auth:isFirstRun'),
  setup: (password) => ipcRenderer.invoke('auth:setup', password),
  unlock: (password) => ipcRenderer.invoke('auth:unlock', password),
  isUnlocked: () => ipcRenderer.invoke('auth:isUnlocked'),
  lock: () => ipcRenderer.invoke('auth:lock'),

  // Vault
  exportVault: () => ipcRenderer.invoke('vault:export'),
  importVault: () => ipcRenderer.invoke('vault:import'),
  onLocked: (callback) => {
    ipcRenderer.on('vault:locked', () => callback());
  },

  // Ollama
  ollamaGetSettings: () => ipcRenderer.invoke('ollama:settings:get'),
  ollamaSetSettings: (partial) => ipcRenderer.invoke('ollama:settings:set', partial),
  ollamaListModels: () => ipcRenderer.invoke('ollama:listModels'),
  ollamaChat: (payload) => ipcRenderer.invoke('ollama:chat', payload),
  ollamaAbort: (requestId) => ipcRenderer.invoke('ollama:abort', requestId),
  onOllamaChunk: (callback) => {
    ipcRenderer.on('ollama:chunk', (_, data) => callback(data));
  },

  // Hosts
  getHosts: () => ipcRenderer.invoke('hosts:getAll'),
  getHost: (id) => ipcRenderer.invoke('hosts:get', id),
  createHost: (data) => ipcRenderer.invoke('hosts:create', data),
  updateHost: (id, data) => ipcRenderer.invoke('hosts:update', id, data),
  deleteHost: (id) => ipcRenderer.invoke('hosts:delete', id),

  // Keys
  getKeys: () => ipcRenderer.invoke('keys:getAll'),
  createKey: (data) => ipcRenderer.invoke('keys:create', data),
  deleteKey: (id) => ipcRenderer.invoke('keys:delete', id),
  importKey: (name, path, passphrase) => ipcRenderer.invoke('keys:import', name, path, passphrase),
  listSystemKeys: () => ipcRenderer.invoke('keys:listSystem'),
  selectKeyFile: () => ipcRenderer.invoke('keys:selectFile'),

  // Groups
  getGroups: () => ipcRenderer.invoke('groups:getAll'),
  createGroup: (name, parentId) => ipcRenderer.invoke('groups:create', name, parentId),
  updateGroup: (id, data) => ipcRenderer.invoke('groups:update', id, data),
  deleteGroup: (id) => ipcRenderer.invoke('groups:delete', id),

  // Snippets
  getSnippets: () => ipcRenderer.invoke('snippets:getAll'),
  createSnippet: (data) => ipcRenderer.invoke('snippets:create', data),
  updateSnippet: (id, data) => ipcRenderer.invoke('snippets:update', id, data),
  deleteSnippet: (id) => ipcRenderer.invoke('snippets:delete', id),

  // SSH
  testConnection: (config) => ipcRenderer.invoke('ssh:test', config),
  connect: (hostId) => ipcRenderer.invoke('ssh:connect', hostId),
  write: (sessionId, data) => ipcRenderer.invoke('ssh:write', sessionId, data),
  resize: (sessionId, cols, rows) => ipcRenderer.invoke('ssh:resize', sessionId, cols, rows),
  disconnect: (sessionId) => ipcRenderer.invoke('ssh:disconnect', sessionId),

  // SSH events
  onData: (callback) => {
    ipcRenderer.on('ssh:data', (_, sessionId, data) => callback(sessionId, data));
  },
  onClosed: (callback) => {
    ipcRenderer.on('ssh:closed', (_, sessionId) => callback(sessionId));
  },
});
