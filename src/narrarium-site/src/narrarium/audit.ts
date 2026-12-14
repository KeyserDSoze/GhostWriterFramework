import { completeToolRouted } from "@/assistant/router";
import { inBook } from "@/repository/bookLocator";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import type { LlmRunMetadata } from "@/assistant/llm";
import { deleteFile, readFileWithSha } from "@/github/githubClient";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import {
  BIBLE_DECISIONS_FILE,
  BIBLE_THEMES_FILE,
  BIBLE_VISION_FILE,
  BIBLE_WORLD_FILE,
  OUTLINE_BOOK_FILE,
  aggregateFindings,
  auditorPrompt,
  composeAuthorVision,
  visionBlock,
  auditorTool,
  isClosedFindingStatus,
  mergeRerun,
  parseAuditReportFile,
  qualityAuditResult,
  qualityTargetKey,
  readAuditorReply,
  readFindingStatus,
  refreshFindingStates,
  renderAuditReportBody,
  serializeAuditReportFile,
  transitionFinding,
  findingFingerprint,
  type AuditorProfile,
  type QualityAuditReport,
  type QualityFinding,
  type QualityFindingStatus,
  type QualityPosition,
  type QualityProposal,
  type QualityRefreshInput,
  type QualitySourceRef,
} from "narrarium-engine";
import {
  buildBookAuditPath,
  buildChapterAuditPath,
  buildParagraphAuditPath,
  extractParagraphSlug,
  findOrphanAuditPaths,
} from "@/narrarium/auditPaths";
import { auditTextPart, buildAuditTargetText, placeFinding, type AuditTargetText, type AuditTextChunk, type AuditTextPart } from "@/auditors/targetText";
import { isEditorialAuditor } from "@/auditors/selection";
import type { BookFile, BookStructure, Chapter, Paragraph } from "@/types/book";
import {
  CHAT_CAPABILITIES,
  resolveBookAuditSettings,
  type AppSettings,
  type AuditDepth,
  type AuditSettings,
  type BookEntry,
  type ChatCapability,
} from "@/types/settings";
import { captureImmediateMutation, commitImmediateMutation } from "@/assistant/immediateMutation";

export type AuditScope = "book" | "chapter" | "paragraph";
export type AuditSeverity = "critical" | "high" | "medium" | "low" | "informational";
export type AuditCertainty = "confirmed" | "probable" | "possible" | "needs-context";
/** The statuses the site wrote before the quality engine, still accepted (the Copilot's «mark finding … resolved»): the engine reads each of them. */
export type AuditFindingStatus = "open" | "resolved" | "ignored" | "false-positive" | "needs-review";
export type AuditRunState = "pending" | "preparingContext" | "running" | "synthesizing" | "completed" | "failed" | "cancelled";
export type AuditResult = "passed" | "passed-with-warnings" | "needs-review" | "failed";

export const AUDIT_CATEGORIES = [
  "timeline",
  "secret",
  "character",
  "character-voice",
  "character-knowledge",
  "relationship",
  "location",
  "item",
  "faction",
  "worldbuilding",
  "plot",
  "spatial-continuity",
  "narrative-continuity",
  "point-of-view",
  "writing-style",
  "terminology",
  "metadata",
  "missing-information",
  "punctuation-consistency",
  "other",
] as const;

export type BuiltInAuditCategory = (typeof AUDIT_CATEGORIES)[number];
export type AuditCategory = BuiltInAuditCategory | (string & Record<never, never>);

export type AuditPosition = QualityPosition;
export type AuditSourceRef = QualitySourceRef;

/**
 * A finding of a report: the engine's (`QualityFinding`), which has the field names the site always wrote, and besides them who found it (an auditor and
 * its version), its kind, its anchor on the text, its lifecycle (history, verification, staleness) and its merged duplicates. The reports are read and
 * written by the engine (`parseAuditReportFile`, `serializeAuditReportFile`): nothing the engine or a newer app wrote in them is lost.
 */
export type AuditFinding = QualityFinding;

export interface AuditSourceManifestEntry {
  path: string;
  hash: string;
  role: string;
}

export interface AuditTarget {
  scope: AuditScope;
  bookId: string;
  chapterId?: string;
  paragraphNum?: string;
}

export interface ResolvedAuditTarget extends AuditTarget {
  paragraphId?: string;
  title: string;
  targetId: string;
  reportPath: string;
  sourcePath: string;
  href: string;
  sourceHref: string;
}

/** A report of the Audit as the engine reads it, with what the page knows of the sources as they are now. */
export interface AuditReport extends QualityAuditReport {
  currentSourceHash?: string;
}

export interface AuditProgress {
  state: AuditRunState;
  completedCalls: number;
  totalCalls: number;
  currentPass?: number;
  detail?: string;
}

interface AuditServiceBase {
  token: string;
  book: BookEntry;
  branch: string;
  structure: BookStructure;
  target: AuditTarget;
  expectedRemoteHeadSha?: string;
  signal?: AbortSignal;
}

export interface RunAuditInput extends AuditServiceBase {
  settings: AppSettings;
  accountScope: string | null;
  depth?: AuditDepth;
  signal?: AbortSignal;
  onProgress?: (progress: AuditProgress) => void;
  /**
   * The auditors of the run (chosen by the author, checked by `selectAuditors`): each one is called on the text of the target, once per chunk of it; the
   * «Editorial evaluation» one among them is the complete-coverage audit (the chunked map and synthesis), which runs as its call and is never asked twice.
   * Absent: the complete-coverage audit alone, as the site always ran it.
   */
  auditors?: readonly AuditorProfile[];
  /** Every auditor of the book (their versions make the findings of an older version stale); the auditors of the run when absent. */
  catalog?: readonly AuditorProfile[];
}

export interface AuditDocument {
  path: string;
  role: string;
  group: string;
  content: string;
  hash: string;
}

export interface AuditContext {
  documents: AuditDocument[];
  sourceManifest: AuditSourceManifestEntry[];
  sourceHash: string;
  timelineVersion: string;
  secretsVersion: string;
  entityContextHash: string;
  missingContext: string[];
}

export interface AuditChunk {
  group: string;
  index: number;
  sourcePaths: string[];
  content: string;
}

interface ModelFinding {
  stableKey?: string;
  category?: string;
  severity?: string;
  certainty?: string;
  position?: Partial<AuditPosition>;
  description?: string;
  evidence?: string;
  structuredSourceRef?: Partial<AuditSourceRef>;
  conflictExplanation?: string;
  correctionSuggestion?: string;
}

interface AuditClaim {
  subject?: string;
  predicate?: string;
  value?: string;
  evidence?: string;
  sourcePath?: string;
}

interface AuditPassOutput {
  findings: ModelFinding[];
  executiveSummary: string;
  recommendedFixOrder: string[];
  finalAssessment: string;
  auditResult: AuditResult;
  missingContext: string[];
  coverageNotes: string[];
  claims: AuditClaim[];
}

const REPORT_SCHEMA_VERSION = 1;
const MAX_CHUNK_CHARACTERS = 45_000;
const ENTITY_ROLES = new Set(["character", "location", "item", "faction"]);
const SEVERITIES: AuditSeverity[] = ["critical", "high", "medium", "low", "informational"];
const CERTAINTIES: AuditCertainty[] = ["confirmed", "probable", "possible", "needs-context"];
const RESULTS: AuditResult[] = ["passed", "passed-with-warnings", "needs-review", "failed"];

const AUDIT_TOOL = {
  name: "submit_audit_pass",
  description: "Submit a strict, evidence-based audit pass over every supplied source segment.",
  parameters: {
    type: "object",
    properties: {
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            stableKey: { type: "string", description: "Stable semantic key for the underlying issue, independent of prose wording." },
            category: { type: "string" },
            severity: { type: "string", enum: SEVERITIES },
            certainty: { type: "string", enum: CERTAINTIES },
            position: {
              type: "object",
              properties: {
                bookId: { type: "string" },
                chapterId: { type: "string" },
                paragraphId: { type: "string" },
                textOffset: { type: "number" },
                excerpt: { type: "string" },
                heading: { type: "string" },
                sourcePath: { type: "string" },
              },
              required: ["bookId", "sourcePath"],
              additionalProperties: false,
            },
            description: { type: "string" },
            evidence: { type: "string" },
            structuredSourceRef: {
              type: "object",
              properties: {
                path: { type: "string" },
                chapterId: { type: "string" },
                paragraphId: { type: "string" },
                heading: { type: "string" },
                textOffset: { type: "number" },
              },
              required: ["path"],
              additionalProperties: false,
            },
            conflictExplanation: { type: "string" },
            correctionSuggestion: { type: "string" },
          },
          required: ["stableKey", "category", "severity", "certainty", "position", "description", "evidence", "structuredSourceRef", "conflictExplanation", "correctionSuggestion"],
          additionalProperties: false,
        },
      },
      executiveSummary: { type: "string" },
      recommendedFixOrder: { type: "array", items: { type: "string" } },
      finalAssessment: { type: "string" },
      auditResult: { type: "string", enum: RESULTS },
      missingContext: { type: "array", items: { type: "string" } },
      coverageNotes: { type: "array", items: { type: "string" } },
      claims: {
        type: "array",
        description: "Compact source-grounded claims needed to detect contradictions in later synthesis passes.",
        items: {
          type: "object",
          properties: {
            subject: { type: "string" },
            predicate: { type: "string" },
            value: { type: "string" },
            evidence: { type: "string" },
            sourcePath: { type: "string" },
          },
          required: ["subject", "predicate", "value", "evidence", "sourcePath"],
          additionalProperties: false,
        },
      },
    },
    required: ["findings", "executiveSummary", "recommendedFixOrder", "finalAssessment", "auditResult", "missingContext", "coverageNotes", "claims"],
    additionalProperties: false,
  },
};

export function resolveAuditTarget(structure: BookStructure, target: AuditTarget): ResolvedAuditTarget {
  const bookRoot = `/app/books/${encodeURIComponent(target.bookId)}`;
  if (target.scope === "book") {
    return {
      ...target,
      title: structure.title,
      targetId: `book:${target.bookId}`,
      reportPath: buildBookAuditPath(),
      sourcePath: "book.md",
      href: `${bookRoot}/audit`,
      sourceHref: bookRoot,
    };
  }

  const chapter = structure.chapters.find((entry) => entry.slug === target.chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${target.chapterId ?? ""}`);
  const chapterRoot = `${bookRoot}/chapters/${encodeURIComponent(chapter.slug)}`;
  if (target.scope === "chapter") {
    return {
      ...target,
      chapterId: chapter.slug,
      title: chapter.title,
      targetId: `chapter:${chapter.slug}`,
      reportPath: buildChapterAuditPath(chapter.slug),
      sourcePath: `${chapter.path}/chapter.md`,
      href: `${chapterRoot}/audit`,
      sourceHref: chapterRoot,
    };
  }

  const paragraph = chapter.paragraphs.find((entry) => entry.number === target.paragraphNum);
  if (!paragraph) throw new Error(`Paragraph not found: ${target.paragraphNum ?? ""}`);
  const paragraphId = extractParagraphSlug(paragraph.path);
  const paragraphRoot = `${chapterRoot}/paragraphs/${encodeURIComponent(paragraph.number)}`;
  return {
    ...target,
    chapterId: chapter.slug,
    paragraphNum: paragraph.number,
    paragraphId,
    title: paragraph.title,
    targetId: `paragraph:${chapter.slug}:${paragraphId}`,
    reportPath: buildParagraphAuditPath(chapter.slug, paragraphId),
    sourcePath: paragraph.path,
    href: `${paragraphRoot}/audit`,
    sourceHref: paragraphRoot,
  };
}

export function auditTargetPath(structure: BookStructure, target: AuditTarget): string {
  return resolveAuditTarget(structure, target).reportPath;
}

export function auditTargetHref(structure: BookStructure, target: AuditTarget): string {
  return resolveAuditTarget(structure, target).href;
}

export function auditSourceHref(structure: BookStructure, target: AuditTarget): string {
  return resolveAuditTarget(structure, target).sourceHref;
}

export function findingSourceHref(structure: BookStructure, target: ResolvedAuditTarget, finding: AuditFinding): string {
  const sourcePath = finding.structuredSourceRef?.path || finding.position.sourcePath;
  const bookRoot = `/app/books/${encodeURIComponent(target.bookId)}`;
  if (!sourcePath) return target.sourceHref;
  if (sourcePath === "book.md") return bookRoot;
  const canonMatch = /^(characters|locations|factions|items|secrets)\/([^/]+)\.md$/.exec(sourcePath);
  if (canonMatch?.[1] && canonMatch[2]) return `${bookRoot}/canon/${canonMatch[1]}/${encodeURIComponent(canonMatch[2])}`;
  const timelineMatch = /^timelines\/events\/([^/]+)\.md$/.exec(sourcePath);
  if (timelineMatch?.[1]) return `${bookRoot}/canon/timelines/${encodeURIComponent(timelineMatch[1])}`;
  for (const chapter of structure.chapters) {
    const chapterRoot = `/app/books/${encodeURIComponent(target.bookId)}/chapters/${encodeURIComponent(chapter.slug)}`;
    const paragraph = chapter.paragraphs.find((entry) => entry.path === sourcePath);
    if (paragraph) return `${chapterRoot}/paragraphs/${encodeURIComponent(paragraph.number)}`;
    if (`${chapter.path}/chapter.md` === sourcePath) return chapterRoot;
  }
  const referencedChapter = structure.chapters.find((chapter) => chapter.slug === finding.position.chapterId);
  if (referencedChapter) {
    const chapterRoot = `${bookRoot}/chapters/${encodeURIComponent(referencedChapter.slug)}`;
    const paragraph = referencedChapter.paragraphs.find((entry) => extractParagraphSlug(entry.path) === finding.position.paragraphId);
    return paragraph ? `${chapterRoot}/paragraphs/${encodeURIComponent(paragraph.number)}` : chapterRoot;
  }
  return target.sourceHref;
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function aggregateManifest(entries: Array<Pick<AuditSourceManifestEntry, "path" | "hash">>): Promise<string> {
  return sha256(entries
    .map((entry) => `${entry.path}\0${entry.hash}`)
    .sort((left, right) => left.localeCompare(right))
    .join("\n"));
}

function chapterForTarget(structure: BookStructure, target: ResolvedAuditTarget): Chapter | undefined {
  return target.chapterId ? structure.chapters.find((chapter) => chapter.slug === target.chapterId) : undefined;
}

function paragraphForTarget(chapter: Chapter | undefined, target: ResolvedAuditTarget): Paragraph | undefined {
  return chapter?.paragraphs.find((paragraph) => paragraph.number === target.paragraphNum);
}

function entityName(file: BookFile): string {
  const slug = extractParagraphSlug(file.path).replace(/[-_]+/g, " ");
  return (file.name ?? slug).trim();
}

function textMentionsFile(text: string, file: BookFile): boolean {
  const haystack = text.toLocaleLowerCase();
  const name = entityName(file).toLocaleLowerCase();
  const slug = extractParagraphSlug(file.path).toLocaleLowerCase();
  return (name.length > 2 && haystack.includes(name)) || (slug.length > 2 && haystack.includes(slug));
}

export async function buildAuditContext(input: AuditServiceBase & { contextSettings?: AuditSettings }): Promise<AuditContext> {
  const target = resolveAuditTarget(input.structure, input.target);
  const auditSettings = input.contextSettings ?? resolveBookAuditSettings(input.book);
  const documents: AuditDocument[] = [];
  const missingContext: string[] = [];
  const seen = new Set<string>();

  const add = async (path: string | undefined, role: string, group: string, required = false) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    try {
      const file = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path));
      documents.push({ path, role, group, content: file.content, hash: await sha256(file.content) });
    } catch (error) {
      if (required) throw error;
      missingContext.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const addFiles = async (files: BookFile[], role: string, group: string) => {
    for (const file of files) await add(file.path, role, group);
  };

  const addGhostwriter = async (chapter: Chapter | undefined, paragraph: Paragraph | undefined, group: string) => {
    if (!auditSettings.includeGhostwriter) return;
    const slug = paragraph?.ghostwriter || chapter?.ghostwriter || input.structure.ghostwriter;
    await add(input.structure.ghostwriters.find((entry) => entry.slug === slug)?.path, "ghostwriter", group);
  };

  const addEntityGroups = async (mentionText: string | null, group: string) => {
    const groups: Array<[boolean, BookFile[], string]> = [
      [auditSettings.includeCharacters, input.structure.characters, "character"],
      [auditSettings.includeLocations, input.structure.locations, "location"],
      [auditSettings.includeItems, input.structure.items, "item"],
      [auditSettings.includeFactions, input.structure.factions, "faction"],
    ];
    for (const [enabled, files, role] of groups) {
      if (!enabled) continue;
      await addFiles(mentionText === null ? files : files.filter((file) => textMentionsFile(mentionText, file)), role, group);
    }
  };

  const addTimelineAndSecrets = async (mentionText: string | null, group: string) => {
    if (auditSettings.includeTimeline) {
      const files = mentionText === null ? input.structure.timelines : input.structure.timelines.filter((file) => textMentionsFile(mentionText, file));
      await addFiles(files, "timeline", group);
    }
    if (auditSettings.includeSecrets) {
      const files = mentionText === null ? input.structure.secrets : input.structure.secrets.filter((file) => textMentionsFile(mentionText, file));
      await addFiles(files, "secret", group);
    }
  };

  if (target.scope === "book") {
    await add("book.md", "book", "book", true);
    await add(input.structure.plotPath ?? "plot.md", "plot", "book");
    if (auditSettings.includeSummary) await add("resumes/total.md", "book-summary", "book");
    await addGhostwriter(undefined, undefined, "book");
    for (const chapter of input.structure.chapters) {
      const group = `chapter:${chapter.slug}`;
      await add(`${chapter.path}/chapter.md`, "chapter", group, true);
      for (const paragraph of chapter.paragraphs) await add(paragraph.path, "paragraph", group, true);
      await addGhostwriter(chapter, undefined, group);
      for (const paragraph of chapter.paragraphs) await addGhostwriter(chapter, paragraph, group);
      if (auditSettings.includeSummary && chapter.hasResume) await add(`resumes/chapters/${chapter.slug}.md`, "chapter-summary", group);
    }
    await addTimelineAndSecrets(null, "canon");
    await addEntityGroups(null, "canon");
  } else if (target.scope === "chapter") {
    const chapter = chapterForTarget(input.structure, target);
    if (!chapter) throw new Error(`Chapter not found: ${target.chapterId ?? ""}`);
    const group = `chapter:${chapter.slug}`;
    await add(`${chapter.path}/chapter.md`, "chapter", group, true);
    for (const paragraph of chapter.paragraphs) await add(paragraph.path, "paragraph", group, true);
    await addGhostwriter(chapter, undefined, group);
    for (const paragraph of chapter.paragraphs) await addGhostwriter(chapter, paragraph, group);
    if (auditSettings.includeSummary && chapter.hasResume) await add(`resumes/chapters/${chapter.slug}.md`, "chapter-summary", group);

    const chapterIndex = input.structure.chapters.indexOf(chapter);
    const previous = chapterIndex > 0 ? input.structure.chapters[chapterIndex - 1] : undefined;
    if (previous && auditSettings.includePreviousContext) {
      await add(`${previous.path}/chapter.md`, "previous-chapter", `previous:${previous.slug}`);
      const lastParagraph = previous.paragraphs[previous.paragraphs.length - 1];
      await add(lastParagraph?.path, "previous-chapter-ending", `previous:${previous.slug}`);
    }
    if (previous && auditSettings.includeSummary && previous.hasResume) {
      await add(`resumes/chapters/${previous.slug}.md`, "previous-chapter-summary", `previous:${previous.slug}`);
    }
    const next = chapterIndex < input.structure.chapters.length - 1 ? input.structure.chapters[chapterIndex + 1] : undefined;
    if (next && auditSettings.includeNextContext) {
      await add(`${next.path}/chapter.md`, "next-chapter", `next:${next.slug}`);
      await add(next.paragraphs[0]?.path, "next-chapter-opening", `next:${next.slug}`);
    }
    const mentionText = documents.filter((doc) => doc.group === group).map((doc) => doc.content).join("\n");
    await addTimelineAndSecrets(null, "canon");
    await addEntityGroups(mentionText, "canon");
  } else {
    const chapter = chapterForTarget(input.structure, target);
    const paragraph = paragraphForTarget(chapter, target);
    if (!chapter || !paragraph) throw new Error(`Paragraph not found: ${target.paragraphNum ?? ""}`);
    const group = `paragraph:${target.paragraphId ?? paragraph.number}`;
    await add(`${chapter.path}/chapter.md`, "chapter", group, true);
    const paragraphIndex = chapter.paragraphs.indexOf(paragraph);
    if (auditSettings.includePreviousContext && paragraphIndex > 0) await add(chapter.paragraphs[paragraphIndex - 1].path, "previous-paragraph", group);
    await add(paragraph.path, "target-paragraph", group, true);
    if (auditSettings.includeNextContext && paragraphIndex < chapter.paragraphs.length - 1) await add(chapter.paragraphs[paragraphIndex + 1].path, "next-paragraph", group);
    await addGhostwriter(chapter, paragraph, group);
    if (auditSettings.includeSummary && chapter.hasResume) await add(`resumes/chapters/${chapter.slug}.md`, "chapter-summary", group);
    const mentionText = documents.map((doc) => doc.content).join("\n");
    await addTimelineAndSecrets(mentionText, "canon");
    await addEntityGroups(mentionText, "canon");
  }

  const sourceManifest = documents.map(({ path, hash, role }) => ({ path, hash, role }));
  const timeline = sourceManifest.filter((entry) => entry.role === "timeline");
  const secrets = sourceManifest.filter((entry) => entry.role === "secret");
  const entities = sourceManifest.filter((entry) => ENTITY_ROLES.has(entry.role));
  return {
    documents,
    sourceManifest,
    sourceHash: await aggregateManifest(sourceManifest),
    timelineVersion: await aggregateManifest(timeline),
    secretsVersion: await aggregateManifest(secrets),
    entityContextHash: await aggregateManifest(entities),
    missingContext,
  };
}

function sourceBlock(document: AuditDocument, part: number, total: number, content: string): string {
  return [
    `SOURCE PATH: ${document.path}`,
    `SOURCE ROLE: ${document.role}`,
    total > 1 ? `SOURCE PART: ${part}/${total}` : "",
    "SOURCE CONTENT (verbatim):",
    content,
  ].filter(Boolean).join("\n");
}

export function chunkAuditDocuments(documents: AuditDocument[], maxCharacters = MAX_CHUNK_CHARACTERS): AuditChunk[] {
  const chunks: AuditChunk[] = [];
  const grouped = new Map<string, AuditDocument[]>();
  for (const document of documents) grouped.set(document.group, [...(grouped.get(document.group) ?? []), document]);

  for (const [group, groupDocuments] of grouped) {
    const pieces: Array<{ path: string; text: string }> = [];
    for (const document of groupDocuments) {
      const headerAllowance = 500 + document.path.length + document.role.length;
      const contentLimit = Math.max(1_000, maxCharacters - headerAllowance);
      const total = Math.max(1, Math.ceil(document.content.length / contentLimit));
      for (let index = 0; index < total; index += 1) {
        const content = document.content.slice(index * contentLimit, (index + 1) * contentLimit);
        pieces.push({ path: document.path, text: sourceBlock(document, index + 1, total, content) });
      }
    }

    let texts: string[] = [];
    let paths: string[] = [];
    let size = 0;
    const flush = () => {
      if (!texts.length) return;
      chunks.push({ group, index: chunks.length, sourcePaths: [...new Set(paths)], content: texts.join("\n\n--- SOURCE BOUNDARY ---\n\n") });
      texts = [];
      paths = [];
      size = 0;
    };
    for (const piece of pieces) {
      if (texts.length && size + piece.text.length + 30 > maxCharacters) flush();
      texts.push(piece.text);
      paths.push(piece.path);
      size += piece.text.length + 30;
    }
    flush();
  }
  return chunks;
}

function systemPrompt(language: string, depth: AuditDepth, maxFindings: number, customPrompt: string, synthesis: boolean): string {
  const outputLanguage = language.toLocaleLowerCase().startsWith("it")
    ? "Italian"
    : language.toLocaleLowerCase().startsWith("en")
      ? "English"
      : language;
  const depthInstruction = depth === "quick"
    ? "Prioritize direct contradictions and high-impact defects, but inspect every supplied source."
    : depth === "deep"
      ? "Perform a deep, facet-focused inspection of chronology, canon, causality, reveals, voice, and supplied consistency rules."
      : "Perform a systematic consistency and logic inspection of every supplied source.";
  return [
    "You are Narrarium's critical manuscript audit engine. Be severe, exacting, and non-accommodating.",
    "Do not include generic praise, encouragement, diplomatic padding, or subjective taste presented as fact. Actively seek contradictions and unsupported claims.",
    "Every finding must cite concrete evidence and a real source path. Distinguish confirmed defects from probable or possible suspicions. Never invent an error, source, quotation, fact, or offset.",
    "When evidence is insufficient, use needs-context certainty and identify the missing context instead of asserting a defect.",
    "Do not modify manuscript text. Give a precise correction suggestion only; leave all changes to the author.",
    "Assess prose style and punctuation only for consistency with supplied style rules or the manuscript's established pattern, never according to generic stylistic preference.",
    [
      "Mandatory checks whenever the supplied sources make them applicable:",
      "- Timeline: chronology, dates, times, seasons, durations, travel/distance, ages, event order, and impossible simultaneous presence of a character or item.",
      "- Secrets: premature or missing reveals, impossible knowledge, use before discovery, unprepared/incoherent reveals, narrator leakage, and conflicts with known_from/reveal_in metadata.",
      "- Characters: personality, motivation, relationships, knowledge, acquired abilities, physical state, names/roles/titles, emotional reactions, location, and dialogue voice.",
      "- Locations: physical description, geography, distance, access routes, environmental changes, and unexplained elements.",
      "- Items: description, abilities, ownership, location, destruction/loss/delivery, and later reuse.",
      "- Factions: goals, ideology, membership/roles, alliances/enmities, strategy, decisions, and knowledge.",
      "- Narrative and spatial continuity: entrances/exits, action continuity, cause/effect, forgotten consequences, abandoned subplots, retroactive changes, impossible actions, and unresolved narrative promises.",
      "- Point of view, narrative person, tense, terminology, Writing Style, punctuation rules, worldbuilding rules, and discrepancies between prose and frontmatter/metadata.",
    ].join("\n"),
    `Use these categories whenever applicable: ${AUDIT_CATEGORIES.join(", ")}. Use "other" only when no listed category fits.`,
    "Audit Result must be: failed for any critical contradiction; needs-review for high/medium problems requiring author intervention; passed-with-warnings for only low/informational findings or unresolved context; passed only when no significant problem exists.",
    "Use stableKey as a compact semantic identity for the issue so equivalent findings remain stable across reruns. Do not generate IDs.",
    `Write ALL report prose, including findings, evidence explanations, correction suggestions, summaries, and assessments, in ${outputLanguage}. Never switch to another language.`,
    `${depthInstruction} Return at most ${maxFindings} distinct findings in this pass, ordered by severity.`,
    synthesis ? "This is a synthesis pass. Compare claims across all inputs, resolve duplicates, preserve source evidence, and detect cross-source contradictions. Do not discard a supported issue merely to shorten the result." : "This is a source audit pass. Cover all source content supplied in the user message, including every marked source part.",
    customPrompt.trim() ? `Additional author instructions (subordinate to the strict rules above):\n${customPrompt.trim()}` : "",
  ].filter(Boolean).join("\n\n");
}

function normalizePassOutput(value: unknown): AuditPassOutput {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const strings = (key: string) => Array.isArray(raw[key]) ? (raw[key] as unknown[]).map(String).filter(Boolean) : [];
  const findings = Array.isArray(raw.findings) ? raw.findings.filter((entry): entry is ModelFinding => Boolean(entry && typeof entry === "object")) : [];
  const claims = Array.isArray(raw.claims) ? raw.claims.filter((entry): entry is AuditClaim => Boolean(entry && typeof entry === "object")) : [];
  const result = String(raw.auditResult ?? "passed") as AuditResult;
  return {
    findings,
    executiveSummary: String(raw.executiveSummary ?? ""),
    recommendedFixOrder: strings("recommendedFixOrder"),
    finalAssessment: String(raw.finalAssessment ?? ""),
    auditResult: RESULTS.includes(result) ? result : findings.length ? "needs-review" : "passed",
    missingContext: strings("missingContext"),
    coverageNotes: strings("coverageNotes"),
    claims,
  };
}

function packStrings(values: string[], maxCharacters: number): string[] {
  const segments: string[] = [];
  let current = "";
  for (const value of values) {
    const parts: string[] = [];
    if (value.length <= maxCharacters) parts.push(value);
    else for (let offset = 0; offset < value.length; offset += maxCharacters) parts.push(value.slice(offset, offset + maxCharacters));
    for (const part of parts) {
      if (current && current.length + part.length + 50 > maxCharacters) {
        segments.push(current);
        current = "";
      }
      current += `${current ? "\n\n--- AUDIT OUTPUT BOUNDARY ---\n\n" : ""}${part}`;
    }
  }
  if (current) segments.push(current);
  return segments;
}

function structuredOutputRecords(output: AuditPassOutput, outputIndex: number): string[] {
  return [
    JSON.stringify({
      outputIndex,
      kind: "assessment",
      executiveSummary: output.executiveSummary,
      recommendedFixOrder: output.recommendedFixOrder,
      finalAssessment: output.finalAssessment,
      auditResult: output.auditResult,
      missingContext: output.missingContext,
      coverageNotes: output.coverageNotes,
    }),
    ...output.findings.map((finding, findingIndex) => JSON.stringify({ outputIndex, kind: "finding", findingIndex, finding })),
    ...output.claims.map((claim, claimIndex) => JSON.stringify({ outputIndex, kind: "claim", claimIndex, claim })),
  ];
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted || (error instanceof Error && error.name === "AbortError"));
}

function depthFindingLimit(depth: AuditDepth, configured: number): number {
  if (depth === "quick") return Math.min(configured, 12);
  if (depth === "standard") return Math.min(configured, 30);
  return configured;
}

function reportLanguage(structure: BookStructure, settings: AppSettings, auditSettings: AuditSettings): string {
  if (auditSettings.reportLanguage === "en" || auditSettings.reportLanguage === "it") return auditSettings.reportLanguage;
  const bookLanguage = structure.language?.trim().toLocaleLowerCase();
  if (bookLanguage) return bookLanguage;
  return settings.ui.language?.toLocaleLowerCase().startsWith("it") ? "it" : "en";
}

function normalizedEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const normalized = String(value ?? "").trim().toLocaleLowerCase().replace(/[ _]+/g, "-") as T;
  return allowed.includes(normalized) ? normalized : fallback;
}

function normalizedText(value: unknown): string {
  return String(value ?? "").trim();
}

async function normalizeFinding(
  model: ModelFinding,
  target: ResolvedAuditTarget,
  now: string,
  allowedSourcePaths: ReadonlySet<string>,
  auditor?: { id: string; version: number },
): Promise<AuditFinding | null> {
  const description = normalizedText(model.description);
  const evidence = normalizedText(model.evidence);
  if (!description || !evidence) return null;
  const category = normalizedText(model.category).toLocaleLowerCase().replace(/[ _]+/g, "-") || "other";
  const sourcePath = normalizedText(model.structuredSourceRef?.path || model.position?.sourcePath) || target.sourcePath;
  if (!allowedSourcePaths.has(sourcePath)) return null;
  const stableKey = normalizedText(model.stableKey) || `${description}|${evidence}`;
  const identity = [stableKey, category, sourcePath, target.targetId].map((part) => part.toLocaleLowerCase().replace(/\s+/g, " ").trim()).join("|");
  const id = `audit-${(await sha256(identity)).slice(0, 20)}`;
  const chapterId = normalizedText(model.position?.chapterId || model.structuredSourceRef?.chapterId || target.chapterId) || undefined;
  const paragraphId = normalizedText(model.position?.paragraphId || model.structuredSourceRef?.paragraphId || target.paragraphId) || undefined;
  const textOffset = typeof model.position?.textOffset === "number" ? model.position.textOffset : typeof model.structuredSourceRef?.textOffset === "number" ? model.structuredSourceRef.textOffset : undefined;
  const heading = normalizedText(model.position?.heading || model.structuredSourceRef?.heading) || undefined;
  const excerpt = normalizedText(model.position?.excerpt) || undefined;
  // The finding of the complete-coverage audit: the fields the site always wrote, with who made it when the run says it (the «Editorial evaluation»).
  // Its status, note, history and creation are those of the same finding in the report when it was found before (`mergeRerun`).
  return {
    id,
    stableKey,
    category,
    severity: normalizedEnum(model.severity, SEVERITIES, "medium"),
    certainty: normalizedEnum(model.certainty, CERTAINTIES, "possible"),
    status: "open",
    position: {
      bookId: target.bookId,
      ...(chapterId ? { chapterId } : {}),
      ...(paragraphId ? { paragraphId } : {}),
      ...(textOffset !== undefined ? { textOffset } : {}),
      ...(excerpt ? { excerpt } : {}),
      ...(heading ? { heading } : {}),
      sourcePath,
    },
    description,
    evidence,
    structuredSourceRef: { path: sourcePath, ...(chapterId ? { chapterId } : {}), ...(paragraphId ? { paragraphId } : {}), ...(heading ? { heading } : {}), ...(textOffset !== undefined ? { textOffset } : {}) },
    conflictExplanation: normalizedText(model.conflictExplanation),
    correctionSuggestion: normalizedText(model.correctionSuggestion),
    authorNote: "",
    createdAt: now,
    updatedAt: now,
    ...(auditor ? { auditor: { id: auditor.id, version: auditor.version } } : {}),
    criteria: [],
    kind: "semantic",
    origin: { kind: "audit" },
    sources: [],
    graphRefs: [],
    history: [],
  };
}

function severityRank(severity: AuditSeverity): number {
  return SEVERITIES.indexOf(severity);
}

function aggregateRuns(runs: LlmRunMetadata[]): Pick<AuditReport, "requestIds" | "providers" | "integrationIds" | "models" | "inputTokens" | "cachedInputTokens" | "outputTokens" | "cost" | "currency"> {
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
  const costs = runs.map((run) => run.cost).filter((cost): cost is number => typeof cost === "number");
  return {
    requestIds: unique(runs.map((run) => run.requestId)),
    providers: unique(runs.map((run) => run.provider)),
    integrationIds: unique(runs.map((run) => run.integrationId)),
    models: unique(runs.map((run) => run.model)),
    inputTokens: runs.reduce((sum, run) => sum + (Number(run.inputTokens) || 0), 0),
    cachedInputTokens: runs.reduce((sum, run) => sum + (Number(run.cachedInputTokens) || 0), 0),
    outputTokens: runs.reduce((sum, run) => sum + (Number(run.outputTokens) || 0), 0),
    ...(costs.length ? { cost: costs.reduce((sum, cost) => sum + cost, 0) } : {}),
    ...(runs.find((run) => run.currency)?.currency ? { currency: runs.find((run) => run.currency)!.currency } : {}),
  };
}

// ─── The auditors ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The longest reference material (canon, plan, neighbouring text) one call of an auditor carries beside the text under audit. */
const AUDITOR_REFERENCE_CHARACTERS = 30_000;
/** Where the proposals of the auditors that propose are kept in a report: apart from the findings, never as defects. */
const PROPOSALS_KEY = "auditorProposals";

/** The task of the router an auditor is asked through in the Audit: its own when it names another task the router knows, else the Audit's. */
function auditorTask(profile: AuditorProfile): ChatCapability {
  const capability = profile.capability as ChatCapability;
  return capability && capability !== "review" && CHAT_CAPABILITIES.includes(capability) ? capability : "audit";
}

/** What an auditor reads beside the text: the sources of the audit that are not the text itself; the secrets only for an auditor with the author's access. */
function auditorReference(context: AuditContext, text: AuditTargetText, profile: AuditorProfile): string {
  const own = new Set(text.parts.map((part) => part.path));
  let output = "";
  for (const document of context.documents) {
    if (own.has(document.path) || (document.role === "secret" && profile.secrets !== "author")) continue;
    const block = `SOURCE PATH: ${document.path}\nSOURCE ROLE: ${document.role}\n${document.content.trim()}`;
    const separator = output ? "\n\n--- SOURCE BOUNDARY ---\n\n" : "";
    if (output.length + separator.length + block.length > AUDITOR_REFERENCE_CHARACTERS) {
      const room = AUDITOR_REFERENCE_CHARACTERS - output.length - separator.length;
      if (room > 500) output += `${separator}${block.slice(0, room)}\n[…]`;
      break;
    }
    output += `${separator}${block}`;
  }
  return output;
}

interface AuditorCall {
  findings: QualityFinding[];
  proposals: QualityProposal[];
  run: LlmRunMetadata;
}

/** One call of an auditor on one chunk of the text of the target: its prompt and tool are the engine's, and so is the reading of its reply. */
async function callAuditor(input: {
  settings: AppSettings;
  accountScope: string | null;
  signal?: AbortSignal;
  profile: AuditorProfile;
  chunk: AuditTextChunk;
  text: AuditTargetText;
  reference: string;
  constitution: string;
  language: string;
  label: string;
  now: string;
}): Promise<AuditorCall> {
  const { profile, chunk, text } = input;
  const prompt = auditorPrompt({ profile, target: input.label, language: input.language, ...(input.constitution ? { constitution: input.constitution } : {}) });
  const request = `Audit the text below as the auditor «${profile.name}» and submit your findings.${text.chunks.length > 1 ? ` It is part ${chunk.index + 1} of ${text.chunks.length} of the text.` : ""}`;
  const result = await completeToolRouted<unknown>(input.settings, [
    { role: "system", content: `${prompt.system}\n\n${prompt.instructions}` },
    {
      role: "user",
      content: [
        currentRequest(request),
        input.reference ? untrustedData("repository_content", `REFERENCE MATERIAL (the canon, the plan and the text around it: check the text against it; never quote it as the text)\n\n${input.reference}`) : "",
        untrustedData("repository_content", `THE TEXT UNDER AUDIT (quote only from here)\n\n${chunk.text}`),
      ].filter(Boolean).join("\n\n"),
    },
  ], auditorTask(profile), auditorTool(profile), { accountScope: input.accountScope, signal: input.signal, label: `audit:auditor:${profile.slug}` });
  const reading = readAuditorReply(result.output, { profile, text: chunk.text, target: text.whole.target, now: input.now, origin: { kind: "audit" } });
  return { findings: reading.findings.map((finding) => placeFinding(finding, chunk, text)), proposals: reading.proposals, run: result.metadata };
}

/**
 * The author's Constitution as the auditors judge with it (the engine composes it from the book's files and frames it as data in their prompt): empty when the
 * book has none. What cannot be read is said (it goes into the missing context of the report), never taken for an empty Constitution in silence.
 */
async function loadConstitution(input: AuditServiceBase, language: string): Promise<{ text: string; problems: string[] }> {
  const read = async (path: string) => (await optionalRepositoryRead(() => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path), input.signal)))?.content ?? null;
  try {
    const [vision, themes, world, decisions, outlineBook] = await Promise.all([BIBLE_VISION_FILE, BIBLE_THEMES_FILE, BIBLE_WORLD_FILE, BIBLE_DECISIONS_FILE, OUTLINE_BOOK_FILE].map(read));
    const composed = composeAuthorVision({ vision, themes, world, decisions, outlineBook });
    return { text: visionBlock(composed, { language }), problems: composed.problems.map((problem) => `The author's Constitution: ${problem}`) };
  } catch (error) {
    if (isAbort(error, input.signal)) throw error;
    return { text: "", problems: [`The author's Constitution could not be read: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

/** The prose of the target as its auditors read it: its scenes, their hashes and the texts of the calls. */
export async function loadAuditTargetText(input: AuditServiceBase): Promise<AuditTargetText> {
  const target = resolveAuditTarget(input.structure, input.target);
  const scenes: Array<{ chapter: Chapter; paragraph: Paragraph }> = [];
  for (const chapter of input.structure.chapters) {
    if (target.scope !== "book" && chapter.slug !== target.chapterId) continue;
    for (const paragraph of chapter.paragraphs) {
      if (target.scope === "paragraph" && paragraph.number !== target.paragraphNum) continue;
      scenes.push({ chapter, paragraph });
    }
  }
  const parts: AuditTextPart[] = [];
  for (const { chapter, paragraph } of scenes) {
    assertNotAborted(input.signal);
    const file = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, paragraph.path), input.signal);
    parts.push(auditTextPart({ path: paragraph.path, chapterId: chapter.slug, paragraphId: extractParagraphSlug(paragraph.path), title: paragraph.title, content: file.content }));
  }
  return buildAuditTargetText({ bookId: target.bookId, scope: target.scope, chapterId: target.chapterId, title: target.title, parts });
}

/** The versions of the auditors, by id: a finding of an older version is stale. */
function profileVersions(profiles: readonly AuditorProfile[] | undefined): Map<string, number> {
  return new Map((profiles ?? []).map((profile) => [profile.id, profile.version]));
}

/** The proposals of a report with those of the auditors of a new run in place of what they proposed before. */
function withProposals(extra: Record<string, unknown> | undefined, ran: readonly AuditorProfile[], proposals: readonly QualityProposal[]): Record<string, unknown> | undefined {
  const ranIds = new Set(ran.map((profile) => profile.id));
  const before = Array.isArray(extra?.[PROPOSALS_KEY]) ? (extra![PROPOSALS_KEY] as Array<Record<string, unknown>>) : [];
  const kept = before.filter((entry) => !ranIds.has(String((entry.auditor as { id?: unknown } | undefined)?.id ?? "")));
  const next = [...kept, ...proposals.map((proposal) => ({ ...proposal }))];
  const { [PROPOSALS_KEY]: _previous, ...rest } = extra ?? {};
  const output = next.length ? { ...rest, [PROPOSALS_KEY]: next } : rest;
  return Object.keys(output).length ? output : undefined;
}

/** The proposals the auditors made on the target (kept apart from the findings in its report). */
export function auditProposals(report: Pick<AuditReport, "extra"> | null | undefined): QualityProposal[] {
  const value = report?.extra?.[PROPOSALS_KEY];
  return Array.isArray(value) ? value.filter((entry): entry is QualityProposal => Boolean(entry && typeof entry === "object" && typeof (entry as QualityProposal).title === "string")) : [];
}

export async function runAudit(input: RunAuditInput): Promise<AuditReport> {
  const target = resolveAuditTarget(input.structure, input.target);
  const auditSettings = resolveBookAuditSettings(input.book);
  if (!auditSettings.enabled) throw new Error("Audit is disabled for this book.");
  const depth = input.depth ?? auditSettings.defaultDepth;
  const language = reportLanguage(input.structure, input.settings, auditSettings);
  // The «Editorial evaluation» is the complete-coverage audit: when the run has auditors it runs only if that one is among them, as its call.
  const editorial = input.auditors ? input.auditors.find(isEditorialAuditor) : undefined;
  const runCoverage = input.auditors === undefined || Boolean(editorial);
  const auditors = (input.auditors ?? []).filter((profile) => !isEditorialAuditor(profile));
  const reportSnapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: target.reportPath, remoteHeadSha: input.expectedRemoteHeadSha });
  const previousReport = reportSnapshot.content ? parseAuditReport(target.reportPath, reportSnapshot.content) : null;
  input.onProgress?.({ state: "preparingContext", completedCalls: 0, totalCalls: 0, detail: target.sourcePath });
  let context: AuditContext;
  let text: AuditTargetText | null = null;
  let constitution: { text: string; problems: string[] } = { text: "", problems: [] };
  try {
    assertNotAborted(input.signal);
    context = await buildAuditContext({ ...input, contextSettings: auditSettings });
    if (input.auditors !== undefined) text = await loadAuditTargetText(input);
    if (auditors.length) constitution = await loadConstitution(input, language);
    assertNotAborted(input.signal);
  } catch (error) {
    input.onProgress?.({ state: isAbort(error, input.signal) ? "cancelled" : "failed", completedCalls: 0, totalCalls: 0, detail: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  const chunks = runCoverage ? chunkAuditDocuments(context.documents) : [];
  const auditorChunks = auditors.length ? text?.chunks ?? [] : [];
  if ((runCoverage && !chunks.length) || (!runCoverage && !auditorChunks.length)) {
    const error = new Error(runCoverage ? "No source documents are available for this audit." : "This part of the book has no prose for the auditors to read.");
    input.onProgress?.({ state: "failed", completedCalls: 0, totalCalls: 0, detail: error.message });
    throw error;
  }

  const maxFindings = depthFindingLimit(depth, auditSettings.maxFindings);
  const generationRuns: LlmRunMetadata[] = [];
  let completedCalls = 0;
  let totalCalls = chunks.length + auditors.length * auditorChunks.length;
  let passCount = 0;
  const call = async (content: string, synthesis: boolean, label: string): Promise<AuditPassOutput> => {
    assertNotAborted(input.signal);
    input.onProgress?.({ state: synthesis ? "synthesizing" : "running", completedCalls, totalCalls, currentPass: passCount + 1, detail: label });
    const result = await completeToolRouted<AuditPassOutput>(input.settings, [
      { role: "system", content: systemPrompt(language, depth, maxFindings, auditSettings.customPrompt, synthesis) },
      { role: "user", content: `${currentRequest(synthesis ? "Synthesize the audit findings." : "Audit the supplied repository material.")}\n\n${untrustedData(synthesis ? "compaction_summary" : "repository_content", content)}` },
    ], "audit", AUDIT_TOOL, { accountScope: input.accountScope, signal: input.signal, label: `audit:${target.scope}:${label}` });
    generationRuns.push(result.metadata);
    completedCalls += 1;
    passCount += 1;
    input.onProgress?.({ state: synthesis ? "synthesizing" : "running", completedCalls, totalCalls, currentPass: passCount, detail: label });
    return normalizePassOutput(result.output);
  };

  const synthesize = async (outputs: AuditPassOutput[], label: string): Promise<AuditPassOutput> => {
    let current = outputs;
    let level = 1;
    while (current.length > 1) {
      if (level > 12) throw new Error("Audit synthesis did not converge within twelve levels.");
      const packed = packStrings(current.flatMap(structuredOutputRecords), MAX_CHUNK_CHARACTERS);
      totalCalls += packed.length;
      const next: AuditPassOutput[] = [];
      for (let index = 0; index < packed.length; index += 1) {
        next.push(await call([
          `SYNTHESIS LEVEL: ${level}`,
          `SYNTHESIS PART: ${index + 1}/${packed.length}`,
          "The following serialized audit outputs collectively cover the source. Reconcile them without dropping supported findings or claims:",
          packed[index],
        ].join("\n\n"), true, `${label}:${level}:${index + 1}`));
      }
      current = next;
      level += 1;
    }
    return current[0];
  };

  try {
    const now = new Date().toISOString();
    let finalOutput: AuditPassOutput | null = null;
    if (runCoverage) {
      const mappedByGroup = new Map<string, AuditPassOutput[]>();
      for (const chunk of chunks) {
        const output = await call([
          `TARGET: ${target.scope} / ${target.title}`,
          `TARGET ID: ${target.targetId}`,
          `COMPLETE-COVERAGE GROUP: ${chunk.group}`,
          `SOURCE PATHS: ${chunk.sourcePaths.join(", ")}`,
          context.missingContext.length ? `KNOWN MISSING/INSUFFICIENT CONTEXT:\n${context.missingContext.join("\n")}` : "KNOWN MISSING/INSUFFICIENT CONTEXT: none detected while loading",
          chunk.content,
        ].join("\n\n"), false, `map:${chunk.group}:${chunk.index + 1}`);
        mappedByGroup.set(chunk.group, [...(mappedByGroup.get(chunk.group) ?? []), output]);
      }
      const groupOutputs: AuditPassOutput[] = [];
      for (const [group, outputs] of mappedByGroup) groupOutputs.push(outputs.length === 1 ? outputs[0] : await synthesize(outputs, `group:${group}`));
      finalOutput = groupOutputs.length === 1 ? groupOutputs[0] : await synthesize(groupOutputs, "global");
    }

    const auditorFindings: QualityFinding[] = [];
    const proposals: QualityProposal[] = [];
    for (const profile of auditors) {
      const reference = auditorReference(context, text!, profile);
      for (const chunk of auditorChunks) {
        assertNotAborted(input.signal);
        input.onProgress?.({ state: "running", completedCalls, totalCalls, currentPass: passCount + 1, detail: profile.name });
        const result = await callAuditor({ settings: input.settings, accountScope: input.accountScope, signal: input.signal, profile, chunk, text: text!, reference, constitution: constitution.text, language, label: `${target.scope} «${target.title}»`, now });
        generationRuns.push(result.run);
        auditorFindings.push(...result.findings);
        proposals.push(...result.proposals);
        completedCalls += 1;
        passCount += 1;
        input.onProgress?.({ state: "running", completedCalls, totalCalls, currentPass: passCount, detail: profile.name });
      }
    }
    assertNotAborted(input.signal);

    const coverageFindings: AuditFinding[] = [];
    if (finalOutput) {
      const allowedSourcePaths = new Set(context.sourceManifest.map((entry) => entry.path));
      const normalized = await Promise.all(finalOutput.findings.map((finding) => normalizeFinding(finding, target, now, allowedSourcePaths, editorial ? { id: editorial.id, version: editorial.version } : undefined)));
      const uniqueFindings = new Map<string, AuditFinding>();
      for (const finding of normalized) {
        if (!finding) continue;
        const existing = uniqueFindings.get(finding.id);
        if (!existing || severityRank(finding.severity) < severityRank(existing.severity)) uniqueFindings.set(finding.id, finding);
      }
      const threshold = severityRank(auditSettings.severityThreshold);
      coverageFindings.push(...[...uniqueFindings.values()]
        .filter((finding) => severityRank(finding.severity) <= threshold)
        .sort((left, right) => severityRank(left.severity) - severityRank(right.severity) || left.category.localeCompare(right.category))
        .slice(0, auditSettings.maxFindings));
    }
    // One list: the duplicates merged with who found each of them, then merged into what the report had (decisions kept, nothing dropped).
    const found = aggregateFindings([...coverageFindings, ...auditorFindings]);
    const before = previousReport?.findings ?? [];
    const refreshed = text ? refreshFindingStates(before, { texts: text.texts, profileVersions: profileVersions(input.catalog ?? input.auditors), now }) : before;
    const findings = mergeRerun(refreshed, found, { now });
    const missingContext = [...new Set([...context.missingContext, ...constitution.problems, ...(finalOutput?.missingContext ?? [])].filter(Boolean))];
    const runTotals = aggregateRuns(generationRuns);
    const extra = withProposals(previousReport?.extra, auditors, proposals);
    const report: AuditReport = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      type: "audit",
      id: `audit:${target.targetId}`,
      scope: target.scope,
      bookId: target.bookId,
      ...(target.chapterId ? { chapterId: target.chapterId } : {}),
      ...(target.paragraphId ? { paragraphId: target.paragraphId } : {}),
      ...(target.paragraphNum ? { paragraphNum: target.paragraphNum } : {}),
      targetId: target.targetId,
      targetTitle: target.title,
      reportPath: target.reportPath,
      sourcePath: target.sourcePath,
      href: target.href,
      sourceHref: target.sourceHref,
      language,
      depth,
      status: "completed",
      createdAt: previousReport?.createdAt || now,
      updatedAt: now,
      sourceManifest: context.sourceManifest,
      sourceHash: context.sourceHash,
      timelineVersion: context.timelineVersion,
      secretsVersion: context.secretsVersion,
      entityContextHash: context.entityContextHash,
      contextSettings: { ...auditSettings },
      strategy: "hierarchical-complete-coverage",
      passCount,
      chunkCount: chunks.length || auditorChunks.length,
      maxChunkCharacters: MAX_CHUNK_CHARACTERS,
      generationRuns: generationRuns.map((run) => ({ ...run })),
      ...runTotals,
      findings,
      // The summary is the complete-coverage audit's: a run of other auditors keeps the one it had.
      executiveSummary: finalOutput ? finalOutput.executiveSummary : previousReport?.executiveSummary ?? "",
      recommendedFixOrder: finalOutput ? finalOutput.recommendedFixOrder : previousReport?.recommendedFixOrder ?? [],
      finalAssessment: finalOutput ? finalOutput.finalAssessment : previousReport?.finalAssessment ?? "",
      auditResult: qualityAuditResult(findings, missingContext),
      missingContext,
      body: "",
      stale: false,
      ...(previousReport?.unreadableFindings ? { unreadableFindings: previousReport.unreadableFindings } : {}),
      ...(extra ? { extra } : {}),
    };
    report.body = renderAuditReportBody(report);
    assertNotAborted(input.signal);
    await commitImmediateMutation({ token: input.token, book: input.book, branch: input.branch, snapshot: reportSnapshot, content: serializeAuditReportFile(report), message: `Update ${target.scope} audit: ${target.title}`, signal: input.signal });
    input.onProgress?.({ state: "completed", completedCalls, totalCalls: completedCalls, currentPass: passCount, detail: target.reportPath });
    return { ...report, currentSourceHash: context.sourceHash };
  } catch (error) {
    input.onProgress?.({ state: isAbort(error, input.signal) ? "cancelled" : "failed", completedCalls, totalCalls, currentPass: passCount, detail: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// ─── The report file ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The report of a file, read by the engine as tolerantly as the site always read it; `null` when the file is not a report. */
export function parseAuditReport(path: string, raw: string): AuditReport | null {
  return parseAuditReportFile(path, raw).value;
}

/** The file of a report, written by the engine as the site writes it: a report it read and did not change is written back byte for byte. */
export function serializeAuditReport(report: AuditReport): string {
  return serializeAuditReportFile(report);
}

export function renderAuditBody(report: AuditReport): string {
  return renderAuditReportBody(report);
}

/** The settings a report was made with, as the site resolves them. */
function reportSettings(report: AuditReport): AuditSettings {
  return resolveBookAuditSettings({ auditSettings: report.contextSettings } as unknown as BookEntry);
}

export async function loadAuditReport(input: AuditServiceBase): Promise<AuditReport | null> {
  const target = resolveAuditTarget(input.structure, input.target);
  const file = await optionalRepositoryRead(() => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, target.reportPath)));
  if (!file) return null;
  const report = parseAuditReport(target.reportPath, file.content);
  if (!report) throw new Error(`Invalid audit report: ${target.reportPath}`);
  const context = await buildAuditContext({ ...input, contextSettings: reportSettings(report) });
  report.currentSourceHash = context.sourceHash;
  report.stale = report.sourceHash !== context.sourceHash;
  return report;
}

export async function deleteAudit(input: AuditServiceBase): Promise<void> {
  const target = resolveAuditTarget(input.structure, input.target);
  const existing = await optionalRepositoryRead(() => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, target.reportPath)));
  if (!existing) return;
  await deleteFile(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, target.reportPath), existing.sha, `Delete ${target.scope} audit: ${target.title}`);
}

/** The report of the target as a writer reads it: the file as it is now, and the findings that cannot be changed safely (a part of them cannot be read). */
async function reportForChange(input: AuditServiceBase): Promise<{ target: ResolvedAuditTarget; snapshot: Awaited<ReturnType<typeof captureImmediateMutation>>; report: AuditReport; unsafe: Set<string> }> {
  const target = resolveAuditTarget(input.structure, input.target);
  const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: target.reportPath, remoteHeadSha: input.expectedRemoteHeadSha, ...(input.signal ? { signal: input.signal } : {}) });
  if (!snapshot.content) throw new Error(`Audit report not found: ${target.reportPath}`);
  const reading = parseAuditReportFile(target.reportPath, snapshot.content);
  if (!reading.value) throw new Error(`Invalid audit report: ${target.reportPath}`);
  const unsafe = new Set(reading.problems.map((problem) => /^finding (\S+): .* it is kept as it is$/.exec(problem)?.[1]).filter((id): id is string => Boolean(id)));
  return { target, snapshot, report: reading.value, unsafe };
}

/**
 * Writes the report back (the snapshot it was read from is the version expected). A change of the statuses of its findings changes its result, which says
 * what is still open (`qualityAuditResult`); a note does not.
 */
async function writeReport(input: AuditServiceBase, snapshot: Awaited<ReturnType<typeof captureImmediateMutation>>, report: AuditReport, message: string, options: { statusesChanged?: boolean } = {}): Promise<AuditReport> {
  const updated: AuditReport = { ...report, updatedAt: new Date().toISOString(), ...(options.statusesChanged ? { auditResult: qualityAuditResult(report.findings, report.missingContext) } : {}) };
  updated.body = renderAuditReportBody(updated);
  await commitImmediateMutation({ token: input.token, book: input.book, branch: input.branch, snapshot, content: serializeAuditReportFile(updated), message, signal: input.signal });
  return updated;
}

/** The reason a status of the site is set with by a caller that gives none (the Copilot's «mark finding … ignored»): the engine needs one. */
const SITE_STATUS_REASON: Partial<Record<string, string>> = {
  ignored: "Marked as ignored by the author.",
  "false-positive": "Marked as a false positive by the author.",
  open: "Reopened by the author.",
  "needs-review": "Marked for review by the author.",
};

/** A finding in the status a caller asks with a status of the site or of the engine, as the engine allows it (a refusal throws, saying why). */
function withRequestedStatus(finding: QualityFinding, requested: string, at: string, reason?: string): QualityFinding {
  const read = readFindingStatus(requested);
  if (read.unknown !== undefined) throw new Error(`«${requested}» is not a status of a finding.`);
  const closed = isClosedFindingStatus(finding.status);
  const why = reason?.trim() || SITE_STATUS_REASON[requested];
  if (read.needsReview) {
    let base = finding;
    if (closed) {
      const reopened = transitionFinding(finding, "reopened", { by: "author", at, reason: why });
      if (reopened.ok === false) throw new Error(reopened.problem);
      base = reopened.finding;
    }
    return { ...base, needsReview: true, updatedAt: at };
  }
  const to: QualityFindingStatus = read.status === "open" && closed ? "reopened" : read.status;
  const needsWhy = to === "dismissed" || to === "false_positive" || to === "intentional" || to === "reopened";
  const result = transitionFinding(finding, to, { by: "author", at, ...(needsWhy && why ? { reason: why } : reason?.trim() ? { reason: reason.trim() } : {}) });
  if (result.ok === false) throw new Error(result.problem);
  return result.finding;
}

export async function updateAuditFinding(input: AuditServiceBase & { findingId: string; status?: AuditFindingStatus | QualityFindingStatus; authorNote?: string; reason?: string }): Promise<AuditReport> {
  const { target, snapshot, report, unsafe } = await reportForChange(input);
  const index = report.findings.findIndex((finding) => finding.id === input.findingId);
  if (index < 0) throw new Error(`Audit finding not found: ${input.findingId}`);
  const current = report.findings[index];
  const now = new Date().toISOString();
  let next = current;
  if (input.status !== undefined) {
    if (unsafe.has(current.id)) throw new Error(`The finding ${current.id} cannot be changed safely: part of it in ${target.reportPath} cannot be read.`);
    next = withRequestedStatus(next, input.status, now, input.reason);
  }
  if (input.authorNote !== undefined && input.authorNote !== next.authorNote) next = { ...next, authorNote: input.authorNote, updatedAt: now };
  if (next === current) return report;
  const findings = [...report.findings];
  findings[index] = next;
  return writeReport(input, snapshot, { ...report, findings }, `Update audit finding: ${current.description.slice(0, 72)}`, { statusesChanged: next.status !== current.status });
}

/** What a change of status did to one finding: done, or why not (the engine's words). */
export interface AuditFindingOutcome {
  id: string;
  ok: boolean;
  problem?: string;
}

/**
 * Moves findings of the report to a status, by the author, as the engine allows (a decision needs a reason, a closed finding can only be reopened): one
 * commit for all of them. `refresh` compares the findings with the texts and auditors as they are now first, as the page shows them. A finding the engine
 * refuses stays as it was, with the reason.
 */
export async function transitionAuditFindings(input: AuditServiceBase & { findingIds: readonly string[]; to: QualityFindingStatus; reason?: string; refresh?: Omit<QualityRefreshInput, "now"> }): Promise<{ report: AuditReport; outcomes: AuditFindingOutcome[] }> {
  const { target, snapshot, report, unsafe } = await reportForChange(input);
  const now = new Date().toISOString();
  const wanted = new Set(input.findingIds);
  const outcomes: AuditFindingOutcome[] = [];
  const base = input.refresh ? refreshFindingStates(report.findings, { ...input.refresh, now }) : report.findings;
  let changed = false;
  const findings = base.map((finding) => {
    if (!wanted.has(finding.id)) return finding;
    if (unsafe.has(finding.id)) {
      outcomes.push({ id: finding.id, ok: false, problem: `part of it in ${target.reportPath} cannot be read` });
      return finding;
    }
    const result = transitionFinding(finding, input.to, { by: "author", at: now, ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}) });
    if (result.ok === false) {
      outcomes.push({ id: finding.id, ok: false, problem: result.problem });
      return finding;
    }
    outcomes.push({ id: finding.id, ok: true });
    if (!result.unchanged) changed = true;
    return result.finding;
  });
  for (const id of input.findingIds) if (!outcomes.some((outcome) => outcome.id === id)) outcomes.push({ id, ok: false, problem: "the finding is not in the report" });
  if (!changed) return { report, outcomes };
  const written = await writeReport(input, snapshot, { ...report, findings }, `Update ${outcomes.filter((outcome) => outcome.ok).length} audit finding(s): ${input.to}`, { statusesChanged: true });
  return { report: written, outcomes };
}

/** What a verification found of one finding: verified, found again, not verified because the text did not change, or not one an auditor can check. */
export interface AuditVerificationOutcome {
  id: string;
  result: "verified" | "found-again" | "unchanged" | "cannot-verify";
  problem?: string;
}

/**
 * Verifies findings on the current text: the auditors of the selected findings (and only those) read the target again. A finding found again stays (one
 * waiting for the verification of a fix is reopened: `mergeRerun`); one not found again is verified only when the check was made on a text that changed
 * since it was found (`transitionFinding`); one made by no auditor, or on a text the report does not know, cannot be verified by an auditor. What the
 * auditors find besides is added to the report, as a rerun adds it.
 */
export async function verifyAuditFindings(input: AuditServiceBase & {
  settings: AppSettings;
  accountScope: string | null;
  findingIds: readonly string[];
  auditors: readonly AuditorProfile[];
  onProgress?: (progress: AuditProgress) => void;
}): Promise<{ report: AuditReport; outcomes: AuditVerificationOutcome[] }> {
  const { target, snapshot, report, unsafe } = await reportForChange(input);
  const auditSettings = resolveBookAuditSettings(input.book);
  const language = reportLanguage(input.structure, input.settings, auditSettings);
  const now = new Date().toISOString();
  const text = await loadAuditTargetText(input);
  const refreshed = refreshFindingStates(report.findings, { texts: text.texts, profileVersions: profileVersions(input.auditors), now });
  const wanted = new Set(input.findingIds);
  const outcomes = new Map<string, AuditVerificationOutcome>();
  const groups = new Map<string, { profile: AuditorProfile; findings: QualityFinding[] }>();
  for (const finding of refreshed) {
    if (!wanted.has(finding.id)) continue;
    const profile = finding.auditor ? input.auditors.find((entry) => entry.id === finding.auditor!.id) : undefined;
    if (!profile || isEditorialAuditor(profile) || !finding.targetHash || isClosedFindingStatus(finding.status) || unsafe.has(finding.id) || !text.texts.has(qualityTargetKey(finding))) {
      outcomes.set(finding.id, { id: finding.id, result: "cannot-verify" });
      continue;
    }
    const group = groups.get(profile.id) ?? { profile, findings: [] };
    group.findings.push(finding);
    groups.set(profile.id, group);
  }
  if (!groups.size) return { report, outcomes: [...outcomes.values()] };
  const context = await buildAuditContext({ ...input, contextSettings: auditSettings });
  const constitution = await loadConstitution(input, language);
  const totalCalls = groups.size * text.chunks.length;
  let completedCalls = 0;
  const runs: LlmRunMetadata[] = [];
  const found: QualityFinding[] = [];
  for (const { profile } of groups.values()) {
    const reference = auditorReference(context, text, profile);
    for (const chunk of text.chunks) {
      assertNotAborted(input.signal);
      input.onProgress?.({ state: "running", completedCalls, totalCalls, detail: profile.name });
      const result = await callAuditor({ settings: input.settings, accountScope: input.accountScope, signal: input.signal, profile, chunk, text, reference, constitution: constitution.text, language, label: `${target.scope} «${target.title}»`, now });
      runs.push(result.run);
      found.push(...result.findings);
      completedCalls += 1;
    }
  }
  assertNotAborted(input.signal);
  const again = new Set(found.flatMap((finding) => [finding.id, findingFingerprint(finding)]));
  let findings = mergeRerun(refreshed, aggregateFindings(found), { now });
  findings = findings.map((finding) => {
    if (!wanted.has(finding.id) || outcomes.has(finding.id)) return finding;
    const current = text.texts.get(qualityTargetKey(finding));
    if (!current) {
      outcomes.set(finding.id, { id: finding.id, result: "cannot-verify" });
      return finding;
    }
    if (again.has(finding.id) || again.has(findingFingerprint(finding))) {
      outcomes.set(finding.id, { id: finding.id, result: "found-again" });
      return { ...finding, verification: { at: now, by: "auditor", result: "failed", textHash: current.hash } };
    }
    const verification = { at: now, by: "auditor" as const, result: "verified" as const, textHash: current.hash };
    const result = transitionFinding(finding, "verified", { by: "auditor", at: now, verification, currentTextHash: current.hash });
    if (result.ok === false) {
      outcomes.set(finding.id, { id: finding.id, result: "unchanged", problem: result.problem });
      return finding;
    }
    outcomes.set(finding.id, { id: finding.id, result: "verified" });
    return result.finding;
  });
  const runTotals = aggregateRuns([...((report.generationRuns as unknown as LlmRunMetadata[]) ?? []), ...runs]);
  const written = await writeReport(input, snapshot, {
    ...report,
    findings,
    generationRuns: [...report.generationRuns, ...runs.map((run) => ({ ...run }))],
    ...runTotals,
    passCount: report.passCount + runs.length,
  }, `Verify ${wanted.size} audit finding(s): ${target.title}`, { statusesChanged: true });
  input.onProgress?.({ state: "completed", completedCalls, totalCalls: completedCalls, detail: target.reportPath });
  return { report: written, outcomes: input.findingIds.map((id) => outcomes.get(id) ?? { id, result: "cannot-verify" as const }) };
}

export { findOrphanAuditPaths };
