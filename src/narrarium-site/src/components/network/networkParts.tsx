import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  BadgeCheck,
  Ban,
  Check,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CloudFog,
  Columns2,
  Contrast,
  CornerDownRight,
  Eye,
  Fish,
  Flame,
  Handshake,
  Heart,
  Hourglass,
  Info,
  Lightbulb,
  Link as LinkIcon,
  Milestone,
  OctagonAlert,
  Palette,
  PenLine,
  Repeat,
  RotateCcw,
  Search,
  Sprout,
  TriangleAlert,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import "@/i18n/network";
import { cn } from "@/lib/utils";

/** The small parts every view of the network shares: a role, a stage, a status and a severity always say themselves with an icon and words, never a colour alone. */

type Icon = LucideIcon;

const ROLE_ICONS: Record<string, Icon> = {
  setup: Sprout,
  foreshadowing: CloudFog,
  clue: Search,
  red_herring: Fish,
  callback: RotateCcw,
  reminder: Repeat,
  partial_payoff: CircleDashed,
  payoff: CircleCheck,
  reveal: Eye,
  consequence: CornerDownRight,
  cause: Zap,
  motivation: Flame,
  dependency: LinkIcon,
  contrast: Contrast,
  parallel: Columns2,
  theme: Palette,
  emotional_beat: Heart,
  promise: Handshake,
  relationship: Users,
  stage: Milestone,
};

const DESIGN_ICONS: Record<string, Icon> = { proposed: Lightbulb, approved: Check, abandoned: Ban, obsolete: Archive };
const PROSE_ICONS: Record<string, Icon> = { not_written: Circle, implemented: PenLine, to_verify: Hourglass, verified: BadgeCheck, stale: TriangleAlert };
const SEVERITY_ICONS: Record<string, Icon> = { error: OctagonAlert, warning: TriangleAlert, info: Info };

/** The words of a role of a point (or of the kind of a stage of an arc). */
export function useRoleText(): (role: string, stageKind?: string) => string {
  const { t } = useTranslation();
  return (role, stageKind) => {
    if (role === "stage") return stageKind ? t(`network.stageKinds.${stageKind}`, { defaultValue: stageKind }) : t("network.matrix.arcColumn");
    return t(`network.roles.${role}`, { defaultValue: role.replace(/_/g, " ") });
  };
}

/** A role with its icon. */
export function RoleTag({ role, stageKind, className }: { role: string; stageKind?: string; className?: string }) {
  const text = useRoleText();
  const Glyph = ROLE_ICONS[role] ?? CircleHelp;
  return (
    <span data-network-role={role} className={cn("inline-flex min-w-0 items-center gap-1", className)}>
      <Glyph className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text(role, stageKind)}</span>
    </span>
  );
}

/** The design and the prose of a point, apart, each with its icon. */
export function StatusPair({ design, prose, compact = false }: { design?: string; prose?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const DesignGlyph = (design && DESIGN_ICONS[design]) || CircleHelp;
  const ProseGlyph = (prose && PROSE_ICONS[prose]) || CircleHelp;
  const designText = design ? t(`network.designStatus.${design}`, { defaultValue: design }) : "";
  const proseText = prose ? t(`network.proseStatus.${prose}`, { defaultValue: prose }) : "";
  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        {design && <span className="inline-flex items-center gap-0.5" data-network-design={design}><DesignGlyph className="h-3 w-3" aria-hidden="true" />{designText}</span>}
        {prose && <span className="inline-flex items-center gap-0.5" data-network-prose={prose}><ProseGlyph className="h-3 w-3" aria-hidden="true" />{proseText}</span>}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {design && <span className="inline-flex items-center gap-1" data-network-design={design}><DesignGlyph className="h-3.5 w-3.5" aria-hidden="true" />{t("network.statusLine.design", { status: designText })}</span>}
      {prose && <span className="inline-flex items-center gap-1" data-network-prose={prose}><ProseGlyph className="h-3.5 w-3.5" aria-hidden="true" />{t("network.statusLine.prose", { status: proseText })}</span>}
    </span>
  );
}

/** The severity of a finding, with its icon. */
export function SeverityTag({ severity }: { severity: string }) {
  const { t } = useTranslation();
  const Glyph = SEVERITY_ICONS[severity] ?? Info;
  return (
    <span data-network-severity={severity} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium", severity === "error" ? "border-destructive text-destructive" : severity === "warning" ? "border-amber-600 text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>
      <Glyph className="h-3.5 w-3.5" aria-hidden="true" />
      {t(`network.severities.${severity}`, { defaultValue: severity })}
    </span>
  );
}

/** A labelled native select, as the other parts of the planning use them. */
export function SelectField({ id, label, value, onChange, children, className }: { id: string; label: string; value: string; onChange: (value: string) => void; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-xs font-medium">{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm sm:h-9">
        {children}
      </select>
    </div>
  );
}

/** A window over a long list: where it is, and the buttons that move it. */
export function WindowControl({ text, previousLabel, nextLabel, onPrevious, onNext, canPrevious, canNext }: { text: string; previousLabel: string; nextLabel: string; onPrevious: () => void; onNext: () => void; canPrevious: boolean; canNext: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button type="button" onClick={onPrevious} disabled={!canPrevious} className="inline-flex min-h-9 items-center rounded-md border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11">{previousLabel}</button>
      <span className="text-muted-foreground" aria-live="polite">{text}</span>
      <button type="button" onClick={onNext} disabled={!canNext} className="inline-flex min-h-9 items-center rounded-md border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11">{nextLabel}</button>
    </div>
  );
}

/** The first `limit` items of a long list, and a button that shows all of them: a list of a large book never fills the page at once. */
export function useCapped<T>(items: readonly T[], limit: number): { shown: readonly T[]; more: ReactNode } {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (all || items.length <= limit) return { shown: items, more: null };
  return {
    shown: items.slice(0, limit),
    more: <button type="button" onClick={() => setAll(true)} className="inline-flex min-h-9 items-center self-start text-xs underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("network.chapter.showAll", { number: items.length })}</button>,
  };
}
