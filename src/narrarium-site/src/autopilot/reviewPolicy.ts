import { PLATEAU_BREAKS_MAX, REVIEW_MAX_CAMPAIGN_ROUNDS, REVIEW_MAX_ROUNDS, WILDCARD_MAX_VOICES, type AutopilotOptions, type BookRoundMode, type ReviewPolicy, type ReviewPolicyUpdate, type WildcardsPolicy } from "narrarium-engine";

/**
 * The review policy of a run (`options.review`) and the caps of the book (`options.budgetLimit`, `options.budgetTokens`) as the configuration edits them: one form of
 * texts, read as the engine reads them (`normalizeReviewPolicy`, `normalizeOptions`), with what is left blank meaning the default (the director's score and rounds, the
 * readers in the first round only, no cap). Pure.
 */

/** The id of the panel of the limit that stopped a run, on the page of the autopilot: a link from the dock brings it into view. */
export const LIMIT_PANEL_ID = "autopilot-limit";

/** The target the configuration and the review offer: from 5 to 10, by halves (the engine takes any tenth from 1). */
export const TARGET_MIN = 5;
export const TARGET_MAX = 10;
export const TARGET_STEP = 0.5;
/** The guards of the caps: a typo stays a typo (the engine takes the same). */
export const MAX_MONEY_CAP = 1_000_000;
export const MAX_TOKEN_CAP = 1_000_000_000_000;

/** The votes the readers' targets take: from 1 to 10, to a tenth (the engine takes the same). */
export const READER_TARGET_MIN = 1;
export const READER_TARGET_MAX = 10;

/** The fields of the form, as they were typed. Blank: the default (the director's, the first round only, no cap). */
export interface ReviewForm {
  target: string;
  rounds: string;
  readerRounds: string;
  campaignRounds: string;
  money: string;
  tokens: string;
  /** The targets for the readers, typed: their average (blank: none), the vote each reader must reach by its slug (blank or absent: none), and the readers that do not count. */
  readersTarget?: string;
  readerTargets?: Readonly<Record<string, string>>;
  readersExcluded?: readonly string[];
  /** What the review does when every chapter has its targets and the book does not (absent: `off`). */
  bookRound?: BookRoundMode;
  /**
   * The room of the wildcards (`ReviewPolicy.wildcards`): consulted at a plateau of a review of the book; the voices of a consultation (blank: 4), the consultations at a stall
   * (blank: 1) and the money cap of one consultation (blank: none). Off unless its switch is on.
   */
  wildcardsPlateau?: boolean;
  wildcardsVoices?: string;
  wildcardsRounds?: string;
  wildcardsMoney?: string;
  qualityChapter?: ReviewQualityFormTarget;
  qualityBook?: ReviewQualityFormTarget;
}

export interface ReviewQualityFormTarget {
  enabled: boolean;
  directorMinimum: string;
  readersAverage: string;
  readersIndividual: string;
  wildcardsAverage: string;
  wildcardsIndividual: string;
}

/** The fields that are one text each. */
export type ReviewField = "target" | "rounds" | "readerRounds" | "campaignRounds" | "money" | "tokens" | "readersTarget" | "wildcardsVoices" | "wildcardsRounds" | "wildcardsMoney";
/** What is wrong with a field: not a number, out of its range, a target that is not on a half point, or a vote with more than one decimal. */
export type ReviewProblem = "number" | "range" | "step" | "tenth";

export interface ReviewReading {
  /** The policy as the form says it: only what is not left to the default. */
  policy: ReviewPolicy;
  /** The money cap and the token cap: 0 for none. */
  budgetLimit: number;
  budgetTokens: number;
  problems: Partial<Record<ReviewField, ReviewProblem>>;
  /** What is wrong with the target of a reader, by its slug. */
  readerProblems: Record<string, ReviewProblem>;
  valid: boolean;
}

const text = (value: number | undefined): string => (value === undefined || value === 0 ? "" : String(value));

/** The form of what the options say. */
export function reviewFormOf(options: Pick<AutopilotOptions, "review" | "budgetLimit" | "budgetTokens">): ReviewForm {
  const policy = options.review ?? {};
  return {
    target: text(policy.targetScore),
    rounds: text(policy.maxRounds),
    readerRounds: text(policy.readerRounds),
    campaignRounds: text(policy.campaignMaxRounds),
    money: text(options.budgetLimit),
    tokens: text(options.budgetTokens),
    readersTarget: text(policy.readersTarget),
    readerTargets: Object.fromEntries(Object.entries(policy.readerTargets ?? {}).map(([slug, vote]) => [slug, String(vote)])),
    readersExcluded: [...(policy.readersExcluded ?? [])],
    bookRound: policy.bookRound ?? "off",
    wildcardsPlateau: policy.wildcards?.plateau === true,
    wildcardsVoices: text(policy.wildcards?.voices),
    wildcardsRounds: text(policy.wildcards?.rounds),
    wildcardsMoney: text(policy.wildcards?.moneyCap),
    qualityChapter: {
      enabled: Boolean(policy.quality?.chapter && Object.keys(policy.quality.chapter).length),
      directorMinimum: text(policy.quality?.chapter.directorMinimum ?? 9),
      readersAverage: text(policy.quality?.chapter.readers?.averageMinimum ?? 8),
      readersIndividual: text(policy.quality?.chapter.readers?.participantMinimum ?? 8),
      wildcardsAverage: text(policy.quality?.chapter.wildcards?.averageMinimum ?? 8),
      wildcardsIndividual: text(policy.quality?.chapter.wildcards?.participantMinimum ?? 8),
    },
    qualityBook: {
      enabled: Boolean(policy.quality?.book && Object.keys(policy.quality.book).length),
      directorMinimum: text(policy.quality?.book.directorMinimum ?? 9),
      readersAverage: text(policy.quality?.book.readers?.averageMinimum ?? 8),
      readersIndividual: text(policy.quality?.book.readers?.participantMinimum ?? 8),
      wildcardsAverage: text(policy.quality?.book.wildcards?.averageMinimum ?? 8),
      wildcardsIndividual: text(policy.quality?.book.wildcards?.participantMinimum ?? 8),
    },
  };
}

/** A number as a person types it, with a decimal comma too; `null` for a blank field, `NaN` for one that is not a number. */
export function typedNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(/\s+/g, "");
  if (!trimmed) return null;
  const normalized = /^\d{1,3}(\.\d{3})+,\d+$/.test(trimmed) ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed.replace(",", ".");
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/** What the form says, checked as the engine checks it: each value in its range, the target on a half point, the rounds whole. */
export function readReviewForm(form: ReviewForm): ReviewReading {
  const problems: ReviewReading["problems"] = {};
  const read = (field: ReviewField, min: number, max: number, whole: boolean): number | undefined => {
    const value = typedNumber(form[field] ?? "");
    if (value === null) return undefined;
    if (!Number.isFinite(value)) problems[field] = "number";
    else if (value < min || value > max) problems[field] = "range";
    else if (whole && !Number.isInteger(value)) problems[field] = "number";
    else return value;
    return undefined;
  };
  // A vote for the readers: from 1 to 10 and to a tenth.
  const voteProblem = (vote: number): ReviewProblem | null => (!Number.isFinite(vote) ? "number" : vote < READER_TARGET_MIN || vote > READER_TARGET_MAX ? "range" : Math.abs(vote * 10 - Math.round(vote * 10)) > 1e-9 ? "tenth" : null);
  const readVote = (field: ReviewField): number | undefined => {
    const vote = typedNumber(form[field] ?? "");
    if (vote === null) return undefined;
    const problem = voteProblem(vote);
    if (problem) {
      problems[field] = problem;
      return undefined;
    }
    return vote;
  };
  const target = read("target", TARGET_MIN, TARGET_MAX, false);
  if (target !== undefined && Math.abs(target / TARGET_STEP - Math.round(target / TARGET_STEP)) > 1e-9) problems.target = "step";
  const rounds = read("rounds", 1, REVIEW_MAX_ROUNDS, true);
  const readerRounds = read("readerRounds", 1, REVIEW_MAX_ROUNDS, true);
  const campaignRounds = typedNumber(form.campaignRounds) === 0 ? undefined : read("campaignRounds", 1, REVIEW_MAX_CAMPAIGN_ROUNDS, true);
  const money = read("money", 0, MAX_MONEY_CAP, false);
  const tokens = read("tokens", 0, MAX_TOKEN_CAP, true);
  const readersTarget = readVote("readersTarget");
  // The room of the wildcards: its numbers are read only when its switch turns it on (with the switch off there is no room, and nothing to be wrong).
  const room = form.wildcardsPlateau === true;
  const wildcardsVoices = room ? read("wildcardsVoices", 1, WILDCARD_MAX_VOICES, true) : undefined;
  const wildcardsRounds = room ? read("wildcardsRounds", 1, PLATEAU_BREAKS_MAX, true) : undefined;
  const wildcardsMoney = room ? read("wildcardsMoney", 0, MAX_MONEY_CAP, false) : undefined;
  const wildcards: WildcardsPolicy | undefined = room ? {
    plateau: true,
    ...(wildcardsVoices !== undefined ? { voices: wildcardsVoices } : {}),
    ...(wildcardsRounds !== undefined ? { rounds: wildcardsRounds } : {}),
    ...(wildcardsMoney ? { moneyCap: wildcardsMoney } : {}),
  } : undefined;
  const qualityTarget = (value: ReviewQualityFormTarget | undefined) => {
    if (!value?.enabled) return {};
    const vote = (raw: string) => {
      const parsed = typedNumber(raw);
      return parsed !== null && Number.isFinite(parsed) && parsed >= 1 && parsed <= 10 ? parsed : 0;
    };
    return {
      directorMinimum: vote(value.directorMinimum) || 9,
      readers: {
        averageMinimum: vote(value.readersAverage) || 8,
        participantMinimum: vote(value.readersIndividual) || 8,
        requiredCount: "all" as const,
      },
      wildcards: {
        averageMinimum: vote(value.wildcardsAverage) || 8,
        participantMinimum: vote(value.wildcardsIndividual) || 8,
        requiredCount: "all" as const,
      },
    };
  };
  const chapterQuality = qualityTarget(form.qualityChapter);
  const bookQuality = qualityTarget(form.qualityBook);
  const quality = Object.keys(chapterQuality).length || Object.keys(bookQuality).length
    ? { version: 1 as const, chapter: chapterQuality, book: bookQuality }
    : undefined;
  // The target of each reader: a vote from 1 to 10, to a tenth; a blank one is none.
  const readerProblems: ReviewReading["readerProblems"] = {};
  const readerTargets: Record<string, number> = {};
  for (const [slug, raw] of Object.entries(form.readerTargets ?? {})) {
    const vote = typedNumber(raw);
    if (vote === null) continue;
    const problem = voteProblem(vote);
    if (problem) readerProblems[slug] = problem;
    else readerTargets[slug] = vote;
  }
  const excluded = [...new Set(form.readersExcluded ?? [])];
  const policy: ReviewPolicy = {
    ...(target !== undefined && !problems.target ? { targetScore: target } : {}),
    ...(rounds !== undefined ? { maxRounds: rounds } : {}),
    ...(readerRounds !== undefined ? { readerRounds } : {}),
    ...(campaignRounds !== undefined ? { campaignMaxRounds: campaignRounds } : {}),
    ...(readersTarget !== undefined ? { readersTarget } : {}),
    ...(Object.keys(readerTargets).length ? { readerTargets } : {}),
    ...(excluded.length ? { readersExcluded: excluded } : {}),
    ...(form.bookRound === "apply" || form.bookRound === "ask" ? { bookRound: form.bookRound } : {}),
    ...(wildcards ? { wildcards } : {}),
    ...(quality ? { quality } : {}),
  };
  return { policy, budgetLimit: money ?? 0, budgetTokens: tokens ?? 0, problems, readerProblems, valid: Object.keys(problems).length === 0 && Object.keys(readerProblems).length === 0 };
}

/**
 * The change of the policy to send: every field of the director's policy, with `null` for the ones left to the default (so that a value the book had is taken back); the targets
 * for the readers, the book-level round, the room of the wildcards and the quality targets only when there is one, or the book had one to take back.
 */
export function policyUpdate(policy: ReviewPolicy, previous?: ReviewPolicy): ReviewPolicyUpdate {
  const had = (key: "readersTarget" | "readerTargets" | "readersExcluded") => previous?.[key] !== undefined;
  return {
    targetScore: policy.targetScore ?? null,
    maxRounds: policy.maxRounds ?? null,
    readerRounds: policy.readerRounds ?? null,
    campaignMaxRounds: policy.campaignMaxRounds ?? null,
    ...(policy.readersTarget !== undefined || had("readersTarget") ? { readersTarget: policy.readersTarget ?? null } : {}),
    ...(policy.readerTargets || had("readerTargets") ? { readerTargets: policy.readerTargets ?? null } : {}),
    ...(policy.readersExcluded || had("readersExcluded") ? { readersExcluded: policy.readersExcluded ?? null } : {}),
    ...(policy.bookRound !== undefined || previous?.bookRound !== undefined ? { bookRound: policy.bookRound ?? null } : {}),
    // The room of the wildcards is given whole.
    ...(policy.wildcards !== undefined || previous?.wildcards !== undefined ? { wildcards: policy.wildcards ?? null } : {}),
    ...(policy.quality !== undefined || previous?.quality !== undefined ? {
      quality: policy.quality
        ? {
          version: 1,
          chapter: Object.keys(policy.quality.chapter).length ? policy.quality.chapter : null,
          book: Object.keys(policy.quality.book).length ? policy.quality.book : null,
        }
        : null,
    } : {}),
  };
}

/** The room of a policy as one text, to compare: its switch and its numbers in a fixed order. */
function roomKey(policy: ReviewPolicy | undefined): string {
  const room = policy?.wildcards;
  return room ? JSON.stringify([room.plateau === true, room.voices ?? null, room.rounds ?? null, room.moneyCap ?? null]) : "";
}

/** Whether a policy gives a value to one of the targets for the readers. */
export function hasReaderTargets(policy: ReviewPolicy | undefined): boolean {
  return policy?.readersTarget !== undefined || Object.keys(policy?.readerTargets ?? {}).length > 0 || (policy?.readersExcluded?.length ?? 0) > 0;
}

/** Whether two policies say the same: nothing and an empty policy are the same. */
export function samePolicy(left: ReviewPolicy | undefined, right: ReviewPolicy | undefined): boolean {
  const keys: Array<"targetScore" | "maxRounds" | "readerRounds" | "campaignMaxRounds" | "readersTarget"> = ["targetScore", "maxRounds", "readerRounds", "campaignMaxRounds", "readersTarget"];
  const targets = (policy: ReviewPolicy | undefined) => JSON.stringify(Object.entries(policy?.readerTargets ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const excluded = (policy: ReviewPolicy | undefined) => JSON.stringify([...(policy?.readersExcluded ?? [])].sort());
  return keys.every((key) => (left?.[key] ?? undefined) === (right?.[key] ?? undefined)) && targets(left) === targets(right) && excluded(left) === excluded(right) && (left?.bookRound ?? undefined) === (right?.bookRound ?? undefined) && roomKey(left) === roomKey(right) && JSON.stringify(left?.quality ?? null) === JSON.stringify(right?.quality ?? null);
}
