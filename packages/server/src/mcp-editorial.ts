import {
  EDITORIAL_ASSUMES_MAX,
  EDITORIAL_FEEDBACK_MAX,
  EDITORIAL_FEEDBACK_MAX_CHARS,
  EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS,
  EDITORIAL_FINAL_STATUSES,
  EDITORIAL_PRESETS,
  PILOT_STAGES,
  SQUAD_FAMILY_PRESETS,
  lineupToEditorialRequest,
  resolveSquadLineup,
  splitStage,
  editorialPreset,
  editorialRoundCriteria,
  editorialPresetWorkflow,
  editorialRunIdOf,
  editorialRunIds,
  isBookConflictError,
  prepareEditorialRun,
  readEditorialRunFromStore,
  type EditorialPresetId,
  type PilotStageId,
  type EditorialRunRequest,
  type EditorialRunState,
  type EditorialScope,
} from "narrarium-engine";
import { loadScriptingChapter } from "narrarium-engine/script";
import { boolean, choice, free, integer, list, shape, string } from "./mcp-schema.js";
import { squadRosterOf, squadsOf } from "./mcp-squads.js";
import { asInteger, asString, json, shorten, ToolError, type McpTool, type ToolContext } from "./mcp-kit.js";

/**
 * The tools of the editorial engine on a book's MCP: list the editorial runs and read one (what each round produced, what the Director decided, what
 * waits for the author), and start one — created in the book and driven by the book's autopilot, under the owner's switch, caps and limits like any
 * run. A run never writes the active files of the book: its versions wait as proposals for the author; only `apply: "replace"` (asked explicitly,
 * with `confirmReplace`) lets the final valid version replace the active one, the original archived.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function runSummary(state: EditorialRunState): Record<string, unknown> {
  const last = state.rounds[state.rounds.length - 1];
  return {
    runId: state.config.runId,
    preset: state.config.preset,
    mode: state.config.mode,
    scope: state.config.scope.label,
    status: state.status,
    rounds: `${state.rounds.length} of ${state.config.rounds.count} (${state.config.rounds.mode})`,
    ...(last?.final ?? last?.decision ? { lastDecision: { verdict: (last.final ?? last.decision)!.verdict, score: (last.final ?? last.decision)!.score, summary: (last.final ?? last.decision)!.summary } } : {}),
    ...(state.proposed ? { proposed: state.proposed } : {}),
    ...(state.stop ? { stop: state.stop.message } : {}),
    calls: state.usage.calls,
    cost: state.usage.cost,
    createdAt: state.config.createdAt,
  };
}

const editorialRuns: McpTool = {
  name: "editorial_runs",
  title: "List the editorial runs",
  description: "Lists the editorial runs of the book (newest first): what each worked on (preset, mode, scope), its status, its rounds, the Director's last decision, the version it proposes and what it cost. An editorial run is the collaboration of the agents (Brainstormer or Ghostwriter, Provocateurs, Guardians, readers, auditors, Director) on a part of the book; its versions are proposals and never overwrite the book.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ limit: integer("How many runs to list (default 20).", 1, 200) }),
  async run(context, args) {
    const entries = await context.runtime.store.list();
    const ids = editorialRunIds(entries.map((entry) => entry.path));
    const runs: Array<Record<string, unknown>> = [];
    for (const id of ids) {
      context.touch(`editorial/runs/${id}/run.json`);
      try {
        const read = await readEditorialRunFromStore(context.runtime.store, id);
        if (read) runs.push(runSummary(read.state));
      } catch (error) {
        runs.push({ runId: id, problem: error instanceof Error ? error.message : String(error) });
      }
    }
    runs.sort((left, right) => String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? "")));
    return json({ runs: runs.slice(0, asInteger(args.limit, 20)) });
  },
};

const editorialRun: McpTool = {
  name: "editorial_run",
  title: "Read an editorial run",
  description: "Reads one editorial run: its configuration, every round (the version made and why, the ideas and findings with their authors, the simulated readers' readings with their score of each criterion of the level's rubric, the rubric against the run's targets, the Director's decision on each idea with the reason, what the next version must do), the research it asked, the steps skipped or failed with their reason, how it stopped, the version it proposes, and what it was given to work from (the author's notes and feedback, the drafts it assumes).",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ runId: string("The id of the run (run-…), as editorial_runs lists it.") }, ["runId"]),
  async run(context, args) {
    const runId = asString(args.runId) ?? "";
    context.touch(`editorial/runs/${runId}/run.json`);
    let read;
    try {
      read = await readEditorialRunFromStore(context.runtime.store, runId);
    } catch (error) {
      throw new ToolError("invalid_input", error instanceof Error ? error.message : String(error));
    }
    if (!read) throw new ToolError("not_found", `There is no editorial run ${runId}.`);
    const { state } = read;
    return json({
      ...runSummary(state),
      objective: state.config.objective,
      targets: state.config.targets,
      participants: state.config.participants,
      apply: state.config.apply,
      rounds: state.rounds.map((round) => ({
        round: round.round,
        version: round.candidate,
        ideas: round.ideas.map((idea) => ({ id: idea.id, by: `${idea.by.name} (${idea.by.role})`, kind: idea.kind, title: idea.title, idea: idea.idea })),
        findings: round.findings.map((idea) => ({ id: idea.id, by: `${idea.by.name} (${idea.by.role})`, severity: idea.severity, title: idea.title, problem: idea.idea })),
        readers: round.judgements.map((judgement) => ({ reader: judgement.name, kind: judgement.kind, score: judgement.score, reaction: judgement.reaction, ...(judgement.criteria?.length ? { criteria: judgement.criteria } : {}) })),
        // The rubric of the level against the run's targets: the readers' average, the Director's score, the target and whether it is reached.
        ...(() => {
          const criteria = editorialRoundCriteria(state, round.round).filter((measure) => measure.readers !== null || measure.director !== null || measure.target !== undefined);
          return criteria.length ? { criteria } : {};
        })(),
        ...(round.decision ? { decision: round.decision } : {}),
        ...(round.final ? { final: round.final } : {}),
      })),
      research: state.research,
      skipped: state.steps.filter((step) => step.status !== "done").map((step) => ({ step: step.key, status: step.status, reason: step.reason })),
      open: state.open,
      ...(state.config.inputs ? { inputs: state.config.inputs } : {}),
      ...(state.config.assumes?.length ? { assumes: state.config.assumes } : {}),
    });
  },
};

/**
 * How many agents of one kind a run started through the MCP may name. The same numbers as the engine's limits (`EDITORIAL_MAX_*`, which the engine checks again): written here
 * because the engine an installed server runs with may be older than this server, and a constant it does not export is `undefined`.
 */
export const EDITORIAL_START_MAX_PROVOCATEURS = 16;
export const EDITORIAL_START_MAX_GUARDIANS = 16;
export const EDITORIAL_START_MAX_READERS = 40;
export const EDITORIAL_START_MAX_AUDITORS = 40;

type FeedbackItem = NonNullable<NonNullable<EditorialRunRequest["inputs"]>["feedback"]>[number];

const feedbackShape = shape({
  text: string("What was said, in the words of whoever said it.", { minLength: 1, maxLength: EDITORIAL_FEEDBACK_MAX_CHARS }),
  source: choice("author: the author's own note; real-reader: what a real reader said (not a simulated one).", ["author", "real-reader"]),
  name: string("How the author names the source («Anna, beta reader»).", { maxLength: 120 }),
  quote: string("The passage it is about, verbatim, when it is about one.", { maxLength: EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS }),
  ref: string("Where the passage is: the reference of a chapter or a scene.", { maxLength: 200 }),
  protect: boolean("The quoted passage must stay as it is: a version that loses it is refused (it needs `quote`)."),
}, ["text", "source"]);

/**
 * The scope of a scene (`<chapter folder>#<scene file>`, or the scene's uid after the `#`): among the written scenes, or — for the Scripting, which works on
 * chapters not written yet too — among the scenes of the chapter's Scripts and of its Synopsis entry. A scene the book does not have is said.
 */
async function sceneScope(context: ToolContext, preset: EditorialPresetId, reference: string): Promise<EditorialScope> {
  const separator = reference.indexOf("#");
  const folder = separator > 0 ? reference.slice(0, separator).trim() : "";
  const wanted = separator > 0 ? reference.slice(separator + 1).trim() : "";
  if (!folder || !wanted) throw new ToolError("invalid_input", "`scene` names the chapter's folder and the scene's file, joined by #: `001-arrival#002-the-letter`.");
  const missing = () => new ToolError("not_found", `There is no scene ${shorten(wanted, 80)} in the chapter ${shorten(folder, 80)}: list_chapters (and, for the Scripts, scripting_chapter) lists the scenes.`);
  if (editorialPresetWorkflow(editorialPreset(preset)) === "scripting") {
    const chapter = await loadScriptingChapter(context.runtime.store, { slug: folder });
    const scene = chapter?.scenes.find((entry) => entry.slot === wanted || entry.sceneUid === wanted);
    if (!chapter || !scene) throw missing();
    return { kind: "scene", ref: `scene:${chapter.slug}#${scene.slot}`, chapter: chapter.number, label: `Chapter ${chapter.number}, scene «${scene.title || scene.slot}»` };
  }
  const chapter = (await context.snapshot()).chapters.find((entry) => entry.slug === folder);
  const scene = chapter?.paragraphs.find((entry) => entry.slug === wanted || entry.uid === wanted);
  if (!chapter || !scene) throw missing();
  return { kind: "scene", ref: `scene:${chapter.slug}#${scene.slug}`, chapter: chapter.number, label: `Chapter ${chapter.number}, scene «${scene.title || scene.slug}»` };
}

const editorialStart: McpTool = {
  name: "editorial_start",
  title: "Start an editorial run",
  description: "Creates an editorial run in the book and starts the book's autopilot on it, as the app does: the agents work on the scope in rounds and the Director decides; the result is a proposal for the author (the active text is never overwritten) unless `apply` says otherwise. It spends the owner's AI credits: the owner's switch, daily caps and limit of runs apply. The run may make at most 200 model calls unless `maxCalls` (1 to 5000) says another number or `noCallLimit` asks for no limit on them (it then stops only by its rounds, the Director and the other limits). Presets: book-overview, synopsis, chapter-design, scene-design, chapter-scripting, scene-scripting, chapter-writing, scene-writing, book-review, brainstorm, finding-resolution, version-comparison, saga-overview, saga-design, saga-review. A preset about a chapter works on `chapter` (one planned in the Synopsis too, for the design and the Scripts); one about a scene (scene-scripting, scene-writing) on `scene`. The Scripting presets make a proposal of the Scripts, compared and chosen with scripting_proposal and scripting_choose; in `evaluate` mode the readers and the Director judge the Scripts and nothing is written. The run can also be given the auditors that take part (list_auditors lists them), the author's open notes on the chapter, what the author or real readers said (a quoted passage can be protected), and the drafts of the Synopsis it takes as a hypothesis; the engine checks them, and a request it finds wrong is refused with its reasons. With `idempotencyKey` a request sent again (after a lost answer) finds the run it created instead of creating and paying for a second one.",
  scope: "run",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    preset: choice("What kind of work.", EDITORIAL_PRESETS),
    chapter: integer("The chapter, by number (for the presets about a chapter).", 1, 100_000),
    scene: string("The scene (for the presets about a scene): the chapter's folder and the scene's file, joined by # (`001-arrival#002-the-letter`).", { minLength: 3, maxLength: 300 }),
    objective: string("What the author wants from this run, in words.", { maxLength: 4000 }),
    mode: choice("create, complete, review, refine, rewrite, evaluate (judges only), compare, resolve.", ["create", "complete", "review", "refine", "rewrite", "evaluate", "compare", "resolve"]),
    rounds: integer("How many rounds (default the preset's).", 1, 10),
    exact: boolean("true: exactly that many rounds; false (default): at most, stopping at the Director's approval."),
    forceFinalDecision: boolean("In the last round the Director decides every proposal and the final version is made and validated inside that round."),
    provocateurs: list("The Provocateurs that take part, by id or slug (list_team lists them; `devils-advocate`, `provocateur:custom:<key>`): each a call of its own.", string("An id or a slug."), EDITORIAL_START_MAX_PROVOCATEURS),
    guardians: list("The Guardians that take part, by id or slug (`authors-advocate`, `weaver` — the Plot weaver —, `guardian:custom:<key>`): each a call of its own; they defend what works and contest what makes it worse, they are not auditors.", string("An id or a slug."), EDITORIAL_START_MAX_GUARDIANS),
    guardianDialogue: boolean("The Guardians answer the Provocateurs: they are asked after them in each round, with their proposals and the previous version."),
    sentinels: list("Deprecated: read as `guardians`.", string("A slug."), EDITORIAL_START_MAX_GUARDIANS),
    readers: list("Slugs of the simulated readers.", string("A slug."), EDITORIAL_START_MAX_READERS),
    weaver: boolean("Deprecated: true adds the Guardian «Plot weaver» (`weaver`) to `guardians`."),
    auditors: list("The auditors that take part, by id (`auditor:show-dont-tell`, `auditor:custom:<slug>`, `auditor:evaluation-style:<slug>`): each checks the versions with its own mandate.", string("The id of an auditor.", { minLength: 1, maxLength: 120 }), EDITORIAL_START_MAX_AUDITORS),
    annotations: boolean("Work from the author's open notes on the chapter (the notes made reading it)."),
    feedback: list(`What the author or real readers said, to work from (at most ${EDITORIAL_FEEDBACK_MAX}).`, feedbackShape, EDITORIAL_FEEDBACK_MAX),
    assumes: list("Drafts of the Synopsis, by id, that the run takes as a hypothesis: what it makes depends on them.", string("The id of a draft of the Synopsis.", { minLength: 1, maxLength: 100 }), EDITORIAL_ASSUMES_MAX),
    apply: choice("What happens to the result: never (default: a proposal for the author), ask, delegate (the Director chooses within the mandate), replace (only with confirmReplace).", ["never", "ask", "delegate", "replace"]),
    confirmReplace: boolean("Required with apply: replace — the author authorised the final valid version to replace the active one (the original is archived)."),
    maxCalls: integer("The most model calls the run may make (default 200). Not with `noCallLimit`.", 1, 5000),
    noCallLimit: boolean("No limit on the model calls of the run; it stops only by its rounds, the Director and the other limits. Not with `maxCalls`."),
    targetScore: { type: "number", description: "The vote the Director's approval must reach, 1-10 (default 8).", minimum: 1, maximum: 10 },
    targetCriteria: free("Targets of the criteria of the level's rubric, 1-10, by criterion (`{\"voice\": 7, \"show_dont_tell\": 6}`): the readers' average of a round's version must reach each — a criterion no reader scores, the Director's score — or the Director's approval does not count. editorial_run shows the rubric of each round against them."),
    squad: string("An editorial squad (list_squads lists them) whose lineup for `stage` fills the run: its rounds, who takes part, the readers' gate, the Director's score and the limits. What you also send (`rounds`, `provocateurs`, `maxCalls`…) overrides it. Needs `stage`.", { maxLength: 120 }),
    stage: choice("With `squad`: the pilot stage the lineup is taken from (design-create, design-validate, scripting-create, scripting-validate, writing-create, writing-validate); its family must match the preset.", PILOT_STAGES),
    idempotencyKey: string("A key of the client for this request, the same when it sends the request again (after an answer that was lost): the same key finds the run it created instead of creating and paying for a second one.", { minLength: 8, maxLength: 200 }),
  }, ["preset"]),
  async run(context, args) {
    const { runtime, books } = context;
    books.assertNotInMaintenance();
    const preset = asString(args.preset) as EditorialPresetId;
    const chapter = typeof args.chapter === "number" ? args.chapter : undefined;
    const apply = asString(args.apply) as EditorialRunRequest["apply"] | undefined;
    if (apply === "replace" && args.confirmReplace !== true) throw new ToolError("invalid_input", "apply: replace needs confirmReplace: true — the author's explicit authorisation to replace the active version.");
    if (args.noCallLimit === true && typeof args.maxCalls === "number") throw new ToolError("invalid_input", "noCallLimit: true and maxCalls cannot be given together: ask for no limit on the model calls, or for a limit of them.");
    const scene = asString(args.scene)?.trim();
    const scope: EditorialScope = scene
      ? await sceneScope(context, preset, scene)
      : chapter !== undefined
        ? { kind: "chapter" as const, ref: `chapter:${chapter}`, chapter, label: `Chapter ${chapter}` }
        : { kind: (preset.startsWith("saga-") ? "saga" : "book") as "saga" | "book", ref: preset.startsWith("saga-") ? "saga:self" : "book:self", label: preset.startsWith("saga-") ? "The saga" : "The book" };
    // The feedback as the engine's request takes it: the engine checks it (a protected passage needs its quote, the lengths, the ids).
    const feedback: FeedbackItem[] | undefined = Array.isArray(args.feedback)
      ? (args.feedback as Array<Record<string, unknown>>).map((item) => ({
        text: asString(item.text) ?? "",
        source: item.source === "real-reader" ? "real-reader" as const : "author" as const,
        ...(asString(item.name) ? { name: asString(item.name) } : {}),
        ...(asString(item.quote) ? { quote: asString(item.quote) } : {}),
        ...(asString(item.ref) ? { ref: asString(item.ref) } : {}),
        ...(item.protect === true ? { protect: true } : {}),
      }))
      : undefined;
    let request: EditorialRunRequest = {
      preset,
      scope,
      ...(asString(args.objective) ? { objective: asString(args.objective) } : {}),
      ...(asString(args.mode) ? { mode: asString(args.mode) as EditorialRunRequest["mode"] } : {}),
      rounds: { ...(typeof args.rounds === "number" ? { count: args.rounds } : {}), ...(args.exact === true ? { mode: "exact" as const } : {}), ...(typeof args.forceFinalDecision === "boolean" ? { forceFinalDecision: args.forceFinalDecision } : {}) },
      participants: {
        ...(Array.isArray(args.provocateurs) ? { provocateurs: args.provocateurs.map(String) } : {}),
        ...(Array.isArray(args.guardians) ? { guardians: args.guardians.map(String) } : {}),
        ...(typeof args.guardianDialogue === "boolean" ? { guardianDialogue: args.guardianDialogue } : {}),
        // The names of the old contract, read by the engine as the new ones and said back (`deprecations`).
        ...(Array.isArray(args.sentinels) ? { sentinels: args.sentinels.map(String) } : {}),
        ...(Array.isArray(args.readers) ? { readers: args.readers.map(String) } : {}),
        ...(typeof args.weaver === "boolean" ? { weaver: args.weaver } : {}),
        ...(Array.isArray(args.auditors) ? { auditors: args.auditors.map(String) } : {}),
      },
      ...(typeof args.annotations === "boolean" || feedback ? { inputs: { ...(typeof args.annotations === "boolean" ? { annotations: args.annotations } : {}), ...(feedback ? { feedback } : {}) } } : {}),
      ...(Array.isArray(args.assumes) ? { assumes: args.assumes.map(String) } : {}),
      ...(apply ? { apply } : {}),
      ...(args.noCallLimit === true ? { limits: { maxCalls: null } } : typeof args.maxCalls === "number" ? { limits: { maxCalls: args.maxCalls } } : {}),
      // The targets as the engine's request takes them: the engine checks them (a vote and each criterion from 1 to 10, the criteria keyed as the rubrics are).
      ...(typeof args.targetScore === "number" || (args.targetCriteria && typeof args.targetCriteria === "object") ? { targets: {
        ...(typeof args.targetScore === "number" ? { score: args.targetScore } : {}),
        ...(args.targetCriteria && typeof args.targetCriteria === "object" && !Array.isArray(args.targetCriteria) ? { criteria: Object.fromEntries(Object.entries(args.targetCriteria as Record<string, unknown>).map(([criterion, value]) => [criterion, typeof value === "number" ? value : Number.NaN])) } : {}),
      } } : {}),
    };
    const squadId = asString(args.squad)?.trim();
    const stage = asString(args.stage) as PilotStageId | undefined;
    if (squadId || stage) {
      if (!squadId || !stage) throw new ToolError("invalid_input", "`squad` and `stage` go together: the editorial squad's lineup is the one of that stage.");
      const { family, kind } = splitStage(stage);
      if (!SQUAD_FAMILY_PRESETS[family][kind].includes(preset)) throw new ToolError("invalid_input", `The preset ${preset} is not a ${family} ${kind} run: use ${SQUAD_FAMILY_PRESETS[family][kind].join(" or ")}.`);
      const roster = await squadRosterOf(context);
      const squad = (await squadsOf(context, roster.language)).squads.find((entry) => entry.id === squadId);
      if (!squad) throw new ToolError("not_found", `There is no editorial squad "${squadId.slice(0, 60)}": list_squads lists them.`);
      if (squad.family !== family) throw new ToolError("invalid_input", `The editorial squad ${squad.id} is for ${squad.family}, not for ${stage}.`);
      const base = lineupToEditorialRequest(resolveSquadLineup(squad, stage, roster), { preset, scope, language: roster.language, ...(request.mode ? { mode: request.mode } : {}), ...(request.objective ? { objective: request.objective } : {}) });
      const given = request;
      const sent = (record: object | undefined) => Object.fromEntries(Object.entries(record ?? {}).filter((entry) => entry[1] !== undefined));
      request = {
        ...base,
        ...given,
        scope,
        rounds: { ...base.rounds, ...sent(given.rounds) },
        participants: { ...base.participants, ...sent(given.participants) },
        targets: { ...base.targets, ...sent(given.targets) },
        limits: { ...base.limits, ...sent(given.limits) },
        apply: given.apply ?? base.apply,
      };
    }
    // A request sent again with the same idempotency key finds the run it created (D13, F-C4): nothing is created, started or paid again.
    const idempotencyKey = asString(args.idempotencyKey);
    const runId = idempotencyKey ? await editorialRunIdOf(idempotencyKey) : undefined;
    const existing = runId ? await readEditorialRunFromStore(runtime.store, runId) : null;
    if (existing) return json({ started: runId, existing: true, ...runSummary(existing.state), final: EDITORIAL_FINAL_STATUSES.includes(existing.state.status) });
    const prepared = await prepareEditorialRun(runtime.store, new Date(), request, { createdBy: "mcp", ...(runId ? { runId } : {}) });
    if (!prepared.state) throw new ToolError("invalid_input", prepared.problems.join("; "));
    try {
      await context.commit(prepared.changes, `editorial run ${prepared.state.config.preset}`);
    } catch (error) {
      // The same request created it meanwhile: that run is the answer.
      const raced = runId && isBookConflictError(error) ? await readEditorialRunFromStore(runtime.store, runId) : null;
      if (raced) return json({ started: runId, existing: true, ...runSummary(raced.state), final: EDITORIAL_FINAL_STATUSES.includes(raced.state.status) });
      throw error;
    }
    await books.startRun(runtime, { editorial: { runs: [prepared.state.config.runId] } });
    return json({ started: prepared.state.config.runId, ...runSummary(prepared.state), final: EDITORIAL_FINAL_STATUSES.includes(prepared.state.status), ...(prepared.deprecations?.length ? { deprecations: prepared.deprecations } : {}) });
  },
};

export const EDITORIAL_READ_TOOLS: readonly McpTool[] = [editorialRuns, editorialRun];
export const EDITORIAL_RUN_TOOLS: readonly McpTool[] = [editorialStart];
