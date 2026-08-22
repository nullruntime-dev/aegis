import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import { join } from 'path';
import { homedir } from 'os';
import { mkdirSync, existsSync } from 'fs';
import { hashPassword, setMasterPassword } from './encryption.js';

export interface Host {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  password?: string;
  keyId?: string;
  groupId?: string;
  tags: string[];
  lastConnected?: string;
}

export interface SSHKey {
  id: string;
  name: string;
  privateKey: string;
  publicKey: string;
  passphrase?: string;
}

export interface Group {
  id: string;
  name: string;
  parentId?: string;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
  description?: string;
  tags: string[];
}

export interface OllamaSettings {
  baseUrl: string;
  model: string;
  maxContextLines: number;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  defaultPort: number;
  defaultUsername: string;
  ollama: OllamaSettings;
}

export interface Database {
  initialized: boolean;
  passwordHash: string;
  salt: string;
  hosts: Host[];
  keys: SSHKey[];
  groups: Group[];
  snippets: Snippet[];
  settings: AppSettings;
}

const defaultData: Database = {
  initialized: false,
  passwordHash: '',
  salt: '',
  hosts: [],
  keys: [],
  groups: [],
  snippets: [],
  settings: {
    theme: 'dark',
    defaultPort: 22,
    defaultUsername: '',
    ollama: {
      baseUrl: 'http://localhost:11434',
      model: '',
      maxContextLines: 200,
    },
  },
};

let db: Low<Database> | null = null;

function getConfigDir(): string {
  const dir = join(homedir(), '.config', 'aegis');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export async function initStore(): Promise<Low<Database>> {
  const file = join(getConfigDir(), 'data.json');
  const adapter = new JSONFile<Database>(file);
  db = new Low(adapter, defaultData);
  await db.read();
  return db;
}

export function getStore(): Low<Database> {
  if (!db) {
    throw new Error('Store not initialized. Call initStore() first.');
  }
  return db;
}

export async function isFirstRun(): Promise<boolean> {
  const store = getStore();
  return !store.data.initialized;
}

export async function setupMasterPassword(password: string): Promise<void> {
  const store = getStore();
  const salt = setMasterPassword(password);

  store.data.initialized = true;
  store.data.passwordHash = hashPassword(password);
  store.data.salt = salt.toString('hex');
  await store.write();
}

export async function verifyMasterPassword(password: string): Promise<boolean> {
  const store = getStore();
  const hash = hashPassword(password);

  if (hash === store.data.passwordHash) {
    const salt = Buffer.from(store.data.salt, 'hex');
    setMasterPassword(password, salt);
    return true;
  }
  return false;
}
