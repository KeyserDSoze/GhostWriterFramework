import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface MasterDetailWorkspaceProps {
  aside: ReactNode;
  children: ReactNode;
  className?: string;
  asideLabel?: string;
}

/** Full-width list/detail workspace used by books with a collection of editable profiles. */
export function MasterDetailWorkspace({ aside, children, className, asideLabel }: MasterDetailWorkspaceProps) {
  return (
    <div className={cn("grid min-w-0 max-w-full gap-5 overflow-x-hidden lg:grid-cols-[18rem_minmax(0,1fr)]", className)}>
      <aside className="min-w-0 space-y-3" aria-label={asideLabel}>{aside}</aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
