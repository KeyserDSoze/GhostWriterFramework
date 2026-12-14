import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The repository layouts the specs seed. Layout 1 is today's: the repository root is the book. Layout 2 is a project: `project.md` at the root and the same
// book under `books/book_001/`, its library entry carrying `root`. A spec that seeds a book through `seed(…)` (or `mockNetwork`/`seed` of repository-copy.ts) gets
// layout 1 unless it asks for 2 with `{ layout: 2 }` or the run sets `LAYOUT=2` (the Playwright project `layout2`, `scripts/e2e-shards.mjs layout2`).
// Layout 2 is made by the engine's own planner (`planLayoutMigration` + `applyLayoutPlanToFiles`, the same one the migration uses), so the content is the SAME book.

export type SeedLayout = 1 | 2;

/** The folder of the book in a layout-2 project. */
export const LAYOUT2_ROOT = "books/book_001";

const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;
const engine = (path: string) => nativeImport(pathToFileURL(resolve(__dirname, "../../packages/engine/dist", path)).href);

/** The layout of a run: `LAYOUT=2` (or `NARRARIUM_E2E_LAYOUT=2`) for layout 2, anything else layout 1. */
export function defaultLayout(env: Record<string, string | undefined> = process.env): SeedLayout {
  return (env.NARRARIUM_E2E_LAYOUT ?? env.LAYOUT) === "2" ? 2 : 1;
}

export const resolveLayout = (layout?: SeedLayout): SeedLayout => layout ?? defaultLayout();

/** The root a book of a layout has (`""` for layout 1). */
export const rootOfLayout = (layout: SeedLayout): string => (layout === 2 ? LAYOUT2_ROOT : "");

/** A book-relative path as the repository holds it. */
export const repositoryPath = (layout: SeedLayout, path: string): string => (layout === 2 ? `${LAYOUT2_ROOT}/${path}` : path);

export interface LaidOutBook {
  layout: SeedLayout;
  /** The repository's files: the input itself for layout 1. */
  files: Record<string, string>;
  /** `""` or `books/book_001`. */
  root: string;
  /** The uid the book got in layout 2. */
  bookUid?: string;
}

/** The files of a layout-1 book, laid out as `layout` says (a pure move plus `project.md` and the uid of `book.md`). */
export async function layoutFiles(files: Record<string, string>, layout: SeedLayout): Promise<LaidOutBook> {
  if (layout === 1) return { layout, files, root: "" };
  const { planLayoutMigration, applyLayoutPlanToFiles } = await engine("index.js");
  const { fixedUids, FIXTURE_NOW } = await engine("testing/index.js");
  const plan = planLayoutMigration({ paths: Object.keys(files), read: (path: string) => files[path] ?? null, now: FIXTURE_NOW, newUid: fixedUids() });
  if (plan.status !== "migrate") throw new Error(`The seeded book cannot be laid out as a project (${plan.status}): ${JSON.stringify(plan.refusals ?? [])}`);
  return { layout, files: applyLayoutPlanToFiles(files, plan), root: plan.entity.root, bookUid: plan.entity.uid };
}

/** The library entries of settings with the root (and uid) of the laid-out books; for layout 1 the settings as they are. */
export function settingsWithRoots<T extends { books?: unknown }>(settings: T, laid: ReadonlyMap<string, LaidOutBook>): T {
  const books = (settings.books as Array<Record<string, unknown>> | undefined) ?? [];
  return { ...settings, books: books.map((entry) => {
    const book = laid.get(entry.id as string);
    return book && book.layout === 2 ? { ...entry, root: book.root, ...(book.bookUid ? { bookUid: book.bookUid } : {}) } : entry;
  }) };
}
