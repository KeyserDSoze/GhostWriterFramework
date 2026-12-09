import type { AiRequest, AiResponse } from "../ai/types.js";
import { AI_CAPABILITIES, AiReplyRejectedError } from "../ai/types.js";
import { BIBLE_DECISIONS_FILE } from "../book/bible.js";
import type { OutlineChapterEntry, ParsedOutline } from "../book/outline.js";
import { OUTLINE_BOOK_FILE, outlineChapterPath } from "../book/paths.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { isDesignFile } from "../book/design-history.js";
import { BIBLE_VISION_FILE, proposeVisionItems, type VisionSection } from "../vision/constitution.js";
import { IDEAS_JOURNAL_FILE } from "../wildcards/journal.js";
import { newUid } from "../refs/refs.js";
import { isItalian } from "../util/text.js";
import { createChangeSet, recordAppliedChangeSet, validateChangeSet } from "./changes/index.js";
import { recordContributionIdeas, setIdeaStatus, type ContributionIdea } from "./memory/index.js";
import { loadOutline } from "./material.js";
import { editorialUpstreamState } from "./dependencies.js";
import type { EditorialPayload, OverviewPayload, ProsePayload } from "./payloads.js";
import { applyProseEdits, renderPayload, scenePlanChanges } from "./payloads.js";
import { editorialPreset } from "./presets.js";
import { readCandidateFile } from "./run-store.js";
import { addUsage, type EditorialIdea, type EditorialRunState, type EditorialVerdict } from "./types.js";
import { auditReportFileChange, auditReportPath, parseAuditReportFile, upsertLoopFindings } from "../quality/report.js";
import type { QualityFinding } from "../quality/findings.js";
import { directorChoicePrompt, directorChoiceTool, keepCurrentChanges, keepCurrentProseChanges, loadSynopsisCandidates, promoteProseCandidate, readDirectorChoice, readSynopsisCandidate, setAsideChanges, synopsisCandidateTargetKey, useDraftChanges, writeProseCandidate, writeSynopsisCandidate, type SynopsisCandidate } from "./versions/index.js";
import { listWritingUnits } from "../writing/units.js";
import { promotionDerivedChanges } from "../writing/derived.js";
import { finalizeScriptRun } from "../script/editorial.js";
import { editorialRunInstructions } from "./instructions/operations.js";

/**
 * What happens when an editorial run ends: its proposed version becomes a proposal where the app shows proposals — candidates of the Synopsis outside
 * `outline/`, prose in its own folder `editorial/candidates/prose/<id>/` (D11: the author's working draft and the chapter untouched) —, its ideas and the
 * Director's decisions go to the editorial memory (so that no rejected idea comes back), and the run's policy is honoured: `never`/`ask` leave the
 * proposals to the author; `delegate` has the Director compare the active version and the proposal and choose (a real call), and applies its choice only
 * when it is valid; `replace` applies the final valid proposal, the original archived (with what the book derives from its text refreshed in the same
 * commit). A lock, a frozen chapter or a proposal that went stale is never applied: it stays a proposal, and the run says why.
 */

export interface EditorialFinalizePorts {
  store: BookStore;
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  now: () => Date;
  language: string;
}

export interface EditorialFinalization {
  state: EditorialRunState;
  /** Changes to commit with the end of the run (the drafts, the memory); applied versions included. */
  changes: BookFileChange[];
}

const VERDICT_STATUS: Record<EditorialVerdict, "accepted" | "adapted" | "rejected" | "deferred" | "refine" | "in_review" | "needs_human"> = {
  accept: "accepted",
  adapt: "adapted",
  reject: "rejected",
  defer: "deferred",
  refine: "refine",
  research: "in_review",
  needs_author: "needs_human",
};

function journalId(id: string): string {
  return id.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 100);
}

/** The ideas of a run and the Director's decisions in the journal of the book (`bible/ideas.yml`), one entry a round. */
async function memoryChanges(store: BookStore, state: EditorialRunState, now: Date): Promise<BookFileChange[]> {
  const file = await store.read(IDEAS_JOURNAL_FILE);
  let content = file?.content ?? null;
  let changed = false;
  for (const round of state.rounds) {
    // What the Guardians defended is remembered too (what a later run should not lose), with every idea, objection, connection and finding.
    const ideas = [...round.ideas, ...round.findings];
    if (!ideas.length) continue;
    const contribution: ContributionIdea[] = ideas.map((idea: EditorialIdea) => ({
      id: journalId(idea.id),
      role: idea.by.role === "reader-ideas" || idea.by.role === "researcher" ? "reader" : idea.by.role,
      persona: { id: idea.by.participant, name: idea.by.name },
      kind: idea.kind,
      title: idea.title,
      idea: idea.idea,
      ...(idea.why ? { why: idea.why } : {}),
      ...(idea.impact ? { changes: idea.impact } : {}),
      ...(idea.risk ? { risk: idea.risk } : {}),
      ...(idea.evidence ? { evidence: idea.evidence } : {}),
      ...(idea.severity ? { severity: idea.severity } : {}),
      ...(idea.refs.length ? { target_refs: idea.refs } : {}),
    }));
    try {
      content = recordContributionIdeas(content, { run: state.config.runId, round: round.round, by: "editorial", target: { kind: state.config.scope.kind === "chapter" ? "chapter" : "book", label: state.config.scope.label, ...(state.config.scope.chapter ? { chapter: state.config.scope.chapter } : {}) }, preset: state.config.preset, ideas: contribution }, now);
      changed = true;
    } catch {
      // A journal that cannot be read is never rewritten from a partial reading: the run's own file keeps the ideas.
      return [];
    }
    const decision = round.final ?? round.decision;
    for (const entry of decision?.decisions ?? []) {
      const result = setIdeaStatus(content, journalId(entry.id), VERDICT_STATUS[entry.verdict], { by: "director", reason: entry.reason, at: now.toISOString(), ...(entry.adaptation ? { adaptation: entry.adaptation } : {}) });
      if ("content" in result) content = result.content;
    }
  }
  return changed && content !== null && content !== (file?.content ?? null) ? [{ path: IDEAS_JOURNAL_FILE, content, expectedHash: file?.hash ?? null }] : [];
}

function entryOf(outline: ParsedOutline, number: number): OutlineChapterEntry | undefined {
  return outline.chapters.find((entry) => entry.number === number);
}

function isEmptyField(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return !value.trim();
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as Record<string, unknown>).length === 0;
  return false;
}

function designOf(entry: OutlineChapterEntry | undefined): Record<string, unknown> {
  const design = entry?.frontmatter.design;
  return design && typeof design === "object" && !Array.isArray(design) ? { ...(design as Record<string, unknown>) } : {};
}

const OVERVIEW_VISION: Array<[keyof OverviewPayload, VisionSection]> = [["messagesPrimary", "messages_primary"], ["messagesSecondary", "messages_secondary"]];

/** The drafts of the Synopsis a version makes: one candidate per entry it changes or creates (never a deletion: that is the author's). */
async function synopsisDrafts(state: EditorialRunState, payload: EditorialPayload, outline: ParsedOutline, store: BookStore, now: Date): Promise<{ changes: BookFileChange[]; candidates: string[] }> {
  const changes: BookFileChange[] = [];
  const candidates: string[] = [];
  const base = { run: state.config.runId, round: Math.max(0, ...state.candidates.filter((candidate) => candidate.id === state.proposed).map((candidate) => candidate.round)), origin: "editorial" as const, now };
  const completing = state.config.mode === "complete";
  const existing = await loadSynopsisCandidates(store);
  const planned = new Set<string>();
  const push = (input: Parameters<typeof writeSynopsisCandidate>[0]) => {
    const key = synopsisCandidateTargetKey(input.target);
    if (planned.has(key)) return;
    planned.add(key);
    const sameTarget = existing.filter((candidate) => synopsisCandidateTargetKey(candidate.target) === key);
    const sameRun = sameTarget.filter((candidate) => candidate.run === state.config.runId);
    // A retry of a run that was already decided never creates another proposal or resurrects its old one.
    if (sameRun.some((candidate) => candidate.status !== "proposed")) return;
    const own = [...sameRun.filter((candidate) => candidate.status === "proposed" && candidate.origin !== "previous")]
      .sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id))[0];
    const id = own?.id ?? newUid("candidate");
    const next = writeSynopsisCandidate({ ...input, id, ...(own?.hash ? { existing: { hash: own.hash } } : {}) });
    const unchanged = own
      && own.op === input.op
      && own.target.kind === input.target.kind
      && own.base_hash === (input.op === "create" ? null : input.active?.hash ?? null)
      && own.base_digest === (input.op === "create" ? "" : input.active?.contentDigest ?? "")
      && own.run === input.run
      && (own.round ?? 0) === (input.round ?? 0)
      && own.origin === input.origin
      && own.title === (input.title ?? "").trim()
      && own.body === input.body.replace(/\r\n?/g, "\n").trim()
      && (own.ghostwriter ?? "") === (input.ghostwriter?.trim() ?? "")
      && JSON.stringify(own.design ?? null) === JSON.stringify(input.design ?? null)
      && own.note === (input.note ?? "").trim();
    if (!unchanged) changes.push(next);
    // The replacement and every superseded file use their read hashes in this one atomic finalization.
    for (const older of sameTarget) {
      if (older.id === id || older.status !== "proposed" || older.origin === "previous") continue;
      changes.push(...setAsideChanges(older, "superseded", "author", now, { preferred: id, rationale: `Superseded by ${id}, the proposal from the newer run ${state.config.runId}.` }));
    }
    if (!unchanged) candidates.push(id);
  };
  if (payload.kind === "overview") {
    const book = outline.book;
    if (!(completing && book?.body.trim())) push({ ...base, target: { kind: "book" }, op: book ? "update" : "create", active: book ? { hash: book.hash, contentDigest: book.contentDigest } : null, title: book?.title ?? "", body: payload.description, note: [payload.logline, payload.premise].filter(Boolean).join(" — ") });
    // What the overview says the work communicates becomes proposals of the Constitution: drafts, never the author's will.
    const vision = await store.read(BIBLE_VISION_FILE);
    const proposals = OVERVIEW_VISION.flatMap(([key, section]) => ((payload[key] as string[]) ?? []).map((text) => ({ section, text, reason: "Proposed by an editorial run from the overview of the work." })));
    if (payload.experience) proposals.push({ section: "experience", text: payload.experience, reason: "Proposed by an editorial run from the overview of the work." });
    if (proposals.length) {
      try {
        const proposed = proposeVisionItems(vision?.content ?? null, proposals, "editorial", now);
        changes.push({ path: BIBLE_VISION_FILE, content: proposed.content, expectedHash: vision?.hash ?? null });
      } catch {
        // A vision file that cannot be read is never rewritten.
      }
    }
    return { changes, candidates };
  }
  if (payload.kind === "synopsis") {
    for (const chapter of payload.chapters) {
      const entry = entryOf(outline, chapter.number);
      // Completing adds what is missing: an entry that exists is never rewritten (A11), whatever the version says of it.
      if (completing && entry && (entry.title.trim() || entry.body.trim())) continue;
      if (entry && entry.title.trim() === chapter.title.trim() && entry.body.trim() === chapter.text.trim()) continue;
      const design = { ...designOf(entry), ...(chapter.goal ? { goal: chapter.goal } : {}), ...(chapter.pov?.length ? { pov: chapter.pov } : {}), ...(chapter.events?.length ? { events: chapter.events } : {}), ...(chapter.ending ? { ending: chapter.ending } : {}) };
      push({ ...base, target: entry ? { kind: "entry", number: chapter.number } : { kind: "new-entry", number: chapter.number }, op: entry ? "update" : "create", active: entry ? { hash: entry.hash, contentDigest: entry.contentDigest } : null, title: chapter.title, body: chapter.text, ...(Object.keys(design).length ? { design } : {}), ...(entry?.ghostwriter ? { ghostwriter: entry.ghostwriter } : {}) });
    }
    return { changes, candidates };
  }
  const number = state.config.scope.chapter;
  if (number === undefined) return { changes, candidates };
  const entry = entryOf(outline, number);
  if (payload.kind === "chapter-design") {
    const existing = designOf(entry);
    // Completing fills the fields of the design that are empty: what the author wrote stays as it is (A11).
    const design = completing ? { ...Object.fromEntries(Object.entries(payload.design).filter(([key]) => isEmptyField(existing[key]))), ...existing } : { ...existing, ...payload.design };
    const title = completing && entry?.title.trim() ? entry.title : payload.title ?? entry?.title ?? "";
    const body = completing && entry?.body.trim() ? entry.body : payload.text ?? entry?.body ?? "";
    push({ ...base, target: entry ? { kind: "entry", number } : { kind: "new-entry", number }, op: entry ? "update" : "create", active: entry ? { hash: entry.hash, contentDigest: entry.contentDigest } : null, title, body, design, ...(entry?.ghostwriter ? { ghostwriter: entry.ghostwriter } : {}) });
  } else if (payload.kind === "scene-plan") {
    push({ ...base, target: entry ? { kind: "entry", number } : { kind: "new-entry", number }, op: entry ? "update" : "create", active: entry ? { hash: entry.hash, contentDigest: entry.contentDigest } : null, title: entry?.title ?? "", body: entry?.body ?? "", design: { ...designOf(entry), scene_plan: payload.scenes }, ...(entry?.ghostwriter ? { ghostwriter: entry.ghostwriter } : {}) });
  }
  return { changes, candidates };
}

/** The prose of a run's version as the scenes of the chapter's draft. */
function proseScenes(payload: EditorialPayload, base: ProsePayload | undefined): ProsePayload["scenes"] {
  if (payload.kind === "prose") return payload.scenes;
  if (payload.kind === "resolution" && base) {
    // The fixes of findings are applied to the text they quote: a fix whose quote is not found is left out (and the run says it).
    return base.scenes.map((scene) => {
      const fixes = payload.fixes.filter((fix) => fix.target === scene.key);
      if (!fixes.length) return scene;
      const applied = applyProseEdits(scene.text, fixes.map((fix) => ({ quote: fix.quote, replacement: fix.replacement })));
      return applied.text ? { ...scene, text: applied.text } : scene;
    });
  }
  return [];
}

async function loadPayload(store: BookStore, state: EditorialRunState, id: string | undefined): Promise<EditorialPayload | undefined> {
  const candidate = state.candidates.find((entry) => entry.id === id);
  if (!candidate) return undefined;
  const file = await store.read(candidate.path);
  return file ? readCandidateFile(file.content, file.path).payload : undefined;
}

function fieldText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("; ");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function activeText(kind: "synopsis" | "prose", input: { entry?: OutlineChapterEntry; book?: ParsedOutline["book"]; prose?: ProsePayload }): string {
  if (kind === "prose") return input.prose ? renderPayload(input.prose, { forReaders: true }) : "";
  if (input.book) return input.book.body;
  return input.entry ? `${input.entry.title}\n\n${input.entry.body}${input.entry.design ? `\n\n${Object.entries(input.entry.design).map(([key, value]) => `${key}: ${fieldText(value)}`).join("\n")}` : ""}` : "";
}

function candidateText(candidate: SynopsisCandidate): string {
  return `${candidate.title}\n\n${candidate.body}${candidate.design ? `\n\n${Object.entries(candidate.design).map(([key, value]) => `${key}: ${fieldText(value)}`).join("\n")}` : ""}`;
}

/**
 * The Director's choice between the active version and the draft: a real call of the Director (blind: neutral labels, an order from the run's id),
 * read strictly. `null` when the reply cannot be used: nothing is then applied.
 */
export async function askDirectorChoice(ports: Pick<EditorialFinalizePorts, "ai" | "language">, input: { current: string; draft: string; seed: string; constitution?: string; constraints?: string; onUsage?: (response: AiResponse, ms: number) => void }): Promise<ReturnType<typeof readDirectorChoice> | null> {
  const prompt = directorChoicePrompt({ current: input.current, draft: input.draft, language: ports.language, blind: true, seed: input.seed, ...(input.constitution ? { constitution: input.constitution } : {}), ...(input.constraints ? { constraints: input.constraints } : {}) });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const started = Date.now();
    let response: AiResponse;
    try {
      response = await ports.ai({ capability: AI_CAPABILITIES.director, label: "editorial:director:choice", system: prompt.system, user: prompt.user, json: directorChoiceTool, maxOutputTokens: 3000 });
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError)) throw error;
      continue;
    }
    // Every call counts in the run, with what the provider says it cost (unknown stays unknown).
    input.onUsage?.(response, Date.now() - started);
    try {
      return readDirectorChoice(response.json, prompt.pairing);
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError)) throw error;
    }
  }
  return null;
}

async function blockedByGuards(store: BookStore, changes: BookFileChange[], snapshot: BookSnapshot, language: string): Promise<string[]> {
  if (!changes.length) return [];
  // The guards of a ChangeSet (locked decisions, frozen chapters, deletions, unsafe paths) on what the application would write; the hashes are the files' now.
  const items = await Promise.all(changes.map(async (change) => ({ path: change.path, before_hash: change.expectedHash !== undefined ? change.expectedHash : (await store.read(change.path))?.hash ?? null, after: change.content })));
  const changeset = createChangeSet({ title: "Editorial result", reason: "apply", items });
  const decisions = await store.read(BIBLE_DECISIONS_FILE);
  const frozen = new Map(snapshot.chapters.map((chapter) => [chapter.slug, Boolean(chapter.frozen)]));
  const validations = await validateChangeSet({ read: (path) => store.read(path) }, changeset, { decisionsContent: decisions?.content ?? null, frozen, approvals: [], language });
  return validations.filter((entry) => entry.severity === "blocking").map((entry) => entry.message);
}

/**
 * Finalizes a run that ended (its status final): the drafts, the memory and, under `delegate`/`replace`, the application. Pure of side effects
 * on the store: the caller commits the changes with the run's end.
 */
/**
 * The findings of the auditors of a run that judged the text as it is (it made no version: what they read is the book's text), in the same audit
 * report as the standalone Audit, with their provenance (§16.4): one list, never two. A run that made versions judged its versions, not the
 * book: its findings stay in the run.
 */
async function auditReportChanges(store: BookStore, state: EditorialRunState, snapshot: BookSnapshot, now: Date): Promise<BookFileChange[]> {
  if (state.candidates.some((candidate) => candidate.origin !== "base")) return [];
  const number = state.config.scope.chapter;
  const chapter = number !== undefined ? snapshot.chapters.find((entry) => entry.number === number) : undefined;
  const target = chapter ? { scope: "chapter" as const, bookId: snapshot.book.uid ?? "self", chapterId: chapter.slug, title: chapter.title, language: state.config.language } : state.config.scope.kind === "book" ? { scope: "book" as const, bookId: snapshot.book.uid ?? "self", title: snapshot.book.title, language: state.config.language } : null;
  if (!target) return [];
  const path = auditReportPath(target);
  if (!path) return [];
  const changes: BookFileChange[] = [];
  const file = await store.read(path);
  const existing = file ? parseAuditReportFile(path, file.content) : null;
  // A report that cannot be read is never rewritten from a partial reading: the findings stay in the run.
  if (existing && (!existing.value || existing.problems.length)) return [];
  let report = existing?.value ?? null;
  for (const round of state.rounds) {
    const findings = round.findings.filter((finding) => finding.by.role === "auditor" && finding.quality).map((finding) => finding.quality as unknown as QualityFinding);
    if (!findings.length) continue;
    report = upsertLoopFindings(report, target, findings, { kind: "loop", runId: state.config.runId, round: round.round }, now.toISOString());
  }
  if (report) changes.push(auditReportFileChange(report, file?.hash ?? null));
  return changes;
}

export async function finalizeEditorialRun(ports: EditorialFinalizePorts, input: { state: EditorialRunState }): Promise<EditorialFinalization> {
  let state = structuredClone(input.state);
  const now = ports.now();
  const italian = isItalian(ports.language);
  const changes: BookFileChange[] = [...(await memoryChanges(ports.store, state, now))];
  if (state.status !== "cancelled" && state.status !== "failed") {
    try {
      changes.push(...(await auditReportChanges(ports.store, state, await loadBookSnapshot(ports.store), now)));
    } catch {
      // The audit report is a mirror of the run's findings: when it cannot be written the run's own file keeps them.
    }
  }
  const preset = editorialPreset(state.config.preset);
  if (!state.proposed || state.status === "cancelled" || state.status === "failed") return { state, changes };
  const payload = await loadPayload(ports.store, state, state.proposed);
  if (!payload) return { state, changes };
  const snapshot = await loadBookSnapshot(ports.store);
  const outline = await loadOutline(ports.store, snapshot);
  const open = [...state.open];
  const say = (en: string, it: string) => open.push(italian ? it : en);
  // The Director's choice reads the author's persistent instructions of the unit (B32), as the run's agents did: what the text must respect.
  const instructions = await editorialRunInstructions(ports.store, state.config);
  const chooseVersion = (choice: Parameters<typeof askDirectorChoice>[1]) => askDirectorChoice(ports, instructions ? { ...choice, constraints: [choice.constraints, instructions].filter(Boolean).join("\n\n") } : choice);
  // A run that went on from drafts of the Synopsis not adopted yet (§9.6) leaves its version as a draft: never applied before they are adopted.
  if ((state.config.apply === "delegate" || state.config.apply === "replace") && state.config.assumes?.length) {
    const upstream = await editorialUpstreamState(ports.store, state);
    if (upstream.state !== "clear") {
      say(`Not applied: it assumes the drafts of the Synopsis ${state.config.assumes.join(", ")}, which are not adopted. ${upstream.reason ?? ""}`.trim(), `Non applicato: presuppone le bozze della Sinossi ${state.config.assumes.join(", ")}, non adottate. ${upstream.reason ?? ""}`.trim());
      state = { ...state, config: { ...state.config, apply: "ask" } };
    }
  }

  if (payload.kind === "script") {
    // The Scripts of the run: a proposal of the Scripting (never over a Script); under `delegate`/`replace`, used through the Scripts' one save path.
    const done = await finalizeScriptRun({ store: ports.store, now: ports.now, language: ports.language }, {
      state,
      payload,
      askChoice: async (current, draft) => {
        const choice = await chooseVersion({ current, draft, seed: state.config.runId, onUsage: (response, ms) => { state.usage = addUsage(state.usage, response, ms); } });
        return choice ? { choice: choice.choice, applicable: choice.applicable, rationale: choice.rationale } : null;
      },
    });
    const opened = [...open, ...done.open];
    if (!done.applied) return { state: { ...state, open: opened }, changes: [...changes, ...done.changes] };
    const by = state.config.apply === "replace" ? "author" : "director";
    const recorded = await recordAppliedChangeSet(ports.store, [...changes, ...done.changes], { title: italian ? `Script del capitolo ${payload.chapter.number}: la versione del giro` : `Scripts of chapter ${payload.chapter.number}: the run's version`, reason: state.config.objective || (state.config.apply === "replace" ? "Replaced with the author's authorisation." : "Chosen by the Director under the author's delegation."), by, now, source: { runId: state.config.runId }, ...(done.candidate ? { draftRefs: [done.candidate] } : {}) });
    return { state: { ...state, status: "applied", open: opened }, changes: recorded };
  }

  if (preset.payload === "prose" || preset.payload === "resolution") {
    const number = state.config.scope.chapter;
    const found = snapshot.chapters.find((entry) => entry.number === number);
    // A chapter written only as drafts (B23) gets a proposal too: using it gives the chapter its first final.
    const draftOnly = !found && number !== undefined ? (await listWritingUnits(ports.store, { snapshot })).find((unit) => unit.number === number && unit.draftOnly) : undefined;
    const chapter = found
      ? { slug: found.slug, number: found.number, title: found.title, ...(found.uid ? { uid: found.uid } : {}), slots: found.paragraphs.map((paragraph) => paragraph.slug) }
      : draftOnly ? { slug: draftOnly.slug, number: draftOnly.number, title: draftOnly.title, ...(draftOnly.uid ? { uid: draftOnly.uid } : {}), slots: draftOnly.scenes.map((scene) => scene.slot) } : undefined;
    if (!chapter) {
      say("The chapter of the run is not written: its prose stays in the run.", "Il capitolo del giro non è scritto: la sua prosa resta nel giro.");
      return { state: { ...state, open }, changes };
    }
    const base = await loadPayload(ports.store, state, "base");
    const scenes = proseScenes(payload, base?.kind === "prose" ? base : undefined);
    if (!scenes.length) return { state, changes };
    const read = async (path: string) => {
      const file = await ports.store.read(path);
      return file ? { content: file.content, hash: file.hash } : null;
    };
    // The run's version is a proposal of its own (D11), outside the working drafts and the chapter: the author's draft is never touched.
    const round = Math.max(0, ...state.candidates.filter((candidate) => candidate.id === state.proposed).map((candidate) => candidate.round));
    const written = await writeProseCandidate({
      read,
      chapter: { slug: chapter.slug, ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number, title: chapter.title },
      scenes: scenes.map((scene) => ({ ...(chapter.slots.includes(scene.key) ? { slug: scene.key } : {}), number: scene.number, title: scene.title, body: scene.text, ...(scene.summary ? { summary: scene.summary } : {}) })),
      run: state.config.runId,
      ...(round ? { round } : {}),
      origin: "editorial",
      ...(state.config.participants.ghostwriter ? { ghostwriter: { slug: state.config.participants.ghostwriter, level: "request" } } : {}),
      sources: [{ kind: "run", id: state.config.runId }],
      now,
    });
    const candidateId = written.id;
    changes.push(...written.changes);
    state.open = open;
    if (state.config.apply !== "delegate" && state.config.apply !== "replace") return { state, changes };
    // The proposal is applied only from what the commit of the proposal will have written: the promotion reads the files as they will be.
    const pending = new Map(written.changes.map((change) => [change.path, change.content]));
    const readAfter = async (path: string) => {
      if (pending.has(path)) {
        const content = pending.get(path);
        return content === null || content === undefined ? null : { content, hash: "pending" };
      }
      return read(path);
    };
    if (state.config.apply === "delegate") {
      const choice = await chooseVersion({ current: base ? renderPayload(base, { forReaders: true }) : "", draft: renderPayload({ kind: "prose", scenes }, { forReaders: true }), seed: state.config.runId, onUsage: (response, ms) => { state.usage = addUsage(state.usage, response, ms); } });
      if (choice && choice.choice === "draft" && !choice.applicable) {
        say(`The Director prefers the draft but says it needs work first: nothing was applied. ${choice.rationale}`, `Il Direttore preferisce la bozza ma dice che va prima lavorata: non è stato applicato nulla. ${choice.rationale}`);
        return { state: { ...state, open }, changes };
      }
      if (!choice || choice.choice !== "draft") {
        say(choice ? (choice.choice === "current" ? `The Director kept the active text: ${choice.rationale}` : `The Director asks you to choose: ${choice.rationale}`) : "The Director's choice could not be read: nothing was applied.", choice ? (choice.choice === "current" ? `Il Direttore ha tenuto il testo attivo: ${choice.rationale}` : `Il Direttore chiede a te di scegliere: ${choice.rationale}`) : "La scelta del Direttore non si legge: non è stato applicato nulla.");
        if (choice?.choice === "current") {
          // The Director's choice is kept with the proposal (the proposal stays, kept current).
          const kept = keepCurrentProseChanges(written.candidate, "director", now, choice.rationale)[0];
          const index = changes.findIndex((change) => change.path === kept.path);
          if (index >= 0) changes[index] = { ...changes[index], content: kept.content };
        }
        return { state: { ...state, open }, changes };
      }
    }
    const by = state.config.apply === "replace" ? "author" : "director";
    const promotion = await promoteProseCandidate({ read: readAfter, candidateId, now, by });
    const finalChanges = promotion.changes.map((change) => (change.expectedHash === "pending" ? { ...change, expectedHash: undefined } : change));
    const blocked = await blockedByGuards(ports.store, finalChanges.filter((change) => !pending.has(change.path)), snapshot, ports.language);
    if (blocked.length) {
      say(`Not applied: ${blocked.join("; ")}`, `Non applicato: ${blocked.join("; ")}`);
      return { state: { ...state, open }, changes };
    }
    // What the book derives from its text (plot, story state, the refreshes left to do), from the text adopted, in the same commit (B27).
    const derived = await promotionDerivedChanges({ store: ports.store, files: [...snapshot.files.keys()], promotion: { ...promotion, changes: finalChanges }, now, by });
    const merged = new Map(changes.map((change) => [change.path, change]));
    for (const change of [...finalChanges, ...derived.changes]) merged.set(change.path, { ...change, expectedHash: merged.get(change.path)?.expectedHash ?? change.expectedHash });
    // The application is a ChangeSet of the book: listed with its archive, undone while nobody changed it since.
    const recorded = await recordAppliedChangeSet(ports.store, [...merged.values()], { title: italian ? `Prosa del capitolo ${chapter.number}: la versione del giro` : `Prose of chapter ${chapter.number}: the run's version`, reason: state.config.objective || (state.config.apply === "replace" ? "Replaced with the author's authorisation." : "Chosen by the Director under the author's delegation."), by, now, source: { runId: state.config.runId }, draftRefs: [candidateId] });
    return { state: { ...state, status: "applied", open }, changes: recorded };
  }

  if (payload.kind === "scene-plan") {
    // What the plan does to the scenes it started from (A15), said to the author with the draft.
    const base = await loadPayload(ports.store, state, "base");
    if (base?.kind === "scene-plan") {
      const changes = scenePlanChanges(base.scenes, payload.scenes);
      if (changes.added.length) say(`Scenes added: ${changes.added.join(", ")}.`, `Scene aggiunte: ${changes.added.join(", ")}.`);
      if (changes.removed.length) say(`Scenes removed: ${changes.removed.join(", ")} (their text stays until you choose).`, `Scene tolte: ${changes.removed.join(", ")} (il loro testo resta finché non scegli).`);
      if (changes.reordered) say(`Scenes reordered: ${changes.kept.join(", ")}.`, `Scene riordinate: ${changes.kept.join(", ")}.`);
    }
  }
  if (["overview", "synopsis", "chapter-design", "scene-plan"].includes(preset.payload)) {
    const drafts = await synopsisDrafts(state, payload, outline, ports.store, now);
    changes.push(...drafts.changes);
    state.open = open;
    if ((state.config.apply !== "delegate" && state.config.apply !== "replace") || !drafts.candidates.length) return { state, changes };
    const files = [...snapshot.files.keys()].filter(isDesignFile);
    const designFiles = (await Promise.all(files.map((path) => ports.store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file)).map((file) => ({ path: file.path, content: file.content }));
    // The drafts the book already has: a version this choice replaces is kept as a draft unless the same one waits.
    const existing = await loadSynopsisCandidates(ports.store);
    let applied = 0;
    for (const change of drafts.changes) {
      if (!change.path.startsWith("editorial/candidates/synopsis/") || change.content === null) continue;
      const candidate = readSynopsisCandidate(change.content, change.path).value;
      if (!candidate || !drafts.candidates.includes(candidate.id)) continue;
      const entry = candidate.target.kind === "book" ? undefined : entryOf(outline, candidate.target.number ?? 0);
      const book = candidate.target.kind === "book" ? outline.book ?? undefined : undefined;
      const active = book ? { title: book.title, body: book.body, contentDigest: book.contentDigest, frontmatter: book.frontmatter, ...(book.hash ? { hash: book.hash } : {}), path: OUTLINE_BOOK_FILE } : entry ? { ...entry } : null;
      if (state.config.apply === "delegate") {
        const choice = await chooseVersion({ current: activeText("synopsis", { ...(entry ? { entry } : {}), ...(book ? { book } : {}) }), draft: candidateText(candidate), seed: `${state.config.runId}:${candidate.id}`, onUsage: (response, ms) => { state.usage = addUsage(state.usage, response, ms); } });
        if (!choice || choice.choice === "needs_author" || (choice.choice === "draft" && !choice.applicable)) {
          say(`Chapter ${candidate.target.number ?? "-"}: the Director asks you to choose.`, `Capitolo ${candidate.target.number ?? "-"}: il Direttore chiede a te di scegliere.`);
          continue;
        }
        if (choice.choice === "current") {
          const kept = keepCurrentChanges({ ...candidate, hash: undefined }, "director", now, choice.rationale);
          for (const keep of kept) {
            const index = changes.findIndex((existing) => existing.path === keep.path);
            if (index >= 0) changes[index] = { ...keep, expectedHash: changes[index].expectedHash };
          }
          continue;
        }
      }
      try {
        const used = await useDraftChanges({ ...candidate, hash: undefined }, active, { by: state.config.apply === "replace" ? "author" : "director", authorDelegated: true, now, language: ports.language, files: designFiles, candidates: existing });
        const blocked = await blockedByGuards(ports.store, used.changes.filter((next) => !next.path.startsWith("editorial/") && !next.path.startsWith("history/")), snapshot, ports.language);
        if (blocked.length) {
          say(`Chapter ${candidate.target.number ?? "-"} not applied: ${blocked.join("; ")}`, `Capitolo ${candidate.target.number ?? "-"} non applicato: ${blocked.join("; ")}`);
          continue;
        }
        for (const next of used.changes) {
          const index = changes.findIndex((existing) => existing.path === next.path);
          if (index >= 0) changes[index] = { ...next, expectedHash: changes[index].expectedHash };
          else changes.push(next);
        }
        applied += 1;
      } catch (error) {
        say(`Chapter ${candidate.target.number ?? "-"} not applied: ${error instanceof Error ? error.message : String(error)}`, `Capitolo ${candidate.target.number ?? "-"} non applicato: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const recorded = applied ? await recordAppliedChangeSet(ports.store, changes, { title: italian ? `Sinossi: le scelte del giro ${state.config.runId}` : `Synopsis: the choices of the run ${state.config.runId}`, reason: state.config.objective || (state.config.apply === "replace" ? "Replaced with the author's authorisation." : "Chosen by the Director under the author's delegation."), by: state.config.apply === "replace" ? "author" : "director", now, source: { runId: state.config.runId }, draftRefs: drafts.candidates }) : changes;
    return { state: { ...state, ...(applied ? { status: "applied" as const } : {}), open }, changes: recorded };
  }
  // A review, a proposal, a comparison: what the run produced stays in the run (and its ideas in the memory).
  return { state: { ...state, open }, changes };
}

/** The path of the entry a synopsis candidate is about (for the interface: where the active version is). */
export function synopsisCandidateActivePath(candidate: Pick<SynopsisCandidate, "target">): string | null {
  if (candidate.target.kind === "book") return OUTLINE_BOOK_FILE;
  return candidate.target.number ? outlineChapterPath(candidate.target.number) : null;
}
