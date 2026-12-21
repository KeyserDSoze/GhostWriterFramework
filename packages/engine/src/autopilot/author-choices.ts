import { isEditorialRunId } from "../editorial/run-store.js";
import type { SquadFamily } from "../squads/stages.js";
import { asArray, asInteger, asOneOf, asRecord, asString } from "../util/json.js";
import { clipText, isItalian } from "../util/text.js";
import {
  AUTHOR_CHOICE_HISTORY_MAX,
  AUTHOR_CHOICE_INSTRUCTIONS_MAX,
  AUTHOR_CHOICE_MAX_OPTIONS,
  AUTHOR_CHOICE_MAX_QUESTIONS,
  AUTHOR_CHOICE_STAGES,
  type AuthorChoiceAnswer,
  type AuthorChoiceEffect,
  type AuthorChoiceKind,
  type AuthorChoiceMode,
  type AuthorChoiceOption,
  type AuthorChoiceQuestion,
  type AuthorChoiceRecord,
  type AuthorChoiceSet,
  type AuthorChoiceStage,
  type AutopilotState,
} from "./types.js";

/** How much of each text of a question the state keeps. */
export const AUTHOR_CHOICE_QUESTION_CHARACTERS = 400;
export const AUTHOR_CHOICE_CONTEXT_CHARACTERS = 900;
export const AUTHOR_CHOICE_UNIT_CHARACTERS = 200;
export const AUTHOR_CHOICE_LABEL_CHARACTERS = 300;
export const AUTHOR_CHOICE_RATIONALE_CHARACTERS = 400;
/** The free text of an answer. */
export const AUTHOR_CHOICE_TEXT_CHARACTERS = 1200;
/** The checkpoints the state remembers having handled. */
export const AUTHOR_CHOICE_DONE_MAX = 300;

/** The mode of a stage in the options of a run (`off` when the options say nothing). */
export function authorChoiceMode(state: Pick<AutopilotState, "options">, stage: AuthorChoiceStage): AuthorChoiceMode {
  return state.options.authorChoices?.[stage] ?? "off";
}

export interface ChoiceCheckpoint {
  stage: AuthorChoiceStage;
  trigger: "loop" | "chapter";
  key: string;
  runId: string;
  round?: number;
}

/** The name of a checkpoint: `stage:trigger:run:round` (the round is empty for the checkpoint of the end of the loops of a unit, which is asked once whatever round it ends in). */
export function choiceCheckpointKey(stage: AuthorChoiceStage, trigger: "loop" | "chapter", runId: string, round?: number): string {
  return `${stage}:${trigger}:${runId}:${round ?? ""}`;
}

/** A checkpoint read back from its key, or `null` for what is not one. */
export function parseChoiceCheckpoint(key: string | undefined): ChoiceCheckpoint | null {
  const parts = (key ?? "").split(":");
  if (parts.length !== 4) return null;
  const [stage, trigger, runId, round] = parts as [string, string, string, string];
  if (!(AUTHOR_CHOICE_STAGES as readonly string[]).includes(stage) || (trigger !== "loop" && trigger !== "chapter") || !isEditorialRunId(runId)) return null;
  const roundNumber = round ? Number(round) : undefined;
  if (roundNumber !== undefined && !Number.isSafeInteger(roundNumber)) return null;
  return { stage: stage as AuthorChoiceStage, trigger, key: key ?? "", runId, ...(roundNumber !== undefined ? { round: roundNumber } : {}) };
}

export function choiceHandled(state: Pick<AutopilotState, "authorChoiceDone">, key: string): boolean {
  return Boolean(state.authorChoiceDone?.includes(key));
}

/** A checkpoint is recorded as handled (asked, skipped or answered): the newest are kept. */
export function markChoiceHandled(state: AutopilotState, key: string): void {
  if (choiceHandled(state, key)) return;
  state.authorChoiceDone = [...(state.authorChoiceDone ?? []), key].slice(-AUTHOR_CHOICE_DONE_MAX);
}

/** The stage of the options a family of the pilot belongs to: the design is the `planning` of the options. */
export function choiceStageOfFamily(family: SquadFamily): AuthorChoiceStage {
  return family === "design" ? "planning" : family;
}

/** The key that says a run was given the one extra round an answer at the limit of its rounds may ask for. */
export function choiceExtensionKey(runId: string): string {
  return `extended:${runId}`;
}

/** The stop codes of an editorial run whose loops are over and whose result is about to be applied (the others are failures, budget stops and stops for the author). */
export const CHOICE_END_CODES: ReadonlySet<string> = new Set(["approved", "converged", "rounds", "criteria", "readers"]);

export interface ChoiceMoment {
  /** The last round the Director has a verdict for. */
  round: number;
  /** The round the run is about to start (`next-round`), or the end of its loops (`end`). */
  at: "next-round" | "end";
  rounds: number;
  /** A run with a materializer: an answer can make one more version. */
  makes: boolean;
}

/**
 * The checkpoint a run is at, if any and not handled yet. `loop`: after the Director's verdict of a round, when the next round starts or, when the verdict ends the loops, before the
 * result is applied (once per round). `chapter`: only when the loops are over (once per run, whatever round they end in). A run that makes no version is never asked: its answer
 * could not be put in one. A run whose extra round is spent is not asked at its end again.
 */
export function pilotCheckpoint(state: AutopilotState, stage: AuthorChoiceStage, runId: string, moment: ChoiceMoment): ChoiceCheckpoint | null {
  const mode = authorChoiceMode(state, stage);
  if (mode === "off" || !moment.makes || moment.round < 1) return null;
  if (moment.at === "next-round" && mode !== "loop") return null;
  if (moment.at === "end" && moment.round >= moment.rounds && choiceHandled(state, choiceExtensionKey(runId))) return null;
  const trigger = mode === "loop" ? "loop" : "chapter";
  const key = choiceCheckpointKey(stage, trigger, runId, trigger === "loop" ? moment.round : undefined);
  return choiceHandled(state, key) ? null : { stage, trigger, key, runId, round: moment.round };
}

// ─── The questions: the reply of the director, and the state ─────────────────

const KINDS: readonly AuthorChoiceKind[] = ["recommended", "valid", "bold"];

const oneLine = (value: unknown, max: number): string => clipText(asString(value).replace(/\s+/g, " "), max);

/** One option as a reply or a file says it; `null` for one with no label. */
function readOption(value: unknown, index: number): AuthorChoiceOption | null {
  const source = asRecord(value);
  const label = oneLine(source.label, AUTHOR_CHOICE_LABEL_CHARACTERS);
  if (!label) return null;
  const rationale = oneLine(source.rationale, AUTHOR_CHOICE_RATIONALE_CHARACTERS);
  return { id: asString(source.id) || `o${index + 1}`, label, kind: asOneOf(source.kind, KINDS, "valid"), ...(rationale ? { rationale } : {}) };
}

/**
 * The options of a question made valid: exactly one `recommended` (the first one the reply marked; the first option when it marked none; the others become `valid`), the recommended
 * first, the same label never twice, at most `AUTHOR_CHOICE_MAX_OPTIONS` (a bold one is kept when the cap drops others). `null` when fewer than three are left (one recommended and
 * at least two more).
 */
export function repairChoiceOptions(raw: unknown): AuthorChoiceOption[] | null {
  const seen = new Set<string>();
  const options = asArray(raw).map(readOption).filter((option): option is AuthorChoiceOption => {
    if (!option) return false;
    const label = option.label.toLowerCase();
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
  if (options.length < 3) return null;
  const at = Math.max(0, options.findIndex((option) => option.kind === "recommended"));
  const recommended: AuthorChoiceOption = { ...options[at], kind: "recommended" };
  let others = options.filter((_, index) => index !== at).map((option): AuthorChoiceOption => (option.kind === "recommended" ? { ...option, kind: "valid" } : option));
  const room = AUTHOR_CHOICE_MAX_OPTIONS - 1;
  if (others.length > room) {
    const firstBold = others.find((option) => option.kind === "bold");
    const kept = others.slice(0, room);
    if (firstBold && !kept.includes(firstBold)) kept[room - 1] = firstBold;
    others = kept;
  }
  return [recommended, ...others].map((option, index) => ({ ...option, id: `o${index + 1}` }));
}

/**
 * The questions of the director's reply, validated and repaired: at most `AUTHOR_CHOICE_MAX_QUESTIONS`; a question with no text, or with fewer than three options, is dropped. `valid`
 * is false for a reply that lists questions and none is usable (a malformed reply, tried again); an empty list is a reply that has nothing to ask (no stop).
 */
export function readAuthorChoiceQuestions(raw: unknown): { questions: AuthorChoiceQuestion[]; dropped: number; valid: boolean } {
  const list = asArray(raw);
  const questions: AuthorChoiceQuestion[] = [];
  let dropped = 0;
  for (const entry of list) {
    const source = asRecord(entry);
    const question = oneLine(source.question, AUTHOR_CHOICE_QUESTION_CHARACTERS);
    const options = repairChoiceOptions(source.options);
    if (!question || !options || questions.length >= AUTHOR_CHOICE_MAX_QUESTIONS || questions.some((other) => other.question.toLowerCase() === question.toLowerCase())) {
      dropped += 1;
      continue;
    }
    questions.push({ id: `q${questions.length + 1}`, question, context: oneLine(source.context, AUTHOR_CHOICE_CONTEXT_CHARACTERS), options });
  }
  return { questions, dropped, valid: list.length === 0 || questions.length > 0 };
}

/** A set as the state file has it; `null` for what is not a usable one (no id, no checkpoint, no valid question). */
export function normalizeAuthorChoiceSet(value: unknown): AuthorChoiceSet | null {
  if (!value || typeof value !== "object") return null;
  const source = asRecord(value);
  const checkpoint = parseChoiceCheckpoint(asString(source.checkpoint));
  const id = asString(source.id);
  if (!checkpoint || !id) return null;
  const unit = oneLine(source.unit, AUTHOR_CHOICE_UNIT_CHARACTERS);
  const chapterNumber = asInteger(source.chapterNumber, 0, 0, 1_000_000);
  const round = asInteger(source.round, 0, 0, 1_000_000);
  const questions: AuthorChoiceQuestion[] = [];
  for (const entry of asArray(source.questions).slice(0, AUTHOR_CHOICE_MAX_QUESTIONS)) {
    const record = asRecord(entry);
    const options = asArray(record.options).map(readOption).filter((option): option is AuthorChoiceOption => Boolean(option)).slice(0, AUTHOR_CHOICE_MAX_OPTIONS);
    const question = oneLine(record.question, AUTHOR_CHOICE_QUESTION_CHARACTERS);
    const questionId = asString(record.id);
    if (!question || !questionId || options.filter((option) => option.kind === "recommended").length !== 1 || options.length < 2) continue;
    questions.push({ id: questionId, question, context: oneLine(record.context, AUTHOR_CHOICE_CONTEXT_CHARACTERS), options });
  }
  if (!questions.length) return null;
  return {
    id,
    stage: checkpoint.stage,
    trigger: checkpoint.trigger,
    checkpoint: checkpoint.key,
    runId: checkpoint.runId,
    ...(unit ? { unit } : {}),
    ...(chapterNumber ? { chapterNumber } : {}),
    ...(round ? { round } : {}),
    questions,
    askedAt: asString(source.askedAt) || new Date(0).toISOString(),
  };
}

/** What an answer asks of a run, as the state file has it (`null` for what is not one). */
export function normalizeAuthorChoiceEffect(value: unknown): AuthorChoiceEffect | null {
  const source = asRecord(value);
  const checkpoint = parseChoiceCheckpoint(asString(source.checkpoint));
  const instructions = asArray(source.instructions).map((line) => clipText(asString(line), AUTHOR_CHOICE_TEXT_CHARACTERS)).filter(Boolean).slice(0, AUTHOR_CHOICE_INSTRUCTIONS_MAX);
  const round = asInteger(source.round, 0, 0, 1_000_000);
  if (!checkpoint || !instructions.length || !round) return null;
  return { runId: checkpoint.runId, round, trigger: checkpoint.trigger, checkpoint: checkpoint.key, instructions };
}

/** The sets answered, as the state file has them. */
export function normalizeAuthorChoiceHistory(value: unknown): AuthorChoiceRecord[] | undefined {
  const records = asArray(value).map((entry): AuthorChoiceRecord | null => {
    const source = asRecord(entry);
    const stage = asOneOf(source.stage, AUTHOR_CHOICE_STAGES, "planning");
    const setId = asString(source.setId);
    if (!setId) return null;
    const chapterNumber = asInteger(source.chapterNumber, 0, 0, 1_000_000);
    const round = asInteger(source.round, 0, 0, 1_000_000);
    const answers = asArray(source.answers).map(asRecord).map((answer) => {
      const chosen = clipText(asString(answer.chosen), AUTHOR_CHOICE_TEXT_CHARACTERS);
      const optionId = asString(answer.optionId);
      return chosen && asString(answer.questionId)
        ? { questionId: asString(answer.questionId), question: clipText(asString(answer.question), AUTHOR_CHOICE_QUESTION_CHARACTERS), chosen, ...(optionId ? { optionId } : {}), kind: asOneOf(answer.kind, [...KINDS, "free"] as const, "recommended"), applied: answer.applied === true }
        : null;
    }).filter((answer): answer is NonNullable<typeof answer> => Boolean(answer));
    return {
      setId,
      stage,
      trigger: source.trigger === "loop" ? "loop" : "chapter",
      ...(asString(source.runId) ? { runId: asString(source.runId) } : {}),
      ...(oneLine(source.unit, AUTHOR_CHOICE_UNIT_CHARACTERS) ? { unit: oneLine(source.unit, AUTHOR_CHOICE_UNIT_CHARACTERS) } : {}),
      ...(chapterNumber ? { chapterNumber } : {}),
      ...(round ? { round } : {}),
      answeredAt: asString(source.answeredAt) || new Date(0).toISOString(),
      answers,
    };
  }).filter((record): record is AuthorChoiceRecord => Boolean(record)).slice(-AUTHOR_CHOICE_HISTORY_MAX);
  return records.length ? records : undefined;
}

/** What one answer says against its question: the option or the free text (which wins), and whether it deviates from the recommended one. No answer, or an unknown option, accepts the recommended. */
export function readChoiceAnswer(question: AuthorChoiceQuestion, answer: AuthorChoiceAnswer | undefined): { chosen: string; optionId?: string; kind: AuthorChoiceKind | "free"; deviation: boolean } {
  const recommended = question.options.find((option) => option.kind === "recommended") ?? question.options[0];
  const text = typeof answer?.text === "string" ? clipText(answer.text.trim(), AUTHOR_CHOICE_TEXT_CHARACTERS) : "";
  if (text) return { chosen: text, kind: "free", deviation: true };
  const option = typeof answer?.optionId === "string" ? question.options.find((entry) => entry.id === answer.optionId) : undefined;
  const picked = option ?? recommended;
  return { chosen: picked.label, optionId: picked.id, kind: picked.kind, deviation: picked.kind !== "recommended" };
}

/** The instruction a choice that is not the recommended one hands to the next steps. */
export function choiceInstruction(question: string, chosen: string): string {
  return `Author's choice for «${clipText(question, 200)}»: ${chosen}. Follow it.`;
}

// ─── The words of the engine ─────────────────────────────────────────────────

/** What the run says while it waits for the choices. */
export function authorChoicesMessage(language: string, set: Pick<AuthorChoiceSet, "stage" | "unit" | "chapterNumber" | "questions">): string {
  const count = set.questions.length;
  const unit = set.unit || (set.chapterNumber !== undefined ? `${isItalian(language) ? "capitolo" : "chapter"} ${set.chapterNumber}` : "");
  if (isItalian(language)) return `Il direttore ha ${count === 1 ? "una scelta" : `${count} scelte`} per te${unit ? ` su ${unit}` : ""}: rispondi per continuare.`;
  return `The director has ${count === 1 ? "a choice" : `${count} choices`} for you${unit ? ` about ${unit}` : ""}: answer to continue.`;
}
