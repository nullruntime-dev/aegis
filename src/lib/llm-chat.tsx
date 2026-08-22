import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Plain markdown renderer for finished assistant messages.
//
// We previously routed through `@llm-ui/react` + `markdownLookBack` to get a
// typewriter effect while streaming. That added a `requestAnimationFrame`
// loop that re-parsed the markdown AST on every frame and, combined with
// React 18 StrictMode's double-mount in dev, produced visibly duplicated
// text (e.g. "Hello! HowHello! How can I help you today?").
//
// The actual streaming UX is already handled in `ChatPanel`: while a message
// is still streaming we render a "Generating response..." spinner, and the
// Ollama chunk handler accumulates content into `msg.content`. So by the
// time this component mounts the content is already complete — we just need
// to render the final markdown once, with no typewriter loop.
export function LLMAssistantMessage({ content }: { content: string }) {
  return (
    <div className="msg-body markdown text-[13px] leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}