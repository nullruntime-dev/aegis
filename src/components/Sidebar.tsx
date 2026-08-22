import { useEffect, useRef, useState } from "react";
import { useSessionsStore, useVaultStore } from "@/stores";
import { exportVault, importVault, lockVault } from "@/lib/actions";
import { cn } from "@/lib/utils";
import type { Host } from "@/types";

interface SidebarProps {
  onAddHost: () => void;
  onEditHost: (id: string) => void;
  onOpenKeys: () => void;
  onOpenSnippets: () => void;
}

export function Sidebar({ onAddHost, onEditHost, onOpenKeys, onOpenSnippets }: SidebarProps) {
  const hosts = useVaultStore((s) => s.hosts);
  const sessions = useSessionsStore((s) => s.sessions);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const connectingHostId = useSessionsStore((s) => s.connectingHostId);
  const [query, setQuery] = useState("");
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; hostId: string } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  // Close vault menu on outside click.
  useEffect(() => {
    if (!vaultMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node) && btnRef.current && !btnRef.current.contains(e.target as Node)) {
        setVaultMenuOpen(false);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [vaultMenuOpen]);

  // Close context menu on outside click / escape.
  useEffect(() => {
    if (!contextMenu) return;
    const onClick = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const q = query.toLowerCase();
  const filtered = hosts.filter((h) => hostMatches(h, q));
  const recent = hosts
    .filter((h) => h.lastConnected)
    .sort((a, b) => new Date(b.lastConnected!).getTime() - new Date(a.lastConnected!).getTime())
    .slice(0, 5)
    .filter((h) => hostMatches(h, q));

  const status = useSessionsStore((s) => s.connectionStatus);

  return (
    <aside className="w-[248px] bg-sidebar border-r border-border flex flex-col relative">
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-border/50">
        <div className="flex items-center gap-2">
          <span className="font-mono font-semibold text-sm">aegis</span>
          <span className="font-mono text-muted-foreground/60 text-sm">/</span>
          <span className="font-mono text-muted-foreground text-sm">sh</span>
        </div>
      </div>

      {/* Search */}
      <div className="px-3 py-2">
        <div className="relative">
          <input
            type="text"
            placeholder="Search hosts…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full pl-7 pr-6 py-1.5 bg-background border border-border/50 rounded-md text-xs outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
            autoComplete="off"
            spellCheck={false}
          />
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground/60 pointer-events-none">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          {query.length > 0 && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center text-muted-foreground hover:text-foreground"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Recent */}
      {recent.length > 0 && (
        <div className="px-2 pb-1 max-h-[168px] overflow-y-auto">
          <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Recent</div>
          {recent.map((h) => (
            <HostRecentItem key={h.id} host={h} />
          ))}
        </div>
      )}

      {/* Connections */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
          <span>Connections</span>
          <button onClick={onAddHost} title="Add Host" className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {hosts.length === 0 ? (
            <EmptyState title="No hosts" subtitle="Click + to add one" />
          ) : filtered.length === 0 ? (
            <EmptyState title="No matches" subtitle={`No hosts match “${query}”`} />
          ) : (
            filtered.map((h) => (
              <HostItem
                key={h.id}
                host={h}
                active={isHostActive(h, sessions, activeSessionId)}
                connected={isHostConnected(h, sessions)}
                disconnected={isHostDisconnected(h, sessions)}
                connecting={connectingHostId === h.id}
                onConnect={() => connectHost(h.id)}
                onSelect={() => selectHost(h.id, sessions)}
                onContext={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, hostId: h.id });
                }}
              />
            ))
          )}
        </div>
      </div>

      {/* Quick Actions */}
      <div className="px-2 py-1 grid grid-cols-2 gap-1">
        <QuickAction icon={<KeyIcon />} label="SSH Keys" onClick={onOpenKeys} />
        <QuickAction icon={<SnippetIcon />} label="Snippets" onClick={onOpenSnippets} />
      </div>

      {/* Footer */}
      <div className="px-3 py-3 border-t border-border/50 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={cn("w-1.5 h-1.5 rounded-full", statusDotClass(status))} />
          <span>{statusLabel(status)}</span>
        </div>
        <button
          ref={btnRef}
          onClick={(e) => {
            e.stopPropagation();
            setVaultMenuOpen((v) => !v);
          }}
          title="Vault actions"
          className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
            <circle cx="12" cy="5" r="1.5" fill="currentColor" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" />
            <circle cx="12" cy="19" r="1.5" fill="currentColor" />
          </svg>
        </button>
      </div>

      {/* Vault menu */}
      {vaultMenuOpen && (
        <div
          ref={menuRef}
          className="fixed w-[220px] bg-sidebar border border-border rounded-md p-1 z-[200] shadow-lg"
          style={{ right: 8, bottom: 56 }}
        >
          <VaultMenuItem
            onClick={() => {
              setVaultMenuOpen(false);
              void exportVault();
            }}
            icon={<ExportIcon />}
            label="Export vault"
            hint="no secrets"
          />
          <VaultMenuItem
            onClick={() => {
              setVaultMenuOpen(false);
              void importVault();
            }}
            icon={<ImportIcon />}
            label="Import vault"
          />
          <hr className="border-border/50 my-1" />
          <VaultMenuItem
            onClick={() => {
              setVaultMenuOpen(false);
              void lockVault();
            }}
            icon={<LockIcon />}
            label="Lock vault"
            hint="L"
            danger
          />
        </div>
      )}

      {/* Context menu */}
      {contextMenu && (
        <div
          className="fixed bg-sidebar border border-border rounded-md p-1 min-w-[160px] z-[200] shadow-lg"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <ContextMenuItem
            onClick={() => {
              onEditHost(contextMenu.hostId);
              setContextMenu(null);
            }}
            icon={<EditIcon />}
            label="Edit"
          />
          <ContextMenuItem
            onClick={async () => {
              const host = hosts.find((h) => h.id === contextMenu.hostId);
              setContextMenu(null);
              if (!host) return;
              const { hostsCreate } = await import("@/lib/tauri");
              await hostsCreate({ ...host, name: host.name + " (copy)", id: undefined as never });
              const { loadData } = await import("@/lib/actions");
              await loadData();
            }}
            icon={<DuplicateIcon />}
            label="Duplicate"
          />
          <hr className="border-border/50 my-1" />
          <ContextMenuItem
            danger
            onClick={async () => {
              const host = hosts.find((h) => h.id === contextMenu.hostId);
              setContextMenu(null);
              if (!host) return;
              if (!confirm(`Delete "${host.name}"?`)) return;
              const { hostsDelete } = await import("@/lib/tauri");
              await hostsDelete(contextMenu.hostId);
              const { loadData } = await import("@/lib/actions");
              await loadData();
            }}
            icon={<TrashIcon />}
            label="Delete"
          />
        </div>
      )}
    </aside>
  );
}

// Connect/select helpers — defined in a shared actions module to avoid
// circular deps. These inline versions dispatch into the sessions store and
// the terminal manager via the TerminalArea component.
async function connectHost(hostId: string) {
  const { connectToHost } = await import("@/lib/ssh-session");
  void connectToHost(hostId);
}
async function selectHost(hostId: string, sessions: import("@/stores").SessionInfo[]) {
  // Clicking the row (or the icon) should connect a fresh host, or switch
  // to the existing session if one is already open — matching the
  // Electron app's behavior.
  const entry = sessions.find((s) => s.hostId === hostId);
  if (entry) {
    const { switchToSession } = await import("@/lib/ssh-session");
    switchToSession(entry.sessionId);
  } else {
    const { connectToHost } = await import("@/lib/ssh-session");
    void connectToHost(hostId);
  }
}

function isHostActive(host: Host, sessions: import("@/stores").SessionInfo[], activeId: string | null) {
  const entry = sessions.find((s) => s.hostId === host.id);
  return !!entry && !entry.disconnected && entry.sessionId === activeId;
}
function isHostConnected(host: Host, sessions: import("@/stores").SessionInfo[]) {
  const entry = sessions.find((s) => s.hostId === host.id);
  return !!entry && !entry.disconnected;
}
function isHostDisconnected(host: Host, sessions: import("@/stores").SessionInfo[]) {
  const entry = sessions.find((s) => s.hostId === host.id);
  return !!entry?.disconnected;
}

function hostMatches(host: Host, q: string) {
  if (!q) return true;
  return (
    (host.name || "").toLowerCase().includes(q) ||
    (host.hostname || "").toLowerCase().includes(q) ||
    (host.username || "").toLowerCase().includes(q) ||
    (host.tags || []).some((t) => t.toLowerCase().includes(q))
  );
}

function statusDotClass(s: string) {
  if (s === "connected") return "bg-success shadow-[0_0_6px_hsl(var(--success))]";
  if (s === "connecting") return "bg-warning shadow-[0_0_6px_hsl(var(--warning))]";
  if (s === "error") return "bg-destructive";
  return "bg-muted-foreground";
}
function statusLabel(s: string) {
  if (s === "connected") return "Connected";
  if (s === "connecting") return "Connecting…";
  if (s === "error") return "Error";
  if (s === "disconnected") return "Disconnected";
  return "Ready";
}

function HostRecentItem({ host }: { host: Host }) {
  return (
    <div
      className="flex items-center gap-2 px-2.5 py-1 rounded cursor-pointer hover:bg-secondary transition"
      onClick={() => void connectHost(host.id)}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3 text-muted-foreground/50">
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
      <span className="text-xs text-muted-foreground truncate flex-1">{host.name}</span>
    </div>
  );
}

function HostItem(props: {
  host: Host;
  active: boolean;
  connected: boolean;
  disconnected: boolean;
  connecting: boolean;
  onConnect: () => void;
  onSelect: () => void;
  onContext: (e: React.MouseEvent) => void;
}) {
  const { host, active, connected, disconnected, connecting, onConnect, onSelect, onContext } = props;
  return (
    <div
      onClick={onSelect}
      onContextMenu={onContext}
      className={cn(
        "flex items-center gap-2.5 px-2.5 py-2 rounded-md cursor-pointer transition relative border border-transparent mb-[3px]",
        active ? "bg-secondary border-border" : "hover:bg-secondary/60 hover:border-border/50",
        connected && "bg-success/10 border-success/20",
        disconnected && "bg-destructive/10 border-destructive/20",
        connecting && "opacity-70 pointer-events-none",
      )}
    >
      <div className={cn(
        "w-[30px] h-[30px] flex items-center justify-center bg-secondary border border-border/50 rounded text-muted-foreground flex-shrink-0",
        active && "bg-secondary border-border text-accent",
        connected && "bg-success/15 border-success/30 text-success",
        disconnected && "bg-destructive/15 border-destructive/30 text-destructive",
      )}>
        {connecting ? (
          <span className="spinner" />
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
          </svg>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-medium truncate">{host.name}</div>
        <div className="text-[11px] text-muted-foreground font-mono truncate">{host.username}@{host.hostname}</div>
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onConnect();
        }}
        disabled={connecting}
        title={disconnected ? "Reconnect" : connected ? "Open Session" : "Connect"}
        className={cn(
          "w-[26px] h-[26px] flex items-center justify-center bg-secondary border border-border/50 rounded text-muted-foreground flex-shrink-0 opacity-0 group-hover:opacity-100 transition hover:bg-accent hover:text-black",
          connected && "bg-success border-success text-white opacity-100",
        )}
      >
        {connected ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        )}
      </button>
    </div>
  );
}

function QuickAction({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-2 px-2.5 py-1.5 border border-border/50 rounded-md text-muted-foreground text-xs hover:bg-secondary hover:text-foreground transition text-left"
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function VaultMenuItem({ icon, label, hint, onClick, danger }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "grid grid-cols-[16px_1fr_auto] items-center gap-2.5 w-full px-2.5 py-2 rounded text-left text-[12.5px] hover:bg-secondary transition",
        danger ? "text-destructive hover:bg-destructive/10" : "text-foreground",
      )}
    >
      <span className={cn("w-3.5 h-3.5", danger ? "text-destructive" : "text-muted-foreground")}>{icon}</span>
      <span>{label}</span>
      {hint && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 bg-secondary rounded border border-border/50 text-muted-foreground">{hint}</span>}
    </button>
  );
}

function ContextMenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 w-full px-2.5 py-1.5 rounded text-left text-[12.5px] hover:bg-secondary transition",
        danger ? "text-destructive hover:bg-destructive/10" : "text-foreground",
      )}
    >
      <span className="w-3.5 h-3.5">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function EmptyState({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="text-center py-6 text-muted-foreground text-xs">
      <div className="w-9 h-9 mx-auto mb-2.5 flex items-center justify-center bg-secondary border border-border/50 rounded-md text-muted-foreground/50">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </div>
      <div className="font-medium text-muted-foreground mb-0.5">{title}</div>
      <div>{subtitle}</div>
    </div>
  );
}

// --- Icons ---
const KeyIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </svg>
);
const SnippetIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
    <polyline points="16 18 22 12 16 6" />
    <polyline points="8 6 2 12 8 18" />
  </svg>
);
const ExportIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);
const ImportIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);
const LockIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);
const EditIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
);
const DuplicateIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);