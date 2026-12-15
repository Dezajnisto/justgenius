const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

function subscribe(channel, cb) {
  const fn = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

contextBridge.exposeInMainWorld('jg', {
  info: () => invoke('app:info'),

  providers: () => invoke('providers:list'),
  saveProvider: (id, patch) => invoke('providers:save', id, patch),
  testProvider: (id) => invoke('providers:test', id),

  plusvibeCatalog: (force) => invoke('catalog:plusvibe', force),
  bratuhaTools: (force) => invoke('bratuha:tools', force),
  bratuhaSchema: (slug, force) => invoke('bratuha:schema', slug, force),

  chatProviders: (force) => invoke('chat:providers', force),
  chats: () => invoke('chat:list'),
  chatGet: (id) => invoke('chat:get', id),
  chatCreate: () => invoke('chat:create'),
  chatDelete: (id) => invoke('chat:delete', id),
  chatRename: (id, title) => invoke('chat:rename', id, title),
  chatSend: (payload) => invoke('chat:send', payload),
  chatAbort: (messageId) => invoke('chat:abort', messageId),

  generatePlusvibe: (payload) => invoke('media:plusvibe', payload),
  generateBratuha: (payload) => invoke('media:bratuha', payload),

  jobs: (opts) => invoke('jobs:list', opts),
  job: (id) => invoke('jobs:get', id),
  jobDelete: (id) => invoke('jobs:delete', id),
  jobRetry: (id) => invoke('jobs:retry', id),

  assetReveal: (id) => invoke('assets:reveal', id),
  assetSave: (id) => invoke('assets:save', id),

  onJobUpdate: (cb) => subscribe('job:update', cb),
  onChatDelta: (cb) => subscribe('chat:delta', cb),
  onChatDone: (cb) => subscribe('chat:done', cb),
});
