import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { scrollBehavior } from "@/lib/motion";

type DataAttributes = Record<`data-${string}`, string>;

export interface DisclosureProps {
  /** Its anchor and the base of the ids of its parts (`<id>-toggle`, `<id>-panel`). Default: a generated one. */
  id?: string;
  title: ReactNode;
  /** One line that says what is inside, readable while it is closed. */
  summary?: ReactNode;
  /** The summary asks for the author (a proposal, a question, a warning): it is read as text, not as a hint. */
  attention?: boolean;
  icon?: LucideIcon;
  /** A badge beside the title (unsaved changes). */
  badge?: ReactNode;
  /** `card`: a raised section of a page; `inline`: a quieter part inside a form or another section. */
  variant?: "card" | "inline";
  /** The level of the heading that holds the button. */
  level?: 2 | 3 | 4;
  /** Uncontrolled: closed until opened (or `defaultOpen`). Controlled: `open` with `onOpenChange`. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** `unmount` (default): what it holds is drawn, and reads the book, only while it is open. `keep`: drawn at the first opening and hidden when closed, so a draft in it is never lost. */
  panel?: "unmount" | "keep";
  /** A link that ends in `#<id>` opens it, brings it into view and puts the focus on its button (needs a router). */
  followHash?: boolean;
  /** The panel is a landmark named by its title (for the big parts of a page). */
  region?: boolean;
  /** Hooks for the tests and the links: on the whole disclosure, on its button and on its summary. */
  data?: DataAttributes;
  toggleData?: DataAttributes;
  summaryData?: DataAttributes;
  panelClassName?: string;
  children: ReactNode;
}

/**
 * THE disclosure of the app: a heading whose button has `aria-expanded` and `aria-controls`, a title with one line that says what is inside, and a panel. The Studio's tools, the
 * parts of the Bible and the rare parts of a chapter of the Synopsis are all this, so that they open, say what they hold and are reached the same way. Touch-sized on a coarse pointer.
 */
export function Disclosure(props: DisclosureProps) {
  const { title, summary, attention = false, icon: Icon, badge, variant = "card", level = 3, panel = "unmount", followHash = false, region = false, data, toggleData, summaryData, panelClassName, children } = props;
  const generated = useId();
  const id = props.id ?? generated;
  const [inner, setInner] = useState(props.defaultOpen ?? false);
  const controlled = props.open !== undefined;
  const open = controlled ? props.open === true : inner;
  const setOpen = (next: boolean) => {
    if (!controlled) setInner(next);
    props.onOpenChange?.(next);
  };
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  const root = useRef<HTMLDivElement | null>(null);
  const card = variant === "card";
  const Heading = `h${level}` as "h2" | "h3" | "h4";

  return (
    <div ref={root} id={id} {...data} className={cn("scroll-mt-20", card ? "rounded-2xl border border-layer bg-card shadow-sm" : "rounded-xl border border-layer")}>
      {followHash && <FollowHash id={id} open={open} setOpen={setOpen} root={root} />}
      <Heading id={`${id}-title`} className={card ? "text-base font-semibold" : "text-sm font-semibold"}>
        <button
          type="button"
          id={`${id}-toggle`}
          {...toggleData}
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={() => setOpen(!open)}
          className={cn("flex min-h-11 w-full items-center gap-3 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", card ? "rounded-2xl px-4 py-3" : "rounded-xl px-3 py-2")}
        >
          {Icon && <Icon className={card ? "h-5 w-5 shrink-0 text-primary" : "h-4 w-4 shrink-0 text-primary"} aria-hidden="true" />}
          <span className="min-w-0 flex-1">
            <span className="block">{title}</span>
            {summary ? <span {...summaryData} className={cn("block font-normal", card ? "text-sm" : "text-xs", attention ? "text-foreground" : "text-muted-foreground")}>{summary}</span> : null}
          </span>
          {badge}
          <ChevronDown className={cn("shrink-0 text-muted-foreground motion-safe:transition-transform", card ? "h-5 w-5" : "h-4 w-4", open && "rotate-180")} aria-hidden="true" />
        </button>
      </Heading>
      {panel === "keep" ? (
        <div id={`${id}-panel`} {...(region ? { role: "region", "aria-labelledby": `${id}-title` } : {})} hidden={!open} className={cn("border-t border-layer", card ? "space-y-4 p-4" : "space-y-3 p-3", panelClassName)}>{drawn && children}</div>
      ) : open ? (
        <div id={`${id}-panel`} {...(region ? { role: "region", "aria-labelledby": `${id}-title` } : {})} className={cn("border-t border-layer", card ? "space-y-4 p-4" : "space-y-3 p-3", panelClassName)}>{children}</div>
      ) : null}
    </div>
  );
}

/** Opens a disclosure that a link to its anchor asks for, once per navigation. */
function FollowHash({ id, open, setOpen, root }: { id: string; open: boolean; setOpen: (open: boolean) => void; root: React.RefObject<HTMLDivElement | null> }) {
  const location = useLocation();
  const wanted = location.hash === `#${id}`;
  const opened = useRef(open);
  opened.current = open;
  useEffect(() => {
    if (!wanted) return;
    if (!opened.current) setOpen(true);
    const element = root.current;
    element?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    element?.querySelector<HTMLElement>("button[aria-expanded]")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, location.key]);
  return null;
}

