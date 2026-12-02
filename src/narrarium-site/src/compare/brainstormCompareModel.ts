import {
  IDEAS_JOURNAL_FILE,
  brainstormAdoptions,
  brainstormingVersionLevel,
  listBrainstormCandidates,
  loadPendingVersionOperations,
  loadVersionComparisons,
  parseMarkdown,
  sameVersionRef,
  versionRefKey,
  type BookStore,
  type BrainstormCandidate,
  type EditorialRunState,
  type PendingVersionOperation,
  type ProposalPayload,
  type VersionComparisonRecord,
  type VersionProvenance,
  type VersionRef,
} from "narrarium-engine";

/**
 * The alternatives of a Brainstorming run as the universal comparison shows them (B28): the versions the run made (one a round, read through the engine's
 * Brainstorming level, so exactly what its agents read), the proposals made from them here (a merge, a regeneration: `editorial/candidates/brainstorm/`,
 * with where they come from), which ones the author adopted into the memory, what the readers and the Director said of two of them, and the operations
 * that stopped half-way. Read only: every decision goes through the engine.
 */

export type BrainstormUnit = { level: "brainstorming"; run: string };

/** One alternative of the run. */
export interface BrainstormAlternative {
  /** `run:<run>/<id>` or `candidate:<id>`: the key of its version. */
  key: string;
  ref: VersionRef;
  kind: "run" | "candidate";
  /** The round that made it (a version of the run). */
  round?: number;
  /** The version the run proposes as its result. */
  proposed: boolean;
  origin: "run" | "merge" | "regenerate";
  /** A proposal made here: proposed, superseded (made again), discarded (set aside) or adopted. */
  status?: BrainstormCandidate["status"];
  title: string;
  summary: string;
  proposals: ProposalPayload["proposals"];
  provenance: VersionProvenance | null;
  createdAt: string;
  /** When the author adopted it into the memory, and the ideas it made. */
  adopted: { at: string; ideas: string[] } | null;
}

export interface BrainstormCompareView {
  unit: BrainstormUnit;
  /** The language of the book (the memory's reasons and the agents' words are in it). */
  language: string;
  alternatives: BrainstormAlternative[];
  comparisons: VersionComparisonRecord[];
  pending: PendingVersionOperation[];
  /** What could not be read (a version of the run that is missing, a file that is not one). */
  problems: string[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function payloadOf(data: Record<string, unknown> | undefined): Pick<BrainstormAlternative, "title" | "summary" | "proposals"> {
  const proposals = Array.isArray(data?.proposals) ? (data!.proposals as ProposalPayload["proposals"]).filter((entry) => entry && typeof entry.change === "string") : [];
  return { title: typeof data?.title === "string" ? data.title : "", summary: typeof data?.summary === "string" ? data.summary : "", proposals };
}

/** Reads the alternatives of a Brainstorming run and what was done with them (see the module). */
export async function loadBrainstormCompare(store: BookStore, state: EditorialRunState, now: Date): Promise<BrainstormCompareView> {
  const run = state.config.runId;
  const unit: BrainstormUnit = { level: "brainstorming", run };
  const problems: string[] = [];
  const candidates = Array.isArray(state.candidates) ? state.candidates : [];
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith("editorial/candidates/brainstorm/") && path.endsWith(".md"));
  const [files, journal, book, comparisons, pending] = await Promise.all([
    store.readMany ? store.readMany(paths) : Promise.all(paths.map((path) => store.read(path))).then((all) => all.filter((file): file is NonNullable<typeof file> => Boolean(file))),
    store.read(IDEAS_JOURNAL_FILE),
    store.read("book.md"),
    loadVersionComparisons(store, { unit }).catch((error: unknown) => {
      problems.push(messageOf(error));
      return [] as VersionComparisonRecord[];
    }),
    loadPendingVersionOperations(store, { now, unit }),
  ]);
  const adoptions = brainstormAdoptions(journal?.content ?? null, run);
  const language = String(parseMarkdown(book?.content ?? "").frontmatter.language ?? "").trim() || "en";
  const alternatives: BrainstormAlternative[] = [];
  for (const candidate of candidates) {
    const ref: VersionRef = { kind: "run", run, candidate: candidate.id };
    try {
      const loaded = await brainstormingVersionLevel.load(store, unit, ref);
      const key = versionRefKey(ref);
      alternatives.push({ key, ref, kind: "run", round: candidate.round, proposed: state.proposed === candidate.id, origin: "run", ...payloadOf(loaded.parts[0]?.data), provenance: null, createdAt: "", adopted: adoptions[key] ?? null });
    } catch (error) {
      // The active version a run starts from is no proposal of ideas: it is not an alternative. Anything else is said.
      if (candidate.origin !== "base") problems.push(`${candidate.id}: ${messageOf(error)}`);
    }
  }
  for (const candidate of listBrainstormCandidates(files, run)) {
    const ref: VersionRef = { kind: "candidate", id: candidate.id };
    const key = versionRefKey(ref);
    alternatives.push({ key, ref, kind: "candidate", proposed: false, origin: candidate.origin, status: candidate.status, title: candidate.payload.title, summary: candidate.payload.summary, proposals: candidate.payload.proposals, provenance: candidate.provenance, createdAt: candidate.created_at, adopted: adoptions[key] ?? null });
  }
  return { unit, language, alternatives, comparisons, pending, problems };
}

/** The two versions shown first: the first alternative of the run (A) and the newest one (B). */
export function defaultPair(view: Pick<BrainstormCompareView, "alternatives">): { a: string | null; b: string | null } {
  const all = view.alternatives;
  if (!all.length) return { a: null, b: null };
  const a = all[0];
  const b = [...all].reverse().find((entry) => entry.key !== a.key && entry.status !== "discarded") ?? all.find((entry) => entry.key !== a.key) ?? null;
  return { a: a.key, b: b?.key ?? null };
}

/** The latest comparison of A and B (in that order: its A and B are the ones shown) by a judge. */
export function latestComparison(view: Pick<BrainstormCompareView, "comparisons">, a: VersionRef, b: VersionRef, judge: "readers" | "director"): VersionComparisonRecord | null {
  return view.comparisons.find((record) => record.judge === judge && sameVersionRef(record.a.ref, a) && sameVersionRef(record.b.ref, b)) ?? null;
}
