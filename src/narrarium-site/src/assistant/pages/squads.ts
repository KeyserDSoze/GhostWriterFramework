import { z } from "zod";
import { SQUAD_DEFAULTS_FILE, SQUAD_FAMILIES, describeRound, loadSquads, resolveSquadLineup, serializeSquad, serializeSquadDefaults, squadPath, stageOf, unescapePromptDataDeep, validateSquad, type LoadedSquads, type Squad, type SquadFamily, type SquadLineup, type SquadRoster } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { editorialEstimateModels } from "@/editorial/moneyEstimate";
import { moneyContextOf } from "@/costs/useMoney";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantFileUpdate, AssistantMessage } from "@/assistant/store";
import { pageViewText } from "@/assistant/pages/view";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles } from "@/assistant/pages/proposal";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import { familyLabel, findSquad, planSquadChanges, type SquadBatch } from "@/assistant/pages/squadChanges";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { loadSquadRoster } from "@/squads/roster";

/**
 * The Squads page with the Copilot: it sees every squad of the book (the built-in ones and the author's, the default of each family, the round of each in one line)
 * and who is available to sit in one; it explains a squad's round in plain words with `describeRound` (the page's own text, no model); and proposes one batch of
 * changes — squads created, duplicated, edited, made the default, deleted — which the author reviews and applies. A squad is never proposed unless it is valid
 * (`validateSquad`), and a built-in one is never changed or deleted: it is duplicated.
 */

const PROMPT = [
  "The author is on the Squads page of the book: a squad is the lineup of the team (Brainstormer or Ghostwriter, Provocateurs, Guardians, simulated readers, auditors, Director) that works on one family of work — design, scripting or writing — with two lineups: «create» (makes each unit) and «validate» (accepts and approves it), each with rounds and score targets.",
  "The built-in squads (Complete, Light, Minimal of each family) are read-only: to change one, duplicate it. The author's own squads are created, edited, duplicated and deleted; each family has one default squad, which the autopilot fields.",
  "«This squad» is the one selected on the page. To explain what a squad does and costs call read_squad_round; to know who can sit in a squad call read_squads.",
  "To change squads call propose_squad_changes once with every change of the request (create, duplicate, update, setDefault, remove): the author reviews it and applies it. A squad that would be invalid is not proposed, and the reason is said.",
  "Name people (readers, Provocateurs, Guardians, auditors, Brainstormer, Ghostwriter) as the book has them, by name or id; never invent one. Write canon names as plain text, never as links.",
].join(" ");

const reference = z.string().trim().min(1).max(200);
const names = z.array(reference).max(40);
const score = z.number().finite();
const lineupSet = z.object({
  brainstormer: reference.nullable().optional(),
  ghostwriter: reference.nullable().optional(),
  provocateurs: names.optional(),
  guardians: names.optional(),
  guardianDialogue: z.boolean().optional(),
  readers: z.union([z.object({ mode: z.literal("auto"), count: z.number().int() }).strict(), z.object({ mode: z.literal("chosen"), personas: names }).strict()]).optional(),
  auditors: names.optional(),
  autoAuditors: z.number().int().min(0).max(40).optional(),
  researcher: z.boolean().optional(),
  round: z.object({
    count: z.number().int().optional(),
    mode: z.enum(["up-to", "exact"]).optional(),
    readerRounds: z.number().int().optional(),
    target: z.object({ director: score.optional(), readers: z.object({ average: score, minVotes: z.number().int() }).strict().nullable().optional() }).strict().optional(),
  }).strict().optional(),
  decider: z.enum(["director", "author"]).optional(),
  onShortfall: z.enum(["stop", "accept-best"]).optional(),
  objective: z.string().max(2_000).nullable().optional(),
}).strict();
const squadSet = z.object({ name: z.string().trim().min(1).max(200).optional(), description: z.string().max(2_000).optional(), create: lineupSet.optional(), validate: lineupSet.optional() }).strict();
const family = z.enum(SQUAD_FAMILIES as unknown as [SquadFamily, ...SquadFamily[]]);

export const squadChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  create: z.array(z.object({ name: z.string().trim().min(1).max(200), family, from: reference.optional(), description: z.string().max(2_000).optional(), set: squadSet.optional() }).strict()).max(8).optional(),
  duplicate: z.array(z.object({ squad: reference, name: z.string().trim().min(1).max(200).optional() }).strict()).max(8).optional(),
  update: z.array(z.object({ squad: reference, set: squadSet }).strict()).max(12).optional(),
  setDefault: z.array(z.object({ family, squad: reference }).strict()).max(3).optional(),
  remove: z.array(reference).max(12).optional(),
}).strict();
export type SquadChangesArgs = z.infer<typeof squadChangesSchema>;

const SET_ARGS = '{"name"?:"…","description"?:"…","create"?:LINEUP,"validate"?:LINEUP}; LINEUP = {"brainstormer"?:"name or id"|null,"ghostwriter"?:"name or slug"|null,"provocateurs"?:["name or id"],"guardians"?:["…"],"guardianDialogue"?:bool,"readers"?:{"mode":"auto","count":N}|{"mode":"chosen","personas":["reader name or slug"]},"auditors"?:["…"],"autoAuditors"?:N,"researcher"?:bool,"round"?:{"count"?:1-10,"mode"?:"up-to|exact","readerRounds"?:N,"target"?:{"director"?:1-10,"readers"?:{"average":N,"minVotes":N}|null}},"decider"?:"director|author" (validate only),"onShortfall"?:"stop|accept-best" (validate only),"objective"?:"…"}';
const CHANGES_ARGS = `{"summary"?:"one sentence for the author","create"?:[{"name":"…","family":"design|scripting|writing","from"?:"squad id or name of the same family (default: the family's default)","description"?:"…","set"?:SET}],"duplicate"?:[{"squad":"id, name or 'this'","name"?:"…"}],"update"?:[{"squad":"id, name or 'this'","set":SET}],"setDefault"?:[{"family":"…","squad":"id or name"}],"remove"?:["id or name"]}; SET = ${SET_ARGS}`;

export interface SquadData { loaded: LoadedSquads; roster: SquadRoster; ui: string }

/** The squads and the roster of the book, as the Squads page reads them (the interface's language says the built-ins and the problems). */
export async function loadSquadData(env: PageEnv): Promise<SquadData> {
  const ui = env.settings.ui.language || "en";
  const language = env.structure.language || "en";
  const [loaded, roster] = await Promise.all([
    loadSquads(createBrowserBookStore(env.book, env.branch), { language: ui }),
    loadSquadRoster({ book: env.book, branch: env.branch, structure: env.structure, language, settings: env.settings }),
  ]);
  return { loaded, roster, ui };
}

const names_ = (list: ReadonlyArray<{ id?: string; slug?: string; name: string }>, ids: readonly string[]) => ids.map((id) => list.find((entry) => (entry.id ?? entry.slug) === id)?.name ?? id.replace(/^[a-z]+:/, ""));

function lineupLine(kind: "create" | "validate", lineup: SquadLineup, roster: SquadRoster): string {
  const readers = lineup.readers.mode === "auto" ? `${lineup.readers.count} readers (the book's first)` : `readers ${names_(roster.readers, lineup.readers.personas).join(", ") || "none"}`;
  const bits = [
    readers,
    lineup.provocateurs.length ? `Provocateurs ${names_(roster.provocateurs, lineup.provocateurs).join(", ")}` : "",
    lineup.guardians.length ? `Guardians ${names_(roster.guardians, lineup.guardians).join(", ")}` : "",
    lineup.auditors.length || lineup.autoAuditors ? `auditors ${[...names_(roster.auditors, lineup.auditors), lineup.autoAuditors ? `+${lineup.autoAuditors} of the book's` : ""].filter(Boolean).join(", ")}` : "no auditors",
    `${lineup.round.mode === "exact" ? "exactly" : "up to"} ${lineup.round.count} round${lineup.round.count === 1 ? "" : "s"}, readers vote in ${lineup.round.readerRounds}`,
    `Director score ${lineup.round.target.director}${lineup.round.target.readers ? `, readers' average ${lineup.round.target.readers.average} (min ${lineup.round.target.readers.minVotes} votes)` : ""}`,
    kind === "validate" ? `decided by ${lineup.decider ?? "director"}, if short: ${lineup.onShortfall ?? "stop"}` : "",
  ].filter(Boolean);
  return bits.join("; ");
}

function squadLine(squad: Squad, defaults: Record<SquadFamily, string>, roster: SquadRoster): string {
  const flags = [defaults[squad.family] === squad.id ? "DEFAULT" : "", squad.builtin ? "built-in (read-only)" : "own"].filter(Boolean).join(", ");
  return `- ${squad.name} · ${squad.id} · ${familyLabel(squad.family, false)} · ${flags}\n    create: ${lineupLine("create", squad.create, roster)}\n    validate: ${lineupLine("validate", squad.validate, roster)}`;
}

function rosterLines(roster: SquadRoster): string[] {
  const on = (list: ReadonlyArray<{ id?: string; slug?: string; name: string; enabled?: boolean }>) => list.map((entry) => `${entry.name} (${entry.id ?? entry.slug}${entry.enabled === false ? ", off" : ""})`).join("; ") || "none";
  return [
    `Director: ${roster.director?.name ?? "none"}`,
    `Brainstormers: ${roster.brainstormers.map((entry) => `${entry.name} (${entry.id})`).join("; ") || "none"}`,
    `Ghostwriters: ${roster.ghostwriters.map((entry) => `${entry.name} (${entry.slug})`).join("; ") || "none"}`,
    `Simulated readers: ${on(roster.readers)}`,
    `Provocateurs: ${on(roster.provocateurs)}`,
    `Guardians: ${on(roster.guardians)}`,
    `Auditors: ${on(roster.auditors)}`,
    `Researchers: ${on(roster.researchers)}`,
  ];
}

export function squadsStateText(data: SquadData, view: PageEnv["view"]): string {
  const { loaded, roster } = data;
  const own = loaded.squads.filter((squad) => !squad.builtin);
  const looking = pageViewText(view);
  const selected = typeof view?.squad === "string" ? loaded.squads.find((squad) => squad.id === view.squad) : undefined;
  return [
    `Squads: ${loaded.squads.length} (${own.length} of the author's own); defaults: ${SQUAD_FAMILIES.map((one) => `${one} → ${loaded.squads.find((squad) => squad.id === loaded.defaults[one])?.name ?? loaded.defaults[one]}`).join("; ")}.`,
    looking ? `On the page now: ${looking}${selected ? ` (this squad: ${selected.name} · ${selected.id})` : ""}.` : "",
    ...(loaded.problems.length ? [`Files the page cannot use: ${loaded.problems.map((problem) => problem.message).join(" ")}`] : []),
    "Every squad (name · id · family · default? · own or built-in; its create and validate lineup in one line):",
    ...loaded.squads.map((squad) => squadLine(squad, loaded.defaults, roster)),
    "Who is in the book (the voices a squad may use):",
    ...rosterLines(roster).map((line) => `- ${line}`),
  ].filter(Boolean).join("\n");
}

const readSquads: PageTool = {
  id: "read_squads",
  description: "the squads of the book and who is available to sit in one (readers, Provocateurs, Guardians, auditors, Brainstormers, Ghostwriters, with their ids and whether they are on); with \"squad\", that squad whole, its problems included",
  args: '{"squad"?:"id, name or \'this\'"}',
  schema: z.object({ squad: reference.optional() }).strict() as never,
  async run(args: { squad?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const data = await loadSquadData(env);
    if (!args.squad) return toolData("read_squads", squadsStateText(data, env.view));
    const found = findSquad(data.loaded.squads, args.squad, typeof env.view?.squad === "string" ? env.view.squad : null);
    if ("error" in found) return toolRefused("read_squads", `${found.error}. The squads are: ${data.loaded.squads.map((squad) => squad.name).join(", ")}.`);
    const problems = validateSquad(found.squad, { ...data.roster, language: data.ui }).map((problem) => `${problem.severity}: ${problem.message}`);
    return toolData("read_squads", [squadLine(found.squad, data.loaded.defaults, data.roster), found.squad.description ? `Description: ${found.squad.description}` : "", `Problems: ${problems.join("; ") || "none"}`, ...rosterLines(data.roster)].filter(Boolean).join("\n"));
  },
};

export const describeRoundSchema = z.object({ squad: reference, stage: z.enum(["create", "validate"]).optional(), units: z.number().int().min(1).max(200).optional() }).strict();

const readSquadRound: PageTool = {
  id: "read_squad_round",
  description: "the round of a squad in plain words (who makes the version, who discusses, votes and checks, who decides, what passes, how many rounds, what if it falls short) and what it costs; the page's own explanation, the engine's text. Without \"stage\" both the create and the validate lineups; \"units\" is how many chapters it is for (default 1)",
  args: '{"squad":"id, name or \'this\'","stage"?:"create|validate","units"?:1-200}',
  schema: describeRoundSchema as never,
  async run(args: z.infer<typeof describeRoundSchema>, env: PageEnv): Promise<ScopedToolOutcome> {
    const data = await loadSquadData(env);
    const found = findSquad(data.loaded.squads, args.squad, typeof env.view?.squad === "string" ? env.view.squad : null);
    if ("error" in found) return toolRefused("read_squad_round", `${found.error}. The squads are: ${data.loaded.squads.map((squad) => squad.name).join(", ")}.`);
    const { squad } = found;
    const kinds = args.stage ? [args.stage] : (["create", "validate"] as const);
    const money = moneyContextOf(env.settings);
    const texts = kinds.map((kind) => {
      const described = describeRound(resolveSquadLineup(squad, stageOf(squad.family, kind), data.roster), data.roster, { family: squad.family, units: Math.max(1, args.units ?? 1), language: data.ui, estimate: { models: editorialEstimateModels(env.settings), currency: money.display } });
      return [described.text, ...described.warnings.map((warning) => `Note: ${warning}`)].join(" ");
    });
    return toolData("read_squad_round", `${squad.name} (${familyLabel(squad.family, false)}${squad.builtin ? ", built-in" : ""}${data.loaded.defaults[squad.family] === squad.id ? ", the default" : ""}):\n${texts.join("\n")}`);
  },
};

export async function proposeSquadChanges(args: SquadChangesArgs, env: PageEnv): Promise<{ message: AssistantMessage; text: string } | { refused: string }> {
  const data = await loadSquadData(env);
  const it = env.italian;
  const batch = unescapePromptDataDeep(args) as SquadBatch;
  const plan = planSquadChanges({ squads: data.loaded.squads, defaults: data.loaded.defaults, roster: data.roster, selectedId: typeof env.view?.squad === "string" ? env.view.squad : null, italian: it, language: data.ui }, batch);
  if (!plan.write.length && !plan.remove.length && !plan.defaults) return { refused: plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: the squads are already as asked." };
  const paths = [...plan.write.map((squad) => squadPath(squad.id)), ...plan.remove.map((squad) => squadPath(squad.id)), ...(plan.defaults ? [SQUAD_DEFAULTS_FILE] : [])];
  const current = await readPageFiles(env, paths);
  const updates: AssistantFileUpdate[] = [
    ...plan.write.map((squad) => ({ path: squadPath(squad.id), content: serializeSquad({ ...squad, updated: new Date().toISOString() }), reason: squad.name })),
    ...plan.remove.map((squad) => ({ path: squadPath(squad.id), content: null, reason: squad.name })),
    ...(plan.defaults ? [{ path: SQUAD_DEFAULTS_FILE, content: serializeSquadDefaults(plan.defaults), reason: it ? "Squadre predefinite" : "Default squads" }] : []),
  ];
  const notes = [...plan.problems, ...plan.warnings];
  const message = pageProposal({ env, toolId: PAGE_TOOL, page: "squads", updates, current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the squads", it: "Modifiche proposte alle squadre" }, plan.rows, it, notes) });
  const counts = plan.rows.filter((row) => row.change !== "unchanged").length;
  return { message, text: `Proposed to the author: ${counts} change${counts === 1 ? "" : "s"} to the squads${notes.length ? ` (notes: ${notes.join(" ")})` : ""}. Nothing is applied until the author confirms.` };
}

const proposeSquadChangesTool: PageTool = {
  id: "propose_squad_changes",
  writes: true,
  description: "one batch of changes to the squads, shown to the author squad by squad and applied only if the author confirms: \"create\" makes new squads (from the family's default or from \"from\"), \"duplicate\" copies one (a built-in too), \"update\" sets name, description or lineup fields of the author's own squads, \"setDefault\" chooses the default of a family, \"remove\" deletes the author's own squads. Built-in squads cannot be changed or deleted; an invalid squad is not proposed",
  args: CHANGES_ARGS,
  schema: squadChangesSchema as never,
  async run(args: SquadChangesArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_squad_changes", off);
    const outcome = await proposeSquadChanges(args, env);
    if ("refused" in outcome) return toolRefused("propose_squad_changes", outcome.refused);
    return { tool: "propose_squad_changes", kind: "proposal", message: outcome.message, text: outcome.text };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };

export const squadsPage: PageCapability = {
  id: "squads",
  prompt: PROMPT,
  async state(env) {
    return squadsStateText(await loadSquadData(env), env.view);
  },
  tools: [readSquads, readSquadRound, proposeSquadChangesTool],
  proposeToolId: "propose_squad_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, create: { type: "array", items: { type: "object", properties: { name: { type: "string" }, family: { type: "string", enum: [...SQUAD_FAMILIES] }, from: { type: "string" }, description: { type: "string" }, set: { type: "object" } } } }, duplicate: { type: "array", items: { type: "object", properties: { squad: { type: "string" }, name: { type: "string" } } } }, update: { type: "array", items: { type: "object", properties: { squad: { type: "string" }, set: { type: "object" } } } }, setDefault: { type: "array", items: { type: "object", properties: { family: { type: "string", enum: [...SQUAD_FAMILIES] }, squad: { type: "string" } } } }, remove: STRING_LIST } },
  fallbackToolId: pageChangeRule("squads"),
};
