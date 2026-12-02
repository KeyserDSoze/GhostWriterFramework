import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSandbox, parseIdeasJournal, readSandbox, recordContributionIdeas, sandboxBookStore, type BookFileChange } from "narrarium-engine";

// «Ask the Director» is one real call of the app's router (capability `director`), with the engine's prompt: the AI is faked only at `fetch`
// (`useRoutedProvider`), and the call is seen reaching the integration and the model the route of the Director names (B51, A25).
import i18n from "@/i18n";
import "@/i18n/sandbox";
import AlternativesSection from "@/components/sandbox/AlternativesSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { assertProvidersClean, failReply } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { ROUTED, noCallExpected, useRoutedProvider, type RoutedCall, type RoutedProvider } from "./helpers/routedProvider";

// Two alternatives side by side, file by file; the Director asked to choose between two versions of a file (the book's and an alternative's, or two
// alternatives'), with its reasons and nothing applied; and the ideas of an alternative copied into the book's memory one by one, saying where they come from.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const ONE = "001-one";
const SCENE_A = `chapters/${ONE}/001-a.md`;
const SCENE_B = `chapters/${ONE}/002-b.md`;
const scene = (slug: string, number: number, text: string) => `---\ntype: paragraph\nid: paragraph:${ONE}:${slug}\nchapter: chapter:${ONE}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\n---\n\n${text}\n`;
const FILES = [
  { path: `chapters/${ONE}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${ONE}\nnumber: 1\ntitle: The Gate\n---\n\n# The Gate\n` },
  { path: SCENE_A, content: scene("001-a", 1, "The author's first scene.") },
  { path: SCENE_B, content: scene("002-b", 2, "The author's second scene.") },
];

const base = (book: LocalFirstBook) => createBrowserBookStore(book.book, book.branch);

async function alternative(book: LocalFirstBook, title: string, edits: Record<string, string> = {}) {
  const manifest = await createSandbox(base(book), { title, now: NOW, createdBy: "author" });
  if (Object.keys(edits).length) {
    const sandbox = sandboxBookStore(base(book), manifest.id, { now: () => NOW });
    const changes: BookFileChange[] = [];
    for (const [path, content] of Object.entries(edits)) changes.push({ path, content, expectedHash: (await sandbox.read(path))?.hash ?? null });
    await sandbox.commit(changes, "Test: the alternative's own text");
  }
  return manifest;
}

async function everything(book: LocalFirstBook): Promise<Record<string, string>> {
  const store = base(book);
  const paths = (await store.list()).map((entry) => entry.path);
  return Object.fromEntries((await store.readMany!(paths)).map((file) => [file.path, file.content]));
}

function show(book: LocalFirstBook) {
  const onChanged = vi.fn();
  render(<MemoryRouter><AlternativesSection book={book.book} branch={book.branch} language="en" refreshKey="" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function open(id: string, title: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-sandbox-alternative="${id}"]`)).not.toBeNull());
  const item = document.querySelector<HTMLElement>(`[data-sandbox-alternative="${id}"]`)!;
  fireEvent.click(within(item).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.item.open"))}`) }));
  return screen.findByRole("region", { name: title });
}

/** The Director's reply: it prefers the version that holds `preferred`, with its reasons. */
function directorPrefers(preferred: string) {
  return ({ user }: RoutedCall) => {
    const a = /VERSION A:\n([\s\S]*?)\n\nVERSION B:/.exec(user)?.[1] ?? "";
    const label = a.includes(preferred) ? "A" : "B";
    return { choice: label, rationale: "It keeps the hope of the book.", strengths: { A: ["A clear image"], B: ["A strong ending"] }, weaknesses: { A: [], B: ["A slow start"] }, risks: ["It may feel too soft."], evidence: [], decision_applicable: true };
  };
}

/** The one request of the Director: through its route, to its integration and its model, forcing its function. */
function directorCall(): RoutedCall {
  expect(ai.calls.map((call) => [call.integration, call.model, call.tool])).toEqual([[ROUTED.integration, ROUTED.model, "director_version_choice"]]);
  return ai.calls[0];
}

let ai: RoutedProvider;

beforeEach(async () => {
  await resetLocalWorkspace();
  ai = useRoutedProvider("director", noCallExpected);
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  assertProvidersClean();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("comparing and choosing", () => {
  it("compares two alternatives file by file, and asks the Director between them in one call, applying nothing", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const drowned = await alternative(book, "Drowned", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    await alternative(book, "Saved", { [SCENE_A]: scene("001-a", 1, "Mira is saved by Orrin."), [SCENE_B]: scene("002-b", 2, "The bell is silent.") });
    ai.answer(directorPrefers("Mira is saved by Orrin."));
    show(book);
    const view = await open(drowned.id, "Drowned");

    const compare = await within(view).findByRole("region", { name: t("sandbox.compare.title") });
    const option = await within(compare).findByRole("option", { name: "Saved" });
    fireEvent.change(within(compare).getByLabelText(t("sandbox.compare.other")), { target: { value: (option as HTMLOptionElement).value } });
    fireEvent.click(within(compare).getByRole("button", { name: t("sandbox.compare.run") }));

    const pair = await waitFor(() => {
      const found = compare.querySelector<HTMLElement>(`[data-sandbox-pair="${SCENE_A}"]`);
      if (!found) throw new Error("not compared yet");
      return found;
    });
    expect(within(pair).getByRole("group", { name: "Drowned" })).toHaveTextContent("Mira drowns in the flood.");
    expect(within(pair).getByRole("group", { name: "Saved" })).toHaveTextContent("Mira is saved by Orrin.");
    // A file only one of them changed: the other has the book's version, and says so.
    const other = compare.querySelector<HTMLElement>(`[data-sandbox-pair="${SCENE_B}"]`)!;
    expect(within(other).getByRole("group", { name: "Drowned" })).toHaveTextContent("The author's second scene.");
    expect(within(other).getByRole("group", { name: "Drowned" })).toHaveTextContent(t("sandbox.compare.asInBook"));
    expect(within(other).getByRole("group", { name: "Saved" })).toHaveTextContent("The bell is silent.");

    const before = await everything(book);
    fireEvent.click(within(pair).getByRole("button", { name: t("sandbox.director.ask") }));
    const panel = await within(pair).findByRole("group", { name: t("sandbox.director.title") });
    expect(directorCall().user).toContain("Mira drowns in the flood.");
    expect(directorCall().user).toContain("Mira is saved by Orrin.");
    expect(panel).toHaveTextContent(t("sandbox.director.prefers", { version: "Saved" }));
    expect(panel).toHaveTextContent("It keeps the hope of the book.");
    expect(panel).toHaveTextContent("It may feel too soft.");
    expect(panel).toHaveTextContent(t("sandbox.director.nothingApplied"));
    expect(await everything(book)).toEqual(before);
    // The two alternatives side by side, the Director's answer open: every action and field named, nothing dangling (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("asks the Director between the book's version of a file and the alternative's, applying nothing", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const drowned = await alternative(book, "Drowned", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    ai.answer(directorPrefers("The author's first scene."));
    show(book);
    const view = await open(drowned.id, "Drowned");
    const file = await waitFor(() => {
      const found = view.querySelector<HTMLElement>(`[data-sandbox-file="${SCENE_A}"]`);
      if (!found) throw new Error("not listed yet");
      return found;
    });
    fireEvent.click(within(file).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.files.show"))}`) }));
    const before = await everything(book);
    fireEvent.click(await within(file).findByRole("button", { name: t("sandbox.director.ask") }));
    const panel = await within(file).findByRole("group", { name: t("sandbox.director.title") });
    expect(directorCall().user).toContain("The author's first scene.");
    expect(directorCall().user).toContain("Mira drowns in the flood.");
    expect(panel).toHaveTextContent(t("sandbox.director.prefers", { version: t("sandbox.director.book") }));
    expect(panel).toHaveTextContent("It keeps the hope of the book.");
    expect(panel).toHaveTextContent(t("sandbox.director.nothingApplied"));
    expect(await everything(book)).toEqual(before);
  });

  it("says when the Director's reply cannot be used, and offers to ask again", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const drowned = await alternative(book, "Drowned", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    // The provider of the Director's route fails (and the route has no fallback).
    ai.answer(() => failReply(503, "The route failed."));
    show(book);
    const view = await open(drowned.id, "Drowned");
    const file = await waitFor(() => {
      const found = view.querySelector<HTMLElement>(`[data-sandbox-file="${SCENE_A}"]`);
      if (!found) throw new Error("not listed yet");
      return found;
    });
    fireEvent.click(within(file).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.files.show"))}`) }));
    fireEvent.click(await within(file).findByRole("button", { name: t("sandbox.director.ask") }));
    const alert = await within(file).findByRole("alert");
    expect(alert).toHaveTextContent(t("sandbox.director.failed"));
    ai.answer(directorPrefers("Mira drowns in the flood."));
    fireEvent.click(within(file).getByRole("button", { name: t("sandbox.director.retry") }));
    const panel = await within(file).findByRole("group", { name: t("sandbox.director.title") });
    expect(panel).toHaveTextContent(t("sandbox.director.prefers", { version: t("sandbox.director.alternative", { title: "Drowned" }) }));
    expect(ai.calls.map((call) => [call.integration, call.model, call.tool]), "the failed request and the one asked again, both on the Director's route").toEqual([[ROUTED.integration, ROUTED.model, "director_version_choice"], [ROUTED.integration, ROUTED.model, "director_version_choice"]]);
  });
});

describe.each(["en", "it"] as const)("the ideas of an alternative (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("copies only the chosen ideas into the book's memory, as proposals that say where they come from", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const drowned = await alternative(book, "Drowned", {
      "bible/ideas.yml": recordContributionIdeas(null, { id: "sb-consultation", by: "editorial", target: { kind: "book", label: "The book" }, ideas: [{ id: "idea-flood-0001", title: "The flood", idea: "The harbour floods at the end." }, { id: "idea-bell-0002", title: "The bell", idea: "The bell rings for the drowned." }] }, NOW),
    });
    const { onChanged } = show(book);
    const view = await open(drowned.id, "Drowned");
    const ideas = await within(view).findByRole("region", { name: t("sandbox.ideas.title") });
    fireEvent.click(within(ideas).getByRole("button", { name: t("sandbox.ideas.load") }));
    const flood = await within(ideas).findByRole("checkbox", { name: "The flood" });
    expect(within(ideas).getByRole("checkbox", { name: "The bell" })).toBeInTheDocument();
    expect(ideas).toHaveTextContent(t("sandbox.ideas.status.proposed"));
    expect(within(ideas).getByRole("button", { name: t("sandbox.ideas.import", { count: 0 }) })).toBeDisabled();

    fireEvent.click(flood);
    fireEvent.click(within(ideas).getByRole("button", { name: t("sandbox.ideas.import", { count: 1 }) }));
    expect(await within(ideas).findByText(t("sandbox.ideas.imported", { count: 1 }))).toBeInTheDocument();

    const journal = parseIdeasJournal((await base(book).read("bible/ideas.yml"))!.content);
    const all = journal.entries.flatMap((entry) => entry.ideas);
    expect(all.map((idea) => idea.id)).toEqual(["idea-flood-0001"]);
    expect(all[0].extra?.imported_from).toBe(`sandbox:${drowned.id}`);
    const history = (await readSandbox(base(book), drowned.id))!.manifest.history;
    expect(history[history.length - 1]).toMatchObject({ action: "imported-ideas", ideas: ["idea-flood-0001"] });
    // Now in the book: it is no longer offered, the other one still is.
    await waitFor(() => expect(within(ideas).queryByRole("checkbox", { name: "The flood" })).toBeNull());
    expect(within(ideas).getByRole("checkbox", { name: "The bell" })).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });
});
