import { isItalian } from "../util/text.js";
import { guardSecret, type MemorySecretRule } from "./patch.js";
import {
  MEMORY_SECTIONS,
  MEMORY_SECTION_BUDGETS,
  memorySectionLabel,
  refChapters,
  type BookMemory,
  type MemoryEntry,
  type MemorySection,
} from "./model.js";

/**
 * What an agent may be told of the memory.
 * - `author`: everything the memory says now (entries not excluded and not ended). For the Director, the Brainstormer and the auditors that have the author's access.
 * - `{ threshold: n }`: what a reader may know at the end of chapter `n`: the entries (and the versions of them) that hold from a chapter up to `n`, that no secret
 *   hides at `n` (the mark the entry carries, and what the secrets of the book say of its text now), without the sources that are later chapters or hide a secret.
 *   For the Provocateurs, the Guardians without secrets and the simulated readers.
 */
export type MemoryView = "author" | { threshold: number };

export interface MemoryViewEntry {
  id: string;
  section: MemorySection;
  text: string;
  tier: MemoryEntry["tier"];
  refs: string[];
  pinned: boolean;
  /** The secret the entry depends on and its threshold: only in the author's view. */
  secret?: MemoryEntry["secret"];
}

function revealed(mark: { from: number | null } | undefined, chapter: number): boolean {
  return !mark || (mark.from !== null && mark.from <= chapter);
}

function publicRefs(refs: readonly string[], chapter: number, rules: readonly MemorySecretRule[]): string[] {
  return refs.filter((ref) => {
    if (refChapters([ref]).some((number) => number > chapter)) return false;
    const secret = /^secret:(.+)$/.exec(ref)?.[1];
    if (!secret) return true;
    const rule = rules.find((entry) => entry.slug === secret);
    return Boolean(rule) && revealed({ from: rule!.threshold }, chapter);
  });
}

/** The entries of a view, in the order of the sections. */
export function viewBookMemory(memory: BookMemory, view: MemoryView, secrets: readonly MemorySecretRule[] = []): MemoryViewEntry[] {
  const entries: MemoryViewEntry[] = [];
  for (const section of MEMORY_SECTIONS) {
    for (const entry of memory.entries) {
      if (entry.section !== section || entry.excluded) continue;
      if (view === "author") {
        if (entry.until !== undefined) continue;
        entries.push({ id: entry.id, section, text: entry.text, tier: entry.tier, refs: entry.refs, pinned: entry.pinned, ...(entry.secret ? { secret: entry.secret } : {}) });
        continue;
      }
      const chapter = view.threshold;
      const versions = [
        { text: entry.text, from: entry.from, until: entry.until, secret: entry.secret, refs: entry.refs },
        ...[...entry.earlier].reverse(),
      ];
      const seen = versions.find((version) => version.from <= chapter && (version.until === undefined || chapter < version.until) && revealed(version.secret, chapter) && revealed(guardSecret(version.text, version.refs, secrets), chapter));
      if (seen) entries.push({ id: entry.id, section, text: seen.text, tier: entry.tier, refs: publicRefs(seen.refs, chapter, secrets), pinned: entry.pinned });
    }
  }
  return entries;
}

export type MemorySize = "compact" | "extended";

export interface MemoryBlockOptions {
  view: MemoryView;
  size: MemorySize;
  language?: string;
  secrets?: readonly MemorySecretRule[];
}

export interface MemoryRendering {
  text: string;
  /** Entries left out because their section had no room left. */
  omitted: number;
  tokens: number;
}

const refLabel = (ref: string) => ref.replace(/^chapter:/, "c").replace(/^scene:/, "s").replace(/^decision:/, "");

/**
 * The memory as a block of a prompt, at the size asked: the compact size takes the entries of the compact tier (and the pinned ones) within the compact budget of each section,
 * the extended size all of them within the extended budget. Within a section the pinned entries come first, then the order of the memory. Empty text for a memory with nothing to say.
 */
export function renderBookMemoryBlock(memory: BookMemory | null | undefined, options: MemoryBlockOptions): MemoryRendering {
  const empty: MemoryRendering = { text: "", omitted: 0, tokens: 0 };
  if (!memory) return empty;
  const italian = isItalian(options.language);
  const visible = viewBookMemory(memory, options.view, options.secrets ?? []);
  const lines: string[] = [];
  let omitted = 0;
  for (const section of MEMORY_SECTIONS) {
    const budget = MEMORY_SECTION_BUDGETS[section][options.size];
    const candidates = visible.filter((entry) => entry.section === section && (options.size === "extended" || entry.tier === "compact" || entry.pinned));
    const ordered = [...candidates.filter((entry) => entry.pinned), ...candidates.filter((entry) => !entry.pinned)];
    const rows: string[] = [];
    let used = 0;
    for (const entry of ordered) {
      const row = `- ${entry.text}${entry.refs.length ? ` [${entry.refs.map(refLabel).join(", ")}]` : ""}`;
      if (used + row.length > budget) {
        omitted += 1;
        continue;
      }
      rows.push(row);
      used += row.length;
    }
    omitted += visible.filter((entry) => entry.section === section).length - candidates.length;
    if (rows.length) lines.push(`${memorySectionLabel(section, options.language)}:`, ...rows, "");
  }
  if (!lines.length) return empty;
  const scope = options.view === "author" ? (italian ? "stato attuale" : "current state") : italian ? `fino al capitolo ${options.view.threshold}` : `up to chapter ${options.view.threshold}`;
  const title = italian ? `MEMORIA DEL LIBRO (${options.size === "compact" ? "compatta" : "estesa"}, ${scope})` : `BOOK MEMORY (${options.size}, ${scope})`;
  const text = [title, ...lines].join("\n").trimEnd();
  return { text, omitted, tokens: Math.ceil(text.length / 4) };
}
