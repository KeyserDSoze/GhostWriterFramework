import {
  PILOT_PRESETS,
  PILOT_STAGES,
  builtinSquads,
  describeRound,
  directorProfilePath,
  loadBookAuditors,
  loadBrainstormerProfile,
  loadDirectorProfile,
  loadSquads,
  loadTeamProfiles,
  mergeReaderPersonas,
  parseReaderPersona,
  pilotPreset,
  preparePilotRuns,
  resolveSquadLineup,
  splitStage,
  type BookStore,
  type PilotEdit,
  type PilotPresetId,
  type PilotStageId,
  type Squad,
  type SquadRoster,
} from "narrarium-engine";
import { boolean, choice, free, integer, list, shape, string } from "./mcp-schema.js";
import { asString, json, ToolError, type McpTool, type ToolContext } from "./mcp-kit.js";

/**
 * The squads and the pilot on a book's MCP (docs-internal/autopilot-squads-spec.md §9.2): `list_squads` and `describe_squad` read the book's squads and say a round in words (the same
 * `describeRound` as the app's explainer), `pilot_status` reads where the pilot stands (the engine's `summary.pilot`, what the app shows), `pilot_plan` builds a plan from a preset
 * (and, only when asked, starts it) and `pilot_edit` edits the plan of a stopped or running pilot (`PilotEdit`). The consent «the Director approves in my name» is the author's:
 * no tool ticks it.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const STEER = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Who is on the book, as a squad is resolved against it, read from the book's own files (the account's profiles are the app's: a personal server reads what a plan recorded). */
export async function squadRosterOf(context: ToolContext): Promise<SquadRoster> {
  const store = context.runtime.store as BookStore;
  const snapshot = await context.snapshot();
  const language = snapshot.book.language || "en";
  const paths = [...snapshot.files.keys()];
  const personaPaths = paths.filter((path) => /^personas\/[^/]+\.md$/.test(path)).sort();
  const [director, brainstormer, team, auditors, personas] = await Promise.all([
    loadDirectorProfile(store, language),
    loadBrainstormerProfile(store, language),
    loadTeamProfiles(store, { language, paths }),
    loadBookAuditors(store, language),
    Promise.all(personaPaths.map(async (path) => ({ path, file: await store.read(path) }))),
  ]);
  const readers = mergeReaderPersonas(language, personas.filter((entry) => entry.file).map((entry) => parseReaderPersona(entry.path.slice("personas/".length, -3), entry.file!.content)));
  const chapterWriters = new Set(snapshot.chapters.map((chapter) => chapter.ghostwriter).filter((slug): slug is string => Boolean(slug)));
  const slugs = new Set<string>([...paths.filter((path) => /^ghostwriters\/[^/]+\.md$/.test(path)).map((path) => path.slice("ghostwriters/".length, -3)), ...(snapshot.book.ghostwriter ? [snapshot.book.ghostwriter] : [])]);
  return {
    language,
    director: { id: director.id ?? (directorProfilePath("director:main") ? "director:main" : "director"), name: director.name, approvalScore: director.approvalScore, ...(director.maxReviewRounds !== undefined ? { maxReviewRounds: director.maxReviewRounds } : {}) },
    brainstormers: [{ id: brainstormer.id ?? "brainstormer:main", name: brainstormer.name }],
    ghostwriters: [...slugs].map((slug) => ({ slug, name: slug, selected: slug === snapshot.book.ghostwriter ? "book" as const : chapterWriters.has(slug) ? "chapter" as const : null })),
    provocateurs: team.team.filter((profile) => profile.family === "provocateur").map((profile) => ({ id: profile.id, name: profile.name, enabled: profile.enabled })),
    guardians: team.team.filter((profile) => profile.family === "guardian").map((profile) => ({ id: profile.id, name: profile.name, enabled: profile.enabled })),
    auditors: auditors.map((auditor) => ({ id: auditor.id, name: auditor.name, enabled: auditor.enabled })),
    readers: readers.map((reader) => ({ slug: reader.slug, name: reader.name, enabled: reader.enabled })),
    researchers: [],
  };
}

export async function squadsOf(context: ToolContext, language: string) {
  try {
    return await loadSquads(context.runtime.store as BookStore, { language });
  } catch {
    const squads = builtinSquads(language);
    return { squads, defaults: { design: "", scripting: "", writing: "" }, problems: [], hashes: {}, defaultsHash: null };
  }
}

const squadView = (squad: Squad, defaults: Record<string, string>, whole: boolean) => ({
  id: squad.id,
  name: squad.name,
  family: squad.family,
  builtin: squad.builtin === true,
  default: defaults[squad.family] === squad.id,
  ...(squad.description ? { description: squad.description } : {}),
  ...(whole ? { create: squad.create, validate: squad.validate } : {}),
});

const listSquads: McpTool = {
  name: "list_squads",
  title: "List the editorial squads",
  description: "Lists the editorial squads of the book — the lineups the pilot fields in each of its six stages (Design, Scripts and Writing, each to create and to validate): the built-in ones (Complete, Light, Minimal) and the author's (`editorial/squads/`), with the default editorial squad of each family and the files that could not be read. An editorial squad names who takes part (the Brainstormer or Ghostwriter, the Provocateurs, the Guardians, the readers, the auditors, the Director), how many rounds, and what the round must reach to pass. With `squad` it gives one whole. describe_squad says what an editorial squad's round will do, in words. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({
    family: choice("Only one family: design, scripting or writing.", ["design", "scripting", "writing"]),
    squad: string("One editorial squad by its id (`builtin-writing-complete`, `squad-…`): given whole.", { maxLength: 120 }),
  }),
  async run(context, args) {
    const snapshot = await context.snapshot();
    const loaded = await squadsOf(context, snapshot.book.language || "en");
    context.touch(...[...snapshot.files.keys()].filter((path) => path.startsWith("editorial/squads/")));
    const wanted = asString(args.squad)?.trim();
    if (wanted) {
      const found = loaded.squads.find((entry) => entry.id === wanted);
      if (!found) throw new ToolError("not_found", `There is no editorial squad "${wanted.slice(0, 60)}": list_squads without \`squad\` lists them.`);
      return json({ squad: squadView(found, loaded.defaults, true), problems: loaded.problems });
    }
    const family = asString(args.family);
    return json({ defaults: loaded.defaults, squads: loaded.squads.filter((entry) => !family || entry.family === family).map((entry) => squadView(entry, loaded.defaults, false)), problems: loaded.problems });
  },
};

const describeSquad: McpTool = {
  name: "describe_squad",
  title: "Say what an editorial squad's round will do",
  description: "Describes in words the round an editorial squad runs in one of the six stages (design-create, design-validate, scripting-create, scripting-validate, writing-create, writing-validate), resolved against who is on the book now (a member that is missing or switched off is skipped and said): who makes the version, who discusses, how the readers vote, who decides, what the round must reach, and an estimate of the calls for `units` chapters. It is what the app's explainer shows before a start. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({
    squad: string("The editorial squad's id (list_squads lists them). Default: the book's default editorial squad of the stage's family.", { maxLength: 120 }),
    stage: choice("The pilot stage whose round is described.", PILOT_STAGES),
    units: integer("How many chapters the round will work on (default 1).", 1, 1000),
  }, ["stage"]),
  async run(context, args) {
    const stage = asString(args.stage) as PilotStageId;
    if (!(PILOT_STAGES as readonly string[]).includes(stage)) throw new ToolError("invalid_arguments", `stage must be one of ${PILOT_STAGES.join(", ")}.`);
    const { family } = splitStage(stage);
    const roster = await squadRosterOf(context);
    const loaded = await squadsOf(context, roster.language);
    const id = asString(args.squad)?.trim() || loaded.defaults[family];
    const squad = loaded.squads.find((entry) => entry.id === id);
    if (!squad) throw new ToolError("not_found", `There is no editorial squad "${String(id).slice(0, 60)}": list_squads lists them.`);
    if (squad.family !== family) throw new ToolError("invalid_arguments", `The editorial squad ${squad.id} is for ${squad.family}, not for ${stage}.`);
    const resolved = resolveSquadLineup(squad, stage, roster);
    const round = describeRound(resolved, roster, { family, units: typeof args.units === "number" ? args.units : 1, language: roster.language });
    return json({ squad: squadView(squad, loaded.defaults, false), stage, skipped: resolved.skipped, ...(resolved.shortages ? { shortages: resolved.shortages } : {}), round });
  },
};

const pilotStatus: McpTool = {
  name: "pilot_status",
  title: "Where the pilot stands",
  description: "Says where the book's pilot — the autopilot's plan of six stages — stands, as the app's Autopilot page does: the plan (which stages are on, each stage's editorial squad, where it stops, whether the Director may approve), the progress of each stage (units done of units in scope) and what is next: the headline and the action the app offers. A book with no pilot plan says so. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({}),
  async run(context) {
    const snapshot = await context.runtime.session.snapshot();
    const pilot = snapshot.summary?.pilot;
    if (!pilot) return json({ plan: null, message: "This book has no pilot plan: pilot_plan builds one from a preset." });
    return json({ running: snapshot.running, status: snapshot.summary?.status, ...pilot });
  },
};

const pilotPlan: McpTool = {
  name: "pilot_plan",
  title: "Plan the pilot from a preset",
  description: `Builds the pilot's plan from a preset (${PILOT_PRESETS.join(", ")}): the editorial squads are the book's default ones, the validation is at the end, and the consent «the Director approves in the author's name» is never given by a preset (so a plan that has the Director decide stops at that stage until the author consents in the app). By default it only previews: the plan, the stages left, the estimate and the problems, and nothing is written. With \`start\` it saves the plan and starts the autopilot on it, which spends the owner's AI credits (the owner's switch, daily caps and limit of runs apply); the autopilot must not be running. \`pilot_edit\` changes the plan afterwards.`,
  scope: "run",
  annotations: STEER,
  inputSchema: shape({
    preset: choice("The preset.", PILOT_PRESETS),
    chapters: list("Only these chapters, by number (default: all).", integer("A chapter number.", 1, 100_000), 1000),
    prompt: string("What the author wants from the stages, in words.", { maxLength: 4000 }),
    maxCost: { type: "number", description: "A money budget for the whole pilot (0 or absent: none).", minimum: 0 },
    start: boolean("Save the plan and start the autopilot on it (default false: only a preview)."),
  }, ["preset"]),
  async run(context, args) {
    const { runtime, books } = context;
    const preset = asString(args.preset) as PilotPresetId;
    if (!(PILOT_PRESETS as readonly string[]).includes(preset)) throw new ToolError("invalid_arguments", `preset must be one of ${PILOT_PRESETS.join(", ")}.`);
    const roster = await squadRosterOf(context);
    const loaded = await squadsOf(context, roster.language);
    const chapters = Array.isArray(args.chapters) && args.chapters.length ? (args.chapters as unknown[]).filter((entry): entry is number => typeof entry === "number") : undefined;
    const plan = pilotPreset(preset, {
      roster,
      squads: loaded.squads,
      defaults: loaded.defaults,
      ...(chapters ? { chapters } : {}),
      ...(asString(args.prompt) ? { prompt: asString(args.prompt)!.trim() } : {}),
      ...(typeof args.maxCost === "number" && args.maxCost > 0 ? { budget: { maxCost: args.maxCost } } : {}),
    });
    const prepared = await preparePilotRuns(runtime.store as BookStore, plan, { now: new Date(), language: roster.language, squads: loaded.squads });
    const view = { plan: prepared.plan, stages: prepared.stages, estimate: prepared.estimate, needsConsent: prepared.needsConsent, problems: prepared.problems };
    if (args.start !== true) return json({ started: false, ...view });
    books.assertNotInMaintenance();
    if (prepared.problems.length) throw new ToolError("invalid_arguments", prepared.problems.join(" "));
    if (runtime.session.running) throw new ToolError("busy", "The autopilot of this book is running: pause it first.");
    await books.startRun(runtime, { options: prepared.options as never, editorial: { runs: [], purpose: "campaign", selection: prepared.selection } });
    return json({ started: true, ...view });
  },
};

const PILOT_EDIT_KEYS = ["stages", "stopAfter", "validate", "confirmEach", "chapters", "budget"] as const;

const pilotEdit: McpTool = {
  name: "pilot_edit",
  title: "Edit the pilot's plan",
  description: "Edits the plan of a stopped or running pilot, saved at once: switch a stage on or off or give it another editorial squad (`stages`: `{ \"writing-validate\": { \"squad\": \"builtin-writing-light\" } }`), where it stops (`stopAfter`, a stage or null), `validate` (`end` or `each`), `confirmEach` (ask before each stage), the chapters (`all` or numbers) and the budget. A stage not started takes any change; the one that runs takes a new editorial squad from its next chapter and cannot be switched off; a stage that is done is locked. A change the engine refuses (an unknown editorial squad, an editorial squad of another family, a done stage) is refused whole, with its reasons, and nothing is written. The consent that lets the Director approve in the author's name cannot be given here: it is the author's, in the app.",
  scope: "run",
  annotations: STEER,
  inputSchema: shape({
    stages: free("By stage (design-create … writing-validate): `{ on?: boolean, squad?: string }`."),
    stopAfter: { type: ["string", "null"], description: "The stage after which the pilot stops, or null for none.", enum: [...PILOT_STAGES, null] } as never,
    validate: choice("When validation happens: `end` (all the chapters, then the approval) or `each` (right after each chapter).", ["end", "each"]),
    confirmEach: boolean("Ask before each stage."),
    chapters: free("`\"all\"` or a list of chapter numbers (sent as `{ \"list\": [1, 2] }` or the string `all`)."),
    budget: free("`{ maxCost?: number, maxTokens?: number }`."),
  }),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const { session } = context.runtime;
    const unknown = Object.keys(args).filter((key) => !(PILOT_EDIT_KEYS as readonly string[]).includes(key));
    if (unknown.length) throw new ToolError("invalid_arguments", `${unknown.slice(0, 3).join(", ")} cannot be sent here. The edit is { ${PILOT_EDIT_KEYS.join(", ")} }.`);
    const edit: PilotEdit = { ...args } as PilotEdit;
    const chapters = args.chapters as unknown;
    if (chapters && typeof chapters === "object" && !Array.isArray(chapters) && Array.isArray((chapters as { list?: unknown }).list)) edit.chapters = (chapters as { list: number[] }).list;
    let result: Awaited<ReturnType<typeof session.updatePilot>>;
    try {
      result = await session.updatePilot(edit);
    } catch (error) {
      if (error instanceof Error && /no pilot plan/i.test(error.message)) throw new ToolError("no_pilot", error.message);
      throw error;
    }
    if (result.problems.length) return json({ saved: false, problems: result.problems });
    return json({ saved: true, effect: result.effect, plan: result.plan });
  },
};

export const SQUAD_READ_TOOLS: readonly McpTool[] = [listSquads, describeSquad, pilotStatus];
export const SQUAD_RUN_TOOLS: readonly McpTool[] = [pilotPlan, pilotEdit];
