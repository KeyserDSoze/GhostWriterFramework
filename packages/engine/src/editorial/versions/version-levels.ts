import { AiReplyRejectedError } from "../../ai/types.js";
import { decisionConflicts, decisionConflictText, type BibleDecisions } from "../../book/bible.js";
import { OUTLINE_DESIGN_KEYS } from "../../book/design.js";
import { readOutlineBook, readOutlineChapter, type OutlineChapterEntry } from "../../book/outline.js";
import { OUTLINE_BOOK_FILE, outlineChapterPath } from "../../book/paths.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { cleanProse } from "../../autopilot/tasks.js";
import { parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { newUid } from "../../refs/refs.js";
import { truncate } from "../../util/text.js";
import { payloadSchema, readMaterializerReply, renderPayload, type ProposalPayload } from "../payloads.js";
import { candidatePayloadPath, readCandidateFile } from "../run-store.js";
import { scriptingVersionLevel } from "./version-script.js";
import { loadProseCandidate, proseCandidateHash, proseTargetPath, supersedeProseChanges, writeProseCandidate, type ProseCandidate, type ProseCandidateSource, type ProseCandidateTarget } from "./prose.js";
import {
  readSynopsisCandidate,
  serializeSynopsisCandidate,
  synopsisCandidatePath,
  synopsisDraftHash,
  useDraftChanges,
  writeSynopsisCandidate,
  type SynopsisActiveEntry,
  type SynopsisCandidate,
} from "./synopsis.js";
import {
  VersionOperationError,
  provenanceRecord,
  readVersionProvenance,
  versionTextFingerprint,
  type LoadedVersion,
  type MaterializedVersion,
  type VersionBase,
  type VersionCriterion,
  type VersionLevel,
  type VersionLevelAdapter,
  type VersionPart,
  type VersionProvenance,
  type VersionRef,
  type VersionUnit,
  type VersionWrite,
} from "./version-model.js";

/**
 * The levels of the universal comparison (see `version-model.ts`): the Design (an entry of the Synopsis, or the description of the book, written as a
 * candidate of the Synopsis), the Writing (a chapter's prose, or some of its scenes, written as a proposal of the prose), Brainstorming (the alternatives of
 * a `brainstorm` run, a merged one written as a candidate of its own, `editorial/candidates/brainstorm/<id>.md`) and the Scripting (`version-script.ts`:
 * the Scripts of a chapter, written as a proposal of the Scripting). Each reads its versions, says what they are to the agents, checks what a lock of the
 * author forbids without AI, and writes a new version as a proposal of its level, never over the book.
 */

/** The key of a version that is one piece (every level but the prose). */
export const WHOLE_PART = "whole";

/** The proposals of Brainstorming made outside a run (a merge, a regeneration): one file each. */
export const BRAINSTORM_CANDIDATES_DIRECTORY = "editorial/candidates/brainstorm";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/** A version that is one piece. */
function wholeVersion(ref: VersionRef, label: string, title: string, text: string, data: Record<string, unknown>, extra: Partial<LoadedVersion> & { fingerprint: string }): LoadedVersion {
  const part: VersionPart = { key: WHOLE_PART, title, text, data };
  return { ref, label, parts: [part], text, locked: [], ...extra };
}

// ─── Design: an entry of the Synopsis, or the description of the book ───────

/** What an entry of the Synopsis says, as the agents read it: its title, what happens, its ghostwriter and its design, a field a line. */
export function designVersionText(value: { title?: string; text?: string; ghostwriter?: string; design?: Record<string, unknown> }): string {
  const design = isRecord(value.design) ? Object.entries(value.design).filter(([, item]) => item !== undefined && item !== null && item !== "" && !(Array.isArray(item) && !item.length)).map(([key, item]) => `${key}: ${typeof item === "string" ? item : Array.isArray(item) && item.every((entry) => typeof entry === "string") ? item.join("; ") : JSON.stringify(item)}`) : [];
  return [value.title?.trim() ? `Title: ${value.title.trim()}` : "", value.text?.trim() ?? "", value.ghostwriter ? `Ghostwriter: ${value.ghostwriter}` : "", design.join("\n")].filter(Boolean).join("\n\n");
}

const DESIGN_ORDER = new Map<string, number>(OUTLINE_DESIGN_KEYS.map((key, index) => [key, index]));

function sortedDesign(design: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!design) return undefined;
  const keys = Object.keys(design).sort((left, right) => (DESIGN_ORDER.get(left) ?? 999) - (DESIGN_ORDER.get(right) ?? 999) || left.localeCompare(right));
  return Object.fromEntries(keys.map((key) => [key, design[key]]));
}

async function activeEntry(store: BookStore, unit: Extract<VersionUnit, { level: "design" }>): Promise<(SynopsisActiveEntry & { hash: string; path: string }) | null> {
  if (unit.target === "book") {
    const file = await store.read(OUTLINE_BOOK_FILE);
    if (!file) return null;
    const { book } = await readOutlineBook(file.content, file.hash);
    return { title: book.title, body: book.body, contentDigest: book.contentDigest, frontmatter: book.frontmatter, hash: file.hash, path: OUTLINE_BOOK_FILE, intact: book.intact, origin: book.origin, ...(book.unreadable ? { unreadable: true } : {}) };
  }
  const path = outlineChapterPath(unit.number);
  const file = await store.read(path);
  if (!file) return null;
  const { entry } = await readOutlineChapter(path, unit.number, file.content, file.hash);
  return { ...entry, hash: file.hash, path };
}

function designOf(entry: Pick<SynopsisActiveEntry, "frontmatter"> | null): Record<string, unknown> | undefined {
  return entry && isRecord(entry.frontmatter.design) ? (entry.frontmatter.design as Record<string, unknown>) : undefined;
}

function designUnit(unit: VersionUnit): Extract<VersionUnit, { level: "design" }> {
  if (unit.level !== "design") throw new VersionOperationError("invalid", `The Design cannot read a unit of the ${unit.level}.`);
  return unit;
}

/** The changes using a version of an entry would make (as «Use the draft» makes them), for the check of the locks: computed, never committed. */
async function designApplication(unit: Extract<VersionUnit, { level: "design" }>, active: (SynopsisActiveEntry & { hash: string; path: string }) | null, value: { title: string; text: string; design?: Record<string, unknown>; ghostwriter?: string }, language: string): Promise<{ changes: BookFileChange[]; problem?: string }> {
  const transient: SynopsisCandidate = {
    id: "cand-check000000",
    path: "editorial/candidates/synopsis/cand-check000000.md",
    target: unit.target === "book" ? { kind: "book" } : { kind: active ? "entry" : "new-entry", number: unit.number },
    op: active || unit.target === "book" ? "update" : "create",
    base_hash: active?.hash ?? null,
    base_digest: active?.contentDigest ?? "",
    origin: "merge",
    created_at: new Date(0).toISOString(),
    title: value.title,
    ...(value.ghostwriter ? { ghostwriter: value.ghostwriter } : {}),
    ...(value.design ? { design: value.design } : {}),
    note: "",
    decisions: [],
    status: "proposed",
    history: [],
    body: value.text,
  };
  try {
    const used = await useDraftChanges(transient, active, { by: "author", now: new Date(0), language, files: [] });
    return { changes: used.changes.filter((change) => change.path.startsWith("outline/")) };
  } catch (error) {
    return { changes: [], problem: error instanceof Error ? error.message : String(error) };
  }
}

async function designLockProblems(unit: Extract<VersionUnit, { level: "design" }>, active: (SynopsisActiveEntry & { hash: string; path: string }) | null, value: { title: string; text: string; design?: Record<string, unknown>; ghostwriter?: string }, decisions: BibleDecisions, language: string, store: BookStore): Promise<string[]> {
  const applied = await designApplication(unit, active, value, language);
  if (applied.problem) return [applied.problem];
  const before = new Map<string, string | null>();
  for (const change of applied.changes) before.set(change.path, (await store.read(change.path))?.content ?? null);
  return decisionConflicts(applied.changes.map((change) => ({ path: change.path, before: before.get(change.path) ?? null, after: change.content })), decisions).map((conflict) => decisionConflictText(conflict, language));
}

const DESIGN_RUBRIC: VersionCriterion[] = [
  { key: "interest", label: "Interest", question: "Would you want to read the chapter (or the book) this plan promises?" },
  { key: "stakes", label: "Stakes and conflict", question: "Are the stakes and the conflict clear and strong?" },
  { key: "coherence", label: "Coherence", question: "Does it hold together with itself and with what the book promised?" },
  { key: "clarity", label: "Clarity of the plan", question: "Is it clear what happens, who wants what, and how it ends?" },
  { key: "originality", label: "Originality", question: "Does it avoid the obvious and surprise you in a way that fits?" },
  { key: "emotion", label: "Emotional promise", question: "Does it promise an emotional change in the people of the story?" },
];

/** The Design (see the module). */
export const designVersionLevel: VersionLevelAdapter = {
  level: "design",
  describe(unit) {
    const design = designUnit(unit);
    return design.target === "book" ? "the description of the book (outline/book.md)" : `the entry of chapter ${design.number} of the Synopsis`;
  },
  rules(unit) {
    const design = designUnit(unit);
    return design.target === "book"
      ? "A version of the description of the book says what the book is: its premise, its world, its people, its conflict, its direction and its ending hypothesis, in a few paragraphs. It is a plan, not prose."
      : "A version of an entry of the Synopsis is the PLAN of a chapter, not its prose: a hypothetical title, what happens (a few paragraphs at most), and its design — the goal, the point of view, the characters, the setting and the time, the events in order, the ending, the significant dialogues as INTENTIONS (who speaks, what each wants or hides, what passes; never written dialogue), the obligations (must / must not / may), the links in and out, the planned emotional curve. Keep the author's own design keys of either version when they still apply.";
  },
  rubric() {
    return DESIGN_RUBRIC;
  },
  async load(store, unit, ref) {
    const design = designUnit(unit);
    const active = await activeEntry(store, design);
    if (ref.kind === "current") {
      if (!active) throw new VersionOperationError("not_found", design.target === "book" ? "The book has no description in the Synopsis yet." : `Chapter ${design.number} has no entry in the Synopsis.`);
      const data = { title: active.title, text: active.body, ...(active.ghostwriter ? { ghostwriter: active.ghostwriter } : {}), ...(designOf(active) ? { design: designOf(active) } : {}) };
      return wholeVersion(ref, "the current version (in the Synopsis now)", active.title, designVersionText(data), data, { fingerprint: active.contentDigest, path: active.path, hash: active.hash, ...(active.origin ? { origin: active.origin } : {}), source: active });
    }
    if (ref.kind === "candidate") {
      const file = await store.read(synopsisCandidatePath(ref.id));
      const candidate = file ? readSynopsisCandidate(file.content, file.path, file.hash).value : null;
      if (!candidate) throw new VersionOperationError("not_found", `There is no readable draft ${ref.id} of the Synopsis.`);
      const about = candidate.target.kind === "book" ? "book" : candidate.target.number;
      if (design.target === "book" ? about !== "book" : about !== design.number) throw new VersionOperationError("invalid", `The draft ${ref.id} is about ${about === "book" ? "the description of the book" : `chapter ${about}`}, not ${this.describe(unit)}.`);
      if (candidate.op === "delete" || candidate.op === "move") throw new VersionOperationError("unsupported", `The draft ${ref.id} ${candidate.op === "delete" ? "deletes" : "moves"} the entry: it has no text to merge.`);
      const ghostwriter = candidate.ghostwriter ?? active?.ghostwriter;
      const designValue = candidate.design ?? designOf(active);
      const data = { title: candidate.title, text: candidate.body, ...(ghostwriter ? { ghostwriter } : {}), ...(designValue ? { design: designValue } : {}) };
      return wholeVersion(ref, `a proposal (${candidate.origin})`, candidate.title, designVersionText(data), data, { fingerprint: synopsisDraftHash(candidate), path: candidate.path, ...(candidate.hash ? { hash: candidate.hash } : {}), origin: candidate.origin, source: candidate });
    }
    // A version an editorial run of the entry made (its payload is the design of the chapter).
    const path = candidatePayloadPath(ref.run, ref.candidate);
    const file = await store.read(path);
    if (!file) throw new VersionOperationError("not_found", `There is no version ${ref.candidate} of the run ${ref.run}.`);
    const payload = readCandidateFile(file.content, path).payload;
    if (payload.kind !== "chapter-design" || design.target === "book") throw new VersionOperationError("unsupported", `The version ${ref.candidate} of the run ${ref.run} is not the design of a chapter.`);
    const data = { title: payload.title ?? active?.title ?? "", text: payload.text ?? active?.body ?? "", design: payload.design };
    return wholeVersion(ref, `a version of the run ${ref.run}`, data.title, designVersionText(data), data, { fingerprint: versionTextFingerprint(JSON.stringify(payload)), path, hash: file.hash, origin: "editorial" });
  },
  async base(store, unit) {
    const design = designUnit(unit);
    const active = await activeEntry(store, design);
    const path = design.target === "book" ? OUTLINE_BOOK_FILE : outlineChapterPath(design.number);
    return { hashes: { [path]: active?.hash ?? null }, current: active ? await this.load(store, unit, { kind: "current" }) : null };
  },
  mergeParts(a, b) {
    return [{ key: WHOLE_PART, title: b.parts[0]?.title || a.parts[0]?.title || "", a: a.parts[0], b: b.parts[0] }];
  },
  partSchema(unit) {
    const design = designUnit(unit);
    if (design.target === "book") return { type: "object", properties: { title: { type: "string", description: "The title of the book, when the version changes it." }, text: { type: "string", description: "The description of the book: a few paragraphs, a plan, never prose." } }, required: ["text"] };
    const schema = payloadSchema("chapter-design") as { properties: Record<string, unknown>; required: string[] };
    return { ...schema, required: ["title", "text", "design"] };
  },
  readPart(value, _part, unit) {
    const design = designUnit(unit);
    const version = isRecord(value) ? value : {};
    if (design.target === "book") {
      const text = str(version.text);
      if (!text) throw new AiReplyRejectedError("The version was rejected: the description is missing.");
      return { title: str(version.title), text };
    }
    const reply = readMaterializerReply({ unchanged: false, rationale: "merge", version }, "chapter-design", undefined);
    const payload = reply.payload;
    if (payload?.kind !== "chapter-design") throw new AiReplyRejectedError("The version was rejected: it is not the design of a chapter.");
    if (!payload.text?.trim()) throw new AiReplyRejectedError("The version was rejected: it says nothing of what happens in the chapter (text).");
    return { title: payload.title ?? "", text: payload.text, design: sortedDesign(payload.design) ?? {} };
  },
  render(version) {
    const value = version.parts[0]?.value ?? {};
    return designVersionText({ title: str(value.title), text: str(value.text), ...(isRecord(value.design) ? { design: value.design } : {}) });
  },
  async check(store, unit, version, context) {
    const design = designUnit(unit);
    const value = version.parts[0]?.value ?? {};
    const active = await activeEntry(store, design);
    const decisions = context.decisions;
    const problems: string[] = [];
    if (!str(value.text)) problems.push(design.target === "book" ? "The description is empty." : "The entry says nothing of what happens.");
    if (decisions) problems.push(...await designLockProblems(design, active, { title: str(value.title), text: str(value.text), ...(isRecord(value.design) ? { design: value.design } : {}) }, decisions, context.language, store));
    return problems;
  },
  async locks(store, unit, version, context) {
    const design = designUnit(unit);
    if (version.ref.kind === "current") return [];
    const decisions = context.decisions;
    if (!decisions) return [];
    const data = version.parts[0]?.data ?? {};
    const active = await activeEntry(store, design);
    return designLockProblems(design, active, { title: str(data.title), text: str(data.text), ...(isRecord(data.design) ? { design: data.design } : {}), ...(str(data.ghostwriter) ? { ghostwriter: str(data.ghostwriter) } : {}) }, decisions, context.language, store);
  },
  async write(_store, unit, version, input) {
    const design = designUnit(unit);
    const value = version.parts[0]?.value ?? {};
    const path = design.target === "book" ? OUTLINE_BOOK_FILE : outlineChapterPath(design.number);
    const baseHash = input.base.hashes[path] ?? null;
    const current = input.base.current;
    const exists = Boolean(baseHash);
    const activeSource = current?.source as Pick<OutlineChapterEntry, "frontmatter"> | undefined;
    const uid = activeSource && isRecord(activeSource.frontmatter) ? str(activeSource.frontmatter.uid) : "";
    const change = writeSynopsisCandidate({
      target: design.target === "book" ? { kind: "book" } : { kind: exists ? "entry" : "new-entry", number: design.number, ...(uid ? { uid } : {}) },
      op: exists || design.target === "book" ? "update" : "create",
      active: exists ? { hash: baseHash!, contentDigest: current?.fingerprint ?? "" } : null,
      origin: input.provenance.origin === "merge" ? "merge" : "brainstorming",
      now: input.now,
      title: str(value.title) || current?.parts[0]?.title || "",
      body: str(value.text),
      // The ghostwriter of the entry stays the active one's (a candidate that does not name one keeps it).
      ...(isRecord(value.design) && Object.keys(value.design).length ? { design: value.design } : {}),
      note: version.note,
      extra: { version_op: provenanceRecord(input.provenance) },
    });
    const id = /([^/]+)\.md$/.exec(change.path)![1];
    return { id, path: change.path, changes: [change] };
  },
  async supersede(store, _unit, candidateId, next, now) {
    const file = await store.read(synopsisCandidatePath(candidateId));
    const candidate = file ? readSynopsisCandidate(file.content, file.path, file.hash).value : null;
    if (!candidate || candidate.status === "applied" || candidate.status === "superseded") return [];
    const { path, hash, ...rest } = candidate;
    return [{ path, content: serializeSynopsisCandidate({ ...rest, status: "superseded", extra: { ...(rest.extra ?? {}), superseded_by: next }, history: [...rest.history, { at: now.toISOString(), from: candidate.status, to: "superseded", by: "author" }] }), expectedHash: hash ?? null }];
  },
};

// ─── Writing: a chapter's prose, or some of its scenes ──────────────────────

function writingUnit(unit: VersionUnit): Extract<VersionUnit, { level: "writing" }> {
  if (unit.level !== "writing") throw new VersionOperationError("invalid", `The Writing cannot read a unit of the ${unit.level}.`);
  return unit;
}

const SCENE_FILE = /^(\d{3}(?:-[^/]*)?)\.md$/;

function sceneText(title: string, body: string): string {
  return [title.trim() ? `### ${title.trim()}` : "", body.trim()].filter(Boolean).join("\n\n");
}

async function currentScenes(store: BookStore, chapter: string, target: ProseCandidateTarget, only?: readonly string[]): Promise<VersionPart[]> {
  const folder = `${target === "draft" ? "drafts" : "chapters"}/${chapter}/`;
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(folder) && SCENE_FILE.test(path.slice(folder.length)));
  const parts: VersionPart[] = [];
  for (const path of paths.sort()) {
    const slot = SCENE_FILE.exec(path.slice(folder.length))![1];
    if (only?.length && !only.includes(slot)) continue;
    const file = await store.read(path);
    if (!file) continue;
    const document = parseMarkdown(file.content);
    const declared = document.frontmatter.number;
    const number = typeof declared === "number" && Number.isSafeInteger(declared) && declared > 0 ? declared : Number(slot.slice(0, 3));
    const title = typeof document.frontmatter.title === "string" ? document.frontmatter.title : "";
    parts.push({ key: slot, title, number, ...(typeof document.frontmatter.uid === "string" ? { uid: document.frontmatter.uid } : {}), text: document.body.trim(), data: { prose: document.body.trim(), ...(typeof document.frontmatter.summary === "string" ? { summary: document.frontmatter.summary } : {}), path, hash: file.hash } });
  }
  return parts.sort((left, right) => (left.number ?? 0) - (right.number ?? 0) || left.key.localeCompare(right.key));
}

function proseFingerprint(parts: readonly VersionPart[]): string {
  return versionTextFingerprint(JSON.stringify(parts.map((part) => [part.key, part.title.trim(), part.text.trim()])));
}

const WRITING_RUBRIC: VersionCriterion[] = [
  { key: "engagement", label: "Engagement", question: "Did it hold you, and do you want to read on?" },
  { key: "clarity", label: "Clarity", question: "Could you follow who, where, what happens, without effort?" },
  { key: "voice", label: "Voice and style", question: "Is the voice alive and consistent, the language precise?" },
  { key: "rhythm", label: "Rhythm", question: "Does the pace fit what happens, without dragging or rushing?" },
  { key: "dialogue", label: "Dialogue and subtext", question: "Do the people sound like themselves, with what they do not say?" },
  { key: "emotion", label: "Emotional impact", question: "Did you feel what the scene is meant to make you feel?" },
];

/** The Writing (see the module). */
export const writingVersionLevel: VersionLevelAdapter = {
  level: "writing",
  describe(unit) {
    const writing = writingUnit(unit);
    return writing.scenes?.length ? `the scene${writing.scenes.length === 1 ? "" : "s"} ${writing.scenes.join(", ")} of the chapter ${writing.chapter}` : `the prose of the chapter ${writing.chapter}`;
  },
  rules() {
    return "A version is the finished, publishable narrative prose of each scene, in the Ghostwriter's voice: no titles, no headings, no notes, no Markdown links; canon names as plain text; no secret revealed before its threshold.";
  },
  rubric() {
    return WRITING_RUBRIC;
  },
  async load(store, unit, ref) {
    const writing = writingUnit(unit);
    if (ref.kind === "current") {
      const target = writing.target ?? "final";
      const parts = await currentScenes(store, writing.chapter, target, writing.scenes);
      if (!parts.length) throw new VersionOperationError("not_found", `The chapter ${writing.chapter} has no ${target === "draft" ? "working draft" : "consolidated text"}${writing.scenes?.length ? ` for ${writing.scenes.join(", ")}` : ""}.`);
      return { ref, label: target === "draft" ? "the current working draft" : "the current text (in the book now)", parts, text: parts.map((part) => sceneText(part.title, part.text)).join("\n\n"), fingerprint: proseFingerprint(parts), locked: [] };
    }
    if (ref.kind === "run") throw new VersionOperationError("unsupported", "The versions of a run's prose are compared through its proposal.");
    const loaded = await loadProseCandidate((path) => store.read(path), ref.id);
    if (!loaded) throw new VersionOperationError("not_found", `There is no readable proposal ${ref.id} of the prose.`);
    const candidate = loaded.candidate;
    if (candidate.chapter.slug !== writing.chapter) throw new VersionOperationError("invalid", `The proposal ${ref.id} is about the chapter ${candidate.chapter.slug}, not ${writing.chapter}.`);
    if (writing.target && candidate.target !== writing.target) throw new VersionOperationError("invalid", `The proposal ${ref.id} is for the ${candidate.target === "draft" ? "working draft" : "consolidated text"}.`);
    if (candidate.status === "generating" || candidate.status === "failed" || candidate.scenes.length !== candidate.slots.length) throw new VersionOperationError("invalid", `The proposal ${ref.id} is not complete: it cannot be merged.`);
    const scenes = candidate.scenes.filter((scene) => !writing.scenes?.length || writing.scenes.includes(scene.slot));
    if (!scenes.length) throw new VersionOperationError("not_found", `The proposal ${ref.id} has none of the scenes ${writing.scenes?.join(", ")}.`);
    const parts: VersionPart[] = scenes.map((scene) => ({ key: scene.slot, title: scene.title, number: scene.number, ...(scene.uid ? { uid: scene.uid } : {}), text: scene.body.trim(), data: { prose: scene.body.trim(), ...(scene.summary ? { summary: scene.summary } : {}) } }));
    return { ref, label: `a proposal (${candidate.origin})`, parts, text: parts.map((part) => sceneText(part.title, part.text)).join("\n\n"), fingerprint: proseCandidateHash(candidate), path: candidate.path, ...(candidate.hash ? { hash: candidate.hash } : {}), origin: candidate.origin, locked: [], source: candidate };
  },
  async base(store, unit) {
    const writing = writingUnit(unit);
    const target = writing.target ?? "final";
    const hashes: Record<string, string | null> = {};
    const entries = await store.list();
    const folder = `${target === "draft" ? "drafts" : "chapters"}/${writing.chapter}/`;
    for (const entry of entries) if (entry.path.startsWith(folder) && SCENE_FILE.test(entry.path.slice(folder.length)) && (!writing.scenes?.length || writing.scenes.includes(SCENE_FILE.exec(entry.path.slice(folder.length))![1]))) hashes[entry.path] = entry.hash;
    let current: LoadedVersion | null = null;
    try {
      current = await this.load(store, unit, { kind: "current" });
    } catch {
      current = null;
    }
    return { hashes, current };
  },
  mergeParts(a, b) {
    const byKey = new Map<string, { key: string; title: string; number?: number; uid?: string; a?: VersionPart; b?: VersionPart }>();
    // A merge with the current text proposes the scenes the proposal proposes; between two proposals, every scene of either.
    for (const part of b.parts) byKey.set(part.key, { key: part.key, title: part.title, ...(part.number ? { number: part.number } : {}), ...(part.uid ? { uid: part.uid } : {}), b: part });
    for (const part of a.parts) {
      const entry = byKey.get(part.key);
      if (entry) entry.a = part;
      else if (a.ref.kind !== "current") byKey.set(part.key, { key: part.key, title: part.title, ...(part.number ? { number: part.number } : {}), ...(part.uid ? { uid: part.uid } : {}), a: part });
    }
    return [...byKey.values()].sort((left, right) => (left.number ?? 0) - (right.number ?? 0) || left.key.localeCompare(right.key));
  },
  partSchema() {
    return {
      type: "object",
      properties: {
        prose: { type: "string", description: "The prose of the scene only: no title, no headings, no notes, no Markdown links." },
        summary: { type: "string", description: "One or two sentences: what happens in the scene and what changes, in the language of the book." },
      },
      required: ["prose", "summary"],
    };
  },
  readPart(value) {
    const version = isRecord(value) ? value : {};
    const prose = cleanProse(typeof version.prose === "string" ? version.prose : "");
    if (!prose) throw new AiReplyRejectedError("The version was rejected: the scene has no prose.");
    if (/^[{[]/.test(prose)) throw new AiReplyRejectedError("The version was rejected: it returned data instead of prose.");
    return { prose, summary: str(version.summary).replace(/\s+/g, " ") };
  },
  render(version) {
    return version.parts.map((part) => sceneText(part.title, str(part.value.prose))).join("\n\n");
  },
  async check(store, unit, version, context) {
    const writing = writingUnit(unit);
    const decisions = context.decisions;
    const target = writing.target ?? "final";
    const problems: string[] = [];
    for (const part of version.parts) {
      if (!str(part.value.prose)) problems.push(`The scene ${part.key} has no prose.`);
      if (!decisions) continue;
      const path = proseTargetPath(target, writing.chapter, part.key);
      const before = (await store.read(path))?.content ?? null;
      const after = renderMarkdown({}, str(part.value.prose));
      problems.push(...decisionConflicts([{ path, before: before === null ? null : parseMarkdown(before).body, after: parseMarkdown(after).body }], decisions).map((conflict) => decisionConflictText(conflict, context.language)));
    }
    return problems;
  },
  async locks(store, unit, version, context) {
    if (version.ref.kind === "current") return [];
    const writing = writingUnit(unit);
    const decisions = context.decisions;
    if (!decisions) return [];
    const target = writing.target ?? "final";
    const problems: string[] = [];
    for (const part of version.parts) {
      const path = proseTargetPath(target, writing.chapter, part.key);
      const before = (await store.read(path))?.content ?? null;
      problems.push(...decisionConflicts([{ path, before: before === null ? null : parseMarkdown(before).body, after: part.text }], decisions).map((conflict) => decisionConflictText(conflict, context.language)));
    }
    return problems;
  },
  async write(store, unit, version, input) {
    const writing = writingUnit(unit);
    const target = writing.target ?? "final";
    const chapterFile = await store.read(`chapters/${writing.chapter}/chapter.md`);
    const chapterDocument = chapterFile ? parseMarkdown(chapterFile.content) : null;
    const candidateParents = input.provenance.parents.flatMap((parent) => (parent.ref.kind === "candidate" ? [parent.ref.id] : []));
    const written = await writeProseCandidate({
      read: (path) => store.read(path),
      target,
      chapter: {
        slug: writing.chapter,
        ...(typeof chapterDocument?.frontmatter.uid === "string" ? { uid: chapterDocument.frontmatter.uid } : {}),
        ...(typeof chapterDocument?.frontmatter.title === "string" ? { title: chapterDocument.frontmatter.title } : {}),
      },
      scenes: version.parts.map((part) => ({
        slug: part.key,
        number: part.number ?? Number(part.key.slice(0, 3)),
        title: part.title,
        body: str(part.value.prose),
        ...(part.uid ? { uid: part.uid } : {}),
        ...(str(part.value.summary) ? { summary: str(part.value.summary) } : {}),
        // Made on the text as it was when the operation began: a change since makes the proposal stale.
        base: input.base.hashes[proseTargetPath(target, writing.chapter, part.key)] ?? null,
      })),
      origin: input.provenance.origin === "merge" ? "merge" : "ghostwriter",
      ...(input.provenance.prompt ? { prompt: input.provenance.prompt } : {}),
      sources: input.provenance.parents.map((parent): ProseCandidateSource => (parent.ref.kind === "candidate" ? { kind: "candidate", id: parent.ref.id, hash: parent.fingerprint } : { kind: target === "draft" ? "draft" : "final", hash: parent.fingerprint })),
      parents: candidateParents,
      status: "proposed",
      note: version.note,
      extra: { version_op: provenanceRecord(input.provenance) },
      now: input.now,
    });
    return { id: written.id, path: written.candidate.path, changes: written.changes };
  },
  async supersede(store, _unit, candidateId, next, now) {
    const loaded = await loadProseCandidate((path) => store.read(path), candidateId);
    if (!loaded || loaded.candidate.status === "applied" || loaded.candidate.status === "superseded") return [];
    return supersedeProseChanges(loaded.candidate as ProseCandidate, "author", now, next);
  },
};

// ─── Brainstorming: the alternatives of a run ────────────────────────────────

function brainstormingUnit(unit: VersionUnit): Extract<VersionUnit, { level: "brainstorming" }> {
  if (unit.level !== "brainstorming") throw new VersionOperationError("invalid", `Brainstorming cannot read a unit of the ${unit.level}.`);
  return unit;
}

/** Where a proposal of Brainstorming made outside a run is kept. */
export function brainstormCandidatePath(id: string): string {
  if (!ID.test(id)) throw new VersionOperationError("invalid", `${id} is not the id of a candidate.`);
  return `${BRAINSTORM_CANDIDATES_DIRECTORY}/${id}.md`;
}

/** A proposal of Brainstorming as its file says it. */
export interface BrainstormCandidate {
  id: string;
  path: string;
  hash?: string;
  run: string;
  origin: "merge" | "regenerate";
  /** `adopted`: the author adopted it (its proposals are accepted ideas of the memory); `discarded`: set aside, still readable. */
  status: "proposed" | "superseded" | "discarded" | "adopted";
  created_at: string;
  payload: ProposalPayload;
  provenance: VersionProvenance | null;
  parents: string[];
  extra?: Record<string, unknown>;
}

const BRAINSTORM_KEYS = new Set(["type", "id", "run", "origin", "status", "created_at", "title", "summary", "proposals", "parents", "version_op"]);

/** A proposal of Brainstorming read tolerantly: `null` when the file is not one (or its frontmatter cannot be read). */
export function readBrainstormCandidate(content: string, path: string, hash?: string): BrainstormCandidate | null {
  const document = parseMarkdown(content);
  const fm = document.frontmatter;
  if (document.error || fm.type !== "brainstorm-candidate" || typeof fm.id !== "string" || !ID.test(fm.id) || typeof fm.run !== "string") return null;
  const proposals = (Array.isArray(fm.proposals) ? fm.proposals : []).filter(isRecord).map((entry) => ({ target: str(entry.target), change: str(entry.change), why: str(entry.why) })).filter((entry) => entry.change);
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !BRAINSTORM_KEYS.has(key)));
  return {
    id: fm.id,
    path,
    ...(hash ? { hash } : {}),
    run: fm.run,
    origin: fm.origin === "regenerate" ? "regenerate" : "merge",
    status: fm.status === "superseded" || fm.status === "discarded" || fm.status === "adopted" ? fm.status : "proposed",
    created_at: typeof fm.created_at === "string" ? fm.created_at : "",
    payload: { kind: "proposal", title: str(fm.title), summary: str(fm.summary), proposals },
    provenance: readVersionProvenance(fm.version_op),
    parents: (Array.isArray(fm.parents) ? fm.parents : []).filter((entry): entry is string => typeof entry === "string"),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

/** The proposals of Brainstorming among the files given, oldest first (`run`: those of that run). */
export function listBrainstormCandidates(files: ReadonlyArray<{ path: string; content: string; hash?: string }>, run?: string): BrainstormCandidate[] {
  return files
    .filter((file) => file.path.startsWith(`${BRAINSTORM_CANDIDATES_DIRECTORY}/`) && file.path.endsWith(".md"))
    .map((file) => readBrainstormCandidate(file.content, file.path, file.hash))
    .filter((candidate): candidate is BrainstormCandidate => Boolean(candidate) && (!run || candidate!.run === run))
    .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id));
}

const BRAINSTORM_RUBRIC: VersionCriterion[] = [
  { key: "interest", label: "Interest", question: "Would these ideas make you want to read the book more?" },
  { key: "fit", label: "Fit with the book", question: "Do they fit what the book is and promises?" },
  { key: "novelty", label: "Novelty", question: "Do they avoid the obvious?" },
  { key: "potential", label: "Potential", question: "How much could they give the story?" },
];

/** Brainstorming (see the module). */
export const brainstormingVersionLevel: VersionLevelAdapter = {
  level: "brainstorming",
  describe(unit) {
    return `the alternatives of the Brainstorming run ${brainstormingUnit(unit).run}`;
  },
  rules() {
    return "A version is a Brainstorming proposal for the book: a title, a summary in a few sentences, and the proposals, each with what it changes (a chapter, a scene, a thread…), the change, and why. Ideas, never prose.";
  },
  rubric() {
    return BRAINSTORM_RUBRIC;
  },
  async load(store, unit, ref) {
    const brainstorming = brainstormingUnit(unit);
    if (ref.kind === "current") throw new VersionOperationError("unsupported", "A Brainstorming run has no current version: compare two of its versions.");
    if (ref.kind === "run") {
      if (ref.run !== brainstorming.run) throw new VersionOperationError("invalid", `The version ${ref.candidate} is of the run ${ref.run}, not ${brainstorming.run}.`);
      const path = candidatePayloadPath(ref.run, ref.candidate);
      const file = await store.read(path);
      if (!file) throw new VersionOperationError("not_found", `There is no version ${ref.candidate} of the run ${ref.run}.`);
      const payload = readCandidateFile(file.content, path).payload;
      if (payload.kind !== "proposal") throw new VersionOperationError("unsupported", `The version ${ref.candidate} of the run ${ref.run} is not a Brainstorming proposal.`);
      return wholeVersion(ref, `a version of the run ${ref.run}`, payload.title, renderPayload(payload), { ...payload }, { fingerprint: versionTextFingerprint(JSON.stringify(payload)), path, hash: file.hash, origin: "editorial" });
    }
    const path = brainstormCandidatePath(ref.id);
    const file = await store.read(path);
    const candidate = file ? readBrainstormCandidate(file.content, path, file.hash) : null;
    if (!candidate) throw new VersionOperationError("not_found", `There is no readable Brainstorming proposal ${ref.id}.`);
    if (candidate.run !== brainstorming.run) throw new VersionOperationError("invalid", `The proposal ${ref.id} is of the run ${candidate.run}, not ${brainstorming.run}.`);
    return wholeVersion(ref, `a proposal (${candidate.origin})`, candidate.payload.title, renderPayload(candidate.payload), { ...candidate.payload }, { fingerprint: versionTextFingerprint(JSON.stringify(candidate.payload)), path, ...(candidate.hash ? { hash: candidate.hash } : {}), origin: candidate.origin, source: candidate });
  },
  async base() {
    return { hashes: {}, current: null };
  },
  mergeParts(a, b) {
    return [{ key: WHOLE_PART, title: b.parts[0]?.title || a.parts[0]?.title || "", a: a.parts[0], b: b.parts[0] }];
  },
  partSchema() {
    return payloadSchema("proposal");
  },
  readPart(value) {
    const reply = readMaterializerReply({ unchanged: false, rationale: "merge", version: isRecord(value) ? value : {} }, "proposal", undefined);
    if (reply.payload?.kind !== "proposal") throw new AiReplyRejectedError("The version was rejected: it is not a proposal.");
    return { title: reply.payload.title, summary: reply.payload.summary, proposals: reply.payload.proposals };
  },
  render(version) {
    const value = version.parts[0]?.value ?? {};
    return renderPayload({ kind: "proposal", title: str(value.title), summary: str(value.summary), proposals: Array.isArray(value.proposals) ? (value.proposals as ProposalPayload["proposals"]) : [] });
  },
  async check(_store, _unit, version) {
    return str(version.parts[0]?.value.summary) ? [] : ["The proposal has no summary."];
  },
  async locks() {
    return [];
  },
  async write(_store, unit, version, input) {
    const brainstorming = brainstormingUnit(unit);
    const value = version.parts[0]?.value ?? {};
    const id = newUid("candidate");
    const path = brainstormCandidatePath(id);
    const proposals = Array.isArray(value.proposals) ? (value.proposals as ProposalPayload["proposals"]) : [];
    const content = renderMarkdown({
      type: "brainstorm-candidate",
      id,
      run: brainstorming.run,
      origin: input.provenance.origin,
      status: "proposed",
      created_at: input.now.toISOString(),
      title: str(value.title),
      summary: str(value.summary),
      proposals,
      parents: input.provenance.parents.map((parent) => (parent.ref.kind === "candidate" ? parent.ref.id : parent.ref.kind === "run" ? `${parent.ref.run}/${parent.ref.candidate}` : "current")),
      version_op: provenanceRecord(input.provenance),
    }, [version.note.trim(), renderPayload({ kind: "proposal", title: str(value.title), summary: str(value.summary), proposals })].filter(Boolean).join("\n\n"));
    return { id, path, changes: [{ path, content, expectedHash: null }] };
  },
  async supersede(store, _unit, candidateId, next, now) {
    const path = brainstormCandidatePath(candidateId);
    const file = await store.read(path);
    if (!file) return [];
    const document = parseMarkdown(file.content);
    // An adopted proposal stays adopted: the one made again from it is a proposal of its own.
    if (document.error || document.frontmatter.type !== "brainstorm-candidate" || document.frontmatter.status === "superseded" || document.frontmatter.status === "adopted") return [];
    return [{ path, content: renderMarkdown({ ...document.frontmatter, status: "superseded", superseded_by: next, superseded_at: now.toISOString() }, document.body), expectedHash: file.hash }];
  },
};

/** The adapters of the levels (a host may give its own for a level). */
export function versionLevelAdapters(extra: Partial<Record<VersionLevel, VersionLevelAdapter>> = {}): Partial<Record<VersionLevel, VersionLevelAdapter>> {
  return { design: designVersionLevel, scripting: scriptingVersionLevel, writing: writingVersionLevel, brainstorming: brainstormingVersionLevel, ...extra };
}

/** The adapter of a level, or a refusal that says the level is not available here. */
export function versionLevelAdapter(level: VersionLevel, adapters: Partial<Record<VersionLevel, VersionLevelAdapter>> = versionLevelAdapters()): VersionLevelAdapter {
  const adapter = adapters[level];
  if (!adapter) throw new VersionOperationError("unsupported", `The ${level} versions cannot be worked on here yet.`);
  return adapter;
}
