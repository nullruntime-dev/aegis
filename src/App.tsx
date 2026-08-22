import { useEffect, useState } from "react";
import { LockScreen } from "@/components/LockScreen";
import { Sidebar } from "@/components/Sidebar";
import { TerminalArea } from "@/components/TerminalArea";
import { ChatPanel } from "@/components/ChatPanel";
import { Toaster } from "@/components/Toaster";
import { HostModal } from "@/components/HostModal";
import { KeysModal } from "@/components/KeysModal";
import { SnippetsModal } from "@/components/SnippetsModal";
import { useAuthStore, useVaultStore } from "@/stores";
import { useBackendEvents } from "@/hooks/useBackendEvents";
import { loadData, lockVault } from "@/lib/actions";
import { authIsFirstRun } from "@/lib/tauri";

export default function App() {
  const unlocked = useAuthStore((s) => s.unlocked);
  const setUnlocked = useAuthStore((s) => s.setUnlocked);
  const setFirstRun = useAuthStore((s) => s.setFirstRun);
  const clearVault = useVaultStore((s) => s.clear);
  useBackendEvents();
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [editingHostId, setEditingHostId] = useState<string | null>(null);
  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const [snippetsModalOpen, setSnippetsModalOpen] = useState(false);

  // On first unlock (or first-run setup completion), load the vault data.
  useEffect(() => {
    if (unlocked) {
      void loadData();
    } else {
      clearVault();
    }
  }, [unlocked, clearVault]);

  // Determine first-run status on mount (before unlock screen renders).
  useEffect(() => {
    void authIsFirstRun().then((first) => setFirstRun(first));
  }, [setFirstRun]);

  // Global keyboard shortcuts (renderer-side, not Electron accelerators).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ctrl/Cmd+L: lock the vault (skip when typing in an input/textarea).
      if ((e.ctrlKey || e.metaKey) && (e.key === "l" || e.key === "L")) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase() ?? "";
        if (tag !== "input" && tag !== "textarea" && !(e.target as HTMLElement)?.isContentEditable) {
          e.preventDefault();
          void lockVault();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!unlocked) {
    return (
      <>
        <LockScreen
          onUnlocked={() => setUnlocked(true)}
        />
        <Toaster />
      </>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <Sidebar
        onAddHost={() => {
          setEditingHostId(null);
          setHostModalOpen(true);
        }}
        onEditHost={(id) => {
          setEditingHostId(id);
          setHostModalOpen(true);
        }}
        onOpenKeys={() => setKeysModalOpen(true)}
        onOpenSnippets={() => setSnippetsModalOpen(true)}
      />
      <main className="flex-1 flex flex-col min-w-0 relative">
        <TerminalArea />
      </main>
      <ChatPanel />
      <Toaster />

      {hostModalOpen && (
        <HostModal
          hostId={editingHostId}
          onClose={() => setHostModalOpen(false)}
        />
      )}
      {keysModalOpen && (
        <KeysModal onClose={() => setKeysModalOpen(false)} />
      )}
      {snippetsModalOpen && (
        <SnippetsModal onClose={() => setSnippetsModalOpen(false)} />
      )}
    </div>
  );
}