import type { AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import { SCRIPT_READING_CRITERIA } from "../script/editorial.js";
import { clipText } from "../util/text.js";
import { editorialPreset, type EditorialPayloadKind } from "./presets.js";
import { EDITORIAL_PRESETS, type EditorialDirectorDecision, type EditorialReaderJudgement, type EditorialRunConfig, type EditorialRunState } from "./types.js";

/**
 * The rubrics of the simulated readers, per level (mandate 2 §3.1, §5.1, §7.2; A63, B14): what a reader of a PLAN (the Design: the description, the Synopsis,
 * the design of a chapter or of its scenes) and a reader of PROSE (the Writing) score, criterion by criterion with a reason — as the readers of a Script score
 * the Scripting's rubric (`SCRIPT_READING_CRITERIA`) and the readers of «Ask the readers» the rubric of their level. One mechanism for every level: a tool whose
 * criteria are the level's, read strictly (a criterion left out is asked again, never invented), and the measures of a round against the run's targets
 * (`targets.criteria`): a criterion target is reached only when the readers' average of the round's version — else the Director's own score of it — reaches it,
 * and the Director's approval counts only when every target is reached (`planEditorialSteps`). An unknown score never reaches a target.
 */

/** The levels of the rubrics: the three environments. */
export type EditorialRubricLevel = "design" | "writing" | "scripting";

/** The Design's rubric (§5.1): what a plan promises a reader — never the polish of sentences it does not have. */
export const DESIGN_READING_CRITERIA = ["interest", "coherence", "structure", "stakes", "character_arcs", "promises", "originality", "emotion"] as const;
export type DesignReadingCriterion = (typeof DESIGN_READING_CRITERIA)[number];

/** The Writing's rubric (§7.2): what the prose does to its reader. */
export const PROSE_READING_CRITERIA = ["engagement", "voice", "clarity", "rhythm", "dialogue", "show_dont_tell", "emotion", "consistency"] as const;
export type ProseReadingCriterion = (typeof PROSE_READING_CRITERIA)[number];

/** What only the Director scores: the fit with the author's Constitution, the locks and the plan, which a first reader never sees. */
export const DIRECTOR_RUBRIC_CRITERIA = ["constitution"] as const;

const DESIGN_WORDS: Record<DesignReadingCriterion, string> = {
  interest: "the interest: whether you want to read what this plan promises",
  coherence: "the coherence of the events and of the motivations, with themselves and with what came before",
  structure: "the structure: how the parts are ordered, how it builds and turns",
  stakes: "the stakes and the conflict: what is at risk, who wants what against whom",
  character_arcs: "the arcs of the characters: how the people of the story change",
  promises: "the promises and their payoffs: what it sets up, and what it pays off",
  originality: "the originality: surprises that fit, nothing obvious",
  emotion: "the emotional promise: what it would make you feel",
};

const PROSE_WORDS: Record<ProseReadingCriterion, string> = {
  engagement: "the engagement: whether it held you and you want to read on",
  voice: "the voice and the style: alive, consistent, precise",
  clarity: "the clarity: who, where and what happens, without effort",
  rhythm: "the rhythm: the pace fits what happens, without dragging or rushing",
  dialogue: "the dialogue: people who sound like themselves, with what they do not say",
  show_dont_tell: "showing rather than telling: what is felt comes through what happens, not explained",
  emotion: "the emotional effect: what the scenes made you feel",
  consistency: "the consistency: nothing contradicts itself or what you read before",
};

const DIRECTOR_WORDS: Record<(typeof DIRECTOR_RUBRIC_CRITERIA)[number], string> = {
  constitution: "the fit with the author's Constitution, the locked decisions and the plan",
};

/** The rubric of a level: what the readers score, in order, and what only the Director scores. */
export interface EditorialReadingRubric {
  level: EditorialRubricLevel;
  readers: readonly string[];
  director: readonly string[];
}

/** The rubric the readers of a version of this kind read with; `null` for what is not a version of a level (a review, a comparison, a set of ideas). */
export function editorialRubricOf(payload: EditorialPayloadKind): EditorialReadingRubric | null {
  switch (payload) {
    case "overview":
    case "synopsis":
    case "chapter-design":
    case "scene-plan":
      return { level: "design", readers: DESIGN_READING_CRITERIA, director: DIRECTOR_RUBRIC_CRITERIA };
    case "prose":
    case "resolution":
      return { level: "writing", readers: PROSE_READING_CRITERIA, director: DIRECTOR_RUBRIC_CRITERIA };
    case "script":
      return { level: "scripting", readers: SCRIPT_READING_CRITERIA, director: DIRECTOR_RUBRIC_CRITERIA };
    default:
      return null;
  }
}

/** What a criterion asks, in the words the agents are given (the key itself for one of the author's own). */
export function rubricCriterionWords(criterion: string): string {
  return (DESIGN_WORDS as Record<string, string>)[criterion] ?? (PROSE_WORDS as Record<string, string>)[criterion] ?? (DIRECTOR_WORDS as Record<string, string>)[criterion] ?? criterion.replace(/_/g, " ");
}

/** A criterion as the run keys it: lower case, words joined by `_`, no accent or apostrophe («Show don't tell» → `show_dont_tell`); empty when nothing is left. */
export function normalizeCriterionKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** What a simulated reader of a plan or of prose is told: how to read it, and the criteria to score (the Scripting has its own, `SCRIPT_READER_RULES`). */
export function rubricReaderRules(rubric: EditorialReadingRubric): string {
  const reading = rubric.level === "design"
    ? "You are reading the PLAN of a part of the book (what will happen, who wants what, how it ends), not its prose: judge what it promises, never its sentences."
    : "You are reading the prose of the book: judge the reading as you lived it.";
  return [
    reading,
    `Score each criterion from 1 to 10, with a short reason: ${rubric.readers.map((criterion) => `${criterion} (${rubricCriterionWords(criterion)})`).join("; ")}.`,
    "You are a simulated reader, reading on your own: you have not seen what anyone else thinks. Say what you felt, where you were lost, whether you want to go on.",
  ].join("\n");
}

/** The tool a reader of a plan or of prose answers with: its reading, and every criterion of the level with its score and its reason. */
export function rubricReadingTool(rubric: EditorialReadingRubric): AiJsonSchema {
  const text = (description: string) => ({ type: "string", description });
  const list = (description: string) => ({ type: "array", items: { type: "string" }, description });
  return {
    name: "editorial_reading",
    description: `Your spontaneous reading of the ${rubric.level === "design" ? "plan" : "prose"} as the reader you are, and each criterion of the rubric from 1 to 10 with why. You have not seen what anyone else thinks.`,
    parameters: {
      type: "object",
      properties: {
        score: { type: "number", minimum: 1, maximum: 10, description: "How much you liked it, 1-10." },
        reaction: text("Your reaction in a few sentences."),
        criteria: {
          type: "array",
          description: "Every criterion of the rubric, 1-10, with why.",
          items: { type: "object", properties: { criterion: { type: "string", enum: [...rubric.readers] }, score: { type: "number", minimum: 1, maximum: 10 }, why: text("Why, in a sentence.") }, required: ["criterion", "score", "why"] },
        },
        emotions: list("What you felt."),
        confusion: list("Where you were lost or confused."),
        continue: { type: "boolean", description: "Would you go on reading?" },
      },
      required: ["score", "reaction", "criteria"],
    },
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function scoreOf(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) && number >= 1 && number <= 10 ? Math.round(number * 10) / 10 : null;
}

const lines = (value: unknown, max: number) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).slice(0, 8).map((entry) => clipText(entry.trim(), max)) : []);

/**
 * A reader's reading of a plan or of prose, read strictly: the reaction and every criterion of the rubric are required (a criterion the reader could not judge
 * is said with no score, never invented); a criterion the rubric does not have is left out.
 */
export function readRubricReadingReply(value: unknown, reader: { slug: string; name: string }, rubric: EditorialReadingRubric): EditorialReaderJudgement {
  const reply = record(value);
  const reaction = typeof reply.reaction === "string" ? clipText(reply.reaction.replace(/\s+/g, " ").trim(), 2500) : "";
  if (!reaction) throw new AiReplyRejectedError("The reading was rejected: the reaction is missing.");
  const seen = new Set<string>();
  const criteria = (Array.isArray(reply.criteria) ? reply.criteria.map(record) : []).flatMap((entry) => {
    const criterion = rubric.readers.find((name) => typeof entry.criterion === "string" && normalizeCriterionKey(entry.criterion) === name);
    if (!criterion || seen.has(criterion)) return [];
    seen.add(criterion);
    return [{ criterion, score: scoreOf(entry.score), ...(typeof entry.why === "string" && entry.why.trim() ? { note: clipText(entry.why.replace(/\s+/g, " ").trim(), 400) } : {}) }];
  });
  const missing = rubric.readers.filter((criterion) => !seen.has(criterion));
  if (missing.length) throw new AiReplyRejectedError(`The reading was rejected: give every criterion of the rubric, each with its score and why (missing: ${missing.join(", ")}).`);
  const notes = [
    ...lines(reply.emotions, 300).map((entry) => `emotion: ${entry}`),
    ...lines(reply.confusion, 300).map((entry) => `confusion: ${entry}`),
    ...(typeof reply.continue === "boolean" ? [`would go on: ${reply.continue ? "yes" : "no"}`] : []),
  ];
  return { reader: reader.slug, name: reader.name, kind: "reading", score: scoreOf(reply.score), reaction, notes, criteria: rubric.readers.map((criterion) => criteria.find((entry) => entry.criterion === criterion)!) };
}

// ─── The measures of a round against the targets ─────────────────────────────

/** One criterion of a round: what the readers and the Director gave it, what the target is checked against, and whether it is reached. */
export interface EditorialCriterionMeasure {
  criterion: string;
  /** The readers' average on the round's version (1–10, one decimal), and how many scored it; `null` when none did. */
  readers: number | null;
  readerCount: number;
  /** The Director's own score of it in the decision that closed the round, when it gave one. */
  director: number | null;
  /** What a target is checked against: the readers' average when they scored it (a measure the Director cannot overrule), else the Director's score. */
  score: number | null;
  source: "readers" | "director" | null;
  /** The run's target of it, when it has one. */
  target?: number;
  /** Whether the target is reached (absent without a target; an unknown score never reaches one). */
  reached?: boolean;
}

const average = (values: readonly number[]) => (values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null);

/** The decision that closes a round: the final validation, else the decision. */
function closingDecision(state: Pick<EditorialRunState, "rounds">, round: number): EditorialDirectorDecision | undefined {
  const record = (state.rounds ?? []).find((entry) => entry.round === round);
  return record?.final ?? record?.decision;
}

/** The rubric of a run's level (`null` for a run whose readers read no version of a level, or of a preset this version does not know). */
export function editorialRunRubric(config: Pick<EditorialRunConfig, "preset">): EditorialReadingRubric | null {
  return (EDITORIAL_PRESETS as readonly string[]).includes(config.preset) ? editorialRubricOf(editorialPreset(config.preset).payload) : null;
}

/**
 * Every criterion of a round, in the order of the rubric (then the ones the readers or the Director gave and the targets name): the readers' average of the
 * round's readings, the Director's score in the decision that closed it, the measure a target is checked against, the target and whether it is reached.
 */
export function editorialRoundCriteria(state: Pick<EditorialRunState, "config" | "rounds">, round: number): EditorialCriterionMeasure[] {
  const rubric = editorialRunRubric(state.config);
  const record = (state.rounds ?? []).find((entry) => entry.round === round);
  const readings = (record?.judgements ?? []).filter((judgement) => judgement.kind === "reading");
  const decision = closingDecision(state, round);
  const targets = state.config.targets?.criteria ?? {};
  const order: string[] = [...(rubric?.readers ?? []), ...(rubric?.director ?? [])];
  const add = (criterion: string) => {
    if (criterion && !order.includes(criterion)) order.push(criterion);
  };
  for (const reading of readings) for (const entry of reading.criteria ?? []) add(normalizeCriterionKey(entry.criterion));
  for (const entry of decision?.criteria ?? []) add(normalizeCriterionKey(entry.criterion));
  for (const key of Object.keys(targets)) add(normalizeCriterionKey(key));
  const targetOf = new Map(Object.entries(targets).map(([key, value]) => [normalizeCriterionKey(key), value]));
  return order.map((criterion) => {
    const given = readings.flatMap((reading) => (reading.criteria ?? []).filter((entry) => normalizeCriterionKey(entry.criterion) === criterion).map((entry) => entry.score)).filter((score): score is number => typeof score === "number");
    const readers = average(given);
    const director = decision?.criteria?.find((entry) => normalizeCriterionKey(entry.criterion) === criterion)?.score ?? null;
    // A round closed by the validation of a final version, which no reader read, is measured by the Director's score of that version.
    const measured = record?.final ? null : readers;
    const score = measured ?? director;
    const target = targetOf.get(criterion);
    return {
      criterion,
      readers,
      readerCount: given.length,
      director,
      score,
      source: measured !== null ? "readers" : director !== null ? "director" : null,
      ...(typeof target === "number" ? { target, reached: score !== null && score >= target } : {}),
    };
  });
}

/** The criterion targets a round does not reach (an unknown score included): the Director's approval does not count while there is one. */
export function editorialCriteriaShortfall(state: Pick<EditorialRunState, "config" | "rounds">, round: number): Array<{ criterion: string; score: number | null; target: number }> {
  if (!Object.keys(state.config.targets?.criteria ?? {}).length) return [];
  return editorialRoundCriteria(state, round).flatMap((measure) => (measure.target !== undefined && !measure.reached ? [{ criterion: measure.criterion, score: measure.score, target: measure.target }] : []));
}

// ─── The readers' gate ────────────────────────────────────────────────────────

/**
 * The overall vote of a reader's reading: its `score`, or the mean of the criteria it scored when it voted per criterion; `null` when it gave neither (an
 * unknown vote is never counted as a number).
 */
export function editorialReaderVote(judgement: Pick<EditorialReaderJudgement, "score" | "criteria">): number | null {
  if (typeof judgement.score === "number" && Number.isFinite(judgement.score)) return judgement.score;
  const scores = (judgement.criteria ?? []).map((entry) => entry.score).filter((score): score is number => typeof score === "number" && Number.isFinite(score));
  return scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null;
}

/** The readers' gate of a round: the average of the valid votes of the readers who read the round's version, against `targets.readers`. */
export interface EditorialReadersMeasure {
  /** The average of the votes, to a tenth; `null` when nobody voted. */
  average: number | null;
  /** The average as it is, to tell a miss by a hair from a pass (`null` when nobody voted). */
  exact: number | null;
  votes: number;
  target: number;
  minVotes: number;
  /** The average reaches the target with enough votes (an unknown average never does). */
  reached: boolean;
}

/** The readers' gate of a round, or `null` when the run has none. */
export function editorialReadersMeasure(state: Pick<EditorialRunState, "config" | "rounds">, round: number): EditorialReadersMeasure | null {
  const gate = state.config.targets?.readers;
  if (!gate) return null;
  const record = (state.rounds ?? []).find((entry) => entry.round === round);
  const votes = (record?.judgements ?? []).filter((judgement) => judgement.kind === "reading").map(editorialReaderVote).filter((vote): vote is number => vote !== null);
  const minVotes = Math.max(1, gate.minVotes ?? 1);
  const sum = votes.reduce((total, vote) => total + vote, 0);
  return {
    average: average(votes),
    exact: votes.length ? sum / votes.length : null,
    votes: votes.length,
    target: gate.average,
    minVotes,
    reached: votes.length >= minVotes && votes.length > 0 && sum >= gate.average * votes.length - 1e-9,
  };
}

/** The readers' gate not reached, in words for the Director and the run («The readers' average is 9.1; the target is 9.5»); `null` when it is reached or the run has none. */
export function editorialReadersShortfall(state: Pick<EditorialRunState, "config" | "rounds">, round: number): string | null {
  const measure = editorialReadersMeasure(state, round);
  if (!measure || measure.reached) return null;
  if (measure.average === null) return `No reader voted; the target is a readers' average of ${measure.target} with at least ${measure.minVotes} vote${measure.minVotes === 1 ? "" : "s"}`;
  if (measure.votes < measure.minVotes) return `Only ${measure.votes} reader${measure.votes === 1 ? "" : "s"} voted (the readers' average is ${measure.average}); the target is ${measure.target} with at least ${measure.minVotes} votes`;
  // A miss by a hair is not shown as the target itself (8.97 is not «9»).
  const shown = measure.average! >= measure.target ? Math.floor(measure.exact! * 100) / 100 : measure.average;
  return `The readers' average is ${shown}; the target is ${measure.target}`;
}

/** A shortfall in words, for the stop of a run and the next version: `voice 6.5 of 7, constitution not scored (target 7)`. */
export function criteriaShortfallText(shortfall: ReadonlyArray<{ criterion: string; score: number | null; target: number }>): string {
  return shortfall.map((entry) => (entry.score === null ? `${entry.criterion.replace(/_/g, " ")} not scored (target ${entry.target})` : `${entry.criterion.replace(/_/g, " ")} ${entry.score} of ${entry.target}`)).join(", ");
}

/** The readers' scores of a reading in one line, for the Director, each with the start of its reason (`interest 8 (I wanted more); coherence 7…`). */
export function readingCriteriaLine(judgement: Pick<EditorialReaderJudgement, "criteria">): string {
  return (judgement.criteria ?? []).map((entry) => `${entry.criterion.replace(/_/g, " ")} ${entry.score ?? "?"}${entry.note ? ` (${clipText(entry.note, 160)})` : ""}`).join("; ");
}

/**
 * What the Director is told of the rubric and of the targets in a decision: the criteria to score (its own included), the targets each with the readers'
 * average of the round when they scored it, and the rule (a target is measured by the readers' average, else by its own score; the validation of a final
 * version, which no reader read, by its own score). Empty without a rubric or targets.
 */
export function rubricDirectorText(state: Pick<EditorialRunState, "config" | "rounds">, round: number, options: { final?: boolean } = {}): string {
  const rubric = editorialRunRubric(state.config);
  const measures = editorialRoundCriteria(state, round);
  const targeted = measures.filter((measure) => measure.target !== undefined);
  const scored = measures.filter((measure) => measure.readers !== null);
  const readers = editorialReadersMeasure(state, round);
  const rule = options.final ? "the final version, which no reader read, is measured by your score of each — score every one" : "a criterion the readers scored is measured by their average, any other by your score of it — score every one";
  const named = (criterion: string) => {
    const words = rubricCriterionWords(criterion);
    return words === criterion.replace(/_/g, " ") ? criterion : `${criterion} (${words})`;
  };
  const parts = [
    rubric ? `THE RUBRIC OF THIS LEVEL (give your score of each criterion in criteria, 1-10, with the evidence): ${[...rubric.readers, ...rubric.director].map(named).join("; ")}.` : "",
    scored.length ? `THE READERS' AVERAGES ON THE RUBRIC (${options.final ? "the version before the final one" : "this round's version"}): ${scored.map((measure) => `${measure.criterion.replace(/_/g, " ")} ${measure.readers} (${measure.readerCount} reader${measure.readerCount === 1 ? "" : "s"})`).join(", ")}.` : "",
    readers ? `THE READERS' GATE (approve only when it is reached too): the readers' average must be at least ${readers.target}, with at least ${readers.minVotes} valid vote${readers.minVotes === 1 ? "" : "s"}; ${readers.average === null ? "none voted on this round's version" : `now ${readers.average}${readers.exact !== null && readers.average !== null && readers.average >= readers.target && !readers.reached ? ` (${Math.floor(readers.exact * 100) / 100} exactly)` : ""} (${readers.votes} vote${readers.votes === 1 ? "" : "s"})`}.` : "",
    targeted.length ? `THE TARGETS OF THE CRITERIA (approve only when each is reached too; ${rule}): ${targeted.map((measure) => `${measure.criterion.replace(/_/g, " ")} ${measure.target}${measure.readers !== null && !options.final ? ` (the readers now: ${measure.readers})` : ""}`).join(", ")}.` : "",
  ];
  return parts.filter(Boolean).join("\n");
}
