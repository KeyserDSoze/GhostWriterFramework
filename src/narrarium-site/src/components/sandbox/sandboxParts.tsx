import { useTranslation } from "react-i18next";
import { Archive, CheckCircle2, CircleAlert, Play, XCircle, type LucideIcon } from "lucide-react";
import type { SandboxScope, SandboxStatus, SandboxUsageTotal } from "narrarium-engine";
import "@/i18n/sandbox";
import { Badge } from "@/components/ui/badge";
import { formatWhole } from "@/autopilot/format";
import { useMoney } from "@/costs/useMoney";
import { cn } from "@/lib/utils";
import type { SandboxActionError } from "@/sandbox/store";

/** What the views of the alternatives share: the status in words, the scope in words, the usage that stays unknown when it is, the errors in words. */

/** A button whose words may be long: it wraps on a narrow phone instead of pushing the page sideways. */
export const WRAP = "h-auto min-h-9 whitespace-normal text-left";

const ICONS: Record<SandboxStatus | "unreadable", LucideIcon> = {
  active: Play,
  archived: Archive,
  promoted: CheckCircle2,
  discarded: XCircle,
  unreadable: CircleAlert,
};

const TONES: Record<SandboxStatus | "unreadable", string> = {
  active: "border-primary/40 bg-primary/10 text-foreground",
  archived: "border-layer bg-muted text-foreground",
  promoted: "border-emerald-600/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
  discarded: "border-layer bg-background text-foreground",
  unreadable: "border-destructive/50 bg-destructive/10 text-destructive",
};

/** The status of an alternative in words, with an icon and a tone that only repeat what the words say. */
export function SandboxStatusBadge({ status, className }: { status: SandboxStatus | "unreadable"; className?: string }) {
  const { t } = useTranslation();
  const Icon = ICONS[status];
  return (
    <Badge variant="outline" data-sandbox-status={status} className={cn("gap-1 font-semibold hover:bg-inherit", TONES[status], className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {t(`sandbox.status.${status}`)}
    </Badge>
  );
}

/** What an alternative is about, in words: the author's label, then the chapters it names (other references as they are written). */
export function useScopeText(): (scope: SandboxScope | undefined) => string {
  const { t } = useTranslation();
  return (scope) => {
    if (!scope) return "";
    const refs = scope.refs.map((ref) => {
      const chapter = /^chapter:(\d+)$/.exec(ref);
      return chapter ? t("sandbox.create.chapterUntitled", { number: Number(chapter[1]) }) : ref;
    });
    return [scope.label ?? "", ...refs].filter(Boolean).join(" · ");
  };
}

/** The language the engine says its refusals in: the interface's. */
export function useUiLanguage(): string {
  const { i18n } = useTranslation();
  return i18n.resolvedLanguage || i18n.language || "en";
}

/** An error of an act on an alternative, in words. */
export function useSandboxErrorText(): (error: SandboxActionError) => string {
  const { t } = useTranslation();
  return (error) => {
    switch (error.kind) {
      case "conflict":
        return t("sandbox.errors.conflict");
      case "working-copy":
        return t("sandbox.errors.workingCopy");
      case "refused":
        return error.message;
      default:
        return t("sandbox.errors.failed", { detail: error.detail });
    }
  };
}

/** The calls and the cost of some editorial runs: a figure that is not known says so, never zero. */
export function UsageFigures({ total, className }: { total: Pick<SandboxUsageTotal, "calls" | "cost" | "currency">; className?: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <span className={cn("inline-flex flex-wrap gap-x-3 gap-y-1", className)}>
      <span>{total.calls === null ? t("sandbox.item.callsUnknown") : t("sandbox.item.calls", { number: formatWhole(total.calls) })}</span>
      <span>{total.cost === null ? t("sandbox.item.costUnknown") : t("sandbox.item.cost", { amount: money.amount(total.cost, total.currency, { zero: "amount" }) })}</span>
    </span>
  );
}

/** The text of a file, wrapped so that a long line never makes the page scroll sideways. */
export function FileText({ text }: { text: string }) {
  return <pre data-file-text="" className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{text}</pre>;
}
