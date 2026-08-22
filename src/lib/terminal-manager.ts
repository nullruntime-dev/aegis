import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { IDisposable } from "@xterm/xterm";
import { sshDisconnect, sshResize, sshWrite } from "@/lib/tauri";
import { captureScrollback, clearScrollback, decodeBase64Utf8 } from "@/lib/markdown";

// The terminal theme from the Electron app (kept identical so existing users
// see the same colors).
const TERMINAL_THEME = {
  background: "#111111",
  foreground: "#e0e0e0",
  cursor: "#a0a0a0",
  cursorAccent: "#111111",
  selection: "rgba(59, 130, 246, 0.3)",
  black: "#242424",
  red: "#e06c75",
  green: "#98c379",
  yellow: "#e5c07b",
  blue: "#61afef",
  magenta: "#c678dd",
  cyan: "#56b6c2",
  white: "#abb2bf",
  brightBlack: "#5c6370",
  brightRed: "#e06c75",
  brightGreen: "#98c379",
  brightYellow: "#e5c07b",
  brightBlue: "#61afef",
  brightMagenta: "#c678dd",
  brightCyan: "#56b6c2",
  brightWhite: "#ffffff",
};

interface ManagedTerminal {
  terminal: Terminal;
  fitAddon: FitAddon;
  pane: HTMLElement;
  resizeObserver: ResizeObserver;
  dataDisposable: IDisposable;
}

class TerminalManager {
  private terminals = new Map<string, ManagedTerminal>();

  create(sessionId: string, pane: HTMLElement): Terminal {
    // Dispose any existing terminal for this session (reconnect case).
    this.dispose(sessionId);

    const terminal = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: "'SF Mono', Monaco, 'Fira Code', 'Courier New', monospace",
      theme: TERMINAL_THEME,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(pane);
    fitAddon.fit();

    // Copy/paste with Ctrl+Shift+C/V (and Cmd+Shift+C/V on macOS). The custom
    // key handler must NEVER throw — exceptions here corrupt xterm's input
    // pipeline and silently kill the ability to type.
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const mod = event.ctrlKey || event.metaKey;
      try {
        if (mod && event.shiftKey && (event.key === "C" || event.key === "c")) {
          event.preventDefault();
          event.stopPropagation();
          const selection = terminal.getSelection();
          if (selection) {
            navigator.clipboard.writeText(selection).catch(() => {});
          }
          return false;
        }
        if (mod && event.shiftKey && (event.key === "V" || event.key === "v")) {
          event.preventDefault();
          event.stopPropagation();
          navigator.clipboard.readText().then(
            (text) => {
              if (!text) return;
              try {
                terminal.paste(text);
              } catch {
                /* ignore */
              }
              // After a paste, send Ctrl+L (form feed) so the receiving TUI
              // redraws cleanly. Small delay so the paste end-marker reaches
              // the PTY first.
              const lineCount = (text.match(/\n/g) || []).length + 1;
              setTimeout(() => {
                try {
                  void sshWrite(sessionId, btoa("\x0c"));
                } catch {
                  /* ignore */
                }
              }, 60);
              if (lineCount >= 2) {
                // Toast is dispatched via the store; keep it fire-and-forget.
                import("@/stores").then(({ toast }) =>
                  toast({
                    title: "Pasted into terminal",
                    description: `${lineCount} line${lineCount === 1 ? "" : "s"}`,
                  }),
                );
              }
            },
            () => {
              import("@/stores").then(({ toast }) =>
                toast({
                  title: "Clipboard read failed",
                  description: "Could not access the clipboard.",
                  variant: "error",
                }),
              );
            },
          );
          return false;
        }
      } catch {
        // never throw into xterm
      }
      return true;
    });

    // Track the onData disposable so we can detach it on close. Without this,
    // closing a tab leaves the closure alive and the next reconnect would
    // keep receiving writes to the OLD sessionId.
    const dataDisposable = terminal.onData((data) => {
      try {
        void sshWrite(sessionId, btoa(data));
      } catch {
        // Main probably tore down the SSH session. Swallow so a single
        // missed keystroke doesn't break the input pipeline.
      }
    });

    // Resize — but ONLY when this pane is actually visible. Inactive panes
    // are `display: none` (zero dimensions) and resizing the PTY to 0×0 is
    // exactly what breaks the remote shell.
    const resizeObserver = new ResizeObserver(() => {
      if (!pane.classList.contains("active")) return;
      try {
        fitAddon.fit();
        const cols = terminal.cols;
        const rows = terminal.rows;
        if (cols > 0 && rows > 0) {
          void sshResize(sessionId, cols, rows);
        }
      } catch {
        /* ignore */
      }
    });
    resizeObserver.observe(pane);

    this.terminals.set(sessionId, {
      terminal,
      fitAddon,
      pane,
      resizeObserver,
      dataDisposable,
    });

    // Send the initial size after layout settles, guarding against zero dims.
    setTimeout(() => {
      if (!pane.classList.contains("active")) return;
      try {
        fitAddon.fit();
        const cols = terminal.cols;
        const rows = terminal.rows;
        if (cols > 0 && rows > 0) {
          void sshResize(sessionId, cols, rows);
        }
        terminal.focus();
      } catch {
        /* noop */
      }
    }, 100);

    return terminal;
  }

  write(sessionId: string, base64: string) {
    const entry = this.terminals.get(sessionId);
    if (!entry) return;
    const text = decodeBase64Utf8(base64);
    entry.terminal.write(text);
    captureScrollback(sessionId, text);
  }

  // Called when the backend emits ssh:closed. The session is already gone on
  // the wire; we just leave the terminal mounted so the user can read the last
  // output. The React layer marks the tab as disconnected.
  handleClosed(_sessionId: string) {
    // No-op: the sessions store sets the disconnected flag; the tab shows a
    // reconnect prompt on click.
  }

  focus(sessionId: string) {
    const entry = this.terminals.get(sessionId);
    if (!entry) return;
    try {
      entry.terminal.focus();
      entry.fitAddon.fit();
      const cols = entry.terminal.cols;
      const rows = entry.terminal.rows;
      if (cols > 0 && rows > 0) {
        void sshResize(sessionId, cols, rows);
      }
    } catch {
      /* never break the UI over a resize error */
    }
  }

  dispose(sessionId: string) {
    const entry = this.terminals.get(sessionId);
    if (!entry) return;
    // Disconnect the SSH channel first so the server sees a clean close.
    try {
      void sshDisconnect(sessionId);
    } catch {
      /* noop */
    }
    // Tear down xterm resources in a safe order. Wrap each in try/catch so one
    // failure doesn't leave a half-disposed terminal that could still
    // intercept input.
    try {
      entry.resizeObserver.disconnect();
    } catch {
      /* noop */
    }
    try {
      entry.dataDisposable.dispose();
    } catch {
      /* noop */
    }
    try {
      entry.terminal.dispose();
    } catch {
      /* noop */
    }
    clearScrollback(sessionId);
    this.terminals.delete(sessionId);
  }

  disposeAll() {
    for (const id of Array.from(this.terminals.keys())) {
      this.dispose(id);
    }
    clearScrollback();
  }
}

export const terminalManager = new TerminalManager();