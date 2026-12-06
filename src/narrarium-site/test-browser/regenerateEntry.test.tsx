import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { listSynopsisCandidates, readInstructions, serializeOutlineChapter, type AiRequest } from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";
import i18n from "@/i18n";
import "@/i18n/environments";
import { RegenerateEntryDialog } from "@/components/outline/RegenerateEntryDialog";
import type { BookEntry } from "@/types/settings";

// B05 from the card of an entry: «Regenerate with a prompt» asks the Brainstormer once, through the shared AI client, and saves a PROPOSAL of the Synopsis
// beside the active entry, which the author compares in the Studio; the entry stays as it is, no autopilot starts. The prompt is kept as an instruction of
// the chapter only when the author ticks it.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ENTRY = serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall.", frontmatter: { uid: "ch-333333333333" } });

beforeAll(() => polyfillRadix());
afterEach(cleanup);

function setup() {
  const store = new MemoryBookStore({ "book.md": "---\ntype: book\ntitle: The Glass Harbor\nlanguage: en\n---\n", "outline/chapters/003.md": ENTRY });
  const calls: AiRequest[] = [];
  const fake = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: "The storm, again", text: "The storm breaks the wall while Mira counts the boats.", rationale: "The boats." } : undefined) });
  const ai = (request: AiRequest) => {
    calls.push(request);
    return fake.complete(request);
  };
  render(<MemoryRouter><RegenerateEntryDialog open book={BOOK} branch="main" target={{ kind: "entry", number: 3 }} label="Chapter 3 — The storm" store={store} ai={ai} onOpenChange={() => undefined} /></MemoryRouter>);
  return { store, calls };
}

describe("«Regenerate with a prompt» on an entry of the Synopsis (B05)", () => {
  it("makes one proposal beside the active entry, and says where to compare it", async () => {
    const { store, calls } = setup();
    const generate = screen.getByRole("button", { name: t("environments.regenerate.generate") });
    expect((generate as HTMLButtonElement).disabled, "no prompt, no request").toBe(true);
    expect(generate, "and it says why").toHaveAccessibleDescription(t("environments.regenerate.promptHint"));
    fireEvent.change(screen.getByLabelText(t("environments.regenerate.prompt")), { target: { value: "Make Mira count the boats." } });
    fireEvent.click(generate);
    await waitFor(() => expect(screen.getByText(t("environments.regenerate.done", { label: "Chapter 3 — The storm" }))).toBeTruthy());
    expect(calls.map((call) => call.capability)).toEqual(["brainstormer"]);
    const candidates = listSynopsisCandidates([...store.files].map(([path, content]) => ({ path, content }))).candidates;
    expect(candidates.map((candidate) => [candidate.target.number, candidate.status, candidate.extra?.prompt])).toEqual([[3, "proposed", "Make Mira count the boats."]]);
    expect(store.files.get("outline/chapters/003.md")).toBe(ENTRY);
    expect(store.files.has("editorial/instructions.md")).toBe(false);
    expect(screen.getByRole("link", { name: t("environments.regenerate.compare") }).getAttribute("href")).toBe("/app/books/book-1/planning/studio#synopsis-drafts");
  });

  it("keeps the prompt as an instruction of the chapter when the author ticks it", async () => {
    const { store } = setup();
    fireEvent.change(screen.getByLabelText(t("environments.regenerate.prompt")), { target: { value: "The storm is heard before it is seen." } });
    fireEvent.click(screen.getByLabelText(t("environments.regenerate.keep")));
    fireEvent.click(screen.getByRole("button", { name: t("environments.regenerate.generate") }));
    await waitFor(() => expect(store.files.has("editorial/instructions.md")).toBe(true));
    expect(readInstructions(store.files.get("editorial/instructions.md")).value.instructions.map((item) => [item.scope, item.target, item.text])).toEqual([["chapter", "chapter:ch-333333333333", "The storm is heard before it is seen."]]);
  });
});
