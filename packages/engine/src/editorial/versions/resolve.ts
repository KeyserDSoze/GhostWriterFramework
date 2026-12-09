import type { AiRequest, AiResponse } from "../../ai/types.js";
import { loadBookSnapshot } from "../../book/snapshot.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { parseMarkdown } from "../../markdown/frontmatter.js";
import { isScriptLedgerValidationError } from "../../script/mutation.js";
import {
  SCRIPT_CANDIDATES_DIRECTORY,
  keepCurrentScriptChanges,
  listScriptCandidates,
  loadScriptCandidate,
  promoteScriptCandidate,
  sceneScriptTarget,
  scriptCandidateState,
  supersedeScriptCandidateChanges,
  type ScriptCandidate,
} from "../../script/candidates.js";
import { isItalian } from "../../util/text.js";
import { askDirectorChoice } from "../finalize.js";
import { resolveSynopsisDrafts, type SynopsisResolveAdoptMode, type SynopsisResolveBy, type SynopsisResolved, type SynopsisResolvePorts, type SynopsisResolveResult } from "./synopsis-resolve.js";
import { EditorialVersionError } from "./synopsis.js";

/**
 * «Let the Director choose», for the three environments (docs-internal/autopilot-squads-spec.md §5.3): `resolveProposals({ level, by, … })`. `design` is `resolveSynopsisDrafts`
 * (the Director, or the Director and the Brainstormer, decide the drafts of the Synopsis). `scripting`: for each chapter with a proposed Script candidate (the newest;
 * older ones are `superseded`), the Director compares the active Script of each scene and the candidate's, blind (A/B), and may choose scene by scene; the chosen scenes
 * are used with the author's own checks (`promoteScriptCandidate`: locked blocks, stale scenes, consolidated Scripts stay), the others stay as they are. `writing`: the
 * whole-chapter choice is the writing family's (`resolveWritingProposals`, `pilot-writing.ts`); the host passes it as `resolveWriting`.
 */

export const PROPOSAL_LEVELS = ["design", "scripting", "writing"] as const;
export type ProposalLevel = (typeof PROPOSAL_LEVELS)[number];

export interface ResolveProposalsInput {
  level: ProposalLevel;
  by: SynopsisResolveBy;
  adoptMode?: SynopsisResolveAdoptMode;
  publish?: "immediate" | "end";
  /** Only these proposals (`cand-…` of the Synopsis; candidate ids of the Scripts). */
  candidateIds?: readonly string[];
  /** Only these chapters (scripting and writing). */
  chapters?: readonly number[];
}

export interface ResolveProposalsPorts extends SynopsisResolvePorts {
  /** The writing family's resolver (`resolveWritingProposals`): the prose is a whole-chapter choice. */
  resolveWriting?: (input: { chapters?: readonly number[] }) => Promise<SynopsisResolveResult>;
}

const CHOICE_REASON_MAX = 600;

function usageMeter(ports: Pick<SynopsisResolvePorts, "ai" | "signal" | "jobId">) {
  const meter = { calls: 0, cost: 0, unknownCost: false, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const ai = async (request: Omit<AiRequest, "signal">): Promise<AiResponse> => {
    ports.signal?.throwIfAborted();
    const response = await ports.ai(request);
    ports.signal?.throwIfAborted();
    meter.calls += 1;
    if (response.costKnown === false && response.cost === undefined) meter.unknownCost = true;
    else meter.cost += response.cost ?? 0;
    meter.inputTokens += response.usage?.inputTokens ?? 0;
    meter.outputTokens += response.usage?.outputTokens ?? 0;
    meter.cachedInputTokens += response.usage?.cachedInputTokens ?? 0;
    return response;
  };
  const usage = (): SynopsisResolveResult["usage"] => ({
    calls: meter.calls,
    ...(meter.unknownCost ? {} : { cost: meter.cost }),
    ...(meter.inputTokens + meter.outputTokens > 0 ? { tokens: meter.inputTokens + meter.outputTokens, inputTokens: meter.inputTokens, outputTokens: meter.outputTokens, cachedInputTokens: meter.cachedInputTokens } : {}),
  });
  return { ai, usage };
}

async function readScriptManifests(store: BookStore): Promise<Array<{ path: string; content: string; hash: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`${SCRIPT_CANDIDATES_DIRECTORY}/`) && path.endsWith("/candidate.md"));
  if (!paths.length) return [];
  return store.readMany ? store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
}

/** Resolves the proposals of the Scripts that wait for a choice (see the module). */
async function resolveScriptProposals(ports: SynopsisResolvePorts, request: ResolveProposalsInput): Promise<SynopsisResolveResult> {
  const italian = isItalian(ports.language);
  const say = (en: string, it: string) => (italian ? it : en);
  const store = ports.store;
  const adoptMode = request.adoptMode ?? "review";
  const preapproved = adoptMode === "preapproved";
  const { ai, usage } = usageMeter(ports);
  const drafts: SynopsisResolved[] = [];
  const superseded: string[] = [];
  const problems: string[] = [];
  let committed = false;
  const snapshot = await loadBookSnapshot(store);
  const hashes = snapshot.files;
  const listed = listScriptCandidates(await readScriptManifests(store));
  problems.push(...listed.problems);
  const wanted = request.candidateIds ? new Set(request.candidateIds) : null;
  const chapterNumbers = request.chapters ? new Set(request.chapters) : null;
  const pending = listed.candidates.filter((candidate) => {
    if (wanted && !wanted.has(candidate.id)) return false;
    if (chapterNumbers && !chapterNumbers.has(candidate.chapter.number ?? 0)) return false;
    return scriptCandidateState(candidate, hashes) === "pending";
  });
  // One judgement for each chapter: its newest proposal; the older ones are set aside in its favour.
  const byChapter = new Map<string, ScriptCandidate[]>();
  for (const candidate of pending) byChapter.set(candidate.chapter.slug, [...(byChapter.get(candidate.chapter.slug) ?? []), candidate]);
  const groups = [...byChapter.values()].map((group) => [...group].sort((left, right) => (left.created_at < right.created_at ? 1 : left.created_at > right.created_at ? -1 : right.id.localeCompare(left.id))));
  groups.sort((left, right) => (left[0].chapter.number ?? 0) - (right[0].chapter.number ?? 0));
  for (const [newest, ...older] of groups) {
    ports.signal?.throwIfAborted();
    const target = `chapter ${newest.chapter.number}`;
    const asideChanges: BookFileChange[] = [];
    for (const old of older) {
      const loaded = await loadScriptCandidate((path) => store.read(path), old.id);
      if (!loaded) continue;
      asideChanges.push(...supersedeScriptCandidateChanges(loaded.candidate, "author", ports.now(), newest.id));
      superseded.push(old.id);
    }
    if (asideChanges.length) {
      await store.commit(asideChanges, `Scripts: set aside ${asideChanges.length} older proposal${asideChanges.length === 1 ? "" : "s"} of ${newest.chapter.slug} in favour of the newest`);
      committed = true;
    }
    const loaded = await loadScriptCandidate((path) => store.read(path), newest.id);
    if (!loaded) {
      drafts.push({ id: newest.id, target, outcome: "left", detail: say("The proposal cannot be read: it stays for the author.", "La proposta non si legge: resta per l'autore.") });
      continue;
    }
    const candidate = loaded.candidate;
    const chosen: string[] = [];
    const kept: string[] = [];
    const reasons: string[] = [];
    for (const scene of candidate.scenes.filter((entry) => !candidate.applied.includes(entry.slot))) {
      const file = await store.read(sceneScriptTarget(candidate.chapter.slug, scene.slot));
      if (!file) {
        chosen.push(scene.slot);
        continue;
      }
      const current = parseMarkdown(file.content).body || "";
      const choice = await askDirectorChoice({ ai: (call) => ai({ ...call, trace: { ...call.trace, runId: ports.jobId ?? "resolve", origin: "resolve", step: "comparing" } }) as Promise<AiResponse>, language: ports.language }, { current, draft: scene.body, seed: `${candidate.id}:${scene.slot}` });
      if (!choice || choice.choice === "needs_author") {
        kept.push(scene.slot);
        reasons.push(choice ? choice.rationale : say("the Director's choice could not be read", "la scelta del Direttore non si legge"));
        continue;
      }
      if (choice.choice === "draft" && choice.applicable) chosen.push(scene.slot);
      else kept.push(scene.slot);
      if (choice.rationale) reasons.push(choice.rationale);
    }
    const rationale = reasons.join(" ").slice(0, CHOICE_REASON_MAX) || undefined;
    if (!preapproved) {
      drafts.push({ id: candidate.id, target, outcome: "left", detail: say(`The Director would use ${chosen.length} scene${chosen.length === 1 ? "" : "s"} and keep ${kept.length}: it is left for you to apply.`, `Il Direttore userebbe ${chosen.length} scene e ne terrebbe ${kept.length}: resta a te applicarlo.`), ...(rationale ? { rationale } : {}) });
      continue;
    }
    try {
      if (chosen.length) {
        const promotion = await promoteScriptCandidate({ store, candidateId: candidate.id, scenes: chosen, now: ports.now(), by: "director", ...(rationale ? { rationale } : {}) });
        await store.commit(promotion.changes, `Scripts: ${promotion.chapter} takes ${chosen.length} scene${chosen.length === 1 ? "" : "s"} of the candidate ${promotion.candidate}`);
        committed = true;
        // What the Director kept is decided too: the proposal is no longer waiting.
        if (kept.length) {
          const after = await loadScriptCandidate((path) => store.read(path), candidate.id);
          if (after && after.candidate.status === "partially_applied") await store.commit(keepCurrentScriptChanges(after.candidate, "director", ports.now(), rationale), `Scripts: the Director kept the other scenes of ${candidate.id}`);
        }
        drafts.push({ id: candidate.id, target, outcome: "used", detail: kept.length ? say(`The Director used ${chosen.length} scene${chosen.length === 1 ? "" : "s"} and kept ${kept.length} as they are.`, `Il Direttore ha usato ${chosen.length} scene e ne ha tenute ${kept.length} così com'erano.`) : say("The Director used the proposal.", "Il Direttore ha usato la proposta."), ...(rationale ? { rationale } : {}) });
      } else {
        await store.commit(keepCurrentScriptChanges(candidate, "director", ports.now(), rationale), `Scripts: the Director kept the current Scripts over ${candidate.id}`);
        committed = true;
        drafts.push({ id: candidate.id, target, outcome: "kept", detail: say("The Director kept the current Scripts.", "Il Direttore ha tenuto gli Script attuali."), ...(rationale ? { rationale } : {}) });
      }
    } catch (error) {
      if (error instanceof EditorialVersionError) {
        drafts.push({ id: candidate.id, target, outcome: "left", detail: say(`Not used: ${error.message}`, `Non usata: ${error.message}`) });
        continue;
      }
      if (isScriptLedgerValidationError(error)) {
        drafts.push({ id: candidate.id, target, outcome: "left", detail: say(`Not used: ${error.checks.map((check) => check.message).join("; ")}`, `Non usata: ${error.checks.map((check) => check.message).join("; ")}`) });
        continue;
      }
      throw error;
    }
  }
  return { adoptMode, ...(committed ? { committed } : {}), drafts, superseded, problems, usage: usage() };
}

/** «Let the Director choose» for one environment (see the module). */
export async function resolveProposals(ports: ResolveProposalsPorts, input: ResolveProposalsInput): Promise<SynopsisResolveResult & { level: ProposalLevel }> {
  if (input.level === "design") {
    const result = await resolveSynopsisDrafts(ports, { by: input.by, ...(input.adoptMode ? { adoptMode: input.adoptMode } : {}), ...(input.publish ? { publish: input.publish } : {}), ...(input.candidateIds ? { candidateIds: input.candidateIds } : {}) });
    return { ...result, level: "design" };
  }
  if (input.level === "scripting") return { ...(await resolveScriptProposals(ports, input)), level: "scripting" };
  if (!ports.resolveWriting) throw new Error("The prose's proposals are chosen by the writing family (resolveWritingProposals): the host must pass it as resolveWriting.");
  return { ...(await ports.resolveWriting({ ...(input.chapters ? { chapters: input.chapters } : {}) })), level: "writing" };
}
