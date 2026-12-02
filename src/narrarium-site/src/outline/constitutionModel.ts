import {
  BIBLE_DECISIONS_FILE,
  BIBLE_THEMES_FILE,
  BIBLE_VISION_FILE,
  BIBLE_WORLD_FILE,
  OUTLINE_BOOK_FILE,
  VISION_ITEMS_MAX,
  VISION_SECTIONS,
  VISION_SECTION_LABELS,
  VISION_TEXT_MAX_CHARS,
  VisionPermissionError,
  bibleThemesProblems,
  bibleWorldProblems,
  composeAuthorVision,
  isItalian,
  nextVisionId,
  parseMarkdown,
  readBibleDecisions,
  readBibleVision,
  serializeBibleVision,
  setVisionItemStatus,
  type BibleVision,
  type VisionAuthor,
  type VisionItem,
  type VisionItemStatus,
  type VisionSection,
} from "narrarium-engine";
import type { OutlineFile } from "@/outline/outlineModel";

/**
 * The Constitution («Costituzione narrativa») as the Bible shows it to the author: the items of `bible/vision.md` part by part, whose each one is and what the
 * author may do with it, and the parts that other files of the book already say (read here, never copied into the vision). The rules of the vision are the
 * engine's: a status changes only through `setVisionItemStatus`, with the author as the actor and the history kept; a vision that cannot be read is never
 * rewritten (`serializeBibleVision` refuses it). This module only says what is shown and what each action of the author writes.
 */

/** The files the section reads: the vision, and the files it refers to. */
export const CONSTITUTION_FILES = [BIBLE_VISION_FILE, BIBLE_THEMES_FILE, BIBLE_WORLD_FILE, BIBLE_DECISIONS_FILE, OUTLINE_BOOK_FILE] as const;

export const CONSTITUTION_FILTERS = ["all", "binding", "proposals"] as const;
export type ConstitutionFilter = (typeof CONSTITUTION_FILTERS)[number];

/** What the author may do with an item. */
export type ConstitutionAction = "edit" | "lock" | "unlock" | "adopt" | "reject" | "remove";

const STATUS_ACTIONS: Readonly<Record<VisionItemStatus, readonly ConstitutionAction[]>> = {
  author: ["edit", "lock", "remove"],
  locked: ["unlock"],
  adopted: ["adopt", "reject"],
  proposed: ["adopt", "reject"],
  rejected: ["adopt"],
};

/** The actions that are a change of status: the status they go to, and the ones they start from. */
const TRANSITIONS = {
  lock: { from: ["author"], to: "locked" },
  unlock: { from: ["locked"], to: "author" },
  adopt: { from: ["proposed", "adopted", "rejected"], to: "author" },
  reject: { from: ["proposed", "adopted"], to: "rejected" },
} as const satisfies Record<string, { from: readonly VisionItemStatus[]; to: VisionItemStatus }>;

export type ConstitutionStatusAction = keyof typeof TRANSITIONS;

/** What binds the agents: the author's word, what the author locked, and what the director adopted under the author's delegation. */
export function isBindingStatus(status: VisionItemStatus): boolean {
  return status === "author" || status === "locked" || status === "adopted";
}

export interface ConstitutionItem extends VisionItem {
  section: VisionSection;
  binding: boolean;
  actions: readonly ConstitutionAction[];
  /** For a rejected item: who rejected it, when, and why (the last change of its status). */
  rejection?: { at: string; by: VisionAuthor; reason?: string };
}

export interface ConstitutionPart {
  section: VisionSection;
  items: ConstitutionItem[];
  /** It holds as many items as the file keeps: one more is refused. */
  full: boolean;
}

export type ConstitutionReferenceKey = "description" | "audience" | "tone" | "themes" | "worldRules" | "lockedDecisions";

/** What one file of the book already says that is part of the Constitution: shown read-only, edited where it lives. */
export interface ConstitutionReferenceGroup {
  file: string;
  /** The file cannot be read as it is: what is shown of it may be incomplete. */
  problem?: string;
  parts: Array<{ key: ConstitutionReferenceKey; values: Array<{ id?: string; text: string }> }>;
}

export interface ConstitutionModel {
  vision: {
    /** The text read (`null`: the book has no vision yet) and its hash, which every write expects. */
    content: string | null;
    hash: string | null;
    /** `false`: the file cannot be read; its items are not shown and nothing is written to it. */
    readable: boolean;
    problems: string[];
  };
  parts: ConstitutionPart[];
  references: ConstitutionReferenceGroup[];
  counts: { total: number; binding: number; proposals: number; locked: number; rejected: number };
}

/** The name of a part of the Constitution, as the engine says it, in the language of the interface. */
export function sectionLabel(section: VisionSection, language: string | undefined): string {
  return VISION_SECTION_LABELS[section][isItalian(language) ? "it" : "en"];
}

function itemOf(item: VisionItem, section: VisionSection): ConstitutionItem {
  const last = item.status === "rejected" ? [...(item.history ?? [])].reverse().find((entry) => entry.to === "rejected") : undefined;
  return {
    ...item,
    section,
    binding: isBindingStatus(item.status),
    actions: STATUS_ACTIONS[item.status],
    ...(last ? { rejection: { at: last.at, by: last.by, ...(last.reason ? { reason: last.reason } : {}) } } : {}),
  };
}

const joined = (problems: readonly string[]): string | undefined => (problems.length ? problems.join("; ") : undefined);
const valuesOf = (texts: readonly string[]) => texts.map((text) => text.trim()).filter(Boolean).map((text) => ({ text }));

/** The Constitution of the files read (`CONSTITUTION_FILES`; the others are ignored). */
export function composeConstitution(files: readonly OutlineFile[]): ConstitutionModel {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const visionFile = byPath.get(BIBLE_VISION_FILE);
  const reading = readBibleVision(visionFile?.content);
  const readable = reading.problems.length === 0;
  const themes = byPath.get(BIBLE_THEMES_FILE)?.content;
  const world = byPath.get(BIBLE_WORLD_FILE)?.content;
  const decisions = byPath.get(BIBLE_DECISIONS_FILE)?.content;
  const outlineBook = byPath.get(OUTLINE_BOOK_FILE)?.content;
  // The engine composes what the other files say; the vision itself is read above, strictly.
  const composed = composeAuthorVision({ vision: null, themes, world, decisions, outlineBook });
  const parts = VISION_SECTIONS.map((section): ConstitutionPart => {
    const items = readable ? reading.value.sections[section].map((item) => itemOf(item, section)) : [];
    return { section, items, full: items.length >= VISION_ITEMS_MAX };
  });
  const all = parts.flatMap((part) => part.items);
  const bookProblem = outlineBook !== undefined ? parseMarkdown(outlineBook).error : undefined;
  const themesProblem = themes !== undefined ? joined(bibleThemesProblems(themes)) : undefined;
  const worldProblem = world !== undefined ? joined(bibleWorldProblems(world)) : undefined;
  const decisionsProblem = decisions !== undefined ? joined(readBibleDecisions(decisions).problems) : undefined;
  const group = (file: string, problem: string | undefined, parts: ConstitutionReferenceGroup["parts"]): ConstitutionReferenceGroup => ({ file, ...(problem ? { problem } : {}), parts });
  return {
    vision: { content: visionFile?.content ?? null, hash: visionFile?.hash ?? null, readable, problems: reading.problems },
    parts,
    references: [
      group(OUTLINE_BOOK_FILE, bookProblem, [{ key: "description", values: valuesOf([composed.description]) }]),
      group(BIBLE_THEMES_FILE, themesProblem, [
        { key: "audience", values: valuesOf([composed.genreAudience.audience]) },
        { key: "tone", values: valuesOf([composed.genreAudience.tone]) },
        { key: "themes", values: valuesOf(composed.genreAudience.themes) },
      ]),
      group(BIBLE_WORLD_FILE, worldProblem, [{ key: "worldRules", values: valuesOf(composed.worldRules) }]),
      group(BIBLE_DECISIONS_FILE, decisionsProblem, [{ key: "lockedDecisions", values: composed.lockedDecisions.map((decision) => ({ id: decision.id, text: decision.decision })) }]),
    ],
    counts: {
      total: all.length,
      binding: all.filter((item) => item.binding).length,
      proposals: all.filter((item) => item.status === "proposed").length,
      locked: all.filter((item) => item.status === "locked").length,
      rejected: all.filter((item) => item.status === "rejected").length,
    },
  };
}

export function matchesFilter(item: Pick<VisionItem, "status">, filter: ConstitutionFilter): boolean {
  if (filter === "binding") return isBindingStatus(item.status);
  if (filter === "proposals") return item.status === "proposed";
  return true;
}

/** The parts shown with a filter: every part for everything, only the parts that have something to show otherwise. */
export function visibleParts(model: Pick<ConstitutionModel, "parts">, filter: ConstitutionFilter): ConstitutionPart[] {
  const parts = model.parts.map((part) => ({ ...part, items: part.items.filter((item) => matchesFilter(item, filter)) }));
  return filter === "all" ? parts : parts.filter((part) => part.items.length > 0);
}

export function findConstitutionItem(model: Pick<ConstitutionModel, "parts">, id: string): ConstitutionItem | undefined {
  for (const part of model.parts) {
    const item = part.items.find((entry) => entry.id === id);
    if (item) return item;
  }
  return undefined;
}

/** A draft of an edit against the item as it is now: still the author's with the text it started from (`current`), changed elsewhere, or gone. */
export function editDraftState(model: Pick<ConstitutionModel, "parts">, id: string, base: string): "current" | "changed" | "gone" {
  const item = findConstitutionItem(model, id);
  if (!item) return "gone";
  return item.status === "author" && item.text === cleanText(base) ? "current" : "changed";
}

// ─── What the actions of the author write ───────────────────────────────────

export type ConstitutionChange =
  | { kind: "add"; section: VisionSection; text: string }
  | { kind: "edit"; id: string; base: string; text: string }
  | { kind: ConstitutionStatusAction; id: string; reason?: string }
  | { kind: "remove"; id: string };

export type ConstitutionRefusal = "unreadable" | "missing" | "changed" | "empty" | "tooLong" | "full";

export type ConstitutionChangeResult =
  | { ok: true; content: string }
  | { ok: false; refusal: ConstitutionRefusal; id?: string; section?: VisionSection };

function cleanText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

function textRefusal(text: string): "empty" | "tooLong" | null {
  if (!text) return "empty";
  return text.length > VISION_TEXT_MAX_CHARS ? "tooLong" : null;
}

function locate(vision: BibleVision, id: string): { section: VisionSection; index: number; item: VisionItem } | null {
  for (const section of VISION_SECTIONS) {
    const index = vision.sections[section].findIndex((item) => item.id === id);
    if (index >= 0) return { section, index, item: vision.sections[section][index] };
  }
  return null;
}

/**
 * The vision after one action of the author, computed on `content` (the file as it was read, which the write then expects): an item added is the author's
 * from the start; only the author's own items are edited or removed; every change of status goes through the engine with the author as the actor. What the
 * action assumed and is no longer so (the item changed, another status) is refused, and nothing is written.
 */
export function applyConstitutionChange(content: string | null | undefined, change: ConstitutionChange, now: Date): ConstitutionChangeResult {
  const reading = readBibleVision(content);
  if (reading.problems.length) return { ok: false, refusal: "unreadable" };
  const vision = reading.value;
  if (change.kind === "add") {
    const text = cleanText(change.text);
    const refusal = textRefusal(text);
    if (refusal) return { ok: false, refusal, section: change.section };
    const items = vision.sections[change.section];
    if (!items) return { ok: false, refusal: "missing", section: change.section };
    if (items.length >= VISION_ITEMS_MAX) return { ok: false, refusal: "full", section: change.section };
    const ids = VISION_SECTIONS.flatMap((section) => vision.sections[section].map((item) => item.id));
    items.push({ id: nextVisionId(ids), text, status: "author", kind: "intent", by: "author", date: now.toISOString().slice(0, 10) });
    return { ok: true, content: serializeBibleVision(vision, content) };
  }
  const found = locate(vision, change.id);
  if (!found) return { ok: false, refusal: "missing", id: change.id };
  if (change.kind === "edit") {
    if (found.item.status !== "author" || found.item.text !== cleanText(change.base)) return { ok: false, refusal: "changed", id: change.id };
    const text = cleanText(change.text);
    const refusal = textRefusal(text);
    if (refusal) return { ok: false, refusal, id: change.id };
    found.item.text = text;
    return { ok: true, content: serializeBibleVision(vision, content) };
  }
  if (change.kind === "remove") {
    if (found.item.status !== "author") return { ok: false, refusal: "changed", id: change.id };
    vision.sections[found.section].splice(found.index, 1);
    return { ok: true, content: serializeBibleVision(vision, content) };
  }
  const transition = TRANSITIONS[change.kind];
  if (!(transition.from as readonly VisionItemStatus[]).includes(found.item.status)) return { ok: false, refusal: "changed", id: change.id };
  const reason = cleanText(change.reason ?? "");
  try {
    return { ok: true, content: setVisionItemStatus(content, change.id, transition.to, { by: "author", ...(reason ? { reason } : {}) }, now) };
  } catch (error) {
    if (error instanceof VisionPermissionError) return { ok: false, refusal: "missing", id: change.id };
    throw error;
  }
}

/** Several actions in one write, each on the vision the previous one left: the first refusal refuses them all. */
export function applyConstitutionChanges(content: string | null | undefined, changes: readonly ConstitutionChange[], now: Date): ConstitutionChangeResult {
  if (!changes.length) return { ok: false, refusal: "empty" };
  let current = content ?? null;
  for (const change of changes) {
    const result = applyConstitutionChange(current, change, now);
    if (!result.ok) return result;
    current = result.content;
  }
  return { ok: true, content: current ?? "" };
}

/** The drafts of the section: a new item for a part (`adds`, by part) and new texts of items of the author's (`edits`, by id, with the text each started from). */
export type ConstitutionAddDrafts = Partial<Record<VisionSection, string>>;
export type ConstitutionEditDrafts = Readonly<Record<string, { base: string; value: string }>>;

/** The changes the drafts ask for: the additions that have a text, the edits that changed it. */
export function draftChanges(adds: ConstitutionAddDrafts, edits: ConstitutionEditDrafts): ConstitutionChange[] {
  const changes: ConstitutionChange[] = [];
  for (const section of VISION_SECTIONS) {
    const text = adds[section];
    if (text !== undefined && cleanText(text)) changes.push({ kind: "add", section, text });
  }
  for (const [id, draft] of Object.entries(edits)) {
    if (cleanText(draft.value) !== cleanText(draft.base)) changes.push({ kind: "edit", id, base: draft.base, text: draft.value });
  }
  return changes;
}

/** The message of the local commit of these changes (in English, like every commit of the Bible). */
export function constitutionCommitMessage(changes: readonly ConstitutionChange[]): string {
  return `Bible: Constitution, ${changes.map((change) => (change.kind === "add" ? `add an item to ${change.section}` : `${change.kind} ${change.id}`)).join("; ")}`;
}
