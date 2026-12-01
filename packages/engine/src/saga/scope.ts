import { FrontmatterError, frontmatterList, frontmatterString, parseMarkdown } from "../markdown/frontmatter.js";
import { BIBLE_DECISIONS_FILE, readBibleDecisions, type BibleDecision } from "../book/bible.js";
import { BOOK_FILE, CANON_DIRECTORIES, type CanonKind } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { isUid, readRef } from "../refs/refs.js";
import { clipText, isItalian, slugToTitle } from "../util/text.js";
import { SAGA_FILE, type SagaManifest } from "./manifest.js";

/**
 * What a volume inherits from its saga, resolved over the files of the two repositories (the host loads them, `loadSagaScopeFiles`; nothing is read or
 * written here). Every item says where it comes from (`provenance`: the repository, `saga:<uid>` or `book:<uid>`, and the path in it).
 *
 * - The canon of the saga (`characters/`, `locations/`, `factions/`, `items/`, `secrets/`, `timelines/events/` of the saga's repository) is the volume's
 *   too, without a copy: a fact of the saga has ONE canonical file, in the saga.
 * - A file of the book with the kind and the slug of a saga entity is a specialization only when it says so (`extends: saga:<uid>/<kind>:<slug>`: what
 *   is particular to this volume, a snapshot of its time); otherwise it is a duplicate the author settles (`duplicate_entity`). Neither ever replaces
 *   the other in silence: both are listed. A file under another name may extend a saga entity too.
 * - The locked decisions of the saga and of the book both bind. A locked decision of the book that contradicts a locked decision of the saga (they are
 *   about the same chapter, file or secret; one has a phrase the other forbids; or the book's says `overrides: <the saga's>`) is a `lock_conflict` only
 *   the author settles. An open decision of the book may be a local exception (`exception_of: saga:<uid>/decision:<id>`): allowed for that book only,
 *   and the saga is never changed by it. An open decision on one side that goes against the other's (a forbidden phrase, an override) is a
 *   `decision_divergence`.
 *
 * A book without a saga is resolved to nothing (`legacy`): the saga adds nothing to it, and it behaves as it always did.
 */

/** Where a fact of the scope is: in the saga or in the book. */
export type SagaScopeKind = "saga" | "book";

/** Where an item comes from: the repository (`saga:<uid>` or `book:<uid>`) and its path in it. */
export interface SagaProvenance {
  repository: string;
  path: string;
}

/** An entity of the canon as the volume sees it. */
export interface SagaCanonItem {
  /** `saga:<uid>/<kind>:<slug>` or `book:<uid>/<kind>:<slug>`. */
  ref: string;
  kind: CanonKind;
  slug: string;
  name: string;
  scope: SagaScopeKind;
  provenance: SagaProvenance;
  /** The saga entity a file of the book specializes (`extends`). */
  specializes?: string;
  summary?: string;
  aliases?: string[];
  /** The thresholds of the file (`known_from`, `reveal_in`), as written. */
  knownFrom?: string;
  revealIn?: string;
}

/** What the author must settle: two files for one fact, two locked decisions that cannot both hold, a decision that goes against the other side's. */
export type SagaConflictKind = "duplicate_entity" | "lock_conflict" | "decision_divergence";

/**
 * - `same_slug`: a file of the book has the kind and the slug of a saga entity without extending it.
 * - `avoid`: one decision has a phrase the other forbids.
 * - `scope`: two locked decisions are about the same chapter, file or secret.
 * - `overrides`: the book's decision says it overrides the saga's.
 * - `locked_exception`: a locked decision of the book is declared an exception (an exception stays open).
 */
export type SagaConflictReason = "same_slug" | "avoid" | "scope" | "overrides" | "locked_exception";

/** What only the author settles: the agents are told it, and never settle it themselves. */
export interface SagaConflict {
  kind: SagaConflictKind;
  reason: SagaConflictReason;
  /** The saga's first, then the book's. */
  refs: string[];
  /** The paths of the two files, each in its repository (see `provenance`), in the order of `refs`. */
  paths: string[];
  provenance: SagaProvenance[];
  /** `avoid`: the phrase found. */
  phrase?: string;
  /** In English. */
  message: string;
  needsAuthor: true;
}

/** A decision of the saga or of the book, with where it is written and how it stands to the other side. */
export interface SagaScopedDecision extends BibleDecision {
  /** `saga:<uid>/decision:<id>` or `book:<uid>/decision:<id>`. */
  ref: string;
  scope: SagaScopeKind;
  provenance: SagaProvenance;
  /** A decision of the book: the saga decisions it says it overrides (`overrides`). */
  overrides?: string[];
  /** A decision of the book: the saga decisions it is a local exception of (`exception_of`). */
  exceptionOf?: string[];
  /** A decision of the saga: the decisions of this book that are allowed exceptions of it, for this book only. */
  exceptions?: string[];
}

/** The files of the two repositories, as the host loaded them (path → content). */
export interface SagaScopeInput {
  /** `null` for a book without a saga. */
  saga: { manifest: SagaManifest; files: ReadonlyMap<string, string> } | null | undefined;
  book: { uid?: string | null; files: ReadonlyMap<string, string> };
}

/** What the volume inherits, and what the author must settle. */
export interface SagaScopeResolution {
  /** A book without a saga: nothing is inherited, nothing is in conflict, everything is as it always was. */
  legacy: boolean;
  /** `saga:<uid>`. */
  saga?: string;
  /** `book:<uid>`. */
  book?: string;
  /** Whether the manifest lists the book: only a member inherits. */
  member: boolean;
  /** The canon of the saga (when a member) and of the book, by kind, the saga's first. */
  canon: SagaCanonItem[];
  conflicts: SagaConflict[];
  decisions: { saga: SagaScopedDecision[]; book: SagaScopedDecision[] };
  /** In English. */
  problems: string[];
}

const CANON_ENTRIES = Object.entries(CANON_DIRECTORIES) as Array<[CanonKind, string]>;
const KIND_ORDER = new Map(CANON_ENTRIES.map(([kind], index) => [kind, index]));
const SUMMARY_MAX_CHARS = 240;

function canonKindOf(path: string): CanonKind | null {
  if (!path.endsWith(".md")) return null;
  for (const [kind, directory] of CANON_ENTRIES) {
    if (path.startsWith(`${directory}/`) && !path.slice(directory.length + 1).includes("/")) return kind;
  }
  return null;
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function emptyResolution(legacy: boolean, extra: Partial<SagaScopeResolution> = {}): SagaScopeResolution {
  return { legacy, member: false, canon: [], conflicts: [], decisions: { saga: [], book: [] }, problems: [], ...extra };
}

interface CanonFile {
  item: SagaCanonItem;
  extendsValue: unknown;
  unreadable: boolean;
}

function firstLine(body: string): string | undefined {
  const line = body.split(/\r?\n/).map((entry) => entry.replace(/^#+\s*/, "").trim()).find((entry) => entry && !entry.startsWith("---"));
  return line ? clipText(line, SUMMARY_MAX_CHARS) : undefined;
}

/** The canon files of a repository, in the order of their paths. */
function readCanon(files: ReadonlyMap<string, string>, scope: SagaScopeKind, repository: string, problems: string[]): CanonFile[] {
  const read: CanonFile[] = [];
  for (const path of [...files.keys()].sort()) {
    const kind = canonKindOf(path);
    if (!kind) continue;
    const slug = path.slice(path.lastIndexOf("/") + 1, -".md".length);
    const ref = `${repository}/${kind}:${slug}`;
    if (!readRef(ref).ref) {
      problems.push(`${repository} ${path}: the name of the file cannot be referenced (${kind}:${slug}); rename it`);
      continue;
    }
    const document = parseMarkdown(files.get(path) ?? "");
    if (document.error) problems.push(`${repository} ${path}: the frontmatter cannot be read (${document.error})`);
    const frontmatter = document.error ? {} : document.frontmatter;
    const summary = frontmatterString(frontmatter, "summary") ?? frontmatterString(frontmatter, "background_summary") ?? frontmatterString(frontmatter, "function_in_book") ?? firstLine(document.body);
    const aliases = frontmatterList(frontmatter, "aliases");
    const knownFrom = frontmatterString(frontmatter, "known_from");
    const revealIn = frontmatterString(frontmatter, "reveal_in");
    read.push({
      item: {
        ref,
        kind,
        slug,
        name: frontmatterString(frontmatter, "name") ?? frontmatterString(frontmatter, "title") ?? slugToTitle(slug),
        scope,
        provenance: { repository, path },
        ...(summary ? { summary: clipText(summary, SUMMARY_MAX_CHARS) } : {}),
        ...(aliases.length ? { aliases } : {}),
        ...(knownFrom ? { knownFrom } : {}),
        ...(revealIn ? { revealIn } : {}),
      },
      extendsValue: frontmatter.extends,
      unreadable: Boolean(document.error),
    });
  }
  return read;
}

/** The saga entity an `extends` names, or why it cannot be one. */
function extendsTarget(value: unknown, sagaUid: string, kind: CanonKind): { ref?: string; problem?: string } {
  const shown = typeof value === "string" ? value.trim() : JSON.stringify(value);
  const ref = readRef(value).ref;
  const expected = `saga:${sagaUid}/${kind}:<slug>`;
  if (!ref || !ref.scope) return { problem: `extends «${shown}» must name the saga entity as ${expected}` };
  if (ref.scope.kind !== "saga") return { problem: `extends «${shown}» names a book: only an entity of the saga can be extended (${expected})` };
  if (ref.scope.id !== sagaUid) return { problem: `extends «${shown}» names another saga than saga:${sagaUid}` };
  if (ref.segments.length !== 1 || ref.segments[0].kind !== kind) return { problem: `extends «${shown}» must name a ${kind} of the saga (${expected})` };
  return { ref: `saga:${sagaUid}/${kind}:${ref.segments[0].id}` };
}

function normalizedText(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[«»"'“”‘’]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

/** The phrase of `forbidding` (its `avoid`) that the text of `decision` has. */
function forbiddenPhrase(forbidding: BibleDecision, decision: BibleDecision): string | undefined {
  const text = normalizedText(decision.decision);
  return forbidding.avoid.find((phrase) => {
    const wanted = normalizedText(phrase);
    return wanted.length >= 3 && text.includes(wanted);
  });
}

function sharedScope(left: BibleDecision, right: BibleDecision): string | undefined {
  const chapter = left.chapters.find((entry) => right.chapters.includes(entry));
  if (chapter !== undefined) return `chapter ${chapter}`;
  const file = left.files.find((entry) => right.files.includes(entry));
  if (file !== undefined) return `file ${file}`;
  const secret = left.secrets.find((entry) => right.secrets.includes(entry));
  return secret !== undefined ? `secret ${secret}` : undefined;
}

/** The saga decisions a key of a decision of the book names (`d-001`, `decision:d-001`, `saga:<uid>/decision:d-001`), as references. */
function decisionTargets(value: unknown, sagaRef: string, where: string, key: string, problems: string[]): string[] {
  if (value === undefined || value === null || value === "") return [];
  const items = Array.isArray(value) ? value : [value];
  const targets: string[] = [];
  for (const item of items) {
    const text = typeof item === "string" || typeof item === "number" ? String(item).trim() : "";
    const ref = readRef(text.includes(":") ? text : `decision:${text}`).ref;
    const segment = ref?.segments.length === 1 && ref.segments[0].kind === "decision" ? ref.segments[0] : undefined;
    if (!ref || !segment || (ref.scope && ref.scope.kind !== "saga")) {
      problems.push(`${where}: ${key} «${text}» must name a decision of the saga (${sagaRef}/decision:<id>)`);
      continue;
    }
    if (ref.scope && `saga:${ref.scope.id}` !== sagaRef) {
      problems.push(`${where}: ${key} «${text}» names another saga than ${sagaRef}`);
      continue;
    }
    const target = `${sagaRef}/decision:${segment.id}`;
    if (!targets.includes(target)) targets.push(target);
  }
  return targets;
}

function scopedDecisions(content: string | undefined, scope: SagaScopeKind, repository: string, problems: string[], unreadable: string[]): { decisions: SagaScopedDecision[]; raw: Map<string, Record<string, unknown>> } {
  const reading = readBibleDecisions(content);
  if (reading.problems.length) {
    const problem = `${repository} ${BIBLE_DECISIONS_FILE}: ${reading.problems.join("; ")}`;
    problems.push(problem);
    unreadable.push(problem);
  }
  const raw = new Map<string, Record<string, unknown>>();
  const document = parseMarkdown(content ?? "");
  if (!document.error && Array.isArray(document.frontmatter.decisions)) {
    for (const item of document.frontmatter.decisions) {
      if (isMapping(item) && (typeof item.id === "string" || typeof item.id === "number") && !raw.has(String(item.id).trim())) raw.set(String(item.id).trim(), item);
    }
  }
  const provenance: SagaProvenance = { repository, path: BIBLE_DECISIONS_FILE };
  const decisions = reading.value.decisions.map((decision): SagaScopedDecision => {
    const ref = `${repository}/decision:${decision.id}`;
    if (!readRef(ref).ref) problems.push(`${repository} ${BIBLE_DECISIONS_FILE}: the decision id «${decision.id}» cannot be referenced`);
    return { ...decision, ref, scope, provenance: { ...provenance } };
  });
  return { decisions, raw };
}

function conflictBetween(kind: SagaConflictKind, reason: SagaConflictReason, saga: SagaScopedDecision, book: SagaScopedDecision, message: string, phrase?: string): SagaConflict {
  return {
    kind,
    reason,
    refs: [saga.ref, book.ref],
    paths: [saga.provenance.path, book.provenance.path],
    provenance: [{ ...saga.provenance }, { ...book.provenance }],
    ...(phrase ? { phrase } : {}),
    message,
    needsAuthor: true,
  };
}

function lockMessage(reason: SagaConflictReason, saga: SagaScopedDecision, book: SagaScopedDecision, detail: string | undefined): string {
  const theirs = `the locked decision ${saga.ref} of the saga («${saga.decision}»)`;
  const ours = `the locked decision ${book.ref} of this book («${book.decision}»)`;
  const settle = `only the author settles which holds: change one of them, or make the book's an open exception for this book only («exception_of: ${saga.ref}»)`;
  switch (reason) {
    case "avoid":
      return `${ours[0].toUpperCase()}${ours.slice(1)} has «${detail}», which ${theirs} forbids: ${settle}.`;
    case "overrides":
      return `${ours[0].toUpperCase()}${ours.slice(1)} says it overrides ${theirs}: a book cannot override its saga on its own; ${settle}.`;
    case "locked_exception":
      return `${ours[0].toUpperCase()}${ours.slice(1)} is declared an exception of ${theirs}, but an exception stays open and binds this book only: the author decides whether to open it or to change the saga's.`;
    default:
      return `${theirs[0].toUpperCase()}${theirs.slice(1)} and ${ours} are both about the ${detail}: the author confirms they agree, or changes one of them.`;
  }
}

function resolve(input: SagaScopeInput): { resolution: SagaScopeResolution; unreadable: string[] } {
  const unreadable: string[] = [];
  const rawUid = typeof input.book.uid === "string" ? input.book.uid.trim() : "";
  if (!input.saga) return { resolution: emptyResolution(true, isUid(rawUid, "book") ? { book: `book:${rawUid}` } : {}), unreadable };
  const manifest = input.saga.manifest;
  const problems: string[] = [];
  const sagaValid = isUid(manifest.uid, "saga");
  const sagaRef = sagaValid ? `saga:${manifest.uid}` : undefined;
  if (!sagaValid) problems.push(`the saga has no valid uid (sg-…): nothing of it is inherited`);
  if (!isUid(rawUid, "book")) {
    problems.push("the book has no valid uid (bk-…): it cannot be a member of a saga, and inherits nothing from it");
    return { resolution: emptyResolution(false, { ...(sagaRef ? { saga: sagaRef } : {}), problems }), unreadable };
  }
  const bookRef = `book:${rawUid}`;
  const member = Boolean(sagaRef) && manifest.books.some((entry) => entry.ref === bookRef);
  if (sagaRef && !member) problems.push(`${sagaRef} does not list ${bookRef}: the book is not a member of the saga, and inherits nothing from it`);

  // The canon: the saga's (for a member) and the book's, each from its own repository.
  const sagaFiles = member && sagaRef ? readCanon(input.saga.files, "saga", sagaRef, problems) : [];
  const bookFiles = readCanon(input.book.files, "book", bookRef, problems);
  const conflicts: SagaConflict[] = [];
  const sagaByRef = new Map(sagaFiles.map((file) => [file.item.ref, file.item]));
  for (const file of bookFiles) {
    const item = file.item;
    let specializes: string | undefined;
    if (member && sagaRef && !file.unreadable && file.extendsValue !== undefined && file.extendsValue !== null && file.extendsValue !== "") {
      const target = extendsTarget(file.extendsValue, manifest.uid, item.kind);
      if (target.problem) problems.push(`${bookRef} ${item.provenance.path}: ${target.problem}`);
      else if (target.ref && !sagaByRef.has(target.ref)) problems.push(`${bookRef} ${item.provenance.path}: extends ${target.ref}, which the saga does not have`);
      else specializes = target.ref;
    }
    if (specializes) item.specializes = specializes;
    const same = member && sagaRef ? sagaByRef.get(`${sagaRef}/${item.kind}:${item.slug}`) : undefined;
    if (same && specializes !== same.ref) {
      conflicts.push({
        kind: "duplicate_entity",
        reason: "same_slug",
        refs: [same.ref, item.ref],
        paths: [same.provenance.path, item.provenance.path],
        provenance: [{ ...same.provenance }, { ...item.provenance }],
        message: `The ${item.kind} «${item.slug}» has its canonical file in the saga (${sagaRef} ${same.provenance.path}) and this book has another file with the same name (${bookRef} ${item.provenance.path}) that does not declare «extends: ${same.ref}»: keep one fact in one file. The author removes the book's copy, renames it, or declares it a specialization of the saga's.`,
        needsAuthor: true,
      });
    }
  }
  const canon = [...sagaFiles, ...bookFiles].map((file) => file.item).sort((left, right) =>
    (KIND_ORDER.get(left.kind) ?? 0) - (KIND_ORDER.get(right.kind) ?? 0)
    || (left.scope === right.scope ? 0 : left.scope === "saga" ? -1 : 1)
    || (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0));

  // The decisions: both bind; what the book says of the saga's is checked against them.
  const sagaSide = member && sagaRef ? scopedDecisions(input.saga.files.get(BIBLE_DECISIONS_FILE), "saga", sagaRef, problems, unreadable) : { decisions: [], raw: new Map<string, Record<string, unknown>>() };
  const bookSide = scopedDecisions(input.book.files.get(BIBLE_DECISIONS_FILE), "book", bookRef, problems, unreadable);
  const sagaDecisions = sagaSide.decisions;
  const bookDecisions = bookSide.decisions.map((decision): SagaScopedDecision => {
    if (!member || !sagaRef) return decision;
    const raw = bookSide.raw.get(decision.id) ?? {};
    const where = `${decision.ref}`;
    const overrides = decisionTargets(raw.overrides, sagaRef, where, "overrides", problems);
    const exceptionOf = decisionTargets(raw.exception_of, sagaRef, where, "exception_of", problems);
    for (const target of [...overrides, ...exceptionOf]) {
      if (!sagaDecisions.some((entry) => entry.ref === target)) problems.push(`${where} names ${target}, which the saga does not have`);
    }
    return { ...decision, ...(overrides.length ? { overrides } : {}), ...(exceptionOf.length ? { exceptionOf } : {}) };
  });
  const exceptions = new Map<string, string[]>();
  for (const book of bookDecisions) {
    for (const saga of sagaDecisions) {
      const exception = book.exceptionOf?.includes(saga.ref) ?? false;
      const override = book.overrides?.includes(saga.ref) ?? false;
      const bookLocked = book.status === "locked";
      const sagaLocked = saga.status === "locked";
      if (!bookLocked && exception) {
        exceptions.set(saga.ref, [...(exceptions.get(saga.ref) ?? []), book.ref]);
        continue;
      }
      const restated = normalizedText(book.decision) === normalizedText(saga.decision);
      const phrase = forbiddenPhrase(saga, book) ?? forbiddenPhrase(book, saga);
      if (bookLocked && sagaLocked) {
        const scope = restated ? undefined : sharedScope(saga, book);
        const reason: SagaConflictReason | undefined = exception ? "locked_exception" : override ? "overrides" : phrase ? "avoid" : scope ? "scope" : undefined;
        if (reason) conflicts.push(conflictBetween("lock_conflict", reason, saga, book, lockMessage(reason, saga, book, reason === "avoid" ? phrase : scope), reason === "avoid" ? phrase : undefined));
        continue;
      }
      if (bookLocked !== sagaLocked && (override || phrase)) {
        const reason: SagaConflictReason = override ? "overrides" : "avoid";
        const message = `The ${bookLocked ? "locked" : "open"} decision ${book.ref} of this book («${book.decision}») goes against the ${sagaLocked ? "locked" : "open"} decision ${saga.ref} of the saga («${saga.decision}»)${reason === "avoid" ? `: «${phrase}»` : ", which it says it overrides"}. The author decides which holds${sagaLocked ? `; meanwhile the saga's binds (or the book's may become an open exception: «exception_of: ${saga.ref}»)` : ""}.`;
        conflicts.push(conflictBetween("decision_divergence", reason, saga, book, message, reason === "avoid" ? phrase : undefined));
      }
    }
  }
  const sagaScoped = sagaDecisions.map((decision) => (exceptions.has(decision.ref) ? { ...decision, exceptions: exceptions.get(decision.ref) as string[] } : decision));
  return {
    resolution: { legacy: false, ...(sagaRef ? { saga: sagaRef } : {}), book: bookRef, member, canon, conflicts, decisions: { saga: sagaScoped, book: bookDecisions }, problems },
    unreadable,
  };
}

/** What the volume inherits from its saga and what the author must settle, from the files of the two repositories. Pure: the files are not changed. */
export function resolveSagaScope(input: SagaScopeInput): SagaScopeResolution {
  return resolve(input).resolution;
}

/**
 * The scope as a constraint an agent may trust: when the decisions of the saga or of the book cannot be read (`bible/decisions.md`), it is a refusal
 * (`FrontmatterError`), never a scope without its locked decisions.
 */
export function requireSagaScope(input: SagaScopeInput, language?: string): SagaScopeResolution {
  const { resolution, unreadable } = resolve(input);
  if (unreadable.length) throw new FrontmatterError(BIBLE_DECISIONS_FILE, unreadable.join("; "), undefined, language);
  return resolution;
}

/** What a reference names in the scope of the volume, and how it got there. */
export interface SagaCanonLookup {
  item: SagaCanonItem;
  /** Whether it is the saga's (the book has no file of its own for it). */
  inherited: boolean;
  /** The saga entity the book's file specializes. */
  specializes?: SagaCanonItem;
  /** The book's file duplicates a saga entity: the author settles it. */
  conflict?: SagaConflict;
}

/**
 * The entity a reference of the book names (`character:mira`, `book:<uid>/character:mira`, `saga:<uid>/character:mira`): the book's own file when it has
 * one (with the saga entity it specializes, or the conflict it is in), else the saga's, which the book inherits. `null` when nothing answers.
 */
export function lookupSagaCanon(resolution: SagaScopeResolution, ref: string): SagaCanonLookup | null {
  const parsed = readRef(ref).ref;
  if (!parsed || parsed.segments.length !== 1) return null;
  const segment = parsed.segments[0];
  if (!(segment.kind in CANON_DIRECTORIES)) return null;
  const find = (scope: SagaScopeKind) => resolution.canon.find((item) => item.scope === scope && item.kind === segment.kind && item.slug === segment.id);
  if (parsed.scope?.kind === "saga") {
    if (`saga:${parsed.scope.id}` !== resolution.saga) return null;
    const item = find("saga");
    return item ? { item, inherited: true } : null;
  }
  if (parsed.scope && `book:${parsed.scope.id}` !== resolution.book) return null;
  const own = find("book");
  if (own) {
    const specializes = own.specializes ? resolution.canon.find((item) => item.ref === own.specializes) : undefined;
    const conflict = resolution.conflicts.find((entry) => entry.kind === "duplicate_entity" && entry.refs.includes(own.ref));
    return { item: own, inherited: false, ...(specializes ? { specializes } : {}), ...(conflict ? { conflict } : {}) };
  }
  const inherited = find("saga");
  return inherited ? { item: inherited, inherited: true } : null;
}

/** The files of a repository the scope reads: the manifest or `book.md`, the decisions, and the canon. Read through the store, in the order of their paths. */
export async function loadSagaScopeFiles(store: BookStore): Promise<Map<string, string>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path === SAGA_FILE || path === BOOK_FILE || path === BIBLE_DECISIONS_FILE || canonKindOf(path) !== null).sort();
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => file !== null);
  return new Map(files.map((file) => [file.path, file.content]));
}

/** A conflict in words, in English or in Italian (the language of the interface). */
export function sagaConflictText(conflict: SagaConflict, language: string): string {
  if (!isItalian(language)) return conflict.message;
  const [saga, book] = conflict.refs;
  switch (conflict.kind) {
    case "duplicate_entity":
      return `${book} ha un file con lo stesso nome di un'entità della saga (${saga}) e non dichiara «extends: ${saga}»: un fatto della saga ha un solo file, nella saga. Togli o rinomina la copia del libro, o dichiarala una specializzazione di quello della saga.`;
    case "lock_conflict":
      switch (conflict.reason) {
        case "avoid":
          return `La decisione bloccata ${book} del libro contiene «${conflict.phrase}», che la decisione bloccata ${saga} della saga vieta: decide l'autore quale vale (cambiane una, o rendi quella del libro un'eccezione aperta: «exception_of: ${saga}»).`;
        case "overrides":
          return `La decisione bloccata ${book} del libro dice di prevalere sulla decisione bloccata ${saga} della saga: un libro non può farlo da solo, decide l'autore.`;
        case "locked_exception":
          return `La decisione ${book} del libro è bloccata e dichiarata eccezione della decisione bloccata ${saga} della saga: un'eccezione resta aperta e vale solo per questo libro; decide l'autore.`;
        default:
          return `Le decisioni bloccate ${saga} della saga e ${book} del libro riguardano la stessa cosa: l'autore conferma che vanno d'accordo, o ne cambia una.`;
      }
    case "decision_divergence":
      return `La decisione ${book} del libro va contro la decisione ${saga} della saga${conflict.phrase ? ` («${conflict.phrase}»)` : ""}: decide l'autore quale vale.`;
  }
}
