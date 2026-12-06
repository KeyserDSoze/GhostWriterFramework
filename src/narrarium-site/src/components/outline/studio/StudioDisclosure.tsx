import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { scrollBehavior } from "@/lib/motion";

export interface StudioDisclosureProps {
  /** Its anchor: a link that ends in `#<id>` opens it and brings it into view. */
  id: string;
  icon: LucideIcon;
  title: string;
  /** What it holds, in one line under its title. */
  summary: ReactNode;
  children: ReactNode;
  /** A hook for the tests and the links (`data-…`), on the disclosure itself. */
  data?: Record<`data-${string}`, string>;
}

/**
 * A tool of the Studio that is not the daily work (the alternatives, the related changes, the versions, what the book agreed): one line with its name and what it holds, closed
 * until the author opens it. What it holds is drawn, and reads the book, only while it is open; a link to its anchor opens it.
 */
export function StudioDisclosure({ id, icon: Icon, title, summary, children, data }: StudioDisclosureProps) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDetailsElement | null>(null);
  const wanted = location.hash === `#${id}`;
  useEffect(() => {
    if (!wanted) return;
    setOpen(true);
    const element = ref.current;
    element?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    element?.querySelector("summary")?.focus({ preventScroll: true });
  }, [wanted, location.key]);
  return (
    <details ref={ref} id={id} open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group scroll-mt-20" {...data}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-2xl border border-layer bg-card px-4 py-3 shadow-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {open && <div className="mt-2">{children}</div>}
    </details>
  );
}
