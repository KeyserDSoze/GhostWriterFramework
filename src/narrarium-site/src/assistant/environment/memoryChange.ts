import { z } from "zod";
import { IDEAS_ARCHIVE_FILE, IDEAS_JOURNAL_FILE, isDesignFile, type ChangeSetItem, type EditorialChangeSet } from "narrarium-engine";
import { commitMemoryChanges, loadEditorialMemory, type MemoryWriteError } from "@/memory/memoryData";
import { planForget } from "@/memory/memoryActions";
import { buildMemoryItems, memoryObjective, type MemoryItem } from "@/memory/memoryModel";
import { changesOnlyThisBook, checkChangeSetUndo, loadChangeSetHistory, undoBookChangeSet, type ChangeSetEntry } from "@/memory/changeSets";
import { toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { openEnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionChange, EnvironmentActionOutcome, EnvironmentActionPreview } from "@/assistant/environment/ids";
import { propose, readFailure, toolGate, translator, type EnvironmentEnv, type EnvironmentTool, type Translate } from "@/assistant/environment/shared";
import { startRun } from "@/assistant/environment/tools";
import type { BookEntry } from "@/types/settings";

/**
 * What the Memory view lets the author do with the editorial memory, from the chat: FORGET records (`MemoryView`'s forget, the engine's `forgetIdeas` through
 * `planForget`), PROMOTE a record to an editorial run (the record's own «Promote»: a run on its objective, so the card is the run's, with its calls and its money) and
 * UNDO a change-set that was applied (`ChangeSetsPanel`, the engine's `undoChangeSet`, only while nothing it wrote changed since). Every one only PROPOSES a card with
 * what changes, as it is now and as it will be; nothing is written before the author confirms. It goes through the page's own functions and the engine, and never writes
 * a file of the book memory (`memory/`, the machine-kept state of the facts): that is the app's Book memory page and the engine's.
 */

const CHANGE_SET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const reference = z.string().trim().min(1).max(120);

export const MEMORY_ACTIONS = ["forget", "promote", "undo-change-set"] as const;
export type MemoryChangeAction = (typeof MEMORY_ACTIONS)[number];

export const memoryChangeSchema = z.object({
  action: z.enum(MEMORY_ACTIONS),
  /** The records to forget (their ids, as `query-memory` lists them), or the one to promote. */
  ids: z.array(reference).min(1).max(20).optional(),
  /** The change-set to undo. */
  changeSet: z.string().regex(CHANGE_SET_ID).optional(),
}).strict().superRefine((value, context) => {
  const issue = (message: string) => context.addIssue({ code: "custom", message });
  if (value.action === "undo-change-set") {
    if (!value.changeSet) issue("name the change-set to undo");
    if (value.ids) issue("an undo names a change-set, not records");
  } else {
    if (!value.ids?.length) issue("name the records");
    if (value.changeSet) issue("only an undo names a change-set");
    if (value.action === "promote" && (value.ids?.length ?? 0) > 1) issue("promote one record at a time");
  }
});
export type MemoryChangeArgs = z.infer<typeof memoryChangeSchema>;

const TEXT_SHOWN = 160;
const FILES_SHOWN = 12;

const short = (text: string): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > TEXT_SHOWN ? `${clean.slice(0, TEXT_SHOWN - 1).trimEnd()}…` : clean;
};

function operation(item: ChangeSetItem): "create" | "update" | "delete" {
  if (item.after === null) return "delete";
  return item.before_hash === null ? "create" : "update";
}

function writeErrorText(t: Translate, error: MemoryWriteError): string {
  return error.kind === "conflict" ? t("environmentCopilot.refusal.conflict") : error.kind === "working-copy" ? t("environmentCopilot.refusal.workingCopy") : t("environmentCopilot.refusal.failed", { problem: error.detail });
}

/** The records a request names, by id: those the memory has, and the ids it does not. */
function recordsNamed(items: readonly MemoryItem[], ids: readonly string[]): { found: MemoryItem[]; missing: string[] } {
  const found: MemoryItem[] = [];
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const item = items.find((entry) => entry.id === id);
    if (item) found.push(item);
    else missing.push(id);
  }
  return { found, missing };
}

async function forget(env: EnvironmentEnv, args: MemoryChangeArgs, t: Translate): Promise<ScopedToolOutcome> {
  const snapshot = await loadEditorialMemory(env.book, env.branch);
  const { found, missing } = recordsNamed(buildMemoryItems(snapshot.journal, snapshot.archive), args.ids ?? []);
  if (missing.length) return toolRefused("propose-memory-change", t("environmentCopilot.memoryChange.missing", { ids: missing.join(", ") }));
  const plan = planForget(snapshot, found.map((item) => item.id), new Date());
  if ("held" in plan) return toolRefused("propose-memory-change", t("environmentCopilot.memoryChange.held"));
  if ("problem" in plan) return toolRefused("propose-memory-change", plan.problem);
  const book = await openEnvironmentBook(env.book, env.branch);
  const preview: EnvironmentActionPreview = {
    title: t("environmentCopilot.memoryChange.forget.title", { count: found.length }),
    lines: found.map((item) => t("environmentCopilot.memoryChange.record", { id: item.id, title: short(item.title || item.text), status: item.status })),
    changes: found.map((item): EnvironmentActionChange => ({ label: `${item.id} — ${short(item.title || item.text)}`, before: short([item.text, item.why ? t("environmentCopilot.memoryChange.why", { why: item.why }) : ""].filter(Boolean).join(" ")), after: t("environmentCopilot.memoryChange.forget.after") })),
    warnings: [t("environmentCopilot.memoryChange.forget.warning")],
    confirm: t("environmentCopilot.memoryChange.forget.confirm", { count: found.length }),
  };
  return propose({ env, book, tool: "propose-memory-change", args: { action: "forget", ids: found.map((item) => item.id) }, preview, paths: [IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE] });
}

async function promote(env: EnvironmentEnv, args: MemoryChangeArgs, t: Translate): Promise<ScopedToolOutcome> {
  const snapshot = await loadEditorialMemory(env.book, env.branch);
  const { found, missing } = recordsNamed(buildMemoryItems(snapshot.journal, snapshot.archive), args.ids ?? []);
  if (missing.length || !found[0]) return toolRefused("propose-memory-change", t("environmentCopilot.memoryChange.missing", { ids: missing.join(", ") }));
  const item = found[0];
  // The Memory view's «Promote» opens the launcher on the record's objective: a chapter design run for one chapter, else a brainstorm. The card is that run's, with its calls and money.
  const run = await startRun.run({ preset: item.chapters.length === 1 ? "chapter-design" : "brainstorm", ...(item.chapters.length === 1 ? { chapters: item.chapters } : {}), objective: memoryObjective(item).slice(0, 4000) } as never, env);
  if (run.kind !== "proposal" || !run.message.action || run.message.action.kind !== "confirm-environment-action") return run;
  run.message.action.preview.lines = [t("environmentCopilot.memoryChange.promote.from", { id: item.id, title: short(item.title || item.text) }), ...run.message.action.preview.lines];
  return { ...run, tool: "propose-memory-change" };
}

/** Why a change-set cannot be undone now, or the entry that can. */
async function undoable(env: Pick<EnvironmentEnv, "book" | "branch">, id: string, t: Translate, designOnly: boolean): Promise<{ entry: ChangeSetEntry & { changeset: EditorialChangeSet } } | { why: string }> {
  const entry = (await loadChangeSetHistory(env.book, env.branch)).find((candidate) => candidate.id === id);
  if (!entry?.changeset) return { why: t("environmentCopilot.memoryChange.undo.missing", { id }) };
  const cs = entry.changeset;
  if (cs.status !== "applied") return { why: t("environmentCopilot.memoryChange.undo.notApplied", { id, status: cs.status }) };
  if (!changesOnlyThisBook(cs)) return { why: t("environmentCopilot.memoryChange.undo.otherBooks", { id }) };
  if (designOnly && cs.items.some((item) => !isDesignFile(item.path))) return { why: t("environmentCopilot.memoryChange.undo.notDesign", { id }) };
  const check = await checkChangeSetUndo(env.book, env.branch, cs);
  if (check.kind === "conflict") return { why: check.paths.length ? t("environmentCopilot.memoryChange.undo.conflict", { paths: check.paths.join(", ") }) : t("environmentCopilot.refusal.conflict") };
  if (check.kind === "archive-missing") return { why: t("environmentCopilot.memoryChange.undo.archiveMissing", { id }) };
  if (check.kind === "error") return { why: writeErrorText(t, check.error) };
  return { entry: { ...entry, changeset: cs } };
}

async function undo(env: EnvironmentEnv, args: MemoryChangeArgs, t: Translate, designOnly: boolean): Promise<ScopedToolOutcome> {
  const found = await undoable(env, args.changeSet ?? "", t, designOnly);
  if ("why" in found) return toolRefused("propose-memory-change", found.why);
  const { entry } = found;
  const cs = entry.changeset;
  const shown = cs.items.slice(0, FILES_SHOWN);
  const book = await openEnvironmentBook(env.book, env.branch);
  const preview: EnvironmentActionPreview = {
    title: t("environmentCopilot.memoryChange.undo.title", { id: cs.id, title: short(cs.title || cs.id) }),
    lines: cs.items.map((item) => t(`environmentCopilot.memoryChange.undo.op.${operation(item)}`, { path: item.path })),
    changes: shown.map((item): EnvironmentActionChange => ({ label: item.path, before: t(`environmentCopilot.memoryChange.undo.now.${operation(item)}`), after: t(`environmentCopilot.memoryChange.undo.then.${operation(item)}`) })),
    warnings: [
      ...(cs.items.length > shown.length ? [t("environmentCopilot.memoryChange.undo.more", { count: cs.items.length - shown.length })] : []),
      t("environmentCopilot.memoryChange.undo.warning"),
    ],
    confirm: t("environmentCopilot.memoryChange.undo.confirm"),
  };
  return propose({ env, book, tool: "propose-memory-change", args: { action: "undo-change-set", changeSet: cs.id }, preview, paths: [entry.path, ...cs.items.map((item) => item.path)] });
}

/** `designOnly`: Brainstorm's variant, which undoes only a change-set that touched the Synopsis and the Bible (never prose, Scripts or canon). */
export function memoryChangeTool(designOnly: boolean): EnvironmentTool {
  return {
    id: "propose-memory-change",
    description: "Proposes a change to the editorial memory, through the Memory view's own functions: `forget` records (`ids` from query-memory: out of the journal and the archive, a mark of the deletion stays), `promote` one record to an editorial run on its objective (the card is the run's, with its calls and money), `undo-change-set` (`changeSet`: an applied change-set of the Studio is taken back, only while nothing it wrote changed since). The author confirms it; nothing is written before. Never the book memory (memory/), which only the app and the engine write",
    args: '{"action":"forget"|"promote"|"undo-change-set","ids"?:["idea-id"],"changeSet"?:"cs-id"}',
    schema: memoryChangeSchema as unknown as z.ZodType<never>,
    async run(raw, env): Promise<ScopedToolOutcome> {
      const args = raw as MemoryChangeArgs;
      const gate = toolGate("propose-memory-change", env);
      if (gate) return toolRefused("propose-memory-change", gate);
      const t = translator(env);
      try {
        if (args.action === "forget") return await forget(env, args, t);
        if (args.action === "promote") return await promote(env, args, t);
        return await undo(env, args, t, designOnly);
      } catch (error) {
        return readFailure("propose-memory-change", env, error);
      }
    },
  };
}

export const memoryChange: EnvironmentTool = memoryChangeTool(false);

type Executed = { status: EnvironmentActionOutcome["status"]; text: string; changedPaths: string[] };

/** What a confirmed forget or undo did (a promote is a confirmed run: `start-editorial-run` runs it). The records and the files are read again first. */
export async function executeMemoryChange(input: { rawArgs: unknown; book: BookEntry; branch: string; t: Translate; now: Date; italian: boolean }): Promise<Executed> {
  const args = memoryChangeSchema.parse(input.rawArgs);
  const { t } = input;
  if (args.action === "forget") {
    const snapshot = await loadEditorialMemory(input.book, input.branch, input.now);
    const plan = planForget(snapshot, args.ids ?? [], input.now);
    if ("held" in plan) return { status: "refused", text: t("environmentCopilot.memoryChange.held"), changedPaths: [] };
    if ("problem" in plan) return { status: "refused", text: plan.problem, changedPaths: [] };
    const result = await commitMemoryChanges(input.book, input.branch, plan.changes, plan.message);
    if (result.error) return { status: result.error.kind === "failed" ? "failed" : "refused", text: writeErrorText(t, result.error), changedPaths: [] };
    return { status: "done", text: t("environmentCopilot.memoryChange.forget.done", { count: plan.count }), changedPaths: plan.changes.map((change) => change.path) };
  }
  if (args.action === "undo-change-set") {
    const entry = (await loadChangeSetHistory(input.book, input.branch)).find((candidate) => candidate.id === args.changeSet);
    if (!entry?.changeset) return { status: "refused", text: t("environmentCopilot.memoryChange.undo.missing", { id: args.changeSet ?? "" }), changedPaths: [] };
    const outcome = await undoBookChangeSet(input.book, input.branch, entry.changeset, input.italian ? "it" : "en", input.now);
    const paths = [entry.path, ...entry.changeset.items.map((item) => item.path)];
    switch (outcome.kind) {
      case "undone":
        return { status: "done", text: t("environmentCopilot.memoryChange.undo.done", { id: entry.id }), changedPaths: paths };
      case "conflict":
        return { status: "refused", text: outcome.paths.length ? t("environmentCopilot.memoryChange.undo.conflict", { paths: outcome.paths.join(", ") }) : t("environmentCopilot.refusal.conflict"), changedPaths: [] };
      case "refused":
        return { status: "refused", text: outcome.detail, changedPaths: [] };
      case "failed":
        return { status: "failed", text: outcome.detail, changedPaths: [] };
      case "error":
        return { status: outcome.error.kind === "failed" ? "failed" : "refused", text: writeErrorText(t, outcome.error), changedPaths: [] };
    }
  }
  return { status: "refused", text: t("environmentCopilot.refusal.notYet", { tool: "propose-memory-change" }), changedPaths: [] };
}
