import { useEffect, useRef, useState } from "react";
import { authIsFirstRun, authSetup, authUnlock } from "@/lib/tauri";
import { useAuthStore } from "@/stores";

interface LockScreenProps {
  onUnlocked: () => void;
}

export function LockScreen({ onUnlocked }: LockScreenProps) {
  const isFirstRun = useAuthStore((s) => s.isFirstRun);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Refresh first-run status in case it was stale.
    void authIsFirstRun().then((first) => {
      useAuthStore.getState().setFirstRun(first);
    });
    setTimeout(() => passwordRef.current?.focus(), 50);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const first = await authIsFirstRun();
    if (first) {
      if (password !== confirm) {
        setError("Passwords do not match");
        return;
      }
      if (password.length < 12) {
        setError("Password must be at least 12 characters");
        return;
      }
      try {
        await authSetup(password);
        onUnlocked();
      } catch (err) {
        setError(String(err));
      }
    } else {
      try {
        const ok = await authUnlock(password);
        if (!ok) {
          setError("Invalid password");
          setPassword("");
          return;
        }
        onUnlocked();
      } catch (err) {
        setError(String(err));
      }
    }
  };

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-background z-50">
      <div className="w-full max-w-[360px] px-8 text-center relative">
        <div className="flex flex-col items-center gap-4 mb-8">
          <div className="w-16 h-16 flex items-center justify-center rounded-lg border border-border bg-secondary text-muted-foreground">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-7 h-7">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              <circle cx="12" cy="16" r="1.2" fill="currentColor" />
              <line x1="12" y1="17" x2="12" y2="19" />
            </svg>
          </div>
          <div className="flex items-center gap-2 text-lg">
            <span className="font-mono font-semibold">aegis</span>
            <span className="font-mono text-muted-foreground">/</span>
            <span className="font-mono text-muted-foreground">sh</span>
          </div>
        </div>

        <h1 className="text-lg font-semibold mb-1">Vault Locked</h1>
        <p className="text-muted-foreground text-[13px] mb-6">
          {isFirstRun ? "Create a master password to secure your connections" : "Enter your master password"}
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <input
            ref={passwordRef}
            type="password"
            placeholder="Master Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-secondary/40 border border-border rounded-md text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
            autoFocus
          />
          {isFirstRun && (
            <input
              type="password"
              placeholder="Confirm Password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-secondary/40 border border-border rounded-md text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
          )}
          <button
            type="submit"
            className="bg-orange-300 w-full py-2.5 rounded-md text-sm font-semibold text-black flex items-center justify-center gap-2 hover:shadow-lg transition-all"
          >
            {isFirstRun ? "Create Password" : "Unlock"}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="w-4 h-4">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>
        </form>

        {error && (
          <p className="text-destructive text-xs mt-2 flex items-center justify-center gap-1.5">
            <span>⚠</span>
            {error}
          </p>
        )}

        <div className="mt-6 text-[11px] uppercase tracking-wide text-muted-foreground/60">
          End-to-end encrypted · Zero-knowledge vault
        </div>
      </div>
    </div>
  );
}