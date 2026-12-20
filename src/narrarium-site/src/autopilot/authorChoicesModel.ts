import { AUTHOR_CHOICE_STAGES, type AuthorChoiceMode, type AuthorChoiceQuestion, type AuthorChoiceSet, type AuthorChoiceStage, type AuthorChoicesAnswer, type AuthorChoicesOptions, type AutopilotOptions } from "narrarium-engine";

/** The stage the author's choices are set for, in the order the setting lists them. */
export const CHOICE_STAGES: readonly AuthorChoiceStage[] = AUTHOR_CHOICE_STAGES;

/** The modes the setting offers for a stage: planning has no «chapter» as such, its «chapter» is the approval of the plan (the engine's mode is the same). */
export const CHOICE_MODES: readonly AuthorChoiceMode[] = ["off", "chapter", "loop"];

/** What the author set for each stage: «off» for a stage not set (the engine drops the option when every stage is off). */
export function choiceModes(options: Pick<AutopilotOptions, "authorChoices"> | null | undefined): AuthorChoicesOptions {
  const set = options?.authorChoices;
  return { planning: set?.planning ?? "off", scripting: set?.scripting ?? "off", writing: set?.writing ?? "off" };
}

/** The own answer longest the engine keeps (it cuts the rest). */
export const CHOICE_FREE_TEXT_MAX = 1200;

/** The own-answer sentinel of a draft: the option the author picked for a question, or the free field. */
export const OWN_ANSWER = "own";

export interface ChoiceDraftEntry {
  /** An option id (`o1`…) or `OWN_ANSWER`. */
  pick: string;
  text: string;
}

export type ChoiceDraft = Record<string, ChoiceDraftEntry>;

/** The draft of a set: the recommended option of every question preselected (it is always the first). */
export function initialDraft(set: AuthorChoiceSet): ChoiceDraft {
  return Object.fromEntries(set.questions.map((question) => [question.id, { pick: question.options[0]?.id ?? OWN_ANSWER, text: "" }]));
}

/** The questions whose own answer was picked and is empty: the answer cannot be sent while there are any. */
export function invalidQuestions(set: AuthorChoiceSet, draft: ChoiceDraft): string[] {
  return set.questions.filter((question) => draft[question.id]?.pick === OWN_ANSWER && !draft[question.id]?.text.trim()).map((question) => question.id);
}

/** The answer the draft says: an option by id, or the free text (which wins). A question left on its recommended option is answered with it, as the engine would on its own. */
export function answerOf(set: AuthorChoiceSet, draft: ChoiceDraft): AuthorChoicesAnswer {
  return {
    setId: set.id,
    answers: set.questions.map((question) => {
      const entry = draft[question.id];
      if (entry?.pick === OWN_ANSWER) return { questionId: question.id, text: entry.text.trim().slice(0, CHOICE_FREE_TEXT_MAX) };
      return { questionId: question.id, optionId: entry?.pick ?? question.options[0]?.id };
    }),
  };
}

/** The answer that takes the recommended option of every question. */
export function acceptAllAnswer(set: AuthorChoiceSet): AuthorChoicesAnswer {
  return { setId: set.id, answers: set.questions.map((question: AuthorChoiceQuestion) => ({ questionId: question.id, optionId: question.options[0]?.id })) };
}

/** Whether the server refused the answer because the set is gone (`409 choices_closed`) or the engine said it is no longer open. */
export function isChoicesClosed(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "choices_closed") return true;
  const message = error instanceof Error ? error.message : "";
  return /no longer open/i.test(message);
}
