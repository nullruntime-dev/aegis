// Terminal scrollback ring buffer and base64-UTF-8 decoder used by the
// terminal manager. Chat markdown rendering lives in `@/lib/llm-chat`.

// Per-session terminal scrollback ring buffer (for the AI chat context).
const SCROLLBACK_MAX_LINES = 2000;
const scrollback = new Map<string, string[]>();

export function captureScrollback(sessionId: string, text: string) {
  if (!text) return;
  let lines = scrollback.get(sessionId);
  if (!lines) {
    lines = [];
    scrollback.set(sessionId, lines);
  }
  for (const ch of text) {
    if (ch === "\n") {
      lines.push("");
    } else if (ch === "\r") {
      // Carriage return typically overwrites the current line; ignore.
    } else {
      if (lines.length === 0 || lines[lines.length - 1] === "") {
        lines.push(ch);
      } else {
        lines[lines.length - 1] += ch;
      }
    }
  }
  if (lines.length > SCROLLBACK_MAX_LINES) {
    lines.splice(0, lines.length - SCROLLBACK_MAX_LINES);
  }
}

export function getScrollback(sessionId: string, maxLines?: number): string {
  const lines = scrollback.get(sessionId);
  if (!lines || lines.length === 0) return "";
  if (!maxLines || maxLines >= lines.length) return lines.join("\n");
  return lines.slice(-maxLines).join("\n");
}

export function clearScrollback(sessionId?: string) {
  if (sessionId) scrollback.delete(sessionId);
  else scrollback.clear();
}

// Decode a base64 payload from the backend into a UTF-8 string.
let _utf8Decoder: TextDecoder | null = null;
export function decodeBase64Utf8(b64: string): string {
  try {
    if (!_utf8Decoder) _utf8Decoder = new TextDecoder("utf-8", { fatal: false });
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return _utf8Decoder.decode(bytes);
  } catch {
    try {
      return atob(b64);
    } catch {
      return "";
    }
  }
}