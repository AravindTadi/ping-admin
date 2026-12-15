import { Logo } from "./logo";
import { ThemeSwitch } from "./theme";

/** Shared frame for the signed-out pages (sign in, reset password). */
export function AuthFrame({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-background px-4 py-10">
      {/* A soft brand glow behind the card; purely decorative. */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-0 h-[28rem] w-[44rem] -translate-x-1/2 -translate-y-1/3 rounded-full bg-primary/10 blur-3xl"
      />
      <div className="absolute right-4 top-4">
        <ThemeSwitch compact />
      </div>
      <div className="relative w-full max-w-sm">
        <Logo className="mb-7 flex justify-center" />
        <div className="rounded-2xl border bg-card p-6 shadow-pop sm:p-7">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
        <p className="mt-6 text-center text-xs text-faint">WhatsApp ordering for restaurants</p>
      </div>
    </main>
  );
}
