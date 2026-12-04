import {
  GhostwriterRequestError,
  PROSE_CANDIDATE_TARGETS,
  compareProseCandidate,
  discardProseChanges,
  keepCurrentProseChanges,
  listWritingUnits,
  loadProseCandidate,
  pendingWritingMaintenance,
  proseCandidateHash,
  proseCandidateStalePaths,
  promoteWritingProposal,
  refreshWritingMaintenance,
  requestGhostwriterProposal,
  writingSceneRef,
  writingUnitStates,
  WRITING_MAINTENANCE_FILE,
  type GhostwriterRequestSource,
  type ProseCandidateTarget,
  type WritingChapter,
} from "narrarium-engine";
import { boolean, choice, free, list, shape, string } from "./mcp-schema.js";
import { asString, json, mcpStore, shorten, ToolError, type McpTool } from "./mcp-kit.js";

/**
 * The Writing environment on a book's MCP (wave 2, parity with the web app): the chapters and scenes with their working draft, consolidated text, Script and
 * the proposals waiting for a choice; one proposal compared with the current text; a request to the Ghostwriter alone (from the working draft, from the
 * Script through the Scripting's safe brief, or from the current text, with a prompt), which writes a PROPOSAL and never the drafts or the chapter; the
 * author's choice relayed (keep the current text — no AI —, use the proposal — the same checks as the app: the proposal as seen, a final changed since,
 * a frozen chapter, a draft of the author's — or discard it); and the refreshes a promotion left. The same engine services as the web app, through this
 * server's AI and its store: one commit per change, said in the audit.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const EXCERPT = 600;
const SOURCES: readonly GhostwriterRequestSource[] = ["draft", "script", "final"];
const CHOICES = ["keep_current", "use", "discard"] as const;

const excerpt = (text: string, max = EXCERPT) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

function chapterOf(units: readonly WritingChapter[], reference: string): WritingChapter {
  const wanted = reference.trim();
  const number = /^\d+$/.test(wanted) ? Number(wanted) : undefined;
  const chapter = units.find((unit) => unit.slug === wanted || (number !== undefined && unit.number === number));
  if (!chapter) throw new ToolError("not_found", `There is no chapter ${shorten(wanted, 60)} in the Writing (written, or only as drafts or Scripts): writing_units lists them.`);
  return chapter;
}

const writingUnitsTool: McpTool = {
  name: "writing_units",
  title: "List the Writing's chapters and scenes",
  description: "Lists the chapters and scenes of the Writing environment, chapters not written yet included (only working drafts or Scripts): for each, its working draft (drafts/), its consolidated text (chapters/), its Script, the proposals waiting for the author's choice (with where each stands: pending, stale — a text changed since it was made —, generating, failed) and its consolidation in the Writing (phase and flags); and the refreshes a promotion left to do (summaries, resumes, story state). Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ chapter: string("Only this chapter: its folder (`003-the-flood`) or its number.", { maxLength: 200 }) }),
  async run(context, args) {
    const store = context.runtime.store;
    const snapshot = await context.snapshot();
    const all = await listWritingUnits(store, { snapshot });
    const units = asString(args.chapter)?.trim() ? [chapterOf(all, asString(args.chapter)!)] : all;
    const states = new Map((await writingUnitStates(store, { snapshot, units: all })).map((state) => [state.ref, state]));
    context.touch("chapters/", "drafts/", "editorial/candidates/prose/");
    const maintenance = pendingWritingMaintenance((await store.read(WRITING_MAINTENANCE_FILE))?.content);
    return json({
      chapters: units.map((chapter) => {
        const own = [...states.values()].find((state) => state.unit.chapter === chapter.number && state.ref.startsWith("chapter:"));
        return {
          slug: chapter.slug,
          number: chapter.number,
          title: chapter.title,
          written: !chapter.draftOnly,
          frozen: chapter.frozen,
          ...(own ? { consolidation: { ref: own.ref, phase: own.phase, flags: own.flags } } : {}),
          ...(chapter.draft ? { draft: chapter.draft.path } : {}),
          scenes: chapter.scenes.map((scene) => {
            const state = states.get(writingSceneRef(chapter.slug, scene));
            return {
              slot: scene.slot,
              number: scene.number,
              title: scene.title,
              ...(scene.final ? { final: scene.final.path } : {}),
              ...(scene.draft ? { draft: scene.draft.path } : {}),
              ...(scene.script ? { script: scene.script.path } : {}),
              ...(scene.proposals.length ? { proposals: scene.proposals } : {}),
              ...(state ? { consolidation: { ref: state.ref, phase: state.phase, flags: state.flags } } : {}),
            };
          }),
          proposals: chapter.proposals,
        };
      }),
      maintenance,
    });
  },
};

const writingProposalTool: McpTool = {
  name: "writing_proposal",
  title: "Read a proposal of the prose",
  description: "Reads one proposal of a chapter's prose (as writing_units lists it) side by side with the current text: who made it and how (origin, Ghostwriter, prompt, the sources with their hashes), where it stands, its `hash` (send it back to writing_choose: a proposal that changed since is not used), the texts that changed since it was made (`stale`), and each scene paired with the current one — excerpts, or the full texts of one scene with `scene`. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({
    candidateId: string("The proposal (`cand-…`).", { minLength: 1, maxLength: 80 }),
    scene: string("Only this scene, with its full texts: its slot (`002-roof`).", { maxLength: 200 }),
  }, ["candidateId"]),
  async run(context, args) {
    const store = mcpStore(context);
    const id = (asString(args.candidateId) ?? "").trim();
    const loaded = await loadProseCandidate((path) => store.read(path), id);
    if (!loaded) throw new ToolError("not_found", `There is no proposal ${shorten(id, 60)} of the prose: writing_units lists them.`);
    const { candidate } = loaded;
    context.touch(candidate.path);
    const folder = candidate.target === "draft" ? "drafts" : "chapters";
    const entries = await store.list();
    const hashes = new Map(entries.map((entry) => [entry.path, entry.hash]));
    const currentPaths = entries.map((entry) => entry.path).filter((path) => path.startsWith(`${folder}/${candidate.chapter.slug}/`));
    const current = (await store.readMany!(currentPaths)).map((file) => ({ path: file.path, content: file.content, hash: file.hash }));
    const comparison = compareProseCandidate({ current, candidate });
    const only = asString(args.scene)?.trim();
    const text = (body: string) => (only ? body : excerpt(body));
    const pairs = comparison.pairs.filter((pair) => !only || pair.proposed.slug === only || pair.current.slug === only);
    return json({
      id: candidate.id,
      hash: proseCandidateHash(candidate),
      chapter: candidate.chapter,
      target: candidate.target,
      status: candidate.status,
      origin: candidate.origin,
      ...(candidate.ghostwriter ? { ghostwriter: candidate.ghostwriter } : {}),
      ...(candidate.prompt ? { prompt: candidate.prompt } : {}),
      sources: candidate.sources,
      parents: candidate.parents,
      applied: candidate.applied,
      stale: proseCandidateStalePaths(candidate, hashes),
      ...(candidate.note ? { note: candidate.note } : {}),
      scenes: pairs.map((pair) => ({ slot: pair.proposed.slug, title: pair.proposed.title, identical: pair.identical, moved: pair.moved, current: text(pair.current.body), proposed: text(pair.proposed.body), ...(pair.proposed.summary ? { summary: pair.proposed.summary } : {}) })),
      added: comparison.added.filter((scene) => !only || scene.slug === only).map((scene) => ({ slot: scene.slug, title: scene.title, proposed: text(scene.body), ...(scene.summary ? { summary: scene.summary } : {}) })),
      left: comparison.removed.filter((scene) => !only || scene.slug === only).map((scene) => ({ slot: scene.slug, title: scene.title })),
    });
  },
};

const writingRequestTool: McpTool = {
  name: "writing_request",
  title: "Ask the Ghostwriter for a proposal",
  description: "Asks the Ghostwriter alone (no autopilot, no Director, no reader) for a PROPOSAL of a chapter's prose, scene by scene, through this server's AI and the router's ghostwriter task: from the author's working draft (`source: draft` — «Generate the consolidated from the draft»), from the Script (`source: script`, read through the Scripting's safe brief, never its truths; with `target: draft` it is «Generate a draft from the Script»), or from the current text (`source: final`, with a prompt). The Ghostwriter is the one asked, else the one the book's order gives each scene. Nothing in the drafts or the chapter changes: the author chooses with writing_choose. Each scene is committed as it arrives; one that stops keeps what it wrote and goes on with `resume`. Ask one scene at a time for long chapters (a call lasts at most a minute; the request goes on after an answer that timed out).",
  scope: "run",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    chapter: string("The chapter: its folder (`003-the-flood`) or its number.", { minLength: 1, maxLength: 200 }),
    scenes: list("Only these scenes (their slots, `001-water`); default: every scene that has the source.", string("A scene's slot.", { minLength: 1, maxLength: 200 }), 200),
    source: choice("What it writes from: draft (the working draft), script (the Script, safely), final (the current text).", SOURCES),
    target: choice("What the proposal is for: final (the consolidated text, default) or draft (the working draft).", PROSE_CANDIDATE_TARGETS),
    ghostwriter: string("The Ghostwriter's slug; default: the book's order (scene, chapter, Synopsis entry, book).", { maxLength: 120 }),
    prompt: string("The author's request for this proposal.", { maxLength: 4000 }),
    replaces: string("The proposal this one regenerates: marked superseded once this one is ready.", { maxLength: 80 }),
    resume: string("A request that stopped (`cand-…`): it goes on from the scenes it has.", { maxLength: 80 }),
  }, ["chapter", "source"]),
  async run(context, args) {
    const snapshot = await context.snapshot();
    const units = await listWritingUnits(context.runtime.store, { snapshot });
    const chapter = chapterOf(units, asString(args.chapter) ?? "");
    const scenes = Array.isArray(args.scenes) ? args.scenes.filter((value): value is string => typeof value === "string") : undefined;
    try {
      const result = await requestGhostwriterProposal({
        store: mcpStore(context),
        ai: (request) => context.books.aiFor(context.bookId).complete(request),
        now: () => new Date(),
        language: snapshot.book.language || "en",
      }, {
        chapter: chapter.slug,
        ...(scenes?.length ? { scenes } : {}),
        source: asString(args.source) as GhostwriterRequestSource,
        ...(asString(args.target) ? { target: asString(args.target) as ProseCandidateTarget } : {}),
        ...(asString(args.ghostwriter)?.trim() ? { ghostwriter: asString(args.ghostwriter)!.trim() } : {}),
        ...(asString(args.prompt)?.trim() ? { prompt: asString(args.prompt)!.trim() } : {}),
        ...(asString(args.replaces)?.trim() ? { replaces: asString(args.replaces)!.trim() } : {}),
        ...(asString(args.resume)?.trim() ? { resume: asString(args.resume)!.trim() } : {}),
      });
      return json(result);
    } catch (error) {
      if (error instanceof GhostwriterRequestError) throw new ToolError(error.code === "no_chapter" ? "not_found" : "invalid_input", error.message);
      throw error;
    }
  },
};

const writingChooseTool: McpTool = {
  name: "writing_choose",
  title: "Keep the current text or use a proposal",
  description: "Relays the author's choice about a proposal of the prose, only when the author made it: `keep_current` (the proposal stays, kept; no AI), `discard`, or `use` — the same checks as the app, all in one commit with the derived data (plot.md, the story state marked stale, the refreshes left): the proposal as it was seen (`expectedHash` from writing_proposal), a final that changed since it was made (refused as `stale` unless the author compared it again: `reviewed`), a frozen chapter (only with `frozen: true`, the author's approval), the author's working draft (a proposal for the drafts replaces it only with `replaceDraft: true`, the old one archived). The previous text is archived and the change can be undone.",
  scope: "write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    candidateId: string("The proposal (`cand-…`).", { minLength: 1, maxLength: 80 }),
    action: choice("keep_current, use or discard.", CHOICES),
    scenes: list("Use only these scenes (their slots); default: the whole proposal.", string("A scene's slot.", { minLength: 1, maxLength: 200 }), 200),
    expectedHash: string("The proposal's `hash` as writing_proposal gave it.", { maxLength: 80 }),
    reviewed: free("Texts the author compared again after they changed: path → the hash she saw (writing_proposal's `stale` paths)."),
    frozen: boolean("The author approves writing a frozen chapter."),
    replaceDraft: boolean("The author approves replacing her working draft (archived)."),
    reason: string("Why, in a sentence (kept with the choice).", { maxLength: 1200 }),
  }, ["candidateId", "action"]),
  async run(context, args) {
    const store = mcpStore(context);
    const id = (asString(args.candidateId) ?? "").trim();
    const action = asString(args.action) as (typeof CHOICES)[number];
    const reason = asString(args.reason)?.trim();
    if (action === "use") {
      const reviewed = args.reviewed && typeof args.reviewed === "object" ? Object.fromEntries(Object.entries(args.reviewed as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : undefined;
      const scenes = Array.isArray(args.scenes) ? args.scenes.filter((value): value is string => typeof value === "string") : undefined;
      const result = await promoteWritingProposal({ store, now: () => new Date(), language: (await context.snapshot()).book.language || "en" }, {
        candidateId: id,
        by: "author",
        ...(scenes?.length ? { scenes } : {}),
        ...(reason ? { rationale: reason } : {}),
        ...(asString(args.expectedHash) ? { expectedHash: asString(args.expectedHash)! } : {}),
        ...(reviewed && Object.keys(reviewed).length ? { reviewed } : {}),
        ...(args.frozen === true ? { approvals: ["frozen" as const] } : {}),
        ...(args.replaceDraft === true ? { replaceDraft: true } : {}),
      });
      if (result.status === "refused") return json({ used: false, refused: result.refusal });
      return json({ used: true, status: result.status, promoted: result.promotion.promoted, created: result.promotion.created, archived: result.promotion.archived, pending: result.pending, ...(result.revision ? { revision: result.revision } : {}) });
    }
    const loaded = await loadProseCandidate((path) => store.read(path), id);
    if (!loaded) throw new ToolError("not_found", `There is no proposal ${shorten(id, 60)} of the prose: writing_units lists them.`);
    const { candidate } = loaded;
    if (asString(args.expectedHash) && asString(args.expectedHash) !== proseCandidateHash(candidate)) throw new ToolError("conflict", `The proposal ${id} changed since you read it: read it again with writing_proposal. Nothing was written.`);
    if (candidate.status === "applied" || candidate.status === "superseded" || candidate.status === "discarded") return json({ changed: false, status: candidate.status, message: `The proposal is ${candidate.status.replace(/_/g, " ")}: nothing was written.` });
    const changes = action === "keep_current" ? keepCurrentProseChanges(candidate, "author", new Date(), reason) : discardProseChanges(candidate, "author", new Date(), reason);
    await store.commit(changes, `${action === "keep_current" ? "keep the current text over" : "discard"} the proposal ${candidate.id}`);
    return json({ changed: true, status: action === "keep_current" ? "kept_current" : "discarded" });
  },
};

const writingRefreshTool: McpTool = {
  name: "writing_refresh",
  title: "Refresh what a promotion left",
  description: "Refreshes, through this server's AI (the router's simple-tasks model), what using proposals left to do: the summaries the proposals did not bring, the chapters' resumes and the total resume, plot.md — from the CONSOLIDATED text only, never from a proposal. Each reply is committed as it arrives; what stays (the story state, rebuilt by sync_story_state) is said with its reason.",
  scope: "run",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: shape({}),
  async run(context) {
    const snapshot = await context.snapshot();
    const result = await refreshWritingMaintenance({ store: mcpStore(context), ai: (request) => context.books.aiFor(context.bookId).complete(request), now: () => new Date(), language: snapshot.book.language || "en", bookMemory: true });
    return json(result);
  },
};

export const WRITING_READ_TOOLS: readonly McpTool[] = [writingUnitsTool, writingProposalTool];
export const WRITING_WRITE_TOOLS: readonly McpTool[] = [writingChooseTool];
export const WRITING_RUN_TOOLS: readonly McpTool[] = [writingRequestTool, writingRefreshTool];
