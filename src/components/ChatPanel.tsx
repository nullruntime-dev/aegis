import { useEffect, useRef, useState } from "react";
import { ollamaAbort, ollamaChat, ollamaListModels, ollamaListModelsForUrl, ollamaSettingsGet, ollamaSettingsSet } from "@/lib/tauri";
import { useSessionsStore, useVaultStore, toast } from "@/stores";
import { subscribeOllamaChunks } from "@/hooks/useBackendEvents";
import { getScrollback } from "@/lib/markdown";
import type { OllamaChunkEvent, OllamaMessage, OllamaModel } from "@/types";
import { cn } from "@/lib/utils";
import { LLMAssistantMessage } from "@/lib/llm-chat";

const CHAT_SYSTEM_PROMPT = `You are agies/sh that answers questions about the SSH session output provided by the user. You should not make up any information. If you don't know the answer, say "I don't know. IMPORTANT: Do not make up any information. Only answer based on the provided context. AND response in MARKDOWN FORMAT"`;

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
  contextLabel?: string;
  streaming?: boolean;
}

export function ChatPanel() {
  const ollama = useVaultStore((s) => s.ollama);
  const sessions = useSessionsStore((s) => s.sessions);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [contextSession, setContextSession] = useState<string>("auto");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ctxMenuOpen, setCtxMenuOpen] = useState(false);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<{ text: string; type: "success" | "error" | "" }>({ text: "", type: "" });
  // Settings form state
  const [sBaseUrl, setSBaseUrl] = useState("http://localhost:11434");
  const [sModel, setSModel] = useState("");
  const [sMaxCtx, setSMaxCtx] = useState(200);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streamingRef = useRef<string | null>(null);

  // Keep streamingId in a ref so the chunk listener (set up once) always sees
  useEffect(() => {
    streamingRef.current = streamingId;
  }, [streamingId]);

  // Subscribe to ollama chunks once.
  useEffect(() => {
    const unsub = subscribeOllamaChunks((e: OllamaChunkEvent) => {
      handleChunk(e);
    });
    return unsub;
  }, []);

  // Load settings on mount.
  useEffect(() => {
    void ollamaSettingsGet()
      .then((s) => {
        useVaultStore.getState().setOllama(s);
        setSBaseUrl(s.baseUrl);
        setSModel(s.model);
        setSMaxCtx(s.maxContextLines);
        void refreshModels().catch(() => {});
      })
      .catch(() => {
        // Vault locked or settings not available yet.
      });
  }, []);

  // Auto-grow textarea.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [input]);

  // Auto-scroll messages to bottom on change.
  useEffect(() => {
    if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [messages]);

  function handleChunk(e: OllamaChunkEvent) {
    if (e.requestId !== streamingRef.current) return;

    setMessages((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (!last || last.role !== "assistant" || !last.streaming) return prev;

      if (e.error) {
        const updated = { ...last, content: (last.content || "") + `\n\n⚠ ${e.error}`, streaming: false };
        next[next.length - 1] = updated;
      } else if (e.chunk) {
        // Append the raw chunk — no conversion, no overlap detection.
        // Create a new object instead of mutating `last` in place, because
        // React StrictMode double-invokes state updaters in dev and an
        // in-place mutation would be applied twice.
        const updated = { ...last, content: (last.content || "") + e.chunk };
        next[next.length - 1] = updated;
      }

      if (e.done) {
        const updated = { ...last, streaming: false };
        next[next.length - 1] = updated;
      }

      return next;
    });

    if (e.done) {
      setStreamingId(null);
    }
  }

  async function refreshModels(overrideUrl?: string) {
    const url = overrideUrl ?? sBaseUrl;
    setStatus({ text: `Connecting to ${url}…`, type: "" });
    try {
      const list = overrideUrl
        ? await ollamaListModelsForUrl(url)
        : await ollamaListModels();
      setModels(list);
      if (list.length === 0) {
        setStatus({ text: "No models found. Run: ollama pull llama3.2", type: "error" });
      } else {
        setStatus({ text: `Found ${list.length} model${list.length === 1 ? "" : "s"}.`, type: "success" });
      }
    } catch (err) {
      setStatus({ text: String(err), type: "error" });
    }
  }

  function resolveContextSid(): string | null {
    if (contextSession === "auto") return activeSessionId;
    return contextSession;
  }

  function contextLabel(): string | null {
    const sid = resolveContextSid();
    if (!sid) return null;
    const session = sessions.find((s) => s.sessionId === sid);
    if (!session) return null;
    const host = useVaultStore.getState().hosts.find((h) => h.id === session.hostId);
    return host ? `${host.name} (${host.username}@${host.hostname}:${host.port})` : sid;
  }

  function buildContextBlock(): { block: string; label: string } | null {
    const sid = resolveContextSid();
    if (!sid || !ollama) return null;
    const max = ollama.maxContextLines || 200;
    const text = getScrollback(sid, max);
    if (!text || !text.trim()) return null;
    const label = contextLabel() ?? sid;
    return {
      block: `Terminal output from ${label} (most recent ${max} lines):\n\`\`\`\n${text}\n\`\`\``,
      label,
    };
  }

  async function send() {
    const text = input.trim();
    if (!text) return;
    if (!ollama?.model) {
      toast({ title: "No model selected", description: "Open chat settings to pick an Ollama model.", variant: "warning" });
      return;
    }
    if (streamingId) {
      toast({ title: "Busy", description: "Wait for the current response to finish.", variant: "warning" });
      return;
    }

    const ctx = buildContextBlock();
    const userContent = ctx ? `${ctx.block}\n\n---\n\n${text}` : text;

    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setStreamingId(requestId);
    streamingRef.current = requestId;

    // Push user + empty assistant placeholder.
    setMessages((prev) => [
      ...prev,
      { role: "user", content: text, contextLabel: ctx?.label },
      { role: "assistant", content: "", streaming: true },
    ]);
    setInput("");

    const ollamaMessages: OllamaMessage[] = [
      { role: "system", content: CHAT_SYSTEM_PROMPT },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userContent },
    ];

    try {
      await ollamaChat({ requestId, model: ollama.model, messages: ollamaMessages });
    } catch (err) {
      setMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last && last.streaming) {
          last.content = (last.content || "") + `\n\n⚠ ${String(err)}`;
          last.streaming = false;
        }
        return next;
      });
      setStreamingId(null);
    }
  }

  function stop() {
    if (streamingId) void ollamaAbort(streamingId);
  }

  async function saveSettings() {
    if (!sBaseUrl) {
      setStatus({ text: "Endpoint URL is required", type: "error" });
      return;
    }
    if (!sModel) {
      setStatus({ text: "Please select a model", type: "error" });
      return;
    }
    setStatus({ text: "Saving…", type: "" });
    try {
      const updated = await ollamaSettingsSet({ baseUrl: sBaseUrl, model: sModel, maxContextLines: sMaxCtx });
      useVaultStore.getState().setOllama(updated);
      setStatus({ text: "Saved. You can chat now.", type: "success" });
      setSettingsOpen(false);
      void refreshModels().catch(() => {});
    } catch (err) {
      setStatus({ text: String(err), type: "error" });
    }
  }

  const contextSid = resolveContextSid();
  const contextHost = contextSid
    ? sessions.find((s) => s.sessionId === contextSid)?.hostId
    : null;
  const contextHostName = contextHost
    ? useVaultStore.getState().hosts.find((h) => h.id === contextHost)?.name
    : null;

  return (
    <aside className="w-[380px] max-[1100px]:w-[320px] bg-sidebar border-l border-border flex flex-col relative min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-border/50 flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex flex-col min-w-0">
            <span className="font-mono text-[13px] font-semibold leading-tight">assistant</span>
            <span className="font-mono text-[10.5px] text-muted-foreground truncate max-w-[200px]">
              {ollama?.model ? `${ollama.model} · ${ollama.baseUrl}` : "Not configured"}
            </span>
          </div>
        </div>
        <div className="flex gap-1 flex-shrink-0">
          <button
            onClick={() => setCtxMenuOpen((v) => !v)}
            title="Context: active session"
            className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <rect x="2" y="3" width="20" height="14" rx="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
          </button>
          <button
            onClick={() => setMessages([])}
            title="Clear conversation"
            className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
          </button>
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            title="Chat settings"
            className="w-[26px] h-[26px] flex items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground transition"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>

      {/* Context menu */}
      {ctxMenuOpen && (
        <div className="absolute top-14 right-3.5 w-[260px] max-h-[320px] overflow-y-auto bg-secondary border border-border rounded-md p-1 z-10 shadow-lg">
          <div className="px-2 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Share output from</div>
          <ContextMenuItem
            label="Active session"
            active={contextSession === "auto"}
            onClick={() => {
              setContextSession("auto");
              setCtxMenuOpen(false);
            }}
          />
          {sessions.map((s) => {
            const host = useVaultStore.getState().hosts.find((h) => h.id === s.hostId);
            return (
              <ContextMenuItem
                key={s.sessionId}
                label={host?.name ?? s.sessionId.slice(0, 14)}
                active={contextSession === s.sessionId}
                onClick={() => {
                  setContextSession(s.sessionId);
                  setCtxMenuOpen(false);
                }}
              />
            );
          })}
          {sessions.length === 0 && (
            <div className="px-2 py-3 text-center text-[11.5px] text-muted-foreground">No active sessions. Connect to a host first.</div>
          )}
        </div>
      )}

      {/* Settings popover */}
      {settingsOpen && (
        <div className="absolute top-14 right-3.5 w-[320px] bg-secondary border border-border rounded-md p-4 z-11 shadow-lg flex flex-col gap-3 max-h-[calc(100vh-80px)] overflow-y-auto">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Ollama endpoint</label>
            <input
              value={sBaseUrl}
              onChange={(e) => setSBaseUrl(e.target.value)}
              placeholder="http://localhost:11434"
              className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Model</label>
            <div className="flex gap-1.5">
              <select
                value={sModel}
                onChange={(e) => setSModel(e.target.value)}
                className="flex-1 px-3 py-2 bg-background border border-border rounded text-[13px] text-foreground outline-none focus:border-accent"
                style={{ colorScheme: "dark" }}
              >
                {models.length === 0 && <option value="">Loading…</option>}
                {models.map((m) => (
                  <option key={m.name} value={m.name} className="bg-background text-foreground">{m.name}</option>
                ))}
                {sModel && !models.some((m) => m.name === sModel) && (
                  <option value={sModel} className="bg-background text-foreground">{sModel} (saved)</option>
                )}
              </select>
              <button
                onClick={() => void refreshModels(sBaseUrl)}
                title="Refresh model list"
                className="w-[34px] flex items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                  <polyline points="23 4 23 10 17 10" />
                  <polyline points="1 20 1 14 7 14" />
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                </svg>
              </button>
            </div>
            <div className="mt-1.5 text-[11px] text-muted-foreground">Pull models with: <code className="font-mono text-[10.5px] px-1 py-0.5 bg-background rounded border border-border/50">ollama pull llama3.2</code></div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Context lines per message</label>
            <input
              type="number"
              min={20}
              max={2000}
              step={20}
              value={sMaxCtx}
              onChange={(e) => setSMaxCtx(parseInt(e.target.value, 10) || 200)}
              className="w-full px-3 py-2 bg-background border border-border rounded text-[13px] outline-none focus:border-accent"
            />
            <div className="mt-1.5 text-[11px] text-muted-foreground">How many recent lines of terminal output to include with each question.</div>
          </div>
          {status.text && (
            <div className={cn("text-[11.5px] px-2 py-1.5 rounded border", status.type === "success" ? "text-success bg-success/10 border-success/25" : status.type === "error" ? "text-destructive bg-destructive/10 border-destructive/25" : "text-muted-foreground bg-background border-border/50")}>
              {status.text}
            </div>
          )}
          <div className="flex justify-end gap-2 mt-1">
            <button onClick={() => setSettingsOpen(false)} className="px-3.5 py-2 bg-secondary border border-border rounded text-[13px] hover:bg-secondary/80 transition">Close</button>
            <button onClick={() => void saveSettings()} className="bg-orange-200 px-3.5 py-2 rounded text-[13px] font-semibold text-black hover:shadow-lg transition">Save</button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={messagesRef} className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3 min-h-0">
        {messages.length === 0 ? (
          <div className="m-auto text-center py-6 max-w-[280px]">
            <div className="w-12 h-12 mx-auto mb-3.5 flex items-center justify-center bg-secondary border border-border rounded-md text-muted-foreground">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="w-5 h-5">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div className="text-sm font-semibold mb-1.5">Ask the assistant</div>
            <div className="text-xs text-muted-foreground leading-relaxed">Read your terminal output, suggest fixes, draft markdown notes. Configure an Ollama model in settings to get started.</div>
          </div>
        ) : (
          messages.map((m, i) => (
            <ChatMessage key={i} msg={m} model={ollama?.model} />
          ))
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-border/50 p-2.5 flex flex-col gap-1.5 bg-sidebar flex-shrink-0">
        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-secondary border border-border/50 rounded-full text-[10.5px] text-muted-foreground self-start max-w-full">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-2.5 h-2.5 text-accent flex-shrink-0">
            <rect x="2" y="3" width="20" height="14" rx="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
          </svg>
          <span className="truncate">
            {contextSid ? (contextHostName ? `Context: ${contextHostName}` : `Context: ${contextSid.slice(0, 14)}…`) : "No active session — context empty"}
          </span>
        </div>
        <div className="relative flex items-end gap-1.5 bg-background border border-border rounded-md p-1.5 pl-2.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20 transition">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            disabled={!ollama?.model}
            rows={1}
            placeholder="Ask about the terminal output… (Enter to send, Shift+Enter for newline)"
            className="flex-1 resize-none bg-transparent text-[12.5px] leading-relaxed max-h-[160px] min-h-[20px] outline-none disabled:cursor-not-allowed placeholder:text-muted-foreground"
          />
          {streamingId ? (
            <button
              onClick={stop}
              title="Stop generating"
              className="w-7 h-7 flex items-center justify-center bg-secondary rounded text-foreground flex-shrink-0"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-3 h-3">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            </button>
          ) : (
            <button
              onClick={() => void send()}
              disabled={!ollama?.model}
              title="Send"
              className="w-7 h-7 flex items-center justify-center bg-accent rounded text-black flex-shrink-0 hover:bg-accent/90 disabled:bg-secondary disabled:text-muted-foreground disabled:cursor-not-allowed transition"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

function ContextMenuItem({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 w-full px-2 py-1.5 rounded text-left text-[12.5px] hover:bg-secondary transition",
        active && "bg-accent/10 text-accent",
      )}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3 flex-shrink-0">
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <line x1="8" y1="21" x2="16" y2="21" />
        <line x1="12" y1="17" x2="12" y2="21" />
      </svg>
      <span>{label}</span>
    </button>
  );
}

function ChatMessage({ msg, model }: { msg: ChatMsg; model?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span>{msg.role === "user" ? "You" : model ?? "Assistant"}</span>
        {msg.contextLabel && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0 bg-secondary border border-border/50 rounded text-[9.5px] text-muted-foreground normal-case tracking-normal font-medium">
            ctx: {msg.contextLabel}
          </span>
        )}
        {msg.role === "assistant" && !msg.streaming && (
          <button
            onClick={() => {
              navigator.clipboard.writeText(msg.content || "").then(() => {
                toast({ title: "Copied", description: "Message copied as Markdown", variant: "success" });
              });
            }}
            title="Copy entire message as Markdown"
            className="inline-flex items-center gap-1 px-2 py-0.5 border border-border/50 rounded text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition normal-case tracking-normal"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-2.5 h-2.5">
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            <span>Copy as Markdown</span>
          </button>
        )}
      </div>
      <div
        className={cn(
          "px-3.5 py-3 rounded-md border text-[13px] leading-relaxed break-words overflow-hidden",
          msg.role === "user"
            ? "bg-accent/10 border-accent/25 whitespace-pre-wrap"
            : "bg-secondary border-border/50",
        )}
      >
        {msg.role === "user" ? (
          msg.content
        ) : msg.streaming && !msg.content ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
              <path d="M4 12a8 8 0 018-8" strokeOpacity="1" />
            </svg>
            <span className="text-sm">Thinking...</span>
          </div>
        ) : (
          <div className="container prose prose-sm max-w-none">
            <LLMAssistantMessage content={msg.content} />
          </div>
        )}
      </div>
    </div>
  );
}