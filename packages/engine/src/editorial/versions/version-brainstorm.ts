import type { BookFileChange, BookStore } from "../../book/store.js";
import { parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { isItalian } from "../../util/text.js";
import { IDEAS_JOURNAL_FILE, parseIdeasJournal } from "../../wildcards/journal.js";
import { recordContributionIdeas, setIdeaStatus, type ContributionIdea } from "../memory/contributions.js";
import { ideaStatusOf } from "../memory/record.js";
import type { ProposalPayload } from "../payloads.js";
import { brainstormCandidatePath, brainstormingVersionLevel, readBrainstormCandidate } from "./version-levels.js";
import { VersionOperationError, type VersionRef, type VersionUnit } from "./version-model.js";

/**
 * What the author does with the alternatives of a Brainstorming run, as the level allows (mandate 2 §8): a run never writes over the book, so an
 * alternative is ADOPTED into the book's editorial memory — each of its proposals an idea of the journal (`bible/ideas.yml`), accepted by the author with
 * the reason, so that every agent that reads the memory works from them —, never applied to the Synopsis or the prose. A proposal made here (a merge or a
 * regeneration, `editorial/candidates/brainstorm/`) can be SET ASIDE: it stays as it was, readable, comparable and adoptable. A version of the run stays in
 * the run. Every change is one commit, expecting the files it was made on; a journal that cannot be read is never written over.
 */

/** What an adoption did: the entry of the memory, its ideas (accepted), the proposal made here it adopted, and whether anything changed. */
export interface BrainstormAdoption {
  entry: string;
  ideas: Array<{ id: string; title: string }>;
  candidate?: string;
  changed: boolean;
}

/** The ports of the decisions on the alternatives (no AI). */
export interface BrainstormDecisionPorts {
  store: BookStore;
  now: () => Date;
  language?: string;
}

function brainstormingRun(unit: VersionUnit): string {
  if (unit.level !== "brainstorming") throw new VersionOperationError("invalid", `Only an alternative of a Brainstorming run is adopted this way, not a version of the ${unit.level}.`);
  return unit.run;
}

/** The entry of the memory that holds the adoption of a version of a run (the same version, the same entry). */
function adoptionEntryId(run: string, ref: VersionRef): string {
  if (ref.kind === "current") throw new VersionOperationError("unsupported", "A Brainstorming run has no current version: adopt one of its alternatives.");
  return `adopt:${run}:${ref.kind === "run" ? `r:${ref.candidate}` : `c:${ref.id}`}`.slice(0, 100);
}

/** The chapters a proposal names in its target («chapter 3», «capitolo 3»). */
function chaptersOf(target: string): number[] {
  return [...target.matchAll(/\b(?:chapter|chap\.|capitolo|cap\.)\s*(\d{1,4})\b/gi)].map((match) => Number(match[1])).filter((number) => number > 0);
}

function ideasOf(payload: Pick<ProposalPayload, "title" | "summary" | "proposals">): ContributionIdea[] {
  const proposals = payload.proposals.filter((proposal) => proposal.change.trim());
  if (!proposals.length) return payload.summary.trim() ? [{ role: "brainstormer", ...(payload.title.trim() ? { title: payload.title.trim() } : {}), idea: payload.summary.trim() }] : [];
  return proposals.map((proposal) => {
    const chapters = chaptersOf(proposal.target);
    return {
      role: "brainstormer" as const,
      ...(proposal.target.trim() ? { title: proposal.target.trim() } : {}),
      idea: proposal.change.trim(),
      ...(proposal.why.trim() ? { why: proposal.why.trim() } : {}),
      ...(chapters.length ? { chapters } : {}),
      ...(proposal.target.trim() ? { changes: { summary: proposal.target.trim() } } : {}),
    };
  });
}

/**
 * Adopts an alternative of a Brainstorming run (see the module): its proposals become ideas of the memory, accepted by `by` (the author, unless the Director
 * applies a choice it was delegated), in one entry that names the run and the alternative; a proposal made here says it is adopted. Adopting it again
 * changes nothing. Throws `VersionOperationError` for a version that is not an alternative of the run, or a journal that cannot be read (nothing written).
 */
export async function adoptBrainstormVersion(ports: BrainstormDecisionPorts, request: { unit: VersionUnit; ref: VersionRef; by?: "author" | "director"; reason?: string }): Promise<BrainstormAdoption> {
  const run = brainstormingRun(request.unit);
  const entryId = adoptionEntryId(run, request.ref);
  const loaded = await brainstormingVersionLevel.load(ports.store, request.unit, request.ref);
  const value = loaded.parts[0]?.data ?? {};
  const payload = { title: typeof value.title === "string" ? value.title : "", summary: typeof value.summary === "string" ? value.summary : "", proposals: Array.isArray(value.proposals) ? (value.proposals as ProposalPayload["proposals"]) : [] };
  const ideas = ideasOf(payload);
  if (!ideas.length) throw new VersionOperationError("invalid", "This alternative proposes nothing to adopt.");
  const by = request.by ?? "author";
  const italian = isItalian(ports.language ?? "en");
  const name = payload.title.trim() || (request.ref.kind === "run" ? request.ref.candidate : request.ref.kind === "candidate" ? request.ref.id : "");
  const reason = request.reason?.trim() || (italian ? `Adottata con l'alternativa «${name}» del Brainstorming ${run}.` : `Adopted with the Brainstorming alternative «${name}» (${run}).`);
  const file = await ports.store.read(IDEAS_JOURNAL_FILE);
  const raw = file?.content ?? null;
  const candidate = request.ref.kind === "candidate" ? readBrainstormCandidate((await ports.store.read(brainstormCandidatePath(request.ref.id)))?.content ?? "", brainstormCandidatePath(request.ref.id)) : null;
  const known = parseIdeasJournal(raw).entries.find((entry) => entry.id === entryId);
  if (known && known.ideas.length && known.ideas.every((idea) => ideaStatusOf(idea) === "accepted") && (!candidate || candidate.status === "adopted")) {
    return { entry: entryId, ideas: known.ideas.map((idea) => ({ id: idea.id, title: idea.title })), ...(candidate ? { candidate: candidate.id } : {}), changed: false };
  }
  const now = ports.now();
  let content: string;
  try {
    content = recordContributionIdeas(raw, { id: entryId, run, by: "author", target: { kind: "book", label: `Brainstorming ${run}: ${name}` }, preset: "brainstorm", ideas }, now);
  } catch (error) {
    throw new VersionOperationError("invalid", error instanceof Error ? error.message : String(error));
  }
  const entry = parseIdeasJournal(content).entries.find((item) => item.id === entryId);
  if (!entry) throw new VersionOperationError("invalid", `The memory did not keep the entry ${entryId}: nothing was written.`);
  for (const idea of entry.ideas) {
    if (ideaStatusOf(idea) === "accepted") continue;
    const result = setIdeaStatus(content, idea.id, "accepted", { by, reason, at: now.toISOString() });
    if ("problem" in result) throw new VersionOperationError("invalid", `${result.problem}: nothing was written.`);
    content = result.content;
  }
  const adopted = parseIdeasJournal(content).entries.find((item) => item.id === entryId)!.ideas.map((idea) => ({ id: idea.id, title: idea.title }));
  const changes: BookFileChange[] = [{ path: IDEAS_JOURNAL_FILE, content, expectedHash: file?.hash ?? null }];
  if (candidate && candidate.status !== "adopted") {
    const path = brainstormCandidatePath(candidate.id);
    const current = await ports.store.read(path);
    const document = parseMarkdown(current?.content ?? "");
    if (!current || document.error) throw new VersionOperationError("invalid", `${path} cannot be read: nothing was written.`);
    changes.push({ path, content: renderMarkdown({ ...document.frontmatter, status: "adopted", adopted_at: now.toISOString(), adopted_by: by, adopted_ideas: adopted.map((idea) => idea.id) }, document.body), expectedHash: current.hash });
  }
  await ports.store.commit(changes, italian ? `Brainstorming ${run}: adottata l'alternativa «${name}» (${adopted.length} idee)` : `Brainstorming ${run}: the alternative «${name}» adopted (${adopted.length} ideas)`);
  return { entry: entryId, ideas: adopted, ...(candidate ? { candidate: candidate.id } : {}), changed: true };
}

/**
 * Sets aside a proposal made here (a merge or a regeneration of the run's alternatives): it is marked `discarded`, and stays as it was — readable,
 * comparable, adoptable. A version of the run is never set aside (it stays in the run). Setting it aside again changes nothing.
 */
export async function setAsideBrainstormCandidate(ports: BrainstormDecisionPorts, request: { unit: VersionUnit; id: string; by?: string }): Promise<{ changed: boolean }> {
  const run = brainstormingRun(request.unit);
  const path = brainstormCandidatePath(request.id);
  const file = await ports.store.read(path);
  const candidate = file ? readBrainstormCandidate(file.content, path, file.hash) : null;
  if (!file || !candidate) throw new VersionOperationError("not_found", `There is no proposal ${request.id} made here: the versions of the run stay in the run.`);
  if (candidate.run !== run) throw new VersionOperationError("invalid", `The proposal ${request.id} is of the run ${candidate.run}, not ${run}.`);
  if (candidate.status === "discarded") return { changed: false };
  const document = parseMarkdown(file.content);
  if (document.error) throw new VersionOperationError("invalid", `${path} cannot be read: nothing was written.`);
  const now = ports.now();
  await ports.store.commit([{ path, content: renderMarkdown({ ...document.frontmatter, status: "discarded", discarded_at: now.toISOString(), discarded_by: request.by ?? "author" }, document.body), expectedHash: file.hash }], isItalian(ports.language ?? "en") ? `Brainstorming ${run}: messa da parte la proposta ${request.id}` : `Brainstorming ${run}: the proposal ${request.id} set aside`);
  return { changed: true };
}

/** The alternatives of a run adopted into the memory, by the key of their version (`run:<run>/<id>`, `candidate:<id>`): when, and the ideas it made. */
export function brainstormAdoptions(journal: string | null | undefined, run: string): Record<string, { at: string; ideas: string[] }> {
  const prefix = `adopt:${run}:`;
  const adoptions: Record<string, { at: string; ideas: string[] }> = {};
  for (const entry of parseIdeasJournal(journal).entries) {
    if (!entry.id.startsWith(prefix)) continue;
    const rest = entry.id.slice(prefix.length);
    const key = rest.startsWith("r:") ? `run:${run}/${rest.slice(2)}` : rest.startsWith("c:") ? `candidate:${rest.slice(2)}` : null;
    if (key) adoptions[key] = { at: entry.at, ideas: entry.ideas.map((idea) => idea.id) };
  }
  return adoptions;
}
