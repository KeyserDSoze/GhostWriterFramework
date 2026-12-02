import { useTranslation } from "react-i18next";
import { Archive, CheckCircle2, Clock, Eye, Hammer, Lightbulb, RotateCcw, ShieldCheck, Shuffle, UserRound, Wrench, XCircle, type LucideIcon } from "lucide-react";
import type { IdeaStatus } from "narrarium-engine";
import "@/i18n/memory";
import { cn } from "@/lib/utils";
import { statusWords } from "@/memory/memoryWords";

const ICONS: Record<IdeaStatus, LucideIcon> = {
  proposed: Lightbulb,
  in_review: Eye,
  accepted: CheckCircle2,
  adapted: Shuffle,
  rejected: XCircle,
  refine: Wrench,
  deferred: Clock,
  superseded: Archive,
  implemented: Hammer,
  verified: ShieldCheck,
  needs_human: UserRound,
};

type Tone = "neutral" | "good" | "active" | "waiting" | "warning" | "bad";

const STATUS_TONES: Record<IdeaStatus, Tone> = {
  proposed: "neutral",
  in_review: "neutral",
  accepted: "good",
  adapted: "good",
  rejected: "bad",
  refine: "waiting",
  deferred: "waiting",
  superseded: "neutral",
  implemented: "active",
  verified: "good",
  needs_human: "warning",
};

const TONES: Record<Tone, string> = {
  neutral: "border-layer bg-muted text-foreground",
  active: "border-primary/40 bg-primary/10 text-foreground",
  waiting: "border-layer bg-background text-foreground",
  good: "border-emerald-600/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
  warning: "border-amber-600/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  bad: "border-destructive/50 bg-destructive/10 text-destructive",
};

/**
 * Where a record of the memory stands, in words, with an icon and a tone that only repeat what the words say: accepted («not yet implemented»),
 * implemented («not yet verified») and verified never look alike.
 */
export function MemoryStatusBadge({ status, reopened = false, className }: { status: IdeaStatus; reopened?: boolean; className?: string }) {
  const { t } = useTranslation();
  const again = reopened && status === "proposed";
  const Icon = again ? RotateCcw : ICONS[status] ?? Lightbulb;
  return (
    <span data-memory-status-badge={again ? "reopened" : status} className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", TONES[again ? "warning" : STATUS_TONES[status] ?? "neutral"], className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{statusWords(t, { status, reopened })}</span>
    </span>
  );
}
