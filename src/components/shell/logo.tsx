import { cn } from "@/lib/utils";

/** The Pingora mark: a chat bubble (orders arrive over WhatsApp) in the brand colour. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground shadow-xs", className)}>
      <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
        <path
          fill="currentColor"
          d="M12 3a8.5 8.5 0 0 0-7.4 12.7L3.5 20.5l4.9-1.1A8.5 8.5 0 1 0 12 3Zm-2.6 4.6h3.5a3 3 0 0 1 0 6h-1.6v2.2H9.4V7.6Zm1.9 1.7v2.6h1.5a1.3 1.3 0 0 0 0-2.6h-1.5Z"
        />
      </svg>
    </span>
  );
}

export function Logo({ className, hideWordmark }: { className?: string; hideWordmark?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className={cn("text-[15px] font-semibold tracking-tight", hideWordmark)}>Pingora</span>
    </span>
  );
}
