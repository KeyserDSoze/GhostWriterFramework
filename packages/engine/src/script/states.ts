import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import type { ParsedOutline } from "../book/outline.js";
import { loadOutline } from "../editorial/material.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import type { ConsolidationUnit, UnitActivity, UnitConsolidationState } from "../editorial/consolidation/types.js";
import { listScriptCandidates, scriptCandidateState, sceneScriptTarget, type ScriptCandidate } from "./candidates.js";
import { loadScriptingChapter, readSceneScripts, type ScriptingChapter } from "./chapter.js";
import { scriptUpstreamChanges, scriptingChapterUnit, scriptingSceneRef, scriptingSceneUnit } from "./units.js";
import type { ConsolidationDependency } from "../editorial/consolidation/types.js";

/**
 * The Scripting environment over a whole book (B08, B17, B19): its chapters — the entries of the Synopsis and the written chapters — as Scripting reads
 * them, the units of each (the chapter's Scripts, then each scene's), and their states: the consolidation record, what changed since, the upstream entry
 * of the Synopsis that changed (stale, never rewritten), the proposals waiting. The hub, the chapter's page, the Copilot and the personal server read it.
 */

export interface ScriptingBook {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  chapters: ScriptingChapter[];
  /** The proposals of the Scripts, by chapter folder. */
  candidates: ScriptCandidate[];
}

/** The chapters of the book as Scripting reads them, in order (an entry and a written chapter of the same number are one chapter). */
export async function loadScriptingBook(store: BookStore, options: { snapshot?: BookSnapshot } = {}): Promise<ScriptingBook> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const outline = await loadOutline(store, snapshot);
  const scripts = await readSceneScripts(store, snapshot);
  const numbers = [...new Set([...outline.chapters.map((entry) => entry.number), ...snapshot.chapters.map((chapter) => chapter.number)])].sort((left, right) => left - right);
  const chapters: ScriptingChapter[] = [];
  for (const number of numbers) {
    const chapter = await loadScriptingChapter(store, { number }, { snapshot, outline, scripts });
    if (chapter) chapters.push(chapter);
  }
  const manifests = [...snapshot.files.keys()].filter((path) => /^editorial\/candidates\/script\/[^/]+\/candidate\.md$/.test(path));
  const files = store.readMany ? await store.readMany(manifests) : (await Promise.all(manifests.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const candidates = listScriptCandidates(files.map((file) => ({ path: file.path, content: file.content, hash: file.hash }))).candidates;
  return { snapshot, outline, chapters, candidates };
}

/** The units of one chapter: its Scripts as a whole, then each scene's. */
export function scriptingChapterUnits(chapter: ScriptingChapter): { chapter: ConsolidationUnit; scenes: ConsolidationUnit[] } {
  const scenes = chapter.scenes.map((scene) => scriptingSceneUnit({ chapter: chapter.slug, chapterNumber: chapter.number, slot: scene.slot, title: scene.title, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), path: scene.scriptPath, content: scene.script?.content ?? null, ...(chapter.entry ? { entry: chapter.entry } : {}) }));
  return {
    chapter: scriptingChapterUnit({ number: chapter.number, title: chapter.title, ...(chapter.uid ? { uid: chapter.uid } : {}), ...(chapter.entry ? { entry: chapter.entry } : {}), scenes: chapter.scenes.map((scene) => ({ slot: scene.slot, content: scene.script?.content ?? null })) }),
    scenes,
  };
}

/** The units of the Scripting, as the book has them now (chapters in order, each followed by its scenes): what `consolidateUnits` is given. */
export async function scriptingConsolidationUnits(store: BookStore, options: { snapshot?: BookSnapshot; book?: ScriptingBook } = {}): Promise<ConsolidationUnit[]> {
  const book = options.book ?? (await loadScriptingBook(store, options.snapshot ? { snapshot: options.snapshot } : {}));
  return book.chapters.flatMap((chapter) => {
    const units = scriptingChapterUnits(chapter);
    return [units.chapter, ...units.scenes];
  });
}

/** A unit of the Scripting with its state, and what its Script says it was made from that changed since (an entry of the Synopsis edited after). */
export interface ScriptingUnitState extends UnitConsolidationState {
  unit: ConsolidationUnit;
  /** The upstream units its Script was made from (its `upstream`) that changed since: possibly stale, even when it was never consolidated (B19). */
  madeFromChanged: ConsolidationDependency[];
}

/** What the Scripting knows of the work on its units that the files do not say: a proposal waiting for the author, one being written. */
function activityOf(book: ScriptingBook): Map<string, UnitActivity> {
  const activity = new Map<string, UnitActivity>();
  const mark = (ref: string, kind: keyof UnitActivity) => activity.set(ref, { ...(activity.get(ref) ?? {}), [kind]: true });
  const hashes = book.snapshot.files;
  for (const candidate of book.candidates) {
    const chapter = book.chapters.find((entry) => entry.slug === candidate.chapter.slug || (candidate.chapter.uid && entry.uid === candidate.chapter.uid));
    if (!chapter) continue;
    // The scenes of the manifest are enough to know where the proposal is: its bodies are not read here.
    const state = scriptCandidateState({ ...candidate, scenes: candidate.slots.map((slot) => ({ slot, path: "", number: 0, title: "", base_hash: hashes.get(sceneScriptTarget(chapter.slug, slot)) ?? null, body: "" })) }, hashes);
    const kind: keyof UnitActivity | null = state === "pending" || state === "stale" ? "decision" : state === "generating" ? "review" : null;
    if (!kind) continue;
    const units = scriptingChapterUnits(chapter);
    mark(units.chapter.ref, kind);
    for (const slot of candidate.slots) {
      const scene = chapter.scenes.find((entry) => entry.slot === slot);
      mark(scriptingSceneRef({ ...(scene?.sceneUid ? { sceneUid: scene.sceneUid } : {}), chapter: chapter.slug, slot }), kind);
    }
  }
  return activity;
}

/** The state of every unit of the Scripting (§5.2 for the Scripting): its record, what the book has now, the proposals that wait, the upstream ledger (Design). */
export async function scriptingUnitStates(store: BookStore, options: { snapshot?: BookSnapshot; book?: ScriptingBook } = {}): Promise<ScriptingUnitState[]> {
  const book = options.book ?? (await loadScriptingBook(store, options.snapshot ? { snapshot: options.snapshot } : {}));
  const [scripting, design] = await Promise.all([loadConsolidationLedger(store, "scripting"), loadConsolidationLedger(store, "design")]);
  const activity = activityOf(book);
  const out: ScriptingUnitState[] = [];
  for (const chapter of book.chapters) {
    const units = scriptingChapterUnits(chapter);
    const sceneScripts = new Map(chapter.scenes.map((scene) => [scriptingSceneRef({ ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), chapter: chapter.slug, slot: scene.slot }), scene.script?.content ?? null]));
    for (const unit of [units.chapter, ...units.scenes]) {
      const state = unitConsolidationState(unit, scripting.ledger, { activity: activity.get(unit.ref) ?? {}, upstream: { design: design.ledger } });
      const content = sceneScripts.get(unit.ref);
      const madeFromChanged = content ? scriptUpstreamChanges(content, chapter.entry) : unit.ref.startsWith("chapter:") ? [...new Map(chapter.scenes.flatMap((scene) => (scene.script ? scriptUpstreamChanges(scene.script.content, chapter.entry) : [])).map((dependency) => [`${dependency.level}:${dependency.ref}`, dependency])).values()] : [];
      out.push({ ...state, unit, madeFromChanged });
    }
  }
  return out;
}
