import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BookPageHeaderProps {
  title: ReactNode;
  description: ReactNode;
  icon?: ReactNode;
  eyebrow?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Compact, full-width header for operational pages. Rich content belongs in the workspace, not in a marketing hero. */
export function BookPageHeader({ title, description, icon, eyebrow, badges, actions, className }: BookPageHeaderProps) {
  return (
    <header className={cn("flex min-w-0 flex-col gap-3 border-b border-layer pb-4 lg:flex-row lg:items-end lg:justify-between", className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</div>}
        <div className="min-w-0 space-y-1.5">
          {eyebrow && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{eyebrow}</p>}
          <h1 className="break-words font-serif text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="max-w-5xl text-sm leading-6 text-muted-foreground">{description}</p>
          {badges && <div className="flex flex-wrap gap-1.5 pt-1">{badges}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
