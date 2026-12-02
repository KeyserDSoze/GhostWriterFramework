import { lockedDecisions, type BibleDecision, type BibleDecisions } from "../../book/bible.js";
import { chapterKey, isUid, readRef, sceneKey } from "../../refs/refs.js";
import { isItalian, truncate } from "../../util/text.js";
import { editorialPreset } from "../presets.js";
import type { EditorialRunConfig } from "../types.js";
import type { InstructionScope, InstructionSet, InstructionTarget, UnitInstruction } from "./types.js";

/**
 * Which instructions apply to a work, in which order, and how they are said to an agent. The environments each scope speaks to:
 *
 * | scope | Design | Scripting | Writing |
 * |---|---|---|---|
 * | saga, book, chapter, scene | yes | yes | yes |
 * | synopsis | yes | – | – |
 * | script | – | yes | – |
 * | draft, prose | – | – | yes |
 * | proposal | the candidate the work is on |
 *
 * A chapter is matched by its uid or by its number (an instruction made before the chapter had a uid names it by number), a scene by its uid or
 * its key. Order: the broader scope first (saga, book, synopsis, chapter, script/draft/prose, scene, proposal), the older first within a scope; the
 * text given to the agents says that the narrower one wins where two disagree.
 */

const ORDER: Readonly<Record<InstructionScope, number>> = { saga: 0, book: 1, synopsis: 2, chapter: 3, script: 4, draft: 4, prose: 4, scene: 5, proposal: 6 };

const LEVELS: Readonly<Record<InstructionScope, readonly InstructionTarget["level"][]>> = {
  saga: ["design", "scripting", "writing"],
  book: ["design", "scripting", "writing"],
  synopsis: ["design"],
  chapter: ["design", "scripting", "writing"],
  script: ["scripting"],
  scene: ["design", "scripting", "writing"],
  draft: ["writing"],
  prose: ["writing"],
  proposal: ["design", "scripting", "writing"],
};

/** The chapter a target ref names (by uid, number or slug), and the scene when it names one. */
function refTarget(target: string): { chapter?: { uid?: string; number?: number; slug?: string }; scene?: { uid?: string; key?: string }; candidate?: string } {
  const ref = readRef(target).ref;
  if (!ref) return {};
  const result: { chapter?: { uid?: string; number?: number; slug?: string }; scene?: { uid?: string; key?: string }; candidate?: string } = {};
  for (const segment of ref.segments) {
    if (segment.kind === "chapter") {
      const key = chapterKey(segment.id);
      result.chapter = "uid" in key ? { uid: key.uid } : "number" in key ? { number: key.number } : { slug: key.slug };
    } else if (segment.kind === "scene") {
      const key = sceneKey(segment.id);
      if ("uid" in key) result.scene = { uid: key.uid };
      else if ("chapter" in key) result.scene = { key: `${key.chapter}#${key.scene}` };
    } else if (segment.kind === "candidate") result.candidate = segment.id;
  }
  return result;
}

function sameChapter(named: { uid?: string; number?: number; slug?: string } | undefined, chapter: InstructionTarget["chapter"]): boolean {
  if (!named || !chapter) return false;
  if (named.uid) return named.uid === chapter.uid;
  if (named.number !== undefined) return named.number === chapter.number;
  return Boolean(named.slug && named.slug === chapter.slug);
}

function sameScene(named: { uid?: string; key?: string } | undefined, scenes: InstructionTarget["scenes"]): boolean {
  if (!named || !scenes?.length) return false;
  return scenes.some((scene) => (named.uid ? named.uid === scene.uid : Boolean(named.key && named.key === scene.key)));
}

/** Whether an active instruction applies to the work. */
export function instructionApplies(instruction: Pick<UnitInstruction, "scope" | "target" | "status">, target: InstructionTarget): boolean {
  if (instruction.status !== "active") return false;
  if (!LEVELS[instruction.scope].includes(target.level)) return false;
  switch (instruction.scope) {
    case "saga":
    case "book":
    case "synopsis":
      return true;
    case "proposal":
      return Boolean(target.candidate && instruction.target && refTarget(instruction.target).candidate === target.candidate);
    default: {
      if (!instruction.target) return false;
      const named = refTarget(instruction.target);
      // A work on the whole book reads the instructions of every chapter of its environment.
      if (target.allChapters && (named.chapter || named.scene)) return true;
      if (named.scene) return sameScene(named.scene, target.scenes);
      return sameChapter(named.chapter, target.chapter);
    }
  }
}

/** The instructions that apply to a work, in their order (see above). */
export function instructionsFor(set: Pick<InstructionSet, "instructions"> | readonly UnitInstruction[], target: InstructionTarget): UnitInstruction[] {
  const items = Array.isArray(set) ? (set as readonly UnitInstruction[]) : (set as Pick<InstructionSet, "instructions">).instructions;
  return items
    .filter((item) => instructionApplies(item, target))
    .sort((left, right) => ORDER[left.scope] - ORDER[right.scope] || left.created.localeCompare(right.created) || left.id.localeCompare(right.id));
}

const SCOPE_NAMES: Readonly<Record<InstructionScope, string>> = {
  saga: "the saga",
  book: "the book",
  synopsis: "the whole Synopsis",
  chapter: "the chapter",
  script: "the Script",
  scene: "the scene",
  draft: "the working draft",
  prose: "the consolidated prose",
  proposal: "this proposal",
};

export const INSTRUCTIONS_BLOCK_MAX_CHARS = 6000;

/**
 * The instructions as every agent receives them: what they are, where they rank (below the Constitution and the locks, above the objective of the
 * run and any one-off request), and each with its scope and the unit it names. Empty when none applies.
 */
export function instructionsBlock(items: readonly UnitInstruction[], options: { maxChars?: number } = {}): string {
  if (!items.length) return "";
  const lines = items.map((item) => {
    const where = item.label ? `${SCOPE_NAMES[item.scope]}: ${item.label}` : item.target ? `${SCOPE_NAMES[item.scope]} ${item.target}` : SCOPE_NAMES[item.scope];
    const locks = item.acknowledgedLocks?.length ? ` (the author knows it touches the locked decision${item.acknowledgedLocks.length === 1 ? "" : "s"} ${item.acknowledgedLocks.join(", ")}: where they disagree, the lock wins)` : "";
    return `- [${item.id}, ${where}] ${item.text}${locks}`;
  });
  return truncate([
    "PERSISTENT INSTRUCTIONS OF THE AUTHOR (they hold for every version of this work, until the author changes them). They rank below the Constitution of the saga and of the book and below every locked decision or locked requirement: where one of them conflicts with a lock, the lock wins and you say so. They rank above the objective of this run, any one-off request and every agent's suggestion. Where two of them disagree, the narrower scope wins, and the newer within the same scope.",
    ...lines,
  ].join("\n"), options.maxChars ?? INSTRUCTIONS_BLOCK_MAX_CHARS);
}

// ─── Conflicts with the locks ───────────────────────────────────────────────

export type InstructionConflictKind = "avoid" | "scope";

export interface InstructionConflict {
  /** `avoid`: the text asks for a phrase a locked decision forbids. `scope`: it is about a chapter a locked decision covers (the lock wins there). */
  kind: InstructionConflictKind;
  decision: Pick<BibleDecision, "id" | "decision" | "reason">;
  phrase?: string;
  chapter?: number;
}

function normalized(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Where an instruction meets a lock (deterministic, no model): a phrase a locked decision forbids in its text, or a chapter a locked decision covers.
 * The author is asked before it is saved (`saveInstruction`), and the agents are told that the lock wins. `chapterNumber`: the number of the chapter
 * the instruction is about, when its target names it by uid.
 */
export function instructionConflicts(
  instruction: Pick<UnitInstruction, "scope" | "target" | "text">,
  decisions: Pick<BibleDecisions, "decisions"> | readonly BibleDecision[],
  context: { chapterNumber?: number } = {},
): InstructionConflict[] {
  const locked = lockedDecisions(decisions);
  if (!locked.length) return [];
  const text = normalized(instruction.text);
  const named = instruction.target ? refTarget(instruction.target).chapter : undefined;
  const chapter = context.chapterNumber ?? named?.number;
  const conflicts: InstructionConflict[] = [];
  const subject = (decision: BibleDecision) => ({ id: decision.id, decision: decision.decision, reason: decision.reason });
  for (const decision of locked) {
    for (const phrase of decision.avoid) {
      const wanted = normalized(phrase);
      if (wanted.length >= 3 && text.includes(wanted)) conflicts.push({ kind: "avoid", decision: subject(decision), phrase });
    }
  }
  if (chapter !== undefined) {
    for (const decision of locked) if (decision.chapters.includes(chapter)) conflicts.push({ kind: "scope", decision: subject(decision), chapter });
  }
  return conflicts;
}

/** A conflict in words, in English or in Italian (the language of the interface). */
export function instructionConflictText(conflict: InstructionConflict, language: string): string {
  const it = isItalian(language);
  const { id, decision } = conflict.decision;
  if (conflict.kind === "avoid") {
    return it
      ? `L'istruzione chiede «${conflict.phrase}», che la decisione bloccata ${id} vieta («${decision}»): se la salvi, il blocco vince comunque.`
      : `The instruction asks for «${conflict.phrase}», which the locked decision ${id} forbids («${decision}»): if you save it, the lock still wins.`;
  }
  return it
    ? `Il capitolo ${conflict.chapter} è coperto dalla decisione bloccata ${id} («${decision}»): dove l'istruzione la contraddice, vince il blocco.`
    : `Chapter ${conflict.chapter} is covered by the locked decision ${id} («${decision}»): where the instruction contradicts it, the lock wins.`;
}

// ─── The work of an editorial run ───────────────────────────────────────────

/**
 * The environment of an editorial preset: Scripting for what makes Scripts, Writing for prose, Design for the description, the Synopsis, a chapter's
 * design and its scenes' plan. A preset is named by its id, or given as its definition.
 */
export function instructionLevelOfPreset(preset: EditorialRunConfig["preset"] | { id: string; payload: string }): InstructionTarget["level"] {
  const definition: { id: string; payload: string } = typeof preset === "string" ? editorialPreset(preset) : preset;
  if (/(?:^|-)script/.test(definition.payload) || /(?:^|-)script/.test(definition.id)) return "scripting";
  return definition.payload === "prose" || definition.payload === "resolution" || definition.payload === "review-plan" ? "writing" : "design";
}

/**
 * The work of an editorial run, as the instructions see it: its environment, its chapter (the uid from its ref, or from the entry and the written
 * chapter the material found) and its scene. A run on the whole Synopsis reads every chapter's instructions of Design.
 */
export function instructionTargetOfRun(
  config: Pick<EditorialRunConfig, "preset" | "scope">,
  context: { chapterUid?: string; chapterSlug?: string; scenes?: ReadonlyArray<{ uid?: string; key?: string }> } = {},
): InstructionTarget {
  const level = instructionLevelOfPreset(config.preset);
  const named = refTarget(config.scope.ref);
  const uid = named.chapter?.uid ?? (context.chapterUid && isUid(context.chapterUid, "chapter") ? context.chapterUid : undefined);
  const number = typeof config.scope.chapter === "number" ? config.scope.chapter : named.chapter?.number;
  const chapter = uid || number !== undefined || context.chapterSlug ? { ...(uid ? { uid } : {}), ...(number !== undefined ? { number } : {}), ...(context.chapterSlug ? { slug: context.chapterSlug } : {}) } : undefined;
  const scenes = named.scene ? [named.scene] : context.scenes;
  const payload = editorialPreset(config.preset).payload;
  return {
    level,
    ...(chapter ? { chapter } : {}),
    ...(scenes?.length ? { scenes } : {}),
    ...(!chapter && payload === "synopsis" ? { allChapters: true } : {}),
  };
}
