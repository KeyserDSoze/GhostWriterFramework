import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addBookToProject, newProjectManifest, serializeProjectManifest, SERVER_FEATURE_LAYOUT_2, serverSupportsLayout2 } from "narrarium-engine";
import * as testing from "../dist/testing.mjs";
import { withServer } from "./helpers.mjs";
import { finished, seedBookFilesWithChapters } from "./fake-provider.mjs";
import { fakeAi, startOf } from "./hold.mjs";

// Layout schema 2 on the personal server: one repository that holds several books under roots (`project.md`, `books/book_001/…`). The books of a repository share one working copy,
// commit only their own root, and take turns on one mutex, so that no commit is lost; a schema-1 book is unchanged; a layout the server does not know is refused. The remote is a bare
// repository on this machine.

const { GitRepository } = testing;
const remove = (...directories) => Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
const temporary = (prefix) => mkdtemp(path.join(os.tmpdir(), prefix));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-C", cwd, ...args], { encoding: "utf8" }).trim();
const GITHUB = { kind: "github", owner: "me", repo: "project", branch: "main" };
const TOKEN = "ghp_projectLayoutTestToken0123456789";
const exists = (file) => stat(file).then(() => true, () => false);
const ONE = "books/book_001";
const TWO = "books/book_002";
const UIDS = ["bk-aaaaaaaaaaaa", "bk-bbbbbbbbbbbb"];

/** `project.md` of a project that holds `books` books, as the engine writes it (`schemaVersion` replaces the schema it says). */
function projectFile({ books = 2, schemaVersion } = {}) {
  let manifest = newProjectManifest({ title: "Names", language: "en" });
  for (let index = 0; index < books; index += 1) manifest = addBookToProject(manifest, { title: `Book ${index + 1}`, uid: UIDS[index] }, new Date("2026-12-14T10:00:00Z")).manifest;
  const text = serializeProjectManifest(manifest);
  return schemaVersion ? text.replace(/schema_version: \d+/, `schema_version: ${schemaVersion}`) : text;
}

/** A bare repository with one commit on `main` that holds the files, standing in for GitHub, and a clone where "the author" works. */
async function seedOrigin(files) {
  const origin = await temporary("narrarium-origin-");
  const seed = await temporary("narrarium-seed-");
  execFileSync("git", ["init", "--quiet", "--bare", origin]);
  execFileSync("git", ["init", "--quiet", "-b", "main", seed]);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(seed, file)), { recursive: true });
    await writeFile(path.join(seed, file), content);
  }
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "seed");
  git(seed, "push", "--quiet", origin, "main");
  return { origin, seed };
}

const prefixed = (root, files) => Object.fromEntries(Object.entries(files).map(([file, content]) => [`${root}/${file}`, content]));
const projectFiles = ({ books = 2, ...options } = {}) => ({
  "project.md": projectFile({ books, ...options }),
  "README.md": "# Names\n",
  ...prefixed(ONE, seedBookFilesWithChapters(1)),
  ...(books > 1 ? prefixed(TWO, seedBookFilesWithChapters(1)) : {}),
});

/** A remote that holds the files, and a server that clones it; everything is cleaned up whatever happens. */
async function scenario(files, run, extra = {}) {
  const seeded = await seedOrigin(files);
  try {
    await withServer(async (server, client, dataDir) => {
      await run({ server, client, dataDir, seeded, folder: (id) => server.data.bookDirectory(id) });
    }, { githubRemoteUrl: () => seeded.origin, autopilot: { retryDelayMs: 0 }, ...extra });
  } finally {
    await remove(seeded.origin, seeded.seed);
  }
}

const registerBoth = async (client) => {
  const first = await client.registerBook("one", { title: "One", storage: GITHUB, githubToken: TOKEN, root: ONE });
  const second = await client.registerBook("two", { title: "Two", storage: GITHUB, githubToken: TOKEN, projectId: "one", bookUid: UIDS[1] });
  return { first, second };
};

const refusal = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the request was not refused");
};

const paths = async (client, bookId) => (await client.manifest(bookId)).files.map((entry) => entry.path);

test("WP4: the server announces layout 2, whatever git is", async () => {
  await withServer(async (server) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.ok(info.features.includes(SERVER_FEATURE_LAYOUT_2));
    assert.equal(serverSupportsLayout2(info), true);
  });
});

test("WP4: two books of one project share one working copy, each in its own root", async () => {
  await scenario(projectFiles(), async ({ client, server, folder }) => {
    const { first, second } = await registerBoth(client);
    assert.equal(first.root, ONE);
    assert.equal(first.bookUid, UIDS[0], "the uid is read from project.md: the manifest is the truth, the root a cache of it");
    assert.equal(second.root, TWO, "a book registered with its uid is found in the manifest");
    assert.equal(second.projectId, "one");
    assert.equal(await exists(server.data.bookDirectory("two")), false, "the second book has no working copy of its own");
    assert.equal(await exists(path.join(folder("one"), TWO, "book.md")), true, "it works in the first book's");
    const runtimes = Object.fromEntries(server.books.all().map((runtime) => [runtime.book.bookId, runtime]));
    assert.equal(runtimes.one.checkout, runtimes.two.checkout);
    assert.equal(runtimes.one.store.root, path.join(folder("one"), ...ONE.split("/")));
    assert.equal(runtimes.two.store.root, path.join(folder("one"), ...TWO.split("/")));
    // Each book lists and reads its own files, relative to its root, and nothing else.
    const own = await paths(client, "one");
    assert.ok(own.includes("book.md"));
    assert.ok(own.every((file) => !file.startsWith("books/") && file !== "project.md" && file !== "README.md"), "the project's files and the other book's are out of reach");
    assert.deepEqual(await client.readFiles("one", ["../book_002/book.md", "../../project.md"]).catch(() => []), []);
    const books = JSON.parse(await readFile(path.join(server.data.root, "books.json"), "utf8")).books;
    assert.equal(books.find((book) => book.bookId === "two").projectId, "one");
    assert.equal(books.find((book) => book.bookId === "two").root, TWO);
    assert.equal(books.find((book) => book.bookId === "one").projectId, undefined, "the owner of the working copy says nothing of it");
    assert.equal((await client.listBooks()).length, 2);
  });
});

test("WP4: a commit of a book touches only its root, and the two books' commits do not mix", async () => {
  await scenario(projectFiles(), async ({ client, folder, seeded }) => {
    await registerBoth(client);
    await client.commitFiles("one", [{ path: "notes/a.md", content: "a\n" }], "book one: note");
    await client.commitFiles("two", [{ path: "notes/b.md", content: "b\n" }], "book two: note");
    const files = (subject) => git(folder("one"), "show", "--name-only", "--format=", git(folder("one"), "log", "--format=%H", "--grep", subject, "-1")).split("\n").filter(Boolean);
    assert.deepEqual(files("book one: note"), [`${ONE}/notes/a.md`]);
    assert.deepEqual(files("book two: note"), [`${TWO}/notes/b.md`]);
    assert.equal(git(folder("one"), "status", "--porcelain"), "");
    assert.equal(git(seeded.origin, "show", `main:${ONE}/notes/a.md`), "a");
    assert.equal(git(seeded.origin, "show", `main:${TWO}/notes/b.md`), "b");
  });
});

test("WP4: the revision of a book changes only when its own files do", async () => {
  await scenario(projectFiles(), async ({ client }) => {
    await registerBoth(client);
    const before = Object.fromEntries((await client.listBooks()).map((book) => [book.bookId, book.revision]));
    await client.commitFiles("one", [{ path: "notes/a.md", content: "a\n" }], "one");
    const after = Object.fromEntries((await client.listBooks()).map((book) => [book.bookId, book.revision]));
    assert.notEqual(after.one, before.one);
    assert.equal(after.two, before.two, "a commit of the first book does not move the second");
  });
});

test("WP4: two books commit, sync and publish at the same time, and the author pushes meanwhile: no commit is lost", async () => {
  await scenario(projectFiles(), async ({ client, folder, seeded }) => {
    await registerBoth(client);
    const turns = 8;
    const author = async () => {
      for (let index = 0; index < 4; index += 1) {
        await writeFile(path.join(seeded.seed, `author-${index}.md`), `author ${index}\n`);
        git(seeded.seed, "add", "-A");
        git(seeded.seed, "commit", "--quiet", "-m", `author ${index}`);
        for (let attempt = 0; attempt < 5; attempt += 1) {
          try {
            git(seeded.seed, "push", "--quiet", seeded.origin, "main");
            break;
          } catch {
            git(seeded.seed, "pull", "--quiet", "--rebase", seeded.origin, "main");
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const writes = ["one", "two"].flatMap((bookId) => Array.from({ length: turns }, (_, index) => client.commitFiles(bookId, [{ path: `notes/${bookId}-${index}.md`, content: `${bookId} ${index}\n` }], `${bookId} ${index}`)));
    const syncs = ["one", "two", "one", "two"].map((bookId) => client.syncGitHub(bookId).catch((error) => error));
    const results = await Promise.all([...writes, ...syncs, author()]);
    assert.ok(results.slice(0, writes.length).every((result) => result.revision), "every commit was answered");
    await client.syncGitHub("one");
    await client.syncGitHub("two");
    const main = git(seeded.origin, "rev-parse", "main");
    assert.equal(git(folder("one"), "rev-parse", "HEAD"), main, "the server and GitHub end on the same commit");
    assert.equal(git(folder("one"), "status", "--porcelain"), "", "nothing is left uncommitted");
    const subjects = git(seeded.origin, "log", "--format=%s", "main").split("\n");
    for (const bookId of ["one", "two"]) for (let index = 0; index < turns; index += 1) assert.ok(subjects.includes(`${bookId} ${index}`), `the commit "${bookId} ${index}" is on GitHub`);
    for (let index = 0; index < 4; index += 1) assert.ok(subjects.includes(`author ${index}`), `the author's commit ${index} is on GitHub`);
    const tree = git(seeded.origin, "ls-tree", "-r", "--name-only", "main").split("\n");
    for (const bookId of ["one", "two"]) for (let index = 0; index < turns; index += 1) assert.ok(tree.includes(`${bookId === "one" ? ONE : TWO}/notes/${bookId}-${index}.md`));
    for (const hash of git(seeded.origin, "log", "--format=%H", "--extended-regexp", "--grep", "^(one|two) [0-9]", "main").split("\n").filter(Boolean)) {
      const roots = new Set(git(seeded.origin, "show", "--name-only", "--format=", hash).split("\n").filter(Boolean).map((file) => file.split("/").slice(0, 2).join("/")));
      assert.equal(roots.size, 1, `commit ${hash} touches one book only`);
    }
  });
});

test("WP4: two books of one project run their autopilots at the same time and both are published", async () => {
  await scenario(projectFiles(), async ({ client, folder, seeded }) => {
    await registerBoth(client);
    await client.startAutopilot("one", startOf(1));
    await client.startAutopilot("two", startOf(1));
    const [one, two] = await Promise.all([finished(client, "one", 180_000), finished(client, "two", 180_000)]);
    assert.equal(one.state.status, "completed");
    assert.equal(two.state.status, "completed");
    const tree = git(seeded.origin, "ls-tree", "-r", "--name-only", "main").split("\n");
    for (const root of [ONE, TWO]) {
      assert.ok(tree.includes(`${root}/chapters/001-chapter-title-1/001-scene-1-title.md`), `the chapter of ${root} is on GitHub`);
      assert.ok(tree.includes(`${root}/autopilot/state.json`), `the autopilot of ${root} saved its state in its own root`);
    }
    assert.ok(!tree.includes("autopilot/state.json") && !tree.some((file) => file.startsWith("chapters/")), "nothing of a run is written at the repository root");
    assert.equal(git(folder("one"), "status", "--porcelain"), "");
    for (const root of [ONE, TWO]) assert.ok(git(folder("one"), "log", "--format=%H", "--", root).split("\n").length >= 8, `every step of the run of ${root} is a commit`);
  }, { ai: fakeAi(1) });
});

test("WP4: a project with one book resolves it without being told where it is", async () => {
  await scenario(projectFiles({ books: 1 }), async ({ client }) => {
    const summary = await client.registerBook("solo", { title: "Solo", storage: GITHUB, githubToken: TOKEN });
    assert.equal(summary.root, ONE, "the only book of the project");
    assert.equal(summary.bookUid, UIDS[0]);
  });
});

test("WP4: removing a book of a project leaves the working copy to the others; the last one takes it to the trash", async () => {
  await scenario(projectFiles(), async ({ client, folder, server }) => {
    await registerBoth(client);
    await client.removeBook("one");
    assert.equal(await exists(path.join(folder("one"), TWO, "book.md")), true, "the second book still has its files");
    await client.commitFiles("two", [{ path: "notes/after.md", content: "x\n" }], "after the removal");
    assert.deepEqual((await client.listBooks()).map((book) => book.bookId), ["two"]);
    await client.removeBook("two");
    assert.equal(await exists(server.data.bookDirectory("one")), false);
    assert.equal((await client.listBooks()).length, 0);
  });
});

test("WP4: a project.md of a newer schema is refused, and nothing is registered", async () => {
  await scenario(projectFiles({ schemaVersion: 3 }), async ({ client, server }) => {
    const error = await refusal(client.registerBook("one", { title: "One", storage: GITHUB, githubToken: TOKEN, root: ONE }));
    assert.equal(error.code, "layout_unsupported");
    assert.match(error.message, /newer Narrarium/);
    assert.deepEqual(await client.listBooks(), []);
    assert.deepEqual(await server.data.books(), []);
    assert.equal(await exists(server.data.bookDirectory("one")), false, "no working copy is left");
  });
});

test("WP4: a project.md that cannot be read is refused too, never taken for a book at the root", async () => {
  await scenario({ ...projectFiles(), "project.md": "---\ntype: [broken\n---\n" }, async ({ client }) => {
    const error = await refusal(client.registerBook("one", { title: "One", storage: GITHUB, githubToken: TOKEN }));
    assert.equal(error.code, "layout_unsupported");
    assert.deepEqual(await client.listBooks(), []);
  });
});

test("WP4: a project that has no entry for the book is a 404, with a clear code", async () => {
  await scenario(projectFiles(), async ({ client, server }) => {
    const byRoot = await refusal(client.registerBook("ghost", { title: "Ghost", storage: GITHUB, githubToken: TOKEN, root: "books/book_009" }));
    assert.equal(byRoot.status, 404);
    assert.equal(byRoot.code, "book_not_in_project");
    const byUid = await refusal(client.registerBook("ghost", { title: "Ghost", storage: GITHUB, githubToken: TOKEN, bookUid: "bk-zzzzzzzzzzzz" }));
    assert.equal(byUid.code, "book_not_in_project");
    const unsure = await refusal(client.registerBook("ghost", { title: "Ghost", storage: GITHUB, githubToken: TOKEN }));
    assert.equal(unsure.status, 400);
    assert.equal(unsure.code, "book_root_required", "a project that holds several books does not guess");
    assert.deepEqual(await server.data.books(), []);
    assert.equal(await exists(server.data.bookDirectory("ghost")), false);
  });
});

test("WP4: a root that is not a safe folder is refused; two books never live at the same place", async () => {
  await scenario(projectFiles(), async ({ client }) => {
    for (const root of ["../x", "/etc", "books\\book_001", ".git"]) assert.equal((await refusal(client.registerBook("bad", { title: "Bad", storage: GITHUB, root }))).code, "invalid_root", root);
    await client.registerBook("one", { title: "One", storage: GITHUB, githubToken: TOKEN, root: ONE });
    const twin = await refusal(client.registerBook("twin", { title: "Twin", storage: GITHUB, githubToken: TOKEN, projectId: "one", root: ONE }));
    assert.equal(twin.code, "root_in_use");
    const other = await refusal(client.registerBook("elsewhere", { title: "Elsewhere", storage: { ...GITHUB, repo: "other" }, githubToken: TOKEN, projectId: "one", root: TWO }));
    assert.equal(other.code, "project_storage_mismatch", "the books of a working copy are of one repository");
  });
});

test("WP4: a book at the root of a repository without project.md is as it always was, and a root asked of it is refused", async () => {
  await scenario(seedBookFilesWithChapters(1), async ({ client, server, folder }) => {
    const error = await refusal(client.registerBook("old", { title: "Old", storage: GITHUB, githubToken: TOKEN, root: ONE }));
    assert.equal(error.code, "project_required");
    const summary = await client.registerBook("old", { title: "Old", storage: GITHUB, githubToken: TOKEN });
    assert.equal(summary.root, undefined);
    assert.equal(summary.projectId, undefined);
    assert.equal(summary.bookUid, undefined);
    const stored = (await server.data.books())[0];
    assert.deepEqual(Object.keys(stored).sort(), ["bookId", "createdAt", "storage", "title", "updatedAt"], "the entry of a book at the root has no new field");
    assert.equal(server.books.get("old").store.root, folder("old"));
    await client.commitFiles("old", [{ path: "notes/a.md", content: "a\n" }], "old: note");
    assert.deepEqual(git(folder("old"), "show", "--name-only", "--format=", "HEAD").split("\n"), ["notes/a.md"]);
  });
});

test("WP4: a repository that becomes a project under a book registered at its root is told, and nothing is written at its root", async () => {
  const seeded = await seedOrigin(seedBookFilesWithChapters(1));
  try {
    await withServer(async (server, client) => {
      await client.registerBook("old", { title: "Old", storage: GITHUB, githubToken: TOKEN });
      // The author migrates the repository on GitHub: the book moves under books/book_001, and project.md appears.
      for (const file of git(seeded.seed, "ls-files").split("\n")) {
        await mkdir(path.dirname(path.join(seeded.seed, ONE, file)), { recursive: true });
        git(seeded.seed, "mv", file, `${ONE}/${file}`);
      }
      await writeFile(path.join(seeded.seed, "project.md"), projectFile({ books: 1 }));
      git(seeded.seed, "add", "-A");
      git(seeded.seed, "commit", "--quiet", "-m", "migrate to layout 2");
      git(seeded.seed, "push", "--quiet", seeded.origin, "main");
      await client.syncGitHub("old");
      const summary = (await client.listBooks())[0];
      assert.match(summary.error, /project\.md/);
      const write = await refusal(client.commitFiles("old", [{ path: "notes/a.md", content: "a\n" }], "stray"));
      assert.equal(write.code, "layout_changed");
      assert.equal(await exists(path.join(server.data.bookDirectory("old"), "notes", "a.md")), false, "nothing is written at the repository root");
      assert.equal((await refusal(client.startAutopilot("old", startOf(1)))).code, "layout_changed");
      // Registered again, the book is found where the project keeps it.
      const again = await client.registerBook("old", { title: "Old", storage: GITHUB });
      assert.equal(again.root, ONE);
      assert.equal(again.error, undefined);
      await client.commitFiles("old", [{ path: "notes/a.md", content: "a\n" }], "fine now");
      assert.equal(git(server.data.bookDirectory("old"), "show", "--name-only", "--format=", "HEAD"), `${ONE}/notes/a.md`);
    }, { githubRemoteUrl: () => seeded.origin, autopilot: { retryDelayMs: 0 } });
  } finally {
    await remove(seeded.origin, seeded.seed);
  }
});

test("WP4 audit: a migrated repository is found by the first registration that sends no root, without a sync before it", async () => {
  const seeded = await seedOrigin(seedBookFilesWithChapters(1));
  try {
    await withServer(async (server, client) => {
      await client.registerBook("old", { title: "Old", storage: GITHUB, githubToken: TOKEN });
      for (const file of git(seeded.seed, "ls-files").split("\n")) {
        await mkdir(path.dirname(path.join(seeded.seed, ONE, file)), { recursive: true });
        git(seeded.seed, "mv", file, `${ONE}/${file}`);
      }
      await writeFile(path.join(seeded.seed, "project.md"), projectFile({ books: 1 }));
      git(seeded.seed, "add", "-A");
      git(seeded.seed, "commit", "--quiet", "-m", "migrate to layout 2");
      git(seeded.seed, "push", "--quiet", seeded.origin, "main");
      // The site's registerBook sends neither root nor projectId nor bookUid, and the server has not pulled yet.
      const again = await client.registerBook("old", { title: "Old", storage: GITHUB });
      assert.equal(again.error, undefined);
      assert.equal(again.root, ONE);
      await client.commitFiles("old", [{ path: "notes/a.md", content: "a\n" }], "fine now");
      assert.equal(git(server.data.bookDirectory("old"), "show", "--name-only", "--format=", "HEAD"), `${ONE}/notes/a.md`);
    }, { githubRemoteUrl: () => seeded.origin, autopilot: { retryDelayMs: 0 } });
  } finally {
    await remove(seeded.origin, seeded.seed);
  }
});

test("WP4 audit: a book registered at the root, registered again with the root the migrated repository gives it, before the server pulled", async () => {
  const seeded = await seedOrigin(seedBookFilesWithChapters(1));
  try {
    await withServer(async (server, client) => {
      await client.registerBook("old", { title: "Old", storage: GITHUB, githubToken: TOKEN });
      for (const file of git(seeded.seed, "ls-files").split("\n")) {
        await mkdir(path.dirname(path.join(seeded.seed, ONE, file)), { recursive: true });
        git(seeded.seed, "mv", file, `${ONE}/${file}`);
      }
      await writeFile(path.join(seeded.seed, "project.md"), projectFile({ books: 1 }));
      git(seeded.seed, "add", "-A");
      git(seeded.seed, "commit", "--quiet", "-m", "migrate to layout 2");
      git(seeded.seed, "push", "--quiet", seeded.origin, "main");
      const again = await client.registerBook("old", { title: "Old", storage: GITHUB, root: ONE, bookUid: UIDS[0] });
      assert.equal(again.error, undefined);
      assert.equal(again.root, ONE);
    }, { githubRemoteUrl: () => seeded.origin, autopilot: { retryDelayMs: 0 } });
  } finally {
    await remove(seeded.origin, seeded.seed);
  }
});

test("WP4: a project.md that GitHub brings in at a newer schema stops the book: it says so and writes nothing", async () => {
  await scenario(projectFiles(), async ({ client, seeded }) => {
    await client.registerBook("one", { title: "One", storage: GITHUB, githubToken: TOKEN, root: ONE });
    await writeFile(path.join(seeded.seed, "project.md"), projectFile({ schemaVersion: 7 }));
    git(seeded.seed, "add", "-A");
    git(seeded.seed, "commit", "--quiet", "-m", "newer");
    git(seeded.seed, "push", "--quiet", seeded.origin, "main");
    await client.syncGitHub("one");
    const summary = (await client.listBooks())[0];
    assert.match(summary.error, /newer Narrarium/);
    assert.equal((await refusal(client.commitFiles("one", [{ path: "x.md", content: "x" }], "x"))).code, "layout_unsupported");
  });
});

test("WP4: GitRepository.view commits and reports only what is under its prefix", async () => {
  const directory = await temporary("narrarium-view-");
  const home = await temporary("narrarium-view-home-");
  try {
    const base = new GitRepository(directory, undefined, { home });
    await base.init();
    const one = base.view(ONE);
    const two = base.view(TWO);
    await mkdir(path.join(directory, ONE), { recursive: true });
    await mkdir(path.join(directory, TWO), { recursive: true });
    await writeFile(path.join(directory, ONE, "a.md"), "a\n");
    await writeFile(path.join(directory, TWO, "b.md"), "b\n");
    assert.deepEqual(await one.dirtyPaths(), ["a.md"]);
    assert.deepEqual(await two.dirtyPaths(), ["b.md"]);
    // Something of the other book is staged: the commit of this one does not carry it.
    git(directory, "add", `${TWO}/b.md`);
    await one.commit(["a.md"], "one");
    assert.deepEqual(git(directory, "show", "--name-only", "--format=", "HEAD").split("\n"), [`${ONE}/a.md`]);
    assert.deepEqual(await two.dirtyPaths(), ["b.md"]);
    await two.commit(["b.md"], "two");
    assert.deepEqual(await two.dirtyPaths(), []);
    assert.match(await two.bookRevision(), /^[0-9a-f]{40}$/);
    await rm(path.join(directory, ONE, "a.md"));
    await one.commit(["a.md"], "one: deleted");
    assert.deepEqual(git(directory, "show", "--name-status", "--format=", "HEAD").split("\n"), [`D\t${ONE}/a.md`], "a deletion is committed too, and only the book's own");
    assert.equal(await one.bookRevision(), undefined, "a folder that is not in HEAD has no revision");
    assert.deepEqual(await base.view("").dirtyPaths(), []);
  } finally {
    await remove(directory, home);
  }
});
