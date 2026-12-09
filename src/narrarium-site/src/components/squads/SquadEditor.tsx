import "@/i18n/squads";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronUp } from "lucide-react";
import { SQUAD_FAMILIES, SQUAD_NAME_MAX, SQUAD_DESCRIPTION_MAX, stageOf, type Squad, type SquadFamily, type SquadProblem, type SquadRoster, type StageKind } from "narrarium-engine";
import { Textarea } from "@/components/ui/textarea";
import { Field, FIELD, Problems } from "@/components/squads/fields";
import { LineupEditor } from "@/components/squads/LineupEditor";
import { RoundExplainer } from "@/components/squads/RoundExplainer";
import { problemsAt } from "@/components/squads/squadDraft";
import { cn } from "@/lib/utils";

export interface SquadEditorProps {
  bookId: string;
  squad: Squad;
  roster: SquadRoster;
  squads: readonly Squad[];
  problems: readonly SquadProblem[];
  readOnly: boolean;
  /** The family can be chosen only while the squad is new. */
  familyLocked: boolean;
  onChange: (squad: Squad) => void;
}

const KINDS: readonly StageKind[] = ["create", "validate"];

/**
 * The editor of one squad: its name, description and family, then the two lineups (Create and Validate) in tabs — who takes part, the rounds, what passes, who decides, the advanced fields —
 * with the round in words beside them, live: it is the explainer of the draft as it stands, not of what is saved. No profile is edited here: each chosen member is a chip that opens its own page.
 */
export function SquadEditor({ bookId, squad, roster, squads, problems, readOnly, familyLocked, onChange }: SquadEditorProps) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<StageKind>("create");
  const [explainerOpen, setExplainerOpen] = useState(false);
  const tabsId = useId();
  const panelId = `${tabsId}-panel`;
  const stage = stageOf(squad.family, kind);
  const move = (next: StageKind) => setKind(next);

  return (
    <div className="min-w-0 space-y-4" data-squad-editor={squad.id}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <Field label={t("squads.editor.name")} problems={problemsAt(problems, "", "name")}>
          {(props) => <input {...props} type="text" maxLength={SQUAD_NAME_MAX + 20} className={FIELD} disabled={readOnly} value={squad.name} onChange={(event) => onChange({ ...squad, name: event.target.value })} />}
        </Field>
        <Field label={t("squads.editor.family")} hint={familyLocked ? t("squads.editor.familyLocked") : undefined} problems={problemsAt(problems, "", "family")}>
          {(props) => (
            <select {...props} className={FIELD} disabled={readOnly || familyLocked} value={squad.family} onChange={(event) => onChange({ ...squad, family: event.target.value as SquadFamily })}>
              {SQUAD_FAMILIES.map((family) => <option key={family} value={family}>{t(`squads.family.${family}`)}</option>)}
            </select>
          )}
        </Field>
      </div>
      <Field label={t("squads.editor.description")} hint={t("squads.editor.descriptionHelp")} problems={problemsAt(problems, "", "description")}>
        {(props) => <Textarea {...props} rows={2} maxLength={SQUAD_DESCRIPTION_MAX + 50} className="min-h-16 text-sm" disabled={readOnly} value={squad.description} onChange={(event) => onChange({ ...squad, description: event.target.value })} />}
      </Field>
      <Problems id={`${tabsId}-id-problems`} problems={problemsAt(problems, "", "id")} />

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          <div role="tablist" aria-label={t("squads.editor.tabs")} className="inline-flex rounded-lg border border-layer bg-muted/40 p-1">
            {KINDS.map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                id={`${tabsId}-${entry}`}
                aria-selected={kind === entry}
                aria-controls={panelId}
                tabIndex={kind === entry ? 0 : -1}
                data-squad-tab={entry}
                onClick={() => move(entry)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                    event.preventDefault();
                    const next = entry === "create" ? "validate" : "create";
                    move(next);
                    document.getElementById(`${tabsId}-${next}`)?.focus();
                  }
                }}
                className={cn("min-h-11 rounded-md px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9", kind === entry ? "border border-layer bg-background text-foreground shadow-sm" : "border border-transparent text-muted-foreground hover:text-foreground")}
              >
                {t(`squads.kind.${entry}`)}
                {problems.some((problem) => problem.path.startsWith(`${entry}.`) && problem.severity === "error") && <span className="ml-1 text-destructive" aria-hidden="true">•</span>}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{t(`squads.editor.${kind}Note`)}</p>
          {squad.family === "writing" && kind === "create" && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-900 dark:text-amber-200" data-squad-writing-note="">{t("squads.editor.writingCreateNote")}</p>}
          <div role="tabpanel" id={panelId} aria-labelledby={`${tabsId}-${kind}`} tabIndex={0} className="min-w-0 focus-visible:outline-none">
            <LineupEditor key={kind} bookId={bookId} squad={squad} kind={kind} roster={roster} problems={problems} readOnly={readOnly} onChange={onChange} />
          </div>
        </div>
        <aside aria-label={t("squads.editor.explainer")} className={cn("sticky bottom-0 z-10 min-w-0 lg:bottom-auto lg:top-4 lg:self-start", "rounded-xl border border-layer bg-card shadow-sm")}>
          <button type="button" aria-expanded={explainerOpen} onClick={() => setExplainerOpen((value) => !value)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
            <span className="min-w-0 flex-1">{t("squads.editor.explainer")}</span>
            <ChevronUp className={cn("h-4 w-4 motion-safe:transition-transform", explainerOpen && "rotate-180")} aria-hidden="true" />
          </button>
          <div className={cn("max-h-[60vh] overflow-y-auto p-3 lg:block lg:max-h-[calc(100vh-6rem)]", explainerOpen ? "block" : "hidden")}>
            <RoundExplainer bookId={bookId} stage={stage} squadId={squad.id} squad={squad} squads={squads} roster={roster} units={1} />
          </div>
        </aside>
      </div>
    </div>
  );
}
