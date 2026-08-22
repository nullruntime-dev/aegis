import { sshConnect, hostsGetAll } from "@/lib/tauri";
import { terminalManager } from "@/lib/terminal-manager";
import { toast, useSessionsStore, useVaultStore } from "@/stores";
import type { SessionInfo } from "@/stores";

export async function connectToHost(hostId: string) {
  const store = useSessionsStore.getState();
  const sessions = store.sessions;

  // If a session for this host already exists, just switch to it.
  const existing = sessions.find((s) => s.hostId === hostId);
  if (existing) {
    switchToSession(existing.sessionId);
    return;
  }

  // Prevent double-click while connecting.
  if (store.connectingHostId === hostId) return;

  const host = useVaultStore.getState().hosts.find((h) => h.id === hostId);
  if (!host) return;

  store.setConnecting(hostId);
  store.setStatus("connecting");

  let sessionId: string | undefined;
  try {
    sessionId = await sshConnect(hostId);
    // The TerminalArea component renders a pane div per session; we register
    // the session here and the pane is created on render. The terminal manager
    // attaches once the pane element exists (handled in TerminalArea effect).
    const info: SessionInfo = {
      sessionId,
      hostId,
      hostName: host.name,
      disconnected: false,
    };
    store.addSession(info);
    store.setActive(sessionId);
    store.setConnecting(null);
    store.setStatus("connected");

    // Refresh hosts so lastConnected updates + recent list reorders.
    const hosts = await hostsGetAll();
    useVaultStore.getState().setHosts(hosts);
  } catch (err) {
    store.setConnecting(null);
    store.setStatus("error");
    toast({ title: "Connection failed", description: String(err), variant: "error" });
  }
}

export function switchToSession(sessionId: string) {
  const store = useSessionsStore.getState();
  const session = store.sessions.find((s) => s.sessionId === sessionId);

  // If disconnected, prompt to reconnect.
  if (session?.disconnected) {
    const host = useVaultStore.getState().hosts.find((h) => h.id === session.hostId);
    const hostName = host?.name ?? "this host";
    if (confirm(`Connection to ${hostName} was lost. Reconnect?`)) {
      closeSession(sessionId);
      void connectToHost(session.hostId);
    }
    return;
  }

  store.setActive(sessionId);
  // Focus terminal and resync its size. The pane was just made visible, so it
  // now has real dimensions — send a fresh fit + resize to the PTY.
  terminalManager.focus(sessionId);
}

export function closeSession(sessionId: string) {
  terminalManager.dispose(sessionId);
  useSessionsStore.getState().removeSession(sessionId);
  const store = useSessionsStore.getState();
  if (store.sessions.length === 0) {
    store.setStatus("ready");
  }
}