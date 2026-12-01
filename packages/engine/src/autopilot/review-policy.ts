import type { DirectorProfile } from "../profiles/director.js";
import { WILDCARD_DEFAULT_VOICES, WILDCARD_MAX_VOICES } from "../profiles/wildcards.js";
import { clampNumber, numericValue } from "../profiles/read.js";
import { PLATEAU_BREAKS_MAX, REVIEW_MAX_CAMPAIGN_ROUNDS, REVIEW_MAX_READER_ENTRIES, REVIEW_MAX_ROUNDS, type AutopilotState, type BookRoundMode, type ReviewParticipantQuality, type ReviewPolicy, type ReviewQualityPolicy, type ReviewQualityTarget, type ReviewRequiredCount, type ReviewWildcardQuality, type WildcardsPolicy } from "./types.js";

/**
 * How the chapters and the book are reviewed (`ReviewPolicy`): the vote they must reach, the rounds of review of a chapter, the rounds the simulated readers
 * read in, the rounds a review of the book makes before it waits for the author. The director's profile gives the defaults (its approval score, its rounds);
 * the run's options (`options.review`) say otherwise for a run, and a review of the book launched later (`state.campaign.review`) for itself. One place says
 * which wins, for the planner and the tasks alike. Pure.
 */

/** A reader as the policy names it: its slug, a short text without control characters; anything else is no reader. */
function readerSlug(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const slug = value.trim();
  return slug && slug.length <= 120 && !/[\u0000-\u001f\u007f]/.test(slug) ? slug : undefined;
}

/**
 * The target of each reader as the options keep it (the slugs that are readers, each vote from 1 to 10 to a tenth, at most `REVIEW_MAX_READER_ENTRIES`): a vote that is not a
 * number leaves the reader without a target. Given whole, it replaces what there was; a value that is not a mapping leaves what there was.
 */
function readerTargetsOf(value: unknown, base: ReviewPolicy["readerTargets"]): ReviewPolicy["readerTargets"] {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const targets: Record<string, number> = {};
  for (const [name, vote] of Object.entries(value as Record<string, unknown>)) {
    const slug = readerSlug(name);
    const read = numericValue(vote);
    if (slug && read !== undefined && Object.keys(targets).length < REVIEW_MAX_READER_ENTRIES) targets[slug] = clampNumber(read, 1, 10, 1);
  }
  return Object.keys(targets).length ? targets : undefined;
}

/** The readers that do not count as the options keep them (each once, at most `REVIEW_MAX_READER_ENTRIES`); a value that is not a list leaves what there was. */
function readersExcludedOf(value: unknown, base: ReviewPolicy["readersExcluded"]): ReviewPolicy["readersExcluded"] {
  if (value === null) return undefined;
  if (!Array.isArray(value)) return base;
  const slugs = [...new Set(value.map(readerSlug).filter((slug): slug is string => slug !== undefined))].slice(0, REVIEW_MAX_READER_ENTRIES);
  return slugs.length ? slugs : undefined;
}

function minimumsOf(value: unknown, base: Record<string, number> | undefined): Record<string, number> | undefined {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const minimums: Record<string, number> = {};
  for (const [name, vote] of Object.entries(value as Record<string, unknown>)) {
    const slug = readerSlug(name);
    const read = numericValue(vote);
    if (slug && read !== undefined && Object.keys(minimums).length < REVIEW_MAX_READER_ENTRIES) minimums[slug] = clampNumber(read, 1, 10, 1);
  }
  return Object.keys(minimums).length ? minimums : undefined;
}

function requiredCountOf(value: unknown, base: ReviewRequiredCount | undefined): ReviewRequiredCount | undefined {
  if (value === null) return undefined;
  if (value === "all") return "all";
  const count = numericValue(value);
  if (count !== undefined) return clampNumber(count, 0, REVIEW_MAX_READER_ENTRIES, 0);
  return base;
}

function participantQualityOf(value: unknown, base?: ReviewParticipantQuality): ReviewParticipantQuality | undefined {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const source = value as Record<string, unknown>;
  const number = (key: "averageMinimum" | "participantMinimum"): number | undefined => {
    if (source[key] === null) return undefined;
    const read = numericValue(source[key]);
    return read !== undefined ? clampNumber(read, 1, 10, 1) : base?.[key];
  };
  const participantMinimums = minimumsOf(source.participantMinimums, base?.participantMinimums);
  const requiredParticipants = readersExcludedOf(source.requiredParticipants, base?.requiredParticipants);
  const requiredCount = requiredCountOf(source.requiredCount, base?.requiredCount);
  const policy: ReviewParticipantQuality = {};
  const averageMinimum = number("averageMinimum");
  const participantMinimum = number("participantMinimum");
  if (averageMinimum !== undefined) policy.averageMinimum = averageMinimum;
  if (participantMinimum !== undefined) policy.participantMinimum = participantMinimum;
  if (participantMinimums) policy.participantMinimums = participantMinimums;
  if (requiredParticipants) policy.requiredParticipants = requiredParticipants;
  if (requiredCount !== undefined) policy.requiredCount = requiredCount;
  return Object.keys(policy).length ? policy : undefined;
}

function qualityParticipantsOf(value: unknown, base?: string[]): string[] | undefined {
  if (value === null) return undefined;
  if (!Array.isArray(value)) return base;
  const slugs = [...new Set(value.map(readerSlug).filter((slug): slug is string => slug !== undefined))].slice(0, REVIEW_MAX_READER_ENTRIES);
  return slugs.length ? slugs : undefined;
}

function wildcardQualityOf(value: unknown, base?: ReviewWildcardQuality): ReviewWildcardQuality | undefined {
  if (value === null) return undefined;
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const participants = qualityParticipantsOf(source?.participants, base?.participants);
  const policy = participantQualityOf(value, base);
  if (!policy && !participants) return undefined;
  return { ...(policy ?? {}), ...(participants ? { participants } : {}) };
}

function qualityTargetOf(value: unknown, base?: ReviewQualityTarget): ReviewQualityTarget | undefined {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const source = value as Record<string, unknown>;
  let directorMinimum = base?.directorMinimum;
  if (source.directorMinimum === null) directorMinimum = undefined;
  else {
    const read = numericValue(source.directorMinimum);
    if (read !== undefined) directorMinimum = clampNumber(read, 1, 10, 1);
  }
  const readers = participantQualityOf(source.readers, base?.readers);
  const wildcards = wildcardQualityOf(source.wildcards, base?.wildcards);
  const target: ReviewQualityTarget = {};
  if (directorMinimum !== undefined) target.directorMinimum = directorMinimum;
  if (readers) target.readers = readers;
  if (wildcards) target.wildcards = wildcards;
  return Object.keys(target).length ? target : undefined;
}

/** The strict quality contract of every Planning-to-writing transition. */
export const DEFAULT_REVIEW_QUALITY_POLICY: ReviewQualityPolicy = {
  version: 1,
  chapter: {
    directorMinimum: 9,
    readers: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
    wildcards: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
  },
  book: {
    directorMinimum: 9,
    readers: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
    wildcards: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
  },
};

/** Persist strict defaults without asking disabled readers or replacing a target the author explicitly chose. */
export function withDefaultReviewQuality(
  policy: ReviewPolicy | undefined,
  input: { readers: boolean; directorMinimum?: number } = { readers: true },
): ReviewPolicy {
  const explicitQuality = policy?.quality;
  const quality = structuredClone(explicitQuality ?? DEFAULT_REVIEW_QUALITY_POLICY);
  if (input.directorMinimum !== undefined) {
    quality.chapter.directorMinimum = input.directorMinimum;
    quality.book.directorMinimum = input.directorMinimum;
  }
  const hasReaderTarget = policy?.readersTarget !== undefined
    || Boolean(policy?.readerTargets && Object.keys(policy.readerTargets).length);
  if (!input.readers || (!explicitQuality && hasReaderTarget)) {
    delete quality.chapter.readers;
    delete quality.book.readers;
  }
  return { ...(policy ?? {}), quality };
}

function qualityPolicyOf(value: unknown, base?: ReviewQualityPolicy): ReviewQualityPolicy | undefined {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const source = value as Record<string, unknown>;
  if (source.version !== undefined && source.version !== 1) return base;
  const chapter = qualityTargetOf(source.chapter, base?.chapter);
  const book = qualityTargetOf(source.book, base?.book);
  if (!chapter && !book) return undefined;
  return { version: 1, chapter: chapter ?? {}, book: book ?? {} };
}

/**
 * The book-level round as the policy keeps it: `apply` or `ask`; `off` and `null` take it back (the policy keeps none), and a value that is not a mode leaves what there was.
 * Read softly, as the rest of the policy.
 */
function bookRoundOf(value: unknown, base: ReviewPolicy["bookRound"]): Exclude<BookRoundMode, "off"> | undefined {
  if (value === null || value === "off") return undefined;
  if (value === "apply" || value === "ask") return value;
  return base === "apply" || base === "ask" ? base : undefined;
}

/** The switches of the room (`WildcardsPolicy`): where the autopilot asks it. Read in a loop, so that what reads every state (the app shell of the web app) carries them in few bytes. */
const WILDCARD_SWITCHES = ["design", "plateau", "pitches", "designPlateau", "review", "complete"] as const;
type WildcardSwitch = (typeof WILDCARD_SWITCHES)[number];

/**
 * The room of the wildcards as the policy keeps it (`WildcardsPolicy`): given whole, it replaces what there was; `null` takes it back; a value that is not a mapping leaves
 * what there was. Each number in its range, a switch only when it is on; nothing usable is no room.
 */
function wildcardsOf(value: unknown, base: ReviewPolicy["wildcards"]): WildcardsPolicy | undefined {
  if (value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const source = value as Record<string, unknown>;
  const policy: WildcardsPolicy = {};
  for (const key of WILDCARD_SWITCHES) if (source[key] === true) policy[key] = true;
  const voices = numericValue(source.voices);
  if (voices !== undefined) policy.voices = clampNumber(voices, 1, WILDCARD_MAX_VOICES, 0);
  const rounds = numericValue(source.rounds);
  if (rounds !== undefined) policy.rounds = clampNumber(rounds, 1, PLATEAU_BREAKS_MAX, 0);
  const moneyCap = numericValue(source.moneyCap);
  if (moneyCap !== undefined && moneyCap > 0) policy.moneyCap = clampNumber(moneyCap, 0, 1_000_000, 4);
  return Object.keys(policy).length ? policy : undefined;
}

/** The room of the wildcards of a run as the planner and the tasks read it: off unless the policy turns it on, 4 voices, 1 consultation at a plateau, no cap of its own. */
export function reviewWildcards(state: Pick<AutopilotState, "options">): Record<WildcardSwitch, boolean> & { voices: number; rounds: number; moneyCap: number } {
  const policy: WildcardsPolicy = state.options.review?.wildcards ?? {};
  const switches = Object.fromEntries(WILDCARD_SWITCHES.map((key) => [key, policy[key] === true])) as Record<WildcardSwitch, boolean>;
  return { ...switches, voices: policy.voices ?? WILDCARD_DEFAULT_VOICES, rounds: policy.rounds ?? 1, moneyCap: policy.moneyCap ?? 0 };
}

/**
 * The policy as the options keep it: each value in its range, a value that is not a number left out; `null` (or nothing usable) is no policy. The targets of the readers
 * are read softly, as the rest: a vote out of range is brought into it, a reader or a vote that cannot be read is left out, and nothing makes the whole policy fail.
 */
export function normalizeReviewPolicy(value: unknown, base?: ReviewPolicy): ReviewPolicy | undefined {
  if (value === null) return undefined;
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const pick = (key: "targetScore" | "maxRounds" | "readerRounds" | "campaignMaxRounds" | "readersTarget", min: number, max: number, decimals: number): number | undefined => {
    if (source[key] === null) return undefined;
    const read = numericValue(source[key]);
    if (read !== undefined) return clampNumber(read, min, max, decimals);
    return base?.[key];
  };
  const policy: ReviewPolicy = {};
  const targetScore = pick("targetScore", 1, 10, 1);
  const maxRounds = pick("maxRounds", 1, REVIEW_MAX_ROUNDS, 0);
  const readerRounds = pick("readerRounds", 1, REVIEW_MAX_ROUNDS, 0);
  const campaignMaxRounds = pick("campaignMaxRounds", 0, REVIEW_MAX_CAMPAIGN_ROUNDS, 0);
  const readersTarget = pick("readersTarget", 1, 10, 1);
  const readerTargets = readerTargetsOf(source.readerTargets, base?.readerTargets);
  const readersExcluded = readersExcludedOf(source.readersExcluded, base?.readersExcluded);
  const bookRound = bookRoundOf(source.bookRound, base?.bookRound);
  const wildcards = wildcardsOf(source.wildcards, base?.wildcards);
  const quality = qualityPolicyOf(source.quality, base?.quality);
  const forceFinalDecision = source.forceFinalDecision === true ? true : source.forceFinalDecision === false || source.forceFinalDecision === null ? undefined : base?.forceFinalDecision;
  if (targetScore !== undefined) policy.targetScore = targetScore;
  if (maxRounds !== undefined) policy.maxRounds = maxRounds;
  if (readerRounds !== undefined) policy.readerRounds = readerRounds;
  if (forceFinalDecision) policy.forceFinalDecision = true;
  if (campaignMaxRounds) policy.campaignMaxRounds = campaignMaxRounds;
  if (readersTarget !== undefined) policy.readersTarget = readersTarget;
  if (readerTargets) policy.readerTargets = readerTargets;
  if (readersExcluded) policy.readersExcluded = readersExcluded;
  if (bookRound) policy.bookRound = bookRound;
  if (wildcards) policy.wildcards = wildcards;
  if (quality) policy.quality = quality;
  return Object.keys(policy).length ? policy : undefined;
}

/** The readers' targets of a policy, as a review reads them. */
export interface ReaderTargets {
  /** The vote the average of the readers that count must reach. */
  average?: number;
  /** A minimum that applies to every participant without an explicit entry in `each`. */
  minimum?: number;
  /** The vote each reader must reach, by slug. */
  each: Readonly<Record<string, number>>;
  /** The readers that do not count. */
  excluded: ReadonlySet<string>;
  /** Participants selected for this vote. Used for `"all"` coverage and to detect an absent configured voter. */
  participants?: ReadonlySet<string>;
  /** Specific participants which must vote, in addition to `requiredCount`. */
  required?: ReadonlySet<string>;
  /** The minimum number of distinct ratings, or every selected participant. */
  requiredCount?: ReviewRequiredCount;
}

/** The targets for the readers a policy (or a review of the book) names; `undefined` when it names none. Pure. */
export function readerTargetsFrom(policy: Pick<ReviewPolicy, "readersTarget" | "readerTargets" | "readersExcluded"> | undefined, fallback?: Pick<ReviewPolicy, "readersTarget" | "readerTargets" | "readersExcluded">): ReaderTargets | undefined {
  const average = policy?.readersTarget ?? fallback?.readersTarget;
  const each = policy?.readerTargets ?? fallback?.readerTargets ?? {};
  const excluded = policy?.readersExcluded ?? fallback?.readersExcluded ?? [];
  if (average === undefined && !Object.keys(each).length && !excluded.length) return undefined;
  return { ...(average !== undefined ? { average } : {}), each, excluded: new Set(excluded) };
}

/** Whether the targets ask something of the readers (a vote for their average, or for one of them): leaving some out asks nothing, it only changes the average. */
export function readersGated(targets: ReaderTargets | undefined): targets is ReaderTargets {
  return Boolean(targets && (targets.average !== undefined || targets.minimum !== undefined || Object.keys(targets.each).length > 0 || (targets.required?.size ?? 0) > 0 || targets.requiredCount !== undefined));
}

export type ReviewQualityScope = "chapter" | "book";
type PolicyState = Pick<AutopilotState, "options"> & Partial<Pick<AutopilotState, "campaign" | "planning">>;

/** The review of the book in progress, when there is one: its policy wins over the run's. */
function reviewInProgress(state: PolicyState) {
  return state.campaign?.reason === "review-target" ? state.campaign.review : undefined;
}

/** A configured quality policy; the strict defaults activate for the integrated Planning path only, not for legacy states. */
export function reviewQualityPolicy(state: PolicyState, scope: ReviewQualityScope): ReviewQualityTarget | undefined {
  const configured = state.options.review?.quality?.[scope];
  if (configured && Object.keys(configured).length) return configured;
  return undefined;
}

/** The vote a chapter and the book must reach: the review of the book in progress, else the run's policy, else the director's approval score. */
export function reviewTarget(state: PolicyState, director: Pick<DirectorProfile, "approvalScore">, scope: ReviewQualityScope = "chapter"): number {
  return reviewInProgress(state)?.targetScore ?? state.options.review?.targetScore ?? reviewQualityPolicy(state, scope)?.directorMinimum ?? director.approvalScore;
}

/** The rounds of review of a chapter before it is closed anyway: the review of the book in progress, else the run's policy, else the director's. */
export function reviewMaxRounds(state: PolicyState, director: Pick<DirectorProfile, "maxReviewRounds">): number {
  return reviewInProgress(state)?.maxRounds ?? state.options.review?.maxRounds ?? director.maxReviewRounds;
}

/**
 * In how many of the first rounds of a chapter's review the simulated readers read it (when they read at all, `options.readers`): the review of the book in
 * progress (0: they do not read again), else the run's policy, else 1 (the first round only, as it always was).
 */
export function reviewReaderRounds(state: PolicyState): number {
  return reviewInProgress(state)?.readerRounds ?? state.options.review?.readerRounds ?? 1;
}

/**
 * What the review does when every chapter has its targets and the book does not: the review of the book in progress's own (it may say `off` for itself), else the run's policy,
 * else `off`, the review that ends there as it always did.
 */
export function reviewBookRound(state: PolicyState): BookRoundMode {
  return reviewInProgress(state)?.bookRound ?? state.options.review?.bookRound ?? "off";
}

function participantTargets(policy: ReviewParticipantQuality | undefined, active: readonly string[]): ReaderTargets | undefined {
  if (!policy) return undefined;
  const participants = new Set(active);
  const excluded = new Set<string>();
  const required = new Set(policy.requiredParticipants ?? []);
  const targets: ReaderTargets = {
    ...(policy.averageMinimum !== undefined ? { average: policy.averageMinimum } : {}),
    ...(policy.participantMinimum !== undefined ? { minimum: policy.participantMinimum } : {}),
    each: policy.participantMinimums ?? {},
    excluded,
    participants,
    required,
    ...(policy.requiredCount !== undefined ? { requiredCount: policy.requiredCount } : {}),
  };
  return readersGated(targets) ? targets : undefined;
}

/** The readers' targets in force: the review of the book in progress's, else the run's; `undefined` when neither names any. */
export function reviewReaderTargets(state: PolicyState, active: readonly string[] = [], scope: ReviewQualityScope = "chapter"): ReaderTargets | undefined {
  const quality = participantTargets(reviewQualityPolicy(state, scope)?.readers, active);
  const legacy = readerTargetsFrom(reviewInProgress(state), state.options.review);
  if (!quality) return legacy;
  if (!legacy) return quality;
  return {
    ...(legacy.average !== undefined ? { average: legacy.average } : { average: quality.average }),
    ...(legacy.minimum !== undefined ? { minimum: legacy.minimum } : { minimum: quality.minimum }),
    each: { ...quality.each, ...legacy.each },
    excluded: new Set([...quality.excluded, ...legacy.excluded]),
    participants: quality.participants,
    required: quality.required,
    requiredCount: quality.requiredCount,
  };
}

/**
 * The targets the readers must meet in a review: `own` (what the review itself names, when it is a review of the book) over the run's policy, when they ask something
 * (`readersGated`), the readers read in this run (`options.readers`) and one of those that read counts (`active` are the readers that read, by slug; absent: the host does
 * not say, and any does). `undefined` otherwise: a review without it is the one the engine always made.
 */
export function gateFor(options: Pick<AutopilotState["options"], "readers" | "review">, own: Pick<ReviewPolicy, "readersTarget" | "readerTargets" | "readersExcluded"> | undefined, active?: readonly string[]): ReaderTargets | undefined {
  if (!options.readers) return undefined;
  const legacy = readerTargetsFrom(own, options.review);
  const quality = participantTargets(options.review?.quality?.chapter?.readers, active ?? []);
  const targets = quality
    ? {
      ...(legacy?.average !== undefined ? { average: legacy.average } : { average: quality.average }),
      ...(legacy?.minimum !== undefined ? { minimum: legacy.minimum } : { minimum: quality.minimum }),
      each: { ...quality.each, ...(legacy?.each ?? {}) },
      excluded: new Set([...(quality.excluded), ...(legacy?.excluded ?? [])]),
      participants: quality.participants,
      required: quality.required,
      requiredCount: quality.requiredCount,
    }
    : legacy;
  if (!readersGated(targets)) return undefined;
  if (active && !active.some((slug) => !targets.excluded.has(slug)) && !(targets.required?.size)) return undefined;
  return targets;
}

/** The targets the readers must meet in the review that goes on (see `gateFor`): the review of the book in progress's own over the run's. */
export function readerGate(state: PolicyState, active?: readonly string[]): ReaderTargets | undefined {
  if (!state.options.readers) return undefined;
  const targets = reviewReaderTargets(state, active ?? [], "chapter");
  if (!readersGated(targets)) return undefined;
  if (active && !active.some((slug) => !targets.excluded.has(slug)) && !(targets.required?.size)) return undefined;
  return targets;
}

/** The configured wildcard voting targets and selected slugs for a chapter/book. Advisory room switches are unrelated. */
export function wildcardQualityTargets(state: PolicyState, scope: ReviewQualityScope, active: readonly string[] = []): ReaderTargets | undefined {
  const policy = reviewQualityPolicy(state, scope)?.wildcards;
  const selectedById = (id: string, slug: string) => id === slug || id.endsWith(`:${slug}`);
  const selected = policy?.participants?.length ? active.filter((slug) => policy.participants!.some((id) => selectedById(id, slug))) : active;
  if (!policy) return undefined;
  const normalizeId = (id: string) => selected.find((slug) => selectedById(id, slug)) ?? id;
  const normalized: ReviewWildcardQuality = {
    ...policy,
    ...(policy.requiredParticipants ? { requiredParticipants: policy.requiredParticipants.map(normalizeId) } : {}),
    ...(policy.participantMinimums ? { participantMinimums: Object.fromEntries(Object.entries(policy.participantMinimums).map(([id, minimum]) => [normalizeId(id), minimum])) } : {}),
  };
  return participantTargets(normalized, selected);
}

/** The wildcard ids the quality policy selects. `undefined` means no wildcard voting was configured. */
export function wildcardQualityParticipants(state: PolicyState, scope: ReviewQualityScope): string[] | undefined {
  const policy = reviewQualityPolicy(state, scope)?.wildcards;
  return policy ? policy.participants ?? policy.requiredParticipants : undefined;
}
