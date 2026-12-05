import {
  EDITORIAL_PRESETS,
  builtinEditorialTemplates,
  editorialPreset,
  editorialTemplateRequest,
  normalizeEditorialTemplate,
  placeholderEditorialScope,
  resolveEditorialConfig,
  validateEditorialTemplate,
  type EditorialMode,
  type EditorialPresetId,
  type EditorialRunTemplate,
  type ResolvedEditorialConfig,
} from "narrarium-engine";
import { liveAccountTemplates, newTemplateId, type EditorialTemplateAccountSettings, type StoredEditorialTemplate } from "@/editorial/accountTemplates";
import {
  PREVIEW_RUN_ID,
  auditorChoices,
  classifyProblem,
  formOfConfig,
  initialRunForm,
  offeredReaders,
  requestOf,
  teamChoices,
  teamRef,
  type EditorialFormContext,
  type EditorialFormProblem,
  type EditorialRunForm,
  type ScopeLabeler,
} from "@/editorial/form";

/**
 * The run presets («Giri preimpostati») in the interface: the built-in templates of the engine and the author's own (`settings.editorialTemplates`), a template as the
 * fields of the launcher (to fill the launcher from it, and to edit it in the page of the presets) and back, and what is wrong with one, said by field. The engine
 * checks everything (`validateEditorialTemplate`, `resolveEditorialConfig`); nothing is checked a second time here.
 */

const AT = "2026-01-01T00:00:00.000Z";

/** The scope of a template is nothing: the labels of the request the page makes are never shown. */
const NO_LABELS: ScopeLabeler = { saga: () => "", book: () => "", chapter: () => "", scene: () => "" };

/** The author's templates, as the account keeps them, read (what is not a template is left out). */
export function accountTemplatesOf(settings: { editorialTemplates?: EditorialTemplateAccountSettings }): EditorialRunTemplate[] {
  return liveAccountTemplates(settings.editorialTemplates).flatMap((entry) => {
    const template = normalizeEditorialTemplate({ ...entry.template, id: entry.id });
    return template ? [template] : [];
  });
}

/** Every template of the author: the built-in ones in her language, then her own. */
export function allTemplates(settings: { editorialTemplates?: EditorialTemplateAccountSettings }, language?: string): EditorialRunTemplate[] {
  return [...builtinEditorialTemplates(language), ...accountTemplatesOf(settings)];
}

/** The template as the engine resolves it for a kind of work (on a placeholder scope: what a template fixes does not depend on the part of the book). */
export function resolveTemplate(template: EditorialRunTemplate, kind: EditorialPresetId): ResolvedEditorialConfig {
  return resolveEditorialConfig({ request: editorialTemplateRequest(template, kind, placeholderEditorialScope(kind)), runId: PREVIEW_RUN_ID, now: AT, createdBy: "author" });
}

/** The template as the fields of the launcher for a kind of work, with the participants the book does not offer left out. */
export function formOfTemplate(template: EditorialRunTemplate, kind: EditorialPresetId, context: EditorialFormContext): EditorialRunForm {
  const form = formOfConfig(resolveTemplate(template, kind).config, context);
  const auditors = new Set(auditorChoices(form, context).offered.map((choice) => choice.profile.id));
  return { ...form, auditors: form.auditors.filter((id) => auditors.has(id)), template: template.id };
}

/** The participants a template asks for that the book does not offer (turned off, not of this kind's workflow, missing): how many were left out of the form. */
export function leftOutByBook(template: EditorialRunTemplate, kind: EditorialPresetId, context: EditorialFormContext): number {
  const { config } = resolveTemplate(template, kind);
  const form = formOfTemplate(template, kind, context);
  const asked = config.participants;
  return (asked.readers.length - form.readers.length) + (asked.provocateurs.length - form.provocateurs.length) + (asked.guardians.length - form.guardians.length) + (asked.auditors.length - form.auditors.length);
}

/**
 * The launcher's form with a template applied: everything the template fixes (and the kind's defaults for what it does not) replaces what the form had, the part of the book
 * and the human input are kept (they are the run's, never the template's), and so is the objective when the template says none. The form remembers where it came from.
 */
export function applyTemplate(form: EditorialRunForm, template: EditorialRunTemplate, context: EditorialFormContext): { form: EditorialRunForm; left: number } {
  const filled = formOfTemplate(template, form.preset, context);
  return {
    form: {
      ...filled,
      scopeKind: form.scopeKind,
      chapter: form.chapter,
      scene: form.scene,
      versions: form.versions,
      feedback: form.feedback,
      objective: template.request.objective !== undefined ? template.request.objective : form.objective,
      annotations: template.request.inputs?.annotations ?? form.annotations,
    },
    left: leftOutByBook(template, form.preset, context),
  };
}

/** What the page edits: a template as the launcher's fields for the kind it is previewed for, with the fields only a template has. */
export interface TemplateDraft {
  id: string;
  name: string;
  description: string;
  kinds: EditorialPresetId[];
  /** `""`: each kind works in its own mode. */
  mode: "" | EditorialMode;
  /** The launcher's fields, for `previewKind`. */
  form: EditorialRunForm;
  /** The kind the estimate and the lists of participants are for: one of `kinds`. */
  previewKind: EditorialPresetId;
}

export function newTemplateDraft(context: EditorialFormContext, id: string = newTemplateId()): TemplateDraft {
  const kind: EditorialPresetId = "chapter-design";
  return { id, name: "", description: "", kinds: [kind], mode: "", form: initialRunForm(context, kind), previewKind: kind };
}

export function draftOfTemplate(template: EditorialRunTemplate, context: EditorialFormContext, kind?: EditorialPresetId): TemplateDraft {
  const previewKind = kind && template.kinds.includes(kind) ? kind : template.kinds[0] ?? "chapter-design";
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    kinds: [...template.kinds],
    mode: template.request.mode ?? "",
    form: formOfTemplate(template, previewKind, context),
    previewKind,
  };
}

/** A copy of a template as a new one of the author's, to be edited. */
export function duplicateTemplate(template: EditorialRunTemplate, name: string, id: string = newTemplateId()): StoredEditorialTemplate {
  const { builtin: _builtin, ...rest } = template;
  return { ...structuredClone(rest), id, name };
}

/** The template a draft makes: what its fields ask, without the scope, the human feedback and the criteria (those belong to a kind of work and to a run). */
export function templateOfDraft(draft: TemplateDraft, context: EditorialFormContext): StoredEditorialTemplate {
  const request = requestOf({ ...draft.form, preset: draft.previewKind, mode: draft.mode || draft.form.mode }, context, NO_LABELS);
  const { preset: _preset, scope: _scope, language: _language, project: _project, assumes: _assumes, inputs: _inputs, targets, mode, objective, ...fixed } = request;
  const score = targets?.score;
  return {
    id: draft.id,
    name: draft.name.trim(),
    description: draft.description.trim(),
    kinds: [...draft.kinds],
    request: {
      ...(draft.mode ? { mode } : {}),
      ...(objective ? { objective } : {}),
      ...fixed,
      ...(score !== undefined ? { targets: { score } } : {}),
      ...(draft.form.annotations ? { inputs: { annotations: true } } : {}),
    },
  };
}

/** A problem of a template, by field: the template's own (`source: "template"`, its words are `editorialTemplates.problems.<key>`) or the run's (`editorialRuns.problems.<key>`). */
export interface TemplateProblem extends Omit<EditorialFormProblem, "field"> {
  source: "template" | "run";
  field: EditorialFormProblem["field"] | "name" | "description" | "kinds";
}

const OWN: ReadonlyArray<{ pattern: RegExp; field: "name" | "description" | "kinds" | "general"; key: string; values?: (match: RegExpExecArray) => Record<string, string | number> }> = [
  { pattern: /^the template has no valid id$/, field: "general", key: "id" },
  { pattern: /^the template needs a name$/, field: "name", key: "nameMissing" },
  { pattern: /^the name is longer than (\d+) characters$/, field: "name", key: "nameLong", values: (match) => ({ max: Number(match[1]) }) },
  { pattern: /^the description is longer than (\d+) characters$/, field: "description", key: "descriptionLong", values: (match) => ({ max: Number(match[1]) }) },
  { pattern: /^the template needs at least one kind of work$/, field: "kinds", key: "kindsMissing" },
  { pattern: /^«.*» is not a kind of work$/, field: "kinds", key: "kindUnknown" },
  { pattern: /^the template names a kind of work twice$/, field: "kinds", key: "kindsTwice" },
];

export function templateProblems(template: EditorialRunTemplate): TemplateProblem[] {
  return validateEditorialTemplate(template).map((problem): TemplateProblem => {
    for (const own of OWN) {
      const match = own.pattern.exec(problem);
      if (match) return { source: "template", field: own.field, key: own.key, values: own.values?.(match) ?? {} };
    }
    return { source: "run", ...classifyProblem(problem) };
  });
}

/** The kinds of work a template may name, in the order the launcher groups them. */
export const TEMPLATE_KINDS: readonly EditorialPresetId[] = EDITORIAL_PRESETS;

/** The modes every one of the kinds works in: what a template may fix for all of them (empty for none, so each kind keeps its own). */
export function commonModes(kinds: readonly EditorialPresetId[]): EditorialMode[] {
  const [first, ...rest] = kinds;
  if (!first) return [];
  return [...editorialPreset(first).modes].filter((mode) => rest.every((kind) => (editorialPreset(kind).modes as readonly string[]).includes(mode)));
}

/** The voices and readers the book offers for a kind of work, for the editor of a template (the lists it chooses participants from). */
export function offeredFor(kind: EditorialPresetId, context: EditorialFormContext) {
  return {
    provocateurs: teamChoices(kind, context, "provocateur").offered,
    guardians: teamChoices(kind, context, "guardian").offered,
    readers: offeredReaders(context.readers),
    teamRef,
  };
}
