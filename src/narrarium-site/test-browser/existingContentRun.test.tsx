import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readEditorialRun } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  runtime: null as unknown as { start: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn> },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/existingContent";
import { ExistingContentRun } from "@/components/autopilot/config/ExistingContentRun";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// «Work on what exists»: the author picks what to work on again, sees the plan the policies make (what each run does, the frozen chapters held, the
// calls), confirms a plan that applies results without her, and starts it — the runs in one commit, the autopilot asked to carry them out.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const scene = (chapter: string, text: string) => `---\ntype: paragraph\nid: paragraph:${chapter}:001-a\nchapter: chapter:${chapter}\nnumber: 1\ntitle: A\n---\n\n${text}\n`;
const chapterFile = (slug: string, number: number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;

async function writtenBook(): Promise<LocalFirstBook> {
  return createLocalOnlyBook("The Glass Harbor", [
    { path: "chapters/001-one/chapter.md", content: chapterFile("001-one", 1) },
    { path: "chapters/001-one/001-a.md", content: scene("001-one", "The tide came in.") },
    { path: "chapters/002-two/chapter.md", content: chapterFile("002-two", 2) },
    { path: "chapters/002-two/001-a.md", content: scene("002-two", "The bell rang.") },
  ]);
}

function show(local: LocalFirstBook, policy: Parameters<typeof ExistingContentRun>[0]["policy"]) {
  const structure = { ...local.structure, chapters: [1, 2].map((number) => ({ number, slug: `00${number}-${number === 1 ? "one" : "two"}`, title: `Chapter ${number}`, paragraphs: [{ number: 1 }] })) } as unknown as LocalFirstBook["structure"];
  render(<ExistingContentRun book={local.book} branch={local.branch} structure={structure} policy={policy} language="en" disabled={false} unsupported={false} />);
}

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.runtime = { start: vi.fn(async () => undefined), describeError: vi.fn((error: unknown) => String(error)) };
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("work on what exists (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows the plan of the policies and starts it: the runs in the book, the autopilot asked to carry them out as one campaign (A16, A19)", async () => {
    const local = await writtenBook();
    show(local, { synopsis: "keep", prose: "draft" });
    fireEvent.click(screen.getByRole("checkbox", { name: t("existingContent.run.chapter", { number: 1, title: "Chapter 1" }) }));
    fireEvent.click(screen.getByRole("button", { name: t("existingContent.run.prepare") }));
    const plan = await screen.findByText(t("existingContent.run.item.prose", { chapter: 1, policy: t("existingContent.run.apply.ask"), min: 3, max: 3 }).split(" (")[0], { exact: false });
    expect(plan).toBeInTheDocument();
    expect(screen.queryByText(t("existingContent.run.authorise"))).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("existingContent.run.start", { count: 1 }) }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const [bookId, options] = mocks.runtime.start.mock.calls[0] as [string, { editorial: { runs: string[]; purpose: string } }];
    expect(bookId).toBe(local.book.id);
    expect(options.editorial.purpose).toBe("campaign");
    expect(options.editorial.runs).toHaveLength(1);
    const file = await createBrowserBookStore(local.book, local.branch).read(`editorial/runs/${options.editorial.runs[0]}/run.json`);
    const state = readEditorialRun(file!.content);
    expect([state.config.preset, state.config.scope.chapter, state.config.apply]).toEqual(["chapter-writing", 1, "ask"]);
    expect(await screen.findByText(t("existingContent.run.started", { count: 1 }))).toBeInTheDocument();
  });

  it("asks the author to authorise a plan that applies results without her choice, and keeps Start closed until she does (A18)", async () => {
    const local = await writtenBook();
    show(local, { synopsis: "keep", prose: "replace" });
    fireEvent.click(screen.getByRole("button", { name: t("existingContent.run.all") }));
    fireEvent.click(screen.getByRole("button", { name: t("existingContent.run.prepare") }));
    const authorise = await screen.findByRole("checkbox", { name: new RegExp(t("existingContent.run.authorise").slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
    const start = screen.getByRole("button", { name: t("existingContent.run.start", { count: 2 }) });
    expect(start).toBeDisabled();
    fireEvent.click(authorise);
    expect(start).toBeEnabled();
  });

  it("says that nothing is worked on when every choice keeps what exists, and writes nothing", async () => {
    const local = await writtenBook();
    show(local, { synopsis: "keep", prose: "keep" });
    fireEvent.click(screen.getByRole("checkbox", { name: t("existingContent.run.synopsis") }));
    fireEvent.click(screen.getByRole("button", { name: t("existingContent.run.prepare") }));
    expect(await screen.findByText(t("existingContent.run.nothing"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: new RegExp(t("existingContent.run.start", { count: 0 }).split(" ")[0]) })).not.toBeInTheDocument();
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });
});
