import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { consolidateUnits, reopenUnits } from "../editorial/consolidation/operations.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import type { ConsolidationActor, ConsolidationDependency, ConsolidationOutcome, ConsolidationResult, ConsolidationUnit, UnitActivity, UnitConsolidationState } from "../editorial/consolidation/types.js";
import { designDependency, entryUid } from "../editorial/consolidation/units.js";
import { loadOutline } from "../editorial/material.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { sha256Hex } from "../util/hash.js";
import { scriptFingerprint, scriptingDependency, scriptingSceneRef } from "../script/units.js";
import { listWritingUnits, type WritingChapter, type WritingScene } from "./units.js";

/**
 * The Writing environment's level of consolidation (mandate §2, §7, D15): every chapter and scene of the book is a unit, named by its stable uid (a chapter
 * `chapter:<uid>`, the same identity as its entry of the Synopsis; a scene `scene:<uid>`), else by its number or its place (`chapter:<number>`,
 * `scene:<chapter>#<scene>`) for a book written before uids. Its fingerprint is its consolidated TEXT — a scene's body, a chapter's own text and its scenes'
 * — so that a refreshed summary is not a change; its upstream units are the entry of its chapter in Design (for a chapter) and its Script in Scripting (for a
 * scene). Consolidating writes only the Writing's ledger and baselines (`consolidateUnits`): never a chapter, a draft, a Script or a freeze.
 */

/** The ref of a scene as the environments name it (the Scripting's `scriptingSceneRef`: its uid, else its place). */
export function writingSceneRef(chapterSlug: string, scene: Pick<WritingScene, "slot" | "uid">): string {
  return scriptingSceneRef({ ...(scene.uid ? { sceneUid: scene.uid } : {}), chapter: chapterSlug, slot: scene.slot });
}

/** The ref of a chapter as the environments name it: the uid of its entry of the Synopsis, else its own, else its number (as Design and Scripting do). */
export function writingChapterRef(chapter: Pick<WritingChapter, "uid" | "number">, entryUidValue?: string): string {
  const uid = entryUidValue?.trim() || chapter.uid?.trim();
  return uid ? `chapter:${uid}` : `chapter:${chapter.number}`;
}

const text = (body: string) => body.replace(/\r\n?/g, "\n").trim();

async function bodyOf(store: Pick<BookStore, "read">, path: string): Promise<{ body: string; content: string } | { unreadable: true } | null> {
  const file = await store.read(path);
  if (!file) return null;
  const document = parseMarkdown(file.content);
  return document.error ? { unreadable: true } : { body: text(document.body), content: file.content };
}


/** The units of the Writing, as the book has them now (chapters in order, each followed by its scenes). */
export async function writingConsolidationUnits(store: BookStore, options: { snapshot?: BookSnapshot; units?: readonly WritingChapter[] } = {}): Promise<ConsolidationUnit[]> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const chapters = options.units ?? (await listWritingUnits(store, { snapshot }));
  const outline = await loadOutline(store, snapshot);
  const units: ConsolidationUnit[] = [];
  for (const chapter of chapters) {
    const entry = outline.chapters.find((item) => item.number === chapter.number);
    const sceneUnits: ConsolidationUnit[] = [];
    const sceneTexts: string[] = [];
    let unreadable = false;
    for (const scene of chapter.scenes) {
      const ref = writingSceneRef(chapter.slug, scene);
      const label = `${chapter.number}.${scene.number} ${scene.title}`.trim();
      const read = scene.final ? await bodyOf(store, scene.final.path) : null;
      const dependencies: ConsolidationDependency[] = [];
      if (scene.script) {
        // The Script the prose stands on, with the fingerprint the Scripting gives it (its body): when it changes, the prose may be stale.
        const script = await store.read(scene.script.path);
        const dependency = script ? scriptingDependency({ ref, fingerprint: scriptFingerprint(script.content) }) : undefined;
        if (dependency) dependencies.push(dependency);
      }
      if (read && "unreadable" in read) {
        unreadable = true;
        sceneUnits.push({ level: "writing", ref, label, fingerprint: null, empty: false, unreadable: true, ...(scene.final ? { path: scene.final.path } : {}), dependencies, chapter: chapter.number });
        continue;
      }
      const body = read?.body ?? "";
      if (body) sceneTexts.push(`${scene.slot}\n${await sha256Hex(body)}`);
      sceneUnits.push({ level: "writing", ref, label, fingerprint: body ? await sha256Hex(body) : null, empty: !body, ...(scene.final ? { path: scene.final.path } : {}), dependencies, chapter: chapter.number });
    }
    const own = chapter.final ? await bodyOf(store, chapter.final.path) : null;
    if (own && "unreadable" in own) unreadable = true;
    const ownText = own && !("unreadable" in own) ? own.body : "";
    const empty = !sceneTexts.length;
    const fingerprint = empty || unreadable ? null : await sha256Hex(`${ownText}\n\n${sceneTexts.join("\n")}`);
    // The baseline of a chapter is its text as one document: its own text, then each scene under its title.
    const baselineContent = empty ? undefined : [`# ${chapter.title}`, ownText, ...(await Promise.all(chapter.scenes.filter((scene) => scene.final).map(async (scene) => {
      const read = await bodyOf(store, scene.final!.path);
      return read && !("unreadable" in read) && read.body ? `## ${scene.number}. ${scene.title}\n\n${read.body}` : "";
    })))].filter(Boolean).join("\n\n") + "\n";
    const design = entry ? designDependency(entry) : undefined;
    units.push({
      level: "writing",
      ref: writingChapterRef(chapter, entry ? entryUid(entry) : undefined),
      label: `Chapter ${chapter.number} — ${chapter.title}`,
      fingerprint,
      empty,
      ...(unreadable ? { unreadable: true } : {}),
      ...(baselineContent ? { baselineContent } : {}),
      dependencies: design ? [design] : [],
      chapter: chapter.number,
    });
    units.push(...sceneUnits);
  }
  return units;
}

/** What the Writing knows of the work on its units that the files do not say: a proposal waiting for the author, a request writing one. */
function activityOf(chapters: readonly WritingChapter[]): Map<string, UnitActivity> {
  const activity = new Map<string, UnitActivity>();
  const mark = (ref: string, kind: keyof UnitActivity) => activity.set(ref, { ...(activity.get(ref) ?? {}), [kind]: true });
  for (const chapter of chapters) {
    const chapterRef = (uid?: string) => writingChapterRef(chapter, uid);
    for (const proposal of chapter.proposals) {
      const kind: keyof UnitActivity | null = proposal.state === "pending" || proposal.state === "stale" ? "decision" : proposal.state === "generating" ? "review" : null;
      if (!kind) continue;
      mark(chapterRef(), kind);
      for (const slot of proposal.scenes) {
        const scene = chapter.scenes.find((entry) => entry.slot === slot);
        if (scene) mark(writingSceneRef(chapter.slug, scene), kind);
      }
    }
  }
  return activity;
}

/** A unit of the Writing with its state (§5.2 for the Writing): what the hub and the chapter page show beside each chapter and scene. */
export interface WritingUnitState extends UnitConsolidationState {
  unit: ConsolidationUnit;
}

/** The state of every unit of the Writing: its record, what the book has now, the proposals that wait, the upstream ledgers (Design, Scripting). */
export async function writingUnitStates(store: BookStore, options: { snapshot?: BookSnapshot; units?: readonly WritingChapter[] } = {}): Promise<WritingUnitState[]> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const chapters = options.units ?? (await listWritingUnits(store, { snapshot }));
  const units = await writingConsolidationUnits(store, { snapshot, units: chapters });
  const [writing, design, scripting] = await Promise.all([loadConsolidationLedger(store, "writing"), loadConsolidationLedger(store, "design"), loadConsolidationLedger(store, "scripting")]);
  const activity = activityOf(chapters);
  // A chapter's ref by its entry's uid: the activity of a chapter is keyed the way its unit is.
  const chapterActivity = new Map<string, UnitActivity>();
  for (const unit of units) {
    if (!unit.ref.startsWith("chapter:")) continue;
    const chapter = chapters.find((entry) => entry.number === unit.chapter);
    const own = chapter ? activity.get(writingChapterRef(chapter)) : undefined;
    if (own) chapterActivity.set(unit.ref, own);
  }
  return units.map((unit) => ({
    ...unitConsolidationState(unit, writing.ledger, { activity: chapterActivity.get(unit.ref) ?? activity.get(unit.ref) ?? {}, upstream: { design: design.ledger, scripting: scripting.ledger } }),
    unit,
  }));
}

/** What to consolidate or reopen in the Writing. */
export interface WritingConsolidationInput {
  refs: readonly string[];
  /** The fingerprints the author saw (ref → fingerprint): a unit whose text changed since is left as it is (`changed`). */
  expected?: Readonly<Record<string, string>>;
  by?: ConsolidationActor;
  via?: string;
  note?: string;
  now: Date | string;
}

/**
 * Consolidates units of the Writing (§5.2 «consolidate», «reconsolidate»), read from the book now: one commit of the ledger and the baselines, or nothing.
 * A unit that changed since the author saw it, one with nothing written, one that cannot be read, or that is not in the book, is left as it is with its
 * reason (`ConsolidationOutcome`).
 */
export async function consolidateWriting(store: BookStore, input: WritingConsolidationInput): Promise<ConsolidationResult> {
  const units = await writingConsolidationUnits(store);
  const byRef = new Map(units.map((unit) => [unit.ref, unit]));
  const skipped: ConsolidationOutcome[] = [];
  const chosen: ConsolidationUnit[] = [];
  for (const ref of new Set(input.refs)) {
    const unit = byRef.get(ref);
    if (!unit) {
      skipped.push({ ref, outcome: "skipped", reason: "missing", detail: `${ref} is not a chapter or a scene of the book any more.` });
      continue;
    }
    const expected = input.expected?.[ref];
    if (expected !== undefined && unit.fingerprint !== expected) {
      skipped.push({ ref, label: unit.label, outcome: "skipped", reason: "changed", detail: `${unit.label} changed since it was read: look at it again before consolidating it.` });
      continue;
    }
    chosen.push(unit);
  }
  const ledger = await loadConsolidationLedger(store, "writing");
  if (!chosen.length) return { outcomes: skipped, committed: false, ledger: ledger.ledger };
  const result = await consolidateUnits(store, { level: "writing", units: chosen, now: input.now, ...(input.by ? { by: input.by } : {}), ...(input.via ? { via: input.via } : {}), ...(input.note ? { note: input.note } : {}) });
  const order = [...new Set(input.refs)];
  const outcomes = [...result.outcomes, ...skipped].sort((left, right) => order.indexOf(left.ref) - order.indexOf(right.ref));
  return { ...result, outcomes };
}

/** Reopens units of the Writing (§5.2 «reopen»): only the ledger; the prose, its drafts, its Script and its freeze stay as they are, the baseline kept. */
export async function reopenWriting(store: BookStore, input: Omit<WritingConsolidationInput, "expected">): Promise<ConsolidationResult> {
  return reopenUnits(store, { level: "writing", refs: input.refs, now: input.now, ...(input.by ? { by: input.by } : {}), ...(input.via ? { via: input.via } : {}), ...(input.note ? { note: input.note } : {}) });
}
