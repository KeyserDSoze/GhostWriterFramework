import { useTranslation } from "react-i18next";
import { Archive, Ban, CheckCheck, CheckCircle2, CircleAlert, CircleDashed, Clock, Hourglass, Inbox, OctagonX, Pause, Play, ShieldCheck, Telescope, UserRound, Wallet, type LucideIcon } from "lucide-react";
import type { EditorialRunStatus } from "narrarium-engine";
import "@/i18n/editorial";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { STATUS_TONES, type EditorialStatusTone } from "@/editorial/model";

const ICONS: Record<EditorialRunStatus, LucideIcon> = {
  queued: Clock,
  running: Play,
  awaiting_agent: Hourglass,
  awaiting_research: Telescope,
  awaiting_human: UserRound,
  paused: Pause,
  cancelled: Ban,
  failed: OctagonX,
  budget_exhausted: Wallet,
  incomplete: CircleDashed,
  needs_human: CircleAlert,
  completed_proposed: Inbox,
  approved: CheckCircle2,
  applied: CheckCheck,
  verified: ShieldCheck,
  superseded: Archive,
};

const TONES: Record<EditorialStatusTone, string> = {
  neutral: "border-layer bg-muted text-foreground",
  active: "border-primary/40 bg-primary/10 text-foreground",
  waiting: "border-layer bg-background text-foreground",
  good: "border-emerald-600/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
  warning: "border-amber-600/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  bad: "border-destructive/50 bg-destructive/10 text-destructive",
};

/** The status of an editorial run in words, with an icon and a tone that only repeat what the words say. */
export function EditorialStatusBadge({ status, className }: { status: EditorialRunStatus; className?: string }) {
  const { t } = useTranslation();
  const Icon = ICONS[status] ?? CircleDashed;
  return (
    <Badge variant="outline" data-editorial-status={status} className={cn("gap-1 font-semibold hover:bg-inherit", TONES[STATUS_TONES[status] ?? "neutral"], className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {t(`editorialRuns.status.${status}`)}
    </Badge>
  );
}
