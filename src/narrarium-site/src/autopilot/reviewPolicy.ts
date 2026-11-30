import { PLATEAU_BREAKS_MAX, REVIEW_MAX_CAMPAIGN_ROUNDS, REVIEW_MAX_ROUNDS, WILDCARD_MAX_VOICES, serverSupportsPlanningGates, serverSupportsReviewBook, serverSupportsReviewBookRound, serverSupportsReviewPolicy, serverSupportsReviewTargets, serverSupportsDesignWildcards, serverSupportsWildcards, type AutopilotOptions, type BookRoundMode, type ReviewPolicy, type ReviewPolicyUpdate, type ServerInfo, type WildcardsPolicy } from "narrarium-engine";

/**
 * The review policy of a run (`options.review`) and the caps of the book (`options.budgetLimit`, `options.budgetTokens`) as the configuration edits them: one form of
 * texts, read as the engine reads them (`normalizeReviewPolicy`, `normalizeOptions`), with what is left blank meaning the default (the director's score and rounds, the
 * readers in the first round only, no cap). Pure, but for the personal server's features.
 */

/** The release of the personal server that knows the review policy of a run and reviews a finished book again (`autopilot-review-policy`, `autopilot-review-book`). */
export const REVIEW_SERVER_VERSION = "0.1.19";

/** Whether the personal server takes the review policy of a run. An older one drops `options.review`, and the engine's client refuses to send it there. */
export function serverHasReviewPolicy(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsReviewPolicy(info);
}

export function serverHasPlanningGates(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsPlanningGates(info);
}

/** The release of the personal server that knows the targets for the readers (`autopilot-review-targets`): the readers' average, each reader, the readers that do not count. */
export const REVIEW_TARGETS_SERVER_VERSION = "0.1.21";

/** Whether the personal server takes the targets for the readers. An older one drops them without a word, and the engine's client refuses to send them there. */
export function serverHasReviewTargets(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsReviewTargets(info);
}

/** The release of the personal server that knows the book-level round of a review (`autopilot-review-book-round`): the director's corrections of the whole book. */
export const REVIEW_BOOK_ROUND_SERVER_VERSION = "0.1.23";

/** Whether the personal server takes the book-level round. An older one drops it without a word, and the engine's client refuses to send it there. */
export function serverHasReviewBookRound(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsReviewBookRound(info);
}

/** The release of the personal server that consults the room of the wildcards in the autopilot (`autopilot-wildcards`): before the review of a design, and at a plateau. */
export const WILDCARDS_SERVER_VERSION = "0.1.27";

/** Whether the personal server consults the room of the wildcards. An older one drops `review.wildcards` without a word, and the engine's client refuses to send it there. */
export function serverHasWildcards(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsWildcards(info);
}

/**
 * The release of the personal server that consults the room at the other points of a design (`autopilot-wildcards-design`): before the pitches, at a stall of the reviews of a
 * design, before a review on request and before «Review and complete».
 */
export const WILDCARDS_DESIGN_SERVER_VERSION = "0.1.35";

/** Whether the personal server consults the room at the other points of a design. An older one drops those switches without a word, and the engine's client refuses to send them. */
export function serverHasDesignWildcards(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsDesignWildcards(info);
}

/** The switches of the room at the other points of a design (`WildcardsPolicy`): what a server without `autopilot-wildcards-design` is never sent. */
export const DESIGN_ROOM_SWITCHES = ["pitches", "designPlateau", "review", "complete"] as const;

/** Whether the personal server reviews a finished book again. An older one answers 404 to `POST …/autopilot/review`. */
export function serverHasReviewBook(info: Pick<ServerInfo, "features"> | null | undefined): boolean {
  return serverSupportsReviewBook(info);
}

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
   * The room of the wildcards (`ReviewPolicy.wildcards`): consulted before the review of a design, at a plateau of a review of the book, before the pitches, at a stall of the reviews
   * of a design, before a review on request and before «Review and complete»; the voices of a consultation (blank: 4), the consultations at a stall (blank: 1) and the money cap of
   * one consultation (blank: none). Off unless a switch is on.
   */
  wildcardsDesign?: boolean;
  wildcardsPlateau?: boolean;
  wildcardsPitches?: boolean;
  wildcardsDesignPlateau?: boolean;
  wildcardsReview?: boolean;
  wildcardsComplete?: boolean;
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
    wildcardsDesign: policy.wildcards?.design === true,
    wildcardsPlateau: policy.wildcards?.plateau === true,
    wildcardsPitches: policy.wildcards?.pitches === true,
    wildcardsDesignPlateau: policy.wildcards?.designPlateau === true,
    wildcardsReview: policy.wildcards?.review === true,
    wildcardsComplete: policy.wildcards?.complete === true,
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
  // The room of the wildcards: its numbers are read only when a switch turns it on (with every switch off there is no room, and nothing to be wrong).
  const switches = { design: form.wildcardsDesign, plateau: form.wildcardsPlateau, pitches: form.wildcardsPitches, designPlateau: form.wildcardsDesignPlateau, review: form.wildcardsReview, complete: form.wildcardsComplete };
  const room = Object.values(switches).some((on) => on === true);
  const stalls = form.wildcardsPlateau === true || form.wildcardsDesignPlateau === true;
  const wildcardsVoices = room ? read("wildcardsVoices", 1, WILDCARD_MAX_VOICES, true) : undefined;
  const wildcardsRounds = room && stalls ? read("wildcardsRounds", 1, PLATEAU_BREAKS_MAX, true) : undefined;
  const wildcardsMoney = room ? read("wildcardsMoney", 0, MAX_MONEY_CAP, false) : undefined;
  const wildcards: WildcardsPolicy | undefined = room ? {
    ...Object.fromEntries(Object.entries(switches).filter(([, on]) => on === true).map(([key]) => [key, true])),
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
 * for the readers only when there is one, or the book had one to take back (a server that predates them is never sent a field it has nothing of).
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
    // The book-level round only when there is one, or the book had one to take back (a server that predates it is never sent a field it has nothing of).
    ...(policy.bookRound !== undefined || previous?.bookRound !== undefined ? { bookRound: policy.bookRound ?? null } : {}),
    // The room of the wildcards, given whole, only when there is one or the book had one to take back.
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

/** The policy without the room of the wildcards: what a server that predates it is sent (and what it is compared with). */
export function policyWithoutWildcards(policy: ReviewPolicy | undefined): ReviewPolicy | undefined {
  if (!policy) return policy;
  const { wildcards: _room, ...rest } = policy;
  return rest;
}

/** The switches of the room (`WildcardsPolicy`). */
export type RoomSwitch = "design" | "plateau" | (typeof DESIGN_ROOM_SWITCHES)[number];

/**
 * The room a dialog sends with a start (`ReviewPolicy.wildcards`, given whole): the book's, with the switches the dialog shows as it says them (one turned off is `false`, which the
 * engine reads as off). `undefined`: the dialog changed nothing of it, and nothing is sent; `null`: no switch is left on, and the room is taken back. A server that predates the room
 * at the other points of a design (`designUnsupported`) is never sent those switches.
 */
export function roomChangeOf(before: WildcardsPolicy | undefined, wanted: Partial<Record<RoomSwitch, boolean>>, designUnsupported = false): WildcardsPolicy | null | undefined {
  const keys = (Object.keys(wanted) as RoomSwitch[]).filter((key) => Boolean(before?.[key]) !== Boolean(wanted[key]));
  if (!keys.length) return undefined;
  const next: WildcardsPolicy = { ...before };
  for (const key of keys) next[key] = wanted[key] === true;
  if (designUnsupported) for (const key of DESIGN_ROOM_SWITCHES) delete next[key];
  return (["design", "plateau", ...DESIGN_ROOM_SWITCHES] as const).some((key) => next[key] === true) ? next : null;
}

/** The policy without the room at the other points of a design (`DESIGN_ROOM_SWITCHES`): what a server that predates them is sent (and what it is compared with). */
export function policyWithoutDesignWildcards(policy: ReviewPolicy | undefined): ReviewPolicy | undefined {
  if (!policy?.wildcards) return policy;
  const room: WildcardsPolicy = { ...policy.wildcards };
  for (const key of DESIGN_ROOM_SWITCHES) delete room[key];
  const { wildcards: _room, ...rest } = policy;
  return Object.keys(room).length ? { ...rest, wildcards: room } : rest;
}

/** The room of a policy as one text, to compare: its switches and numbers in a fixed order. */
function roomKey(policy: ReviewPolicy | undefined): string {
  const room = policy?.wildcards;
  return room ? JSON.stringify([room.design === true, room.plateau === true, ...DESIGN_ROOM_SWITCHES.map((key) => room[key] === true), room.voices ?? null, room.rounds ?? null, room.moneyCap ?? null]) : "";
}

/** The policy without the book-level round: what a server that predates it is sent (and what it is compared with). */
export function policyWithoutBookRound(policy: ReviewPolicy | undefined): ReviewPolicy | undefined {
  if (!policy) return policy;
  const { bookRound: _mode, ...rest } = policy;
  return rest;
}

/** The policy without the targets for the readers: what a server that predates them is sent (and what it is compared with). */
export function policyWithoutReaderTargets(policy: ReviewPolicy | undefined): ReviewPolicy | undefined {
  if (!policy) return policy;
  const { readersTarget: _target, readerTargets: _each, readersExcluded: _left, ...rest } = policy;
  return rest;
}

export function policyWithoutQuality(policy: ReviewPolicy | undefined): ReviewPolicy | undefined {
  if (!policy) return policy;
  const { quality: _quality, ...rest } = policy;
  return rest;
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
