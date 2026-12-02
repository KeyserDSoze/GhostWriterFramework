import { useTranslation } from "react-i18next";
import { Telescope } from "lucide-react";
import type { ResearcherProfile } from "narrarium-engine";
import "@/i18n/researchers";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** Where a researcher comes from, as the list and the editor say it (the layers: built-in → account → saga → book). */
export type ResearcherOriginKind = "builtin" | "changed" | "own" | "changedHere" | "ownHere" | "account" | "saga" | "book";

/**
 * Where a researcher comes from, seen from the layer the page changes: defined by this layer (`own`, `ownHere`), a researcher of the layers below that
 * this layer changes (`changed` for a built-in one in the book, `changedHere`), or one this layer leaves as the layer below says it (`builtin`, `account`,
 * `saga`). Without a layer: the book's, as the page said it before the account and the saga had layers.
 */
export function researcherOrigin(profile: ResearcherProfile, changed: boolean, options: { layer?: "book" | "saga" | "account"; fileHere?: boolean; below?: boolean } = {}): ResearcherOriginKind {
  const layer = options.layer ?? "book";
  const below = options.below ?? profile.builtin;
  const fileHere = options.fileHere ?? (changed || !profile.builtin);
  if (fileHere && !below) return layer === "book" ? "own" : "ownHere";
  if (fileHere) return layer === "book" && profile.builtin && (profile.source === "book" || profile.source === undefined) && changed ? "changed" : "changedHere";
  if (profile.source === "account" || profile.source === "saga" || profile.source === "book") return profile.source;
  return "builtin";
}

/**
 * The researchers of the book, each with its name, what it is for, where it comes from, whether it is on, its problems and its modes; a switch turns
 * it on or off without deleting anything.
 */
export function ResearcherList({ researchers, selectedId, changed, busy, onSelect, onToggle, originOf }: {
  researchers: readonly ResearcherProfile[];
  selectedId: string;
  /** The ids of the built-in researchers this book changes. */
  changed: ReadonlySet<string>;
  busy: boolean;
  onSelect: (profile: ResearcherProfile) => void;
  onToggle: (profile: ResearcherProfile) => void;
  /** Where each one comes from, seen from the layer the page changes (absent: the book's). */
  originOf?: (profile: ResearcherProfile) => ResearcherOriginKind;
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
                <Badge variant="secondary" data-researcher-origin={originOf ? originOf(profile) : researcherOrigin(profile, changed.has(profile.id))}>{t(`researchers.origin.${originOf ? originOf(profile) : researcherOrigin(profile, changed.has(profile.id))}`)}</Badge>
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
