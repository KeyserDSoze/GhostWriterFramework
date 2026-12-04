import type { BibleDecision } from "../book/bible.js";
import { guardSecret, stricterMark, type MemorySecretRule } from "./patch.js";
import { MEMORY_ENTRY_MAX_CHARS, memoryText, type BookMemory, type MemoryEntry, type MemorySecretMark } from "./model.js";

/**
 * The parts of the memory that need no model: the locked decisions of the Bible (the `decisions` section is theirs: an entry for each, by id, never the ideas of the register)
 * and the marks of the secrets (re-read from the secrets as they are now: a threshold that moves moves the mark of every entry that depends on it).
 */

export interface DeterministicSync {
  memory: BookMemory;
  added: string[];
  modified: string[];
  removed: string[];
  /** Entries whose secret mark changed. */
  remarked: string[];
}

function markOf(decision: BibleDecision, text: string, rules: readonly MemorySecretRule[]): MemorySecretMark | undefined {
  let mark = guardSecret(text, decision.secrets.map((slug) => `secret:${slug}`), rules);
  for (const slug of decision.secrets) {
    const rule = rules.find((entry) => entry.slug === slug);
    mark = stricterMark(mark, { id: slug, from: rule ? rule.threshold : null });
  }
  return mark;
}

const decisionRef = (id: string) => `decision:${id}`;

export function syncDecisionEntries(memory: BookMemory, decisions: readonly BibleDecision[], rules: readonly MemorySecretRule[], now: Date): DeterministicSync {
  const at = now.toISOString();
  const entries: MemoryEntry[] = memory.entries.map((entry) => ({ ...entry }));
  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];
  let nextId = memory.nextId;
  const current = new Set(decisions.map((decision) => decisionRef(decision.id)));
  for (const decision of decisions) {
    const ref = decisionRef(decision.id);
    const text = memoryText(decision.decision, MEMORY_ENTRY_MAX_CHARS);
    if (!text) continue;
    const from = Math.max(0, ...decision.chapters);
    const secret = markOf(decision, text, rules);
    const refs = [ref, ...decision.secrets.map((slug) => `secret:${slug}`)];
    const entry = entries.find((item) => item.section === "decisions" && item.refs.includes(ref));
    if (!entry) {
      const id = `m-${String(nextId).padStart(3, "0")}`;
      nextId += 1;
      entries.push({ id, section: "decisions", text, tier: "compact", refs, from, ...(secret ? { secret } : {}), earlier: [], pinned: false, excluded: false, by: "ai", at });
      added.push(id);
      continue;
    }
    if (entry.pinned || entry.excluded || entry.by === "author") continue;
    const sameMark = JSON.stringify(entry.secret ?? null) === JSON.stringify(secret ?? null);
    if (entry.text !== text || entry.from !== from || !sameMark || entry.refs.join() !== refs.join()) {
      entry.text = text;
      entry.from = from;
      entry.refs = refs;
      if (secret) entry.secret = secret;
      else delete entry.secret;
      entry.at = at;
      modified.push(entry.id);
    }
  }
  const kept = entries.filter((entry) => {
    if (entry.section !== "decisions" || entry.pinned || entry.by === "author") return true;
    const ref = entry.refs.find((item) => item.startsWith("decision:"));
    if (!ref || current.has(ref)) return true;
    removed.push(entry.id);
    return false;
  });
  const changed = added.length + modified.length + removed.length > 0;
  return { memory: changed ? { ...memory, entries: kept, nextId, updatedAt: at } : memory, added, modified, removed, remarked: [] };
}

/** Re-reads the secret marks: an entry whose mark names a secret takes that secret's threshold now, and one that states a secret without a mark gets it. Never loosens what states a secret. */
export function syncSecretMarks(memory: BookMemory, rules: readonly MemorySecretRule[], now: Date): DeterministicSync {
  const remarked: string[] = [];
  const retarget = (mark: MemorySecretMark | undefined): MemorySecretMark | undefined => {
    if (!mark) return mark;
    const rule = rules.find((entry) => entry.slug === mark.id);
    return rule ? { id: rule.slug, from: rule.threshold } : mark;
  };
  const entries = memory.entries.map((entry) => {
    const own = stricterMark(retarget(entry.secret), guardSecret(entry.text, entry.refs, rules));
    const earlier = entry.earlier.map((version) => {
      const mark = stricterMark(retarget(version.secret), guardSecret(version.text, version.refs, rules));
      return JSON.stringify(mark ?? null) === JSON.stringify(version.secret ?? null) ? version : { ...version, ...(mark ? { secret: mark } : { secret: undefined }) };
    });
    const changedEarlier = earlier.some((version, index) => version !== entry.earlier[index]);
    if (JSON.stringify(own ?? null) === JSON.stringify(entry.secret ?? null) && !changedEarlier) return entry;
    remarked.push(entry.id);
    const next: MemoryEntry = { ...entry, earlier };
    if (own) next.secret = own;
    else delete next.secret;
    return next;
  });
  return { memory: remarked.length ? { ...memory, entries, updatedAt: now.toISOString() } : memory, added: [], modified: [], removed: [], remarked };
}
