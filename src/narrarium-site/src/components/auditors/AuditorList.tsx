import { useTranslation } from "react-i18next";
import { ShieldCheck } from "lucide-react";
import type { AuditorProfile } from "narrarium-engine";
import "@/i18n/auditors";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { auditorOrigin } from "@/auditors/selection";
import { cn } from "@/lib/utils";

/** Where an auditor applies, what it reads and where it runs by itself, in one line. */
export function AuditorSummary({ profile, className }: { profile: AuditorProfile; className?: string }) {
  const { t } = useTranslation();
  const runs = [profile.activation.standalone ? t("auditors.summary.standalone") : "", profile.activation.loop ? t("auditors.summary.loop") : ""].filter(Boolean);
  return (
    <span className={cn("block text-xs leading-5 text-muted-foreground", className)}>
      {t("auditors.summary.scopes", { list: profile.scopes.map((scope) => t(`auditors.scopes.${scope}`)).join(", ") })}
      {" · "}
      {t("auditors.summary.contentTypes", { list: profile.contentTypes.map((type) => t(`auditors.contentTypes.${type}`)).join(", ") })}
      {" · "}
      {runs.length ? t("auditors.summary.runs", { list: runs.join(", ") }) : t("auditors.summary.nowhere")}
    </span>
  );
}

/**
 * The auditors of the book, each with its name, what it checks, where it comes from (built-in, changed in this book, the author's own, the evaluation
 * style), whether it is on or blocking, its problems and where it runs; a switch turns it on or off without deleting anything.
 */
export function AuditorList({ auditors, selectedId, names, busy, onSelect, onToggle }: {
  auditors: readonly AuditorProfile[];
  selectedId: string;
  /** The name each auditor is shown with (the evaluation style is the «Editorial evaluation»). */
  names: ReadonlyMap<string, string>;
  busy: boolean;
  onSelect: (profile: AuditorProfile) => void;
  onToggle: (profile: AuditorProfile) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("auditors.list")} className="space-y-2">
      {auditors.map((profile) => {
        const name = names.get(profile.id) ?? profile.name;
        const origin = auditorOrigin(profile);
        const selected = profile.id === selectedId;
        return (
          <li key={profile.id} className={cn("rounded-xl border p-3", selected ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40", !profile.enabled && "opacity-80")}>
            <button type="button" className="w-full min-w-0 text-left" aria-current={selected ? "true" : undefined} onClick={() => onSelect(profile)}>
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{name}</span>
              </span>
              {profile.description ? <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{profile.description}</span> : null}
              <span className="mt-2 flex flex-wrap gap-1">
                <Badge variant="secondary">{t(`auditors.origin.${origin}`)}</Badge>
                {!profile.enabled ? <Badge variant="outline">{t("auditors.state.off")}</Badge> : null}
                {profile.blocking ? <Badge variant="outline">{t("auditors.state.blocking")}</Badge> : null}
                {profile.warnings?.length ? <Badge variant="outline" className="border-amber-600 text-amber-900 dark:border-amber-400 dark:text-amber-200">{t("auditors.state.problems", { count: profile.warnings.length })}</Badge> : null}
              </span>
              <AuditorSummary profile={profile} className="mt-1" />
            </button>
            <div className="mt-2 flex items-center gap-2">
              <Switch checked={profile.enabled} disabled={busy} onCheckedChange={() => onToggle(profile)} aria-label={t("auditors.toggle", { name })} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
