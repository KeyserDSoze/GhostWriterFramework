import { BookConflictError, EditorialVersionError, type BookStore } from "narrarium-engine";
import {
  chapterScriptFiles,
  compareScriptCandidate,
  consolidatedChapterNumbers,
  discardScriptCandidateChanges,
  generateSceneScripts,
  keepCurrentScriptChanges,
  loadScriptCandidate,
  loadScriptingChapterView,
  promoteScriptCandidate,
  scriptCandidateHash,
  scriptCandidateState,
  type ScriptingChapterView,
} from "narrarium-engine/script";
import { boolean, choice, list, shape, string } from "./mcp-schema.js";
import { asString, json, shorten, ToolError, type McpTool, type ToolContext } from "./mcp-kit.js";

/**
 * The Scripting area on a book's MCP (mandate 2 §6, §10: parity with the web app): a chapter as the Scripting shows it (its Synopsis entry, its scenes in
 * order with their Script, their state and their prose's, the proposals and the evaluations); «Generate scene scripts» — the Ghostwriter alone, through this
 * server's AI and the router's `script` task, writing a PROPOSAL per chapter: no Script overwritten, no prose written —; a proposal beside the current
 * Scripts; and the author's choice relayed (keep the current Scripts — no AI —, use the proposal — the Scripts with the script ledger in one commit, the
 * previous ones archived, a consolidated Script only with the author's approval — or discard it). The same engine services as the web app, through this
 * server's store: one commit per change, said in the audit. Consolidating and reopening are `consolidation_status`'s environment tools; the readers' and the
 * Director's judgement is an `editorial_start` of the `scene-scripting` or `chapter-scripting` preset in `evaluate` mode.
 */

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const SCRIPT_MAX = 6000;
const CHAPTERS_MAX = 50;
const CHOICES = ["keep_current", "use", "discard"] as const;

/** The book's store, with every commit going through the MCP (its audit, its publication, its conflicts). */
function mcpStore(context: ToolContext): BookStore {
  const store = context.runtime.store;
  return {
    list: () => store.list(),
    read: (path) => store.read(path),
    readMany: async (paths) => (await Promise.all([...new Set(paths)].map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file)),
    commit: async (changes, message) => {
      context.touch(...changes.map((change) => change.path));
      try {
        const revision = await context.commit(changes, message);
        return revision ? { revision } : {};
      } catch (error) {
        if (error instanceof ToolError && error.code === "conflict") throw new BookConflictError(error.message, changes[0]?.path);
        throw error;
      }
    },
  };
}

const excerpt = (text: string, max = SCRIPT_MAX) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** A chapter named by its folder (`003-the-flood`) or its number, as the Scripting knows it (written, or only an entry of the Synopsis). */
function chapterTarget(reference: string): { slug?: string; number?: number } {
  const wanted = reference.trim();
  return /^\d+$/.test(wanted) ? { number: Number(wanted) } : { slug: wanted };
}

async function chapterView(context: ToolContext, reference: string): Promise<ScriptingChapterView> {
  const view = await loadScriptingChapterView(context.runtime.store, chapterTarget(reference));
  if (!view) throw new ToolError("not_found", `There is no chapter ${shorten(reference.trim(), 60)} in the book, in the Synopsis or written: list_chapters and read_outline list them.`);
  return view;
}

const scriptingChapterTool: McpTool = {
  name: "scripting_chapter",
  title: "Read a chapter in Scripting",
  description: "Reads a chapter as the Scripting area shows it — a written chapter, or one only planned in the Synopsis: its Synopsis entry and whether it is consolidated in Design; its scenes in order, each with its Script (null when it has none), its problems, its consolidation in Scripting and what became of its prose (none, written, possibly stale); the chapter's Scripts as a unit; the proposals of its Scripts with where each stands (pending, stale — a Script changed since it was made —, applied, kept_current, discarded, generating, failed); and what the readers and the Director said of them. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ chapter: string("The chapter: its folder (`003-the-flood`) or its number.", { minLength: 1, maxLength: 200 }) }, ["chapter"]),
  async run(context, args) {
    const view = await chapterView(context, asString(args.chapter) ?? "");
    context.touch(...view.scenes.map((scene) => scene.scriptPath));
    return json({
      chapter: { number: view.chapter.number, title: view.chapter.title, slug: view.chapter.slug, written: view.chapter.written, ...(view.chapter.uid ? { uid: view.chapter.uid } : {}), folder: `scripts/${view.chapter.slug}/` },
      entry: view.chapter.entry ? { title: view.chapter.entry.title, text: excerpt(view.chapter.entry.body, 2000), consolidated: view.design?.phase === "consolidated" } : null,
      state: { ref: view.ref, phase: view.state.phase, flags: view.state.flags },
      madeFromChanged: view.madeFromChanged,
      scenes: view.scenes.map((scene) => ({
        slot: scene.slot,
        number: scene.number,
        title: scene.title,
        ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}),
        path: scene.scriptPath,
        script: scene.script ? excerpt(scene.script.body) : null,
        ...(scene.planned ? { planned: scene.planned } : {}),
        problems: scene.problems,
        state: { ref: scene.ref, phase: scene.state.phase, flags: scene.state.flags },
        prose: scene.prose,
        ...(scene.madeFromChanged.length ? { madeFromChanged: scene.madeFromChanged } : {}),
      })),
      proposals: view.candidates.map(({ candidate, state }) => ({ id: candidate.id, origin: candidate.origin, state, scenes: candidate.slots, ...(candidate.prompt ? { prompt: candidate.prompt } : {}), created: candidate.created_at, ...(candidate.error ? { error: candidate.error } : {}) })),
      evaluations: view.evaluations,
    });
  },
};

const scriptingProposalTool: McpTool = {
  name: "scripting_proposal",
  title: "Read a proposal of Scripts beside the current ones",
  description: "Reads a proposal of a chapter's Scripts beside the Scripts as they are now: each scene paired with its Script (by the scene's uid, then its name), whether it changed or moved and its blocks one by one; the scenes the proposal adds; the Scripts it does not have (using it leaves them as they are); whether it puts the scenes in another order; where it stands (stale paths: Scripts changed since it was made) and its `hash`, to pass to scripting_choose. Nothing is written.",
  scope: "read",
  annotations: READ,
  inputSchema: shape({ candidateId: string("The proposal (`scr-…`).", { minLength: 1, maxLength: 80 }) }, ["candidateId"]),
  async run(context, args) {
    const store = context.runtime.store;
    const id = (asString(args.candidateId) ?? "").trim();
    const loaded = await loadScriptCandidate((path) => store.read(path), id);
    if (!loaded) throw new ToolError("not_found", `There is no proposal ${shorten(id, 60)} of the Scripts: scripting_chapter lists them.`);
    const { candidate } = loaded;
    const current = await chapterScriptFiles(store, candidate.chapter.slug);
    const comparison = compareScriptCandidate({ current, candidate });
    const hashes = new Map(current.map((file) => [file.path, file.hash]));
    context.touch(candidate.path, ...current.map((file) => file.path));
    return json({
      id: candidate.id,
      chapter: candidate.chapter,
      origin: candidate.origin,
      status: candidate.status,
      state: scriptCandidateState(candidate, hashes),
      ...(candidate.prompt ? { prompt: candidate.prompt } : {}),
      ...(candidate.note ? { note: excerpt(candidate.note, 2000) } : {}),
      hash: scriptCandidateHash(candidate),
      reordered: comparison.reordered,
      scenes: comparison.pairs.map((pair) => ({
        slot: pair.current.slot,
        title: pair.proposed.title,
        number: { current: pair.current.number, proposed: pair.proposed.number },
        identical: pair.identical,
        moved: pair.moved,
        blocks: pair.blocks.filter((block) => block.status !== "same").map((block) => ({ status: block.status, ...(block.current ? { current: block.current.text } : {}), ...(block.proposed ? { proposed: block.proposed.text } : {}) })),
        current: excerpt(pair.current.body),
        proposed: excerpt(pair.proposed.body),
      })),
      added: comparison.added.map((scene) => ({ slot: scene.slot, number: scene.number, title: scene.title, proposed: excerpt(scene.body) })),
      left: comparison.removed.map((scene) => ({ slot: scene.slot, number: scene.number, title: scene.title })),
      ...(loaded.problems.length ? { problems: loaded.problems } : {}),
    });
  },
};

const scriptingGenerateTool: McpTool = {
  name: "scripting_generate",
  title: "Generate scene scripts",
  description: "«Generate scene scripts»: the Ghostwriter alone (no autopilot, no reader, no Director), through this server's AI and the router's script task, writes the Scripts of a chapter's scenes from its Synopsis entry (consolidated or not: said to it), the canon, the network, the author's instructions and the rules of the secrets — one PROPOSAL per chapter, each committed as it arrives. No Script is overwritten and no prose is written: the author compares the proposal (scripting_proposal) and chooses (scripting_choose). `chapters: [\"consolidated\"]` asks for every chapter whose Synopsis entry is consolidated as it is now. `mode: missing` (default) writes the scenes without a Script; `all` every scene. A call lasts at most a minute: ask few chapters at a time.",
  scope: "run",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    chapters: list("The chapters: their folders (`003-the-flood`) or numbers, or `consolidated` for every chapter whose Synopsis entry is consolidated.", string("A chapter, or `consolidated`.", { minLength: 1, maxLength: 200 }), CHAPTERS_MAX),
    scenes: list("Only these scenes of a single chapter (their slots, `001-water`, or uids).", string("A scene's slot or uid.", { minLength: 1, maxLength: 200 }), 200),
    mode: choice("missing (the scenes without a Script, default) or all (every scene; the current Scripts stay until the proposal is used).", ["missing", "all"]),
    prompt: string("The author's request for these Scripts (a direction, a constraint, a tone).", { maxLength: 4000 }),
    ghostwriter: string("The Ghostwriter's slug; default: the book's order.", { maxLength: 120 }),
    replaces: string("A proposal this one regenerates (`scr-…`): marked superseded in the commit of the new one.", { maxLength: 80 }),
  }, ["chapters"]),
  async run(context, args) {
    const store = context.runtime.store;
    const snapshot = await context.snapshot();
    const references = (Array.isArray(args.chapters) ? args.chapters : []).filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
    if (!references.length) throw new ToolError("invalid_input", "Name at least one chapter (its folder or number), or `consolidated`.");
    const numbers: number[] = [];
    for (const reference of references) {
      if (reference.trim() === "consolidated") {
        numbers.push(...(await consolidatedChapterNumbers(store)));
        continue;
      }
      const target = chapterTarget(reference);
      const number = target.number ?? snapshot.chapters.find((chapter) => chapter.slug === target.slug)?.number ?? (target.slug ? Number(/^(\d{3,})-/.exec(target.slug)?.[1]) || undefined : undefined);
      if (!number) throw new ToolError("not_found", `There is no chapter ${shorten(reference.trim(), 60)} in the book: list_chapters and read_outline list them.`);
      numbers.push(number);
    }
    if (!numbers.length) return json({ chapters: [], message: "No chapter of the Synopsis is consolidated yet: nothing was asked." });
    const scenes = (Array.isArray(args.scenes) ? args.scenes : []).filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
    if (scenes.length && new Set(numbers).size > 1) throw new ToolError("invalid_input", "`scenes` names the scenes of ONE chapter: ask one chapter at a time.");
    const result = await generateSceneScripts({
      store: mcpStore(context),
      ai: (request) => context.books.aiFor(context.bookId).complete(request),
      now: () => new Date(),
      language: snapshot.book.language || "en",
    }, {
      chapters: numbers,
      ...(scenes.length ? { scenes } : {}),
      ...(asString(args.mode) === "all" ? { mode: "all" as const } : {}),
      ...(asString(args.prompt)?.trim() ? { prompt: asString(args.prompt)!.trim() } : {}),
      ...(asString(args.ghostwriter)?.trim() ? { ghostwriter: asString(args.ghostwriter)!.trim() } : {}),
      ...(asString(args.replaces)?.trim() ? { replaces: asString(args.replaces)!.trim() } : {}),
    });
    return json(result);
  },
};

const scriptingChooseTool: McpTool = {
  name: "scripting_choose",
  title: "Keep the current Scripts or use a proposal",
  description: "Relays the author's choice about a proposal of a chapter's Scripts, only when the author made it: `keep_current` (the Scripts stay; only the proposal changes; no AI), `discard`, or `use` — the same checks as the app, in one commit with the script ledger: the proposal as it was seen (`expectedHash` from scripting_proposal), Scripts changed since it was made (refused), the blocks the author locked (never lost), a consolidated Script (replaced only with `authorized: true`, the author's approval; its baseline stays). The previous Scripts are archived in history/scripts/. Using Scripts never writes prose: the prose that follows them is marked as possibly stale.",
  scope: "write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: shape({
    candidateId: string("The proposal (`scr-…`).", { minLength: 1, maxLength: 80 }),
    action: choice("keep_current, use or discard.", CHOICES),
    scenes: list("Use only these scenes (their slots or uids); default: the whole proposal.", string("A scene's slot or uid.", { minLength: 1, maxLength: 200 }), 200),
    expectedHash: string("The proposal's `hash` as scripting_proposal gave it.", { maxLength: 80 }),
    authorized: boolean("The author approves replacing consolidated Scripts."),
    reason: string("Why, in a sentence (kept with the choice).", { maxLength: 1200 }),
  }, ["candidateId", "action"]),
  async run(context, args) {
    const store = mcpStore(context);
    const id = (asString(args.candidateId) ?? "").trim();
    const action = asString(args.action) as (typeof CHOICES)[number];
    const reason = asString(args.reason)?.trim();
    const loaded = await loadScriptCandidate((path) => store.read(path), id);
    if (!loaded) throw new ToolError("not_found", `There is no proposal ${shorten(id, 60)} of the Scripts: scripting_chapter lists them.`);
    const { candidate } = loaded;
    if (asString(args.expectedHash) && asString(args.expectedHash) !== scriptCandidateHash(candidate)) throw new ToolError("conflict", `The proposal ${id} changed since you read it: read it again with scripting_proposal. Nothing was written.`);
    if (action === "use") {
      const scenes = (Array.isArray(args.scenes) ? args.scenes : []).filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
      let promotion;
      try {
        promotion = await promoteScriptCandidate({ store, candidateId: id, now: new Date(), by: "author", ...(scenes.length ? { scenes } : {}), ...(reason ? { rationale: reason } : {}), ...(args.authorized === true ? { authorized: true } : {}) });
      } catch (error) {
        if (!(error instanceof EditorialVersionError)) throw error;
        if (error.code === "applied") return json({ used: false, status: "applied", message: error.message });
        if (error.code === "stale") throw new ToolError("conflict", `${error.message} Read it again with scripting_proposal. Nothing was written.`);
        if (error.code === "needs_approval") throw new ToolError("forbidden", `${error.message} Ask the author; with her approval call again with authorized: true. Nothing was written.`);
        throw new ToolError(error.code === "not_found" ? "not_found" : "invalid_input", error.message);
      }
      const committed = await store.commit(promotion.changes, `use the proposal ${id} of the Scripts of ${promotion.chapter}`);
      return json({ used: true, status: promotion.status, written: [...promotion.promoted, ...promotion.created], created: promotion.created, archived: promotion.archived, ...(committed.revision ? { revision: committed.revision } : {}) });
    }
    if (candidate.status === "applied" || candidate.status === "superseded" || candidate.status === "discarded") return json({ changed: false, status: candidate.status, message: `The proposal is ${candidate.status.replace(/_/g, " ")}: nothing was written.` });
    const changes = action === "keep_current" ? keepCurrentScriptChanges(candidate, "author", new Date(), reason) : discardScriptCandidateChanges(candidate, "author", new Date(), reason);
    await store.commit(changes, `${action === "keep_current" ? "keep the current Scripts over" : "discard"} the proposal ${candidate.id}`);
    return json({ changed: true, status: action === "keep_current" ? "kept_current" : "discarded" });
  },
};

export const SCRIPTING_READ_TOOLS: readonly McpTool[] = [scriptingChapterTool, scriptingProposalTool];
export const SCRIPTING_WRITE_TOOLS: readonly McpTool[] = [scriptingChooseTool];
export const SCRIPTING_RUN_TOOLS: readonly McpTool[] = [scriptingGenerateTool];
