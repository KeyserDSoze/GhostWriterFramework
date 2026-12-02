import { createQualityFinding, parseMarkdown, qualityTextHash, quoteAnchor, type QualityFinding, type QualityTarget } from "narrarium-engine";

type TextAnchor = NonNullable<QualityFinding["anchor"]>;

/**
 * What the auditors of a standalone Audit read: the prose of the scenes of its target (a scene, the scenes of a chapter, every scene of the book), packed
 * into the texts of their calls. Each finding anchored to a quote is placed on the scene that holds the quote (its file, its text and the hash of that
 * text), so that it follows that scene alone: an edit of another scene never makes it stale, and a new packing of the calls never loses it. A finding
 * about the text as a whole is about the whole target (a chapter, the book), with the hash of its whole text. The same texts, keyed as the engine keys
 * them (`qualityTargetKey`), are what `refreshFindingStates` and a verification compare the findings with.
 */

/** The most characters of the text of one call of an auditor (the chunks of the complete-coverage audit are as long). */
export const AUDITOR_CHUNK_CHARACTERS = 45_000;

/** One scene of the target: its file, its chapter and scene ids, its title, its prose and the hash of its prose. */
export interface AuditTextPart {
  path: string;
  chapterId: string;
  paragraphId: string;
  title: string;
  text: string;
  hash: string;
}

/** The text of one call of an auditor, and where the text of each scene lies in it. */
export interface AuditTextChunk {
  index: number;
  text: string;
  segments: Array<{ part: AuditTextPart; start: number; end: number }>;
}

export interface AuditTargetText {
  parts: AuditTextPart[];
  /** What the general findings of the target are about, with its whole text and the hash of it. */
  whole: { key: string; target: QualityTarget; text: string; hash: string };
  /** By `qualityTargetKey`: every scene, and the whole target. */
  texts: Map<string, { text: string; hash: string }>;
  chunks: AuditTextChunk[];
}

/** The prose of a scene file as the auditors read it: its body, without the frontmatter (as the engine reads a scene). */
export function sceneTextOf(content: string): string {
  return parseMarkdown(content).body.trim();
}

export function auditTextPart(input: { path: string; chapterId: string; paragraphId: string; title: string; content: string }): AuditTextPart {
  const text = sceneTextOf(input.content);
  return { path: input.path, chapterId: input.chapterId, paragraphId: input.paragraphId, title: input.title, text, hash: qualityTextHash(text) };
}

function partTarget(bookId: string, part: AuditTextPart): QualityTarget {
  return { bookId, chapterId: part.chapterId, paragraphId: part.paragraphId, sourcePath: part.path, label: part.title || part.path, hash: part.hash };
}

const header = (part: AuditTextPart, piece?: string) => `[[${part.title ? `${part.title} — ` : ""}${part.path}${piece ? ` (${piece})` : ""}]]`;
const SEPARATOR = "\n\n";

/** The prose of a scene cut where its paragraphs end, each piece at most `max` characters (a paragraph longer than that is cut where it must). */
function pieces(text: string, max: number): Array<{ text: string; offset: number }> {
  if (text.length <= max) return [{ text, offset: 0 }];
  const output: Array<{ text: string; offset: number }> = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const boundary = text.lastIndexOf(SEPARATOR, end);
      if (boundary > start) end = boundary;
    }
    output.push({ text: text.slice(start, end), offset: start });
    start = end;
    while (text.startsWith(SEPARATOR, start)) start += SEPARATOR.length;
  }
  return output;
}

/**
 * The text of a target for its auditors. A scene alone is read as it is (its quotes are anchored to it directly); the scenes of a chapter or of the book are
 * read one after the other, each under a line that names it, packed into calls of at most `maxCharacters`.
 */
export function buildAuditTargetText(input: { bookId: string; scope: "book" | "chapter" | "paragraph"; chapterId?: string; title: string; parts: AuditTextPart[]; maxCharacters?: number }): AuditTargetText {
  const max = Math.max(2_000, input.maxCharacters ?? AUDITOR_CHUNK_CHARACTERS);
  const parts = input.parts;
  const texts = new Map<string, { text: string; hash: string }>(parts.map((part) => [part.path, { text: part.text, hash: part.hash }]));
  let whole: AuditTargetText["whole"];
  if (input.scope === "paragraph" && parts.length === 1) {
    const [part] = parts;
    whole = { key: part.path, target: partTarget(input.bookId, part), text: part.text, hash: part.hash };
  } else {
    const text = parts.map((part) => `${header(part)}${SEPARATOR}${part.text}`).join(SEPARATOR);
    const hash = qualityTextHash(text);
    const target: QualityTarget = input.scope === "book" || !input.chapterId
      ? { bookId: input.bookId, label: input.title, hash }
      : { bookId: input.bookId, chapterId: input.chapterId, label: input.title, hash };
    whole = { key: input.scope === "book" || !input.chapterId ? `book:${input.bookId}` : `chapter:${input.chapterId}`, target, text, hash };
    texts.set(whole.key, { text, hash });
  }

  const chunks: AuditTextChunk[] = [];
  if (input.scope === "paragraph" && parts.length === 1 && parts[0].text.length <= max) {
    if (parts[0].text.trim()) chunks.push({ index: 0, text: parts[0].text, segments: [{ part: parts[0], start: 0, end: parts[0].text.length }] });
    return { parts, whole, texts, chunks };
  }
  let text = "";
  let segments: AuditTextChunk["segments"] = [];
  const flush = () => {
    if (!segments.length) return;
    chunks.push({ index: chunks.length, text, segments });
    text = "";
    segments = [];
  };
  for (const part of parts) {
    if (!part.text.trim()) continue;
    const slices = pieces(part.text, max - header(part).length - SEPARATOR.length * 2 - 40);
    slices.forEach((slice, index) => {
      const block = `${header(part, slices.length > 1 ? `${index + 1}/${slices.length}` : undefined)}${SEPARATOR}`;
      if (text && text.length + SEPARATOR.length + block.length + slice.text.length > max) flush();
      if (text) text += SEPARATOR;
      text += block;
      const start = text.length;
      text += slice.text;
      segments.push({ part, start, end: text.length });
    });
  }
  flush();
  return { parts, whole, texts, chunks };
}

function rebuild(finding: QualityFinding, target: QualityTarget, anchor: TextAnchor | undefined, targetHash: string, extra: { excerpt?: string; certainty?: QualityFinding["certainty"] } = {}): QualityFinding {
  return createQualityFinding({
    category: finding.category,
    severity: finding.severity,
    certainty: extra.certainty ?? finding.certainty,
    kind: finding.kind,
    description: finding.description,
    evidence: finding.evidence,
    why: finding.conflictExplanation,
    suggestion: finding.correctionSuggestion,
    target,
    ...(anchor ? { anchor } : {}),
    ...(extra.excerpt ? { excerpt: extra.excerpt } : {}),
    ...(finding.auditor ? { auditor: finding.auditor } : {}),
    criteria: finding.criteria,
    origin: finding.origin,
    sources: finding.sources,
    graphRefs: finding.graphRefs,
    ...(finding.contractHashes ? { contractHashes: finding.contractHashes } : {}),
    targetHash,
  }, finding.createdAt);
}

/**
 * A finding an auditor made on the text of a call, placed where it belongs: a quote on the scene that holds it, anchored to that scene's own text; a quote
 * that is in no single scene (it crosses the line that names one) is a general finding of the target, with certainty «possible»; a general finding stays
 * a finding of the whole target.
 */
export function placeFinding(finding: QualityFinding, chunk: AuditTextChunk, text: AuditTargetText): QualityFinding {
  if (!finding.anchor) return finding;
  const offset = finding.anchor.offset;
  const segment = chunk.segments.find((entry) => offset >= entry.start && offset < entry.end);
  if (segment) {
    const { part } = segment;
    if (text.whole.key === part.path && chunk.text === part.text) return finding;
    const located = quoteAnchor(part.text, finding.anchor.quote);
    if ("anchor" in located) return rebuild(finding, partTarget(text.whole.target.bookId, part), located.anchor, part.hash);
  }
  return rebuild(finding, text.whole.target, undefined, text.whole.hash, { excerpt: finding.anchor.quote, certainty: finding.certainty === "needs-context" ? "needs-context" : "possible" });
}
