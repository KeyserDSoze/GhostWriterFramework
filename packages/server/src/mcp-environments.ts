import {
  BookConflictError,
  CONSOLIDATION_LEVELS,
  DESIGN_BOOK_REF,
  INSTRUCTIONS_FILE,
  INSTRUCTION_SCOPES,
  InstructionsError,
  ConsolidationError,
  consolidateUnits,
  consolidateWriting,
  consolidationLedgerPath,
  designUnits,
  instructionConflictText,
  instructionsBlock,
  instructionsFor,
  loadConsolidationLedger,
  loadOutline,
  readInstructions,
  reopenUnits,
  saveInstruction,
  scriptingConsolidationUnits,
  setInstructionStatus,
  unitConsolidationState,
  writingConsolidationUnits,
  type BookSnapshot,
  type BookStore,
  type ConsolidationLevel,
  type ConsolidationOutcome,
  type ConsolidationResult,
  type ConsolidationUnit,
  type InstructionScope,
  type InstructionTarget,
  type ParsedOutline,
} from "narrarium-engine";
import { boolean, choice, free, integer, list, shape, string } from "./mcp-schema.js";
import { asInteger, asString, json, mcpStore, shorten, ToolError, type McpTool, type ToolContext } from "./mcp-kit.js";

/**
 * The three environments on a book's MCP (mandate 2 §10, parity with the web app and its Copilot): where the units of Design, Scripting and Writing stand
 * (to do, in progress, in review, awaiting a decision, consolidated, reopened; changed since, possibly stale, a proposal waiting) with the persistent
 * instructions that apply to each; consolidating and reopening them (the engine's ledger and baselines, never the text, a lock, a freeze, a Script or a
 * draft); and the author's persistent instructions — read as every agent receives them, added, edited, disabled or enabled, a conflict with a locked
 * decision said first and saved only once confirmed (the lock still wins). The same engine services as the web app, through this server's store: one
 * commit per change, said in the audit. Merging, regenerating and the readers' judgement of versions are `mcp-versions.ts`'s; the Writing's proposals
 * `mcp-writing.ts`'s.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const UNITS_MAX = 400;

const levelProperty = choice("The environment: design (the entries of the Synopsis and the description of the book), scripting (the Scripts of the chapters and their scenes), writing (the prose of the chapters and their scenes).", CONSOLIDATION_LEVELS);
const chaptersProperty = list("Chapters, by number (their chapter-level unit).", integer("A chapter number.", 1, 100_000), 100);
const scenesProperty = list("Scenes, by the ref of their unit (`scene:<uid>`, or `scene:<chapter folder>#<scene file>`) as consolidation_status lists them.", string("A scene's ref.", { minLength: 3, maxLength: 300 }), 200);

function levelOf(args: Record<string, unknown>): ConsolidationLevel {
  const level = asString(args.level);
  if (!level || !(CONSOLIDATION_LEVELS as readonly string[]).includes(level)) throw new ToolError("invalid_arguments", "level must be design, scripting or writing.");
  return level as ConsolidationLevel;
}

const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === "number" && Number.isInteger(entry)) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

interface EnvironmentReading {
  store: BookStore;
  snapshot: BookSnapshot;
  outline: ParsedOutline;
}

async function reading(context: ToolContext): Promise<EnvironmentReading> {
  const store = mcpStore(context);
  const snapshot = await context.snapshot();
  return { store, snapshot, outline: await loadOutline(store, snapshot) };
}

/** The units of an environment as the engine lists them for its page (chapters in order, each followed by its scenes). */
async function unitsOf(book: EnvironmentReading, level: ConsolidationLevel): Promise<ConsolidationUnit[]> {
  if (level === "design") return designUnits(book.outline);
  if (level === "scripting") return scriptingConsolidationUnits(book.store, { snapshot: book.snapshot });
  return writingConsolidationUnits(book.store, { snapshot: book.snapshot });
}

/** The units a call names: the description of the book, chapters by number, scenes by ref; and what it names that the book does not have. */
function selected(units: readonly ConsolidationUnit[], args: Record<string, unknown>, level: ConsolidationLevel): { units: ConsolidationUnit[]; missing: string[] } {
  const chosen: ConsolidationUnit[] = [];
  const missing: string[] = [];
  const add = (unit: ConsolidationUnit) => {
    if (!chosen.includes(unit)) chosen.push(unit);
  };
  if (args.book === true) {
    if (level !== "design") throw new ToolError("invalid_arguments", "The description of the book is a unit of design only.");
    const unit = units.find((entry) => entry.ref === DESIGN_BOOK_REF);
    if (unit) add(unit);
    else missing.push(DESIGN_BOOK_REF);
  }
  for (const number of numbers(args.chapters)) {
    const unit = units.find((entry) => entry.chapter === number && entry.ref.startsWith("chapter:"));
    if (unit) add(unit);
    else missing.push(`chapter ${number}`);
  }
  for (const scene of strings(args.scenes)) {
    const ref = scene.startsWith("scene:") ? scene : `scene:${scene}`;
    const unit = units.find((entry) => entry.ref === ref);
    if (unit) add(unit);
    else missing.push(ref);
  }
  if (!chosen.length && !missing.length) throw new ToolError("invalid_arguments", "Say which units: chapters (by number), scenes (by ref) or, in design, the description of the book (book: true).");
  return { units: chosen, missing };
}

/** The work on a unit as the persistent instructions see it (B32): its environment, its chapter (uid, number, folder) and its scenes. */
function instructionTarget(book: EnvironmentReading, level: ConsolidationLevel, chapter?: number, scene?: string): InstructionTarget {
  if (chapter === undefined) return { level, ...(scene ? { scenes: [scene.startsWith("scene:") ? sceneOf(scene) : { key: scene }] } : {}) };
  const entry = book.outline.chapters.find((item) => item.number === chapter);
  const written = book.snapshot.chapters.find((item) => item.number === chapter);
  const entryUid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid.trim() : "";
  const uid = written?.uid || entryUid || undefined;
  const scenes = scene ? [sceneOf(scene.startsWith("scene:") ? scene : `scene:${scene}`)] : (written?.paragraphs ?? []).map((paragraph) => ({ ...(paragraph.uid ? { uid: paragraph.uid } : {}), key: `${written!.slug}#${paragraph.slug}` }));
  return { level, chapter: { ...(uid ? { uid } : {}), number: chapter, ...(written ? { slug: written.slug } : {}) }, ...(scenes.length ? { scenes } : {}) };
}

function sceneOf(ref: string): { uid?: string; key?: string } {
  const id = ref.slice("scene:".length);
  return id.includes("#") ? { key: id } : { uid: id };
}

async function instructionSet(store: BookStore) {
  const file = await store.read(INSTRUCTIONS_FILE);
  return readInstructions(file?.content);
}

const outcomeLine = (outcome: ConsolidationOutcome) => ({ ref: outcome.ref, ...(outcome.label ? { label: outcome.label } : {}), outcome: outcome.outcome, ...(outcome.reason ? { reason: outcome.reason } : {}) });

const consolidationStatus: McpTool = {
  name: "consolidation_status",
  title: "Where the units of an environment stand",
  description: "Lists the units of an environment — design: the entries of the Synopsis (and the description of the book); scripting: the Scripts of each chapter and of its scenes; writing: the prose of each chapter and of its scenes — with where each stands, as the app shows it: its phase (todo, working, review, decision, consolidated, reopened), whether it changed since it was consolidated, what it depends on that changed or was reopened (possibly stale), whether a proposal of it waits, its consolidation record, and the ids of the author's persistent instructions that apply to it. Read it before consolidate_units or reopen_units: their `expected` takes the fingerprints listed here. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ level: levelProperty, chapters: chaptersProperty, scenes: boolean("Also list the units of the scenes (default: only the chapters and the description of the book).") }, ["level"]),
  async run(context, args) {
    const level = levelOf(args);
    const book = await reading(context);
    const all = await unitsOf(book, level);
    const wanted = numbers(args.chapters);
    const units = all.filter((unit) => (args.scenes === true || !unit.ref.startsWith("scene:")) && (!wanted.length || (unit.chapter !== undefined && wanted.includes(unit.chapter)))).slice(0, UNITS_MAX);
    const [own, design, scripting, set] = await Promise.all([loadConsolidationLedger(book.store, level), loadConsolidationLedger(book.store, "design"), loadConsolidationLedger(book.store, "scripting"), instructionSet(book.store)]);
    context.touch(consolidationLedgerPath(level), INSTRUCTIONS_FILE);
    return json({
      level,
      ledger: { path: consolidationLedgerPath(level), ...(own.unreadable ? { unreadable: own.problems } : {}) },
      ...(set.unreadable ? { instructionsUnreadable: set.problems } : {}),
      units: units.map((unit) => {
        const state = unitConsolidationState(unit, own.ledger, { upstream: { design: design.ledger, scripting: scripting.ledger } });
        const sceneRef = unit.ref.startsWith("scene:") ? unit.ref : undefined;
        const instructions = instructionsFor(set.value, instructionTarget(book, level, unit.ref === DESIGN_BOOK_REF ? undefined : unit.chapter, sceneRef));
        return {
          ref: unit.ref,
          label: unit.label,
          ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}),
          fingerprint: unit.fingerprint,
          ...(unit.empty ? { empty: true } : {}),
          ...(unit.unreadable ? { unreadable: true } : {}),
          phase: state.phase,
          flags: state.flags,
          ...(state.record ? { record: { status: state.record.status, at: state.record.at, by: state.record.by, via: state.record.via } } : {}),
          instructions: instructions.map((item) => item.id),
        };
      }),
      ...(all.length > UNITS_MAX ? { more: all.length - UNITS_MAX } : {}),
    });
  },
};

/** Consolidating or reopening: the same engine operation as the app's pages and its Copilot, by `mcp`. */
function transitionTool(kind: "consolidate" | "reopen"): McpTool {
  const consolidate = kind === "consolidate";
  return {
    name: consolidate ? "consolidate_units" : "reopen_units",
    title: consolidate ? "Consolidate units of an environment" : "Reopen consolidated units",
    description: consolidate
      ? "Consolidates units of an environment (chapters by number, scenes by ref, or in design the description of the book): their current version becomes the approved one, its baseline kept in the environment's ledger. Never touches the text, a lock, a freeze, a Script or a draft. A unit that is empty, cannot be read, or changed since you read it (`expected`: ref → the fingerprint consolidation_status gave) is left as it is, and the answer says why. The ledger is never written over when it cannot be read."
      : "Reopens consolidated units of an environment: the last consolidated version stays as the baseline, the locks, freezes, Scripts, drafts and prose are untouched, and what depends on them is marked possibly stale. A unit never consolidated, or already reopened, is left as it is.",
    scope: "write",
    annotations: WRITE,
    inputSchema: shape({
      level: levelProperty,
      chapters: chaptersProperty,
      scenes: scenesProperty,
      book: boolean("design: the description of the book."),
      note: string("Why, kept with the record.", { maxLength: 1000 }),
      ...(consolidate ? { expected: free("The fingerprints you saw, ref → fingerprint (from consolidation_status): a unit that changed since is left as it is.") } : {}),
    }, ["level"]),
    async run(context, args) {
      context.books.assertNotInMaintenance();
      const level = levelOf(args);
      const book = await reading(context);
      const choice = selected(await unitsOf(book, level), args, level);
      const missing: ConsolidationOutcome[] = choice.missing.map((ref) => ({ ref, outcome: "skipped", reason: "missing" }));
      const left: ConsolidationOutcome[] = [];
      const note = asString(args.note)?.trim();
      const common = { by: "mcp" as const, via: "mcp", now: new Date(), ...(note ? { note: shorten(note, 1000) } : {}) };
      let result: ConsolidationResult | null = null;
      try {
        if (consolidate) {
          const expected = args.expected && typeof args.expected === "object" && !Array.isArray(args.expected) ? Object.fromEntries(Object.entries(args.expected as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : undefined;
          const changed = choice.units.filter((unit) => expected?.[unit.ref] !== undefined && expected[unit.ref] !== unit.fingerprint);
          left.push(...changed.map((unit): ConsolidationOutcome => ({ ref: unit.ref, label: unit.label, outcome: "skipped", reason: "changed" })));
          const units = choice.units.filter((unit) => !changed.includes(unit));
          if (units.length) {
            result = level === "writing"
              ? await consolidateWriting(book.store, { refs: units.map((unit) => unit.ref), ...(expected ? { expected } : {}), ...common })
              : await consolidateUnits(book.store, { level, units, ...common });
          }
        } else if (choice.units.length) {
          result = await reopenUnits(book.store, { level, refs: choice.units.map((unit) => unit.ref), ...common });
        }
      } catch (error) {
        if (error instanceof ConsolidationError) throw new ToolError("invalid_arguments", error.message);
        if (error instanceof BookConflictError) throw new ToolError("conflict", `${error.message} Nothing was written: read consolidation_status again and retry.`);
        throw error;
      }
      return json({ level, committed: Boolean(result?.committed), outcomes: [...(result?.outcomes ?? []), ...left, ...missing].map(outcomeLine) });
    },
  };
}

const SCOPES_HERE: readonly InstructionScope[] = INSTRUCTION_SCOPES.filter((scope) => scope !== "saga" && scope !== "proposal");

const readInstructionsTool: McpTool = {
  name: "read_instructions",
  title: "Read the author's persistent instructions",
  description: "Reads the author's persistent instructions (`editorial/instructions.md`): every agent, tool and run reads the ones that apply to its work until the author changes them; they rank below the Constitution and every lock (a lock wins), above a run's objective and a one-off request. With `level` (and `chapter`, or `scene`) it gives the ones that apply to that work, in their order, and the block the agents receive; without, all of them (disabled ones too, with their history's length). Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ level: levelProperty, chapter: integer("The chapter, by number.", 1, 100_000), scene: string("A scene, by the ref of its unit (`scene:<uid>`).", { minLength: 3, maxLength: 300 }) }),
  async run(context, args) {
    context.touch(INSTRUCTIONS_FILE);
    const set = await instructionSet(context.runtime.store as BookStore);
    const problems = set.unreadable ? { unreadable: set.problems } : set.problems.length ? { problems: set.problems } : {};
    const level = asString(args.level);
    if (!level) return json({ path: INSTRUCTIONS_FILE, ...problems, instructions: set.value.instructions.map((item) => ({ id: item.id, scope: item.scope, ...(item.target ? { target: item.target } : {}), ...(item.label ? { label: item.label } : {}), text: item.text, status: item.status, by: item.by, rev: item.rev, updated: item.updated, ...(item.acknowledgedLocks?.length ? { acknowledgedLocks: item.acknowledgedLocks } : {}) })) });
    const book = await reading(context);
    const chapter = typeof args.chapter === "number" ? asInteger(args.chapter, 0) : undefined;
    const target = instructionTarget(book, levelOf(args), chapter, asString(args.scene));
    const items = instructionsFor(set.value, target);
    return json({ path: INSTRUCTIONS_FILE, ...problems, target, applies: items.map((item) => ({ id: item.id, scope: item.scope, ...(item.label ? { label: item.label } : {}), text: item.text })), block: instructionsBlock(items) });
  },
};

const editInstructions: McpTool = {
  name: "edit_instructions",
  title: "Add, edit, disable or enable a persistent instruction",
  description: "Changes the author's persistent instructions, as the app's panels and its Copilot do: `add` (scope book, synopsis, chapter, script, scene, draft or prose, with the chapter by number or the scene by ref, and the text), `edit` (its id and the new text), `disable` or `enable` (its id). A one-off request is NOT an instruction: use this only when the author asks to keep it. An instruction that meets a locked decision is not saved: the answer lists the conflicts, and you save it only once the author confirms, sending their ids in `confirmLocks` (the lock still wins, and every agent is told so). The previous version of an edited instruction is kept in its history; the file is never written over when it cannot be read.",
  scope: "write",
  annotations: WRITE,
  inputSchema: shape({
    action: choice("add, edit, disable or enable.", ["add", "edit", "disable", "enable"]),
    id: string("The instruction (in-001…), to edit, disable or enable.", { minLength: 4, maxLength: 12 }),
    scope: choice("add: what it applies to.", SCOPES_HERE),
    chapter: integer("The chapter it is about, by number (scopes chapter, script, draft, prose).", 1, 100_000),
    scene: string("The scene it is about, by the ref of its unit (scope scene).", { minLength: 3, maxLength: 300 }),
    text: string("The instruction, in the author's words.", { minLength: 1, maxLength: 2000 }),
    confirmLocks: list("The locked decisions (d-001…) the author confirmed the instruction against, from the conflicts a first call listed.", string("A decision.", { minLength: 4, maxLength: 12 }), 50),
  }, ["action"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const store = mcpStore(context);
    const action = asString(args.action);
    const id = asString(args.id);
    const now = new Date();
    try {
      if (action === "disable" || action === "enable") {
        if (!id) throw new ToolError("invalid_arguments", "Say which instruction (its id).");
        const saved = await setInstructionStatus(store, { id, status: action === "disable" ? "disabled" : "active", by: "mcp", now });
        return json({ status: "saved", instruction: { id: saved.id, status: saved.status, rev: saved.rev } });
      }
      const set = await instructionSet(store);
      if (set.unreadable) throw new ToolError("invalid_arguments", `${INSTRUCTIONS_FILE} cannot be read (${set.problems.join("; ")}): nothing is written over it. Correct the file first.`);
      const current = action === "edit" ? set.value.instructions.find((item) => item.id === id) : undefined;
      if (action === "edit" && !current) throw new ToolError("not_found", `There is no instruction ${shorten(id ?? "", 20)}.`);
      const scope = (asString(args.scope) as InstructionScope | undefined) ?? current?.scope;
      if (!scope || !SCOPES_HERE.includes(scope)) throw new ToolError("invalid_arguments", `scope must be one of ${SCOPES_HERE.join(", ")}.`);
      const text = asString(args.text)?.trim() ?? current?.text;
      if (!text) throw new ToolError("invalid_arguments", "Say the instruction (text).");
      const chapter = typeof args.chapter === "number" ? asInteger(args.chapter, 0) : undefined;
      const scene = asString(args.scene);
      let target: { target?: string; label?: string; chapterNumber?: number } = {};
      if (scope !== "book" && scope !== "synopsis") {
        if (scene) target = { target: scene.startsWith("scene:") ? scene : `scene:${scene}`, ...(chapter !== undefined ? { chapterNumber: chapter } : {}) };
        else if (chapter !== undefined) {
          const book = await reading(context);
          const entry = book.outline.chapters.find((item) => item.number === chapter);
          const written = book.snapshot.chapters.find((item) => item.number === chapter);
          const entryUid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid.trim() : "";
          const uid = entryUid || written?.uid || "";
          const title = entry?.title.trim() || written?.title.trim() || "";
          target = { target: uid ? `chapter:${uid}` : `chapter:${chapter}`, label: title ? `Chapter ${chapter} — ${title}` : `Chapter ${chapter}`, chapterNumber: chapter };
        } else if (current?.target) target = { target: current.target, ...(current.label ? { label: current.label } : {}) };
        else throw new ToolError("invalid_arguments", `An instruction for ${scope} needs the chapter (its number) or the scene (its ref).`);
      }
      const saved = await saveInstruction(store, {
        ...(current ? { id: current.id } : {}),
        scope,
        ...(target.target ? { target: target.target } : {}),
        ...(target.label ? { label: target.label } : {}),
        text,
        by: "mcp",
        source: `mcp:${shorten(context.principal.label || context.principal.id, 60)}`,
        ...(strings(args.confirmLocks).length ? { confirmLocks: strings(args.confirmLocks) } : {}),
        ...(target.chapterNumber !== undefined ? { chapterNumber: target.chapterNumber } : {}),
        now,
      });
      if (saved.status === "conflict") return json({ status: "conflict", conflicts: saved.conflicts.map((conflict) => ({ decision: conflict.decision.id, kind: conflict.kind, text: instructionConflictText(conflict, "en") })), next: "Nothing was saved. Ask the author; if they confirm, call again with these decisions in confirmLocks (the lock still wins)." });
      return json({ status: saved.status, instruction: { id: saved.instruction.id, scope: saved.instruction.scope, ...(saved.instruction.target ? { target: saved.instruction.target } : {}), text: saved.instruction.text, status: saved.instruction.status, rev: saved.instruction.rev } });
    } catch (error) {
      if (error instanceof InstructionsError) throw new ToolError("invalid_arguments", error.message);
      if (error instanceof BookConflictError) throw new ToolError("conflict", `${error.message} Nothing was written: read the instructions again and retry.`);
      throw error;
    }
  },
};

export const ENVIRONMENT_READ_TOOLS: readonly McpTool[] = [consolidationStatus, readInstructionsTool];
export const ENVIRONMENT_WRITE_TOOLS: readonly McpTool[] = [transitionTool("consolidate"), transitionTool("reopen"), editInstructions];
