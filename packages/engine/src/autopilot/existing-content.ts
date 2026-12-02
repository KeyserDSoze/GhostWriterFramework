import type { ParsedOutline } from "../book/outline.js";
import type { BookSnapshot } from "../book/snapshot.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import type { EditorialApplyPolicy } from "../editorial/types.js";
import { isItalian } from "../util/text.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { loadBookSnapshot } from "../book/snapshot.js";
import { prepareEditorialRun } from "../editorial/driver.js";
import { loadOutline } from "../editorial/material.js";
import { estimateEditorialCalls, type EditorialCallEstimate } from "../editorial/estimate.js";
import type { EditorialSettingsLayer } from "../editorial/config.js";
import type { EditorialRunState } from "../editorial/types.js";

/**
 * What the autopilot does with what already exists (the description and the Synopsis; the prose), set by the author before a run and separate
 * for the two, with overrides by chapter. It never concerns what is missing (the autopilot makes it as it always did): only whether what exists is
 * kept, or worked on again as alternatives in drafts — the active version is never overwritten unless the author authorised it.
 *
 * - `keep`: what exists stays; only what is missing is made. No writer is called for what exists.
 * - `draft`: an alternative is made in drafts; the author chooses later (the safe default for a revision).
 * - `draft-director`: an alternative in drafts; the author may ask the Director to choose, with one click, after the run.
 * - `delegate`: once the alternative is made, the Director compares it with the active version and chooses, within the mandate (locks, frozen
 *   chapters, budget); the choice is applied only when it is valid.
 * - `replace`: the author authorised the final valid candidate to replace the active version without a comparison; the original is archived and
 *   recoverable; an invalid candidate never replaces anything.
 */

export type ExistingContentPolicy = "keep" | "draft" | "draft-director" | "delegate" | "replace";
export const EXISTING_CONTENT_POLICIES: readonly ExistingContentPolicy[] = ["keep", "draft", "draft-director", "delegate", "replace"];

export interface ExistingContentOptions {
  synopsis: ExistingContentPolicy;
  prose: ExistingContentPolicy;
  /** The Scripts of the scenes (the selective autopilot's Scripting phase); absent: `draft`, alternatives the author chooses. */
  script?: ExistingContentPolicy;
  /** Overrides by chapter number. */
  chapters?: Record<number, { synopsis?: ExistingContentPolicy; prose?: ExistingContentPolicy; script?: ExistingContentPolicy }>;
}

export const DEFAULT_EXISTING_CONTENT: ExistingContentOptions = Object.freeze({ synopsis: "draft", prose: "draft" }) as ExistingContentOptions;

function policyOf(value: unknown): ExistingContentPolicy | undefined {
  return typeof value === "string" && (EXISTING_CONTENT_POLICIES as readonly string[]).includes(value) ? (value as ExistingContentPolicy) : undefined;
}

/** The policies as the engine reads them: a value it does not know is left out (the default, or what was there, stays). */
export function normalizeExistingContentPolicy(value: unknown, base: ExistingContentOptions = DEFAULT_EXISTING_CONTENT): ExistingContentOptions {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const chapters: Record<number, { synopsis?: ExistingContentPolicy; prose?: ExistingContentPolicy; script?: ExistingContentPolicy }> = {};
  const raw = source.chapters && typeof source.chapters === "object" && !Array.isArray(source.chapters) ? (source.chapters as Record<string, unknown>) : base.chapters ?? {};
  for (const [key, entry] of Object.entries(raw)) {
    const number = Number(key);
    if (!Number.isSafeInteger(number) || number < 1 || !entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const synopsis = policyOf(record.synopsis);
    const prose = policyOf(record.prose);
    const script = policyOf(record.script);
    if (synopsis || prose || script) chapters[number] = { ...(synopsis ? { synopsis } : {}), ...(prose ? { prose } : {}), ...(script ? { script } : {}) };
  }
  const script = policyOf(source.script) ?? base.script;
  return {
    synopsis: policyOf(source.synopsis) ?? base.synopsis,
    prose: policyOf(source.prose) ?? base.prose,
    ...(script ? { script } : {}),
    ...(Object.keys(chapters).length ? { chapters } : {}),
  };
}

/** What happens to the result of the run a policy makes. */
export function existingApplyPolicy(policy: ExistingContentPolicy): EditorialApplyPolicy {
  switch (policy) {
    case "keep":
      return "never";
    case "draft":
    case "draft-director":
      return "ask";
    case "delegate":
      return "delegate";
    case "replace":
      return "replace";
  }
}

export interface ExistingContentInput {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  policy: ExistingContentOptions;
  /** What the author asks to work on: the Synopsis (every existing entry), and the written chapters by number. */
  targets: { synopsis?: boolean; prose?: readonly number[] };
  language: string;
  /** Rounds and participants every run of the plan gets (the author's choice in the form). */
  request?: Pick<EditorialRunRequest, "rounds" | "participants" | "targets" | "limits" | "research">;
}

export interface ExistingContentPlan {
  runs: EditorialRunRequest[];
  /** The chapters no policy may touch, and why (a frozen chapter: the author decides, through the frozen chapters). */
  held: Array<{ chapter: number; reason: "frozen" }>;
}

/**
 * What a change of the entry of written chapters leaves behind (A13): their prose stays as it is, and adopting a changed entry leaves the chapter's
 * prose to rewrite, in the drafts, never overwritten. Said in the objective of a run that works on the Synopsis of a book whose chapters are written.
 */
export function writtenChaptersImpact(written: readonly number[], language: string): string {
  if (!written.length) return "";
  const list = [...written].sort((left, right) => left - right).join(", ");
  const many = written.length > 1;
  return isItalian(language)
    ? `${many ? `I capitoli ${list} sono già scritti: le modifiche alle loro voci restano alternative` : `Il capitolo ${list} è già scritto: le modifiche alla sua voce restano alternative`} nelle bozze accanto alla Sinossi attiva, e adottarne una lascia da riscrivere la prosa di quel capitolo (nelle bozze, mai sovrascritta).`
    : `${many ? `Chapters ${list} are already written: changes to their entries stay alternatives` : `Chapter ${list} is already written: changes to its entry stay alternatives`} in the drafts beside the active Synopsis, and adopting one leaves that chapter's prose to rewrite (in the drafts, never overwritten).`;
}

/**
 * The editorial runs the policies make for what exists: a `chapter-design` run (mode refine) for each existing entry of the Synopsis asked, a
 * `chapter-writing` run (mode rewrite) for each written chapter asked, each with the apply policy of its own (book or chapter) policy. `keep` makes
 * none. A frozen chapter is never revised by a policy: it is held, and said. The run of the entry of a chapter that is written says that a change
 * of it leaves the prose to rewrite (`writtenChaptersImpact`).
 */
export function existingContentPlan(input: ExistingContentInput): ExistingContentPlan {
  const italian = isItalian(input.language);
  const runs: EditorialRunRequest[] = [];
  const held: ExistingContentPlan["held"] = [];
  const of = (chapter: number, kind: "synopsis" | "prose") => input.policy.chapters?.[chapter]?.[kind] ?? input.policy[kind];
  const written = new Set(input.snapshot.chapters.filter((chapter) => chapter.paragraphs.length > 0).map((chapter) => chapter.number));
  if (input.targets.synopsis) {
    for (const entry of input.outline.chapters) {
      if (!entry.title.trim() && !entry.body.trim()) continue;
      const policy = of(entry.number, "synopsis");
      if (policy === "keep") continue;
      runs.push({
        ...input.request,
        preset: "chapter-design",
        mode: "refine",
        scope: { kind: "chapter", ref: `chapter:${entry.number}`, chapter: entry.number, label: italian ? `Il progetto del capitolo ${entry.number}` : `The design of chapter ${entry.number}` },
        objective: [
          italian ? "Una versione alternativa del capitolo nella Sinossi: la voce attiva resta com'è finché non si sceglie." : "An alternative version of the chapter in the Synopsis: the active entry stays as it is until a choice is made.",
          written.has(entry.number) ? writtenChaptersImpact([entry.number], input.language) : "",
        ].filter(Boolean).join(" "),
        apply: existingApplyPolicy(policy),
        language: input.language,
      });
    }
  }
  for (const number of [...new Set(input.targets.prose ?? [])].sort((left, right) => left - right)) {
    const chapter = input.snapshot.chapters.find((entry) => entry.number === number);
    if (!chapter || !chapter.paragraphs.length) continue;
    const policy = of(number, "prose");
    if (policy === "keep") continue;
    if (chapter.frozen) {
      held.push({ chapter: number, reason: "frozen" });
      continue;
    }
    runs.push({
      ...input.request,
      preset: "chapter-writing",
      mode: "rewrite",
      scope: { kind: "chapter", ref: chapter.uid ? `chapter:${chapter.uid}` : `chapter:${number}`, chapter: number, label: italian ? `La prosa del capitolo ${number}: ${chapter.title}` : `The prose of chapter ${number}: ${chapter.title}` },
      objective: italian ? "Una versione alternativa della prosa del capitolo, nelle bozze: il testo finale resta com'è finché non si sceglie." : "An alternative version of the chapter's prose, in the drafts: the final text stays as it is until a choice is made.",
      apply: existingApplyPolicy(policy),
      language: input.language,
    });
  }
  return { runs, held };
}

/** The runs only (see `existingContentPlan`). */
export function existingContentRuns(input: ExistingContentInput): EditorialRunRequest[] {
  return existingContentPlan(input).runs;
}

/** A run of the plan, prepared: its id, what it asks and the calls it may make. */
export interface PreparedExistingContentRun {
  runId: string;
  request: EditorialRunRequest;
  estimate: EditorialCallEstimate;
}

/** The plan for what exists, prepared to be committed at once (the runs' files) and started by the autopilot as one campaign. */
export interface PreparedExistingContent {
  plan: ExistingContentPlan;
  runs: PreparedExistingContentRun[];
  /** The files of every run, to commit in one commit. */
  changes: BookFileChange[];
  /** The calls of the whole plan (the sum of its runs). */
  estimate: { min: number; max: number };
  /** A run of the plan applies its result without the author's choice (delegate or replace): the host asks the author to confirm it first. */
  invasive: boolean;
  /** What is wrong with a request of the plan: nothing must be committed while there is any. */
  problems: string[];
}

/**
 * The plan of the policies for what exists, prepared (§10.1): the runs made (`existingContentPlan`), each checked by the engine and estimated, their
 * files ready to be committed in one commit, the frozen chapters held, and whether the plan applies anything without the author's choice. It writes
 * nothing: the host shows it, asks the author to confirm an invasive plan, commits `changes` and starts the autopilot with the runs.
 */
export async function prepareExistingContentRuns(store: BookStore, input: Omit<ExistingContentInput, "snapshot" | "outline">, options: { now: Date; createdBy: EditorialRunState["config"]["createdBy"]; layers?: readonly EditorialSettingsLayer[] }): Promise<PreparedExistingContent> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const plan = existingContentPlan({ ...input, snapshot, outline });
  const runs: PreparedExistingContentRun[] = [];
  const changes: BookFileChange[] = [];
  const problems: string[] = [];
  for (const request of plan.runs) {
    const prepared = await prepareEditorialRun(store, options.now, request, { createdBy: options.createdBy, ...(options.layers ? { layers: options.layers } : {}) });
    if (!prepared.state) {
      problems.push(...prepared.problems.map((problem) => `${request.scope.label}: ${problem}`));
      continue;
    }
    runs.push({ runId: prepared.state.config.runId, request, estimate: estimateEditorialCalls(prepared.state.config) });
    changes.push(...prepared.changes);
  }
  return {
    plan,
    runs,
    changes,
    estimate: runs.reduce((sum, run) => ({ min: sum.min + run.estimate.min, max: sum.max + run.estimate.max }), { min: 0, max: 0 }),
    invasive: runs.some((run) => run.request.apply === "delegate" || run.request.apply === "replace"),
    problems,
  };
}
