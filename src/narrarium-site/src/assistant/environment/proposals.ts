import { consolidationRecord, isPreviousVersion, loadConsolidationLedger, type BookStore, type VersionUnit } from "narrarium-engine";
import type { ScriptCandidate, ScriptCandidateState, ScriptComparison } from "narrarium-engine/script";
import { CONSTITUTION_FILES, constitutionOf } from "@/compare/constitution";
import { loadProseDrafts, proseBlocks, proseRows, type ProseDraftsView } from "@/compare/proseCompareModel";
import { activeVersion, designValueText, draftVersion, loadSynopsisDrafts, versionDifferences, versionUnitOf, type SynopsisDraftItem, type SynopsisDraftsView } from "@/compare/synopsisCompareModel";
import { compareProposal, loadChapterView, scriptingEngine } from "@/narrarium/scripting";
import { storeOutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";
import type { EnvironmentBook } from "@/assistant/environment/book";
import type { Translate } from "@/assistant/environment/shared";

/**
 * The proposal a tool of the chat is about — of the Synopsis, of a chapter's prose or of its Scripts — read with the comparison models of the pages
 * (`synopsisCompareModel`, `proseCompareModel`, the Scripting's `compareProposal`): where it stands, what it would replace, the two texts the Director
 * and the readers read, and its unit for the universal comparison (merge, regeneration, readers). Named by its id, or the latest one waiting of a chapter.
 */

export type ProposalKind = "synopsis" | "prose" | "script";

interface FoundBase {
  id: string;
  /** The chapter it is about, by number, when it has one. */
  chapter?: number;
  /** The unit of the universal comparison. */
  unit: VersionUnit;
  /** The files a choice about it depends on: its own and what it would replace. */
  paths: string[];
  /** The current version and the proposal, as the Director reads them. */
  texts: { current: string; draft: string };
}

export type FoundProposal =
  | (FoundBase & { kind: "synopsis"; item: SynopsisDraftItem; view: SynopsisDraftsView })
  | (FoundBase & { kind: "prose"; view: ProseDraftsView })
  | (FoundBase & { kind: "script"; candidate: ScriptCandidate; comparison: ScriptComparison; state: ScriptCandidateState; current: Array<{ path: string; content: string; hash: string }> });

export interface ProposalQuery {
  kind: ProposalKind;
  proposal?: string;
  chapter?: number;
}

const WAITING_SCRIPT: ReadonlySet<ScriptCandidateState> = new Set(["pending", "stale"]);

async function synopsisProposal(book: EnvironmentBook, query: ProposalQuery): Promise<FoundProposal | null> {
  const view = await loadSynopsisDrafts(storeOutlineSource(book.store), book.snapshot.book.language || "en");
  const pending = view.items.filter((item) => item.candidate.status !== "superseded");
  const item = query.proposal
    ? pending.find((entry) => entry.candidate.id === query.proposal)
    // Without a draft named, the latest proposal that waits: the version a use replaced is not a proposal (it is named to be chosen).
    : [...pending].reverse().find((entry) => entry.state === "pending" && !isPreviousVersion(entry.candidate) && (query.chapter === undefined || entry.group === String(query.chapter)));
  if (!item) return null;
  return {
    kind: "synopsis",
    id: item.candidate.id,
    ...(item.candidate.target.number !== undefined ? { chapter: item.candidate.target.number } : {}),
    unit: versionUnitOf(item.candidate),
    paths: [item.candidate.path, ...(item.active?.path ? [item.active.path] : [])],
    texts: item.texts,
    item,
    view,
  };
}

async function proseProposal(book: EnvironmentBook, query: ProposalQuery): Promise<FoundProposal | null> {
  const slugs = query.chapter !== undefined
    ? book.snapshot.chapters.filter((entry) => entry.number === query.chapter).map((entry) => entry.slug)
    : book.snapshot.chapters.map((chapter) => chapter.slug);
  for (const slug of slugs) {
    const views = await loadProseDrafts(book.store, slug, query.proposal ? { only: query.proposal } : {});
    const view = query.proposal ? views.find((entry) => entry.candidate.id === query.proposal) : views.find((entry) => entry.state === "pending");
    if (!view) continue;
    const chapter = book.snapshot.chapters.find((entry) => entry.slug === view.slug)?.number;
    return {
      kind: "prose",
      id: view.candidate.id,
      ...(chapter !== undefined ? { chapter } : {}),
      unit: { level: "writing", chapter: view.slug, target: view.candidate.target },
      paths: [view.proposal.path, ...Object.keys(view.current)],
      texts: view.texts,
      view,
    };
  }
  return null;
}

/** The text of one side of a comparison of Scripts, as the Scripting's own comparison gives it to the Director. */
function scriptSide(comparison: ScriptComparison, side: "current" | "proposed"): string {
  return [...comparison.pairs.map((pair) => pair[side]), ...(side === "current" ? comparison.removed : comparison.added)].map((scene) => `=== ${scene.title} (${scene.slot})\n${scene.body.trim()}`).join("\n\n");
}

async function scriptProposal(book: EnvironmentBook, entry: BookEntry, branch: string, query: ProposalQuery): Promise<FoundProposal | null> {
  const host = { book: entry, branch, store: book.store, language: book.snapshot.book.language || "en" };
  let id = query.proposal;
  if (!id) {
    if (query.chapter === undefined) return null;
    const view = await loadChapterView(host, { number: query.chapter });
    const waiting = [...(view?.candidates ?? [])].filter((candidate) => candidate.state === "pending").sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at));
    id = waiting[0]?.candidate.id;
    if (!id) return null;
  }
  const compared = await compareProposal(host, id);
  if (!compared) return null;
  const engine = await scriptingEngine();
  const hashes = new Map(compared.current.map((file) => [file.path, file.hash]));
  const state = engine.scriptCandidateState(compared.candidate, hashes);
  if (!query.proposal && !WAITING_SCRIPT.has(state)) return null;
  const { candidate, comparison } = compared;
  return {
    kind: "script",
    id: candidate.id,
    ...(candidate.chapter.number !== undefined ? { chapter: candidate.chapter.number } : {}),
    unit: { level: "scripting", chapter: candidate.chapter.slug, scenes: candidate.slots },
    paths: [candidate.path, ...compared.current.map((file) => file.path)],
    texts: { current: scriptSide(comparison, "current"), draft: scriptSide(comparison, "proposed") },
    candidate,
    comparison,
    state,
    current: compared.current,
  };
}

/** The proposal a request names (see the module), or `null` when there is none of that kind. */
export async function findProposal(book: EnvironmentBook, entry: BookEntry, branch: string, query: ProposalQuery): Promise<FoundProposal | null> {
  switch (query.kind) {
    case "synopsis":
      return synopsisProposal(book, query);
    case "prose":
      return proseProposal(book, query);
    case "script":
      return scriptProposal(book, entry, branch, query);
  }
}

function short(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Where a proposal stands and what it changes, a line each, in the author's language. */
export function proposalLines(t: Translate, found: FoundProposal): string[] {
  switch (found.kind) {
    case "synopsis": {
      const words = { yes: t("environmentCopilot.compare.yes"), no: t("environmentCopilot.compare.no") };
      const differences = versionDifferences(activeVersion(found.item), draftVersion(found.item)).filter((difference) => !difference.same);
      const lines = differences.map((difference) => t("environmentCopilot.compare.field", { field: difference.key, before: short(designValueText(difference.before, words) || "—"), after: short(designValueText(difference.after, words) || "—") }));
      return [t(`environmentCopilot.compare.state.${found.item.state}`), ...(lines.length ? lines : [t("environmentCopilot.compare.identical")])];
    }
    case "prose": {
      const rows = proseRows(found.view).map((row) => t(`environmentCopilot.compare.scene.${row.kind === "pair" ? (row.identical ? "same" : "changed") : row.kind}`, { number: row.number, title: row.title || row.key }) + (row.stale ? ` (${t("environmentCopilot.compare.stale")})` : ""));
      const blocks = proseBlocks(found.view).map((block) => t(`environmentCopilot.compare.block.${block}`));
      return [t(`environmentCopilot.compare.state.${found.view.state}`), ...rows, ...blocks];
    }
    case "script": {
      const { comparison } = found;
      const rows = [
        ...comparison.pairs.map((pair) => t(`environmentCopilot.compare.scene.${pair.identical ? "same" : "changed"}`, { number: pair.proposed.number, title: pair.proposed.title || pair.proposed.slot })),
        ...comparison.added.map((scene) => t("environmentCopilot.compare.scene.added", { number: scene.number, title: scene.title || scene.slot })),
        ...comparison.removed.map((scene) => t("environmentCopilot.compare.scene.removed", { number: scene.number, title: scene.title || scene.slot })),
      ];
      return [t(`environmentCopilot.compare.state.${found.state}`), ...rows, ...(comparison.reordered ? [t("environmentCopilot.compare.reordered")] : [])];
    }
  }
}

/** Why a proposal cannot be used now, as the page of its environment says it (the keys of `environmentCopilot`), or `null` when it can. */
export function useBlocked(found: FoundProposal, disabled: (item: SynopsisDraftItem, readable: boolean) => string | null): string[] | null {
  switch (found.kind) {
    case "synopsis": {
      const reason = disabled(found.item, found.view.decisions.readable);
      return reason ? [`environmentCopilot.decide.blocked.${reason}`] : null;
    }
    case "prose": {
      const blocks = proseBlocks(found.view);
      return blocks.length ? blocks.map((block) => `environmentCopilot.compare.block.${block}`) : null;
    }
    case "script":
      switch (found.state) {
        case "pending":
        case "kept_current":
          return null;
        case "stale":
          return ["environmentCopilot.decide.blocked.stale"];
        case "applied":
          return ["environmentCopilot.decide.blocked.applied"];
        case "discarded":
          return ["environmentCopilot.decide.blocked.discarded"];
        default:
          return ["environmentCopilot.compare.block.incomplete"];
      }
  }
}

/** The Scripts of a proposal that are consolidated now: using it replaces approved versions, which the author confirms first (the page's own check). */
export async function consolidatedScripts(store: Pick<BookStore, "read">, found: Extract<FoundProposal, { kind: "script" }>): Promise<string[]> {
  const engine = await scriptingEngine();
  const ledger = await loadConsolidationLedger(store, "scripting");
  return found.candidate.scenes
    .filter((scene) => !found.candidate.applied.includes(scene.slot))
    .filter((scene) => consolidationRecord(ledger.ledger, engine.scriptingSceneRef({ ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), chapter: found.candidate.chapter.slug, slot: scene.slot }))?.status === "consolidated")
    .map((scene) => scene.slot);
}

/** The book's Constitution and constraints as the Director reads them beside two versions (the Synopsis has them in its view). */
export async function constitutionFor(store: BookStore, found: FoundProposal, language: string): Promise<{ constitution?: string; constraints?: string }> {
  if (found.kind === "synopsis") return { ...(found.view.constitution ? { constitution: found.view.constitution } : {}), ...(found.view.constraints ? { constraints: found.view.constraints } : {}) };
  try {
    const files = await Promise.all(CONSTITUTION_FILES.map(async (path) => [path, (await store.read(path))?.content ?? null] as const));
    const read = new Map(files);
    const { constitution, constraints } = constitutionOf((path) => read.get(path) ?? null, language);
    return { ...(constitution ? { constitution } : {}), ...(constraints ? { constraints } : {}) };
  } catch {
    // The Director chooses on the two versions alone when the book's Constitution cannot be read (the pages do the same).
    return {};
  }
}
