import type { EditorialIdea } from "../editorial/types.js";
import type { TeamFamily } from "../team/families.js";
import type { TeamProfile } from "../team/profiles.js";

/**
 * What the voices of the editorial team give when the author (the Copilot, Brainstorming, the autopilot) consults them outside a run: the contributions
 * of the Provocateurs (ideas, objections) and of the Guardians (what must stay, what they contest, coherent improvements, connections), as the records the
 * journal of the ideas keeps (`journal.ts`). Every record is advisory: it never carries a score, nothing reads it to gate a step, and it is applied only
 * when somebody decides so (the Director triages in the autopilot, the author accepts or skips in the table). A `finding` is only ever read from what an
 * older version wrote (the old sentinels' checks): the voices of the team give no findings, the auditors do.
 */

export const WILDCARD_RECORD_VERSION = 1;

/** A short id that is always the same for the same text (two FNV-1a hashes of 32 bits): an idea keeps its id when its consultation is read again. */
export function wildcardStableId(text: string): string {
  const hash = (seed: number) => {
    let value = seed >>> 0;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value.toString(16).padStart(8, "0");
  };
  return `${hash(0x811c9dc5)}${hash(0x9747b28c)}`;
}

/** What a record is: an idea, an objection (a Provocateur's, or a Guardian's contest), what a Guardian defends, a connection — or an old finding. */
export type WildcardRecordKind = "idea" | "objection" | "preservation" | "connection" | "finding";
export const WILDCARD_RECORD_KINDS: readonly WildcardRecordKind[] = ["idea", "objection", "preservation", "connection", "finding"];

/** What a consultation was about: a passage, a scene, a chapter, the book, the plan of the book, or a conversation (Brainstorming). */
export type WildcardTargetKind = "selection" | "paragraph" | "chapter" | "book" | "plan" | "conversation";
export const WILDCARD_TARGET_KINDS: readonly WildcardTargetKind[] = ["selection", "paragraph", "chapter", "book", "plan", "conversation"];

export interface WildcardTarget {
  kind: WildcardTargetKind;
  /** How a person names it: «Chapter 3: The harbour», «the selection in scene 2». */
  label: string;
  /** The chapter it is in, or the one it is about (a selection, a scene, a chapter). */
  chapter?: number;
  paragraph?: number;
}

export type WildcardSeverity = "minor" | "major" | "critical";
export const WILDCARD_SEVERITIES: readonly WildcardSeverity[] = ["minor", "major", "critical"];

export type WildcardVerdict = "adopted" | "adapted" | "rejected";
export const WILDCARD_VERDICTS: readonly WildcardVerdict[] = ["adopted", "adapted", "rejected"];

/** Who decided: the Director in the autopilot, or the author in the table of the ideas. */
export type WildcardDecider = "director" | "author";

export interface WildcardDecision {
  verdict: WildcardVerdict;
  /** Why, in one or two sentences: always said, also for an adoption. */
  reason: string;
  by: WildcardDecider;
  /** ISO time. */
  at: string;
  /** For `adapted`: the version of the idea that was kept. */
  adaptation?: string;
}

export interface WildcardIdea {
  id: string;
  kind: WildcardRecordKind;
  /**
   * The voice that gave it and its family (`group`: `provocateur` or `guardian`; the old `sentinel` is read as `guardian`). An idea of another agent of a
   * run (its `role` in the memory keys says which) is filed in the family its kind falls in.
   */
  persona: { id: string; slug: string; name: string; group: TeamFamily };
  /** A headline of a few words. */
  title: string;
  /** The idea itself, the argument of a contest, or what a Guardian defends. */
  idea: string;
  /** Why it works, or why it matters. */
  why: string;
  /** What adopting it changes: the chapters and secrets it touches, in words. */
  changes: { chapters: number[]; secrets: string[]; summary: string };
  /** What could go wrong, or what it costs. */
  risk: string;
  /** How far it goes, 1–10. */
  audacity: number;
  /** The passage it is about, quoted or located. */
  evidence?: string;
  severity?: WildcardSeverity;
  /** The id of the proposal a Guardian's contest answers, in the same consultation. */
  answers?: string;
  /** Always true: what the voices say advises, and never gates anything. */
  advisory: true;
  decision?: WildcardDecision;
}

/** Contributions a voice may give in one consultation, and the longest text of one of their fields. */
export const WILDCARD_MAX_IDEAS_PER_VOICE = 6;

function chapterNumbers(values: readonly string[]): number[] {
  const numbers = values.flatMap((value) => [...value.matchAll(/(?:chapter|capitolo|ch\.?)\s*(\d{1,5})|^(\d{1,5})$/gi)].map((match) => Number(match[1] ?? match[2])))
    .filter((entry) => Number.isSafeInteger(entry) && entry > 0 && entry < 100_000);
  return [...new Set(numbers)].sort((left, right) => left - right).slice(0, 40);
}

/**
 * The contributions of a voice (read by the one executor of the voices, `team/voice.ts`) as the records of a consultation: each with a stable id (the same
 * consultation read again gives the same ids), the voice and its family, the chapters it names, and what a Guardian's contest answers. At most `max`.
 */
export function teamJournalIdeas(ideas: readonly EditorialIdea[], profile: Pick<TeamProfile, "id" | "slug" | "name" | "family" | "audacity">, input: { consultation: string; max?: number }): WildcardIdea[] {
  const max = Math.max(1, Math.min(WILDCARD_MAX_IDEAS_PER_VOICE * 3, input.max ?? WILDCARD_MAX_IDEAS_PER_VOICE * 3));
  const ids = new Map<string, string>();
  const records = ideas.slice(0, max).map((idea, index) => {
    const id = `idea-${wildcardStableId(`${input.consultation}\n${profile.id}\n${index}\n${idea.title}`)}`;
    ids.set(idea.id, id);
    const kind: WildcardRecordKind = idea.kind === "finding" ? "objection" : idea.kind;
    const record: WildcardIdea = {
      id,
      kind,
      persona: { id: profile.id, slug: profile.slug, name: profile.name, group: profile.family },
      title: idea.title,
      idea: idea.idea,
      why: idea.why,
      changes: { chapters: chapterNumbers(idea.refs), secrets: [], summary: idea.impact },
      risk: idea.risk ?? "",
      audacity: profile.audacity,
      ...(idea.evidence ? { evidence: idea.evidence } : {}),
      ...(idea.severity ? { severity: idea.severity } : {}),
      advisory: true,
    };
    return { record, answers: idea.answers };
  });
  return records.map(({ record, answers }) => (answers && ids.has(answers) ? { ...record, answers: ids.get(answers)! } : record));
}

/** Whether a decision says to use the idea (adopted as it is, or adapted). */
export function isAcceptedDecision(decision: WildcardDecision | undefined): boolean {
  return decision?.verdict === "adopted" || decision?.verdict === "adapted";
}
