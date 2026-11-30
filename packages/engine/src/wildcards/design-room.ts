import { chapterLines } from "../autopilot/outline.js";
import { reviewWildcards } from "../autopilot/review-policy.js";
import { outlineOf, type TaskContext, type TaskResult } from "../autopilot/tasks.js";
import type { DesignRoomPoint } from "../autopilot/types.js";
import { readBody } from "../book/context.js";
import { designText } from "../book/design.js";
import type { OutlineChapterEntry } from "../book/outline.js";
import { STORY_DESIGN_FILE } from "../book/paths.js";
import type { BookFileChange } from "../book/store.js";
import type { WildcardPresetId } from "../profiles/wildcards.js";
import { isItalian, truncate } from "../util/text.js";
import { consultForAutopilot, hiddenSecretNames, runDesignWildcards, type AutopilotRoomOutcome } from "./autopilot.js";
import { keepDesignRoomIdeas, markDesignRoomAsked } from "./design-room-points.js";

/**
 * The room of the wildcards at the other points of a design (#132), besides the pre-mortem of its plan (`runDesignWildcards`), each turned on by its own switch of the review
 * policy (`WildcardsPolicy`):
 *
 * - **Before the pitches** (`pitches`): a design whose workflow asks for alternative pitches has the step `wildcards` before the Brainstormer proposes them; the creative room
 *   opens up the author's idea (directions, inversions, genres, angles: different books, never a verdict), and what the director accepts is what the pitches read.
 * - **Before a review on request** (`review`): the room reads the design (a pre-mortem of it, or of the chapters asked), and what the director accepts is what the review of
 *   the chapters reads, so that it says what those ideas would change.
 * - **Before «Review and complete»** (`complete`): the creative room reads the chapters the author wrote, and what the director accepts is what the proposals for them read.
 * - **At a stall of the reviews of a design** (`designPlateau`): when two reviews in a row raise nothing, the review asks the creative room about the whole design before it
 *   ends there; the ideas the director accepts are changes of one more round, which the Brainstormer rewrites into the chapters they name. With none accepted the design ends
 *   at the stall, as it would have. At most `rounds` times in a design.
 *
 * Asked once at each point (`DesignRoom.asked`). What the room gives is advisory, as everywhere: never a score, never a gate. Its calls are the step's own (route, record,
 * cost, caps), one voice after the other within the money cap of a consultation, and the journal of the room keeps the consultation with the director's decisions, written
 * with the step's commit.
 */

/** Characters of the Synopsis the room reads: a line for each entry, and the chapters asked about, each whole as far as this allows. */
const LINE_CHARACTERS = 220;
const SHORT_LINE_CHARACTERS = 80;
const FOCUS_CHARACTERS = 1_500;
const FOCUS_MAX = 8;

const PITCHES_QUESTION = [
  "This is the author's idea of a novel, before the Brainstormer proposes alternative books from it and before anything is designed.",
  "Open it up: which unexpected directions, inversions, genres, points of view or angles would give a stronger or stranger book? Give different books, not variations of one, and never a verdict on the idea.",
].join(" ");

function reviewQuestion(chapters: readonly number[] | undefined): string {
  const which = chapters?.length ? `${chapters.length === 1 ? "chapter" : "chapters"} ${chapters.join(", ")} of the design (CHAPTERS ASKED ABOUT)` : "the whole design";
  return [
    `This is the design of the book (its Synopsis), before the director reviews ${which} on the author's request. No prose is written yet.`,
    `Imagine the book was written exactly as designed, and failed: why did it fail? And what would make ${chapters?.length ? "these chapters" : "it"} better?`,
    "Name the chapters each point touches.",
  ].join(" ");
}

function completeQuestion(chapters: readonly number[]): string {
  return [
    `These are the chapters the author wrote in the Synopsis (${chapters.length === 1 ? "chapter" : "chapters"} ${chapters.join(", ")}, the CHAPTERS ASKED ABOUT), before the autopilot proposes what their design lacks: scenes, conflicts, emotions, clues, what stays hidden, the links between them.`,
    "What would make them stronger, and what is missing between them? Give ideas that build on what the author decided, never against it, and name the chapters each idea touches.",
  ].join(" ");
}

function plateauQuestion(score: number, target: number): string {
  return [
    `The reviews of this design have stalled: the director's vote is ${score}/10 against a target of ${target}/10, and two reviews in a row raised nothing. Another identical revision will not help.`,
    "What is missing across the chapters of the design (arcs, promises, rhythm, setups and payoffs, twists, the ending, the weight of the parts)? Give what would change the design as a whole, not one more polish of a chapter, and name the chapters each idea touches.",
  ].join(" ");
}

/** How the journal of the room names what it read at each point, in the language of the book. */
function roomLabel(point: DesignRoomPoint | "plateau", italian: boolean): string {
  switch (point) {
    case "pitches":
      return italian ? "L'idea dell'autore (prima dei pitch)" : "The author's idea (before the pitches)";
    case "review":
      return italian ? "Il progetto del libro (revisione su richiesta)" : "The design of the book (review on request)";
    case "complete":
      return italian ? "I capitoli dell'autore (Rivedi e completa)" : "The author's chapters (Review and complete)";
    case "plateau":
      return italian ? "Il progetto del libro (le revisioni si sono fermate)" : "The design of the book (the reviews stalled)";
  }
}

function entryLine(entry: OutlineChapterEntry, characters: number): string {
  const gist = (entry.design?.goal || entry.body).replace(/\s+/g, " ").trim();
  return `${entry.number}. ${entry.title || "(untitled)"}${entry.intact ? "" : " (the author's)"}${gist ? ` — ${truncate(gist, characters)}` : ""}`;
}

/** The Synopsis as the room reads it: the idea, the story design, a line for each entry, and the chapters asked about whole, as far as their share allows. */
async function synopsisMaterial(ctx: TaskContext, focus: readonly number[]): Promise<string> {
  const [entries, storyDesign] = await Promise.all([outlineOf(ctx).chapters(), readBody(ctx.store, STORY_DESIGN_FILE, 4_000)]);
  const short = entries.length > 60;
  const asked = focus.map((number) => entries.find((entry) => entry.number === number)).filter((entry): entry is OutlineChapterEntry => entry !== undefined).slice(0, FOCUS_MAX);
  return [
    ctx.state.brief.idea ? `THE AUTHOR'S IDEA:\n${ctx.state.brief.idea}` : "",
    storyDesign ? `STORY DESIGN:\n${storyDesign}` : "",
    entries.length ? `THE CHAPTERS OF THE SYNOPSIS (${entries.length}):\n${entries.map((entry) => entryLine(entry, short && !focus.includes(entry.number) ? SHORT_LINE_CHARACTERS : LINE_CHARACTERS)).join("\n")}` : "",
    asked.length
      ? `CHAPTERS ASKED ABOUT:\n${asked.map((entry) => [`Chapter ${entry.number}${entry.title ? ` «${entry.title}»` : ""}:`, truncate(entry.body.trim(), FOCUS_CHARACTERS), designText(entry.design, FOCUS_CHARACTERS)].filter(Boolean).join("\n")).join("\n\n")}`
      : "",
  ].filter(Boolean).join("\n\n");
}

/** What the room reads at a point, what it is asked, and with which preset. */
async function roomAt(ctx: TaskContext, point: DesignRoomPoint): Promise<{ material: string; question: string; preset: WildcardPresetId }> {
  const design = ctx.state.design!;
  if (point === "pitches") {
    const brief = ctx.state.brief;
    const material = [
      brief.genre ? `GENRE: ${brief.genre}` : "",
      brief.audience ? `AUDIENCE: ${brief.audience}` : "",
      brief.idea ? `THE AUTHOR'S IDEA:\n${brief.idea}` : "",
      brief.synopsis ? `THE AUTHOR'S CHAPTER-BY-CHAPTER SYNOPSIS (binding):\n${brief.synopsis}` : "",
    ].filter(Boolean).join("\n\n");
    return { material: material || "(The author gave no idea in words.)", question: PITCHES_QUESTION, preset: "creative-room" };
  }
  if (point === "review") {
    const chapters = design.reviewing?.chapters;
    return { material: await synopsisMaterial(ctx, chapters ?? []), question: reviewQuestion(chapters), preset: "pre-mortem" };
  }
  const chapters = design.completion?.chapters ?? [];
  return { material: await synopsisMaterial(ctx, chapters), question: completeQuestion(chapters), preset: "creative-room" };
}

/** The room for the autopilot, with what every consultation of a design shares. */
function consult(ctx: TaskContext, room: { preset: WildcardPresetId; label: string; material: string; question: string; key: string }): Promise<AutopilotRoomOutcome> {
  return consultForAutopilot({
    bookId: ctx.bookId,
    store: ctx.store,
    snapshot: ctx.snapshot,
    ai: ctx.ai,
    signal: ctx.signal,
    now: ctx.now,
    director: ctx.director,
    language: ctx.language,
    constraints: ctx.state.constraints,
    ...(ctx.decisions ? { decisions: ctx.decisions } : {}),
    policy: reviewWildcards(ctx.state),
    preset: room.preset,
    target: { kind: "plan", label: room.label },
    material: room.material,
    question: room.question,
    key: room.key,
    insight: ctx.insight,
  });
}

function told(outcome: AutopilotRoomOutcome): string {
  return `${outcome.consulted.voices.filter((voice) => voice.status === "ok").length} voices, ${outcome.consulted.ideas.length} ideas, ${outcome.triage?.accepted.length ?? 0} accepted by the director`;
}

/** The step `wildcards` of a design: at the point the planner asked it for (`TaskDescriptor.room`), else the pre-mortem of the plan (`runDesignWildcards`). */
export async function runWildcardsStep(ctx: TaskContext): Promise<TaskResult> {
  return ctx.task.room ? runDesignRoom(ctx, ctx.task.room) : runDesignWildcards(ctx);
}

/** The room at a point of a design: it reads what is there, the director triages, and what it accepts waits for the steps after it (`DesignRoom.ideas`). Once at each point. */
export async function runDesignRoom(ctx: TaskContext, point: DesignRoomPoint): Promise<TaskResult> {
  const design = ctx.state.design;
  if (!design) return { changes: [], summary: "No design for the room to read." };
  markDesignRoomAsked(ctx.state, point);
  const at = await roomAt(ctx, point);
  const outcome = await consult(ctx, { ...at, label: roomLabel(point, isItalian(ctx.language)), key: `${point}:${design.room?.asked?.[point] ?? design.startedAt}` });
  keepDesignRoomIdeas(ctx.state, point, outcome.material);
  return {
    changes: outcome.change ? [outcome.change] : [],
    summary: `${point === "pitches" ? "before the pitches" : point === "review" ? "before the review" : "before the proposals"}: ${told(outcome)}`,
    participation: outcome.consulted.voices.map((voice) => ({
      role: "wildcard" as const,
      id: voice.persona.id,
      name: voice.persona.name,
      status: voice.status === "ok" ? "advisory" as const : "not-required" as const,
      ...(voice.reason ? { reason: voice.reason } : {}),
    })),
  };
}

// ─── At a stall of the reviews of a design ─────────────────────────────────────────────────────

export interface DesignPlateauRoom {
  /** The ideas the director accepted, as changes of the next round (`Room (voice) — …`), in the order of the room. Empty: the room changed nothing, and the design ends at the stall. */
  notes: string[];
  /** The chapters the accepted ideas name: their batches are designed again. */
  chapters: number[];
  /** The journal of the room with this consultation and the director's decisions; `null` when the room gave nothing. */
  change: BookFileChange | null;
  participation: Array<{ role: "wildcard"; id: string; name: string; status: "advisory" | "not-required"; reason?: string }>;
}

/**
 * The room at a stall of the reviews of a design: the creative room reads the design (the idea, the story design, the chapters of the plan) and the points of the director's
 * last review that name no secret, the director triages, and the accepted ideas come back as changes of one more round. The stall is counted (`DesignRoom.breaks`) whatever
 * the room gives. Mutates the design of `ctx.state`.
 */
export async function designPlateauRoom(ctx: TaskContext, review: { score: number; target: number; points: readonly string[] }): Promise<DesignPlateauRoom> {
  const plan = ctx.state.plan!;
  const design = ctx.state.design!;
  design.room = { ...design.room, breaks: (design.room?.breaks ?? 0) + 1 };
  const italian = isItalian(ctx.language);
  // Before any prose, every secret is still hidden: a point of the director's that names one is left out of what the voices read.
  const hidden = hiddenSecretNames(ctx.snapshot, undefined);
  const points = review.points.filter((point) => !hidden.some((name) => point.toLowerCase().includes(name)));
  const storyDesign = await readBody(ctx.store, STORY_DESIGN_FILE, 4_000);
  const material = [
    ctx.state.brief.idea ? `THE AUTHOR'S IDEA:\n${ctx.state.brief.idea}` : "",
    storyDesign ? `STORY DESIGN:\n${storyDesign}` : "",
    `THE CHAPTER PLAN (${plan.chapters.length} chapters):\n${chapterLines(plan.chapters).text}`,
    points.length ? `WHAT THE DIRECTOR SAID IN ITS LAST REVIEW:\n${points.map((point, index) => `${index + 1}. ${point}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  const outcome = await consult(ctx, {
    preset: "creative-room",
    label: roomLabel("plateau", italian),
    material,
    question: plateauQuestion(review.score, review.target),
    key: `design-plateau:${design.startedAt}:${plan.rounds}:${design.room.breaks}`,
  });
  const accepted = outcome.triage?.accepted ?? [];
  const notes = accepted.map((idea) => {
    const use = idea.decision?.verdict === "adapted" && idea.decision.adaptation ? idea.decision.adaptation : idea.idea;
    const where = idea.changes.chapters.length ? `${italian ? "capitoli" : "chapters"} ${idea.changes.chapters.join(", ")}: ` : "";
    return `${italian ? "Stanza" : "Room"} (${idea.persona.name}) — ${where}${idea.title}: ${use}`;
  });
  return {
    notes,
    chapters: [...new Set(accepted.flatMap((idea) => idea.changes.chapters))],
    change: outcome.change,
    participation: outcome.consulted.voices.map((voice) => ({
      role: "wildcard" as const,
      id: voice.persona.id,
      name: voice.persona.name,
      status: voice.status === "ok" ? "advisory" as const : "not-required" as const,
      ...(voice.reason ? { reason: voice.reason } : {}),
    })),
  };
}
