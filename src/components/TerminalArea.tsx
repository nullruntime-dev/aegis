import { useEffect, useRef } from "react";
import { useSessionsStore, useVaultStore } from "@/stores";
import { terminalManager } from "@/lib/terminal-manager";
import { closeSession, connectToHost, switchToSession } from "@/lib/ssh-session";
import { cn } from "@/lib/utils";

export function TerminalArea() {
  const sessions = useSessionsStore((s) => s.sessions);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Tabs bar */}
      <div className="bg-sidebar border-b border-border/50 flex items-center min-h-[42px] px-2 overflow-x-auto">
        {sessions.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-2 text-muted-foreground text-xs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-3.5 h-3.5">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            <span>Connect to a host to start</span>
          </div>
        ) : (
          sessions.map((s) => (
            <Tab
              key={s.sessionId}
              name={s.hostName}
              active={s.sessionId === activeSessionId}
              disconnected={s.disconnected}
              onClick={() => switchToSession(s.sessionId)}
              onClose={() => closeSession(s.sessionId)}
            />
          ))
        )}
      </div>

      {/* Terminal area */}
      <div className="flex-1 relative overflow-hidden bg-background">
        {sessions.length === 0 ? (
          <WelcomeScreen />
        ) : (
          <div className="absolute inset-0">
            {sessions.map((s) => (
              <TerminalPane key={s.sessionId} sessionId={s.sessionId} active={s.sessionId === activeSessionId} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Tab(props: { name: string; active: boolean; disconnected: boolean; onClick: () => void; onClose: () => void }) {
  return (
    <button
      onClick={props.onClick}
      className={cn(
        "inline-flex items-center gap-2 px-3.5 py-2.5 border-b-2 text-xs font-medium whitespace-nowrap transition relative",
        props.active ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
        props.disconnected && "text-destructive opacity-85",
      )}
    >
      <span>{props.name}</span>
      {props.disconnected && <span className="w-1.5 h-1.5 rounded-full bg-destructive" />}
      <span
        onClick={(e) => {
          e.stopPropagation();
          props.onClose();
        }}
        className="inline-flex items-center justify-center w-[18px] h-[18px] rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-2.5 h-2.5">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </span>
    </button>
  );
}

function TerminalPane({ sessionId, active }: { sessionId: string; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    if (!ref.current || mounted.current) return;
    mounted.current = true;
    // Create the xterm instance in this pane. The terminal manager handles
    // onData, resize observer, and custom key handler.
    terminalManager.create(sessionId, ref.current);
  }, [sessionId]);

  // When this pane becomes active, focus + refit + push a real size.
  useEffect(() => {
    if (active) {
      terminalManager.focus(sessionId);
    }
  }, [active, sessionId]);

  return <div ref={ref} className={cn("terminal-pane", active && "active")} />;
}

// Welcome screen — renders into the terminal area when no sessions are open.
function WelcomeScreen() {
  const hosts = useVaultStore((s) => s.hosts);
  const keys = useVaultStore((s) => s.keys);
  const snippets = useVaultStore((s) => s.snippets);

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto">
      <div className="w-full max-w-[760px] p-8">
        <div className="flex flex-col items-center text-center mb-8">
          <div className="w-16 h-16 mb-3 bg-slate-300 rounded-xl flex items-center justify-center text-black">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="w-8 h-8">
              <rect x="2.5" y="2.5" width="19" height="19" rx="4" />
              <polyline points="8 9 12 12 8 15" />
              <rect x="13.5" y="14" width="5" height="2.5" rx="0.5" fill="currentColor" stroke="none" />
            </svg>
          </div>
          <h1 className="font-mono text-xl font-semibold flex items-center gap-3 mb-2">
            <span>Welcome to aegis</span>
            <span className="text-[10px] uppercase px-2 py-0.5 bg-secondary rounded border border-border text-muted-foreground">v0.2</span>
          </h1>
          <p className="text-muted-foreground text-sm max-w-[480px] leading-relaxed">
            Your zero-knowledge vault for secure shell sessions. Add a connection from the sidebar or pick one of your recent hosts below to begin.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-6">
          <Metric icon={<HostIcon />} label="Hosts" value={hosts.length} trend="Configured connections" />
          <Metric icon={<KeyGlyph />} label="Keys" value={keys.length} trend="Imported SSH keys" />
          <Metric icon={<SnipIcon />} label="Snippets" value={snippets.length} trend="Saved commands" />
        </div>

        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-3 flex items-center justify-between">
            <span>Quick Connect</span>
          </div>
          {hosts.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground text-sm">
              <div className="font-medium mb-1">No connections yet</div>
              <div>Add your first server to get started.</div>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
              {hosts.map((h) => (
                <div
                  key={h.id}
                  onClick={() => void connectToHost(h.id)}
                  className="flex items-center gap-3 p-3.5 bg-secondary/40 border border-border/50 rounded-lg cursor-pointer hover:bg-secondary hover:border-border transition"
                >
                  <div className="w-9 h-9 flex items-center justify-center bg-secondary border border-border rounded text-muted-foreground flex-shrink-0">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                      <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                      <line x1="8" y1="21" x2="16" y2="21" />
                      <line x1="12" y1="17" x2="12" y2="21" />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-semibold truncate">{h.name}</div>
                    <div className="text-[11.5px] text-muted-foreground font-mono truncate">{h.username}@{h.hostname}:{h.port}</div>
                  </div>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 text-muted-foreground">
                    <path d="M5 12h14M12 5l7 7-7 7" />
                  </svg>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ icon, label, value, trend }: { icon: React.ReactNode; label: string; value: number; trend: string }) {
  return (
    <div className="bg-secondary/40 border border-border/50 rounded-lg p-4 flex flex-col gap-1 hover:border-border transition">
      <div className="w-7 h-7 flex items-center justify-center bg-secondary border border-border/50 rounded text-muted-foreground mb-1">
        {icon}
      </div>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
      <div className="text-[11px] text-muted-foreground">{trend}</div>
    </div>
  );
}

const HostIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <line x1="8" y1="21" x2="16" y2="21" />
    <line x1="12" y1="17" x2="12" y2="21" />
  </svg>
);
const KeyGlyph = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </svg>
);
const SnipIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
    <polyline points="16 18 22 12 16 6" />
    <polyline points="8 6 2 12 8 18" />
  </svg>
);