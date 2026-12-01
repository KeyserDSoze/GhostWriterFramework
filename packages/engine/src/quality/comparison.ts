import { isItalian, stripFrontmatter } from "../util/text.js";
import type { AuditorProfile } from "./auditors.js";
import { findingFingerprint, isClosedFindingStatus, qualityTextHash, severityRank, type QualityFinding } from "./findings.js";
import { isRecord } from "./util.js";

/**
 * Comparing versions of a text (the base and the candidates of the rounds of a loop): the scores per criterion and their deltas, the regressions, the
 * findings that appear and those that are resolved, the blockers (a violated lock, a finding a policy makes blocking) that no average can compensate, and
 * the best valid version — which may be an earlier round's, or the base. An unknown score stays unknown: it is never read as 0. And blind pairs, to judge
 * two versions without knowing who wrote which: neutral labels, no provenance, an order fixed by a seed that is recorded to unblind the choice.
 */

/** A score of a criterion: `null` when it is not known (it is never read as 0), with the evidence the judge gave. */
export interface QualityScore {
  score: number | null;
  evidence?: string;
}

/** One version: its id, its scores by criterion (a number, `null`, or a `QualityScore`) and its findings. */
export interface QualityVersion {
  id: string;
  scores?: Readonly<Record<string, QualityScore | number | null | undefined>>;
  findings?: readonly QualityFinding[];
}

/** A lock a candidate violates (a locked decision, a contract, a frozen chapter): it blocks the candidate, whatever its scores. */
export interface QualityLock {
  candidate: string;
  violation: string;
}

/** What a comparison weighs: the base, the candidates (the rounds, in order), the locks they violate, and which findings block. */
export interface QualityComparisonInput {
  base: QualityVersion;
  candidates: readonly QualityVersion[];
  locks?: readonly QualityLock[];
  /** Which findings block: by default those of an auditor a policy makes blocking (`auditors`), from its `severity.blockingFrom`. */
  blocking?: (finding: QualityFinding) => boolean;
  auditors?: readonly AuditorProfile[];
  /** A fall of a score up to this much is not a regression (0: any fall is). */
  tolerance?: number;
}

/** A known score that fell from the base to a candidate, with the evidence the judge gave for the candidate's score. */
export interface QualityRegression {
  criterion: string;
  from: number;
  to: number;
  base: string;
  candidate: string;
  evidence?: string;
}

/** Why a version cannot be chosen: a lock it violates, or a finding a policy makes blocking. */
export interface QualityBlocker {
  version: string;
  kind: "lock" | "finding";
  violation: string;
  /** The id of the blocking finding. */
  finding?: string;
}

/** The comparison of the base with its candidates (`compareVersions`). */
export interface QualityComparison {
  criteria: Array<{ criterion: string; base: number | null; candidates: Array<{ id: string; score: number | null; delta: number | null }> }>;
  regressions: QualityRegression[];
  newFindings: Array<{ candidate: string; finding: QualityFinding }>;
  resolvedFindings: Array<{ candidate: string; finding: QualityFinding }>;
  blocking: QualityBlocker[];
  /** Every version, the best first: by average score, then fewer open findings, then the base before the candidates, in their order. */
  ranking: Array<{ id: string; average: number | null; activeFindings: number; blocked: boolean }>;
  /** The best version without blockers (the base included); `null` when every version is blocked. */
  bestValid: string | null;
}

const round = (value: number) => Math.round(value * 10_000) / 10_000;

function readScore(value: QualityScore | number | null | undefined): QualityScore {
  if (typeof value === "number") return { score: Number.isFinite(value) ? value : null };
  if (isRecord(value)) {
    const score = typeof value.score === "number" && Number.isFinite(value.score) ? value.score : null;
    const evidence = typeof value.evidence === "string" && value.evidence.trim() ? value.evidence.trim() : undefined;
    return { score, ...(evidence ? { evidence } : {}) };
  }
  return { score: null };
}

const activeFindings = (version: QualityVersion) => (version.findings ?? []).filter((finding) => !isClosedFindingStatus(finding.status));

/**
 * The comparison of the base with each candidate. Deltas are those of the criteria known in both (else `null`); a regression is a known score that fell by
 * more than `tolerance`. Findings are matched by fingerprint among the open ones: what a candidate has that the base has not is new, what the base has that
 * the candidate has not is resolved. A version with a lock violation or a blocking finding is blocked, and is never the best valid one, however high its
 * scores. The average of a version is taken on the criteria every version has a score for (on its own known scores when they share none).
 */
export function compareVersions(input: QualityComparisonInput): QualityComparison {
  const versions = [input.base, ...input.candidates];
  const scores = new Map(versions.map((version) => [version.id, Object.fromEntries(Object.entries(version.scores ?? {}).map(([criterion, value]) => [criterion, readScore(value)]))]));
  const criteriaNames = [...new Set(versions.flatMap((version) => Object.keys(version.scores ?? {})))];
  const baseScores = scores.get(input.base.id)!;
  const tolerance = Math.max(0, input.tolerance ?? 0);

  const criteria = criteriaNames.map((criterion) => {
    const base = baseScores[criterion]?.score ?? null;
    return {
      criterion,
      base,
      candidates: input.candidates.map((candidate) => {
        const score = scores.get(candidate.id)![criterion]?.score ?? null;
        return { id: candidate.id, score, delta: score !== null && base !== null ? round(score - base) : null };
      }),
    };
  });

  const regressions: QualityRegression[] = [];
  for (const candidate of input.candidates) {
    for (const criterion of criteriaNames) {
      const from = baseScores[criterion]?.score ?? null;
      const entry = scores.get(candidate.id)![criterion];
      const to = entry?.score ?? null;
      if (from === null || to === null || from - to <= tolerance) continue;
      regressions.push({ criterion, from, to, base: input.base.id, candidate: candidate.id, ...(entry?.evidence ? { evidence: entry.evidence } : {}) });
    }
  }

  const basePrints = new Map(activeFindings(input.base).map((finding) => [findingFingerprint(finding), finding]));
  const newFindings: QualityComparison["newFindings"] = [];
  const resolvedFindings: QualityComparison["resolvedFindings"] = [];
  for (const candidate of input.candidates) {
    const prints = new Map(activeFindings(candidate).map((finding) => [findingFingerprint(finding), finding]));
    for (const [print, finding] of prints) if (!basePrints.has(print)) newFindings.push({ candidate: candidate.id, finding });
    for (const [print, finding] of basePrints) if (!prints.has(print)) resolvedFindings.push({ candidate: candidate.id, finding });
  }

  const auditors = new Map((input.auditors ?? []).map((profile) => [profile.id, profile]));
  const blocks = (finding: QualityFinding): boolean => {
    if (input.blocking) return input.blocking(finding);
    if (finding.kind === "style" || finding.kind === "creative_suggestion" || !finding.auditor) return false;
    const profile = auditors.get(finding.auditor.id);
    if (!profile?.blocking) return false;
    const threshold = profile.severity.blockingFrom;
    return !threshold || severityRank(finding.severity) <= severityRank(threshold);
  };
  const blocking: QualityBlocker[] = [];
  for (const version of versions) {
    for (const lock of input.locks ?? []) if (lock.candidate === version.id) blocking.push({ version: version.id, kind: "lock", violation: lock.violation });
    for (const finding of activeFindings(version)) if (blocks(finding)) blocking.push({ version: version.id, kind: "finding", violation: finding.description, finding: finding.id });
  }
  const blocked = new Set(blocking.map((entry) => entry.version));

  const known = (version: QualityVersion, criterion: string) => typeof scores.get(version.id)![criterion]?.score === "number";
  const common = criteriaNames.filter((criterion) => versions.every((version) => known(version, criterion)));
  const averageOf = (version: QualityVersion): number | null => {
    const own = scores.get(version.id)!;
    const values = (common.length ? common : criteriaNames).map((criterion) => own[criterion]?.score).filter((score): score is number => typeof score === "number");
    return values.length ? round(values.reduce((sum, score) => sum + score, 0) / values.length) : null;
  };
  // An unknown average ranks after every known one; two unknown ones are equal.
  const byAverage = (left: number | null, right: number | null) => (left === right ? 0 : left === null ? 1 : right === null ? -1 : right - left);
  const ranking = versions
    .map((version, index) => ({ id: version.id, average: averageOf(version), activeFindings: activeFindings(version).length, blocked: blocked.has(version.id), index }))
    .sort((left, right) => byAverage(left.average, right.average) || left.activeFindings - right.activeFindings || left.index - right.index)
    .map(({ index: _index, ...entry }) => entry);
  const bestValid = ranking.find((entry) => !entry.blocked)?.id ?? null;
  return { criteria, regressions, newFindings, resolvedFindings, blocking, ranking, bestValid };
}

// ─── Blind pairs ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A version to judge blind: its id and its text. Anything else it carries (who wrote it, the model) is never shown. */
export interface BlindVersion {
  id: string;
  text: string;
}

/** Which version is shown first and which second, and the seed that decided it: kept by the caller, never shown to the judge. */
export interface BlindPairing {
  seed: string;
  first: string;
  second: string;
  /** Whether the second argument of `blindPair` is the one shown first. */
  swapped: boolean;
}

/** Two versions ready to be judged blind: what the judge sees, and the pairing the caller keeps to unblind the choice. */
export interface BlindPair {
  /** What the judge sees: a neutral label and the text, nothing else. */
  shown: [{ label: string; text: string }, { label: string; text: string }];
  pairing: BlindPairing;
}

/**
 * Two versions to judge blind: their texts (without the frontmatter, where provenance lives) under neutral labels («Version 1», «Version 2»; Italian
 * when the language is), in an order fixed by the seed and by the two ids (not by the order they are passed in), so that the same seed gives the same
 * pair. The pairing, with the seed, unblinds the choice (`unblind`).
 */
export function blindPair(a: BlindVersion, b: BlindVersion, seed: string, options: { language?: string } = {}): BlindPair {
  const [low, high] = a.id <= b.id ? [a, b] : [b, a];
  const bit = Number.parseInt(qualityTextHash(`${seed}\n${low.id}\n${high.id}`).slice(-1), 16) & 1;
  const [first, second] = bit ? [high, low] : [low, high];
  const word = isItalian(options.language) ? "Versione" : "Version";
  return {
    shown: [{ label: `${word} 1`, text: stripFrontmatter(first.text) }, { label: `${word} 2`, text: stripFrontmatter(second.text) }],
    pairing: { seed, first: first.id, second: second.id, swapped: first.id !== a.id },
  };
}

/**
 * The versions a blind choice names: `1`, `2`, «Version 2», «Versione 1» or a tie (`tie`, `pari`, `0`). A choice that names neither is `unreadable`, and
 * no version wins.
 */
export function unblind(choice: number | string, pairing: BlindPairing): { winner: string | null; loser: string | null; tie: boolean; unreadable?: true } {
  const text = String(choice ?? "").trim().toLowerCase();
  if (text === "tie" || text === "pari" || text === "0" || text === "draw") return { winner: null, loser: null, tie: true };
  const digit = /(?:^|\D)([12])\s*$/.exec(text)?.[1];
  if (digit === "1") return { winner: pairing.first, loser: pairing.second, tie: false };
  if (digit === "2") return { winner: pairing.second, loser: pairing.first, tie: false };
  return { winner: null, loser: null, tie: false, unreadable: true };
}
