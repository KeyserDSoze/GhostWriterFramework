import {
  EditorialVersionError,
  SYNOPSIS_CANDIDATES_DIRECTORY,
  SYNOPSIS_REQUEST_PROMPT_MAX,
  SynopsisRequestError,
  changeOfWritten,
  chooseSynopsisDraft,
  designVersionText,
  listSynopsisDrafts,
  requestSynopsisEntry,
  type OutlineChangeOutcome,
  type SynopsisDraftView,
} from "narrarium-engine";
import { boolean, choice, integer, shape, string } from "./mcp-schema.js";
import { asString, json, mcpStore, shorten, ToolError, type McpTool, type ToolContext } from "./mcp-kit.js";

/**
 * The Synopsis' own proposals on a book's MCP (B05, A72: parity with the web app): the drafts of the Synopsis waiting for the author's choice (what each proposes,
 * where it stands, the locked decisions it would contradict); ONE entry — or the description of the book — made again from a prompt as a proposal, without the
 * autopilot (the engine's `requestSynopsisEntry`: one call of the Brainstormer through this server's AI); and the author's choice relayed — keep the current entry
 * (no AI) or use the draft with the app's checks (the engine's `chooseSynopsisDraft`: the draft as it was read, stale, set aside, locked decisions, a frozen
 * chapter, a deletion) in one commit that can be undone. Nothing writes the Synopsis but a choice the author made.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const EXCERPT = 600;

const excerpt = (text: string, max = EXCERPT) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** What an entry says of a written chapter when it changes (the engine's rule `changeOfWritten`), in the words of the outline's tools. */
const AFTER_ENTRY: Readonly<Partial<Record<OutlineChangeOutcome, string>>> = {
  ask: "The chapter is already written: the autopilot will ask the author whether to rewrite it to follow the new entry or keep its text.",
  auto: "The chapter is already written: the autopilot will rewrite it to follow the new entry, without asking (its settings say so).",
  notify: "The chapter is already written: the autopilot will only report the change; the chapter is not rewritten.",
  later: "The chapter is being written: the autopilot will say it and decide what to do once the chapter is closed.",
  replan: "The chapter is not closed yet: the autopilot will plan it again from the new entry before it writes its scenes.",
  none: "The chapter is already written, and no plan of the autopilot follows this entry: changing it does not touch the chapter's text.",
};

async function afterChange(context: ToolContext, number: number): Promise<string> {
  const state = (await context.runtime.session.snapshot()).state;
  return AFTER_ENTRY[changeOfWritten(state, number)] ?? AFTER_ENTRY.none!;
}

function draftSummary(view: SynopsisDraftView): Record<string, unknown> {
  const { candidate } = view;
  return {
    id: candidate.id,
    target: candidate.target.kind === "book" ? "book" : `chapter ${candidate.target.number}`,
    op: candidate.op,
    origin: candidate.origin,
    state: view.state,
    title: candidate.title,
    ...(candidate.note ? { note: excerpt(candidate.note, 300) } : {}),
    ...(typeof candidate.extra?.prompt === "string" ? { prompt: excerpt(candidate.extra.prompt, 300) } : {}),
    hash: candidate.hash,
    ...(view.locks.length ? { locks: view.locks } : {}),
    ...(view.chapter ? { chapter: view.chapter } : {}),
    createdAt: candidate.created_at,
  };
}

const synopsisDraftsTool: McpTool = {
  name: "synopsis_drafts",
  title: "List the drafts of the Synopsis",
  description: "Lists the drafts of the Synopsis waiting for the author's choice — what an editorial run, the autopilot, Brainstorming, a merge or synopsis_request proposed for an entry or for the description of the book, kept apart (editorial/candidates/synopsis/) and never written over the entry —, each with where it stands (pending: to choose; stale: the entry changed since it was made; identical; kept_current; applied; discarded), who made it and why, the locked decisions of the Bible using it would contradict, whether its chapter is written or frozen, and its `hash` (synopsis_choose needs it). With `candidateId` one draft in full beside the current entry. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({
    candidateId: string("One draft (`cand-…`), read in full beside the current entry.", { minLength: 1, maxLength: 100 }),
    pending: boolean("Only the drafts still to choose (pending)."),
  }),
  async run(context, args) {
    const store = mcpStore(context);
    const language = (await context.snapshot()).book.language || "en";
    context.touch(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`, "outline/", "bible/decisions.md");
    const listed = await listSynopsisDrafts(store, { language });
    const id = asString(args.candidateId)?.trim();
    if (id) {
      const view = listed.drafts.find((entry) => entry.candidate.id === id);
      if (!view) throw new ToolError("not_found", `There is no readable draft ${shorten(id, 80)} of the Synopsis: synopsis_drafts lists them.`);
      const { candidate, active } = view;
      const design = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);
      return json({
        ...draftSummary(view),
        current: active ? designVersionText({ title: active.title, text: active.body, ...(active.ghostwriter ? { ghostwriter: active.ghostwriter } : {}), ...(design(active.frontmatter.design) ? { design: design(active.frontmatter.design) } : {}) }) : null,
        draft: candidate.op === "delete" ? null : designVersionText({ title: candidate.title, text: candidate.body, ...(candidate.ghostwriter ?? active?.ghostwriter ? { ghostwriter: candidate.ghostwriter ?? active?.ghostwriter } : {}), ...(candidate.design ?? design(active?.frontmatter.design) ? { design: candidate.design ?? design(active?.frontmatter.design) } : {}) }),
        ...(view.chapter?.written ? { afterChange: await afterChange(context, view.chapter.number) } : {}),
      });
    }
    const drafts = listed.drafts.filter((view) => args.pending !== true || view.state === "pending").reverse();
    return json({ drafts: drafts.map(draftSummary), ...(listed.decisionsReadable ? {} : { decisions: "The locked decisions of the Bible cannot be read: no draft can be used until they are corrected." }), ...(listed.problems.length ? { problems: listed.problems } : {}) });
  },
};

const synopsisRequestTool: McpTool = {
  name: "synopsis_request",
  title: "Make an entry of the Synopsis again from a prompt",
  description: "Makes ONE entry of the Synopsis (`chapter`), or the description of the book (`target: book`), again as the author asks, without the autopilot and without a loop, as the app's «Regenerate with a prompt» on a card does: one call of the Brainstormer through this server's AI (the router's brainstormer task) with what the entry needs (the description, the entries around it, the others as titles, the Constitution, the locked decisions, the author's persistent instructions). What it makes is a PROPOSAL of the Synopsis beside the entry, with its prompt — the entry and the rest of the book stay as they are until the author chooses with synopsis_choose. A chapter with no entry yet gets a proposal of a new one. The prompt becomes a persistent instruction of the unit only with `keepAsInstruction` (an instruction that meets a locked decision is not saved: the conflict is said). It spends the owner's AI credits.",
  scope: "run",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    chapter: integer("The chapter whose entry is made again, by number.", 1, 100_000),
    target: choice("entry (default, with `chapter`) or book (the description of the book).", ["entry", "book"]),
    prompt: string("What the entry should become, in the author's words.", { minLength: 1, maxLength: SYNOPSIS_REQUEST_PROMPT_MAX }),
    keepAsInstruction: boolean("Keep the prompt as a persistent instruction of the entry (or of the Synopsis, for the description) as well."),
  }, ["prompt"]),
  async run(context, args) {
    context.books.assertNotInMaintenance();
    const book = asString(args.target) === "book";
    const chapter = typeof args.chapter === "number" ? args.chapter : undefined;
    if (!book && chapter === undefined) throw new ToolError("invalid_input", "Name the chapter whose entry is made again (`chapter`), or `target: book` for the description of the book.");
    if (book && chapter !== undefined) throw new ToolError("invalid_input", "`target: book` is the description of the book: it takes no `chapter`.");
    const snapshot = await context.snapshot();
    context.touch(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`, book ? "outline/book.md" : `outline/chapters/${String(chapter).padStart(3, "0")}.md`);
    try {
      const result = await requestSynopsisEntry({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en" }, {
        target: book ? { kind: "book" } : { kind: "entry", number: chapter! },
        prompt: asString(args.prompt) ?? "",
        ...(args.keepAsInstruction === true ? { keepAsInstruction: true } : {}),
        by: "mcp",
      });
      const listed = await listSynopsisDrafts(mcpStore(context), { language: snapshot.book.language || "en" });
      const view = listed.drafts.find((entry) => entry.candidate.id === result.candidate.id);
      return json({
        candidate: result.candidate.id,
        ...(view ? { title: view.candidate.title, text: excerpt(view.candidate.body), ...(view.candidate.note ? { rationale: view.candidate.note } : {}), hash: view.candidate.hash, state: view.state, ...(view.locks.length ? { locks: view.locks } : {}) } : {}),
        ...(result.instruction ? { instruction: result.instruction.status === "conflict" ? { saved: false, conflicts: result.instruction.conflicts } : { saved: true, status: result.instruction.status, id: result.instruction.instruction.id } } : {}),
        next: "The author compares it with the entry (synopsis_drafts with candidateId) and chooses with synopsis_choose.",
      });
    } catch (error) {
      if (error instanceof SynopsisRequestError) throw new ToolError("invalid_input", error.message);
      throw error;
    }
  },
};

const synopsisChooseTool: McpTool = {
  name: "synopsis_choose",
  title: "Keep the current entry or use a draft of the Synopsis",
  description: "Relays the author's choice about a draft of the Synopsis, only when the author made it, as the app does: `keep_current` (the entry stays; only the draft changes; no AI) or `use` — with the app's checks, all in one commit: the draft as it was read (`expectedHash` from synopsis_drafts), one made on an entry that changed since (refused: stale — make it again), one already used or set aside, the locked decisions of the Bible (they must be readable, and a draft that would contradict one is never used), a merged draft whose inputs changed since (compare it again), the entry of a written chapter that is frozen (only with `frozen: true`, the author's approval), a draft that deletes an entry (only with `approveDelete: true`). Using it keeps the Synopsis and the Bible as a version to restore, writes the entry keeping its keys and uid, records the ChangeSet that undoes it and the series of the journal of the Synopsis; for a written chapter it says what the autopilot will do. A refusal writes nothing and says why.",
  scope: "write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    candidateId: string("The draft (`cand-…`).", { minLength: 1, maxLength: 100 }),
    action: choice("keep_current or use.", ["keep_current", "use"]),
    expectedHash: string("The draft's `hash` as synopsis_drafts gave it.", { maxLength: 80 }),
    frozen: boolean("The author approves changing the entry of a written chapter that is frozen."),
    approveDelete: boolean("The author approves a draft that deletes its entry."),
    reason: string("Why, in a sentence (kept with the choice).", { maxLength: 1200 }),
  }, ["candidateId", "action"]),
  async run(context, args) {
    const store = mcpStore(context);
    const snapshot = await context.snapshot();
    const id = (asString(args.candidateId) ?? "").trim();
    const reason = asString(args.reason)?.trim();
    context.touch(`${SYNOPSIS_CANDIDATES_DIRECTORY}/${id}.md`);
    let result;
    try {
      result = await chooseSynopsisDraft({ store, now: () => new Date(), language: snapshot.book.language || "en" }, {
        candidateId: id,
        action: asString(args.action) === "use" ? "use" : "keep_current",
        ...(asString(args.expectedHash) ? { expectedHash: asString(args.expectedHash)! } : {}),
        ...(reason ? { rationale: reason } : {}),
        ...(args.frozen === true ? { approveFrozen: true } : {}),
        ...(args.approveDelete === true ? { approveDelete: true } : {}),
        journalBy: "mcp",
      });
    } catch (error) {
      if (error instanceof EditorialVersionError) throw new ToolError(error.code === "not_found" ? "not_found" : "invalid_input", `${error.message} synopsis_drafts lists the drafts.`);
      throw error;
    }
    if (result.status === "refused") return json({ changed: false, refused: result.refusal });
    if (result.status === "kept_current") return json({ changed: true, status: "kept_current" });
    return json({ changed: true, status: "applied", ...(result.warnings.length ? { warnings: result.warnings } : {}), ...(result.chapter?.written ? { afterChange: await afterChange(context, result.chapter.number) } : {}) });
  },
};

export const SYNOPSIS_READ_TOOLS: readonly McpTool[] = [synopsisDraftsTool];
export const SYNOPSIS_WRITE_TOOLS: readonly McpTool[] = [synopsisChooseTool];
export const SYNOPSIS_RUN_TOOLS: readonly McpTool[] = [synopsisRequestTool];
