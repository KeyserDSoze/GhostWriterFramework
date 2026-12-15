import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspaceRoot = path.resolve(packageRoot, "..", "..");
const exists = (file) => access(file).then(() => true, () => false);

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content?.[0]?.text ?? "", isError: Boolean(result.isError) };
}

test("tools take a project root plus bookFolder, and a book repository as before", async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), "narrarium-mcp-project-"));
  const flat = await mkdtemp(path.join(os.tmpdir(), "narrarium-mcp-flat-"));
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(packageRoot, "dist", "index.js")], cwd: workspaceRoot, stderr: "pipe" });
  const client = new Client({ name: "narrarium-project-test", version: "0.1.0" });
  try {
    await client.connect(transport);

    const tools = (await client.listTools()).tools;
    const createChapter = tools.find((tool) => tool.name === "create_chapter");
    assert.ok(createChapter.inputSchema.properties.bookFolder, "a rootPath tool gets bookFolder");
    assert.match(createChapter.description, /project/);
    for (const name of ["init_book_repo", "init_project", "add_project_book", "list_project_books"]) {
      assert.equal(tools.find((tool) => tool.name === name).inputSchema.properties.bookFolder, undefined, `${name} takes the repository as it is`);
    }
    assert.ok(tools.find((tool) => tool.name === "list_project_books"));

    const init = await call(client, "init_project", { rootPath: project, title: "Names", bookTitle: "Alessandro", language: "it" });
    assert.equal(init.isError, false, init.text);
    assert.match(init.text, /book_001/);
    assert.ok(await exists(path.join(project, "project.md")));

    // one book: no choice needed
    const first = await call(client, "create_chapter", { rootPath: project, number: 1, title: "Opening" });
    assert.equal(first.isError, false, first.text);
    assert.ok(await exists(path.join(project, "books", "book_001", "chapters", "001-opening", "chapter.md")));
    assert.equal(await exists(path.join(project, "chapters")), false);

    const added = await call(client, "add_project_book", { rootPath: project, title: "Marta" });
    assert.equal(added.isError, false, added.text);
    assert.match(added.text, /book_002/);
    const listed = await call(client, "list_project_books", { rootPath: project });
    assert.equal(listed.isError, false, listed.text);
    assert.match(listed.text, /^Project «Names»/);
    assert.match(listed.text, /book_001.*Alessandro/);
    assert.match(listed.text, /book_002.*Marta/);

    // several books: an error that lists them
    const ambiguous = await call(client, "create_chapter", { rootPath: project, number: 2, title: "Ambiguous" });
    assert.equal(ambiguous.isError, true);
    assert.match(ambiguous.text, /book_001/);
    assert.match(ambiguous.text, /book_002/);
    assert.match(ambiguous.text, /bookFolder/);
    assert.equal(await exists(path.join(project, "books", "book_001", "chapters", "002-ambiguous")), false);

    const second = await call(client, "create_chapter", { rootPath: project, bookFolder: "book_002", number: 1, title: "Marta Opens" });
    assert.equal(second.isError, false, second.text);
    assert.ok(await exists(path.join(project, "books", "book_002", "chapters", "001-marta-opens", "chapter.md")));
    const unknown = await call(client, "create_chapter", { rootPath: project, bookFolder: "book_009", number: 3, title: "Nope" });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /book_009/);

    const validated = await call(client, "validate_book", { rootPath: project, bookFolder: "books/book_002" });
    assert.equal(validated.isError, false, validated.text);

    // the book repository tool never writes a layout-1 book into a project, nor into one of its book folders
    for (const rootPath of [project, path.join(project, "books", "book_002")]) {
      const hybrid = await call(client, "init_book_repo", { rootPath, title: "Hybrid", language: "en" });
      assert.equal(hybrid.isError, true, `init_book_repo on ${rootPath}`);
      assert.match(hybrid.text, /add_project_book/);
    }
    assert.equal(await exists(path.join(project, "book.md")), false);
    assert.equal(await exists(path.join(project, "books", "book_002", ".github")), false);

    // layout 1: the repository is the book, and a bookFolder has nothing to choose
    await call(client, "init_book_repo", { rootPath: flat, title: "Plain", language: "en" });
    const plain = await call(client, "create_chapter", { rootPath: flat, number: 1, title: "Opening" });
    assert.equal(plain.isError, false, plain.text);
    assert.ok(await exists(path.join(flat, "chapters", "001-opening", "chapter.md")));
    const refused = await call(client, "create_chapter", { rootPath: flat, bookFolder: "book_001", number: 2, title: "Nope" });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /layout 1/);
    assert.match((await call(client, "list_project_books", { rootPath: flat })).text, /Layout 1/);
  } finally {
    await client.close().catch(() => undefined);
    await rm(project, { recursive: true, force: true });
    await rm(flat, { recursive: true, force: true });
  }
});
