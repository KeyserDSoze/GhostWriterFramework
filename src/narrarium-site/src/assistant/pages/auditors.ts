import { z } from "zod";
import { AUDITOR_MODES, AUDITOR_MAX_FINDINGS, EDITORIAL_EVALUATION_AUDITOR_ID, QUALITY_SEVERITIES, auditorPath, parseAuditor, serializeAuditor, unescapePromptDataDeep, type AuditorProfile, type BookFileChange } from "narrarium-engine";
import { auditorFileChange, duplicateAuditorFile, loadAuditorCatalog, newAuditorFile, type AuditorCatalog } from "@/auditors/catalog";
import { formOf, profileOf, validateForm, type AuditorForm } from "@/auditors/form";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantMessage } from "@/assistant/store";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles } from "@/assistant/pages/proposal";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import { PROFILE_GROUPS, planProfileChanges, type ProfileAdapter, type ProfileBatch } from "@/assistant/pages/profileBatch";
import { pageViewText } from "@/assistant/pages/view";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Auditors page with the Copilot: it sees every auditor in force for the book (the built-in ones, the book's changes to them and the author's own) with whether
 * each is on, reads one whole, and proposes one batch of changes — auditors created, edited, turned on or off, removed — written with the page's own functions
 * (`auditors/catalog`, `auditors/form`). A built-in auditor is never deleted: removing it turns it off. What an auditor may read of the secrets is changed on the page only.
 */

const PROMPT = [
  "The author is on the Auditors page of the book: the auditors are the specialists that check the work for problems (continuity, style, canon, the Custodians, the editorial evaluation…) and give findings, never a Provocateur's ideas (the Devil's Advocate is a Provocateur). Each is on or off and runs on some scopes and kinds of content.",
  "Built-in auditors ship with Narrarium (the book may change them with a file of its own); custom ones are the author's. «This auditor» is the one selected on the page.",
  "To change them call propose_auditor_changes once with every change of the request (create, update fields, enable, disable, remove): the author reviews it and applies it. Removing a built-in auditor turns it off. The fields you may set: name, description, mandate, methodology, categories, evidence, severity, blocking, maxFindings, weight, mode, scoring, genres, enabled. What an auditor may read of the secrets, and the «Editorial evaluation» auditor's criteria (they come from the evaluation style), are changed on their pages only.",
].join(" ");

const EVIDENCE = ["quote", "reference", "general"] as const;

const auditorSet = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2_000).optional(),
  mandate: z.string().max(12_000).optional(),
  methodology: z.string().max(8_000).optional(),
  categories: z.array(z.string().max(80)).max(40).optional(),
  evidence: z.enum(EVIDENCE).optional(),
  severity: z.enum(QUALITY_SEVERITIES as unknown as [string, ...string[]]).optional(),
  blocking: z.boolean().optional(),
  maxFindings: z.number().int().min(1).max(AUDITOR_MAX_FINDINGS).optional(),
  weight: z.number().positive().nullable().optional(),
  mode: z.enum(AUDITOR_MODES as unknown as [string, ...string[]]).optional(),
  scoring: z.boolean().optional(),
  genres: z.array(z.string().max(80)).max(20).optional(),
  enabled: z.boolean().optional(),
}).strict();
const reference = z.string().trim().min(1).max(200);
export const auditorChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  create: z.array(z.object({ name: z.string().trim().min(1).max(200), from: reference.optional(), set: auditorSet.optional() }).strict()).max(8).optional(),
  update: z.array(z.object({ voice: reference, set: auditorSet }).strict()).max(40).optional(),
  enable: z.array(reference).max(60).optional(),
  disable: z.array(reference).max(60).optional(),
  remove: z.array(reference).max(60).optional(),
}).strict();
export type AuditorChangesArgs = z.infer<typeof auditorChangesSchema>;

const LABELS: Record<string, { en: string; it: string }> = {
  name: { en: "name", it: "nome" }, description: { en: "description", it: "descrizione" }, mandate: { en: "mandate", it: "mandato" }, methodology: { en: "methodology", it: "metodologia" },
  categories: { en: "categories", it: "categorie" }, evidence: { en: "evidence", it: "prove" }, severity: { en: "severity", it: "gravità" }, blocking: { en: "blocking", it: "bloccante" },
  maxFindings: { en: "max findings", it: "risultati massimi" }, weight: { en: "weight", it: "peso" }, mode: { en: "mode", it: "modalità" }, scoring: { en: "scoring", it: "punteggio" }, genres: { en: "genres", it: "generi" },
};

const isEditorial = (profile: AuditorProfile) => profile.id === EDITORIAL_EVALUATION_AUDITOR_ID || Boolean(profile.evaluationStyle) || profile.source === "evaluation-style";

export function auditorLine(profile: AuditorProfile): string {
  const origin = profile.builtin ? (profile.source === "book" ? "built-in, changed in the book" : "built-in") : `custom${profile.path ? ` (${profile.path})` : ""}`;
  return `- ${profile.enabled ? "on" : "off"} · ${profile.name} · ${profile.id} · ${origin} · scopes ${profile.scopes.join("/")} · content ${profile.contentTypes.join("/")} · ${profile.mode} · max ${profile.maxFindings} findings${profile.blocking ? " · blocking" : ""}${profile.warnings?.length ? ` · PROBLEMS: ${profile.warnings.join("; ")}` : ""}`;
}

export function auditorDetails(profile: AuditorProfile): string {
  return [auditorLine(profile), `  description: ${profile.description || "-"}`, `  categories: ${profile.categories.join(", ") || "-"}`, `  methodology: ${profile.methodology || "-"}`, `  severity: ${profile.severity.default}${profile.severity.blockingFrom ? `, blocks from ${profile.severity.blockingFrom}` : ""}; evidence ${profile.evidence}; secrets ${profile.secrets}`, `  mandate: ${profile.mandate || "-"}`].join("\n");
}

export function auditorsStateText(auditors: readonly AuditorProfile[], view: PageEnv["view"]): string {
  const looking = pageViewText(view);
  return [`Auditors: ${auditors.length} (${auditors.filter((one) => !one.builtin).length} custom); ${auditors.filter((one) => one.enabled).length} on.`, looking ? `On the page now: ${looking}.` : "", "Every auditor (on/off · name · id · origin · scopes · content · mode · limits):", ...auditors.map(auditorLine)].filter(Boolean).join("\n");
}

/** The form of an auditor with the fields of a set typed into it, the way the page's editor would, and what it refuses. */
function applyAuditorSet(profile: AuditorProfile, set: Record<string, unknown>): { profile: AuditorProfile; fields: string[]; problems: string[] } {
  const clean = unescapePromptDataDeep(set) as z.infer<typeof auditorSet>;
  const form: AuditorForm = formOf(profile);
  const next: AuditorForm = { ...form };
  if (clean.name !== undefined) next.name = clean.name;
  if (clean.description !== undefined) next.description = clean.description;
  if (clean.mandate !== undefined) next.mandate = clean.mandate;
  if (clean.methodology !== undefined) next.methodology = clean.methodology;
  if (clean.categories) next.categories = clean.categories.join(", ");
  if (clean.evidence) next.evidence = clean.evidence;
  if (clean.severity) next.severity = clean.severity as AuditorForm["severity"];
  if (clean.blocking !== undefined) next.blocking = clean.blocking;
  if (clean.maxFindings !== undefined) next.maxFindings = String(clean.maxFindings);
  if (clean.weight !== undefined) next.weight = clean.weight === null ? "" : String(clean.weight);
  if (clean.mode) next.mode = clean.mode as AuditorForm["mode"];
  if (clean.scoring !== undefined) next.scoring = clean.scoring;
  if (clean.genres) next.genres = clean.genres.join(", ");
  if (clean.enabled !== undefined) next.enabled = clean.enabled;
  const errors = Object.entries(validateForm(next)).map(([field, key]) => `${field}: ${key}`);
  if (errors.length) return { profile, fields: [], problems: errors };
  const made = profileOf(next, profile);
  const fields = (Object.keys(LABELS) as string[]).filter((key) => key in clean && JSON.stringify((formOf(made) as unknown as Record<string, unknown>)[key === "severity" ? "severity" : key]) !== JSON.stringify((form as unknown as Record<string, unknown>)[key]));
  return { profile: made, fields, problems: [] };
}

export function auditorAdapter(catalog: AuditorCatalog): ProfileAdapter<AuditorProfile> {
  return {
    one: { en: "auditor", it: "revisore" },
    plural: { en: "auditors", it: "revisori" },
    profiles: catalog.auditors,
    idOf: (profile) => profile.id,
    slugOf: (profile) => profile.slug,
    nameOf: (profile) => profile.name,
    enabledOf: (profile) => profile.enabled,
    builtinOf: (profile) => profile.builtin,
    warningsOf: (profile) => profile.warnings ?? [],
    editRefusal: (profile) => (isEditorial(profile) ? "its criteria come from the evaluation style: change them on the evaluation style page (it can be turned on or off here)." : null),
    setEnabled: (profile, enabled) => ({ ...profile, enabled }),
    applySet: applyAuditorSet,
    labelOf: (field, italian) => LABELS[field]?.[italian ? "it" : "en"] ?? field,
    edit: (profile) => auditorFileChange(catalog, profile),
    create: (name) => { const made = newAuditorFile(catalog, name); return { profile: made.profile, change: made.change }; },
    duplicate: (profile, name) => {
      const made = duplicateAuditorFile(catalog, profile, name);
      return { profile: parseAuditor(made.change.content ?? "", { id: made.id, path: made.change.path }), change: made.change };
    },
    materialize: (profile) => {
      const path = auditorPath(profile.id)!;
      const { warnings: _w, hash: _h, fields: _f, source: _s, ...clean } = profile;
      return { path, content: serializeAuditor({ ...clean, path } as AuditorProfile, null, { below: null }), expectedHash: null };
    },
    readBack: (change: BookFileChange) => {
      const read = parseAuditor(change.content ?? "", { path: change.path });
      return { warnings: read.warnings ?? [], name: read.name };
    },
    remove: (profile) => {
      const path = auditorPath(profile.id);
      const file = path ? catalog.files[path] : undefined;
      return profile.builtin || !path || !file ? null : { path, content: null, expectedHash: file.hash };
    },
  };
}

async function loadCatalog(env: PageEnv): Promise<AuditorCatalog> {
  return loadAuditorCatalog(env.book, env.branch, env.structure.language || "en");
}

const find = (auditors: readonly AuditorProfile[], ref: string) => {
  const key = ref.trim().toLowerCase();
  return auditors.filter((one) => one.id === ref || one.slug === key || one.name.toLowerCase() === key);
};

const readAuditors: PageTool = {
  id: "read_auditors",
  description: "every auditor of the book whole (mandate, methodology, severity, scopes), or one by name, id or slug (\"this\" is the one selected on the page)",
  args: '{"auditor"?:"name, id or slug"}',
  schema: z.object({ auditor: reference.optional() }).strict() as never,
  async run(args: { auditor?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const { auditors } = await loadCatalog(env);
    const wanted: string | undefined = args.auditor && /^(?:this|selected|questo|selezionato)$/i.test(args.auditor.trim()) && typeof env.view?.selected === "string" ? env.view.selected : args.auditor;
    if (!wanted) return toolData("read_auditors", auditors.map(auditorDetails).join("\n"));
    const found = find(auditors, wanted);
    return toolData("read_auditors", found.length ? found.map(auditorDetails).join("\n") : `No auditor is called «${wanted}». The auditors are: ${auditors.map((one) => one.name).join(", ")}.`);
  },
};

export async function proposeAuditorChanges(args: AuditorChangesArgs, env: PageEnv): Promise<{ message: AssistantMessage; text: string } | { refused: string }> {
  const catalog = await loadCatalog(env);
  const batch = unescapePromptDataDeep(args) as ProfileBatch;
  const plan = planProfileChanges(auditorAdapter(catalog), batch, { italian: env.italian, language: catalog.language });
  if (!plan.changes.length) return { refused: plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: every auditor is already as asked." };
  const current = await readPageFiles(env, plan.changes.map((change) => change.path));
  const updates = plan.changes.map((change) => ({ path: change.path, content: change.content, reason: change.path }));
  const message = pageProposal({ env, toolId: PAGE_TOOL, page: "auditors", updates, current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the auditors", it: "Modifiche proposte ai revisori" }, plan.rows, env.italian, plan.problems) });
  if (message.action && !isValidAssistantActionShape(message.action)) return { refused: "This proposal is not valid, so it is not offered: the author makes the change on the Auditors page." };
  return { message, text: `Proposed to the author: ${plan.rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${plan.problems.length ? ` Not done: ${plan.problems.join(" ")}` : ""}` };
}

const proposeAuditorChangesTool: PageTool = {
  id: "propose_auditor_changes",
  writes: true,
  description: `one batch of changes to the auditors, shown to the author as the list of every auditor it touches with its resulting state and applied only if the author confirms: "create" makes new auditors (from scratch, or "from" an existing one), "update" sets fields of an auditor or a group, "enable"/"disable" turn them on and off, "remove" deletes the author's own (a built-in one is turned off). They are named by name or id, or as a group: ${PROFILE_GROUPS.join(", ")}`,
  args: '{"summary"?:"one sentence for the author","create"?:[{"name":"…","from"?:"name or id","set"?:SET}],"update"?:[{"voice":"name, id or group","set":SET}],"enable"?:["…"],"disable"?:["…"],"remove"?:["…"]}; SET = {"name"?,"description"?,"mandate"?,"methodology"?,"categories"?:["…"],"evidence"?:"quote|reference|general","severity"?:"…","blocking"?:bool,"maxFindings"?:N,"weight"?:N|null,"mode"?:"verify|verify_and_propose","scoring"?:bool,"genres"?:["…"],"enabled"?:bool}',
  schema: auditorChangesSchema as never,
  async run(args: AuditorChangesArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_auditor_changes", off);
    const outcome = await proposeAuditorChanges(args, env);
    if ("refused" in outcome) return toolRefused("propose_auditor_changes", outcome.refused);
    return { tool: "propose_auditor_changes", kind: "proposal", message: outcome.message, text: outcome.text };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };

export const auditorsPage: PageCapability = {
  id: "auditors",
  prompt: PROMPT,
  async state(env) {
    return auditorsStateText((await loadCatalog(env)).auditors, env.view);
  },
  tools: [readAuditors, proposeAuditorChangesTool],
  proposeToolId: "propose_auditor_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, create: { type: "array", items: { type: "object", properties: { name: { type: "string" }, from: { type: "string" }, set: { type: "object" } } } }, update: { type: "array", items: { type: "object", properties: { voice: { type: "string" }, set: { type: "object" } } } }, enable: STRING_LIST, disable: STRING_LIST, remove: STRING_LIST } },
  fallbackToolId: pageChangeRule("auditors"),
};
