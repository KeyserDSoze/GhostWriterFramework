import { FrontmatterError, assertFrontmatterReadable, parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { lockedDecisions, readBibleDecisions } from "../book/bible.js";
import { readBibleThemes, readBibleWorld } from "../book/design.js";
import { clipText, isItalian, truncate } from "../util/text.js";

/**
 * The Author Vision («Costituzione narrativa»): what the author wants the work to communicate and to be, and the limits within which every
 * agent works. It is neither the Director's prompt nor the Synopsis. It lives in `bible/vision.md` (a book's, or a saga's in the saga's
 * repository) for what no other file says — the experience, the identity of the work, the messages, the purpose, the boundaries, the
 * principles that cannot be given up, what to avoid, what may be rethought and what is protected — and it REFERS to the files that already
 * say the rest (the description of `outline/book.md`, genre and audience and tone and themes of `bible/themes.md`, the rules of `bible/world.md`,
 * the locked decisions of `bible/decisions.md`): nothing is copied twice.
 *
 * Every item says whose it is: the author's (`author`), locked by the author (`locked`: binds and no agent may change it), adopted by the
 * Director under the author's delegation (`adopted`: binds the agents, and stays distinguishable from the author's own word), or only proposed
 * by an agent (`proposed`: a draft, never the author's will) or rejected. Only the author locks; a proposal never becomes the author's by itself.
 */

export const BIBLE_VISION_FILE = "bible/vision.md";
export const VISION_SCHEMA_VERSION = 1;
export const VISION_ITEMS_MAX = 60;
export const VISION_TEXT_MAX_CHARS = 1200;

export const VISION_SECTIONS = ["experience", "identity", "messages_primary", "messages_secondary", "purpose", "boundaries", "principles", "avoid", "open_to_rethink", "protected"] as const;
export type VisionSection = (typeof VISION_SECTIONS)[number];

export type VisionItemStatus = "author" | "locked" | "adopted" | "proposed" | "rejected";
export const VISION_ITEM_STATUSES: readonly VisionItemStatus[] = ["author", "locked", "adopted", "proposed", "rejected"];

/** What kind of statement an item is: an intention, a preference, a recommendation (an agent's), or a constraint. */
export type VisionItemKind = "intent" | "preference" | "recommendation" | "constraint";

export type VisionAuthor = "author" | "director" | "brainstormer" | "editorial" | "autopilot" | "copilot";

export interface VisionItem {
  /** `v-001`, `v-002`…: never reused. */
  id: string;
  text: string;
  status: VisionItemStatus;
  kind: VisionItemKind;
  by: VisionAuthor;
  date: string;
  /** The file or reference the item comes from or refers to, when it does. */
  source?: string;
  /** Why an agent proposed it, or why it was rejected. */
  reason?: string;
  history?: Array<{ at: string; by: VisionAuthor; from: VisionItemStatus; to: VisionItemStatus; reason?: string }>;
  /** Keys this version does not know, kept. */
  extra?: Record<string, unknown>;
}

export interface BibleVision {
  sections: Record<VisionSection, VisionItem[]>;
  notes: string;
}

export const VISION_SECTION_LABELS: Readonly<Record<VisionSection, { en: string; it: string }>> = Object.freeze({
  experience: { en: "Experience for the reader", it: "Esperienza per il lettore" },
  identity: { en: "Identity of the work", it: "Identità dell'opera" },
  messages_primary: { en: "Main messages", it: "Messaggi principali" },
  messages_secondary: { en: "Secondary messages", it: "Messaggi secondari" },
  purpose: { en: "Purpose", it: "Finalità" },
  boundaries: { en: "Creative boundaries", it: "Confini creativi" },
  principles: { en: "Principles that cannot be given up", it: "Principi irrinunciabili" },
  avoid: { en: "To avoid", it: "Da evitare" },
  open_to_rethink: { en: "Open to being rethought", it: "Ripensabile radicalmente" },
  protected: { en: "Protected", it: "Protetto" },
});

const ITEM_KEYS = new Set(["id", "text", "status", "kind", "by", "date", "source", "reason", "history"]);
const AUTHORS: readonly VisionAuthor[] = ["author", "director", "brainstormer", "editorial", "autopilot", "copilot"];
const KINDS: readonly VisionItemKind[] = ["intent", "preference", "recommendation", "constraint"];

function isMapping(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function line(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).replace(/\r\n?/g, "\n").trim() : "";
}

function dayOf(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(line(value));
  return match ? match[1] : "";
}

export function emptyBibleVision(): BibleVision {
  return { sections: Object.fromEntries(VISION_SECTIONS.map((section) => [section, []])) as unknown as Record<VisionSection, VisionItem[]>, notes: "" };
}

function readItem(raw: unknown, section: VisionSection, problems: string[]): VisionItem | null {
  if (typeof raw === "string") {
    const text = line(raw);
    // A plain line written by hand in the file is the author's.
    return text ? { id: "", text: clipText(text, VISION_TEXT_MAX_CHARS), status: "author", kind: "intent", by: "author", date: "" } : null;
  }
  if (!isMapping(raw)) {
    problems.push(`an item of ${section} is not text or a mapping: it is not read`);
    return null;
  }
  const text = line(raw.text);
  if (!text) {
    problems.push(`an item of ${section} has no text: it is not read`);
    return null;
  }
  if (text.length > VISION_TEXT_MAX_CHARS) problems.push(`an item of ${section} is longer than ${VISION_TEXT_MAX_CHARS} characters`);
  const status = line(raw.status).toLowerCase();
  if (status && !VISION_ITEM_STATUSES.includes(status as VisionItemStatus)) problems.push(`the item ${line(raw.id) || text.slice(0, 30)} of ${section} has an unknown status «${status}»`);
  const by = line(raw.by).toLowerCase();
  const kind = line(raw.kind).toLowerCase();
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) if (!ITEM_KEYS.has(key)) extra[key] = value;
  const history = Array.isArray(raw.history) ? raw.history.filter(isMapping).map((entry) => ({
    at: line(entry.at),
    by: (AUTHORS.includes(line(entry.by) as VisionAuthor) ? line(entry.by) : "author") as VisionAuthor,
    from: (VISION_ITEM_STATUSES.includes(line(entry.from) as VisionItemStatus) ? line(entry.from) : "proposed") as VisionItemStatus,
    to: (VISION_ITEM_STATUSES.includes(line(entry.to) as VisionItemStatus) ? line(entry.to) : "proposed") as VisionItemStatus,
    ...(line(entry.reason) ? { reason: line(entry.reason) } : {}),
  })) : undefined;
  return {
    id: line(raw.id),
    text: clipText(text, VISION_TEXT_MAX_CHARS),
    // An item whose status cannot be read is treated as a proposal: never as the author's word.
    status: VISION_ITEM_STATUSES.includes(status as VisionItemStatus) ? (status as VisionItemStatus) : status ? "proposed" : "author",
    kind: KINDS.includes(kind as VisionItemKind) ? (kind as VisionItemKind) : "intent",
    by: AUTHORS.includes(by as VisionAuthor) ? (by as VisionAuthor) : "author",
    date: dayOf(raw.date),
    ...(line(raw.source) ? { source: line(raw.source) } : {}),
    ...(line(raw.reason) ? { reason: line(raw.reason) } : {}),
    ...(history?.length ? { history } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

/** The vision of `bible/vision.md` (empty when there is none), and what could not be read (in English). Items without an id get one. */
export function readBibleVision(content: string | null | undefined): { value: BibleVision; problems: string[] } {
  const problems: string[] = [];
  const document = parseMarkdown(content ?? "");
  if (document.error) problems.push(`the frontmatter cannot be read: ${document.error}`);
  const value = emptyBibleVision();
  value.notes = document.body;
  const seen = new Set<string>();
  const used: string[] = [];
  for (const section of VISION_SECTIONS) {
    const raw = document.frontmatter[section];
    if (raw === undefined || raw === null) continue;
    const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split("\n").filter((entry) => entry.trim()) : null;
    if (!list) {
      problems.push(`${section} must be a list: it is not read`);
      continue;
    }
    if (list.length > VISION_ITEMS_MAX) problems.push(`${section} contains more than ${VISION_ITEMS_MAX} items`);
    for (const entry of list.slice(0, VISION_ITEMS_MAX)) {
      const item = readItem(typeof entry === "string" ? entry.replace(/^[-*•]\s+/, "") : entry, section, problems);
      if (!item) continue;
      if (item.id && seen.has(item.id)) {
        problems.push(`the item ${item.id} appears twice: the second is not read`);
        continue;
      }
      if (item.id) seen.add(item.id);
      used.push(item.id);
      value.sections[section].push(item);
    }
  }
  for (const section of VISION_SECTIONS) {
    for (const item of value.sections[section]) {
      if (!item.id) {
        item.id = nextVisionId([...used]);
        used.push(item.id);
      }
    }
  }
  return { value, problems };
}

/** The vision as a constraint the agents may trust: an unreadable file is a refusal, never an empty vision. */
export function requireBibleVision(content: string | null | undefined, language?: string): BibleVision {
  const reading = readBibleVision(content);
  if (reading.problems.length) throw new FrontmatterError(BIBLE_VISION_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function itemMapping(item: VisionItem): Record<string, unknown> {
  return {
    ...(item.extra ?? {}),
    id: item.id,
    text: item.text,
    status: item.status,
    kind: item.kind,
    by: item.by,
    date: item.date || undefined,
    source: item.source || undefined,
    reason: item.reason || undefined,
    history: item.history?.length ? item.history : undefined,
  };
}

/** `bible/vision.md` with this vision; the keys of `existing` the format does not manage are kept, and so is its body unless `notes` is given. */
export function serializeBibleVision(value: Partial<BibleVision>, existing?: string | null): string {
  const document = parseMarkdown(existing ?? "");
  assertFrontmatterReadable(BIBLE_VISION_FILE, document);
  requireBibleVision(existing);
  const sections: Record<string, unknown> = {};
  for (const section of VISION_SECTIONS) {
    const items = (value.sections?.[section] ?? []).slice(0, VISION_ITEMS_MAX);
    sections[section] = items.length ? items.map(itemMapping) : undefined;
  }
  return renderMarkdown({
    ...document.frontmatter,
    type: "bible",
    id: "bible:vision",
    title: typeof document.frontmatter.title === "string" && document.frontmatter.title.trim() ? document.frontmatter.title : "Constitution",
    schema_version: VISION_SCHEMA_VERSION,
    ...sections,
  }, (value.notes ?? document.body ?? "").trim());
}

export function nextVisionId(ids: readonly string[]): string {
  const highest = ids.reduce((most, id) => {
    const match = /^v-(\d+)$/.exec(id);
    return match ? Math.max(most, Number(match[1])) : most;
  }, 0);
  return `v-${String(highest + 1).padStart(3, "0")}`;
}

function allIds(vision: BibleVision): string[] {
  return VISION_SECTIONS.flatMap((section) => vision.sections[section].map((item) => item.id));
}

function findItem(vision: BibleVision, id: string): { section: VisionSection; index: number } | null {
  for (const section of VISION_SECTIONS) {
    const index = vision.sections[section].findIndex((item) => item.id === id);
    if (index >= 0) return { section, index };
  }
  return null;
}

/**
 * Items an agent proposes for the vision: always `proposed` (a draft, never the author's will), whoever proposes them and however they are asked.
 * Returns the new file; nothing that exists is changed.
 */
export function proposeVisionItems(existing: string | null | undefined, proposals: ReadonlyArray<{ section: VisionSection; text: string; kind?: VisionItemKind; reason?: string; source?: string }>, by: Exclude<VisionAuthor, "author">, now: Date): { content: string; items: VisionItem[] } {
  const { value } = readBibleVision(existing);
  const ids = allIds(value);
  const items: VisionItem[] = [];
  for (const proposal of proposals) {
    const text = clipText(line(proposal.text), VISION_TEXT_MAX_CHARS);
    if (!text || !VISION_SECTIONS.includes(proposal.section)) continue;
    const item: VisionItem = { id: nextVisionId(ids), text, status: "proposed", kind: proposal.kind && KINDS.includes(proposal.kind) ? proposal.kind : "recommendation", by, date: now.toISOString().slice(0, 10), ...(proposal.source ? { source: proposal.source } : {}), ...(proposal.reason ? { reason: clipText(proposal.reason, VISION_TEXT_MAX_CHARS) } : {}) };
    ids.push(item.id);
    items.push(item);
    value.sections[proposal.section].push(item);
  }
  return { content: serializeBibleVision(value, existing), items };
}

export class VisionPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisionPermissionError";
  }
}

/**
 * Changes the status of an item, with the rules of the vision: only the author makes an item hers or locks or unlocks it; the Director may adopt
 * a proposal only under the author's delegation and never touches what is locked; nobody but the author rejects what is the author's. Every
 * change is kept in the history of the item.
 */
export function setVisionItemStatus(existing: string | null | undefined, id: string, to: VisionItemStatus, actor: { by: VisionAuthor; delegated?: boolean; reason?: string }, now: Date): string {
  const { value } = readBibleVision(existing);
  const found = findItem(value, id);
  if (!found) throw new VisionPermissionError(`There is no item ${id} in the vision.`);
  const item = value.sections[found.section][found.index];
  const from = item.status;
  if (from === to) return serializeBibleVision(value, existing);
  if (actor.by !== "author") {
    if (from === "locked" || from === "author") throw new VisionPermissionError(`Only the author changes the item ${id}: it is the author's.`);
    if (to === "locked" || to === "author") throw new VisionPermissionError("Only the author makes an item hers or locks it.");
    if (to === "adopted" && !(actor.by === "director" && actor.delegated)) throw new VisionPermissionError("A proposal is adopted only by the Director, under the author's delegation.");
  }
  item.history = [...(item.history ?? []), { at: now.toISOString(), by: actor.by, from, to, ...(actor.reason ? { reason: actor.reason } : {}) }];
  item.status = to;
  return serializeBibleVision(value, existing);
}

// ─── The Constitution as the agents read it ─────────────────────────────────

export interface AuthorVisionSources {
  /** `bible/vision.md` of the book. */
  vision?: string | null;
  /** `bible/vision.md` of the saga the book belongs to, when it does. */
  sagaVision?: string | null;
  /** `outline/book.md`: the description of the book. */
  outlineBook?: string | null;
  themes?: string | null;
  world?: string | null;
  decisions?: string | null;
}

export interface AuthorVisionItem extends VisionItem {
  section: VisionSection;
  /** Where it comes from: the book's vision or the saga's. */
  scope: "book" | "saga";
}

export interface AuthorVision {
  items: AuthorVisionItem[];
  description: string;
  genreAudience: { audience: string; tone: string; themes: string[] };
  worldRules: string[];
  lockedDecisions: Array<{ id: string; decision: string }>;
  problems: string[];
}

/** The Constitution of a book, composed from its files (and the saga's vision, when it has one) without copying them. */
export function composeAuthorVision(sources: AuthorVisionSources): AuthorVision {
  const problems: string[] = [];
  const items: AuthorVisionItem[] = [];
  const add = (content: string | null | undefined, scope: "book" | "saga") => {
    if (!content) return;
    const reading = readBibleVision(content);
    for (const problem of reading.problems) problems.push(`${scope === "saga" ? "saga " : ""}${BIBLE_VISION_FILE}: ${problem}`);
    for (const section of VISION_SECTIONS) for (const item of reading.value.sections[section]) items.push({ ...item, section, scope });
  };
  add(sources.sagaVision, "saga");
  add(sources.vision, "book");
  const themes = readBibleThemes(sources.themes);
  const world = readBibleWorld(sources.world);
  const decisions = readBibleDecisions(sources.decisions).value;
  return {
    items,
    description: parseMarkdown(sources.outlineBook ?? "").body.trim(),
    genreAudience: { audience: themes.audience, tone: themes.tone, themes: themes.themes },
    worldRules: world.rules,
    lockedDecisions: lockedDecisions(decisions).map((decision) => ({ id: decision.id, decision: decision.decision })),
    problems,
  };
}

export const VISION_BLOCK_MAX_CHARS = 6000;

/**
 * What every agent is told of the Constitution, as constraints: what binds (the author's items, the locked ones, those adopted under delegation,
 * of the saga and of the book), what may be rethought, what is protected. Proposals are left out unless asked (`includeProposed`, for the
 * agents that review them), and then marked as proposals. Deterministic, with no date: it is the stable part of a prompt.
 */
export function visionBlock(vision: AuthorVision, options: { language?: string; includeProposed?: boolean; maxChars?: number } = {}): string {
  const binding = vision.items.filter((item) => item.status === "author" || item.status === "locked" || item.status === "adopted");
  const proposed = options.includeProposed ? vision.items.filter((item) => item.status === "proposed") : [];
  if (!binding.length && !proposed.length && !vision.genreAudience.themes.length && !vision.genreAudience.tone && !vision.genreAudience.audience) return "";
  const lines: string[] = ["THE AUTHOR'S CONSTITUTION (the work's intentions and limits: follow them; a LOCKED item can never be changed or worked around; items of the saga bind every volume):"];
  const describe = (item: AuthorVisionItem) => `- [${item.scope === "saga" ? "saga " : ""}${item.status === "locked" ? "LOCKED" : item.status === "adopted" ? "adopted by the Director" : "author"}] ${item.text}`;
  for (const section of VISION_SECTIONS) {
    const entries = binding.filter((item) => item.section === section);
    if (!entries.length) continue;
    lines.push(`${VISION_SECTION_LABELS[section].en}:`);
    for (const item of entries) lines.push(describe(item));
  }
  if (vision.genreAudience.audience) lines.push(`Audience: ${vision.genreAudience.audience}`);
  if (vision.genreAudience.tone) lines.push(`Tone: ${vision.genreAudience.tone}`);
  if (vision.genreAudience.themes.length) lines.push(`Themes: ${vision.genreAudience.themes.join("; ")}`);
  if (proposed.length) {
    lines.push("PROPOSALS FOR THE CONSTITUTION (not the author's will: drafts to judge, never constraints):");
    for (const item of proposed) lines.push(`- (${item.id}, proposed by ${item.by}) [${VISION_SECTION_LABELS[item.section].en}] ${item.text}`);
  }
  return truncate(lines.join("\n"), options.maxChars ?? VISION_BLOCK_MAX_CHARS);
}

/** What an agent may do with the work, in one line: what it may rethink and what it must not touch (the freedom of the agents). */
export function visionFreedom(vision: AuthorVision, language?: string): string {
  const open = vision.items.filter((item) => item.section === "open_to_rethink" && item.status !== "proposed" && item.status !== "rejected").map((item) => item.text);
  const protectedItems = vision.items.filter((item) => (item.section === "protected" || item.status === "locked") && item.status !== "rejected").map((item) => item.text);
  if (!open.length && !protectedItems.length) return "";
  if (isItalian(language)) return [open.length ? `Si può ripensare: ${open.join("; ")}.` : "", protectedItems.length ? `Non si tocca: ${protectedItems.join("; ")}.` : ""].filter(Boolean).join(" ");
  return [open.length ? `May be rethought: ${open.join("; ")}.` : "", protectedItems.length ? `Not to be touched: ${protectedItems.join("; ")}.` : ""].filter(Boolean).join(" ");
}
