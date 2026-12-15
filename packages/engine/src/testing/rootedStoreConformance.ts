import { BookConflictError, type BookStore } from "../book/store.js";
import { rootedStore } from "../layout/rooted-store.js";

/**
 * The conformance suite of `rootedStore`, independent of any test runner: a case throws when the store does not behave. A host (the memory store, the file
 * store of the server, the browser's store) gives a factory of an empty store seeded with files by path, and registers every case in its own runner:
 *
 *     for (const testCase of rootedStoreConformanceCases(factory)) test(testCase.name, testCase.run);
 */
export interface ConformanceCase {
  name: string;
  run(): Promise<void>;
}

export interface ConformanceStore {
  store: BookStore;
  /** The files as the inner store has them now, by repository path. */
  files(): Promise<Record<string, string>>;
}

export type ConformanceFactory = (initial: Record<string, string>) => Promise<ConformanceStore> | ConformanceStore;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Conformance failure: ${message}`);
}

function sameJson(left: unknown, right: unknown, message: string): void {
  const [a, b] = [JSON.stringify(left), JSON.stringify(right)];
  check(a === b, `${message}: expected ${b}, got ${a}`);
}

async function refuses(action: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
  } catch (error) {
    check(!(error instanceof BookConflictError), `${message}: refused with a conflict instead of an unsafe-path error`);
    return;
  }
  throw new Error(`Conformance failure: ${message}: not refused`);
}

const SEED = {
  "project.md": "project\n",
  "README.md": "readme\n",
  "books/book_001/book.md": "one\n",
  "books/book_001/chapters/001/chapter.md": "chapter one\n",
  "books/book_0011/book.md": "eleven\n",
  "books/book_002/book.md": "two\n",
  "sagas/saga_001/saga.md": "saga\n",
};

export function rootedStoreConformanceCases(factory: ConformanceFactory): ConformanceCase[] {
  const root = "books/book_001";
  const open = async () => {
    const inner = await factory({ ...SEED });
    return { inner, view: rootedStore(inner.store, root) };
  };
  return [
    {
      name: "an empty root is refused: a book is a folder of the project, never the repository",
      async run() {
        const { inner } = await open();
        let thrown = false;
        try {
          rootedStore(inner.store, "");
        } catch {
          thrown = true;
        }
        check(thrown, "an empty root is refused");
      },
    },
    {
      name: "list returns only the entries under the root, relative, and not a sibling that shares the prefix",
      async run() {
        const { view } = await open();
        const paths = (await view.list()).map((entry) => entry.path).sort();
        sameJson(paths, ["book.md", "chapters/001/chapter.md"], "list");
      },
    },
    {
      name: "list keeps hashes equal to the inner store's",
      async run() {
        const { inner, view } = await open();
        const outer = (await inner.store.list()).find((entry) => entry.path === `${root}/book.md`);
        const rooted = (await view.list()).find((entry) => entry.path === "book.md");
        check(outer && rooted && outer.hash === rooted.hash, "the hash of a listed file is the inner store's");
      },
    },
    {
      name: "read maps the path and returns it relative",
      async run() {
        const { view } = await open();
        const file = await view.read("chapters/001/chapter.md");
        check(file?.path === "chapters/001/chapter.md" && file.content === "chapter one\n", "read returns the file under the root");
        check((await view.read("project.md")) === null, "a project file is not visible from the root");
        check((await view.read("book_0011/book.md")) === null, "a sibling is not visible");
      },
    },
    {
      name: "readMany exists iff the inner store has it, keeps the order, leaves out what is missing and returns relative paths",
      async run() {
        const { inner, view } = await open();
        check(Boolean(inner.store.readMany) === Boolean(view.readMany), "readMany presence follows the inner store");
        if (!view.readMany) return;
        const files = await view.readMany(["chapters/001/chapter.md", "missing.md", "book.md"]);
        sameJson(files.map((file) => file.path), ["chapters/001/chapter.md", "book.md"], "readMany paths and order");
      },
    },
    {
      name: "commit writes, replaces and deletes under the root and touches nothing else",
      async run() {
        const { inner, view } = await open();
        await view.commit([{ path: "notes/new.md", content: "new\n" }, { path: "book.md", content: "changed\n" }, { path: "chapters/001/chapter.md", content: null }], "edit");
        const files = await inner.files();
        check(files[`${root}/notes/new.md`] === "new\n", "a new file lands under the root");
        check(files[`${root}/book.md`] === "changed\n", "a file is replaced under the root");
        check(!(`${root}/chapters/001/chapter.md` in files), "a file is deleted under the root");
        check(files["project.md"] === "project\n" && files["books/book_002/book.md"] === "two\n" && files["books/book_0011/book.md"] === "eleven\n", "no other file changed");
      },
    },
    {
      name: "commit is atomic across files: a conflict on one file applies none",
      async run() {
        const { inner, view } = await open();
        const stale = "0".repeat(64);
        let failure: unknown;
        try {
          await view.commit([{ path: "a.md", content: "a\n" }, { path: "book.md", content: "x\n", expectedHash: stale }], "atomic");
        } catch (error) {
          failure = error;
        }
        check(failure instanceof BookConflictError || (failure as { name?: string } | undefined)?.name === "BookConflictError", "a stale expectedHash is a BookConflictError");
        const files = await inner.files();
        check(!(`${root}/a.md` in files) && files[`${root}/book.md`] === "one\n", "nothing was applied");
        const path = (failure as BookConflictError).path;
        check(path === undefined || path === "book.md", `the conflict names the relative path, not «${path}»`);
      },
    },
    {
      name: "compare-and-swap: the right hash passes, null requires the file to be absent",
      async run() {
        const { view } = await open();
        const current = await view.read("book.md");
        check(current, "the file exists");
        await view.commit([{ path: "book.md", content: "two\n", expectedHash: current.hash }], "cas");
        await view.commit([{ path: "fresh.md", content: "fresh\n", expectedHash: null }], "create");
        let failure: unknown;
        try {
          await view.commit([{ path: "fresh.md", content: "again\n", expectedHash: null }], "create again");
        } catch (error) {
          failure = error;
        }
        check(failure !== undefined, "expectedHash null on an existing file is a conflict");
      },
    },
    {
      name: "paths that escape the root are refused before anything is touched",
      async run() {
        const { inner, view } = await open();
        const bad = ["../book_002/book.md", "../../project.md", "/project.md", "chapters/../../book_002/book.md", "C:/x.md", "a\\b.md", ".git/config", "", "a//b.md", "./book.md"];
        for (const path of bad) {
          await refuses(() => view.read(path), `read(${JSON.stringify(path)})`);
          await refuses(() => view.commit([{ path, content: "x" }], "escape"), `commit(${JSON.stringify(path)})`);
          if (view.readMany) await refuses(() => view.readMany!([path]), `readMany(${JSON.stringify(path)})`);
        }
        await refuses(() => view.commit([{ path: "ok.md", content: "ok" }, { path: "../x.md", content: "x" }], "mixed"), "a commit with one bad path");
        const files = await inner.files();
        check(!(`${root}/ok.md` in files), "a refused commit wrote nothing");
        sameJson(Object.keys(files).sort(), Object.keys(SEED).sort(), "the inner store is unchanged");
      },
    },
    {
      name: "a root that is not a safe relative folder is refused at construction",
      async run() {
        const { inner } = await open();
        for (const bad of ["..", "../books", "/books", "books/", "books//book_001", "a\\b", ".git", "books/../x"]) {
          let thrown = false;
          try {
            rootedStore(inner.store, bad);
          } catch {
            thrown = true;
          }
          check(thrown, `the root ${JSON.stringify(bad)} is refused`);
        }
      },
    },
    {
      name: "a view of a root that has no files lists nothing",
      async run() {
        const { inner } = await open();
        sameJson(await rootedStore(inner.store, "books/book_003").list(), [], "an empty folder");
      },
    },
    {
      name: "two views of one store are isolated",
      async run() {
        const { inner } = await open();
        const other = rootedStore(inner.store, "books/book_002");
        await other.commit([{ path: "book.md", content: "two edited\n" }], "other");
        const files = await inner.files();
        check(files["books/book_002/book.md"] === "two edited\n" && files[`${root}/book.md`] === "one\n", "a write through one view does not reach the other");
      },
    },
  ];
}
