import {
  VERSION_LEVELS,
  VersionOperationError,
  adoptBrainstormVersion,
  askReadersAboutVersions,
  continueVersionOperation,
  loadPendingVersionOperations,
  setAsideBrainstormCandidate,
  isVersionOperationId,
  listVersionComparisons,
  listVersionMerges,
  mergeVersions,
  readVersionComparison,
  readVersionMerge,
  readVersionRef,
  readVersionRegeneration,
  readVersionUnit,
  regenerateVersion,
  VERSION_COMPARISONS_DIRECTORY,
  VERSION_MERGES_DIRECTORY,
  VERSION_REGENERATIONS_DIRECTORY,
  versionComparisonPath,
  versionMergePath,
  versionRegenerationPath,
  type VersionComparisonRecord,
  type VersionMergeRecord,
  type VersionRef,
  type VersionUnit,
} from "narrarium-engine";
import { boolean, choice, integer, list, shape, string } from "./mcp-schema.js";
import { asInteger, asString, json, mcpStore, shorten, ToolError, type McpTool } from "./mcp-kit.js";

/**
 * The universal comparison on a book's MCP (mandate 2 §8, parity with the web app): «Merge with a prompt» (the Director instructs, the Ghostwriter writes C,
 * the Director validates; C is a NEW proposal of its level, never applied unless the author delegated it and it is valid, fresh and unlocked), «Regenerate
 * with a prompt» (a new proposal from the same base, the previous one kept, superseded) and «Ask the readers» (blind judgements of two versions, kept in
 * the book; nothing else changes) — for an entry of the Synopsis or the description of the book, the Scripts of a chapter, a chapter's prose, the
 * alternatives of a Brainstorming run. The same engine services as the web app, through this server's AI (the owner's switch and caps first) and its
 * store: every reply committed as it arrives, said in the audit. A request sent again with the same `idempotencyKey` finds what it started (and goes on
 * with it when it stopped) instead of paying for it twice.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const RUN = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const unitProperties = {
  level: choice("What the versions are: design (an entry of the Synopsis, or the description of the book), scripting (the Scripts of a chapter), writing (a chapter's prose), brainstorming (the alternatives of a run).", VERSION_LEVELS),
  chapter: string("design: the chapter of the entry, by number (omit with target book); scripting and writing: the folder of the chapter (`003-the-key`).", { minLength: 1, maxLength: 120 }),
  target: choice("design: entry (default) or book (the description of the book).", ["entry", "book"]),
  scenes: list("scripting and writing: only these scenes (the names of their files, `001-the-quay`).", string("A scene.", { minLength: 3, maxLength: 120 }), 200),
  run: string("brainstorming: the run (run-…).", { minLength: 4, maxLength: 60 }),
};

const refDescription = "`current` (the version the book has now), `candidate:<id>` (a proposal of its level), or `run:<run>/<version>` (a version of an editorial run).";

/** The unit a call names, checked by the engine's reading. */
function unitOf(args: Record<string, unknown>): VersionUnit {
  const level = asString(args.level);
  const chapter = asString(args.chapter)?.trim();
  const raw: Record<string, unknown> = { level };
  if (level === "design") {
    if (asString(args.target) === "book") raw.target = "book";
    else {
      raw.target = "entry";
      raw.number = chapter && /^\d+$/.test(chapter) ? Number(chapter) : undefined;
    }
  } else if (level === "brainstorming") raw.run = asString(args.run);
  else {
    raw.chapter = chapter;
    if (Array.isArray(args.scenes)) raw.scenes = args.scenes;
  }
  const unit = readVersionUnit(raw);
  if (!unit) throw new ToolError("invalid_arguments", level === "design" ? "A Design unit is `chapter` (the number of the entry) or `target: book`." : level === "brainstorming" ? "A Brainstorming unit is its `run` (run-…)." : "A Scripting or Writing unit is its `chapter` (the folder, `003-the-key`) and, optionally, `scenes`.");
  return unit;
}

function refOf(value: unknown, name: string, fallback?: VersionRef): VersionRef {
  if (value === undefined && fallback) return fallback;
  const ref = readVersionRef(value);
  if (!ref) throw new ToolError("invalid_arguments", `\`${name}\` is ${refDescription} — not «${shorten(String(value ?? ""), 60)}».`);
  return ref;
}

function refused(error: unknown): never {
  if (error instanceof VersionOperationError) throw new ToolError(error.code === "not_found" ? "not_found" : "invalid_input", error.message);
  throw error;
}

function mergeSummary(record: VersionMergeRecord): Record<string, unknown> {
  return {
    merge: record.id,
    level: record.level,
    status: record.status,
    ...(record.result ? { candidate: record.result.candidate, path: record.result.path, valid: record.result.valid } : {}),
    a: record.a.ref,
    b: record.b.ref,
    prompt: record.prompt,
    mode: record.mode,
    ...(record.instructions ? { instructions: { verdict: record.instructions.verdict, summary: record.instructions.summary, keepFromA: record.instructions.keepFromA, keepFromB: record.instructions.keepFromB, instructions: record.instructions.instructions, constraints: record.instructions.constraints, conflicts: record.instructions.conflicts } } : {}),
    ...(record.validation ? { validation: { valid: record.validation.valid, problems: [...record.validation.deterministic, ...record.validation.problems], rationale: record.validation.rationale } } : {}),
    ...(record.stale?.length ? { stale: record.stale } : {}),
    ...(record.delegation ? { delegation: record.delegation } : {}),
    problems: record.problems,
    ...(record.error ? { error: record.error } : {}),
    calls: record.usage.calls,
    ...(record.usage.cost !== undefined ? { cost: record.usage.cost } : {}),
    createdAt: record.created_at,
  };
}

function comparisonSummary(record: VersionComparisonRecord): Record<string, unknown> {
  return {
    comparison: record.id,
    level: record.level,
    judge: record.judge,
    status: record.status,
    a: record.a.ref,
    b: record.b.ref,
    rubric: record.rubric.map((criterion) => criterion.key),
    summary: record.summary,
    locks: record.locks,
    readers: record.judgements.map((judgement) => ({ reader: judgement.name, preferred: judgement.preferred, reasons: judgement.reasons, ...(judgement.error ? { error: judgement.error } : {}) })),
    ...(record.director ? { director: { choice: record.director.choice, rationale: record.director.rationale } } : {}),
    calls: record.usage.calls,
    createdAt: record.created_at,
  };
}

const versionOperations: McpTool = {
  name: "version_operations",
  title: "List the merges, regenerations and comparisons",
  description: "Lists the operations of the universal comparison of the book (newest first) — the merges with a prompt (their status, the proposal C they made, the Director's instructions and validation), the regenerations and the readers' (or the Director's) comparisons of two versions, and first those that stopped half-way (`pending`: what each saved, and whether version_continue can go on with it now) —, or reads one in full by its id (merge-…, regen-…, cmp-…).",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ id: string("The id of one operation (merge-…, regen-…, cmp-…) to read in full.", { minLength: 6, maxLength: 60 }), limit: integer("How many of each to list (default 20).", 1, 200) }),
  async run(context, args) {
    const id = asString(args.id);
    const store = context.runtime.store;
    if (id) {
      const path = isVersionOperationId("merge", id) ? versionMergePath(id) : isVersionOperationId("cmp", id) ? versionComparisonPath(id) : isVersionOperationId("regen", id) ? versionRegenerationPath(id) : null;
      if (!path) throw new ToolError("invalid_arguments", `${shorten(id, 60)} is not the id of a merge, a regeneration or a comparison.`);
      context.touch(path);
      const file = await store.read(path);
      const record = file ? (isVersionOperationId("merge", id) ? readVersionMerge(file.content) : isVersionOperationId("cmp", id) ? readVersionComparison(file.content) : readVersionRegeneration(file.content)) : null;
      if (!record) throw new ToolError("not_found", `There is no readable operation ${id}.`);
      return json(record);
    }
    context.touch(`${VERSION_MERGES_DIRECTORY}/`, `${VERSION_COMPARISONS_DIRECTORY}/`, `${VERSION_REGENERATIONS_DIRECTORY}/`);
    const paths = (await store.list()).map((entry) => entry.path).filter((path) => [VERSION_MERGES_DIRECTORY, VERSION_COMPARISONS_DIRECTORY, VERSION_REGENERATIONS_DIRECTORY].some((folder) => path.startsWith(`${folder}/`)) && path.endsWith(".json"));
    const files = (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
    const limit = asInteger(args.limit, 20);
    const regenerations = files.filter((file) => file.path.startsWith(`${VERSION_REGENERATIONS_DIRECTORY}/`)).map((file) => readVersionRegeneration(file.content)).filter((record) => Boolean(record)).sort((left, right) => right!.created_at.localeCompare(left!.created_at));
    const pending = await loadPendingVersionOperations(store, { now: new Date() });
    return json({
      pending: pending.map((operation) => ({ kind: operation.kind, id: operation.id, level: operation.level, status: operation.status, refs: operation.refs, ...(operation.prompt ? { prompt: operation.prompt } : {}), saved: operation.saved, ...(operation.error ? { error: operation.error } : {}), updatedAt: operation.updatedAt, resumable: operation.resumable })),
      merges: listVersionMerges(files).slice(0, limit).map(mergeSummary),
      regenerations: regenerations.slice(0, limit).map((record) => ({ regeneration: record!.id, level: record!.level, status: record!.status, previous: record!.previous.ref, ...(record!.result ? { candidate: record!.result.candidate } : {}), prompt: record!.prompt, problems: record!.problems, createdAt: record!.created_at })),
      comparisons: listVersionComparisons(files).slice(0, limit).map(comparisonSummary),
    });
  },
};

const versionMerge: McpTool = {
  name: "version_merge",
  title: "Merge two versions with a prompt",
  description: "Merges two versions of the same part of the book into a third one, C, as the app's «Merge with a prompt» does: the Director compares A and B, reads what the author wants to keep of each (or lets the system choose creatively) and instructs — never against a lock of the author: such a request answers needs_author —; the Ghostwriter writes C (a structured entry of the Synopsis, a valid Script, prose scene by scene); the Director validates the C that was written, after a check of the locks no reply can overrule, with one repair at most (else C is kept as incomplete with its problems). C is a NEW proposal (origin merge, its parents and their fingerprints, the prompt, the instructions and the validation): A and B do not change, and C waits for the author — unless `apply: delegate`, and then only a valid C whose inputs did not change. Every reply is committed as it arrives; with the same `idempotencyKey` a request sent again finds the merge (and goes on with it when it stopped). It spends the owner's AI credits.",
  scope: "run",
  annotations: RUN,
  inputSchema: shape({
    ...unitProperties,
    a: string(`Version A: ${refDescription} Default: current.`, { minLength: 7, maxLength: 160 }),
    b: string(`Version B, a proposal: ${refDescription.replace("`current` (the version the book has now), ", "")}`, { minLength: 7, maxLength: 160 }),
    prompt: string("What to keep of A and of B, in the author's words (required unless mode is creative).", { maxLength: 4000 }),
    mode: choice("instructed (the prompt says what to keep; default with a prompt) or creative (the system chooses for the good of the book).", ["instructed", "creative"]),
    brainstormer: boolean("design and brainstorming: the Brainstormer adds ideas before the Ghostwriter writes (one more call)."),
    apply: choice("never (default: C waits for the author) or delegate (the author delegates the adoption of a valid, fresh and unlocked C to the Director).", ["never", "delegate"]),
    idempotencyKey: string("A key of the client for this request, the same when it sends it again: the same key finds the same merge.", { minLength: 8, maxLength: 200 }),
  }, ["level", "b"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const unit = unitOf(args);
    const prompt = asString(args.prompt) ?? "";
    const mode = asString(args.mode) === "creative" ? "creative" : asString(args.mode) === "instructed" || prompt.trim() ? "instructed" : "creative";
    const snapshot = await context.snapshot();
    context.touch(`${VERSION_MERGES_DIRECTORY}/`);
    try {
      const result = await mergeVersions({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en" }, {
        unit,
        a: refOf(args.a, "a", { kind: "current" }),
        b: refOf(args.b, "b"),
        prompt,
        mode,
        ...(args.brainstormer === true ? { brainstormer: true } : {}),
        ...(asString(args.apply) === "delegate" ? { apply: "delegate" as const } : {}),
        by: "mcp",
        ...(asString(args.idempotencyKey) ? { idempotencyKey: asString(args.idempotencyKey) } : {}),
      });
      return json(mergeSummary(result.record));
    } catch (error) {
      return refused(error);
    }
  },
};

const versionRegenerate: McpTool = {
  name: "version_regenerate",
  title: "Regenerate a proposal with a prompt",
  description: "Makes a proposal again as the author asks, from the same base (the version the book has now), as the app's «Regenerate with a prompt» does: the Brainstormer for the Design and Brainstorming, the Ghostwriter (scene by scene) for the Scripts and the prose; no loop, no Director. The new proposal says its prompt and its parent; the previous one is kept, marked superseded. Every reply is committed as it arrives. It spends the owner's AI credits.",
  scope: "run",
  annotations: RUN,
  inputSchema: shape({
    ...unitProperties,
    candidate: string(`The proposal to make again: ${refDescription.replace("`current` (the version the book has now), ", "")}`, { minLength: 7, maxLength: 160 }),
    prompt: string("What should change, in the author's words.", { minLength: 1, maxLength: 4000 }),
    idempotencyKey: string("A key of the client for this request, the same when it sends it again.", { minLength: 8, maxLength: 200 }),
  }, ["level", "candidate", "prompt"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const unit = unitOf(args);
    const snapshot = await context.snapshot();
    context.touch(`${VERSION_REGENERATIONS_DIRECTORY}/`);
    try {
      const result = await regenerateVersion({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en" }, {
        unit,
        candidate: refOf(args.candidate, "candidate"),
        prompt: asString(args.prompt) ?? "",
        by: "mcp",
        ...(asString(args.idempotencyKey) ? { idempotencyKey: asString(args.idempotencyKey) } : {}),
      });
      return json({ regeneration: result.id, status: result.status, ...(result.candidate ? { candidate: result.candidate.id, path: result.candidate.path } : {}), problems: result.problems, ...(result.error ? { error: result.error } : {}), calls: result.usage.calls });
    } catch (error) {
      return refused(error);
    }
  },
};

const versionAskReaders: McpTool = {
  name: "version_ask_readers",
  title: "Ask the readers about two versions",
  description: "Asks the book's simulated readers to judge two versions, as the app's «Ask the readers» does: each reader on its own (a call each), BLIND (Version 1 and Version 2 in an order a seed decides, nothing that says which is the book's or who wrote either), on the rubric of the level (a Script is judged as the direction of a scene, never on its prose). Nothing of the book changes: the judgements are kept as a comparison, each committed as it arrives. A version that breaks a lock of the author is never the best valid one, whatever its scores. It spends the owner's AI credits.",
  scope: "run",
  annotations: RUN,
  inputSchema: shape({
    ...unitProperties,
    a: string(`Version A: ${refDescription} Default: current.`, { minLength: 7, maxLength: 160 }),
    b: string(`Version B: ${refDescription}`, { minLength: 7, maxLength: 160 }),
    readers: list("The readers asked (their slugs, as the readers' profiles name them); default: the first enabled ones of the panel.", string("A reader.", { minLength: 1, maxLength: 120 }), 12),
    idempotencyKey: string("A key of the client for this request, the same when it sends it again.", { minLength: 8, maxLength: 200 }),
  }, ["level", "b"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const unit = unitOf(args);
    const snapshot = await context.snapshot();
    context.touch(`${VERSION_COMPARISONS_DIRECTORY}/`);
    try {
      const record = await askReadersAboutVersions({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en" }, {
        unit,
        a: refOf(args.a, "a", { kind: "current" }),
        b: refOf(args.b, "b"),
        ...(Array.isArray(args.readers) ? { readers: args.readers.map(String) } : {}),
        by: "mcp",
        ...(asString(args.idempotencyKey) ? { idempotencyKey: asString(args.idempotencyKey) } : {}),
      });
      return json(comparisonSummary(record));
    } catch (error) {
      return refused(error);
    }
  },
};

const versionContinue: McpTool = {
  name: "version_continue",
  title: "Continue a merge, a regeneration or a reading that stopped",
  description: "Continues an operation of the universal comparison that stopped half-way (a failure of the AI, a closed tab, a restart) from its next step, as the app's «Continue» does: what it saved — the Director's instructions, a scene, a reader's judgement — is never asked again. One whose versions changed since is not continued on the new ones: it is kept, marked stale. One saved less than a minute and a half ago that did not fail may still be running elsewhere: it is refused as a conflict, nothing asked. version_operations lists them (`pending`). It spends the owner's AI credits.",
  scope: "run",
  annotations: RUN,
  inputSchema: shape({
    kind: choice("What it is.", ["merge", "regeneration", "comparison"]),
    id: string("Its id (merge-…, regen-…, cmp-…).", { minLength: 6, maxLength: 60 }),
  }, ["kind", "id"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const kind = asString(args.kind) === "regeneration" ? "regeneration" : asString(args.kind) === "comparison" ? "comparison" : "merge";
    const snapshot = await context.snapshot();
    context.touch(`${VERSION_MERGES_DIRECTORY}/`, `${VERSION_REGENERATIONS_DIRECTORY}/`, `${VERSION_COMPARISONS_DIRECTORY}/`);
    try {
      const continued = await continueVersionOperation({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en" }, { kind, id: asString(args.id) ?? "" });
      if (continued.kind === "merge") return json(mergeSummary(continued.result.record));
      if (continued.kind === "comparison") return json(comparisonSummary(continued.record));
      const result = continued.result;
      return json({ regeneration: result.id, status: result.status, ...(result.candidate ? { candidate: result.candidate.id, path: result.candidate.path } : {}), problems: result.problems, ...(result.error ? { error: result.error } : {}), calls: result.usage.calls });
    } catch (error) {
      if (error instanceof VersionOperationError && error.code === "busy") throw new ToolError("conflict", error.message);
      return refused(error);
    }
  },
};

const versionBrainstormChoose: McpTool = {
  name: "version_brainstorm_choose",
  title: "Adopt or set aside an alternative of a Brainstorming run",
  description: "Relays the author's choice about an alternative of a Brainstorming run, only when the author made it, as the app does (no AI): `adopt` makes its proposals ideas of the book's editorial memory (bible/ideas.yml), accepted by the author, in one entry that names the run and the alternative — never a change of the Synopsis or the prose, which a run never writes; adopting it again changes nothing —; `set_aside` marks a proposal made by a merge or a regeneration as set aside (it stays readable, comparable and adoptable; a version of the run itself stays in the run).",
  scope: "write",
  annotations: WRITE,
  inputSchema: shape({
    run: string("The Brainstorming run (run-…).", { minLength: 4, maxLength: 60 }),
    version: string("The alternative: `run:<run>/<version>` (a version of the run) or `candidate:<id>` (a proposal made by a merge or a regeneration).", { minLength: 7, maxLength: 160 }),
    action: choice("adopt or set_aside.", ["adopt", "set_aside"]),
    reason: string("Why, in a sentence (kept with the ideas adopted).", { maxLength: 1200 }),
  }, ["run", "version", "action"]),
  async run(context, args) {
    const unit = unitOf({ level: "brainstorming", run: args.run });
    const ref = refOf(args.version, "version");
    const snapshot = await context.snapshot();
    const ports = { store: mcpStore(context), now: () => new Date(), language: snapshot.book.language || "en" };
    if (asString(args.action) === "set_aside") {
      if (ref.kind !== "candidate") throw new ToolError("invalid_input", "Only a proposal made by a merge or a regeneration is set aside: a version of the run stays in the run.");
      try {
        return json({ setAside: true, ...(await setAsideBrainstormCandidate(ports, { unit, id: ref.id, by: "author" })) });
      } catch (error) {
        return refused(error);
      }
    }
    const reason = asString(args.reason)?.trim();
    try {
      const adopted = await adoptBrainstormVersion(ports, { unit, ref, by: "author", ...(reason ? { reason } : {}) });
      return json({ adopted: true, entry: adopted.entry, ideas: adopted.ideas, ...(adopted.candidate ? { candidate: adopted.candidate } : {}), changed: adopted.changed });
    } catch (error) {
      return refused(error);
    }
  },
};

export const VERSION_READ_TOOLS: readonly McpTool[] = [versionOperations];
export const VERSION_WRITE_TOOLS: readonly McpTool[] = [versionBrainstormChoose];
export const VERSION_RUN_TOOLS: readonly McpTool[] = [versionMerge, versionRegenerate, versionAskReaders, versionContinue];
