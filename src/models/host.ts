import { nanoid } from 'nanoid';
import { getStore, Host } from '../config/store.js';
import { encrypt, decrypt, isMasterKeySet } from '../config/encryption.js';

export async function createHost(data: Omit<Host, 'id' | 'tags'> & { tags?: string[] }): Promise<Host> {
  const store = getStore();

  const host: Host = {
    id: nanoid(),
    name: data.name,
    hostname: data.hostname,
    port: data.port || 22,
    username: data.username,
    authType: data.authType,
    tags: data.tags || [],
  };

  if (data.password && isMasterKeySet()) {
    host.password = encrypt(data.password);
  }

  if (data.keyId) {
    host.keyId = data.keyId;
  }

  if (data.groupId) {
    host.groupId = data.groupId;
  }

  store.data.hosts.push(host);
  await store.write();
  return host;
}

export async function updateHost(id: string, updates: Partial<Omit<Host, 'id'>>): Promise<Host | null> {
  const store = getStore();
  const index = store.data.hosts.findIndex((h) => h.id === id);

  if (index === -1) return null;

  const host = store.data.hosts[index];

  if (updates.password && isMasterKeySet()) {
    updates.password = encrypt(updates.password);
  }

  Object.assign(host, updates);
  await store.write();
  return host;
}

export async function deleteHost(id: string): Promise<boolean> {
  const store = getStore();
  const index = store.data.hosts.findIndex((h) => h.id === id);

  if (index === -1) return false;

  store.data.hosts.splice(index, 1);
  await store.write();
  return true;
}

export function getHost(id: string): Host | undefined {
  const store = getStore();
  return store.data.hosts.find((h) => h.id === id);
}

export function getAllHosts(): Host[] {
  const store = getStore();
  return store.data.hosts;
}

export function getHostsByGroup(groupId: string | undefined): Host[] {
  const store = getStore();
  return store.data.hosts.filter((h) => h.groupId === groupId);
}

export function getHostPassword(host: Host): string | undefined {
  if (!host.password || !isMasterKeySet()) return undefined;
  return decrypt(host.password);
}

export async function updateLastConnected(id: string): Promise<void> {
  const store = getStore();
  const host = store.data.hosts.find((h) => h.id === id);
  if (host) {
    host.lastConnected = new Date().toISOString();
    await store.write();
  }
}

export function searchHosts(query: string): Host[] {
  const store = getStore();
  const lower = query.toLowerCase();
  return store.data.hosts.filter(
    (h) =>
      h.name.toLowerCase().includes(lower) ||
      h.hostname.toLowerCase().includes(lower) ||
      h.tags.some((t) => t.toLowerCase().includes(lower))
  );
}
