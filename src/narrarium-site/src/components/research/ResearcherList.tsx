import { useTranslation } from "react-i18next";
import { Telescope } from "lucide-react";
import type { ResearcherProfile } from "narrarium-engine";
import "@/i18n/researchers";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** Where a researcher comes from: built-in, a built-in one this book changes, or the author's own. */
export function researcherOrigin(profile: ResearcherProfile, changed: boolean): "builtin" | "changed" | "own" {
  if (!profile.builtin) return "own";
  return changed ? "changed" : "builtin";
}

/**
 * The researchers of the book, each with its name, what it is for, where it comes from, whether it is on, its problems and its modes; a switch turns
 * it on or off without deleting anything.
 */
export function ResearcherList({ researchers, selectedId, changed, busy, onSelect, onToggle }: {
  researchers: readonly ResearcherProfile[];
  selectedId: string;
  /** The ids of the built-in researchers this book changes. */
  changed: ReadonlySet<string>;
  busy: boolean;
  onSelect: (profile: ResearcherProfile) => void;
  onToggle: (profile: ResearcherProfile) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("researchers.list")} className="space-y-2">
      {researchers.map((profile) => {
        const selected = profile.id === selectedId;
        return (
          <li key={profile.id} className={cn("rounded-xl border p-3", selected ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40", !profile.enabled && "opacity-80")}>
            <button type="button" className="w-full min-w-0 text-left" aria-current={selected ? "true" : undefined} onClick={() => onSelect(profile)}>
              <span className="flex items-center gap-2">
                <Telescope className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{profile.name}</span>
              </span>
              {profile.description ? <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{profile.description}</span> : null}
              <span className="mt-2 flex flex-wrap gap-1">
                <Badge variant="secondary">{t(`researchers.origin.${researcherOrigin(profile, changed.has(profile.id))}`)}</Badge>
                {!profile.enabled ? <Badge variant="outline">{t("researchers.state.off")}</Badge> : null}
                {profile.warnings?.length ? <Badge variant="outline" className="border-amber-600 text-amber-900 dark:border-amber-400 dark:text-amber-200">{t("researchers.state.problems", { count: profile.warnings.length })}</Badge> : null}
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t("researchers.modesShort", { list: profile.modes.map((mode) => t(`researchers.modes.${mode}`)).join(", ") })}</span>
            </button>
            <div className="mt-2 flex items-center gap-2">
              <Switch checked={profile.enabled} disabled={busy} onCheckedChange={() => onToggle(profile)} aria-label={t("researchers.toggle", { name: profile.name })} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
