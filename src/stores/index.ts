import { create } from "zustand";
import type {
  ConnectionStatus,
  Group,
  Host,
  KeyMeta,
  OllamaSettings,
  Snippet,
  Toast,
} from "@/types";

// ---------------------------------------------------------------------------
// Auth store
// ---------------------------------------------------------------------------
interface AuthState {
  isFirstRun: boolean;
  unlocked: boolean;
  setFirstRun: (v: boolean) => void;
  setUnlocked: (v: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  isFirstRun: false,
  unlocked: false,
  setFirstRun: (v) => set({ isFirstRun: v }),
  setUnlocked: (v) => set({ unlocked: v }),
}));

// ---------------------------------------------------------------------------
// Vault store (hosts/keys/groups/snippets + ollama settings)
// ---------------------------------------------------------------------------
interface VaultState {
  hosts: Host[];
  keys: KeyMeta[];
  groups: Group[];
  snippets: Snippet[];
  ollama: OllamaSettings | null;
  setHosts: (h: Host[]) => void;
  setKeys: (k: KeyMeta[]) => void;
  setGroups: (g: Group[]) => void;
  setSnippets: (s: Snippet[]) => void;
  setOllama: (o: OllamaSettings | null) => void;
  clear: () => void;
}

export const useVaultStore = create<VaultState>((set) => ({
  hosts: [],
  keys: [],
  groups: [],
  snippets: [],
  ollama: null,
  setHosts: (h) => set({ hosts: h }),
  setKeys: (k) => set({ keys: k }),
  setGroups: (g) => set({ groups: g }),
  setSnippets: (s) => set({ snippets: s }),
  setOllama: (o) => set({ ollama: o }),
  clear: () => set({ hosts: [], keys: [], groups: [], snippets: [], ollama: null }),
}));

// ---------------------------------------------------------------------------
// Sessions store (active SSH terminal sessions + tabs)
// ---------------------------------------------------------------------------
export interface SessionInfo {
  sessionId: string;
  hostId: string;
  hostName: string;
  disconnected: boolean;
}

interface SessionsState {
  sessions: SessionInfo[];
  activeSessionId: string | null;
  connectingHostId: string | null;
  connectionStatus: ConnectionStatus;
  addSession: (s: SessionInfo) => void;
  removeSession: (id: string) => void;
  setActive: (id: string | null) => void;
  setConnecting: (hostId: string | null) => void;
  setDisconnected: (id: string) => void;
  setStatus: (s: ConnectionStatus) => void;
  clear: () => void;
}

export const useSessionsStore = create<SessionsState>((set) => ({
  sessions: [],
  activeSessionId: null,
  connectingHostId: null,
  connectionStatus: "ready",
  addSession: (s) => set((st) => ({ sessions: [...st.sessions, s] })),
  removeSession: (id) =>
    set((st) => {
      const sessions = st.sessions.filter((s) => s.sessionId !== id);
      const activeSessionId =
        st.activeSessionId === id
          ? sessions.length > 0
            ? sessions[sessions.length - 1].sessionId
            : null
          : st.activeSessionId;
      return { sessions, activeSessionId };
    }),
  setActive: (id) => set({ activeSessionId: id }),
  setConnecting: (hostId) => set({ connectingHostId: hostId }),
  setDisconnected: (id) =>
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.sessionId === id ? { ...s, disconnected: true } : s,
      ),
    })),
  setStatus: (s) => set({ connectionStatus: s }),
  clear: () =>
    set({
      sessions: [],
      activeSessionId: null,
      connectingHostId: null,
      connectionStatus: "ready",
    }),
}));

// ---------------------------------------------------------------------------
// Toast store
// ---------------------------------------------------------------------------
let toastId = 1;
interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (t) => {
    const id = toastId++;
    set((st) => ({ toasts: [...st.toasts, { ...t, id }] }));
    setTimeout(() => {
      set((st) => ({ toasts: st.toasts.filter((x) => x.id !== id) }));
    }, 4000);
  },
  dismiss: (id) => set((st) => ({ toasts: st.toasts.filter((x) => x.id !== id) })),
}));

export function toast(t: { title: string; description?: string; variant?: Toast["variant"] }) {
  useToastStore.getState().push({ variant: "info", ...t });
}