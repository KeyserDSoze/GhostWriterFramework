import { FrontmatterError } from "../markdown/frontmatter.js";
import { NARRATIVE_ITEMS_MAX, NARRATIVE_LIST_MAX } from "./model.js";
import { FieldReader, describe, isMapping, nextSequentialId, readListFile, renderBibleFile, scalarText, withExtra, type RawMapping } from "./shared.js";

/**
 * How a character speaks (`voice:` in the frontmatter of `characters/<slug>.md`): register, length of the sentences, rhythm, words, humor, turns of phrase,
 * subtext, how it changes under stress, what it never says, how it evolves from a point of the book, the social context and approved examples. And the
 * glossary of the book or of the saga (`bible/glossary.md`): names, nicknames, titles, terms, translations and conventions, with what each refers to.
 */

export interface VoiceEvolution {
  /** From which chapter or scene the voice changes. */
  from: string;
  change: string;
  extra?: Record<string, unknown>;
}

/** The voice of a character. */
export interface CharacterVoiceProfile {
  register?: string;
  sentenceLength?: string;
  rhythm?: string;
  lexicon: string[];
  humor?: string;
  idiolect: string[];
  subtext?: string;
  underStress?: string;
  avoid: string[];
  evolution: VoiceEvolution[];
  socialContext?: string;
  approvedExamples: string[];
  extra?: Record<string, unknown>;
}

/** A change of a voice: a value sets a field, `null` takes it away, a field not given stays. */
export type CharacterVoicePatch = { [Key in Exclude<keyof CharacterVoiceProfile, "extra">]?: CharacterVoiceProfile[Key] | null };

const VOICE_FIELDS: ReadonlyArray<{ key: Exclude<keyof CharacterVoiceProfile, "extra">; file: string; kind: "text" | "list" | "evolution" }> = Object.freeze([
  { key: "register", file: "register", kind: "text" },
  { key: "sentenceLength", file: "sentence_length", kind: "text" },
  { key: "rhythm", file: "rhythm", kind: "text" },
  { key: "lexicon", file: "lexicon", kind: "list" },
  { key: "humor", file: "humor", kind: "text" },
  { key: "idiolect", file: "idiolect", kind: "list" },
  { key: "subtext", file: "subtext", kind: "text" },
  { key: "underStress", file: "under_stress", kind: "text" },
  { key: "avoid", file: "avoid", kind: "list" },
  { key: "evolution", file: "evolution", kind: "evolution" },
  { key: "socialContext", file: "social_context", kind: "text" },
  { key: "approvedExamples", file: "approved_examples", kind: "list" },
]);
const VOICE_KEYS: ReadonlySet<string> = new Set(VOICE_FIELDS.map((field) => field.file));

function readEvolution(reader: FieldReader): VoiceEvolution[] {
  const items: VoiceEvolution[] = [];
  reader.list("evolution", NARRATIVE_LIST_MAX).forEach((raw, index) => {
    if (!isMapping(raw)) {
      reader.say(`evolution ${index + 1} is not a mapping of fields: it is not read`);
      return;
    }
    const inner = new FieldReader(raw, `${reader.where}, evolution ${index + 1}`, reader.problems);
    const from = inner.ref("from", { required: true, kinds: ["chapter", "scene", "book"], allowNumber: true });
    const change = inner.text("change", true);
    const extra = inner.extra(new Set(["from", "change"]));
    if (from && change) items.push({ from, change, ...(extra ? { extra } : {}) });
  });
  return items;
}

/** The voice of a character from its frontmatter (absent when it has none), and what could not be read of it (in English). */
export function readVoiceProfile(frontmatter: Record<string, unknown>): { value?: CharacterVoiceProfile; problems: string[] } {
  const problems: string[] = [];
  const raw = frontmatter.voice;
  if (raw === undefined || raw === null) return { problems };
  if (!isMapping(raw)) return { problems: [`voice must be a mapping of fields (${describe(raw)} is not): it is not read`] };
  const reader = new FieldReader(raw, "voice", problems);
  const profile: Record<string, unknown> = {};
  for (const field of VOICE_FIELDS) {
    if (field.kind === "text") {
      const text = reader.text(field.file);
      if (text) profile[field.key] = text;
    } else profile[field.key] = field.kind === "list" ? reader.texts(field.file) : readEvolution(reader);
  }
  const extra = reader.extra(VOICE_KEYS);
  if (extra) profile.extra = extra;
  return { value: profile as unknown as CharacterVoiceProfile, problems };
}

/** The voice of a character as a constraint an agent may trust: a problem is a refusal naming the file (`path`), never a poorer voice. */
export function requireVoiceProfile(frontmatter: Record<string, unknown>, path: string, language?: string): CharacterVoiceProfile | undefined {
  const reading = readVoiceProfile(frontmatter);
  if (reading.problems.length) throw new FrontmatterError(path, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function fieldValue(kind: "text" | "list" | "evolution", value: unknown): unknown {
  if (kind === "text") return typeof value === "string" && value.trim() ? value.trim() : undefined;
  if (kind === "list") return Array.isArray(value) && value.length ? value.map((item) => scalarText(item)).filter(Boolean) : undefined;
  return Array.isArray(value) && value.length ? (value as VoiceEvolution[]).map((item) => withExtra({ from: item.from, change: item.change }, item.extra)) : undefined;
}

/**
 * The value of `voice:` once `patch` is applied to the one the frontmatter has (`current`, as it was read: the keys the engine does not know are kept): a
 * value sets a field, `null` takes it away. `null` takes the whole voice away. `undefined` when nothing is left.
 */
export function voicePatch(current: unknown, patch: CharacterVoicePatch | null): RawMapping | undefined {
  if (patch === null) return undefined;
  const next: RawMapping = isMapping(current) ? { ...current } : {};
  for (const field of VOICE_FIELDS) {
    if (!(field.key in patch)) continue;
    const value = patch[field.key];
    if (value === undefined) continue;
    const written = value === null ? undefined : fieldValue(field.kind, value);
    if (written === undefined) delete next[field.file];
    else next[field.file] = written;
  }
  return Object.keys(next).length ? next : undefined;
}

// ─── The glossary ───────────────────────────────────────────────────────────

export const NARRATIVE_GLOSSARY_FILE = "bible/glossary.md";

/** What a term of the glossary is. */
export type GlossaryTermKind = "name" | "nickname" | "title" | "term" | "translation" | "convention";
/** Whether a term belongs to the book or to the saga. */
export type GlossaryScope = "book" | "saga";
export const GLOSSARY_TERM_KINDS: readonly GlossaryTermKind[] = Object.freeze(["name", "nickname", "title", "term", "translation", "convention"]);
export const GLOSSARY_SCOPES: readonly GlossaryScope[] = Object.freeze(["book", "saga"]);

/** A term of `bible/glossary.md`. */
export interface GlossaryTerm {
  /** `g-001`, `g-002`… */
  id: string;
  term: string;
  kind: GlossaryTermKind;
  /** What the term names (`character:marco`). */
  refersTo?: string;
  /** The term in other languages, by language code. */
  translations?: Record<string, string>;
  notes?: string;
  scope: GlossaryScope;
  extra?: Record<string, unknown>;
}

/** The terms of the file, with its free notes. */
export interface NarrativeGlossary {
  terms: GlossaryTerm[];
  notes: string;
}

const TERM_KEYS: ReadonlySet<string> = new Set(["id", "term", "kind", "refers_to", "translations", "notes", "scope"]);

function readTerm(raw: unknown, problems: string[]): GlossaryTerm | null {
  if (!isMapping(raw)) {
    problems.push("a term is not a mapping of fields: it is not read");
    return null;
  }
  const id = scalarText(raw.id);
  const term = scalarText(raw.term);
  if (!id || !term) {
    problems.push(id ? `the term ${id} has no text: it is not read` : "a term has no id: it is not read");
    return null;
  }
  const reader = new FieldReader(raw, `the term ${id}`, problems);
  reader.text("term", true);
  const kind = reader.choice("kind", GLOSSARY_TERM_KINDS, "term");
  const refersTo = reader.ref("refers_to");
  let translations: Record<string, string> | undefined;
  const rawTranslations = reader.mapping("translations");
  if (rawTranslations) {
    const inner = new FieldReader(rawTranslations, `${reader.where}, translations`, problems);
    translations = {};
    for (const language of Object.keys(rawTranslations)) {
      const text = inner.text(language);
      if (text) translations[language] = text;
    }
  }
  const notes = reader.optionalText("notes");
  const scope = reader.choice("scope", GLOSSARY_SCOPES, "book");
  const extra = reader.extra(TERM_KEYS);
  return {
    id,
    term,
    kind,
    ...(refersTo ? { refersTo } : {}),
    ...(translations && Object.keys(translations).length ? { translations } : {}),
    ...(notes ? { notes } : {}),
    scope,
    ...(extra ? { extra } : {}),
  };
}

/** The terms of `bible/glossary.md` (empty when the file has none), and what could not be read of it (in English). */
export function readNarrativeGlossary(content: string | null | undefined): { value: NarrativeGlossary; problems: string[] } {
  const { document, items, problems } = readListFile(content, "terms");
  const terms: GlossaryTerm[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const term = readTerm(item, problems);
    if (!term) continue;
    if (seen.has(term.id)) {
      problems.push(`the term ${term.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(term.id);
    terms.push(term);
  }
  return { value: { terms, notes: document.body }, problems };
}

/** The glossary as a constraint an agent may trust: a malformed item is a refusal, never a shorter list. */
export function requireNarrativeGlossary(content: string | null | undefined, language?: string): NarrativeGlossary {
  const reading = readNarrativeGlossary(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_GLOSSARY_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

/** A term as the file writes it. */
export function glossaryTermMapping(term: GlossaryTerm): RawMapping {
  return withExtra({
    id: term.id,
    term: term.term,
    kind: term.kind,
    refers_to: term.refersTo,
    translations: term.translations && Object.keys(term.translations).length ? { ...term.translations } : undefined,
    notes: term.notes || undefined,
    scope: term.scope,
  }, term.extra);
}

/** `bible/glossary.md` with these terms; every key the format does not manage is kept. */
export function serializeNarrativeGlossary(value: Pick<NarrativeGlossary, "terms"> & Partial<Pick<NarrativeGlossary, "notes">>, existing?: string | null): string {
  requireNarrativeGlossary(existing);
  const terms = value.terms ?? [];
  if (terms.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_GLOSSARY_FILE} takes at most ${NARRATIVE_ITEMS_MAX} terms: ${terms.length} were given.`);
  return renderBibleFile(NARRATIVE_GLOSSARY_FILE, { id: "bible:glossary", title: "Glossary", tail: { terms: terms.length ? terms.map(glossaryTermMapping) : undefined }, notes: value.notes }, existing);
}

/** The next free id of a term (`g-001`, `g-002`…): never reused. */
export function nextGlossaryTermId(terms: readonly Pick<GlossaryTerm, "id">[]): string {
  return nextSequentialId("g", terms.map((term) => term.id));
}
