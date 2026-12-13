import {
  CONSOLIDATION_BASELINES_DIRECTORY,
  DESIGN_BOOK_REF,
  INSTRUCTIONS_FILE,
  InstructionsError,
  consolidateUnits,
  consolidateWriting,
  consolidationLedgerPath,
  createEditorialRun,
  instructionConflictText,
  isBookConflictError,
  reopenUnits,
  reopenWriting,
  runStatePath,
  saveInstruction,
  setInstructionStatus,
  type ConsolidationLevel,
  type ConsolidationOutcome,
  type ConsolidationResult,
} from "narrarium-engine";
import { z } from "zod";
import i18n from "@/i18n";
import type { AssistantAction } from "@/assistant/store";
import type { EnvironmentActionOutcome } from "@/assistant/environment/ids";
import { environmentUnits, openEnvironmentBook, selectUnits, type EnvironmentBook } from "@/assistant/environment/book";
import { instructionSchema, proseSchema, runSchema, unitsSchema } from "@/assistant/environment/shared";
import { runRequests } from "@/assistant/environment/tools";
import { executeDecision, executeDirector, type VersionExecution, type VersionExecutionResult } from "@/assistant/environment/versions";
import { executeMerge, executeReaders, executeRegeneration, executeScriptProposal } from "@/assistant/environment/versionOps";
import { executeDesignRestore } from "@/assistant/environment/designRestore";
import { executeMemoryChange } from "@/assistant/environment/memoryChange";
import { executeRunControl } from "@/assistant/environment/runControl";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { runGhostwriterRequest } from "@/narrarium/writingProposals";
import type { AppSettings, BookEntry } from "@/types/settings";
import "@/i18n/environmentCopilot";

/**
 * What a confirmed change of the environments does: the tool that proposed it runs it now, through the same engine and app services as the pages (the
 * consolidation of Design and of the Writing, the instructions, the launcher's editorial runs, the Ghostwriter's point requests). The arguments are checked
 * again with the tool's schema; the engine checks the rest (a ledger that cannot be read, a unit changed since it was seen, a lock) and its refusals are said
 * as they are. Every write is one commit of the book's working copy that expects the files as they were read.
 */

export type EnvironmentAction = Extract<AssistantAction, { kind: "confirm-environment-action" }>;

export interface EnvironmentExecution {
  action: EnvironmentAction;
  book: BookEntry;
  branch: string;
  settings: AppSettings;
  accountScope: string | null;
  italian: boolean;
  signal?: AbortSignal;
  /** The chat the change was confirmed in: an instruction says it was made there. */
  sessionId?: string;
  now?: () => Date;
}

export interface EnvironmentExecutionResult {
  outcome: EnvironmentActionOutcome;
  /** The files of the book it wrote (the book is read again after it). */
  changedPaths: string[];
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

function translate(italian: boolean): Translate {
  const t = i18n.getFixedT(italian ? "it" : "en");
  return (key, options) => t(key, options ?? {}) as string;
}

function result(status: EnvironmentActionOutcome["status"], text: string, changedPaths: string[] = [], now: Date = new Date()): EnvironmentExecutionResult {
  return { outcome: { status, text, at: now.toISOString() }, changedPaths: [...new Set(changedPaths)].sort() };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What a consolidation or a reopening did to each unit, in the author's words. */
function outcomeLines(t: Translate, outcomes: readonly ConsolidationOutcome[]): string[] {
  return outcomes.map((outcome) => {
    const unit = outcome.ref === DESIGN_BOOK_REF ? t("environmentCopilot.unit.book") : outcome.label ?? outcome.ref;
    return outcome.outcome === "skipped"
      ? t("environmentCopilot.consolidation.left", { unit, reason: t(`environmentCopilot.reason.${outcome.reason ?? "missing"}`) })
      : t(`environmentCopilot.done.${outcome.outcome}`, { unit });
  });
}

/** The files a consolidation wrote: the ledger and the baselines of the units it recorded. */
function consolidationChanges(level: ConsolidationLevel, outcome: ConsolidationResult): string[] {
  if (!outcome.committed) return [];
  const recorded = new Set(outcome.outcomes.filter((entry) => entry.outcome !== "skipped").map((entry) => entry.ref));
  const baselines = outcome.ledger.records.filter((record) => recorded.has(record.ref) && record.baseline?.path.startsWith(CONSOLIDATION_BASELINES_DIRECTORY)).map((record) => record.baseline!.path);
  return [consolidationLedgerPath(level), ...baselines];
}

async function consolidation(input: EnvironmentExecution, consolidate: boolean, t: Translate, now: Date): Promise<EnvironmentExecutionResult> {
  const args = unitsSchema.parse(input.action.args);
  const book = await openEnvironmentBook(input.book, input.branch);
  const { selected, missing } = selectUnits(await environmentUnits(book, args.level), args);
  const left: ConsolidationOutcome[] = missing.map((ref) => ({ ref, outcome: "skipped", reason: "missing" }));
  const common = { by: "copilot" as const, via: "copilot", now, ...(args.note ? { note: args.note } : {}) };
  let outcome: ConsolidationResult;
  if (consolidate) {
    // A unit that changed since the author saw the proposal is left as it is: what is consolidated is what the author confirmed.
    const changed = selected.filter((unit) => args.expected?.[unit.ref] !== undefined && args.expected[unit.ref] !== unit.fingerprint);
    left.push(...changed.map((unit): ConsolidationOutcome => ({ ref: unit.ref, label: unit.label, outcome: "skipped", reason: "changed" })));
    const units = selected.filter((unit) => !changed.includes(unit));
    outcome = args.level === "writing"
      ? await consolidateWriting(book.store, { refs: units.map((unit) => unit.ref), ...(args.expected ? { expected: args.expected } : {}), ...common })
      : await consolidateUnits(book.store, { level: args.level, units, ...common });
  } else {
    const refs = selected.map((unit) => unit.ref);
    outcome = args.level === "writing" ? await reopenWriting(book.store, { refs, ...common }) : await reopenUnits(book.store, { level: args.level, refs, ...common });
  }
  const lines = outcomeLines(t, [...outcome.outcomes, ...left]);
  const done = outcome.outcomes.some((entry) => entry.outcome !== "skipped");
  return result(done ? "done" : "refused", lines.join("\n"), consolidationChanges(args.level, outcome), now);
}

async function instruction(input: EnvironmentExecution, t: Translate, now: Date): Promise<EnvironmentExecutionResult> {
  const args = instructionSchema.parse(input.action.args);
  const book: EnvironmentBook = await openEnvironmentBook(input.book, input.branch);
  if (book.instructionsProblem) return result("refused", t("environmentCopilot.refusal.unreadableInstructions", { problem: book.instructionsProblem }), [], now);
  const source = input.sessionId ? `chat:${input.sessionId}`.slice(0, 120) : "chat";
  if (args.id && !args.text && args.status) {
    const saved = await setInstructionStatus(book.store, { id: args.id, status: args.status, by: "copilot", now });
    return result("done", t(args.status === "disabled" ? "environmentCopilot.done.instructionDisabled" : "environmentCopilot.done.instructionEnabled", { id: saved.id }), [INSTRUCTIONS_FILE], now);
  }
  const current = args.id ? book.instructions.instructions.find((item) => item.id === args.id) : undefined;
  const scope = args.scope ?? current?.scope ?? "book";
  const targetOf = (): { target?: string; label?: string; chapterNumber?: number } => {
    if (scope === "book" || scope === "synopsis") return {};
    if (args.scene) return { target: args.scene.startsWith("scene:") ? args.scene : `scene:${args.scene}`, ...(args.chapter !== undefined ? { chapterNumber: args.chapter } : {}) };
    if (args.chapter === undefined) return { ...(current?.target ? { target: current.target } : {}), ...(current?.label ? { label: current.label } : {}) };
    const entry = book.outline.chapters.find((item) => item.number === args.chapter);
    const written = book.snapshot.chapters.find((chapter) => chapter.number === args.chapter);
    const entryUid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid.trim() : "";
    const uid = entryUid || written?.uid || "";
    const title = entry?.title.trim() || written?.title.trim() || "";
    return { target: uid ? `chapter:${uid}` : `chapter:${args.chapter}`, label: title ? `Chapter ${args.chapter} — ${title}` : `Chapter ${args.chapter}`, chapterNumber: args.chapter };
  };
  const where = targetOf();
  const saved = await saveInstruction(book.store, {
    ...(args.id ? { id: args.id } : {}),
    scope,
    ...(where.target ? { target: where.target } : {}),
    ...(where.label ? { label: where.label } : {}),
    text: args.text ?? current?.text ?? "",
    by: "copilot",
    source,
    ...(args.status ? { status: args.status } : {}),
    ...(args.confirmLocks?.length ? { confirmLocks: args.confirmLocks } : {}),
    ...(where.chapterNumber !== undefined ? { chapterNumber: where.chapterNumber } : {}),
    now,
  });
  if (saved.status === "conflict") {
    // A lock appeared since the proposal (or the author never saw it): nothing is saved until the author is asked again.
    return result("refused", [t("environmentCopilot.instruction.newConflict"), ...saved.conflicts.map((conflict) => instructionConflictText(conflict, input.italian ? "it" : "en"))].join("\n"), [], now);
  }
  if (saved.status === "unchanged") return result("done", t("environmentCopilot.done.instructionUnchanged", { id: saved.instruction.id }), [], now);
  return result("done", t(current ? "environmentCopilot.done.instructionEdited" : "environmentCopilot.done.instructionAdded", { id: saved.instruction.id }), [INSTRUCTIONS_FILE], now);
}

async function startRuns(input: EnvironmentExecution, t: Translate, now: Date): Promise<EnvironmentExecutionResult> {
  const args = runSchema.parse(input.action.args);
  const book = await openEnvironmentBook(input.book, input.branch);
  const planned = await runRequests({ book: input.book, branch: input.branch, settings: input.settings }, args, book);
  if (planned.problems.length) return result("refused", t("environmentCopilot.run.problems", { problems: planned.problems.join("; ") }), [], now);
  const store = createBrowserBookStore(input.book, input.branch);
  const runs: Array<{ id: string; label: string }> = [];
  for (const request of planned.requests) {
    const created = await createEditorialRun({ store, now: () => now }, request, { createdBy: "author" });
    if (!created.state) return result(runs.length ? "done" : "refused", [t("environmentCopilot.run.problems", { problems: created.problems.join("; ") }), ...runs.map((run) => t("environmentCopilot.done.runCreated", { run: run.id, scope: run.label }))].join("\n"), runs.map((run) => runStatePath(run.id)), now);
    runs.push({ id: created.state.config.runId, label: created.state.config.scope.label });
  }
  const lines = runs.map((run) => t("environmentCopilot.done.runCreated", { run: run.id, scope: run.label }));
  // The runs are in the book: the autopilot of this tab carries them out (one phase per step), as the launcher's runs.
  try {
    const runtime = await loadAutopilotRuntime();
    try {
      await runtime.start(input.book.id, { editorial: { runs: runs.map((run) => run.id) } });
      lines.push(t("environmentCopilot.done.runStarted"));
    } catch (error) {
      lines.push(t("environmentCopilot.done.runNotStarted", { reason: runtime.describeError(error) }));
    }
  } catch (error) {
    lines.push(t("environmentCopilot.done.runNotStarted", { reason: messageOf(error) }));
  }
  return result("done", lines.join("\n"), runs.map((run) => runStatePath(run.id)), now);
}

const proseArgs = proseSchema.extend({ chapterSlug: z.string().min(1).max(200), scenes: z.array(z.string().min(1).max(200)).min(1).max(200), target: z.enum(["final", "draft"]) });

async function prose(input: EnvironmentExecution, t: Translate, now: Date): Promise<EnvironmentExecutionResult> {
  const args = proseArgs.parse(input.action.args);
  const outcome = await runGhostwriterRequest({
    book: input.book,
    branch: input.branch,
    request: { chapter: args.chapterSlug, scenes: args.scenes, source: args.source, target: args.target, ...(args.ghostwriter ? { ghostwriter: args.ghostwriter } : {}), ...(args.prompt?.trim() ? { prompt: args.prompt.trim() } : {}) },
    ...(input.signal ? { signal: input.signal } : {}),
  });
  const changed = outcome.candidateId ? [`editorial/candidates/prose/${outcome.candidateId}/candidate.md`] : [];
  const problems = outcome.problems.length ? `\n${outcome.problems.join(" ")}` : "";
  if (outcome.status === "proposed") return result("done", `${t("environmentCopilot.done.proseProposed", { count: outcome.written.length, id: outcome.candidateId, scenes: outcome.written.length, calls: outcome.calls })}${problems}`, changed, now);
  return result(outcome.status === "failed" ? "failed" : "refused", `${t("environmentCopilot.done.proseFailed", { error: outcome.error ?? "" })}${problems}`, changed, now);
}

/** The changes that make or choose a version: each runs the service of its page (see `versions.ts`, `versionOps.ts`). */
const VERSION_EXECUTORS: Record<"generate-script-proposal" | "decide-proposal" | "ask-director" | "merge-versions" | "regenerate-with-prompt" | "ask-readers", (raw: unknown, input: VersionExecution) => Promise<VersionExecutionResult>> = {
  "generate-script-proposal": executeScriptProposal,
  "decide-proposal": executeDecision,
  "ask-director": executeDirector,
  "merge-versions": executeMerge,
  "regenerate-with-prompt": executeRegeneration,
  "ask-readers": executeReaders,
};

/** Runs a confirmed change (see the module). The author's confirmation, the tool's switch and the versions of the files were checked before. */
export async function executeEnvironmentAction(input: EnvironmentExecution): Promise<EnvironmentExecutionResult> {
  const t = translate(input.italian);
  const now = input.now?.() ?? new Date();
  try {
    switch (input.action.tool) {
      case "consolidate-units":
        return await consolidation(input, true, t, now);
      case "reopen-units":
        return await consolidation(input, false, t, now);
      case "set-instruction":
        return await instruction(input, t, now);
      case "start-editorial-run":
        return await startRuns(input, t, now);
      case "generate-prose-proposal":
        return await prose(input, t, now);
      case "control-run": {
        const done = await executeRunControl({ rawArgs: input.action.args, book: input.book, branch: input.branch, t, now, ...(input.signal ? { signal: input.signal } : {}) });
        return result(done.status, done.text, done.changedPaths, now);
      }
      case "restore-design-version": {
        const book = await openEnvironmentBook(input.book, input.branch);
        const done = await executeDesignRestore({ rawArgs: input.action.args, book: input.book, branch: input.branch, t, now, ...(book.snapshot.book.language ? { language: book.snapshot.book.language } : {}) });
        return result(done.status, done.text, done.changedPaths, now);
      }
      case "propose-memory-change": {
        const done = await executeMemoryChange({ rawArgs: input.action.args, book: input.book, branch: input.branch, t, now, italian: input.italian });
        return result(done.status, done.text, done.changedPaths, now);
      }
      case "generate-script-proposal":
      case "decide-proposal":
      case "ask-director":
      case "merge-versions":
      case "regenerate-with-prompt":
      case "ask-readers": {
        const run = VERSION_EXECUTORS[input.action.tool];
        const book = await openEnvironmentBook(input.book, input.branch);
        const done = await run(input.action.args, { settings: input.settings, entry: input.book, branch: input.branch, book, t, now, ...(input.signal ? { signal: input.signal } : {}) });
        return result(done.status, done.text, done.changedPaths, now);
      }
      default:
        return result("refused", t("environmentCopilot.refusal.notYet", { tool: input.action.tool }), [], now);
    }
  } catch (error) {
    if (error instanceof z.ZodError) return result("refused", t("environmentCopilot.refusal.invalid"), [], now);
    if (isBookConflictError(error)) return result("refused", t("environmentCopilot.refusal.conflict"), [], now);
    if (error instanceof InstructionsError) return result("refused", error.message, [], now);
    return result("failed", t("environmentCopilot.refusal.failed", { problem: messageOf(error) }), [], now);
  }
}
