import { app, BrowserWindow, ipcMain, dialog, Menu } from 'electron';
import { writeFileSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { initStore, isFirstRun, setupMasterPassword, verifyMasterPassword, getStore, OllamaSettings } from '../config/store.js';
import { clearMasterKey } from '../config/encryption.js';
import {
  getAllHosts,
  getHost,
  createHost,
  updateHost,
  deleteHost,
  getHostPassword,
  updateLastConnected,
} from '../models/host.js';
import {
  getAllKeys,
  createKey,
  deleteKey,
  importKeyFromFile,
  listSystemKeys,
  getKey,
  getDecryptedKey,
} from '../models/key.js';
import {
  getAllGroups,
  createGroup,
  updateGroup,
  deleteGroup,
} from '../models/group.js';
import {
  getAllSnippets,
  createSnippet,
  updateSnippet,
  deleteSnippet,
} from '../models/snippet.js';
import { Client } from 'ssh2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let isUnlocked = false;

// Track active SSH connections
const sshConnections = new Map<string, { client: Client; stream: any }>();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f0f1a',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 15, y: 15 },
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(join(__dirname, '../renderer/index.html'));

  // Only open DevTools in development mode
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    // Close all SSH connections
    sshConnections.forEach(({ client, stream }) => {
      if (stream) stream.close();
      client.end();
    });
    sshConnections.clear();
  });
}

app.whenReady().then(async () => {
  // No application menu: this is a focused single-purpose tool, and the
  // OS-level View/Edit bar (or window menubar on Windows/Linux) just
  // duplicates functionality that's already wired into the renderer
  // (Cmd+L for lock, Cmd+Shift+V for paste, Cmd+C/V for copy/paste
  // handled by xterm.js). Removing the menu keeps the chrome clean
  // and gives the window the full vertical height.
  Menu.setApplicationMenu(null);

  await initStore();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Handlers

// Auth
ipcMain.handle('auth:isFirstRun', async () => {
  return await isFirstRun();
});

ipcMain.handle('auth:setup', async (_, password: string) => {
  await setupMasterPassword(password);
  isUnlocked = true;
  return true;
});

ipcMain.handle('auth:unlock', async (_, password: string) => {
  const valid = await verifyMasterPassword(password);
  if (valid) isUnlocked = true;
  return valid;
});

ipcMain.handle('auth:isUnlocked', () => isUnlocked);

ipcMain.handle('auth:lock', () => {
  // Tear down any active SSH sessions so they don't outlive the unlock state.
  sshConnections.forEach(({ client, stream }) => {
    if (stream) stream.close();
    client.end();
  });
  sshConnections.clear();

  // Abort any in-flight Ollama streams so they don't keep pushing chunks
  // to a renderer that's about to be torn down.
  ollamaInflight.forEach((ctrl) => ctrl.abort());
  ollamaInflight.clear();

  clearMasterKey();
  isUnlocked = false;
  mainWindow?.webContents.send('vault:locked');
  return true;
});

// Vault: export a sanitized backup (no passwords, passphrases, or private keys).
ipcMain.handle('vault:export', async () => {
  if (!isUnlocked) throw new Error('Vault is locked');

  const store = getStore();
  const data = store.data;

  const sanitizeHost = (h: any) => ({
    id: h.id,
    name: h.name,
    hostname: h.hostname,
    port: h.port,
    username: h.username,
    authType: h.authType,
    keyId: h.keyId,
    groupId: h.groupId,
    tags: h.tags,
    lastConnected: h.lastConnected,
    // password intentionally omitted
  });

  const sanitizeKey = (k: any) => ({
    id: k.id,
    name: k.name,
    publicKey: k.publicKey,
    hasPassphrase: !!k.passphrase,
    // privateKey + passphrase intentionally omitted
  });

  const payload = {
    format: 'aegis-ssh-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    hosts: data.hosts.map(sanitizeHost),
    keys: data.keys.map(sanitizeKey),
    groups: data.groups,
    snippets: data.snippets,
    settings: data.settings,
  };

  const result = await dialog.showSaveDialog({
    title: 'Export aegis vault',
    defaultPath: `aegis-ssh-backup-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8');

  return {
    canceled: false,
    path: result.filePath,
    counts: {
      hosts: payload.hosts.length,
      keys: payload.keys.length,
      groups: payload.groups.length,
      snippets: payload.snippets.length,
    },
  };
});

// Vault: import from a sanitized backup file. Skip entries whose ID already exists.
ipcMain.handle('vault:import', async () => {
  if (!isUnlocked) throw new Error('Vault is locked');

  const result = await dialog.showOpenDialog({
    title: 'Import aegis vault',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }, { name: 'All Files', extensions: ['*'] }],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const filePath = result.filePaths[0];
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (err: any) {
    throw new Error(`Failed to read file: ${err.message}`);
  }

  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch (err: any) {
    throw new Error(`Invalid JSON: ${err.message}`);
  }

  if (!payload || payload.format !== 'aegis-ssh-backup') {
    throw new Error('Not an Aegis SSH backup file');
  }

  const store = getStore();

  const existingHostIds = new Set(store.data.hosts.map((h) => h.id));
  const existingKeyIds = new Set(store.data.keys.map((k) => k.id));
  const existingGroupIds = new Set(store.data.groups.map((g) => g.id));
  const existingSnippetIds = new Set(store.data.snippets.map((s) => s.id));

  const added = { hosts: 0, keys: 0, groups: 0, snippets: 0 };
  const skipped = { hosts: 0, keys: 0, groups: 0, snippets: 0 };

  // Hosts: strip any password field (sanity check — exports shouldn't carry them).
  for (const h of payload.hosts || []) {
    if (!h?.id || existingHostIds.has(h.id)) { skipped.hosts++; continue; }
    store.data.hosts.push({
      id: h.id,
      name: h.name,
      hostname: h.hostname,
      port: h.port ?? 22,
      username: h.username,
      authType: h.authType,
      keyId: h.keyId,
      groupId: h.groupId,
      tags: h.tags || [],
      lastConnected: h.lastConnected,
    });
    added.hosts++;
  }

  // Keys: only publicKey + name (and a hasPassphrase flag). privateKey/passphrase dropped.
  for (const k of payload.keys || []) {
    if (!k?.id || existingKeyIds.has(k.id)) { skipped.keys++; continue; }
    store.data.keys.push({
      id: k.id,
      name: k.name,
      privateKey: '',
      publicKey: k.publicKey || '',
    });
    added.keys++;
  }

  for (const g of payload.groups || []) {
    if (!g?.id || existingGroupIds.has(g.id)) { skipped.groups++; continue; }
    store.data.groups.push({ id: g.id, name: g.name, parentId: g.parentId });
    added.groups++;
  }

  for (const s of payload.snippets || []) {
    if (!s?.id || existingSnippetIds.has(s.id)) { skipped.snippets++; continue; }
    store.data.snippets.push({
      id: s.id,
      name: s.name,
      command: s.command,
      description: s.description,
      tags: s.tags || [],
    });
    added.snippets++;
  }

  await store.write();

  return { canceled: false, added, skipped, path: filePath };
});

// Hosts
ipcMain.handle('hosts:getAll', () => getAllHosts());
ipcMain.handle('hosts:get', (_, id: string) => getHost(id));
ipcMain.handle('hosts:create', async (_, data) => createHost(data));
ipcMain.handle('hosts:update', async (_, id: string, data) => updateHost(id, data));
ipcMain.handle('hosts:delete', async (_, id: string) => deleteHost(id));

// Keys
ipcMain.handle('keys:getAll', () => {
  return getAllKeys().map(k => ({ id: k.id, name: k.name, hasPassphrase: !!k.passphrase }));
});
ipcMain.handle('keys:create', async (_, data) => createKey(data));
ipcMain.handle('keys:delete', async (_, id: string) => deleteKey(id));
ipcMain.handle('keys:import', async (_, name: string, path: string, passphrase?: string) => {
  return importKeyFromFile(name, path, passphrase);
});
ipcMain.handle('keys:listSystem', () => listSystemKeys());
ipcMain.handle('keys:selectFile', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'All Files', extensions: ['*'] }],
  });
  return result.filePaths.length > 0 ? result.filePaths[0] : null;
});

// Groups
ipcMain.handle('groups:getAll', () => getAllGroups());
ipcMain.handle('groups:create', async (_, name: string, parentId?: string) => createGroup(name, parentId));
ipcMain.handle('groups:update', async (_, id: string, data) => updateGroup(id, data));
ipcMain.handle('groups:delete', async (_, id: string) => deleteGroup(id));

// Snippets
ipcMain.handle('snippets:getAll', () => getAllSnippets());
ipcMain.handle('snippets:create', async (_, data) => createSnippet(data));
ipcMain.handle('snippets:update', async (_, id: string, data) => updateSnippet(id, data));
ipcMain.handle('snippets:delete', async (_, id: string) => deleteSnippet(id));

// Test SSH Connection (before saving)
ipcMain.handle('ssh:test', async (_, config: { hostname: string; port: number; username: string; authType: string; password?: string; keyId?: string }) => {
  const client = new Client();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.end();
      reject(new Error('Connection timeout'));
    }, 10000);

    client.on('ready', () => {
      clearTimeout(timeout);
      client.end();
      resolve({ success: true });
    });

    client.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    const sshConfig: any = {
      host: config.hostname,
      port: config.port,
      username: config.username,
      readyTimeout: 10000,
    };

    if (config.authType === 'password' && config.password) {
      sshConfig.password = config.password;
    } else if (config.authType === 'key' && config.keyId) {
      const key = getKey(config.keyId);
      if (key) {
        const decrypted = getDecryptedKey(key);
        sshConfig.privateKey = decrypted.privateKey;
        if (decrypted.passphrase) {
          sshConfig.passphrase = decrypted.passphrase;
        }
      }
    }

    client.connect(sshConfig);
  });
});

// SSH Connection
ipcMain.handle('ssh:connect', async (_event, hostId: string) => {
  const host = getHost(hostId);
  if (!host) throw new Error('Host not found');

  const sessionId = `${hostId}-${Date.now()}`;
  const client = new Client();

  return new Promise((resolve, reject) => {
    client.on('ready', () => {
      client.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, stream) => {
        if (err) {
          reject(err);
          return;
        }

        sshConnections.set(sessionId, { client, stream });
        updateLastConnected(hostId);

        stream.on('data', (data: Buffer) => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ssh:data', sessionId, data.toString('base64'));
            }
          } catch (e) { /* noop — window or webContents went away */ }
        });

        stream.stderr.on('data', (data: Buffer) => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ssh:data', sessionId, data.toString('base64'));
            }
          } catch (e) { /* noop */ }
        });

        stream.on('close', () => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ssh:closed', sessionId);
            }
          } catch (e) { /* noop */ }
          sshConnections.delete(sessionId);
          client.end();
        });

        resolve(sessionId);
      });
    });

    client.on('error', (err) => {
      reject(err);
    });

    const config: any = {
      host: host.hostname,
      port: host.port,
      username: host.username,
      readyTimeout: 10000,
    };

    if (host.authType === 'password') {
      config.password = getHostPassword(host);
    } else if (host.authType === 'key' && host.keyId) {
      const key = getKey(host.keyId);
      if (key) {
        const decrypted = getDecryptedKey(key);
        config.privateKey = decrypted.privateKey;
        if (decrypted.passphrase) {
          config.passphrase = decrypted.passphrase;
        }
      }
    }

    client.connect(config);
  });
});

ipcMain.handle('ssh:write', (_, sessionId: string, data: string) => {
  const conn = sshConnections.get(sessionId);
  if (!conn?.stream) return; // session may have just been torn down — silently drop
  try {
    conn.stream.write(Buffer.from(data, 'base64'));
  } catch (err) {
    // Stream closed between the existence check and the write; drop.
  }
});

ipcMain.handle('ssh:resize', (_, sessionId: string, cols: number, rows: number) => {
  const conn = sshConnections.get(sessionId);
  if (!conn?.stream) return;

  // Defensive: never resize to 0x0. Many programs (including shells that
  // buffer input line-by-line) stop reading from a 0-row TTY, which
  // manifests as a "dead" terminal where keystrokes are never echoed.
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) {
    return;
  }

  // Cap to something sane; values larger than this are almost certainly a
  // bad measurement (e.g. right after open before layout).
  const safeCols = Math.min(Math.max(1, Math.floor(cols)), 500);
  const safeRows = Math.min(Math.max(1, Math.floor(rows)), 200);
  conn.stream.setWindow(safeRows, safeCols, 480, 640);
});

ipcMain.handle('ssh:disconnect', (_, sessionId: string) => {
  const conn = sshConnections.get(sessionId);
  if (conn) {
    if (conn.stream) conn.stream.close();
    conn.client.end();
    sshConnections.delete(sessionId);
  }
});

// ============================================================================
// Ollama: local LLM chat
// ============================================================================

function ollamaSettings(): OllamaSettings {
  const store = getStore();
  // The default in store.ts is always present, but be defensive in case a
  // pre-existing vault file predates the ollama settings key.
  if (!store.data.settings.ollama) {
    store.data.settings.ollama = {
      baseUrl: 'http://localhost:11434',
      model: '',
      maxContextLines: 200,
    };
  }
  return store.data.settings.ollama;
}

function normalizeBaseUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '');
}

ipcMain.handle('ollama:settings:get', () => ollamaSettings());

ipcMain.handle('ollama:settings:set', async (_, partial: Partial<OllamaSettings>) => {
  if (!isUnlocked) throw new Error('Vault is locked');
  const store = getStore();
  const current = ollamaSettings();
  if (typeof partial.baseUrl === 'string' && partial.baseUrl.trim()) {
    current.baseUrl = normalizeBaseUrl(partial.baseUrl);
  }
  if (typeof partial.model === 'string') {
    current.model = partial.model.trim();
  }
  if (typeof partial.maxContextLines === 'number' && Number.isFinite(partial.maxContextLines)) {
    current.maxContextLines = Math.max(20, Math.min(2000, Math.floor(partial.maxContextLines)));
  }
  await store.write();
  return current;
});

ipcMain.handle('ollama:listModels', async () => {
  const { baseUrl } = ollamaSettings();
  const url = `${normalizeBaseUrl(baseUrl)}/api/tags`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`Ollama responded ${res.status} ${res.statusText}`);
    }
    const data: any = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    return models
      .map((m: any) => ({ name: String(m.name || ''), size: m.size || 0, modified_at: m.modified_at || null }))
      .filter((m: any) => m.name);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`Ollama did not respond at ${url} within 5s. Is it running?`);
    }
    throw new Error(`Could not reach Ollama at ${url}: ${err.message || err}`);
  } finally {
    clearTimeout(timer);
  }
});

// Active Ollama chat requests, keyed by requestId. The renderer's
// AbortController.signal is NOT carried over IPC (it gets serialized to a
// plain object and loses its prototype methods), so we keep a fresh
// AbortController here and expose a separate ollama:abort handler.
const ollamaInflight = new Map<string, AbortController>();

// Streaming chat. Posts to /api/chat and forwards NDJSON lines to the renderer
// via the supplied requestId. The renderer subscribes to 'ollama:chunk' events.
ipcMain.handle('ollama:chat', async (event, payload: {
  requestId: string;
  model?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}) => {
  if (!isUnlocked) throw new Error('Vault is locked');
  if (!payload?.requestId) throw new Error('Missing requestId');

  const { baseUrl, model: defaultModel } = ollamaSettings();
  const model = (payload.model || defaultModel || '').trim();
  if (!model) throw new Error('No Ollama model selected. Open chat settings to pick one.');

  const url = `${normalizeBaseUrl(baseUrl)}/api/chat`;
  const sender = event.sender;

  const ctrl = new AbortController();
  ollamaInflight.set(payload.requestId, ctrl);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: payload.messages, stream: true }),
      signal: ctrl.signal,
    });
  } catch (err: any) {
    ollamaInflight.delete(payload.requestId);
    if (err?.name === 'AbortError') throw new Error('Request was cancelled');
    throw new Error(`Could not reach Ollama at ${url}: ${err.message || err}`);
  }

  if (!res.ok || !res.body) {
    ollamaInflight.delete(payload.requestId);
    const text = await res.text().catch(() => '');
    throw new Error(`Ollama error ${res.status}: ${text || res.statusText}`);
  }

  // Stream NDJSON
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          const chunk = obj?.message?.content ?? '';
          if (chunk) {
            try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk, done: !!obj.done }); } catch (e) { /* noop */ }
          }
          if (obj?.done) {
            try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk: '', done: true }); } catch (e) { /* noop */ }
            return;
          }
          if (obj?.error) {
            try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk: '', done: true, error: String(obj.error) }); } catch (e) { /* noop */ }
            throw new Error(String(obj.error));
          }
        } catch (parseErr: any) {
          // Malformed line; skip.
        }
      }
    }
    // EOF
    try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk: '', done: true }); } catch (e) { /* noop */ }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk: '', done: true, cancelled: true }); } catch (e) { /* noop */ }
      return;
    }
    try { sender.send('ollama:chunk', { requestId: payload.requestId, chunk: '', done: true, error: err.message || String(err) }); } catch (e) { /* noop */ }
    throw err;
  } finally {
    ollamaInflight.delete(payload.requestId);
    try { reader.releaseLock(); } catch (e) { /* noop */ }
  }
});

ipcMain.handle('ollama:abort', async (_, requestId: string) => {
  if (!requestId) return false;
  const ctrl = ollamaInflight.get(requestId);
  if (!ctrl) return false;
  ctrl.abort();
  return true;
});
