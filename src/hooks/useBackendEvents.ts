import { useEffect } from "react";
import { onOllamaChunk, onSshClosed, onSshData, onVaultLocked } from "@/lib/tauri";
import { useAuthStore, useSessionsStore, useToastStore } from "@/stores";
import { terminalManager } from "@/lib/terminal-manager";

// Subscribe to all backend-emitted events in a single hook mounted once.
// We register exactly one set of listeners at module load and never tear
// them down — they are cheap and the app lives for the whole process. This
// sidesteps the React StrictMode double-invoke race where cleanup runs
// before the async `listen()` unlisten promise resolves, which otherwise
// leaves a duplicate listener that doubles every ssh:data write.
let active = false;
let teardown: Array<() => void> = [];

function register() {
  const handlers: Array<Promise<() => void>> = [
    onVaultLocked(() => {
      terminalManager.disposeAll();
      useSessionsStore.getState().clear();
      useAuthStore.getState().setUnlocked(false);
      useToastStore.getState().push({ title: "Vault locked", variant: "info" });
    }),
    onSshData((e) => {
      terminalManager.write(e.sessionId, e.data);
    }),
    onSshClosed((e) => {
      useSessionsStore.getState().setDisconnected(e.sessionId);
      terminalManager.handleClosed(e.sessionId);
    }),
    onOllamaChunk((e) => {
      if (activeChunkCb) activeChunkCb(e);
    }),
  ];
  for (const p of handlers) {
    p.then((fn) => {
      // If a teardown happened before this listener resolved, immediately
      // unlisten so we never accumulate duplicates.
      if (!active) {
        fn();
      } else {
        teardown.push(fn);
      }
    });
  }
}

export function useBackendEvents() {
  useEffect(() => {
    if (!active) {
      active = true;
      register();
    }
    // No cleanup: the listeners live for the process lifetime. This is
    // intentional — React StrictMode in dev mounts effects twice and the
    // async listen() promises can't be reliably torn down before they
    // resolve, which caused duplicate ssh:data listeners (echo-doubling).
  }, []);
}

// --- Ollama chunk fan-out (chat panel subscribes here) ---
//
// Single-slot subscription: there's only ever one ChatPanel mounted, so a
// single callback reference is enough. Using a Set here lets StrictMode's
// double-mount in dev accumulate two entries (one add + one remove races
// with the async listen() resolve), which doubles every chunk. A single
// slot makes the duplication impossible.
type ChunkCb = (e: import("@/types").OllamaChunkEvent) => void;
let activeChunkCb: ChunkCb | null = null;

export function subscribeOllamaChunks(cb: ChunkCb): () => void {
  activeChunkCb = cb;
  return () => {
    if (activeChunkCb === cb) activeChunkCb = null;
  };
}