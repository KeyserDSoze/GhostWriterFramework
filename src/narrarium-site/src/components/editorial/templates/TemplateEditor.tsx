import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EDITORIAL_MAX_CALLS, EDITORIAL_MAX_RESEARCH, EDITORIAL_MAX_ROUNDS, EDITORIAL_OBJECTIVE_MAX_CHARS, EDITORIAL_TEMPLATE_DESCRIPTION_MAX, EDITORIAL_TEMPLATE_NAME_MAX, type EditorialPresetId } from "narrarium-engine";
import "@/i18n/editorial";
import "@/i18n/editorialTemplates";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CheckRow, FIELD_CLASS, NumberSelect, Problem, RadioCard, Section, TextField, describedBy } from "@/components/editorial/formParts";
import { formatWhole } from "@/autopilot/format";
import { APPLY_POLICIES, PRESET_GROUPS, RESEARCH_DEPTHS, auditorChoices, formMaterializer, type EditorialFormContext, type EditorialRunForm } from "@/editorial/form";
import { commonModes, offeredFor, type TemplateDraft, type TemplateProblem } from "@/editorial/runTemplates";
import { useMoney } from "@/costs/useMoney";

export interface TemplateEditorProps {
  draft: TemplateDraft;
  context: EditorialFormContext;
  /** A built-in preset: every field is shown and none can be changed. */
  readOnly: boolean;
  problems: readonly TemplateProblem[];
  onChange: (draft: TemplateDraft) => void;
  /** Another kind to preview the settings for (a built-in preset reads differently for each family of kinds). */
  onPreviewKind: (kind: EditorialPresetId) => void;
  /** The estimate, under the participants. */
  estimate: ReactNode;
}

const toggle = (list: readonly string[], value: string, on: boolean) => (on ? [...list.filter((entry) => entry !== value), value] : list.filter((entry) => entry !== value));

/**
 * The editor of a run preset: the fields of the launcher that a preset fixes (the rounds, the Director's vote, who takes part, the objective, what happens to the result, the
 * limits, the research, the author's notes), with the name, the description and the kinds of work it is for. The fields are the launcher's (`formParts`), and every problem the
 * engine finds (`templateProblems`) is said next to its field. A built-in preset is shown whole and read-only.
 */
export function TemplateEditor({ draft, context, readOnly, problems, onChange, onPreviewKind, estimate }: TemplateEditorProps) {
  const { t } = useTranslation();
  const uid = useId();
  const money = useMoney();
  const { form } = draft;
  const kind = draft.previewKind;
  const change = (patch: Partial<EditorialRunForm>) => onChange({ ...draft, form: { ...draft.form, ...patch } });
  const room = offeredFor(kind, context);
  const guardiansOn = form.guardians.length > 0 && room.guardians.some((profile) => form.guardians.includes(room.teamRef(profile)));
  const readersOn = room.readers.some((reader) => form.readers.includes(reader.slug));
  const auditorList = auditorChoices({ preset: kind, scopeKind: form.scopeKind }, context);
  const materializer = formMaterializer({ preset: kind, mode: draft.mode || form.mode });
  const modes = commonModes(draft.kinds);
  const noLimits = form.maxCalls.trim() === "" && form.maxCost.trim() === "";

  const words = (problem: TemplateProblem) => (problem.source === "template"
    ? t(`editorialTemplates.problems.${problem.key}`, problem.values)
    : t(`editorialRuns.problems.${problem.key}`, typeof problem.values.kind === "string" ? { ...problem.values, kind: t(`editorialRuns.problems.kinds.${problem.values.kind}`, { defaultValue: problem.values.kind }) } : problem.values));
  const problemOf = (field: TemplateProblem["field"]): string | null => {
    const texts = problems.filter((problem) => problem.field === field).map(words);
    return texts.length ? texts.join(" ") : null;
  };
  const targetProblem = problemOf("targets");

  const toggleKind = (id: EditorialPresetId, on: boolean) => {
    const kinds = on ? [...draft.kinds.filter((entry) => entry !== id), id] : draft.kinds.filter((entry) => entry !== id);
    const previewKind = kinds.includes(draft.previewKind) ? draft.previewKind : kinds[0] ?? draft.previewKind;
    const mode = draft.mode && commonModes(kinds).includes(draft.mode) ? draft.mode : "";
    onChange({ ...draft, kinds, previewKind, mode, form: { ...draft.form, preset: previewKind } });
  };

  return (
    <div data-template-editor="" data-template-readonly={readOnly ? "" : undefined} className="min-w-0 space-y-5">
      {readOnly && <p data-template-readonly-note="" className="rounded-lg border border-layer bg-muted/40 p-3 text-sm">{t("editorialTemplates.readonly")}</p>}
      {draft.kinds.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 sm:max-w-md">
          <Label htmlFor={`${uid}-preview`} className="text-sm font-medium">{t("editorialTemplates.editor.previewKind")}</Label>
          <select id={`${uid}-preview`} value={kind} className={FIELD_CLASS} aria-describedby={`${uid}-preview-hint`} onChange={(event) => onPreviewKind(event.target.value as EditorialPresetId)}>
            {draft.kinds.map((id) => <option key={id} value={id}>{t(`editorialRuns.preset.${id}.label`)}</option>)}
          </select>
          <p id={`${uid}-preview-hint`} className="text-xs text-muted-foreground">{t("editorialTemplates.editor.previewKindHint")}</p>
        </div>
      )}
      <fieldset disabled={readOnly} className="min-w-0 space-y-5 border-0 p-0">
        <legend className="sr-only">{t("editorialTemplates.editor.title")}</legend>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${uid}-name`} className="text-sm font-medium">{t("editorialTemplates.editor.name")}</Label>
          <Input
            id={`${uid}-name`}
            value={draft.name}
            maxLength={EDITORIAL_TEMPLATE_NAME_MAX + 20}
            autoComplete="off"
            aria-invalid={problemOf("name") ? true : undefined}
            aria-describedby={describedBy(`${uid}-name-hint`, problemOf("name") && `${uid}-name-problem`)}
            className="h-11 sm:h-9"
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
          <p id={`${uid}-name-hint`} className="text-xs text-muted-foreground">{t("editorialTemplates.editor.nameHint")}</p>
          <Problem id={`${uid}-name-problem`} text={problemOf("name")} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${uid}-description`} className="text-sm font-medium">{t("editorialTemplates.editor.description")}</Label>
          <Textarea
            id={`${uid}-description`}
            rows={2}
            value={draft.description}
            aria-invalid={problemOf("description") ? true : undefined}
            aria-describedby={describedBy(`${uid}-description-hint`, problemOf("description") && `${uid}-description-problem`)}
            onChange={(event) => onChange({ ...draft, description: event.target.value })}
          />
          <p id={`${uid}-description-hint`} className="text-xs text-muted-foreground">{t("editorialTemplates.editor.descriptionHint")} ({formatWhole(draft.description.trim().length)}/{formatWhole(EDITORIAL_TEMPLATE_DESCRIPTION_MAX)})</p>
          <Problem id={`${uid}-description-problem`} text={problemOf("description")} />
        </div>
      </div>

      <Section id={`${uid}-kinds`} legend={t("editorialTemplates.editor.kinds")}>
        <p className="text-xs text-muted-foreground">{t("editorialTemplates.editor.kindsHint")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {PRESET_GROUPS.map((group) => (
            <fieldset key={group.id} className="min-w-0 space-y-0.5">
              <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(`editorialRuns.presetGroup.${group.id}`)}</legend>
              {group.presets.map((id) => (
                <CheckRow key={id} id={`${uid}-kind-${id}`} label={t(`editorialRuns.preset.${id}.label`)} hint={t(`editorialRuns.preset.${id}.hint`)} checked={draft.kinds.includes(id)} onChange={(on) => toggleKind(id, on)} />
              ))}
            </fieldset>
          ))}
        </div>
        <Problem id={`${uid}-kinds-problem`} text={problemOf("kinds")} />
      </Section>

      {draft.kinds.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${uid}-mode`} className="text-sm font-medium">{t("editorialTemplates.editor.mode")}</Label>
            <select id={`${uid}-mode`} value={draft.mode} className={FIELD_CLASS} aria-describedby={describedBy(`${uid}-mode-hint`, problemOf("mode") && `${uid}-mode-problem`)} onChange={(event) => onChange({ ...draft, mode: event.target.value as TemplateDraft["mode"] })}>
              <option value="">{t("editorialTemplates.editor.modeEach")}</option>
              {modes.map((mode) => <option key={mode} value={mode}>{t(`editorialRuns.mode.${mode}.label`)}</option>)}
            </select>
            <p id={`${uid}-mode-hint`} className="text-xs text-muted-foreground">{t("editorialTemplates.editor.modeHint")}</p>
            <Problem id={`${uid}-mode-problem`} text={problemOf("mode")} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={`${uid}-objective`} className="text-sm font-semibold">{t("editorialRuns.dialog.objective.label")}</Label>
        <Textarea
          id={`${uid}-objective`}
          rows={3}
          value={form.objective}
          aria-invalid={problemOf("objective") ? true : undefined}
          aria-describedby={describedBy(`${uid}-objective-hint`, problemOf("objective") && `${uid}-objective-problem`)}
          onChange={(event) => change({ objective: event.target.value })}
        />
        <p id={`${uid}-objective-hint`} className="text-xs text-muted-foreground">{t("editorialTemplates.editor.objectiveHint")} ({formatWhole(form.objective.trim().length)}/{formatWhole(EDITORIAL_OBJECTIVE_MAX_CHARS)})</p>
        <Problem id={`${uid}-objective-problem`} text={problemOf("objective")} />
      </div>

      <Section id={`${uid}-rounds-section`} legend={t("editorialRuns.dialog.rounds.legend")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberSelect id={`${uid}-rounds`} label={t("editorialRuns.dialog.rounds.count")} value={form.rounds} min={1} max={EDITORIAL_MAX_ROUNDS} hint={t("editorialRuns.dialog.rounds.countHint", { max: EDITORIAL_MAX_ROUNDS })} problem={problemOf("rounds")} onChange={(value) => change({ rounds: value })} />
          <div className="grid gap-2">
            <RadioCard id={`${uid}-round-up-to`} name={`${uid}-round-mode`} checked={form.roundMode === "up-to"} label={t("editorialRuns.dialog.rounds.upTo")} hint={t("editorialRuns.dialog.rounds.upToHint")} onChange={() => change({ roundMode: "up-to" })} />
            <RadioCard id={`${uid}-round-exact`} name={`${uid}-round-mode`} checked={form.roundMode === "exact"} label={t("editorialRuns.dialog.rounds.exact")} hint={t("editorialRuns.dialog.rounds.exactHint")} onChange={() => change({ roundMode: "exact" })} />
          </div>
        </div>
        <CheckRow
          id={`${uid}-final`}
          label={t("editorialRuns.dialog.rounds.final")}
          hint={materializer ? t("editorialRuns.dialog.rounds.finalHint") : t("editorialRuns.dialog.rounds.finalNone")}
          checked={materializer !== null && form.forceFinalDecision}
          disabled={materializer === null}
          onChange={(checked) => change({ forceFinalDecision: checked })}
        />
        <div className="sm:max-w-sm">
          <NumberSelect
            id={`${uid}-reader-rounds`}
            label={t("editorialRuns.dialog.rounds.readerRounds")}
            value={form.readerRounds}
            min={0}
            max={EDITORIAL_MAX_ROUNDS}
            emptyLabel={t("editorialRuns.dialog.rounds.readerRoundsPlaceholder")}
            hint={readersOn ? t("editorialRuns.dialog.rounds.readerRoundsHint", { max: EDITORIAL_MAX_ROUNDS }) : t("editorialRuns.dialog.participants.noReaders")}
            disabled={!readersOn}
            problem={problemOf("readerRounds")}
            onChange={(value) => change({ readerRounds: value })}
          />
        </div>
      </Section>

      <Section id={`${uid}-targets`} legend={t("editorialRuns.dialog.targets.legend")}>
        <div className="sm:max-w-sm">
          <NumberSelect id={`${uid}-target-score`} label={t("editorialRuns.dialog.targets.score")} value={form.targetScore} min={1} max={10} step={0.5} emptyLabel={t("editorialRuns.dialog.targets.scorePlaceholder", { score: 8 })} hint={t("editorialRuns.dialog.targets.scoreHint")} problem={targetProblem} onChange={(value) => change({ targetScore: value })} />
        </div>
        <p className="text-xs text-muted-foreground">{t("editorialTemplates.editor.ignoredCriteria")}</p>
      </Section>

      <Section id={`${uid}-participants`} legend={t("editorialRuns.dialog.participants.legend")}>
        <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.hint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {([["provocateur", "provocateurs", room.provocateurs], ["guardian", "guardians", room.guardians]] as const).map(([family, key, offered]) => (
            <fieldset key={family} id={`${uid}-family-${family}`} className="min-w-0 space-y-1">
              <legend className="text-sm font-medium">{t(`editorialRuns.dialog.participants.${key}`)}</legend>
              <p className="text-xs text-muted-foreground">{t(`editorialRuns.dialog.participants.${key}Hint`)}</p>
              {offered.length === 0 && <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.participants.noneOfGroup")}</p>}
              {offered.map((profile) => (
                <CheckRow key={profile.id} id={`${uid}-${family}-${profile.slug}`} label={profile.name} hint={profile.mandate} checked={form[key].includes(room.teamRef(profile))} onChange={(on) => change({ [key]: toggle(form[key], room.teamRef(profile), on) })} />
              ))}
            </fieldset>
          ))}
        </div>
        <CheckRow id={`${uid}-guardian-dialogue`} label={t("editorialRuns.dialog.participants.guardianDialogue")} hint={t("editorialRuns.dialog.participants.guardianDialogueHint")} checked={guardiansOn && form.guardianDialogue} disabled={!guardiansOn} onChange={(checked) => change({ guardianDialogue: checked })} />
        <fieldset id={`${uid}-readers`} className="min-w-0 space-y-1">
          <legend className="text-sm font-medium">{t("editorialRuns.dialog.participants.readers")}</legend>
          <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.readersHint")}</p>
          {room.readers.length === 0
            ? <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.participants.noReaders")}</p>
            : <div className="grid gap-x-4 sm:grid-cols-2">{room.readers.map((reader) => (
              <CheckRow key={reader.id} id={`${uid}-reader-${reader.slug}`} label={reader.name} hint={reader.description} checked={form.readers.includes(reader.slug)} onChange={(on) => change({ readers: toggle(form.readers, reader.slug, on) })} />
            ))}</div>}
          {readersOn && <CheckRow id={`${uid}-idea-review`} label={t("editorialRuns.dialog.participants.ideaReview")} hint={t("editorialRuns.dialog.participants.ideaReviewHint")} checked={form.readerIdeaReview} onChange={(checked) => change({ readerIdeaReview: checked })} />}
        </fieldset>
        {auditorList.offered.length > 0 && (
          <fieldset id={`${uid}-auditors`} className="min-w-0 space-y-1">
            <legend className="text-sm font-medium">{t("editorialRuns.dialog.auditors.legend")}</legend>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.auditors.hint")}</p>
            <div className="grid gap-x-4 sm:grid-cols-2">{auditorList.offered.map(({ profile }) => (
              <CheckRow key={profile.id} id={`${uid}-auditor-${profile.slug}`} label={profile.name} hint={profile.description} checked={form.auditors.includes(profile.id)} onChange={(on) => change({ auditors: toggle(form.auditors, profile.id, on) })} />
            ))}</div>
          </fieldset>
        )}
        <CheckRow id={`${uid}-researcher`} label={t("editorialRuns.dialog.participants.researcher")} hint={t("editorialRuns.dialog.participants.researcherHint")} checked={form.researcher} onChange={(checked) => change({ researcher: checked })} />
        {form.researcher && (
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberSelect id={`${uid}-research-max`} label={t("editorialRuns.dialog.participants.researchMax")} value={form.researchMax} min={0} max={EDITORIAL_MAX_RESEARCH} hint={t("editorialRuns.dialog.participants.researchMaxHint", { max: EDITORIAL_MAX_RESEARCH })} problem={problemOf("research")} onChange={(value) => change({ researchMax: value })} />
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={`${uid}-depth`} className="text-sm font-medium">{t("editorialRuns.dialog.participants.depth")}</Label>
              <select id={`${uid}-depth`} value={form.researchDepth} className={FIELD_CLASS} onChange={(event) => change({ researchDepth: event.target.value as EditorialRunForm["researchDepth"] })}>
                {RESEARCH_DEPTHS.map((depth) => <option key={depth} value={depth}>{t(`editorialRuns.depth.${depth}`)}</option>)}
              </select>
            </div>
          </div>
        )}
        <Problem id={`${uid}-participants-problem`} text={problemOf("participants")} />
      </Section>

      <Section id={`${uid}-inputs`} legend={t("editorialRuns.dialog.inputs.legend")}>
        <CheckRow id={`${uid}-annotations`} label={t("editorialRuns.dialog.inputs.annotationsMany")} hint={t("editorialRuns.dialog.inputs.annotationsManyHint")} checked={form.annotations} onChange={(checked) => change({ annotations: checked })} />
        <p className="text-xs text-muted-foreground">{t("editorialTemplates.editor.ignoredScope")}</p>
      </Section>

      <Section id={`${uid}-apply`} legend={t("editorialRuns.dialog.apply.legend")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {APPLY_POLICIES.map((policy) => (
            <RadioCard key={policy} id={`${uid}-apply-${policy}`} name={`${uid}-apply`} checked={form.apply === policy} label={t(`editorialRuns.apply.${policy}.label`)} hint={t(`editorialRuns.apply.${policy}.hint`)} onChange={() => change({ apply: policy })} />
          ))}
        </div>
        <Problem id={`${uid}-apply-problem`} text={problemOf("apply")} />
      </Section>

      <Section legend={t("editorialRuns.dialog.budget.legend")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id={`${uid}-max-calls`} label={t("editorialRuns.dialog.budget.maxCalls")} value={form.maxCalls} placeholder={t("editorialRuns.dialog.budget.maxCallsPlaceholder")} hint={t("editorialRuns.dialog.budget.maxCallsHint", { max: formatWhole(EDITORIAL_MAX_CALLS) })} problem={problemOf("maxCalls")} note={noLimits && `${uid}-no-limits`} onChange={(value) => change({ maxCalls: value })} />
          <TextField id={`${uid}-max-cost`} label={t("editorialRuns.dialog.budget.maxCost", { currency: money.display })} value={form.maxCost} placeholder={t("editorialRuns.dialog.budget.maxCostPlaceholder")} hint={t("editorialRuns.dialog.budget.maxCostHint")} problem={problemOf("maxCost")} note={noLimits && `${uid}-no-limits`} onChange={(value) => change({ maxCost: value })} />
        </div>
        {noLimits && <p id={`${uid}-no-limits`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.budget.noLimits")}</p>}
      </Section>

      </fieldset>
      <div className="min-w-0">{estimate}</div>
    </div>
  );
}
