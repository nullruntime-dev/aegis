import { useEffect, useRef, useState } from "react";
import { hostsCreate, hostsUpdate, keysGetAll, sshTest } from "@/lib/tauri";
import { loadData } from "@/lib/actions";
import { toast } from "@/stores";
import type { KeyMeta } from "@/types";

interface HostModalProps {
  hostId: string | null;
  onClose: () => void;
}

export function HostModal({ hostId, onClose }: HostModalProps) {
  const [keys, setKeys] = useState<KeyMeta[]>([]);
  const [name, setName] = useState("");
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState(22);
  const [username, setUsername] = useState("");
  const [authType, setAuthType] = useState<"password" | "key">("password");
  const [password, setPassword] = useState("");
  const [keyId, setKeyId] = useState("");
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void keysGetAll().then(setKeys).catch(() => {});
    if (hostId) {
      // Edit mode: load the host via the store.
      import("@/stores").then(({ useVaultStore }) => {
        const host = useVaultStore.getState().hosts.find((h) => h.id === hostId);
        if (host) {
          setName(host.name);
          setHostname(host.hostname);
          setPort(host.port);
          setUsername(host.username);
          setAuthType(host.authType);
          setKeyId(host.keyId ?? "");
        }
      });
    } else {
      setName("");
      setHostname("");
      setPort(22);
      setUsername("");
      setAuthType("password");
      setPassword("");
      setKeyId("");
    }
    setTimeout(() => nameRef.current?.focus(), 100);
  }, [hostId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const data = {
      name,
      hostname,
      port,
      username,
      authType,
      password: authType === "password" ? password : undefined,
      keyId: authType === "key" ? keyId : undefined,
    };
    try {
      // Test connection for new hosts or when credentials changed.
      const needsTest = !hostId || (authType === "password" && password) || (authType === "key" && keyId);
      if (needsTest) {
        await sshTest({
          hostname,
          port,
          username,
          authType,
          password: authType === "password" ? password : undefined,
          keyId: authType === "key" ? keyId : undefined,
        });
      }
      if (hostId) {
        await hostsUpdate(hostId, data as never);
      } else {
        await hostsCreate(data as never);
      }
      onClose();
      await loadData();
    } catch (err) {
      toast({ title: "Connection failed", description: String(err), variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalOverlay onClose={onClose}>
      <div className="bg-sidebar border border-border rounded-lg w-full max-w-[420px] max-h-[88vh] flex flex-col shadow-lg">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
          <h2 className="text-sm font-semibold flex items-center gap-2.5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4 text-accent">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            <span>{hostId ? "Edit Connection" : "Add Connection"}</span>
          </h2>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto flex-1">
          <div className="mb-3.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Display Name</label>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="My Server" required className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent" />
          </div>
          <div className="grid grid-cols-[1fr_110px] gap-3 mb-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Host / IP Address</label>
              <input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="192.168.1.1" required className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Port</label>
              <input type="number" value={port} onChange={(e) => setPort(parseInt(e.target.value, 10) || 22)} min={1} max={65535} className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent" />
            </div>
          </div>
          <div className="mb-3.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Username</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="root" required className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent" />
          </div>
          <div className="mb-3.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Authentication</label>
            <div className="flex gap-2 bg-background border border-border rounded p-1">
              <label className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium text-muted-foreground cursor-pointer has-[:checked]:bg-secondary has-[:checked]:text-foreground transition">
                <input type="radio" name="authType" value="password" checked={authType === "password"} onChange={() => setAuthType("password")} className="hidden" />
                <span>Password</span>
              </label>
              <label className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium text-muted-foreground cursor-pointer has-[:checked]:bg-secondary has-[:checked]:text-foreground transition">
                <input type="radio" name="authType" value="key" checked={authType === "key"} onChange={() => setAuthType("key")} className="hidden" />
                <span>SSH Key</span>
              </label>
            </div>
          </div>
          {authType === "password" && (
            <div className="mb-3.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Password</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={hostId ? "Enter new password (leave blank to keep)" : "Enter password"} className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent" />
            </div>
          )}
          {authType === "key" && (
            <div className="mb-3.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">SSH Key</label>
              <select value={keyId} onChange={(e) => setKeyId(e.target.value)} className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] text-foreground outline-none focus:border-accent" style={{ colorScheme: "dark" }}>
                <option value="" className="bg-background text-foreground">Select a key...</option>
                {keys.map((k) => (
                  <option key={k.id} value={k.id} className="bg-background text-foreground">{k.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2.5 mt-5 pt-4 -mx-5 -mb-5 px-5 py-4 border-t border-border/50 bg-secondary/30">
            <button type="button" onClick={onClose} className="px-3.5 py-2 bg-secondary border border-border rounded text-[13px] hover:bg-secondary/80 transition">Cancel</button>
            <button type="submit" disabled={saving} className="brand-gradient px-3.5 py-2 rounded text-[13px] font-semibold text-black hover:shadow-lg disabled:opacity-50 flex items-center gap-2 transition">
              {saving && <span className="spinner" />}
              {saving ? "Testing..." : "Save Connection"}
            </button>
          </div>
        </form>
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