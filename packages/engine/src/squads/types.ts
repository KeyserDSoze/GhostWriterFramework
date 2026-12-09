import type { EditorialLimitsRequest } from "../editorial/config.js";
import type { SquadFamily } from "./stages.js";

/**
 * Squads (docs-internal/autopilot-squads-spec.md §3): the lineup of the team that works on one kind of work, per family (design, scripting, writing), with two lineups —
 * `create` and `validate` — stored in the book (`editorial/squads/<id>.yml`), several per family, with a default per family. A lineup is resolved to the
 * `EditorialRunRequest` of the editorial engine (`resolveSquadLineup`, `lineupToEditorialRequest`): a squad is never a second contract.
 */

export const SQUAD_FORMAT_VERSION = 1;
export const SQUAD_NAME_MAX = 80;
export const SQUAD_DESCRIPTION_MAX = 400;
export const SQUAD_MAX_READERS = 40;
export const SQUAD_MAX_AUDITORS = 40;
export const SQUAD_MAX_PROVOCATEURS = 16;
export const SQUAD_MAX_GUARDIANS = 16;
export const SQUAD_MAX_ROUNDS = 10;

/** Who sits in a lineup. Ids are the ones `EditorialParticipants` already uses. */
export interface SquadLineup {
  /** The book's Director (`director:main` today). Kept as a field so that several Directors can come later; the editor shows it read-only with a link to the Director page. */
  director: string;
  /** The Brainstormer profile id, or null for none. The maker of a design or a Script; in a writing lineup it reviews and challenges the prose like the other voices of `WRITING_ROLES`. */
  brainstormer: string | null;
  /** The Ghostwriter slug, or null: the one the book / chapter / scene selects. */
  ghostwriter: string | null;
  /** Provocateur / Guardian ids. Called as the lineup's rounds say (in the review phase, or after the Provocateurs with `guardianDialogue`). */
  provocateurs: string[];
  guardians: string[];
  guardianDialogue: boolean;
  /** The simulated readers who vote. `auto`: the first `count` enabled personas of the book when the squad is resolved (so a built-in squad works on any book). */
  readers: { mode: "auto"; count: number } | { mode: "chosen"; personas: string[] };
  /** The auditors by id, as the book names them. */
  auditors: string[];
  /** Besides `auditors`: the first N enabled auditors of the book when the squad is resolved (the built-ins say «the book's auditors, at most 4»). Absent or 0: none. */
  autoAuditors?: number;
  /** The Director may ask for research (`participants.researcher`). */
  researcher: boolean;
  round: {
    /** 1..10 (`rounds.count`). */
    count: number;
    mode: "up-to" | "exact";
    /** In how many of the first rounds the readers vote (`rounds.readerRounds`); with a readers' target the last round is read too. */
    readerRounds: number;
    target: {
      /** The Director's score that approves (`targets.score`), 1..10 to a tenth. */
      director: number;
      /** The readers' average that approves, 1..10 to a tenth, with at least `minVotes` valid votes. Absent: no readers' gate. */
      readers?: { average: number; minVotes: number };
      /** Optional targets per criterion of the level's rubric (`targets.criteria`). */
      criteria?: Record<string, number>;
    };
  };
  /** Validate lineups only. Create lineups never decide. */
  decider?: "director" | "author";
  /** Validate lineups only: when the rounds are over and a target is not reached — `stop`: the best version stays a proposal, the pilot stops and says why; `accept-best`: the Director approves the best version anyway (said and recorded, never silent). */
  onShortfall?: "stop" | "accept-best";
  limits: Pick<EditorialLimitsRequest, "maxCalls" | "maxCost" | "currency" | "maxMinutes">;
  /** The squad's standing request, in the author's words (the objective of every run; one-off, never an instruction). */
  objective?: string;
  /** What the file held that this version does not know, kept and written back as it was. */
  extra?: Record<string, unknown>;
}

export interface Squad {
  version: 1;
  /** `builtin-<family>-<complete|light|minimal>` for the built-ins, `sq-<8 hex>` for the author's. */
  id: string;
  /** At most `SQUAD_NAME_MAX` characters. */
  name: string;
  /** At most `SQUAD_DESCRIPTION_MAX` characters. */
  description: string;
  family: SquadFamily;
  create: SquadLineup;
  validate: SquadLineup;
  builtin?: boolean;
  /** ISO, written by the editors. */
  updated?: string;
  /** What the file held that this version does not know, kept and written back as it was. */
  extra?: Record<string, unknown>;
}

export interface SquadDefaults {
  version: 1;
  defaults: Partial<Record<SquadFamily, string>>;
}

/** A problem with a squad, in words (English; the interface says them in its own). `warning`s never stop a squad from being used. */
export interface SquadProblem {
  /** Where: `name`, `create.readers`, `validate.round.target.readers`… */
  path: string;
  code: string;
  message: string;
  severity: "error" | "warning";
}

/** What exists in the book and the account, supplied by the host (the engine never reads the account). */
export interface SquadRoster {
  language: string;
  director: { id: string; name: string; approvalScore?: number; maxReviewRounds?: number } | null;
  brainstormers: Array<{ id: string; name: string }>;
  ghostwriters: Array<{ slug: string; name: string; selected: "book" | "chapter" | "scene" | null }>;
  provocateurs: Array<{ id: string; name: string; enabled: boolean }>;
  guardians: Array<{ id: string; name: string; enabled: boolean }>;
  auditors: Array<{ id: string; name: string; enabled: boolean }>;
  readers: Array<{ slug: string; name: string; enabled: boolean }>;
  researchers: Array<{ id: string; name: string; enabled: boolean }>;
  /** The profile texts of the layers the book does not hold (the account), so that a server runs the same voices. */
  teamAccount?: Array<{ id: string; slug: string; text: string }>;
}

/** A squad file that could not be used, said by its file. */
export interface SquadFileProblem {
  path: string;
  code: "unreadable" | "invalid" | "id_reserved" | "duplicate_id" | "newer_version" | "default_missing" | "default_wrong_family";
  message: string;
}
