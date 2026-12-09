import { bookSagaRef, editorialPreset, editorialPresetWorkflow, loadBookSnapshot, sagaContextProvider, type BookStore, type EditorialRunRequest, type TeamFamily } from "narrarium-engine";
import type { GenerateSceneScriptsRequest, GenerateSceneScriptsResult, ScriptingChapterView, ScriptCandidate, ScriptComparison, ScriptCompareBlock, ScriptPromotion } from "narrarium-engine/script";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { offeredTeam, presetDefaults, teamRef } from "@/editorial/form";
import { loadEditorialRoom, startEditorialRun, type StartedEditorialRun } from "@/editorial/runs";
import type { BookEntry } from "@/types/settings";

/**
 * The Scripting area in the web app (mandate 2 §6; B08–B19): every rule is the engine's (`narrarium-engine/script`, loaded with the pages that use it, never
 * with the shell) — the view of a chapter, «Generate scene scripts», the proposals and their use, consolidation, the block actions — over the book's local
 * working copy (one local commit per change, published with the book) and the shared AI client (`createBrowserAi`, the router's `script` task). The
 * evaluations («Ask the readers», «Ask the Director») are editorial runs of the Scripting presets, carried out by the autopilot runtime as every run is.
 */

export interface ScriptingHost {
  book: BookEntry;
  branch: string;
  /** The book's store (the tests give a memory one); absent: the working copy in this browser. */
  store?: BookStore;
  language?: string;
  signal?: AbortSignal;
}

/** The engine's Scripting services, loaded when a page of the Scripting needs them. */
export function scriptingEngine(): Promise<typeof import("narrarium-engine/script")> {
  return import("narrarium-engine/script");
}

function storeOf(host: ScriptingHost): BookStore {
  return host.store ?? createBrowserBookStore(host.book, host.branch);
}

/** Everything the chapter's page shows (see the engine's `loadScriptingChapterView`). */
export async function loadChapterView(host: ScriptingHost, target: { slug?: string; number?: number }): Promise<ScriptingChapterView | null> {
  const engine = await scriptingEngine();
  return engine.loadScriptingChapterView(storeOf(host), target);
}

/**
 * The saga of the book as the Ghostwriter is told it: the provider the editorial runs of this browser use (`sagaContextProvider`: only a saga of this
 * library, opened from its working copy on this device, whose manifest is the one the book names), for the Ghostwriter's role; empty for a book of no saga.
 */
async function sagaOf(store: BookStore): Promise<string> {
  if (!bookSagaRef((await store.read("book.md"))?.content)) return "";
  let members: ReadonlySet<string> = new Set();
  const provider = sagaContextProvider({
    bookStore: store,
    allowedBooks: () => members,
    sagaStore: async (ref) => {
      const { openSagaByRef } = await import("@/saga/sagaOpen");
      const opened = await openSagaByRef(ref);
      if (!opened) return null;
      members = new Set(opened.manifest.books.map((volume) => volume.ref.replace(/^book:/, "")));
      return opened.store;
    },
  });
  return provider({ snapshot: await loadBookSnapshot(store), role: "ghostwriter" } as Parameters<typeof provider>[0]);
}

/** «Generate scene scripts»: one proposal per chapter (never a Script overwritten, never prose), each committed as it arrives. */
export async function generateSceneScriptsHere(host: ScriptingHost, request: GenerateSceneScriptsRequest, onChapter?: (event: { number: number; index: number; total: number; status: "writing" | "proposed" | "failed" | "skipped" }) => void): Promise<GenerateSceneScriptsResult> {
  const engine = await scriptingEngine();
  const ai = createBrowserAi({ usage: () => ({ bookId: host.book.id, bookName: host.book.name }) });
  const store = storeOf(host);
  return engine.generateSceneScripts({
    store,
    ai: (request) => ai.complete({ ...request, ...(host.signal ? { signal: host.signal } : {}) }),
    now: () => new Date(),
    saga: () => sagaOf(store),
    ...(host.language ? { language: host.language } : {}),
    ...(host.signal ? { signal: host.signal } : {}),
    ...(onChapter ? { onChapter } : {}),
  }, request);
}

/** The chapters whose Synopsis entry is consolidated as it is now («every consolidated chapter»). */
export async function consolidatedChapters(host: ScriptingHost): Promise<number[]> {
  const engine = await scriptingEngine();
  return engine.consolidatedChapterNumbers(storeOf(host));
}

/** The folders of the chapters that already have a Script (`scripts/<chapter>/…`), by the chapter's folder name: what a squad round would make a proposal beside. */
export async function scriptedChapters(host: ScriptingHost): Promise<Set<string>> {
  const slugs = new Set<string>();
  for (const entry of await storeOf(host).list()) {
    const match = /^scripts\/([^/]+)\/[^/]+\.md$/.exec(entry.path);
    if (match) slugs.add(match[1]);
  }
  return slugs;
}

/** A proposal beside the chapter's Scripts: the proposal as read, and the comparison scene by scene and block by block. */
export async function compareProposal(host: ScriptingHost, candidateId: string): Promise<{ candidate: ScriptCandidate; comparison: ScriptComparison; current: Array<{ path: string; content: string; hash: string }>; sideBlocks: Record<string, ScriptCompareBlock[]> } | null> {
  const engine = await scriptingEngine();
  const store = storeOf(host);
  const loaded = await engine.loadScriptCandidate((path) => store.read(path), candidateId);
  if (!loaded) return null;
  const current = await engine.chapterScriptFiles(store, loaded.candidate.chapter.slug);
  const comparison = engine.compareScriptCandidate({ current, candidate: loaded.candidate });
  // The blocks of the scenes that are on one side only (added by the proposal, or left out of it), keyed by side and slot.
  const sideBlocks: Record<string, ScriptCompareBlock[]> = {};
  for (const scene of comparison.added) sideBlocks[`added:${scene.slot}`] = engine.scriptBlocks(scene.body);
  for (const scene of comparison.removed) sideBlocks[`removed:${scene.slot}`] = engine.scriptBlocks(scene.body);
  return { candidate: loaded.candidate, comparison, current, sideBlocks };
}

/** «Keep current»: only the proposal changes (no AI); the Scripts stay. */
export async function keepCurrentScripts(host: ScriptingHost, candidateId: string): Promise<void> {
  const engine = await scriptingEngine();
  const store = storeOf(host);
  const loaded = await engine.loadScriptCandidate((path) => store.read(path), candidateId);
  if (!loaded) throw new Error(`There is no proposal ${candidateId}.`);
  await store.commit(engine.keepCurrentScriptChanges(loaded.candidate, "author", new Date()), `Scripts of ${loaded.candidate.chapter.slug}: current kept`);
}

/** «Use the proposal»: the Scripts, the script ledger, the archives and the proposal in one commit (no AI). */
export async function useScriptProposal(host: ScriptingHost, candidateId: string, options: { expectedHash?: string; authorized?: boolean; scenes?: string[] } = {}): Promise<ScriptPromotion> {
  const engine = await scriptingEngine();
  const store = storeOf(host);
  const promotion = await engine.promoteScriptCandidate({ store, candidateId, now: new Date(), by: "author", ...(options.expectedHash ? { expectedHash: options.expectedHash } : {}), ...(options.authorized ? { authorized: true } : {}), ...(options.scenes?.length ? { scenes: options.scenes } : {}) });
  await store.commit(promotion.changes, `Scripts of ${promotion.chapter}: proposal ${candidateId} used`);
  return promotion;
}

/** Consolidates (or reopens) Scripting units of a chapter: its Scripts as a whole and/or some scenes (refs from the view). */
export async function consolidateScripting(host: ScriptingHost, input: { slug: string; refs: readonly string[]; reopen?: boolean; note?: string }): Promise<import("narrarium-engine").ConsolidationOutcome[]> {
  const engine = await scriptingEngine();
  const { consolidateUnits, reopenUnits } = await import("narrarium-engine");
  const store = storeOf(host);
  if (input.reopen) return (await reopenUnits(store, { level: "scripting", refs: input.refs, now: new Date(), ...(input.note ? { note: input.note } : {}) })).outcomes;
  const chapter = await engine.loadScriptingChapter(store, { slug: input.slug });
  if (!chapter) return [];
  const units = engine.scriptingChapterUnits(chapter);
  const wanted = [units.chapter, ...units.scenes].filter((unit) => input.refs.includes(unit.ref));
  return (await consolidateUnits(store, { level: "scripting", units: wanted, now: new Date(), ...(input.note ? { note: input.note } : {}) })).outcomes;
}

/** Saves a scene's Script edited in the chapter's page: the one save path of the Scripts (the ledger in the same commit, the relative gate). */
export async function saveSceneScript(host: ScriptingHost, input: { path: string; content: string; expectedHash: string | null }): Promise<void> {
  const engine = await scriptingEngine();
  await engine.commitScriptMutation(storeOf(host), [{ path: input.path, content: input.content, expectedHash: input.expectedHash }], `Script ${input.path}`);
}

/** A scene's Script as it is now (the whole file and its hash), for the editor of the chapter's page. */
export async function readSceneScript(host: ScriptingHost, path: string): Promise<{ content: string; hash: string } | null> {
  const file = await storeOf(host).read(path);
  return file ? { content: file.content, hash: file.hash } : null;
}

/**
 * «Ask the readers» / «Ask the Director» on the Scripts of a chapter or of one scene (B15): an evaluation run of the Scripting presets — the readers of the
 * book with the Script's rubric, or the Director alone — that rewrites nothing; its judgements stay with the run in the book.
 */
export async function askAboutScripts(host: ScriptingHost, input: { chapter: number; title: string; scene?: { slot: string; chapterSlug: string; title: string }; who: "readers" | "director"; focus?: string }): Promise<StartedEditorialRun> {
  const readers = input.who === "readers" ? (await loadEditorialRoom(host.book, host.branch, host.language).catch(() => null))?.readers.filter((reader) => reader.enabled).slice(0, 3).map((reader) => reader.slug) ?? [] : [];
  const request: EditorialRunRequest = {
    preset: input.scene ? "scene-scripting" : "chapter-scripting",
    mode: "evaluate",
    scope: input.scene
      ? { kind: "scene", ref: `scene:${input.scene.chapterSlug}#${input.scene.slot}`, chapter: input.chapter, label: `Chapter ${input.chapter}, ${input.scene.title}` }
      : { kind: "chapter", ref: `chapter:${input.chapter}`, chapter: input.chapter, label: `Chapter ${input.chapter}: ${input.title}` },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: [], guardians: [], readers: input.who === "readers" ? (readers.length ? readers : ["standard-general", "standard-emotional"]) : [], auditors: [] },
    ...(input.focus ? { objective: input.focus } : {}),
  };
  return startEditorialRun({ book: host.book, branch: host.branch, request });
}

/**
 * «Start a Scripting run» on a chapter: the room discusses, the Ghostwriter writes, the readers and the Director judge; its proposal waits for the author.
 * The voices of the team are the preset's that take part in the Scripting (as the launcher offers them): one turned off, or only for another workflow, is
 * not asked.
 */
export async function startScriptingRun(host: ScriptingHost, input: { chapter: number; title: string; objective?: string }): Promise<StartedEditorialRun> {
  const room = await loadEditorialRoom(host.book, host.branch, host.language).catch(() => null);
  const readers = room?.readers.filter((reader) => reader.enabled).slice(0, 2).map((reader) => reader.slug) ?? [];
  const defaults = presetDefaults("chapter-scripting");
  const workflow = editorialPresetWorkflow(editorialPreset("chapter-scripting"));
  const voices = (family: TeamFamily, chosen: readonly string[]) => (room ? offeredTeam(room.team, family, workflow).map(teamRef).filter((ref) => chosen.includes(ref)) : [...chosen]);
  return startEditorialRun({
    book: host.book,
    branch: host.branch,
    request: {
      preset: "chapter-scripting",
      scope: { kind: "chapter", ref: `chapter:${input.chapter}`, chapter: input.chapter, label: `Chapter ${input.chapter}: ${input.title}` },
      ...(input.objective?.trim() ? { objective: input.objective.trim() } : {}),
      participants: { provocateurs: voices("provocateur", defaults.provocateurs), guardians: voices("guardian", defaults.guardians), ...(defaults.guardianDialogue ? { guardianDialogue: true } : {}), readers: readers.length ? readers : ["standard-general"] },
    },
  });
}

/** «Regenerate this block with a prompt» / «Explain this block» (B10): one call each through the router's `script` task; nothing is written. */
export async function askAboutBlock(host: ScriptingHost, input: { action: "regenerate" | "explain"; script: string; block: string; scene: string; prompt?: string }): Promise<{ block?: string; explanation?: string }> {
  const engine = await scriptingEngine();
  const ai = createBrowserAi({ usage: () => ({ bookId: host.book.id, bookName: host.book.name }) });
  const ports = { ai: (request: Parameters<typeof ai.complete>[0]) => ai.complete({ ...request, ...(host.signal ? { signal: host.signal } : {}) }), ...(host.signal ? { signal: host.signal } : {}) };
  const ask = { script: input.script, block: input.block, scene: input.scene, language: host.language ?? "en", ...(input.prompt ? { prompt: input.prompt } : {}) };
  if (input.action === "explain") return { explanation: (await engine.explainScriptBlock(ports, ask)).explanation };
  return { block: (await engine.regenerateScriptBlock(ports, ask)).block };
}
