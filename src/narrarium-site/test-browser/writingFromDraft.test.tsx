import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMarkdown, type AiPort, type AiRequest } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

// B21, B22, B23, B26, F-W2: «Generate the consolidated from the draft» in the app, without the autopilot. A draft the author wrote by hand goes to the
// Ghostwriter alone (the router's ghostwriter task, one call per scene: no Director, no reader); the result is a PROPOSAL, shown next to the current text;
// «Keep the current text» asks no AI and changes no text; «Use the proposal» writes the final in one change keeping every key of the final (uid, the author's
// own keys) with the summary of the adopted text, and never touches the working draft. A scene that exists only as a draft gets its first final.
// The engine's client of the app (`createBrowserAi`) is replaced by the engine's fake provider; the book is a real local working copy.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] } }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));

import i18n from "@/i18n";
import "@/i18n/writing";
import "@/i18n/compare";
import { GhostwriterProposalDialog } from "@/components/writing/GhostwriterProposalDialog";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const SLUG = "001-gate";
const FINAL = `chapters/${SLUG}/001-arrival.md`;
const DRAFT = `drafts/${SLUG}/001-arrival.md`;
const DRAFT_ONLY = `drafts/${SLUG}/002-storm.md`;
const FINAL_FILE = `---\ntype: paragraph\nid: paragraph:${SLUG}:001-arrival\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival-01\nsummary: Mira arrives at the gate.\nmood: grey # the author's own key\n---\n\nMira walks to the gate.\n`;
const DRAFT_FILE = `---\ntype: paragraph-draft\nid: draft:paragraph:${SLUG}:001-arrival\nparagraph: paragraph:${SLUG}:001-arrival\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\ncanon: draft\nnote: my notes\n---\n\nmira runs, the tide behind her, she hammers on the gate, nobody\n`;
const DRAFT_ONLY_FILE = `---\ntype: paragraph-draft\nchapter: chapter:${SLUG}\nnumber: 2\ntitle: The storm\ncanon: draft\n---\n\nstorm breaks, the lamp goes out\n`;
const FILES = [
  { path: "ghostwriters/noir.md", content: "---\ntype: ghostwriter\nid: ghostwriter:noir\nname: Noir\ntemperature: 0.3\n---\n\nShort sentences. Rain on everything.\n" },
  { path: `chapters/${SLUG}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: The Gate\nuid: ch-gate-0001\n---\n\n# The Gate\n` },
  { path: FINAL, content: FINAL_FILE },
  { path: DRAFT, content: DRAFT_FILE },
  { path: DRAFT_ONLY, content: DRAFT_ONLY_FILE },
];
const PROSE = "The tide was at her heels when Mira reached the gate. She hammered on it. Nobody came.";

let book: LocalFirstBook;
const store = () => createBrowserBookStore(book.book, book.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;

function open(scenes: Array<{ slot: string; title: string }>) {
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <GhostwriterProposalDialog open onOpenChange={() => undefined} book={book.book} branch={book.branch} chapter={{ slug: SLUG, number: 1, title: "The Gate" }} scenes={scenes} source="draft" ghostwriters={[{ slug: "noir", path: "ghostwriters/noir.md", name: "Noir" }]} language="en" onChanged={onChanged} />
    </MemoryRouter>,
  );
  return { onChanged };
}

async function generate(prompt?: string): Promise<HTMLElement> {
  const dialog = await waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-ghostwriter-dialog='form']");
    if (!found) throw new Error("the form is not there yet");
    return found;
  });
  if (prompt) fireEvent.change(dialog.querySelector("[data-ghostwriter-prompt]")!, { target: { value: prompt } });
  fireEvent.click(document.querySelector<HTMLButtonElement>("[data-ghostwriter-generate]")!);
  await waitFor(() => expect(document.querySelector("[data-ghostwriter-outcome='proposed']")).not.toBeNull(), { timeout: 10_000 });
  return waitFor(() => {
    const card = document.querySelector<HTMLElement>("[data-prose-proposal]");
    if (!card?.querySelector("[data-prose-scene]")) throw new Error("the proposal is not shown yet");
    return card;
  }, { timeout: 10_000 });
}

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  book = await createLocalOnlyBook("The Glass Harbor", FILES);
  mocks.ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" ? { prose: PROSE, summary: "Mira reaches the gate before the tide; nobody opens." } : undefined) });
});

afterEach(() => cleanup());

describe("Generate the consolidated from the draft (B21)", () => {
  it("asks the Ghostwriter alone, shows a proposal next to the current text, and uses it keeping every key of the final and the draft as it is", async () => {
    open([{ slot: "001-arrival", title: "Arrival" }]);
    const card = await generate("Keep it tense, end on the silence.");
    // The Ghostwriter alone, through its own task of the router, from the author's draft and with her prompt.
    expect(mocks.ai.calls).toHaveLength(1);
    const [call] = mocks.ai.calls;
    expect(call.capability).toBe("ghostwriter");
    expect(call.json?.name).toBe("ghostwriter_scene");
    expect(call.user).toContain("mira runs, the tide behind her");
    expect(call.user).toContain("Keep it tense, end on the silence.");
    // Nothing written over the chapter or the draft: a proposal of its own (B22).
    expect(await read(FINAL)).toBe(FINAL_FILE);
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
    const proposals = (await store().list()).map((entry) => entry.path).filter((path) => path.startsWith("editorial/candidates/prose/"));
    expect(proposals.some((path) => path.endsWith("/candidate.md"))).toBe(true);
    // Shown next to the current text: the current scene on the left, the proposal on the right.
    const row = card.querySelector<HTMLElement>("[data-prose-scene='001-arrival']")!;
    const [left, right] = [...row.querySelector<HTMLElement>("[data-prose-columns]")!.children] as HTMLElement[];
    expect(left).toHaveTextContent("Mira walks to the gate.");
    expect(right).toHaveTextContent(PROSE);
    expect(row.querySelector("[data-prose-summary]")).toHaveTextContent("Mira reaches the gate before the tide");
    // «Use the proposal»: one change, after a confirmation, with no further AI call.
    fireEvent.click(within(card).getByRole("button", { name: t("compare.prose.actions.useAll") }));
    const confirm = await waitFor(() => {
      const found = card.querySelector<HTMLElement>("[data-prose-confirm]");
      if (!found) throw new Error("no confirmation yet");
      return found;
    });
    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.prose.confirm.button") }));
    await waitFor(async () => expect(parseMarkdown((await read(FINAL))!).body).toBe(PROSE), { timeout: 10_000 });
    const final = (await read(FINAL))!;
    // F-W2: the final keeps its uid and the author's own keys (with their comments); its summary is the adopted text's.
    expect(final).toMatch(/^uid: sc-arrival-01$/m);
    expect(final).toMatch(/^mood: grey # the author's own key$/m);
    expect(final).toMatch(/^summary: Mira reaches the gate before the tide; nobody opens\.$/m);
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
    expect(await read("autopilot/state.json")).toBeNull();
    expect(mocks.ai.calls).toHaveLength(1);
    const archived = (await store().list()).map((entry) => entry.path).filter((path) => path.startsWith(`history/prose/${SLUG}/001-arrival/`));
    expect(archived).toHaveLength(1);
    expect(await read(archived[0])).toBe(FINAL_FILE);
  });

  it("«Keep the current text» asks no AI and changes no text: the proposal stays to choose later", async () => {
    open([{ slot: "001-arrival", title: "Arrival" }]);
    const card = await generate();
    const calls = mocks.ai.calls.length;
    fireEvent.click(within(card).getByRole("button", { name: t("compare.prose.actions.keep") }));
    await waitFor(() => expect(document.querySelector("[data-prose-outcome='kept']")).not.toBeNull());
    expect(mocks.ai.calls).toHaveLength(calls);
    expect(await read(FINAL)).toBe(FINAL_FILE);
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
    const manifest = (await store().list()).map((entry) => entry.path).find((path) => path.endsWith("/candidate.md"))!;
    expect(parseMarkdown((await read(manifest))!).frontmatter).toMatchObject({ status: "kept_current", choice: { action: "keep_current", by: "author" } });
  });

  it("gives a scene that exists only as a draft its first final (B23)", async () => {
    open([{ slot: "002-storm", title: "The storm" }]);
    const card = await generate();
    expect(mocks.ai.calls[0].user).toContain("storm breaks, the lamp goes out");
    const row = card.querySelector<HTMLElement>("[data-prose-scene='002-storm']")!;
    expect(row).toHaveAttribute("data-prose-kind", "added");
    expect(row).toHaveTextContent(t("compare.prose.noFinal"));
    fireEvent.click(within(card).getByRole("button", { name: t("compare.prose.actions.useAll") }));
    const confirm = await waitFor(() => {
      const found = card.querySelector<HTMLElement>("[data-prose-confirm]");
      if (!found) throw new Error("no confirmation yet");
      return found;
    });
    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.prose.confirm.button") }));
    await waitFor(async () => expect(await read(`chapters/${SLUG}/002-storm.md`)).not.toBeNull(), { timeout: 10_000 });
    const created = parseMarkdown((await read(`chapters/${SLUG}/002-storm.md`))!);
    expect(created.frontmatter).toMatchObject({ type: "paragraph", number: 2, title: "The storm" });
    expect(String(created.frontmatter.uid)).toMatch(/^sc-/);
    expect(created.body).toBe(PROSE);
    expect(await read(DRAFT_ONLY)).toBe(DRAFT_ONLY_FILE);
  });
});

describe("the proposals of a scene, on the page of the scene (B26, A30)", () => {
  async function proposalFor(slots: string[], prompt?: string): Promise<string> {
    const { runGhostwriterRequest } = await import("@/narrarium/writingProposals");
    const result = await runGhostwriterRequest({ book: book.book, branch: book.branch, language: "en", request: { chapter: SLUG, scenes: slots, source: "draft", ...(prompt ? { prompt } : {}) } });
    expect(result.status).toBe("proposed");
    return result.candidateId!;
  }

  async function panel(scene?: string) {
    const { default: ProseDraftsCompare } = await import("@/components/compare/ProseDraftsCompare");
    render(<MemoryRouter><ProseDraftsCompare book={book.book} branch={book.branch} chapter={{ slug: SLUG, number: 1, title: "The Gate" }} language="en" {...(scene ? { scene } : {})} /></MemoryRouter>);
    return waitFor(() => {
      const card = document.querySelector<HTMLElement>("[data-prose-proposal]");
      if (!card?.querySelector("[data-prose-scene]")) throw new Error("no proposal shown yet");
      return card;
    }, { timeout: 10_000 });
  }

  it("shows only that scene's proposal and uses it for that scene only", async () => {
    await proposalFor(["001-arrival", "002-storm"]);
    const card = await panel("001-arrival");
    expect([...card.querySelectorAll("[data-prose-scene]")].map((row) => row.getAttribute("data-prose-scene"))).toEqual(["001-arrival"]);
    expect(card.querySelector("[data-prose-action='use']")).toBeNull();
    fireEvent.click(card.querySelector<HTMLButtonElement>("[data-prose-scene-action='use']")!);
    await waitFor(() => expect(document.querySelector("[data-prose-outcome='sceneUsed']")).not.toBeNull(), { timeout: 10_000 });
    expect(parseMarkdown((await read(FINAL))!).body).toBe(PROSE);
    expect(await read(`chapters/${SLUG}/002-storm.md`)).toBeNull();
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
  });

  it("a current text changed since the proposal was made blocks it until the author compares it again; then it can be used (A30)", async () => {
    await proposalFor(["001-arrival"]);
    const edited = FINAL_FILE.replace("Mira walks to the gate.", "Mira walks to the gate, slowly, in the rain.");
    const current = await store().read(FINAL);
    await store().commit([{ path: FINAL, content: edited, expectedHash: current!.hash }], "The author edits the scene");
    const card = await panel("001-arrival");
    const use = card.querySelector<HTMLButtonElement>("[data-prose-scene-action='use']")!;
    await waitFor(() => expect(use).toBeDisabled());
    expect(card.querySelector("[data-prose-badge]")).toHaveAttribute("data-prose-badge", "stale");
    const row = card.querySelector<HTMLElement>("[data-prose-scene='001-arrival']")!;
    expect(row.querySelector("[data-prose-columns]")!.children[0]).toHaveTextContent("in the rain", { normalizeWhitespace: true });
    fireEvent.click(card.querySelector<HTMLButtonElement>("[data-prose-action='compareAgain']")!);
    await waitFor(() => expect(use).toBeEnabled());
    fireEvent.click(use);
    await waitFor(async () => expect(parseMarkdown((await read(FINAL))!).body).toBe(PROSE), { timeout: 10_000 });
    const archived = (await store().list()).map((entry) => entry.path).filter((path) => path.startsWith(`history/prose/${SLUG}/001-arrival/`));
    expect(await read(archived[0])).toBe(edited);
  });

  it("«Regenerate with a prompt» asks the Ghostwriter again with the prompt; the previous proposal is kept, replaced", async () => {
    const first = await proposalFor(["001-arrival"]);
    const card = await panel("001-arrival");
    const calls = mocks.ai.calls.length;
    fireEvent.click(card.querySelector<HTMLButtonElement>("[data-prose-action='regenerate']")!);
    const form = card.querySelector<HTMLFormElement>("[data-version-form='regenerate']")!;
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Shorter, colder." } });
    fireEvent.submit(form);
    await waitFor(() => expect(document.querySelector("[data-prose-outcome='regenerated']")).not.toBeNull(), { timeout: 10_000 });
    expect(mocks.ai.calls).toHaveLength(calls + 1);
    expect(mocks.ai.calls[mocks.ai.calls.length - 1].user).toContain("Shorter, colder.");
    expect(parseMarkdown((await read(`editorial/candidates/prose/${first}/candidate.md`))!).frontmatter.status).toBe("superseded");
    expect(await read(FINAL)).toBe(FINAL_FILE);
  });
});
