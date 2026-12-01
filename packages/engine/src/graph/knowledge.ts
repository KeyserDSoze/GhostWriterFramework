import { readSecretLedger } from "../book/design.js";
import { canonSlug } from "../book/paths.js";
import { FrontmatterError } from "../markdown/frontmatter.js";
import { newUid, type RefKind } from "../refs/refs.js";
import { NARRATIVE_ITEMS_MAX, NARRATIVE_POINTS_MAX } from "./model.js";
import { FieldReader, describe, isMapping, readListFile, refOf, renderBibleFile, scalarText, withExtra, type RawMapping } from "./shared.js";

/**
 * Who knows what, and from when (`bible/knowledge.md`): propositions of the story, their truth (true, false, or deliberately unknown), and their holders, a
 * character or the reader, each with a state from a point of the book (knows, suspects, ignores, believes a false version, lies about it, forgot it). A
 * character who says something is not lying by that: only `lies_about` says a lie.
 *
 * The ledgers of the secrets (`secrets/<slug>.md`: `holders`, `learned_by`, `reader_knows`, `reveal_in`) are read as propositions too (`ledgerPropositions`):
 * derived, never written here, for the secrets stay the source of truth.
 */

export const NARRATIVE_KNOWLEDGE_FILE = "bible/knowledge.md";
/** The holder that stands for the reader. */
export const READER_HOLDER = "reader";

/** Where a holder stands about a proposition. */
export type KnowledgeState = "knows" | "suspects" | "ignores" | "believes_false" | "lies_about" | "forgot";
/** `unknown`: the story leaves it deliberately unknown. */
export type KnowledgeTruth = boolean | "unknown";
/** `private`: neither the statement nor its truth reaches a reader before the reader knows it; `reader_safe`: the statement may be shown, its truth not. */
export type KnowledgeVisibility = "private" | "reader_safe";

export const KNOWLEDGE_STATES: readonly KnowledgeState[] = Object.freeze(["knows", "suspects", "ignores", "believes_false", "lies_about", "forgot"]);
export const KNOWLEDGE_VISIBILITIES: readonly KnowledgeVisibility[] = Object.freeze(["private", "reader_safe"]);

/** A character or the reader, and its state about a proposition from a point of the book. */
export interface KnowledgeHolder {
  /** `character:<slug>` or `reader`. */
  who: string;
  state: KnowledgeState;
  /** The false version believed (`believes_false`). */
  belief?: string;
  /** From 0 to 1. */
  certainty?: number;
  /** Where the holder comes to this state (a chapter or a scene); absent: from the start. */
  from?: string;
  /** Where the state ends. */
  until?: string;
  /** How the holder came to it. */
  source?: string;
  extra?: Record<string, unknown>;
}

/** A proposition of the story, its truth and who holds it. */
export interface NarrativeProposition {
  /** A stable id (`kn-…`, `newUid("knowledge")`; `secret.<slug>…` for the derived ones). */
  id: string;
  statement: string;
  truth: KnowledgeTruth;
  secretRef?: string;
  visibility: KnowledgeVisibility;
  holders: KnowledgeHolder[];
  /** Read from the ledger of a secret, never written to `bible/knowledge.md`. */
  derived?: true;
  extra?: Record<string, unknown>;
}

/** The propositions of `bible/knowledge.md`, with its free notes. */
export interface NarrativeKnowledge {
  propositions: NarrativeProposition[];
  notes: string;
}

const PROPOSITION_KEYS: ReadonlySet<string> = new Set(["id", "statement", "truth", "secret_ref", "visibility", "holders"]);
const HOLDER_KEYS: ReadonlySet<string> = new Set(["who", "state", "belief", "certainty", "from", "until", "source"]);
const PLACE_KINDS: readonly RefKind[] = ["chapter", "scene", "book"];

/** A holder as the files may name it: `reader`, or a character by reference; anything else is said. */
export function knowledgeHolderOf(value: unknown): { who?: string; problem?: string } {
  const text = scalarText(value);
  if (text.toLowerCase() === READER_HOLDER) return { who: READER_HOLDER };
  const reading = refOf(value, { kinds: ["character"] });
  return reading.ref ? { who: reading.ref } : { problem: `who must be «reader» or a character:<slug> (${describe(value)} is not)` };
}

function readTruth(reader: FieldReader): KnowledgeTruth {
  const value = reader.raw.truth;
  if (value === undefined || value === null || value === "") return true;
  if (typeof value === "boolean") return value;
  const word = scalarText(value).toLowerCase();
  if (word === "true") return true;
  if (word === "false") return false;
  if (word === "unknown") return "unknown";
  reader.say(`truth must be true, false or unknown (${describe(value)} is not)`);
  return "unknown";
}

function readHolder(raw: unknown, where: string, index: number, problems: string[]): KnowledgeHolder | null {
  const place = `the holder ${index + 1} of ${where}`;
  if (!isMapping(raw)) {
    problems.push(`${place} is not a mapping of fields: it is not read`);
    return null;
  }
  const holder = knowledgeHolderOf(raw.who);
  if (!holder.who) {
    problems.push(`${place}: ${holder.problem}: it is not read`);
    return null;
  }
  const reader = new FieldReader(raw, `${place} (${holder.who})`, problems);
  const state = reader.choice("state", KNOWLEDGE_STATES, "ignores", true);
  const belief = reader.optionalText("belief");
  const certainty = reader.number("certainty", 0, 1);
  const from = reader.ref("from", { kinds: PLACE_KINDS, allowNumber: true });
  const until = reader.ref("until", { kinds: PLACE_KINDS, allowNumber: true });
  const source = reader.optionalText("source");
  const extra = reader.extra(HOLDER_KEYS);
  return {
    who: holder.who,
    state,
    ...(belief ? { belief } : {}),
    ...(certainty !== undefined ? { certainty } : {}),
    ...(from ? { from } : {}),
    ...(until ? { until } : {}),
    ...(source ? { source } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readProposition(raw: unknown, problems: string[]): NarrativeProposition | null {
  if (!isMapping(raw)) {
    problems.push("a proposition is not a mapping of fields: it is not read");
    return null;
  }
  const id = scalarText(raw.id);
  const statement = scalarText(raw.statement);
  if (!id || !statement) {
    problems.push(id ? `the proposition ${id} has no statement: it is not read` : "a proposition has no id: it is not read");
    return null;
  }
  const where = `the proposition ${id}`;
  const reader = new FieldReader(raw, where, problems);
  reader.text("statement", true);
  const truth = readTruth(reader);
  const secretRef = reader.ref("secret_ref", { kinds: ["secret"] });
  const visibility = reader.choice("visibility", KNOWLEDGE_VISIBILITIES, "private");
  const holders = reader.list("holders", NARRATIVE_POINTS_MAX).map((holder, index) => readHolder(holder, where, index, problems)).filter((holder): holder is KnowledgeHolder => holder !== null);
  const extra = reader.extra(PROPOSITION_KEYS);
  return { id, statement, truth, ...(secretRef ? { secretRef } : {}), visibility, holders, ...(extra ? { extra } : {}) };
}

/** The propositions of `bible/knowledge.md` (empty when the file has none), and what could not be read of it (in English). */
export function readNarrativeKnowledge(content: string | null | undefined): { value: NarrativeKnowledge; problems: string[] } {
  const { document, items, problems } = readListFile(content, "propositions");
  const propositions: NarrativeProposition[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const proposition = readProposition(item, problems);
    if (!proposition) continue;
    if (seen.has(proposition.id)) {
      problems.push(`the proposition ${proposition.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(proposition.id);
    propositions.push(proposition);
  }
  return { value: { propositions, notes: document.body }, problems };
}

/** The propositions as a constraint an agent may trust: a malformed item is a refusal, never a shorter list. */
export function requireNarrativeKnowledge(content: string | null | undefined, language?: string): NarrativeKnowledge {
  const reading = readNarrativeKnowledge(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_KNOWLEDGE_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function holderMapping(holder: KnowledgeHolder): RawMapping {
  return withExtra({
    who: holder.who,
    state: holder.state,
    belief: holder.belief || undefined,
    certainty: holder.certainty,
    from: holder.from,
    until: holder.until,
    source: holder.source || undefined,
  }, holder.extra);
}

/** A proposition as the file writes it. */
export function narrativePropositionMapping(proposition: NarrativeProposition): RawMapping {
  return withExtra({
    id: proposition.id,
    statement: proposition.statement,
    truth: proposition.truth,
    secret_ref: proposition.secretRef,
    visibility: proposition.visibility,
    holders: (proposition.holders ?? []).map(holderMapping),
  }, proposition.extra);
}

/** `bible/knowledge.md` with these propositions (the derived ones are never written); every key the format does not manage is kept. */
export function serializeNarrativeKnowledge(value: Pick<NarrativeKnowledge, "propositions"> & Partial<Pick<NarrativeKnowledge, "notes">>, existing?: string | null): string {
  requireNarrativeKnowledge(existing);
  const propositions = (value.propositions ?? []).filter((proposition) => !proposition.derived);
  if (propositions.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_KNOWLEDGE_FILE} takes at most ${NARRATIVE_ITEMS_MAX} propositions: ${propositions.length} were given.`);
  return renderBibleFile(NARRATIVE_KNOWLEDGE_FILE, { id: "bible:knowledge", title: "Knowledge", tail: { propositions: propositions.length ? propositions.map(narrativePropositionMapping) : undefined }, notes: value.notes }, existing);
}

/** What a new proposition needs (`newNarrativeProposition`): its statement. */
export interface NarrativePropositionInput {
  id?: string;
  statement: string;
  truth?: KnowledgeTruth;
  secretRef?: string;
  visibility?: KnowledgeVisibility;
  holders?: readonly KnowledgeHolder[];
}

/** A new proposition with a new stable uid and the defaults of the format (true, private). */
export function newNarrativeProposition(input: NarrativePropositionInput, makeId: () => string = () => newUid("knowledge")): NarrativeProposition {
  return {
    id: input.id ?? makeId(),
    statement: input.statement.trim(),
    truth: input.truth ?? true,
    ...(input.secretRef ? { secretRef: input.secretRef } : {}),
    visibility: input.visibility ?? "private",
    holders: [...(input.holders ?? [])],
  };
}

/** What a reader would say of this proposition as it would be written (an empty list: it is valid). */
export function narrativePropositionProblems(proposition: NarrativeProposition): string[] {
  const problems: string[] = [];
  try {
    readProposition(narrativePropositionMapping(proposition), problems);
  } catch {
    problems.push(`the proposition ${String((proposition as { id?: unknown })?.id ?? "")} is not a proposition (its fields are missing or of the wrong kind)`);
  }
  return problems;
}

// ─── Derived from the ledgers of the secrets ────────────────────────────────

/** A character as a ledger names it (a reference, or a name: the slug the canon gives the name). */
function characterOf(value: string): string {
  const reading = refOf(value, { kinds: ["character"] });
  return reading.ref ?? `character:${canonSlug("character", value)}`;
}

/** A chapter as a secret names its thresholds (`reveal_in`, `known_from`): a reference, a number or the slug of a folder. */
function thresholdOf(value: unknown): string | undefined {
  const text = scalarText(value);
  if (!text) return undefined;
  const reading = refOf(text, { kinds: ["chapter", "scene", "book"], allowNumber: true });
  if (reading.ref) return reading.ref;
  const prefixed = refOf(`chapter:${text}`, { kinds: ["chapter"] });
  return prefixed.ref;
}

/**
 * The propositions the ledger of a secret gives (derived, never written): the truth of the secret, known from the start by its `holders`, learned by the
 * characters of `learned_by` from their chapter, and by the reader from `reveal_in` (else `known_from`); and one proposition for each note of
 * `reader_knows`, which the reader knows from its chapter. Everything stays private: a reader learns it only from its chapter.
 */
export function ledgerPropositions(slug: string, frontmatter: Record<string, unknown>): { propositions: NarrativeProposition[]; problems: string[] } {
  const { ledger, problems } = readSecretLedger(frontmatter);
  const secretRef = `secret:${slug}`;
  const title = scalarText(frontmatter.title) || scalarText(frontmatter.name) || slug;
  const holders: KnowledgeHolder[] = [];
  const starting = Array.isArray(frontmatter.holders) ? frontmatter.holders : typeof frontmatter.holders === "string" ? [frontmatter.holders] : [];
  for (const holder of starting) {
    const name = scalarText(holder);
    if (name) holders.push({ who: characterOf(name), state: "knows" });
  }
  const place = (chapter: number): { from?: string } => (chapter > 0 ? { from: `chapter:${chapter}` } : {});
  for (const learner of ledger.learnedBy) holders.push({ who: characterOf(learner.character), state: "knows", ...place(learner.chapter) });
  const reveal = thresholdOf(frontmatter.reveal_in) ?? thresholdOf(frontmatter.known_from);
  if (reveal) holders.push({ who: READER_HOLDER, state: "knows", from: reveal });
  const propositions: NarrativeProposition[] = [{ id: `secret.${slug}`, statement: title, truth: true, secretRef, visibility: "private", holders, derived: true }];
  ledger.readerKnows.forEach((note, index) => {
    propositions.push({ id: `secret.${slug}.reader.${index + 1}`, statement: note.note, truth: true, secretRef, visibility: "private", holders: [{ who: READER_HOLDER, state: "knows", ...place(note.chapter) }], derived: true });
  });
  return { propositions, problems };
}
