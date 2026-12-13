import { z } from "zod";
import { parseResearcher, researcherPath, serializeResearcher, unescapePromptDataDeep, type BookFileChange, type ResearcherProfile } from "narrarium-engine";
import { duplicateResearcherFile, loadResearcherCatalog, newResearcherFile, researcherFileChange, type ResearcherCatalog } from "@/research/researchers";
import { formOfResearcher, researcherOfForm, validateResearcherForm, type ResearcherForm } from "@/research/researcherForm";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantMessage } from "@/assistant/store";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles } from "@/assistant/pages/proposal";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import { PROFILE_GROUPS, planProfileChanges, type ProfileAdapter, type ProfileBatch } from "@/assistant/pages/profileBatch";
import { pageViewText } from "@/assistant/pages/view";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Researchers page with the Copilot: it sees every researcher in force for the book (the built-in ones, the account's, the saga's and the book's) with whether each is
 * on, reads one whole, and proposes one batch of changes to the book's layer — researchers created, edited, turned on or off, removed — written with the page's own
 * functions (`research/researchers`, `research/researcherForm`). A built-in or account researcher is never deleted: removing it turns it off in this book. The account's
 * and the saga's layers, what a researcher may read of the secrets and the providers are changed on the page only.
 */

const PROMPT = [
  "The author is on the Researchers page of the book: the researchers are the profiles that look things up (the General researcher / Deep Research, specialised templates that are off until turned on, and the author's own). Each has a mandate, the fields it knows (domains), the modes it may use, how deep it goes, its limits and whether it needs the author's approval.",
  "You change the book's layer only; the account's and the saga's layers, what a researcher may read of the secrets and the providers are changed on the page by the author. «This researcher» is the one selected on the page.",
  "To change them call propose_researcher_changes once with every change of the request (create, update fields, enable, disable, remove): the author reviews it and applies it. Removing a built-in or account researcher turns it off in this book.",
].join(" ");

const MODES = ["deep", "ai-only", "internal"] as const;
const DEPTHS = ["low", "medium", "high"] as const;
const SOURCES = ["canon", "bible", "outline", "research", "notes", "guidelines"] as const;

const researcherSet = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2_000).optional(),
  mandate: z.string().max(12_000).optional(),
  domains: z.array(z.string().max(120)).max(30).optional(),
  modes: z.array(z.enum(MODES)).max(3).optional(),
  defaultMode: z.enum(MODES).optional(),
  depth: z.enum(DEPTHS).optional(),
  maxDepth: z.enum(DEPTHS).optional(),
  fetchPages: z.boolean().optional(),
  internalSources: z.array(z.enum(SOURCES)).max(6).optional(),
  approval: z.enum(["never", "always"]).optional(),
  enabled: z.boolean().optional(),
  planningPrompt: z.string().max(4_000).optional(),
  synthesisPrompt: z.string().max(4_000).optional(),
  maxQueries: z.number().int().min(1).max(12).optional(),
  maxSources: z.number().int().min(1).max(60).optional(),
  maxCalls: z.number().int().min(1).max(20).optional(),
  maxFetches: z.number().int().min(0).max(20).optional(),
}).strict();
const reference = z.string().trim().min(1).max(200);
export const researcherChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  create: z.array(z.object({ name: z.string().trim().min(1).max(200), from: reference.optional(), set: researcherSet.optional() }).strict()).max(8).optional(),
  update: z.array(z.object({ voice: reference, set: researcherSet }).strict()).max(40).optional(),
  enable: z.array(reference).max(60).optional(),
  disable: z.array(reference).max(60).optional(),
  remove: z.array(reference).max(60).optional(),
}).strict();
export type ResearcherChangesArgs = z.infer<typeof researcherChangesSchema>;

const LABELS: Record<string, { en: string; it: string }> = {
  name: { en: "name", it: "nome" }, description: { en: "description", it: "descrizione" }, mandate: { en: "mandate", it: "mandato" }, domains: { en: "domains", it: "ambiti" },
  modes: { en: "modes", it: "modalità" }, defaultMode: { en: "default mode", it: "modalità predefinita" }, depth: { en: "depth", it: "profondità" }, maxDepth: { en: "max depth", it: "profondità massima" },
  fetchPages: { en: "reads pages", it: "legge le pagine" }, internalSources: { en: "book sources", it: "fonti del libro" }, approval: { en: "approval", it: "approvazione" },
  planningPrompt: { en: "planning prompt", it: "prompt di pianificazione" }, synthesisPrompt: { en: "synthesis prompt", it: "prompt di sintesi" },
  maxQueries: { en: "max queries", it: "ricerche massime" }, maxSources: { en: "max sources", it: "fonti massime" }, maxCalls: { en: "max calls", it: "chiamate massime" }, maxFetches: { en: "max page reads", it: "letture di pagine massime" },
};

export function researcherLine(profile: ResearcherProfile): string {
  const origin = profile.builtin ? (profile.source === "builtin" || !profile.source ? "built-in" : `built-in, changed in the ${profile.source}`) : `custom${profile.source ? ` (${profile.source})` : ""}`;
  return `- ${profile.enabled ? "on" : "off"} · ${profile.name} · ${profile.id} · ${origin} · modes ${profile.modes.join("/")} · depth ${profile.depth} (max ${profile.maxDepth}) · approval ${profile.approval}${profile.domains.length ? ` · domains ${profile.domains.join(", ")}` : ""}${profile.warnings?.length ? ` · PROBLEMS: ${profile.warnings.join("; ")}` : ""}`;
}

export function researcherDetails(profile: ResearcherProfile): string {
  return [researcherLine(profile), `  description: ${profile.description || "-"}`, `  limits: ${profile.limits.maxQueries} queries, ${profile.limits.maxSources} sources, ${profile.limits.maxCalls} calls, ${profile.limits.maxFetches} page reads`, `  book sources: ${profile.internalSources.join(", ") || "-"}; secrets ${profile.secrets}; reads pages ${profile.fetchPages ? "yes" : "no"}`, `  mandate: ${profile.mandate || "-"}`].join("\n");
}

export function researchersStateText(researchers: readonly ResearcherProfile[], view: PageEnv["view"]): string {
  const looking = pageViewText(view);
  return [`Researchers: ${researchers.length} (${researchers.filter((one) => !one.builtin).length} custom); ${researchers.filter((one) => one.enabled).length} on.`, looking ? `On the page now: ${looking}.` : "", "Every researcher (on/off · name · id · origin · modes · depth · approval · domains):", ...researchers.map(researcherLine)].filter(Boolean).join("\n");
}

function applyResearcherSet(profile: ResearcherProfile, set: Record<string, unknown>): { profile: ResearcherProfile; fields: string[]; problems: string[] } {
  const clean = unescapePromptDataDeep(set) as z.infer<typeof researcherSet>;
  const form = formOfResearcher(profile);
  const next: ResearcherForm = { ...form };
  if (clean.name !== undefined) next.name = clean.name;
  if (clean.description !== undefined) next.description = clean.description;
  if (clean.mandate !== undefined) next.mandate = clean.mandate;
  if (clean.domains) next.domains = clean.domains.join(", ");
  if (clean.modes) next.modes = [...clean.modes];
  if (clean.defaultMode) next.defaultMode = clean.defaultMode;
  if (clean.depth) next.depth = clean.depth;
  if (clean.maxDepth) next.maxDepth = clean.maxDepth;
  if (clean.fetchPages !== undefined) next.fetchPages = clean.fetchPages;
  if (clean.internalSources) next.internalSources = [...clean.internalSources];
  if (clean.approval) next.approval = clean.approval;
  if (clean.enabled !== undefined) next.enabled = clean.enabled;
  if (clean.planningPrompt !== undefined) next.planningPrompt = clean.planningPrompt;
  if (clean.synthesisPrompt !== undefined) next.synthesisPrompt = clean.synthesisPrompt;
  for (const key of ["maxQueries", "maxSources", "maxCalls", "maxFetches"] as const) if (clean[key] !== undefined) next[key] = String(clean[key]);
  const errors = Object.entries(validateResearcherForm(next)).map(([field, key]) => `${field}: ${key}`);
  if (errors.length) return { profile, fields: [], problems: errors };
  const made = researcherOfForm(next, profile);
  const after = formOfResearcher(made) as unknown as Record<string, unknown>;
  const fields = Object.keys(LABELS).filter((key) => key in clean && JSON.stringify(after[key]) !== JSON.stringify((form as unknown as Record<string, unknown>)[key]));
  return { profile: made, fields, problems: [] };
}

export function researcherAdapter(catalog: ResearcherCatalog): ProfileAdapter<ResearcherProfile> {
  return {
    one: { en: "researcher", it: "ricercatore" },
    plural: { en: "researchers", it: "ricercatori" },
    profiles: catalog.researchers,
    idOf: (profile) => profile.id,
    slugOf: (profile) => profile.slug,
    nameOf: (profile) => profile.name,
    enabledOf: (profile) => profile.enabled,
    builtinOf: (profile) => profile.builtin || Boolean(catalog.below?.some((entry) => entry.id === profile.id)),
    warningsOf: (profile) => profile.warnings ?? [],
    setEnabled: (profile, enabled) => ({ ...profile, enabled }),
    applySet: applyResearcherSet,
    labelOf: (field, italian) => LABELS[field]?.[italian ? "it" : "en"] ?? field,
    edit: (profile) => researcherFileChange(catalog, profile),
    create: (name) => { const made = newResearcherFile(catalog, name); return { profile: made.profile, change: made.change }; },
    duplicate: (profile, name) => {
      const made = duplicateResearcherFile(catalog, profile, name);
      return { profile: parseResearcher(made.change.content ?? "", { id: made.id, path: made.change.path } as never), change: made.change };
    },
    materialize: (profile) => {
      const path = researcherPath(profile.id)!;
      const { warnings: _w, hash: _h, fields: _f, source: _s, ...clean } = profile;
      return { path, content: serializeResearcher({ ...clean, path } as ResearcherProfile, null, { below: null }), expectedHash: null };
    },
    readBack: (change: BookFileChange) => {
      const read = parseResearcher(change.content ?? "", { path: change.path });
      return { warnings: read.warnings ?? [], name: read.name };
    },
    remove: (profile) => {
      const path = researcherPath(profile.id);
      const file = path ? catalog.files[path] : undefined;
      const below = profile.builtin || Boolean(catalog.below?.some((entry) => entry.id === profile.id));
      return below || !path || !file ? null : { path, content: null, expectedHash: file.hash };
    },
  };
}

async function loadCatalog(env: PageEnv): Promise<ResearcherCatalog> {
  return loadResearcherCatalog(env.book, env.branch, env.structure.language || "en", { layer: "book", settings: env.settings });
}

const find = (list: readonly ResearcherProfile[], ref: string) => {
  const key = ref.trim().toLowerCase();
  return list.filter((one) => one.id === ref || one.slug === key || one.name.toLowerCase() === key);
};

const readResearchers: PageTool = {
  id: "read_researchers",
  description: "every researcher of the book whole (mandate, limits, sources), or one by name, id or slug (\"this\" is the one selected on the page)",
  args: '{"researcher"?:"name, id or slug"}',
  schema: z.object({ researcher: reference.optional() }).strict() as never,
  async run(args: { researcher?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const { researchers } = await loadCatalog(env);
    const wanted: string | undefined = args.researcher && /^(?:this|selected|questo|selezionato)$/i.test(args.researcher.trim()) && typeof env.view?.selected === "string" ? env.view.selected : args.researcher;
    if (!wanted) return toolData("read_researchers", researchers.map(researcherDetails).join("\n"));
    const found = find(researchers, wanted);
    return toolData("read_researchers", found.length ? found.map(researcherDetails).join("\n") : `No researcher is called «${wanted}». The researchers are: ${researchers.map((one) => one.name).join(", ")}.`);
  },
};

export async function proposeResearcherChanges(args: ResearcherChangesArgs, env: PageEnv): Promise<{ message: AssistantMessage; text: string } | { refused: string }> {
  const catalog = await loadCatalog(env);
  const batch = unescapePromptDataDeep(args) as ProfileBatch;
  const plan = planProfileChanges(researcherAdapter(catalog), batch, { italian: env.italian, language: catalog.language });
  if (!plan.changes.length) return { refused: plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: every researcher is already as asked." };
  const current = await readPageFiles(env, plan.changes.map((change) => change.path));
  const updates = plan.changes.map((change) => ({ path: change.path, content: change.content, reason: change.path }));
  const message = pageProposal({ env, toolId: PAGE_TOOL, page: "researchers", updates, current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the researchers", it: "Modifiche proposte ai ricercatori" }, plan.rows, env.italian, plan.problems) });
  if (message.action && !isValidAssistantActionShape(message.action)) return { refused: "This proposal is not valid, so it is not offered: the author makes the change on the Researchers page." };
  return { message, text: `Proposed to the author: ${plan.rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${plan.problems.length ? ` Not done: ${plan.problems.join(" ")}` : ""}` };
}

const proposeResearcherChangesTool: PageTool = {
  id: "propose_researcher_changes",
  writes: true,
  description: `one batch of changes to the book's researchers, shown to the author as the list of every researcher it touches with its resulting state and applied only if the author confirms: "create" makes new researchers (from scratch, or "from" an existing one), "update" sets fields of a researcher or a group, "enable"/"disable" turn them on and off, "remove" deletes the author's own (a built-in or account one is turned off in this book). They are named by name or id, or as a group: ${PROFILE_GROUPS.join(", ")}`,
  args: '{"summary"?:"one sentence for the author","create"?:[{"name":"…","from"?:"name or id","set"?:SET}],"update"?:[{"voice":"name, id or group","set":SET}],"enable"?:["…"],"disable"?:["…"],"remove"?:["…"]}; SET = {"name"?,"description"?,"mandate"?,"domains"?:["…"],"modes"?:["deep|ai-only|internal"],"defaultMode"?,"depth"?:"low|medium|high","maxDepth"?,"fetchPages"?:bool,"internalSources"?:["canon|bible|outline|research|notes|guidelines"],"approval"?:"never|always","enabled"?:bool,"planningPrompt"?,"synthesisPrompt"?,"maxQueries"?:N,"maxSources"?:N,"maxCalls"?:N,"maxFetches"?:N}',
  schema: researcherChangesSchema as never,
  async run(args: ResearcherChangesArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_researcher_changes", off);
    const outcome = await proposeResearcherChanges(args, env);
    if ("refused" in outcome) return toolRefused("propose_researcher_changes", outcome.refused);
    return { tool: "propose_researcher_changes", kind: "proposal", message: outcome.message, text: outcome.text };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };

export const researchersPage: PageCapability = {
  id: "researchers",
  prompt: PROMPT,
  async state(env) {
    return researchersStateText((await loadCatalog(env)).researchers, env.view);
  },
  tools: [readResearchers, proposeResearcherChangesTool],
  proposeToolId: "propose_researcher_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, create: { type: "array", items: { type: "object", properties: { name: { type: "string" }, from: { type: "string" }, set: { type: "object" } } } }, update: { type: "array", items: { type: "object", properties: { voice: { type: "string" }, set: { type: "object" } } } }, enable: STRING_LIST, disable: STRING_LIST, remove: STRING_LIST } },
  fallbackToolId: pageChangeRule("researchers"),
};
