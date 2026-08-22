import { useEffect, useState } from "react";
import { keysDelete, keysGetAll, keysImport, keysListSystem, keysSelectFile } from "@/lib/tauri";
import { loadData } from "@/lib/actions";
import { toast } from "@/stores";
import type { KeyMeta } from "@/types";

interface KeysModalProps {
  onClose: () => void;
}

export function KeysModal({ onClose }: KeysModalProps) {
  const [keys, setKeys] = useState<KeyMeta[]>([]);

  const refresh = async () => {
    const list = await keysGetAll();
    setKeys(list);
    await loadData();
  };

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  const importSystem = async () => {
    const systemKeys = await keysListSystem();
    if (systemKeys.length === 0) {
      toast({ title: "No keys found", description: "No keys found in ~/.ssh", variant: "warning" });
      return;
    }
    let selectedPath: string | undefined;
    if (systemKeys.length === 1) {
      selectedPath = systemKeys[0];
    } else {
      const keyNames = systemKeys.map((p) => p.split("/").pop()).join("\n");
      const choice = prompt(`Available keys:\n${keyNames}\n\nEnter key name to import:`, systemKeys[0].split("/").pop());
      if (!choice) return;
      selectedPath = systemKeys.find((p) => p.endsWith("/" + choice));
      if (!selectedPath) {
        toast({ title: "Key not found", description: "That key was not found in the list", variant: "error" });
        return;
      }
    }
    const name = selectedPath.split("/").pop()!;
    try {
      await keysImport(name, selectedPath);
      await refresh();
      toast({ title: "Key imported", description: `${name} is ready to use`, variant: "success" });
    } catch (err) {
      toast({ title: "Error importing key", description: String(err), variant: "error" });
    }
  };

  const importFromFile = async () => {
    const path = await keysSelectFile();
    if (!path) return;
    const name = prompt("Enter a name for this key:", path.split("/").pop());
    if (!name) return;
    const passphrase = prompt("Enter passphrase (leave empty if none):");
    try {
      await keysImport(name, path, passphrase || undefined);
      await refresh();
      toast({ title: "Key imported", description: `${name} is ready to use`, variant: "success" });
    } catch (err) {
      toast({ title: "Error importing key", description: String(err), variant: "error" });
    }
  };

  const del = async (id: string) => {
    if (!confirm("Delete this key?")) return;
    await keysDelete(id);
    await refresh();
  };

  return (
    <ModalOverlay onClose={onClose}>
      <div className="bg-sidebar border border-border rounded-lg w-full max-w-[540px] max-h-[88vh] flex flex-col shadow-lg">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
          <h2 className="text-sm font-semibold flex items-center gap-2.5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4 text-accent">
              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
            </svg>
            <span>SSH Keys</span>
          </h2>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">
          {keys.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground text-sm">
              <div className="w-9 h-9 mx-auto mb-2.5 flex items-center justify-center bg-secondary border border-border/50 rounded-md text-muted-foreground/50">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                  <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                </svg>
              </div>
              <div className="font-medium mb-0.5">No keys imported</div>
              <div>Add your first SSH key to get started</div>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 mb-4">
              {keys.map((k) => (
                <div key={k.id} className="flex items-center justify-between px-3 py-2.5 bg-secondary border border-border/50 rounded-md hover:bg-secondary/80 transition">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-[30px] h-[30px] flex items-center justify-center bg-accent/10 border border-accent/20 rounded text-accent flex-shrink-0">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                        <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate">{k.name}</div>
                      <div className="text-[11px] text-muted-foreground font-mono truncate">{k.hasPassphrase ? "Encrypted with passphrase" : "No passphrase"}</div>
                    </div>
                  </div>
                  <button onClick={() => void del(k.id)} title="Delete" className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <button onClick={() => void importSystem()} className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2 bg-secondary border border-border rounded text-[13px] hover:bg-secondary/80 transition">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              Import from ~/.ssh
            </button>
            <button onClick={() => void importFromFile()} className="brand-gradient flex items-center justify-center gap-2 px-3.5 py-2 rounded text-[13px] font-semibold text-black hover:shadow-lg transition">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Add Key
            </button>
          </div>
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