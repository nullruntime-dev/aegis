import { useToastStore } from "@/stores";
import { cn } from "@/lib/utils";
import type { Toast } from "@/types";

const ICONS: Record<Toast["variant"], string> = {
  success: '<polyline points="20 6 9 17 4 12"/>',
  error:
    '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  warning:
    '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  default:
    '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
};

const VARIANT_COLOR: Record<Toast["variant"], string> = {
  success: "text-success",
  error: "text-destructive",
  warning: "text-warning",
  info: "text-accent",
  default: "text-accent",
};

const VARIANT_BAR: Record<Toast["variant"], string> = {
  success: "bg-success",
  error: "bg-destructive",
  warning: "bg-warning",
  info: "bg-accent",
  default: "bg-accent",
};

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div className="fixed bottom-5 right-5 flex flex-col-reverse gap-2 z-[300] pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "flex items-center gap-2.5 px-3.5 py-2.5 rounded-md border border-border bg-secondary shadow-md text-sm min-w-[240px] max-w-[380px] pointer-events-auto relative overflow-hidden",
          )}
          onClick={() => dismiss(t.id)}
        >
          <div className={cn("absolute left-0 top-0 bottom-0 w-[3px]", VARIANT_BAR[t.variant])} />
          <div className={cn("w-4 h-4 flex items-center justify-center flex-shrink-0", VARIANT_COLOR[t.variant])}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5" dangerouslySetInnerHTML={{ __html: ICONS[t.variant] }} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[12.5px] font-semibold leading-tight">{t.title}</div>
            {t.description && <div className="text-[11.5px] text-muted-foreground mt-0.5">{t.description}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}