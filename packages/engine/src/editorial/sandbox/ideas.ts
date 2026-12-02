import { parseDocument } from "yaml";
import type { BookStore } from "../../book/store.js";
import { wildcardStableId } from "../../wildcards/ideas.js";
import { IDEAS_JOURNAL_FILE, appendIdeasJournal, parseIdeasJournal, type IdeasJournalEntry, type IdeasJournalIdea } from "../../wildcards/journal.js";
import { IDEAS_ARCHIVE_FILE, readIdeasArchive } from "../memory/archive.js";
import { IDEA_MEMORY_KEYS, readIdeaMemory, withIdeaMemory } from "../memory/record.js";
import { sandboxManifestChange, withSandboxHistory, type SandboxActor, type SandboxManifest } from "./manifest.js";
import { actorOf, requireSandbox } from "./shared.js";
import { sandboxBookStore } from "./store.js";
import { SandboxError, sandboxText } from "./texts.js";

/**
 * A sandbox has a memory of its own (its `bible/ideas.yml`, its `editorial/memory/`): what its runs proposed and decided never reaches the book
 * by itself. An idea goes into the book's memory only by the author's explicit choice, one by one, with its provenance (`imported_from:
 * sandbox:<id>`), and as a proposal: the sandbox's decision on it (accepted, rejected…) and its history stay the sandbox's, never the book's.
 */

/** Ideas imported at once. */
export const SANDBOX_IMPORT_MAX_IDEAS = 200;

const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const MEMORY_KEYS: ReadonlySet<string> = new Set(IDEA_MEMORY_KEYS);

/** When and by whom ideas are imported. */
export interface ImportSandboxIdeasOptions {
  now: Date;
  by?: SandboxActor;
  language?: string;
}

/** An idea that was not imported, and why: not in the sandbox's journal, or already in the book's memory. */
export interface SandboxIdeaRefusal {
  id: string;
  code: "not_found" | "already_in_book";
  message: string;
}

/** What an import did: the ideas copied into the book's memory, the ones refused, and the sandbox with the import recorded. */
export interface ImportSandboxIdeasResult {
  imported: string[];
  refused: SandboxIdeaRefusal[];
  manifest: SandboxManifest;
}

/** Why a journal cannot be read (`null`: it can, or it is empty): a journal that cannot be read is never taken for an empty one, nor written over. */
function journalProblem(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const document = parseDocument(raw, { uniqueKeys: false, prettyErrors: false });
    if (document.errors.length) return `${IDEAS_JOURNAL_FILE} is not valid YAML (${document.errors[0].message.split("\n")[0]})`;
    const data: unknown = document.toJS({ maxAliasCount: 0 });
    if (data === null || data === undefined) return null;
    if (typeof data !== "object" || Array.isArray(data)) return `${IDEAS_JOURNAL_FILE} is not a mapping of keys`;
    const entries = (data as Record<string, unknown>).entries;
    return entries !== undefined && entries !== null && !Array.isArray(entries) ? `entries of ${IDEAS_JOURNAL_FILE} is not a list` : null;
  } catch (error) {
    return `${IDEAS_JOURNAL_FILE} cannot be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

/** The consultation of the book that holds the ideas imported from one consultation of a sandbox: the same one each time (an import is idempotent). */
function importEntryId(sandboxId: string, entryId: string): string {
  const plain = `sandbox:${sandboxId}:${entryId}`;
  return ENTRY_ID.test(plain) ? plain : `sandbox:${sandboxId}:${wildcardStableId(entryId)}`;
}

/** The idea as the book takes it: its own text and authors, proposed, without the sandbox's decision, history, cluster or implementation. */
function importedIdea(idea: IdeasJournalIdea, sandboxId: string, at: string): IdeasJournalIdea {
  const memo = readIdeaMemory(idea).value;
  const { decision: _decision, extra, ...rest } = idea;
  const own = Object.fromEntries(Object.entries(extra ?? {}).filter(([key]) => !MEMORY_KEYS.has(key)));
  const proposal = withIdeaMemory({ ...rest, ...(Object.keys(own).length ? { extra: own } : {}) } as IdeasJournalIdea, {
    role: memo.role,
    status: "proposed",
    fingerprint: memo.fingerprint,
    target_refs: memo.target_refs,
    authors: memo.authors,
  });
  return { ...proposal, extra: { ...(proposal.extra ?? {}), imported_from: `sandbox:${sandboxId}`, imported_at: at } };
}

/**
 * Copies the chosen ideas of a sandbox's journal into the book's journal (see the module), each consultation of the sandbox into one consultation
 * of the book that says where it came from (`imported_from`, `sandbox_entry`) and names no run of the sandbox; never the others, never the
 * sandbox's decisions. An idea the book's memory already has (its journal or its archive) is refused, as one the sandbox does not have. One
 * commit: the book's journal and the sandbox's record of the import. A journal or an archive that cannot be read refuses the import (`unreadable`).
 */
export async function importSandboxIdeas(store: BookStore, id: string, ideaIds: readonly string[], options: ImportSandboxIdeasOptions): Promise<ImportSandboxIdeasResult> {
  const language = options.language;
  const { manifest, hash } = await requireSandbox(store, id, language);
  const by = actorOf(options.by, language);
  const wanted = [...new Set(ideaIds)];
  if (!wanted.length) throw new SandboxError("invalid", sandboxText("no_ideas", language));
  if (wanted.length > SANDBOX_IMPORT_MAX_IDEAS) throw new SandboxError("invalid", sandboxText("too_many_ideas", language, SANDBOX_IMPORT_MAX_IDEAS));

  const [own, book, archive] = await Promise.all([sandboxBookStore(store, id, { language }).read(IDEAS_JOURNAL_FILE), store.read(IDEAS_JOURNAL_FILE), store.read(IDEAS_ARCHIVE_FILE)]);
  const ownProblem = journalProblem(own?.content);
  if (ownProblem) throw new SandboxError("unreadable", sandboxText("sandbox_memory_unreadable", language, ownProblem), IDEAS_JOURNAL_FILE);
  const bookProblem = journalProblem(book?.content);
  if (bookProblem) throw new SandboxError("unreadable", sandboxText("book_memory_unreadable", language, bookProblem), IDEAS_JOURNAL_FILE);
  const archived = readIdeasArchive(archive?.content);
  if (archived.problems.length) throw new SandboxError("unreadable", sandboxText("book_memory_unreadable", language, archived.problems.join("; ")), IDEAS_ARCHIVE_FILE);

  const bookJournal = parseIdeasJournal(book?.content);
  const known = new Set([...bookJournal.entries.flatMap((entry) => entry.ideas.map((idea) => idea.id)), ...archived.value.records.map((record) => record.id)]);
  const found = new Map<string, { entry: IdeasJournalEntry; idea: IdeasJournalIdea }>();
  for (const entry of parseIdeasJournal(own?.content).entries) for (const idea of entry.ideas) if (!found.has(idea.id)) found.set(idea.id, { entry, idea });

  const at = options.now.toISOString();
  const refused: SandboxIdeaRefusal[] = [];
  const groups = new Map<string, { entry: IdeasJournalEntry; ideas: IdeasJournalIdea[] }>();
  const imported: string[] = [];
  for (const ideaId of wanted) {
    const hit = found.get(ideaId);
    if (!hit) refused.push({ id: ideaId, code: "not_found", message: sandboxText("idea_not_found", language, ideaId) });
    else if (known.has(ideaId)) refused.push({ id: ideaId, code: "already_in_book", message: sandboxText("idea_in_book", language, ideaId) });
    else {
      const group = groups.get(hit.entry.id) ?? { entry: hit.entry, ideas: [] };
      group.ideas.push(importedIdea(hit.idea, id, at));
      groups.set(hit.entry.id, group);
      imported.push(ideaId);
    }
  }
  if (!imported.length) return { imported, refused, manifest };

  let content: string | null = book?.content ?? null;
  for (const { entry, ideas } of groups.values()) {
    const consultation: IdeasJournalEntry = {
      id: importEntryId(id, entry.id),
      at,
      by: by === "autopilot" ? "autopilot" : "author",
      target: entry.target,
      ...(entry.preset ? { preset: entry.preset } : {}),
      voices: [...new Set(ideas.map((idea) => idea.persona.slug).filter(Boolean))].slice(0, 20),
      ideas,
      extra: { imported_from: `sandbox:${id}`, imported_by: by, sandbox_entry: entry.id },
    };
    content = appendIdeasJournal(content, consultation, options.now);
  }
  // Every idea chosen must be in what is written: the journal never loses one in silence.
  const written = new Set(parseIdeasJournal(content).entries.flatMap((entry) => entry.ideas.map((idea) => idea.id)));
  const lost = imported.filter((ideaId) => !written.has(ideaId));
  if (lost.length) throw new SandboxError("invalid", sandboxText("import_lost", language, lost.join(", ")), IDEAS_JOURNAL_FILE);

  const next = withSandboxHistory(manifest, { action: "imported-ideas", at, by, ideas: imported });
  await store.commit([{ path: IDEAS_JOURNAL_FILE, content: content ?? "", expectedHash: book?.hash ?? null }, sandboxManifestChange(next, { hash })], `Sandbox ${id}: ${imported.length} idea(s) imported into the book's memory`);
  return { imported, refused, manifest: next };
}
