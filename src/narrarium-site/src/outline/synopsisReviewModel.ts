import {
  DESIGN_HISTORY_DIR,
  compareOutlineVersion,
  designRestore,
  designSnapshotChange,
  outlineChoiceChange,
  outlineChoiceChanges,
  outlineChoiceFolder,
  outlineChoiceFor,
  outlineChoiceState,
  readDesignSnapshot,
  readOutlineChoice,
  type BookFileChange,
  type DesignSnapshot,
  type OutlineChapterDifference,
  type OutlineChoice,
  type OutlineChoiceKind,
  type OutlineComparison,
} from "narrarium-engine";
import type { OutlineSource } from "@/outline/outlineSource";

/**
 * The Synopsis before and after a run of the design, in the Studio (#131): the versions to compare with, the comparison the engine makes (`compareOutlineVersion`), the
 * author's choices read from their files (`outline-review/`), and what each action writes. The rules are the engine's; this module only reads the book through the
 * source of the page and gathers what the section shows.
 */

export interface VersionView {
  path: string;
  snapshot: DesignSnapshot;
}

/** A choice as its file has it, with the hash a change of the file expects. */
export interface ChoiceFile {
  choice: OutlineChoice;
  hash: string;
}

/** Where a chapter that differs stands for the author. */
export type RowState = "undecided" | "old" | "new" | "prompt" | "stale";

export interface ReviewRow {
  difference: OutlineChapterDifference;
  file?: ChoiceFile;
  state: RowState;
}

export interface ReviewView {
  rows: ReviewRow[];
  /** The chapters an applied choice gave back as they were: they no longer differ. */
  restored: number[];
  files: OutlineComparison["files"];
  counts: { changed: number; added: number; removed: number; decided: number };
}

/** The versions of the Synopsis and the Bible the book keeps, the newest first. */
export async function readVersions(source: OutlineSource): Promise<VersionView[]> {
  if (!source.readFolder) return [];
  const files = await source.readFolder(`${DESIGN_HISTORY_DIR}/`);
  return files
    .map((file) => ({ path: file.path, snapshot: readDesignSnapshot(file.content) }))
    .filter((version): version is VersionView => version.snapshot !== null)
    .sort((left, right) => right.snapshot.at.localeCompare(left.snapshot.at));
}

/** The version a comparison starts from: the one kept when the last run of the design began. `null`: no run kept one. */
export function defaultVersion(versions: readonly VersionView[]): VersionView | null {
  return versions.find((version) => version.snapshot.reason === "run") ?? null;
}

/** The Synopsis and the Bible as they are now, with the hash of each file. */
export async function currentFiles(source: OutlineSource) {
  const [outline, bible] = await Promise.all([source.files(), source.readFolder ? source.readFolder("bible/") : Promise.resolve([])]);
  return [...outline, ...bible];
}

/** The author's choices against a version, by chapter. */
export async function readChoices(source: OutlineSource, versionPath: string): Promise<Map<number, ChoiceFile>> {
  const choices = new Map<number, ChoiceFile>();
  if (!source.readFolder) return choices;
  for (const file of await source.readFolder(outlineChoiceFolder(versionPath))) {
    const choice = readOutlineChoice(file.content);
    if (choice && choice.version === versionPath) choices.set(choice.chapter, { choice, hash: file.hash });
  }
  return choices;
}

/** What the section shows: every chapter that differs with where it stands, the chapters given back, the other files, the counts. */
export function reviewView(comparison: OutlineComparison, choices: ReadonlyMap<number, ChoiceFile>): ReviewView {
  const rows = comparison.chapters.map((difference): ReviewRow => {
    const file = choices.get(difference.number);
    const held = outlineChoiceState(difference, file?.choice);
    return { difference, ...(file ? { file } : {}), state: held === "chosen" ? file!.choice.choice : held };
  });
  const differing = new Set(comparison.chapters.map((difference) => difference.number));
  const restored = [...choices.values()].filter((file) => file.choice.choice === "old" && file.choice.applied && !differing.has(file.choice.chapter)).map((file) => file.choice.chapter).sort((left, right) => left - right);
  const count = (kind: OutlineChapterDifference["kind"]) => comparison.chapters.filter((difference) => difference.kind === kind).length;
  return {
    rows,
    restored,
    files: comparison.files,
    counts: { changed: count("changed"), added: count("added"), removed: count("removed"), decided: rows.filter((row) => row.state !== "undecided" && row.state !== "stale").length },
  };
}

/** Compare a version with the book as it is, and read the choices made against it. */
export async function loadReview(source: OutlineSource, version: VersionView) {
  const [files, choices] = await Promise.all([currentFiles(source), readChoices(source, version.path)]);
  const comparison = await compareOutlineVersion(version.snapshot, files);
  return { files, comparison, view: reviewView(comparison, choices), choices };
}

/** The change that records the author's choice for one chapter (the prompt written before is kept). */
export function choiceChange(version: VersionView, row: ReviewRow, kind: OutlineChoiceKind, now: Date): BookFileChange {
  return outlineChoiceChange(outlineChoiceFor(version.path, row.difference, kind, now.toISOString(), row.file?.choice.prompt ?? ""), row.file ?? null);
}

/** «Keep everything new»: every chapter that is not decided (or whose choice no longer holds) keeps the version the run made. Nothing of the Synopsis changes. */
export function keepAllChanges(version: VersionView, rows: readonly ReviewRow[], now: Date): BookFileChange[] {
  return rows.filter((row) => row.state === "undecided" || row.state === "stale").map((row) => choiceChange(version, row, "new", now));
}

/**
 * «Apply my choices»: the chapters the author wants as they were get their entry of the version back, the choices carried out say so, and the files as they are now are kept
 * first as a version (`restore`), in the same commit. `null` when no choice asks for anything.
 */
export function applyChoicesChanges(version: VersionView, comparison: OutlineComparison, choices: ReadonlyMap<number, ChoiceFile>, files: ReadonlyArray<{ path: string; content: string }>, now: Date): { changes: BookFileChange[]; restored: number[] } | null {
  const byChapter = new Map([...choices].map(([chapter, file]) => [chapter, file.choice]));
  const { changes, restored } = outlineChoiceChanges(version.snapshot, comparison, byChapter);
  if (!restored.length) return null;
  const at = now.toISOString();
  const kept = designSnapshotChange(files, { at, reason: "restore" });
  const done = restored.map((chapter) => {
    const file = choices.get(chapter)!;
    return outlineChoiceChange({ ...file.choice, applied: at }, file);
  });
  return { changes: [...(kept ? [kept] : []), ...changes, ...done], restored };
}

/** «Throw it all away»: the Synopsis and the Bible go back to the version, after the files as they are now are kept as a version of their own. `null` when nothing differs. */
export function throwAllChanges(version: VersionView, files: ReadonlyArray<{ path: string; content: string; hash?: string }>, now: Date): { changes: BookFileChange[]; count: number } | null {
  const { changes } = designRestore(version.snapshot, files);
  if (!changes.length) return null;
  const kept = designSnapshotChange(files, { at: now.toISOString(), reason: "restore" });
  return { changes: [...(kept ? [kept] : []), ...changes], count: changes.length };
}
