import { isMap, parseDocument, stringify } from "yaml";
import { PLOT_FILE, formatOrdinal } from "../book/paths.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import type { ProsePromotion } from "../editorial/versions/prose.js";

/**
 * What a book derives from its consolidated text, refreshed when a proposal is used (B27, F-W6) — in the same commit, and only from the text that was
 * adopted: the summary of each scene (the one the proposal brings, or a pending refresh), `plot.md` (rebuilt as core's `sync_plot` builds it, from the
 * summaries the finals will have), the story state (`state/status.md` marked stale with the changed paths, as core marks it) and a record of what still
 * needs a refresh that takes an AI call (the chapter's resume, the total resume, the summaries the proposal did not bring): `editorial/maintenance.yml`,
 * so that nothing pretends to be up to date. A derived file whose frontmatter cannot be read is never rewritten: its refresh goes to the record instead.
 */

export const WRITING_MAINTENANCE_FILE = "editorial/maintenance.yml";
export const STORY_STATE_STATUS_FILE = "state/status.md";

/** What a refresh is about: a scene's summary, the chapter's resume, the total resume, the story state, the plot. */
export const WRITING_MAINTENANCE_KINDS = ["summary", "chapter-resume", "total-resume", "story-state", "plot"] as const;
export type WritingMaintenanceKind = (typeof WRITING_MAINTENANCE_KINDS)[number];

/** One refresh to do: its kind and what it is about (the scene's final for a summary, the chapter for its resume). */
export interface WritingMaintenanceItem {
  kind: WritingMaintenanceKind;
  path?: string;
  chapter?: string;
}

/** The refreshes one promotion left to do, with where they came from. */
export interface WritingMaintenanceEntry {
  id: string;
  at: string;
  by: string;
  candidate?: string;
  chapter?: string;
  items: WritingMaintenanceItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function itemKey(item: WritingMaintenanceItem): string {
  return `${item.kind}\n${item.path ?? ""}\n${item.chapter ?? ""}`;
}

/** The record of the refreshes to do, read tolerantly; `null` when it cannot be read (it is then never rewritten). Absent file: no entry. */
export function readWritingMaintenance(content: string | null | undefined): { entries: WritingMaintenanceEntry[]; extra: Record<string, unknown> } | null {
  if (!content?.trim()) return { entries: [], extra: {} };
  const document = parseDocument(content);
  if (document.errors.length || (document.contents !== null && !isMap(document.contents))) return null;
  const raw = (document.toJSON() ?? {}) as Record<string, unknown>;
  const entries = (Array.isArray(raw.pending) ? raw.pending : []).flatMap((value): WritingMaintenanceEntry[] => {
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.at !== "string") return [];
    const items = (Array.isArray(value.items) ? value.items : []).flatMap((item): WritingMaintenanceItem[] => {
      if (!isRecord(item)) return [];
      const kind = WRITING_MAINTENANCE_KINDS.find((entry) => entry === item.kind);
      return kind ? [{ kind, ...(typeof item.path === "string" ? { path: item.path } : {}), ...(typeof item.chapter === "string" ? { chapter: item.chapter } : {}) }] : [];
    });
    return [{ id: value.id, at: value.at, by: typeof value.by === "string" ? value.by : "author", ...(typeof value.candidate === "string" ? { candidate: value.candidate } : {}), ...(typeof value.chapter === "string" ? { chapter: value.chapter } : {}), items }];
  });
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "pending" && key !== "version"));
  return { entries, extra };
}

function serializeMaintenance(entries: WritingMaintenanceEntry[], extra: Record<string, unknown>): string {
  return stringify({ version: 1, ...extra, pending: entries.filter((entry) => entry.items.length) });
}

/** Every refresh still to do, each once (the newest entry that asks it). */
export function pendingWritingMaintenance(content: string | null | undefined): WritingMaintenanceItem[] {
  const reading = readWritingMaintenance(content);
  if (!reading) return [];
  const seen = new Map<string, WritingMaintenanceItem>();
  for (const entry of reading.entries) for (const item of entry.items) seen.set(itemKey(item), item);
  return [...seen.values()];
}

/**
 * The record with one more entry (an item already asked by an earlier entry moves to this one: asked once); `null` when the record cannot be read (the
 * caller says the refreshes instead of writing over it).
 */
export function addWritingMaintenance(file: { content: string; hash: string } | null, entry: WritingMaintenanceEntry): BookFileChange | null {
  const reading = readWritingMaintenance(file?.content);
  if (!reading) return null;
  const keys = new Set(entry.items.map(itemKey));
  const earlier = reading.entries.map((existing) => ({ ...existing, items: existing.items.filter((item) => !keys.has(itemKey(item))) }));
  return { path: WRITING_MAINTENANCE_FILE, content: serializeMaintenance([...earlier, entry], reading.extra), expectedHash: file?.hash ?? null };
}

/** The record without the refreshes done (`done`); `null` when it cannot be read or nothing changes. */
export function resolveWritingMaintenance(file: { content: string; hash: string } | null, done: readonly WritingMaintenanceItem[]): BookFileChange | null {
  const reading = readWritingMaintenance(file?.content);
  if (!reading || !file) return null;
  const keys = new Set(done.map(itemKey));
  const entries = reading.entries.map((entry) => ({ ...entry, items: entry.items.filter((item) => !keys.has(itemKey(item))) }));
  const content = serializeMaintenance(entries, reading.extra);
  return content === file.content ? null : { path: WRITING_MAINTENANCE_FILE, content, expectedHash: file.hash };
}

// ─── plot.md, as core's sync_plot builds it ─────────────────────────────────

function summarizeText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}...`;
}

function bulletLines(values: Array<string | undefined>): string {
  const filtered = values.filter((value): value is string => Boolean(value && value.trim()));
  return filtered.length > 0 ? filtered.map((value) => `- ${value}`).join("\n") : "- Add notes here.";
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function matchesChapterReference(reference: unknown, slug: string): boolean {
  if (typeof reference !== "string") return false;
  const normalized = reference.trim();
  if (!normalized) return false;
  return [normalized, normalized.replace(/^chapter:/, ""), normalized.replace(/^chapters\//, "").replace(/\/chapter\.md$/, "")].includes(slug);
}

/** A chapter as the plot reads it. */
export interface PlotChapter {
  slug: string;
  number: number;
  title: string;
  summary?: string;
  body: string;
  timelineRef?: string;
  /** Its scenes in order: the summary each has (or will have), or its text. */
  scenes: Array<{ summary?: string; body: string }>;
}

/** The text of `plot.md` as core's `sync_plot` writes it, from the chapters (in order), the secrets and the events of the timeline (their frontmatters). */
export function plotMarkdown(input: { bookTitle?: string; chapters: readonly PlotChapter[]; secrets: ReadonlyArray<Record<string, unknown>>; timelineEvents: ReadonlyArray<{ slug: string; metadata: Record<string, unknown> }>; frontmatter?: Record<string, unknown> }): string {
  const sections = input.chapters.map((chapter) => {
    const summary = (chapter.summary ?? summarizeText(chapter.body, 320)) || "Add chapter summary here.";
    const sceneLines = chapter.scenes.map((scene) => scene.summary ?? summarizeText(scene.body, 190)).filter((value) => Boolean(value && value.trim())).slice(0, 4);
    const revealed = input.secrets.filter((secret) => matchesChapterReference(secret.reveal_in, chapter.slug));
    const chapterRef = chapter.timelineRef?.trim() ?? "";
    const events = input.timelineEvents.filter((event) => {
      const participants = Array.isArray(event.metadata.participants) ? event.metadata.participants.map((value) => String(value)) : [];
      return [String(event.metadata.id ?? ""), String(event.metadata.title ?? ""), ...participants].some((value) => value === chapterRef || value === `chapter:${chapter.slug}` || value === chapter.slug);
    });
    const dated = events.length
      ? events.map((event) => [String(event.metadata.title ?? event.metadata.id ?? event.slug), textOf(event.metadata.date) ? `date ${event.metadata.date}` : undefined, textOf(event.metadata.significance) ? summarizeText(String(event.metadata.significance), 120) : undefined].filter(Boolean).join(" - "))
      : chapterRef ? [`Timeline reference: ${chapterRef}`] : [];
    return [
      `## Chapter ${formatOrdinal(chapter.number)} ${chapter.title}`,
      "",
      summary,
      "",
      "### What Happens",
      "",
      bulletLines(sceneLines.length > 0 ? sceneLines : ["Add paragraph summaries or chapter summary details here."]),
      "",
      "### Secrets Revealed",
      "",
      bulletLines(revealed.length > 0 ? revealed.map((secret) => {
        const holders = Array.isArray(secret.holders) ? secret.holders.map((value) => String(value)).filter(Boolean) : [];
        return [String(secret.title ?? secret.id ?? "Unnamed secret"), `how: ${textOf(secret.reveal_strategy) ? summarizeText(String(secret.reveal_strategy), 130) : "reveal method not set"}`, `by: ${holders.join(", ") || "not set"}`, textOf(secret.known_from) ? `safe from: ${secret.known_from}` : undefined].filter(Boolean).join("; ");
      }) : ["No secret reveal is explicitly tied to this chapter yet."]),
      "",
      "### Dates And Timeline",
      "",
      bulletLines(dated.length > 0 ? dated : [chapterRef ? `Timeline reference: ${chapterRef}` : "No chapter-level timeline anchor is set yet."]),
      "",
    ].join("\n");
  });
  const unrevealed = input.secrets
    .filter((secret) => !secret.reveal_in || !input.chapters.some((chapter) => matchesChapterReference(secret.reveal_in, chapter.slug)))
    .map((secret) => `${String(secret.title ?? secret.id ?? "Unnamed secret")} - reveal_in: ${typeof secret.reveal_in === "string" ? secret.reveal_in : "not assigned"}`);
  const body = [
    "# Plot Overview",
    "",
    `- Book: ${input.bookTitle ?? "Untitled book"}`,
    `- Chapters tracked: ${input.chapters.length}`,
    `- Secrets tracked: ${input.secrets.length}`,
    `- Timeline events tracked: ${input.timelineEvents.length}`,
    "",
    "# Chapter Map",
    "",
    ...(sections.length > 0 ? sections : ["No chapters yet. Add chapters and scenes, then sync this file again.", ""]),
    "# Pending Or Unplaced Reveals",
    "",
    bulletLines(unrevealed.length > 0 ? unrevealed : ["All current secrets are tied to a chapter reveal, or no secrets exist yet."]),
  ].join("\n");
  return renderMarkdown({ ...(input.frontmatter ?? {}), type: "plot", id: "plot:main", title: `${input.bookTitle ?? "Book"} Plot` }, body);
}

// ─── The story state, marked stale as core marks it ──────────────────────────

/** `state/status.md` marked stale with the changed paths (core's format, every other key kept); `null` when its frontmatter cannot be read. */
export function storyStateDirtyContent(existing: string | null, changedPaths: readonly string[], now: Date, reason: string): string | null {
  const document = existing ? parseMarkdown(existing) : null;
  if (document?.error) return null;
  const fm = document?.frontmatter ?? {};
  const paths = [...new Set([...(Array.isArray(fm.changed_paths) ? fm.changed_paths.filter((value): value is string => typeof value === "string") : []), ...changedPaths])].filter((value) => value.trim()).sort((left, right) => left.localeCompare(right));
  const lastSync = textOf(fm.last_story_state_sync_at);
  const mutation = now.toISOString();
  return renderMarkdown({
    ...fm,
    type: "story-state-status",
    id: "story-state:status",
    title: "Story State Status",
    dirty: true,
    last_story_mutation_at: mutation,
    ...(lastSync ? { last_story_state_sync_at: lastSync } : {}),
    changed_paths: paths,
    reason,
  }, [
    "# Story State Status",
    "",
    "- Dirty: yes",
    `- Last story mutation: ${mutation}`,
    `- Last story state sync: ${lastSync ?? "not recorded"}`,
    `- Pending changed paths: ${paths.join(", ") || "none"}`,
    `- Reason: ${reason}`,
    "",
    "## Next Action",
    "",
    "Run `sync_story_state` manually after chapter or paragraph rewrites when you want refreshed state snapshots.",
  ].join("\n"));
}

// ─── All of it, for a promotion ──────────────────────────────────────────────

async function readMany(read: (path: string) => Promise<{ content: string; hash: string } | null>, paths: string[]): Promise<Map<string, { content: string; hash: string }>> {
  const files = await Promise.all(paths.map(async (path) => [path, await read(path)] as const));
  return new Map(files.filter((entry): entry is readonly [string, { content: string; hash: string }] => Boolean(entry[1])));
}

const CHAPTER_FILE = /^chapters\/([^/]+)\/chapter\.md$/;
const SCENE_FILE = /^chapters\/([^/]+)\/(\d{3}(?:-[^/]*)?)\.md$/;

/**
 * The derived changes of a promotion, for the same commit: `plot.md` rebuilt from the finals as the promotion leaves them (a scene whose summary still
 * describes the previous text is read from its new text instead), the story state marked stale, and the record of the refreshes that need an AI call. `files`
 * lists the paths of the book as they are now. A draft target (a proposal used as working draft) changes no consolidated text: nothing is derived.
 */
export async function promotionDerivedChanges(input: {
  store: Pick<BookStore, "read">;
  files: readonly string[];
  promotion: Pick<ProsePromotion, "candidate" | "target" | "chapter" | "changes" | "summaries">;
  now: Date;
  by: string;
}): Promise<{ changes: BookFileChange[]; pending: WritingMaintenanceItem[] }> {
  const { promotion } = input;
  if (promotion.target !== "final") return { changes: [], pending: [] };
  const pendingContent = new Map(promotion.changes.filter((change) => change.path.startsWith("chapters/")).map((change) => [change.path, change.content]));
  const read = async (path: string) => {
    if (pendingContent.has(path)) {
      const content = pendingContent.get(path);
      return content === null || content === undefined ? null : { content, hash: "" };
    }
    return input.store.read(path);
  };
  const paths = new Set(input.files);
  for (const [path, content] of pendingContent) {
    if (content === null) paths.delete(path);
    else paths.add(path);
  }
  const changedPaths = [...pendingContent.keys()].sort();
  const changes: BookFileChange[] = [];
  const pending: WritingMaintenanceItem[] = [
    ...promotion.summaries.stale.map((path) => ({ kind: "summary" as const, path })),
    { kind: "chapter-resume", chapter: promotion.chapter },
    { kind: "total-resume" },
    { kind: "story-state" },
  ];

  // plot.md: the chapters and their first scenes, the secrets and the timeline, read as the commit will leave them.
  const plot = await plotChange({ store: input.store, paths: [...paths], read, staleSummaries: new Set(promotion.summaries.stale) });
  if (plot.unreadable) pending.push({ kind: "plot" });
  else if (plot.change) changes.push(plot.change);

  // The story state: marked stale with what changed, as core marks it after a rewrite.
  const status = await input.store.read(STORY_STATE_STATUS_FILE);
  const dirty = storyStateDirtyContent(status?.content ?? null, changedPaths, input.now, "paragraph-updated");
  if (dirty !== null) changes.push({ path: STORY_STATE_STATUS_FILE, content: dirty, expectedHash: status?.hash ?? null });

  // What needs an AI call is recorded, never pretended done.
  const record = await input.store.read(WRITING_MAINTENANCE_FILE);
  const entry: WritingMaintenanceEntry = { id: `${input.now.toISOString().replace(/[:.]/g, "-")}-${promotion.candidate}`, at: input.now.toISOString(), by: input.by, candidate: promotion.candidate, chapter: promotion.chapter, items: pending };
  const maintenance = addWritingMaintenance(record, entry);
  if (maintenance) changes.push(maintenance);
  return { changes, pending };
}

/**
 * `plot.md` rebuilt as core's `sync_plot` builds it, from the files of the book (`paths`) as `read` gives them (a commit's pending content first): the
 * chapters and their scenes (a scene in `staleSummaries` is read from its text, its summary describing a previous one), the secrets, the timeline.
 * `unreadable`: its frontmatter cannot be read (it is never rewritten); `change`: `null` when it is already as it would be written.
 */
export async function plotChange(input: { store: Pick<BookStore, "read">; paths: readonly string[]; read?: (path: string) => Promise<{ content: string; hash: string } | null>; staleSummaries?: ReadonlySet<string> }): Promise<{ change: BookFileChange | null; unreadable: boolean }> {
  const read = input.read ?? ((path: string) => input.store.read(path));
  const paths = input.paths;
  const chapterSlugs = paths.map((path) => CHAPTER_FILE.exec(path)?.[1]).filter((slug): slug is string => Boolean(slug));
  const scenePaths = paths.filter((path) => SCENE_FILE.test(path));
  const secretPaths = paths.filter((path) => /^secrets\/[^/]+\.md$/.test(path));
  const timelinePaths = paths.filter((path) => /^timelines\/events\/[^/]+\.md$/.test(path));
  const plot = await input.store.read(PLOT_FILE);
  const plotDocument = plot ? parseMarkdown(plot.content) : null;
  if (plotDocument?.error) return { change: null, unreadable: true };
  {
    const files = await readMany(read, [...chapterSlugs.map((slug) => `chapters/${slug}/chapter.md`), ...scenePaths, ...secretPaths, ...timelinePaths, "book.md"]);
    const staleSummaries = input.staleSummaries ?? new Set<string>();
    const chapters: PlotChapter[] = chapterSlugs.flatMap((slug) => {
      const file = files.get(`chapters/${slug}/chapter.md`);
      const document = file ? parseMarkdown(file.content) : null;
      if (!document || document.error) return [];
      const number = typeof document.frontmatter.number === "number" ? document.frontmatter.number : Number(slug.slice(0, 3)) || 0;
      const scenes = scenePaths.filter((path) => SCENE_FILE.exec(path)?.[1] === slug).flatMap((path) => {
        const scene = files.get(path);
        const parsed = scene ? parseMarkdown(scene.content) : null;
        if (!parsed || parsed.error) return [];
        const sceneNumber = typeof parsed.frontmatter.number === "number" ? parsed.frontmatter.number : Number(SCENE_FILE.exec(path)![2].slice(0, 3));
        const summary = staleSummaries.has(path) ? undefined : textOf(parsed.frontmatter.summary);
        return [{ number: sceneNumber, slug: path, summary, body: parsed.body }];
      }).sort((left, right) => left.number - right.number || left.slug.localeCompare(right.slug));
      return [{ slug, number, title: textOf(document.frontmatter.title) ?? slug, ...(textOf(document.frontmatter.summary) ? { summary: String(document.frontmatter.summary) } : {}), body: document.body, ...(textOf(document.frontmatter.timeline_ref) ? { timelineRef: String(document.frontmatter.timeline_ref) } : {}), scenes: scenes.map((scene) => ({ ...(scene.summary ? { summary: scene.summary } : {}), body: scene.body })) }];
    }).sort((left, right) => left.number - right.number || left.slug.localeCompare(right.slug));
    const frontmatterOf = (path: string) => {
      const file = files.get(path);
      const document = file ? parseMarkdown(file.content) : null;
      return document && !document.error ? document.frontmatter : null;
    };
    const secrets = secretPaths.map(frontmatterOf).filter((value): value is Record<string, unknown> => Boolean(value));
    const timelineEvents = timelinePaths.flatMap((path) => {
      const metadata = frontmatterOf(path);
      return metadata ? [{ slug: path.split("/").pop()!.replace(/\.md$/, ""), metadata }] : [];
    });
    const book = frontmatterOf("book.md");
    const { type: _type, id: _id, title: _title, ...keys } = plotDocument?.frontmatter ?? {};
    const content = plotMarkdown({ ...(textOf(book?.title) ? { bookTitle: String(book!.title) } : {}), chapters, secrets, timelineEvents, frontmatter: keys });
    return { change: content !== plot?.content ? { path: PLOT_FILE, content, expectedHash: plot?.hash ?? null } : null, unreadable: false };
  }
}
