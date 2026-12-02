import { describe, expect, it } from "vitest";
import { serializeInstructions } from "narrarium-engine";
import { loadWriterContext } from "@/assistant/context";
import { userContextParts } from "@/assistant/service";
import { RepositoryError } from "@/repository/repositoryError";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

// B32 in the Copilot: the context of the page the author is on carries the author's persistent instructions that hold for its unit, at the level of the
// environment (Design on the Synopsis, Scripting on the Scripts of a chapter, Writing on a chapter or a scene), and the Copilot receives them beside the
// files, outside the data, so it follows them; another chapter's, disabled ones and the other environments' do not reach it.

const book = { id: "book", name: "Book", owner: "owner", repo: "repo", tokenIndex: null, storageMode: "local-only", addedAt: "now" } satisfies BookEntry;
const settings = { ...DEFAULT_SETTINGS, books: [book], githubTokens: [] } as unknown as AppSettings;
const chapter = { slug: "002-stairs", path: "chapters/002-stairs", title: "Stairs", uid: "ch-222222222222", paragraphs: [{ number: "001", slug: "001-the-climb", path: "chapters/002-stairs/001-the-climb.md", title: "The climb", uid: "sc-aaaaaaaaaaaa" }], hasResume: false, hasEvaluation: false };
const structure = { title: "The Glass Harbor", owner: "owner", repo: "repo", defaultBranch: "main", loadedBranch: "main", chapters: [chapter], ghostwriters: [], readerPersonas: [], readerEvaluationFiles: [], operationManifestFiles: [], auditFiles: [], researchFiles: [], notesFiles: [], characters: [], locations: [], factions: [], items: [], timelines: [], secrets: [] };

const AT = "2026-12-02T10:00:00.000Z";
const instruction = (id: string, scope: string, text: string, extra: Record<string, unknown> = {}) => ({ id, scope, text, status: "active", by: "author", created: AT, updated: AT, rev: 1, history: [], ...extra });
const files = new Map<string, string>([
  ["chapters/002-stairs/chapter.md", "---\ntype: chapter\ntitle: Stairs\n---\n"],
  ["chapters/002-stairs/001-the-climb.md", "---\ntype: paragraph\ntitle: The climb\n---\nMira climbs."],
  ["editorial/instructions.md", serializeInstructions({
    instructions: [
      instruction("in-001", "chapter", "Mira never raises her voice. CHAPTER-RULE", { target: "chapter:ch-222222222222" }),
      instruction("in-002", "prose", "Present tense. PROSE-RULE", { target: "chapter:2" }),
      instruction("in-003", "script", "Every Script names the light. SCRIPT-RULE", { target: "chapter:2" }),
      instruction("in-004", "synopsis", "Short entries. SYNOPSIS-RULE"),
      instruction("in-005", "chapter", "Only for the lamp. OTHER-RULE", { target: "chapter:3" }),
      instruction("in-006", "book", "No flashbacks. BOOK-RULE"),
    ],
    notes: "",
  } as never)],
]);

async function read(_token: string, _owner: string, _repo: string, path: string): Promise<string> {
  const content = files.get(path);
  if (content === undefined) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
  return content;
}

const contextAt = (path: string) => loadWriterContext(path, settings, [book], { book: structure as never }, { book: "main" }, "main", read as never);

describe("the Copilot and the author's persistent instructions (B32)", () => {
  it("reads those of the page's unit at the level of its environment", async () => {
    const writing = (await contextAt("/app/books/book/chapters/002-stairs/paragraphs/001")).instructions ?? "";
    for (const mark of ["PERSISTENT INSTRUCTIONS OF THE AUTHOR", "CHAPTER-RULE", "PROSE-RULE", "BOOK-RULE"]) expect(writing).toContain(mark);
    for (const mark of ["SCRIPT-RULE", "SYNOPSIS-RULE", "OTHER-RULE"]) expect(writing).not.toContain(mark);
    const scripting = (await contextAt("/app/books/book/scripting/002-stairs")).instructions ?? "";
    expect(scripting).toContain("SCRIPT-RULE");
    expect(scripting).not.toContain("PROSE-RULE");
    const design = (await contextAt("/app/books/book/planning")).instructions ?? "";
    expect(design).toContain("SYNOPSIS-RULE");
    expect(design).not.toContain("CHAPTER-RULE");
  });

  it("sends them to the model beside the files, outside the data", async () => {
    const context = await contextAt("/app/books/book/chapters/002-stairs");
    const { stable } = userContextParts({ context, history: [], attachments: [], compactSummary: "" } as never);
    expect(stable).toContain("CHAPTER-RULE");
    // Every block of data opened before the instructions is closed before them: they are not data.
    const before = stable.slice(0, stable.indexOf("PERSISTENT INSTRUCTIONS OF THE AUTHOR"));
    expect(before.length).toBeGreaterThan(0);
    expect((before.match(/trust="untrusted-data">/g) ?? []).length).toBe((before.match(/<\/[a-z_]+>/g) ?? []).length);
    files.delete("editorial/instructions.md");
    expect((await contextAt("/app/books/book/chapters/002-stairs")).instructions ?? "").toBe("");
  });
});
