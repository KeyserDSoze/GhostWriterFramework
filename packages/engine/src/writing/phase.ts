import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { listScriptCandidates, parseScriptCandidatePath } from "../script/candidates.js";
import { writingScriptContext } from "./script.js";
import { listWritingUnits, type WritingChapter } from "./units.js";

/**
 * What the Writing phase of the selective autopilot (B34, §9) may do with each chapter: the prose is made as a proposal from what the chapter has — its
 * consolidated text (a rewrite), its working drafts (its first consolidated text) or its Scripts — and a Script is an upstream unit like a Synopsis entry:
 * automatic progression from a Script to prose respects the author's approvals. A Script that is not consolidated, or one with a proposal of it waiting for the
 * author, holds the prose of its chapter (unless the author allows working from it: `scripts: "any"`); a chapter with nothing to write from is not ready.
 * The planner of the phase asks it; nothing is written here.
 */

/** Why the prose of a chapter is not made now. */
export type WritingPhaseHold = "nothing" | "script-pending" | "script-unapproved";

/** A chapter as the Writing phase sees it. */
export interface WritingPhaseChapter {
  number: number;
  /** Its folder (absent: the chapter has nothing in the Writing yet, only an entry of the Synopsis maybe). */
  slug?: string;
  title?: string;
  /** What a prose run of it starts from: its consolidated text, its working drafts, its Scripts; `null`: nothing. */
  from: "final" | "draft" | "script" | null;
  /** The scenes whose Script is not consolidated (as it is now). */
  unapprovedScripts: string[];
  /** The proposals of its Scripts that wait for the author's choice. */
  pendingScripts: string[];
  ready: boolean;
  hold?: WritingPhaseHold;
}

const OPEN = new Set(["generating", "proposed", "partially_applied"]);

/**
 * The readiness of the chapters (all, or `chapters` by number) for the Writing phase. `scripts`: `approved` (default: a Script not consolidated, or with a
 * proposal waiting, holds its chapter's prose) or `any` (the author lets the prose be made from Scripts not approved yet; a proposal waiting still holds it).
 */
export async function writingPhaseReadiness(store: BookStore, input: { chapters?: readonly number[]; scripts?: "approved" | "any"; snapshot?: BookSnapshot; units?: readonly WritingChapter[] } = {}): Promise<WritingPhaseChapter[]> {
  const snapshot = input.snapshot ?? (await loadBookSnapshot(store));
  const units = input.units ?? (await listWritingUnits(store, { snapshot }));
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => parseScriptCandidatePath(path)?.file === "manifest");
  const manifests = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const scriptProposals = listScriptCandidates(manifests).candidates.filter((candidate) => OPEN.has(candidate.status));
  const wanted = input.chapters ? [...new Set(input.chapters)] : units.map((unit) => unit.number);
  const result: WritingPhaseChapter[] = [];
  for (const number of wanted) {
    const unit = units.find((entry) => entry.number === number);
    if (!unit) {
      result.push({ number, from: null, unapprovedScripts: [], pendingScripts: [], ready: false, hold: "nothing" });
      continue;
    }
    const from: WritingPhaseChapter["from"] = !unit.draftOnly && unit.scenes.some((scene) => scene.final) ? "final" : unit.scenes.some((scene) => scene.draft) ? "draft" : unit.scenes.some((scene) => scene.script) ? "script" : null;
    const unapprovedScripts: string[] = [];
    for (const scene of unit.scenes.filter((entry) => entry.script)) {
      const context = await writingScriptContext(store, { chapter: unit.slug, scene: scene.slot }).catch(() => null);
      if (!context?.approved) unapprovedScripts.push(scene.slot);
    }
    const pendingScripts = scriptProposals.filter((candidate) => candidate.chapter.slug === unit.slug || (unit.uid !== undefined && candidate.chapter.uid === unit.uid)).map((candidate) => candidate.id);
    const hold: WritingPhaseHold | undefined = from === null ? "nothing" : pendingScripts.length ? "script-pending" : unapprovedScripts.length && (input.scripts ?? "approved") === "approved" ? "script-unapproved" : undefined;
    result.push({ number, slug: unit.slug, title: unit.title, from, unapprovedScripts, pendingScripts, ready: hold === undefined, ...(hold ? { hold } : {}) });
  }
  return result;
}
