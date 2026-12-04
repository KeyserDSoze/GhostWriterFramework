import type { AiPort, AiRequest, AiResponse } from "../ai/types.js";
import { AI_CAPABILITIES } from "../ai/types.js";
import { BookConflictError, isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { writeSynopsisCandidate, synopsisDraftHash, loadSynopsisCandidates } from "../editorial/versions/synopsis.js";
import { isAbortError } from "../util/abort.js";
import { isItalian } from "../util/text.js";
import {
  appendMemoryLog,
  emptyMemoryLog,
  memoryBudgetDecision,
  memoryMonth,
  memorySpent,
  readMemoryLog,
  serializeMemoryLog,
  type MemoryEvent,
  type MemoryLog,
  type MemoryLogEntry,
} from "./log.js";
import {
  BOOK_MEMORY_FILE,
  BOOK_MEMORY_LOG_FILE,
  emptyBookMemory,
  readBookMemory,
  serializeBookMemory,
  type BookMemory,
  type MemoryBehind,
  type MemoryLimits,
} from "./model.js";
import { applyAuthorMemoryChange, applyMemoryPatch, untouchableEntries, type AuthorMemoryChange, type MemoryOp, type MemoryRejection } from "./patch.js";
import {
  BOOK_MEMORY_PATCH_TOOL,
  MEMORY_REBUILD_OUTPUT_TOKENS,
  MEMORY_UPDATE_OUTPUT_TOKENS,
  buildMemoryPrompt,
  parseMemoryReply,
  type MemoryPrompt,
} from "./prompt.js";
import { loadMemorySources, memoryStaleness, type BookMemorySources } from "./sources.js";
import { syncDecisionEntries, syncSecretMarks } from "./sync.js";

/**
 * The updates of the book memory. The engine owns the logic once: the autopilot of this package calls it after the events that change what is true of the book, and a host that
 * changes the book outside a run (a decision locked, a draft of the Synopsis used) calls it too. It never blocks: whatever goes wrong is told in the result and in the log, and the
 * work that asked for the update goes on.
 *
 * An update is incremental: the sources whose hash changed since the memory was made are read, the model answers with a patch (add, modify, remove), the patch is applied by
 * the rules of `patch.ts`, and the memory, its log and (when the model proposes one) a draft of the description are committed together. Only the explicit rebuild starts over.
 */

/** The task of the router the updates are asked through: the cheap one. */
export const BOOK_MEMORY_AI_CAPABILITY = AI_CAPABILITIES.summary;

export interface BookMemoryPorts {
  store: BookStore;
  ai: AiPort;
  now?: () => Date;
  language?: string;
  signal?: AbortSignal;
  /** What a request would cost, in the currency of the host's prices; `null` when the model has no price. Without it the limit of one update is checked after the call. */
  estimate?: (request: AiRequest) => Promise<{ cost: number; currency?: string } | null>;
}

export type MemoryUpdateStatus = "updated" | "current" | "blocked" | "failed" | "unreadable";

export interface MemoryUpdateResult {
  status: MemoryUpdateStatus;
  entry?: MemoryLogEntry;
  /** For `blocked` and `failed`: what the memory is behind. */
  behind?: MemoryBehind;
  rejected?: MemoryRejection[];
  /** The summaries of chapters that did not fit in this update and are read by the next. */
  remaining?: number;
  message?: string;
}

const locks = new WeakMap<BookStore, Promise<unknown>>();

/** One change of the memory at a time for a store: two events that come together are two updates, one after the other. */
export function serializeMemoryWork<T>(store: BookStore, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(store) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  locks.set(store, next);
  return next;
}

interface Loaded {
  memory: BookMemory;
  memoryHash: string | null;
  log: MemoryLog;
  logHash: string | null;
  unreadable?: string;
}

export async function loadBookMemory(store: BookStore): Promise<Loaded> {
  const [memoryFile, logFile] = await Promise.all([store.read(BOOK_MEMORY_FILE), store.read(BOOK_MEMORY_LOG_FILE)]);
  const reading = readBookMemory(memoryFile?.content);
  const log = readMemoryLog(logFile?.content);
  return {
    memory: reading.memory,
    memoryHash: memoryFile?.hash ?? null,
    log: log.log,
    logHash: logFile?.hash ?? null,
    ...(reading.unreadable ? { unreadable: `${BOOK_MEMORY_FILE}: ${reading.unreadable}` } : log.unreadable ? { unreadable: `${BOOK_MEMORY_LOG_FILE}: ${log.unreadable}` } : {}),
  };
}

const COMMIT_ATTEMPTS = 3;

function eventLabel(event: MemoryEvent, italian: boolean): string {
  const labels: Record<MemoryEvent["kind"], [string, string]> = {
    "chapter-approved": ["chapter approved", "capitolo approvato"],
    "summary-refreshed": ["summaries refreshed", "riassunti aggiornati"],
    "synopsis-draft-used": ["draft of the Synopsis used", "bozza della Sinossi usata"],
    "decision-locked": ["decision locked", "decisione bloccata"],
    "design-changed": ["design changed", "progetto cambiato"],
    "editorial-run-ended": ["editorial run ended", "corsa editoriale finita"],
    "catch-up": ["catching up", "recupero"],
    "author-request": ["author's request", "richiesta dell'autore"],
    rebuild: ["rebuild from scratch", "ricostruzione da zero"],
    "author-edit": ["author's edit", "modifica dell'autore"],
    limits: ["limits changed", "limiti cambiati"],
  };
  return `${labels[event.kind][italian ? 1 : 0]}${event.ref ? ` ${event.ref}` : ""}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Commits the memory and its log (and what goes with them), tried again on a conflict, from the files as they are then. */
async function commitMemory(
  ports: Pick<BookMemoryPorts, "store" | "language">,
  make: (loaded: Loaded) => { memory: BookMemory; log: MemoryLog; extra?: BookFileChange[]; message: string } | null,
): Promise<{ memory: BookMemory; log: MemoryLog } | null> {
  let conflict: unknown;
  for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
    const loaded = await loadBookMemory(ports.store);
    if (loaded.unreadable) return null;
    const made = make(loaded);
    if (!made) return null;
    const language = ports.language;
    try {
      await ports.store.commit([
        { path: BOOK_MEMORY_FILE, content: serializeBookMemory(made.memory, language), expectedHash: loaded.memoryHash },
        { path: BOOK_MEMORY_LOG_FILE, content: serializeMemoryLog(made.log), expectedHash: loaded.logHash },
        ...(made.extra ?? []),
      ], made.message);
      return { memory: made.memory, log: made.log };
    } catch (error) {
      if (!isBookConflictError(error)) throw error;
      conflict = error;
    }
  }
  throw conflict instanceof BookConflictError ? conflict : new Error("The memory could not be saved.");
}

const MANAGED: MemoryRejection["reason"] = "invalid";

/** The operations an update may make: none on the section the engine manages (the locked decisions). */
function allowedOps(memory: BookMemory, ops: readonly MemoryOp[], rejected: MemoryRejection[]): MemoryOp[] {
  return ops.filter((op) => {
    const section = op.op === "add" ? op.section : memory.entries.find((entry) => entry.id === op.id)?.section;
    if (section === "decisions") {
      rejected.push({ op: op.op, ...(op.op === "add" ? {} : { id: op.id }), reason: MANAGED });
      return false;
    }
    return true;
  });
}

function costOf(response: AiResponse): { cost?: number; currency?: string; costKnown: boolean; model?: string } {
  const known = response.costKnown !== false && typeof response.cost === "number" && Number.isFinite(response.cost);
  return { ...(known ? { cost: response.cost } : {}), ...(response.currency ? { currency: response.currency } : {}), costKnown: known, ...(response.model ? { model: response.model } : {}) };
}

function request(prompt: MemoryPrompt, label: string, output: number, signal?: AbortSignal): AiRequest {
  return {
    capability: BOOK_MEMORY_AI_CAPABILITY,
    label,
    system: prompt.system,
    user: prompt.user,
    json: BOOK_MEMORY_PATCH_TOOL,
    maxOutputTokens: output,
    temperature: 0.2,
    ...(signal ? { signal } : {}),
  };
}

async function proposalChange(store: BookStore, sources: BookMemorySources, proposal: { body: string; note: string } | undefined, now: Date): Promise<{ change: BookFileChange; id: string } | null> {
  if (!proposal || !sources.description) return null;
  const body = proposal.body.trim();
  if (body.length < 20 || body === sources.description.body.trim()) return null;
  const candidates = await loadSynopsisCandidates(store).catch(() => []);
  const hash = synopsisDraftHash({ title: sources.description.title, body });
  if (candidates.some((candidate) => candidate.target.kind === "book" && synopsisDraftHash(candidate) === hash)) return null;
  const change = writeSynopsisCandidate({
    target: { kind: "book" },
    op: "update",
    active: { hash: sources.description.hash, contentDigest: sources.description.contentDigest },
    origin: "autopilot",
    now,
    title: sources.description.title,
    body,
    note: proposal.note || "Proposed by the book memory: the description no longer says what the book is.",
  });
  return { change, id: change.path.replace(/^.*\//, "").replace(/\.md$/, "") };
}

function skippedEntry(event: MemoryEvent, now: Date, reason: MemoryBehind["reason"], italian: boolean): Omit<MemoryLogEntry, "id"> {
  return {
    at: now.toISOString(),
    event,
    mode: "skipped",
    summary: italian ? "Aggiornamento non fatto: limite di spesa raggiunto." : "Update not made: spending limit reached.",
    added: [],
    modified: [],
    removed: [],
    rejected: 0,
    reason,
  };
}

const isRealEvent = (event: MemoryEvent) => event.kind !== "catch-up" && event.kind !== "limits";

/**
 * The update that follows an event. Nothing stale: nothing is done. Only the decisions or the secrets changed: the memory is brought up to date without a model. A summary, the
 * description or the Constitution changed: a model is asked for a patch, unless a limit says no (the memory is then marked as behind, and the work goes on).
 */
export function updateBookMemory(ports: BookMemoryPorts, event: MemoryEvent): Promise<MemoryUpdateResult> {
  return serializeMemoryWork(ports.store, () => runUpdate(ports, event));
}

async function runUpdate(ports: BookMemoryPorts, event: MemoryEvent): Promise<MemoryUpdateResult> {
  const now = ports.now?.() ?? new Date();
  try {
    const loaded = await loadBookMemory(ports.store);
    if (loaded.unreadable) return { status: "unreadable", message: loaded.unreadable };
    const sources = await loadMemorySources(ports.store);
    const language = ports.language ?? sources.language;
    const italian = isItalian(language);
    const stale = memoryStaleness(loaded.memory.sources, sources);
    const needsModel = stale.chapters.length > 0 || stale.changed.includes("book") || stale.changed.includes("vision");

    const decisions = syncDecisionEntries(loaded.memory, sources.decisions, sources.secrets, now);
    const marks = syncSecretMarks(decisions.memory, sources.secrets, now);
    let base = marks.memory;
    const free = { added: decisions.added, modified: decisions.modified, removed: decisions.removed };
    const freeChanged = free.added.length + free.modified.length + free.removed.length + marks.remarked.length > 0;

    if (!needsModel) {
      const hashes = { ...base.sources };
      for (const key of ["decisions", "canon", "secrets"]) {
        if (sources.hashes[key]) hashes[key] = sources.hashes[key];
        else delete hashes[key];
      }
      const hashesMoved = JSON.stringify(hashes) !== JSON.stringify(base.sources);
      if (!freeChanged && !hashesMoved) return { status: "current" };
      base = { ...base, sources: hashes };
      const saved = await commitMemory(ports, (fresh) => {
        const merged = syncSecretMarks(syncDecisionEntries(fresh.memory, sources.decisions, sources.secrets, now).memory, sources.secrets, now).memory;
        const memory = { ...merged, sources: { ...merged.sources, ...Object.fromEntries(Object.entries(hashes).filter(([key]) => ["decisions", "canon", "secrets"].includes(key))) }, updatedAt: now.toISOString() };
        if (!freeChanged) return { memory, log: fresh.log, message: "Book memory: sources noted" };
        const log = appendMemoryLog(fresh.log, {
          at: now.toISOString(),
          event,
          mode: "decisions",
          summary: italian ? "Decisioni e segreti allineati, senza modello." : "Decisions and secrets brought up to date, without a model.",
          added: free.added,
          modified: [...free.modified, ...marks.remarked],
          removed: free.removed,
          rejected: 0,
          cost: 0,
        });
        return { memory, log, message: `Book memory: decisions and secrets (${eventLabel(event, false)})` };
      });
      return saved ? { status: "current" } : { status: "unreadable" };
    }

    const feeding = sources.chapters.filter((chapter) => stale.changed.includes(chapter.key));
    const prompt = buildMemoryPrompt({ memory: base, sources, chapters: feeding, language, rebuild: false });
    const askedFor = request(prompt, "memory:update", MEMORY_UPDATE_OUTPUT_TOKENS, ports.signal);
    const estimate = await ports.estimate?.(askedFor).catch(() => null);
    const decision = memoryBudgetDecision(base.limits, loaded.log, now, estimate);
    if (!decision.allowed) {
      const behind: MemoryBehind = { events: (loaded.memory.behind?.events ?? 0) + (isRealEvent(event) ? 1 : loaded.memory.behind ? 0 : 1), since: loaded.memory.behind?.since ?? now.toISOString(), reason: decision.reason };
      await commitMemory(ports, (fresh) => ({
        memory: { ...syncSecretMarks(syncDecisionEntries(fresh.memory, sources.decisions, sources.secrets, now).memory, sources.secrets, now).memory, behind },
        log: isRealEvent(event) ? appendMemoryLog(fresh.log, skippedEntry(event, now, decision.reason, italian)) : fresh.log,
        message: `Book memory: update postponed, behind by ${behind.events}`,
      }));
      return { status: "blocked", behind };
    }

    let response: AiResponse;
    try {
      response = await ports.ai.complete(askedFor);
    } catch (error) {
      if (ports.signal?.aborted || isAbortError(error)) return { status: "failed", message: describeError(error) };
      const behind: MemoryBehind = { events: (loaded.memory.behind?.events ?? 0) + (isRealEvent(event) ? 1 : 0), since: loaded.memory.behind?.since ?? now.toISOString(), reason: "failed" };
      await commitMemory(ports, (fresh) => ({
        memory: { ...fresh.memory, behind: behind.events ? behind : fresh.memory.behind },
        log: appendMemoryLog(fresh.log, { ...skippedEntry(event, now, "failed", italian), mode: "failed", summary: describeError(error).slice(0, 240) }),
        message: "Book memory: update failed",
      })).catch(() => null);
      return { status: "failed", behind, message: describeError(error) };
    }

    const reply = parseMemoryReply(response.json);
    const fed = prompt.fed;
    const covered = fed.length ? Math.max(base.covered, ...fed.map((chapter) => chapter.number)) : Math.max(base.covered, stale.changed.includes("book") || stale.changed.includes("vision") ? base.covered : 0);
    const lastChapter = Math.max(covered, ...sources.chapters.filter((chapter) => fed.some((item) => item.key === chapter.key)).map((chapter) => chapter.number), 0);
    const remainingKeys = feeding.filter((chapter) => !fed.some((item) => item.key === chapter.key)).map((chapter) => chapter.key);
    const proposal = await proposalChange(ports.store, sources, reply.proposal, now);
    const paid = costOf(response);
    const overCap = base.limits.perUpdate !== undefined && paid.cost !== undefined && (!base.limits.currency || !paid.currency || paid.currency.toUpperCase() === base.limits.currency) && paid.cost > base.limits.perUpdate;
    let rejected: MemoryRejection[] = [];
    let patchSummary: Pick<MemoryLogEntry, "added" | "modified" | "removed"> = { added: [], modified: [], removed: [] };
    const saved = await commitMemory(ports, (fresh) => {
      const refreshed = syncSecretMarks(syncDecisionEntries(fresh.memory, sources.decisions, sources.secrets, now).memory, sources.secrets, now).memory;
      rejected = [];
      const ops = allowedOps(refreshed, reply.ops, rejected);
      const result = applyMemoryPatch(refreshed, ops, { now, secrets: sources.secrets, lastChapter });
      rejected.push(...result.rejected);
      patchSummary = { added: [...free.added, ...result.added], modified: [...free.modified, ...marks.remarked, ...result.modified], removed: [...free.removed, ...result.removed] };
      const remembered = { ...result.memory.sources };
      for (const key of Object.keys(remembered)) if (!(key in sources.hashes) && key.startsWith("resume:")) delete remembered[key];
      for (const [key, hash] of Object.entries(sources.hashes)) if (!remainingKeys.includes(key)) remembered[key] = hash;
      const { behind: _behind, ...rest } = result.memory;
      const memory: BookMemory = { ...rest, sources: remembered, covered };
      const entry: Omit<MemoryLogEntry, "id"> = {
        at: now.toISOString(),
        event,
        mode: "patch",
        summary: reply.summary || (italian ? "Memoria aggiornata." : "Memory updated."),
        ...patchSummary,
        rejected: rejected.length,
        ...(proposal ? { proposal: proposal.id } : {}),
        ...paid,
        ...(overCap ? { overCap: true } : {}),
      };
      const log = appendMemoryLog(fresh.log, entry);
      return {
        memory,
        log,
        ...(proposal ? { extra: [proposal.change] } : {}),
        message: `Book memory: ${eventLabel(event, false)} (+${patchSummary.added.length} ~${patchSummary.modified.length} -${patchSummary.removed.length}${paid.cost ? `, ${paid.cost.toFixed(4)} ${paid.currency ?? ""}`.trimEnd() : ""})`,
      };
    });
    if (!saved) return { status: "unreadable" };
    return { status: "updated", entry: saved.log.entries[saved.log.entries.length - 1], rejected, ...(remainingKeys.length ? { remaining: remainingKeys.length } : {}) };
  } catch (error) {
    return { status: "failed", message: describeError(error) };
  }
}

// ─── Rebuild ────────────────────────────────────────────────────────────────

export interface MemoryRebuildEstimate {
  /** Characters of the prompt, and its tokens (four characters are a token). */
  inputChars: number;
  inputTokens: number;
  outputTokens: number;
  chapters: number;
  /** Money, when the host can price the request. */
  cost?: number;
  currency?: string;
}

async function rebuildPrompt(ports: BookMemoryPorts): Promise<{ prompt: MemoryPrompt; sources: BookMemorySources; loaded: Loaded; language: string; kept: BookMemory } | { unreadable: string }> {
  const loaded = await loadBookMemory(ports.store);
  if (loaded.unreadable) return { unreadable: loaded.unreadable };
  const sources = await loadMemorySources(ports.store);
  const language = ports.language ?? sources.language;
  const kept: BookMemory = { ...loaded.memory, entries: untouchableEntries(loaded.memory).filter((entry) => entry.section !== "decisions" || entry.pinned || entry.by === "author") };
  return { prompt: buildMemoryPrompt({ memory: kept, sources, chapters: sources.chapters, language, rebuild: true }), sources, loaded, language, kept };
}

/** What a rebuild from scratch would read and cost, before the author confirms it. */
export async function estimateBookMemoryRebuild(ports: BookMemoryPorts): Promise<MemoryRebuildEstimate | { unreadable: string }> {
  const built = await rebuildPrompt(ports);
  if ("unreadable" in built) return built;
  const priced = await ports.estimate?.(request(built.prompt, "memory:rebuild", MEMORY_REBUILD_OUTPUT_TOKENS)).catch(() => null);
  return {
    inputChars: built.prompt.inputChars,
    inputTokens: Math.ceil(built.prompt.inputChars / 4),
    outputTokens: MEMORY_REBUILD_OUTPUT_TOKENS,
    chapters: built.prompt.fed.length,
    ...(priced ? { cost: priced.cost, ...(priced.currency ? { currency: priced.currency } : {}) } : {}),
  };
}

/**
 * The only way the memory is rewritten whole: what the author keeps (pinned, written or excluded entries) stays, everything else is built again from the sources. The author asked
 * for it and was told what it costs: the limits do not stop it, and its cost counts in the month.
 */
export function rebuildBookMemory(ports: BookMemoryPorts): Promise<MemoryUpdateResult> {
  return serializeMemoryWork(ports.store, async () => {
    const now = ports.now?.() ?? new Date();
    try {
      const built = await rebuildPrompt(ports);
      if ("unreadable" in built) return { status: "unreadable", message: built.unreadable };
      const { prompt, sources, language } = built;
      const italian = isItalian(language);
      let response: AiResponse;
      try {
        response = await ports.ai.complete(request(prompt, "memory:rebuild", MEMORY_REBUILD_OUTPUT_TOKENS, ports.signal));
      } catch (error) {
        return { status: "failed", message: describeError(error) };
      }
      const reply = parseMemoryReply(response.json);
      const paid = costOf(response);
      const proposal = await proposalChange(ports.store, sources, reply.proposal, now);
      const covered = sources.lastChapter;
      let rejected: MemoryRejection[] = [];
      let patch: Pick<MemoryLogEntry, "added" | "modified" | "removed"> = { added: [], modified: [], removed: [] };
      const saved = await commitMemory(ports, (fresh) => {
        const start: BookMemory = { ...fresh.memory, entries: untouchableEntries(fresh.memory).filter((entry) => entry.pinned || entry.by === "author" || entry.excluded) };
        const withDecisions = syncDecisionEntries(start, sources.decisions, sources.secrets, now);
        rejected = [];
        const ops = allowedOps(withDecisions.memory, reply.ops, rejected).filter((op) => op.op === "add");
        const result = applyMemoryPatch(withDecisions.memory, ops, { now, secrets: sources.secrets, lastChapter: covered });
        rejected.push(...result.rejected);
        const removed = fresh.memory.entries.filter((entry) => !start.entries.some((item) => item.id === entry.id)).map((entry) => entry.id);
        patch = { added: [...withDecisions.added, ...result.added], modified: [], removed };
        const { behind: _behind, ...rest } = result.memory;
        const memory: BookMemory = { ...syncSecretMarks(rest, sources.secrets, now).memory, sources: { ...sources.hashes }, covered };
        const log = appendMemoryLog(fresh.log, {
          at: now.toISOString(),
          event: { kind: "rebuild" },
          mode: "rebuild",
          summary: reply.summary || (italian ? "Memoria ricostruita da zero." : "Memory rebuilt from scratch."),
          ...patch,
          rejected: rejected.length,
          ...(proposal ? { proposal: proposal.id } : {}),
          ...paid,
        });
        return { memory, log, ...(proposal ? { extra: [proposal.change] } : {}), message: `Book memory: rebuilt from scratch (+${patch.added.length} -${patch.removed.length})` };
      });
      if (!saved) return { status: "unreadable" };
      return { status: "updated", entry: saved.log.entries[saved.log.entries.length - 1], rejected };
    } catch (error) {
      return { status: "failed", message: describeError(error) };
    }
  });
}

// ─── The author ─────────────────────────────────────────────────────────────

export interface AuthorChangeOutcome {
  ok: boolean;
  id?: string;
  problem?: string;
}

/** The author's change to an entry (edit, pin, exclude, add, delete), recorded in the log as the author's. It wins over every update. */
export function changeBookMemory(ports: Pick<BookMemoryPorts, "store" | "now" | "language">, change: AuthorMemoryChange): Promise<AuthorChangeOutcome> {
  return serializeMemoryWork(ports.store, async () => {
    const now = ports.now?.() ?? new Date();
    const sources = await loadMemorySources(ports.store);
    let outcome: AuthorChangeOutcome = { ok: false, problem: "unreadable" };
    const italian = isItalian(ports.language ?? sources.language);
    const done = await commitMemory(ports, (fresh) => {
      const result = applyAuthorMemoryChange(fresh.memory, change, { now, secrets: sources.secrets });
      if (result.problem) {
        outcome = { ok: false, problem: result.problem };
        return null;
      }
      outcome = { ok: true, ...(result.id ? { id: result.id } : {}) };
      const id = result.id ?? "";
      const kind = change.kind;
      const log = appendMemoryLog(fresh.log, {
        at: now.toISOString(),
        event: { kind: "author-edit", ref: id },
        mode: "author",
        summary: italian ? `L'autore: ${kind} ${id}` : `The author: ${kind} ${id}`,
        added: kind === "add" ? [id] : [],
        modified: kind === "add" || kind === "delete" ? [] : [id],
        removed: kind === "delete" ? [id] : [],
        rejected: 0,
      });
      return { memory: result.memory, log, message: `Book memory: author ${kind} ${id}` };
    });
    void done;
    return outcome;
  });
}

/** The limits of the spending of the updates. Raised, they let a memory that was behind catch up at once. */
export async function setBookMemoryLimits(ports: BookMemoryPorts, limits: MemoryLimits): Promise<MemoryUpdateResult | null> {
  const clean: MemoryLimits = {
    ...(limits.monthly !== undefined && Number.isFinite(limits.monthly) && limits.monthly >= 0 ? { monthly: limits.monthly } : {}),
    ...(limits.perUpdate !== undefined && Number.isFinite(limits.perUpdate) && limits.perUpdate >= 0 ? { perUpdate: limits.perUpdate } : {}),
    ...(limits.currency?.trim() ? { currency: limits.currency.trim().toUpperCase() } : {}),
  };
  const saved = await serializeMemoryWork(ports.store, async () => {
    const now = ports.now?.() ?? new Date();
    return commitMemory(ports, (fresh) => ({ memory: { ...fresh.memory, limits: clean, updatedAt: now.toISOString() }, log: fresh.log, message: "Book memory: limits" }));
  });
  if (!saved?.memory.behind) return null;
  return updateBookMemory(ports, { kind: "limits" });
}

/** What the page shows of the budget: this month's spending, the last update and what the memory is behind. */
export interface MemoryBudgetReport {
  month: string;
  spent: number;
  currency?: string;
  updates: number;
  limits: MemoryLimits;
  lastUpdate?: MemoryLogEntry;
  behind?: MemoryBehind;
}

export function memoryBudgetReport(memory: BookMemory, log: MemoryLog, now: Date): MemoryBudgetReport {
  const month = memoryMonth(now);
  const currency = memory.limits.currency ?? log.spend.find((item) => item.month === month)?.currency;
  const updates = log.spend.filter((item) => item.month === month && (!currency || item.currency === currency)).reduce((sum, item) => sum + item.updates, 0);
  const lastUpdate = [...log.entries].reverse().find((entry) => entry.mode === "patch" || entry.mode === "rebuild");
  return { month, spent: memorySpent(log, month, currency), ...(currency ? { currency } : {}), updates, limits: memory.limits, ...(lastUpdate ? { lastUpdate } : {}), ...(memory.behind ? { behind: memory.behind } : {}) };
}

export { emptyBookMemory, emptyMemoryLog };
