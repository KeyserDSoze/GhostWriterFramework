import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ProfileListButtonProps {
  name: ReactNode;
  description?: ReactNode;
  badges?: ReactNode;
  icon: ComponentType<{ className?: string }>;
  selected: boolean;
  onClick: () => void;
  footer?: ReactNode;
}

/** Compact row for a selectable profile, shared by profile master-detail workspaces. */
export function ProfileListButton({ name, description, badges, icon: Icon, selected, onClick, footer }: ProfileListButtonProps) {
  return (
    <div className={cn("rounded-xl border p-3", selected ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40")}>
      <button type="button" className="w-full text-left" aria-current={selected ? "true" : undefined} onClick={onClick}>
        <span className="flex items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
          {badges && <span className="flex shrink-0 flex-wrap items-center gap-1">{badges}</span>}
        </span>
        {description && <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{description}</span>}
      </button>
      {footer && <div className="mt-2">{footer}</div>}
    </div>
  );
}
