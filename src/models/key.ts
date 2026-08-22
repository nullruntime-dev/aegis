import { nanoid } from 'nanoid';
import { getStore, SSHKey } from '../config/store.js';
import { encrypt, decrypt, isMasterKeySet } from '../config/encryption.js';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

export async function createKey(data: Omit<SSHKey, 'id'>): Promise<SSHKey> {
  const store = getStore();

  const key: SSHKey = {
    id: nanoid(),
    name: data.name,
    privateKey: isMasterKeySet() ? encrypt(data.privateKey) : data.privateKey,
    publicKey: data.publicKey,
  };

  if (data.passphrase && isMasterKeySet()) {
    key.passphrase = encrypt(data.passphrase);
  }

  store.data.keys.push(key);
  await store.write();
  return key;
}

export async function importKeyFromFile(name: string, privatePath: string, passphrase?: string): Promise<SSHKey> {
  const privateKey = readFileSync(privatePath, 'utf8');

  let publicKey = '';
  const publicPath = privatePath + '.pub';
  if (existsSync(publicPath)) {
    publicKey = readFileSync(publicPath, 'utf8');
  }

  return createKey({
    name,
    privateKey,
    publicKey,
    passphrase,
  });
}

export async function updateKey(id: string, updates: Partial<Omit<SSHKey, 'id'>>): Promise<SSHKey | null> {
  const store = getStore();
  const index = store.data.keys.findIndex((k) => k.id === id);

  if (index === -1) return null;

  const key = store.data.keys[index];

  if (updates.privateKey && isMasterKeySet()) {
    updates.privateKey = encrypt(updates.privateKey);
  }
  if (updates.passphrase && isMasterKeySet()) {
    updates.passphrase = encrypt(updates.passphrase);
  }

  Object.assign(key, updates);
  await store.write();
  return key;
}

export async function deleteKey(id: string): Promise<boolean> {
  const store = getStore();
  const index = store.data.keys.findIndex((k) => k.id === id);

  if (index === -1) return false;

  store.data.keys.splice(index, 1);
  await store.write();
  return true;
}

export function getKey(id: string): SSHKey | undefined {
  const store = getStore();
  return store.data.keys.find((k) => k.id === id);
}

export function getAllKeys(): SSHKey[] {
  const store = getStore();
  return store.data.keys;
}

export function getDecryptedKey(key: SSHKey): { privateKey: string; passphrase?: string } {
  if (!isMasterKeySet()) {
    throw new Error('Master key not set');
  }

  return {
    privateKey: decrypt(key.privateKey),
    passphrase: key.passphrase ? decrypt(key.passphrase) : undefined,
  };
}

export function listSystemKeys(): string[] {
  const sshDir = join(homedir(), '.ssh');
  if (!existsSync(sshDir)) return [];

  const commonKeys = ['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa'];
  return commonKeys
    .map((name) => join(sshDir, name))
    .filter((path) => existsSync(path));
}
