export interface Host {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authType: "password" | "key";
  password?: string;
  keyId?: string;
  groupId?: string;
  tags: string[];
  lastConnected?: string;
}

export interface SshKey {
  id: string;
  name: string;
  privateKey: string;
  publicKey: string;
  passphrase?: string;
}

export interface KeyMeta {
  id: string;
  name: string;
  hasPassphrase: boolean;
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

export interface OllamaModel {
  name: string;
  size: number;
  modified_at: string | null;
}

export interface OllamaMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface VaultExportResult {
  canceled: boolean;
  path?: string;
  counts?: { hosts: number; keys: number; groups: number; snippets: number };
}

export interface VaultImportResult {
  canceled: boolean;
  added?: { hosts: number; keys: number; groups: number; snippets: number };
  skipped?: { hosts: number; keys: number; groups: number; snippets: number };
  path?: string;
}

export type ConnectionStatus = "ready" | "connecting" | "connected" | "disconnected" | "error";

export interface Toast {
  id: number;
  title: string;
  description?: string;
  variant: "default" | "success" | "error" | "warning" | "info";
}

export interface SshDataEvent {
  sessionId: string;
  data: string;
}

export interface SshClosedEvent {
  sessionId: string;
}

export interface OllamaChunkEvent {
  requestId: string;
  chunk: string;
  done: boolean;
  error?: string;
  cancelled?: boolean;
} 