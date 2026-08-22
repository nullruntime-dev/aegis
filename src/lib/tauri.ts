import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Group,
  Host,
  KeyMeta,
  OllamaChunkEvent,
  OllamaMessage,
  OllamaModel,
  OllamaSettings,
  Snippet,
  SshClosedEvent,
  SshDataEvent,
  VaultExportResult,
  VaultImportResult,
} from "@/types";

// ---- Auth ----
export async function authIsFirstRun(): Promise<boolean> {
  return invoke<boolean>("auth_is_first_run");
}
export async function authSetup(password: string): Promise<void> {
  await invoke("auth_setup", { password });
}
export async function authUnlock(password: string): Promise<boolean> {
  return invoke<boolean>("auth_unlock", { password });
}
export async function authIsUnlocked(): Promise<boolean> {
  return invoke<boolean>("auth_is_unlocked");
}
export async function authLock(): Promise<void> {
  await invoke("auth_lock");
}

// ---- Vault ----
export async function vaultExport(): Promise<VaultExportResult> {
  return invoke<VaultExportResult>("vault_export");
}
export async function vaultImport(): Promise<VaultImportResult> {
  return invoke<VaultImportResult>("vault_import");
}

// ---- Hosts ----
export async function hostsGetAll(): Promise<Host[]> {
  return invoke<Host[]>("hosts_get_all");
}
export async function hostsGet(id: string): Promise<Host | null> {
  return invoke<Host | null>("hosts_get", { id });
}
export async function hostsCreate(data: Partial<Host> & { name: string; hostname: string; username: string; authType: string }): Promise<Host> {
  return invoke<Host>("hosts_create", { data });
}
export async function hostsUpdate(id: string, data: Partial<Host> & { name: string; hostname: string; username: string; authType: string }): Promise<Host | null> {
  return invoke<Host | null>("hosts_update", { id, data });
}
export async function hostsDelete(id: string): Promise<boolean> {
  return invoke<boolean>("hosts_delete", { id });
}

// ---- Keys ----
export async function keysGetAll(): Promise<KeyMeta[]> {
  return invoke<KeyMeta[]>("keys_get_all");
}
export async function keysCreate(data: { name: string; privateKey: string; publicKey: string; passphrase?: string }): Promise<KeyMeta> {
  return invoke<KeyMeta>("keys_create", { data });
}
export async function keysDelete(id: string): Promise<boolean> {
  return invoke<boolean>("keys_delete", { id });
}
export async function keysImport(name: string, path: string, passphrase?: string): Promise<KeyMeta> {
  return invoke<KeyMeta>("keys_import", { name, path, passphrase: passphrase ?? null });
}
export async function keysListSystem(): Promise<string[]> {
  return invoke<string[]>("keys_list_system");
}
export async function keysSelectFile(): Promise<string | null> {
  return invoke<string | null>("keys_select_file");
}

// ---- Groups ----
export async function groupsGetAll(): Promise<Group[]> {
  return invoke<Group[]>("groups_get_all");
}
export async function groupsCreate(name: string, parentId?: string): Promise<Group> {
  return invoke<Group>("groups_create", { name, parentId: parentId ?? null });
}
export async function groupsUpdate(id: string, data: Partial<Group>): Promise<Group | null> {
  return invoke<Group | null>("groups_update", { id, data });
}
export async function groupsDelete(id: string): Promise<boolean> {
  return invoke<boolean>("groups_delete", { id });
}

// ---- Snippets ----
export async function snippetsGetAll(): Promise<Snippet[]> {
  return invoke<Snippet[]>("snippets_get_all");
}
export async function snippetsCreate(data: Omit<Snippet, "id">): Promise<Snippet> {
  return invoke<Snippet>("snippets_create", { data });
}
export async function snippetsUpdate(id: string, data: Omit<Snippet, "id">): Promise<Snippet | null> {
  return invoke<Snippet | null>("snippets_update", { id, data });
}
export async function snippetsDelete(id: string): Promise<boolean> {
  return invoke<boolean>("snippets_delete", { id });
}

// ---- SSH ----
export async function sshTest(config: {
  hostname: string;
  port: number;
  username: string;
  authType: string;
  password?: string;
  keyId?: string;
}): Promise<void> {
  await invoke("ssh_test", { config });
}
export async function sshConnect(hostId: string): Promise<string> {
  return invoke<string>("ssh_connect", { hostId });
}
export async function sshWrite(sessionId: string, data: string): Promise<void> {
  await invoke("ssh_write", { sessionId, data });
}
export async function sshResize(sessionId: string, cols: number, rows: number): Promise<void> {
  await invoke("ssh_resize", { sessionId, cols, rows });
}
export async function sshDisconnect(sessionId: string): Promise<void> {
  await invoke("ssh_disconnect", { sessionId });
}

// ---- Ollama ----
export async function ollamaSettingsGet(): Promise<OllamaSettings> {
  return invoke<OllamaSettings>("ollama_settings_get");
}
export async function ollamaSettingsSet(partial: Partial<OllamaSettings>): Promise<OllamaSettings> {
  return invoke<OllamaSettings>("ollama_settings_set", { partial });
}
export async function ollamaListModels(): Promise<OllamaModel[]> {
  return invoke<OllamaModel[]>("ollama_list_models");
}
export async function ollamaListModelsForUrl(baseUrl: string): Promise<OllamaModel[]> {
  return invoke<OllamaModel[]>("ollama_list_models_for_url", { baseUrl });
}
export async function ollamaChat(payload: {
  requestId: string;
  model?: string;
  messages: OllamaMessage[];
}): Promise<void> {
  await invoke("ollama_chat", { payload });
}
export async function ollamaAbort(requestId: string): Promise<boolean> {
  return invoke<boolean>("ollama_abort", { requestId });
}

// ---- Event subscriptions ----
export function onSshData(cb: (e: SshDataEvent) => void): Promise<UnlistenFn> {
  return listen<SshDataEvent>("ssh:data", (event) => cb(event.payload));
}
export function onSshClosed(cb: (e: SshClosedEvent) => void): Promise<UnlistenFn> {
  return listen<SshClosedEvent>("ssh:closed", (event) => cb(event.payload));
}
export function onVaultLocked(cb: () => void): Promise<UnlistenFn> {
  return listen<void>("vault:locked", () => cb());
}
export function onOllamaChunk(cb: (e: OllamaChunkEvent) => void): Promise<UnlistenFn> {
  return listen<OllamaChunkEvent>("ollama:chunk", (event) => cb(event.payload));
}