import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";
import { IDEA_STATUSES } from "narrarium-engine";
import "@/i18n/memory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMPTY_MEMORY_FILTERS, type MemoryFilters as Filters } from "@/memory/memoryModel";
import { roleWords } from "@/memory/memoryWords";

const SELECT = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm sm:h-9";

/** The values each filter offers, from the records of the memory. */
export interface MemoryFilterOptions {
  roles: string[];
  profiles: Array<{ slug: string; name: string }>;
  runs: Array<{ runId: string; label: string }>;
  /** Whether some record does not come from an editorial run. */
  outsideRuns: boolean;
  rounds: number[];
  targets: string[];
}

export interface MemoryFiltersProps {
  filters: Filters;
  options: MemoryFilterOptions;
  onChange: (filters: Filters) => void;
}

/** The filters of the editorial memory: words, where (journal or archive), status, kind, agent and profile, run and round, and what a record is about. */
export function MemoryFilters({ filters, options, onChange }: MemoryFiltersProps) {
  const { t } = useTranslation();
  const id = useId();
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const active = Object.entries(filters).some(([key, value]) => value !== EMPTY_MEMORY_FILTERS[key as keyof Filters]);
  const targetLabel = (target: string): string => {
    if (target === "book") return t("editorialMemory.filters.book");
    const chapter = /^chapter:(\d+)$/.exec(target);
    if (chapter) return t("editorialMemory.filters.chapter", { number: Number(chapter[1]) });
    const scene = /^scene:(\d+)\.(\d+)$/.exec(target);
    if (scene) return t("editorialMemory.filters.scene", { chapter: Number(scene[1]), scene: Number(scene[2]) });
    return target.replace(/^ref:/, "");
  };
  const select = (key: keyof Filters, label: string, entries: Array<[string, string]>) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={`${id}-${key}`} className="text-xs font-medium">{label}</Label>
      <select id={`${id}-${key}`} value={filters[key]} className={SELECT} onChange={(event) => set({ [key]: event.target.value, ...(key === "role" ? { profile: "" } : key === "run" ? { round: "" } : {}) } as Partial<Filters>)}>
        {entries.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </div>
  );

  return (
    <div role="group" aria-labelledby={`${id}-title`} data-memory-filters="" className="space-y-3 rounded-xl border border-layer bg-card p-3">
      <h3 id={`${id}-title`} className="sr-only">{t("editorialMemory.filters.title")}</h3>
      <div className="space-y-1">
        <Label htmlFor={`${id}-query`} className="text-xs font-medium">{t("editorialMemory.filters.search")}</Label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id={`${id}-query`} type="search" value={filters.query} className="h-11 pl-8 sm:h-9" onChange={(event) => set({ query: event.target.value })} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {select("where", t("editorialMemory.filters.where"), [["all", t("editorialMemory.filters.whereAll")], ["journal", t("editorialMemory.filters.whereJournal")], ["archive", t("editorialMemory.filters.whereArchive")]])}
        {select("status", t("editorialMemory.filters.status"), [["", t("editorialMemory.filters.anyStatus")], ...IDEA_STATUSES.map((status): [string, string] => [status, t(`editorialMemory.status.${status}`)])])}
        {select("kind", t("editorialMemory.filters.kind"), [["", t("editorialMemory.filters.anyKind")], ["idea", t("editorialMemory.filters.ideas")], ["finding", t("editorialMemory.filters.findings")]])}
        {select("target", t("editorialMemory.filters.target"), [["", t("editorialMemory.filters.anyTarget")], ...options.targets.map((target): [string, string] => [target, targetLabel(target)])])}
        {select("role", t("editorialMemory.filters.role"), [["", t("editorialMemory.filters.anyRole")], ...options.roles.map((role): [string, string] => [role, roleWords(t, role)])])}
        {select("profile", t("editorialMemory.filters.profile"), [["", t("editorialMemory.filters.anyProfile")], ...options.profiles.map((profile): [string, string] => [profile.slug, profile.name])])}
        {select("run", t("editorialMemory.filters.run"), [
          ["", t("editorialMemory.filters.anyRun")],
          ...(options.outsideRuns ? [["none", t("editorialMemory.filters.noRun")] as [string, string]] : []),
          ...options.runs.map((run): [string, string] => [run.runId, run.label]),
        ])}
        {select("round", t("editorialMemory.filters.round"), [["", t("editorialMemory.filters.anyRound")], ...options.rounds.map((round): [string, string] => [String(round), t("editorialMemory.filters.roundN", { round })])])}
      </div>
      {active && (
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(EMPTY_MEMORY_FILTERS)}>
          <X className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.filters.clear")}
        </Button>
      )}
    </div>
  );
}
