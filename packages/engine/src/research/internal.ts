import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import type { ResearchInternalKind } from "./types.js";

/** One excerpt of the book's own material an internal research reads: where it is (the file and the hash it was read with), its kind and its text. */
export interface ResearchExcerpt {
  path: string;
  hash?: string;
  kind: ResearchInternalKind;
  title: string;
  text: string;
  secret?: boolean;
}

/**
 * The book's sources an internal research may read, lent by the host: a search over the kinds it is given, and nothing else. Never the network,
 * never the manuscript (chapters and drafts are not sources of a research), the secrets only when they are allowed.
 */
export interface ResearchInternalSources {
  search(query: string, options: { kinds: readonly ResearchInternalKind[]; secrets: boolean; limit: number; maxChars?: number; signal?: AbortSignal }): Promise<ResearchExcerpt[]>;
}

const CANON_DIRECTORIES = ["characters/", "locations/", "factions/", "items/", "timelines/", "timeline/", "secrets/"];

/** The kind of the book's material a file is, or `null` for what is never an internal source (the manuscript, drafts, the run's state, anything else). */
export function internalKindOf(path: string): ResearchInternalKind | null {
  if (!path.endsWith(".md")) return null;
  if (CANON_DIRECTORIES.some((directory) => path.startsWith(directory))) return "canon";
  if (path.startsWith("bible/") || path === "story-design.md" || path === "context.md") return "bible";
  if (path.startsWith("outline/") || path === "plot.md") return "outline";
  if (path.startsWith("research/")) return "research";
  if (path.startsWith("notes/") || path === "notes.md") return "notes";
  if (path.startsWith("guidelines/")) return "guidelines";
  return null;
}

const words = (text: string): string[] => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);

/** The part of a text around the words of the question that appear most densely in it, within `max` characters. */
function excerptOf(text: string, terms: ReadonlySet<string>, max: number): string {
  if (text.length <= max) return text;
  const paragraphs = text.split(/\n{2,}/);
  const scored = paragraphs.map((paragraph, index) => ({ index, score: words(paragraph).filter((word) => terms.has(word)).length }));
  const best = scored.sort((left, right) => right.score - left.score || left.index - right.index)[0]?.index ?? 0;
  let out = paragraphs[best];
  for (let step = 1; out.length < max && (best - step >= 0 || best + step < paragraphs.length); step += 1) {
    if (best + step < paragraphs.length && out.length + paragraphs[best + step].length + 2 <= max) out = `${out}\n\n${paragraphs[best + step]}`;
    if (best - step >= 0 && out.length + paragraphs[best - step].length + 2 <= max) out = `${paragraphs[best - step]}\n\n${out}`;
  }
  return out.slice(0, max);
}

/**
 * The book's sources over its store: the files of the kinds asked (`internalKindOf`), the secrets only when allowed (a file of `secrets/`, or any
 * file whose frontmatter says `type: secret`), ranked by how many words of the question they share, cut to an excerpt each. It reads the store and
 * nothing else.
 */
export function bookInternalSources(store: BookStore): ResearchInternalSources {
  return {
    async search(query, options) {
      const kinds = new Set(options.kinds);
      const entries = (await store.list()).filter((entry) => {
        const kind = internalKindOf(entry.path);
        return kind !== null && kinds.has(kind) && (options.secrets || !entry.path.startsWith("secrets/"));
      });
      options.signal?.throwIfAborted();
      const files = store.readMany ? await store.readMany(entries.map((entry) => entry.path)) : (await Promise.all(entries.map((entry) => store.read(entry.path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
      const terms = new Set(words(query));
      const maxChars = options.maxChars ?? 1_500;
      const ranked: Array<ResearchExcerpt & { score: number }> = [];
      for (const file of files) {
        const document = parseMarkdown(file.content);
        const secret = file.path.startsWith("secrets/") || document.frontmatter.type === "secret";
        if (secret && !options.secrets) continue;
        const title = [document.frontmatter.title, document.frontmatter.name].find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim() ?? file.path;
        const text = `${title}\n${document.body}`;
        const score = words(text).filter((word) => terms.has(word)).length;
        if (!score) continue;
        ranked.push({ path: file.path, hash: file.hash, kind: internalKindOf(file.path)!, title, text: excerptOf(document.body || title, terms, maxChars), ...(secret ? { secret: true } : {}), score });
      }
      return ranked.sort((left, right) => right.score - left.score || left.path.localeCompare(right.path)).slice(0, Math.max(1, options.limit)).map(({ score: _score, ...excerpt }) => excerpt);
    },
  };
}
