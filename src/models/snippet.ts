import { nanoid } from 'nanoid';
import { getStore, Snippet, Host } from '../config/store.js';

export type { Snippet } from '../config/store.js';

export async function createSnippet(data: Omit<Snippet, 'id'>): Promise<Snippet> {
  const store = getStore();

  const snippet: Snippet = {
    id: nanoid(),
    name: data.name,
    command: data.command,
    description: data.description,
    tags: data.tags || [],
  };

  store.data.snippets.push(snippet);
  await store.write();
  return snippet;
}

export async function updateSnippet(id: string, updates: Partial<Omit<Snippet, 'id'>>): Promise<Snippet | null> {
  const store = getStore();
  const index = store.data.snippets.findIndex((s) => s.id === id);

  if (index === -1) return null;

  Object.assign(store.data.snippets[index], updates);
  await store.write();
  return store.data.snippets[index];
}

export async function deleteSnippet(id: string): Promise<boolean> {
  const store = getStore();
  const index = store.data.snippets.findIndex((s) => s.id === id);

  if (index === -1) return false;

  store.data.snippets.splice(index, 1);
  await store.write();
  return true;
}

export function getSnippet(id: string): Snippet | undefined {
  const store = getStore();
  return store.data.snippets.find((s) => s.id === id);
}

export function getAllSnippets(): Snippet[] {
  const store = getStore();
  return store.data.snippets;
}

export function searchSnippets(query: string): Snippet[] {
  const store = getStore();
  const lower = query.toLowerCase();
  return store.data.snippets.filter(
    (s) =>
      s.name.toLowerCase().includes(lower) ||
      s.command.toLowerCase().includes(lower) ||
      s.tags.some((t) => t.toLowerCase().includes(lower))
  );
}

export function interpolateSnippet(snippet: Snippet, host: Host): string {
  let cmd = snippet.command;

  const vars: Record<string, string> = {
    host: host.hostname,
    hostname: host.hostname,
    user: host.username,
    username: host.username,
    port: String(host.port),
    name: host.name,
  };

  for (const [key, value] of Object.entries(vars)) {
    cmd = cmd.replace(new RegExp(`\\$\\{${key}\\}`, 'gi'), value);
  }

  return cmd;
}
