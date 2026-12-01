import { ideaFingerprint, normalizeIdeaText } from "./record.js";

/**
 * How alike two ideas are, by the words they share (Jaccard over their content words: normalized, without the common words of English and
 * Italian, each cut to its first `STEM_CHARS` letters so that «narrate» and «narrates» are one word). Similar ideas are put in a cluster, never
 * merged: similarity is not identity, and only exact duplicates (the same fingerprint) are collapsed into one idea.
 */

/** The share of content words two ideas must have in common to be similar. */
export const IDEA_SIMILARITY_THRESHOLD = 0.5;

const STEM_CHARS = 5;
const MIN_WORD_CHARS = 2;

const STOP_WORDS: ReadonlySet<string> = new Set([
  // English
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "has", "have", "he", "her", "his", "in", "into", "is", "it", "its", "let", "of", "on", "or",
  "own", "she", "so", "that", "the", "their", "them", "then", "there", "they", "this", "to", "was", "we", "were", "what", "when", "which", "who", "will", "with", "you",
  // Italian
  "al", "alla", "alle", "agli", "ai", "che", "chi", "con", "da", "dal", "dalla", "dei", "del", "della", "delle", "di", "e", "gli", "ha", "il", "in", "la", "le", "lo",
  "ma", "nel", "nella", "non", "per", "si", "sono", "su", "sul", "sulla", "tra", "un", "una", "uno",
]);

/** The content words of a text, as a similarity compares them. */
export function ideaContentWords(text: string): Set<string> {
  const words = new Set<string>();
  for (const word of normalizeIdeaText(text).split(" ")) {
    if (word.length < MIN_WORD_CHARS || STOP_WORDS.has(word)) continue;
    words.add(word.slice(0, STEM_CHARS));
  }
  return words;
}

function wordsOf(idea: { title?: string; idea: string }): Set<string> {
  return ideaContentWords(`${idea.title ?? ""} ${idea.idea}`);
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** How alike two sets of content words are (`ideaContentWords`), from 0 to 1: for comparing many ideas without reading their words again. */
export function contentWordsSimilarity(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  return jaccard(left, right);
}

/** How alike two ideas are, from 0 (no content word in common) to 1 (the same content words). */
export function ideaSimilarity(left: { title?: string; idea: string }, right: { title?: string; idea: string }): number {
  return jaccard(wordsOf(left), wordsOf(right));
}

/** Whether two ideas are similar (`IDEA_SIMILARITY_THRESHOLD`): they belong in one cluster, and stay two ideas. */
export function similarIdeas(left: { title?: string; idea: string }, right: { title?: string; idea: string }): boolean {
  return ideaSimilarity(left, right) >= IDEA_SIMILARITY_THRESHOLD;
}

/** The id of the cluster an idea starts: `cl-` and its fingerprint. */
export function clusterIdOf(idea: { title?: string; idea: string; fingerprint?: string }): string {
  return `cl-${idea.fingerprint && /^[0-9a-f]{16}$/.test(idea.fingerprint) ? idea.fingerprint : ideaFingerprint(idea)}`;
}

/** A group of similar ideas: its id (the cluster of its first member) and the ids of its members, in the order given. */
export interface IdeaCluster {
  id: string;
  members: string[];
}

/**
 * The clusters of a list of ideas (those of a view: every pair is compared): ideas similar to each other, directly or through another, in one
 * cluster; an idea alike to no other is in none. Deterministic: the clusters in the order of their first member.
 */
export function clusterIdeas(ideas: ReadonlyArray<{ id: string; title?: string; idea: string; fingerprint?: string }>): IdeaCluster[] {
  const parent = ideas.map((_, index) => index);
  const root = (index: number): number => {
    let at = index;
    while (parent[at] !== at) at = parent[at] = parent[parent[at]];
    return at;
  };
  const words = ideas.map(wordsOf);
  for (let left = 0; left < ideas.length; left += 1) {
    for (let right = left + 1; right < ideas.length; right += 1) {
      if (jaccard(words[left], words[right]) < IDEA_SIMILARITY_THRESHOLD) continue;
      const a = root(left);
      const b = root(right);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const groups = new Map<number, number[]>();
  ideas.forEach((_, index) => groups.set(root(index), [...(groups.get(root(index)) ?? []), index]));
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .sort(([left], [right]) => left - right)
    .map(([first, members]) => ({ id: clusterIdOf(ideas[first]), members: members.map((index) => ideas[index].id) }));
}
