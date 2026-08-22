import { useEffect, useState } from "react";
import { snippetsCreate, snippetsDelete, snippetsGetAll } from "@/lib/tauri";
import { loadData } from "@/lib/actions";
import { toast, useSessionsStore } from "@/stores";
import { sshWrite } from "@/lib/tauri";
import type { Snippet } from "@/types";

interface SnippetsModalProps {
  onClose: () => void;
}

export function SnippetsModal({ onClose }: SnippetsModalProps) {
  const [snippets, setSnippets] = useState<Snippet[]>([]);

  const refresh = async () => {
    const list = await snippetsGetAll();
    setSnippets(list);
    await loadData();
  };

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  const add = async () => {
    const name = prompt("Snippet name:");
    if (!name) return;
    const command = prompt("Command:");
    if (!command) return;
    await snippetsCreate({ name, command, tags: [] });
    await refresh();
  };

  const del = async (id: string) => {
    if (!confirm("Delete this snippet?")) return;
    await snippetsDelete(id);
    await refresh();
  };

  const execute = (snippet: Snippet) => {
    const activeId = useSessionsStore.getState().activeSessionId;
    if (!activeId) {
      toast({ title: "No active session", description: "Connect to a host first to execute snippets", variant: "warning" });
      return;
    }
    void sshWrite(activeId, btoa(snippet.command + "\n"));
    onClose();
  };

  return (
    <ModalOverlay onClose={onClose}>
      <div className="bg-sidebar border border-border rounded-lg w-full max-w-[540px] max-h-[88vh] flex flex-col shadow-lg">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
          <h2 className="text-sm font-semibold flex items-center gap-2.5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4 text-accent">
              <polyline points="16 18 22 12 16 6" />
              <polyline points="8 6 2 12 8 18" />
            </svg>
            <span>Command Snippets</span>
          </h2>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">
          {snippets.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground text-sm">
              <div className="w-9 h-9 mx-auto mb-2.5 flex items-center justify-center bg-secondary border border-border/50 rounded-md text-muted-foreground/50">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
              </div>
              <div className="font-medium mb-0.5">No snippets yet</div>
              <div>Save frequently-used commands for quick execution</div>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 mb-4">
              {snippets.map((s) => (
                <div key={s.id} className="flex items-center justify-between px-3 py-2.5 bg-secondary border border-border/50 rounded-md hover:bg-secondary/80 transition gap-2.5">
                  <div className="flex-1 cursor-pointer min-w-0" onClick={() => execute(s)}>
                    <div className="text-[13px] font-medium truncate">{s.name}</div>
                    <div className="text-[11.5px] text-muted-foreground font-mono truncate">{s.command}</div>
                  </div>
                  <button onClick={() => void del(s.id)} title="Delete" className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}
          <button onClick={() => void add()} className="brand-gradient flex items-center justify-center gap-2 px-3.5 py-2 rounded text-[13px] font-semibold text-black hover:shadow-lg transition w-full">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add Snippet
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}

function ModalOverlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}