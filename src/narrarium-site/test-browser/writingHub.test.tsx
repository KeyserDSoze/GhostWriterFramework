import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { consolidateUnits, parseMarkdown, serializeOutlineChapter, type AiPort, type AiRequest } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// Mandate 2 §7, B22, B23, B25 (wave 2): the Writing area. Its hub lists every chapter — written, written only as drafts or Scripts (linked and workable),
// planned in the Synopsis only — with its consolidation and what it has; a chapter's page shows each scene's three objects side by side — the working draft,
// the consolidated text and the proposals waiting — which coexist when the Ghostwriter writes a proposal; a scene is consolidated by hand; the refreshes a
// used proposal left are listed and done on demand. The book is a real local working copy; the AI is the engine's fake provider; no autopilot.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] }, book: null as unknown, structure: null as unknown, branch: "" }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));
vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.branch, ready: true, ensuring: false, error: null }) }));

vi.mock("@/components/squads/SquadRoundDialog", () => ({
  default: ({ family, chapters, initial, onStarted, onOpenChange }: { family: string; chapters: Array<{ number: number; hasContent?: boolean }>; initial?: number[]; onStarted: (outcome: { status: "started" }) => void; onOpenChange: (open: boolean) => void }) => (
    <div role="dialog" aria-label="squad round" data-stub-squad-dialog={family} data-chapters={JSON.stringify(chapters)} data-initial={JSON.stringify(initial ?? null)}>
      <button type="button" onClick={() => { onStarted({ status: "started" }); onOpenChange(false); }}>stub start</button>
    </div>
  ),
}));

import i18n from "@/i18n";
import "@/i18n/writing";
import "@/i18n/compare";
import "@/i18n/environments";
import { WritingChapterPage, WritingHubPage } from "@/pages/WritingHubPage";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { accessibilityProblems } from "./helpers/a11y";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const GATE = "001-gate";
const FLOOD = "002-the-flood";
const FINAL_1 = `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival0001\n---\n\nFINAL-ONE Mira walks to the gate.\n`;
const FINAL_2 = `---\ntype: paragraph\nid: paragraph:${GATE}:002-bell\nchapter: chapter:${GATE}\nnumber: 2\ntitle: Bell\nuid: sc-bell0000001\nsummary: OLD-SUMMARY\n---\n\nFINAL-TWO The bell rang.\n`;
const DRAFT_1 = `---\ntype: paragraph-draft\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\ncanon: draft\n---\n\nDRAFT-ONE mira runs, the tide behind her\n`;
const FILES = [
  { path: `chapters/${GATE}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${GATE}\nnumber: 1\ntitle: The Gate\nuid: ch-gate00000001\n---\n\n# The Gate\n` },
  { path: `chapters/${GATE}/001-arrival.md`, content: FINAL_1 },
  { path: `chapters/${GATE}/002-bell.md`, content: FINAL_2 },
  { path: `drafts/${GATE}/001-arrival.md`, content: DRAFT_1 },
  { path: `scripts/${GATE}/002-bell.md`, content: "---\ntype: script\nscene_uid: sc-bell0000001\n---\n\n[action] SCRIPT-TWO The bell rings twice.\n" },
  { path: `drafts/${FLOOD}/chapter.md`, content: "---\ntype: chapter-draft\nnumber: 2\ntitle: The Flood\ncanon: draft\n---\n\nnotes\n" },
  { path: `drafts/${FLOOD}/001-water.md`, content: `---\ntype: paragraph-draft\nchapter: chapter:${FLOOD}\nnumber: 1\ntitle: Water\ncanon: draft\n---\n\nDRAFT-FLOOD water under the door\n` },
  { path: "outline/chapters/004.md", content: serializeOutlineChapter({ number: 4, title: "The Lighthouse", body: "Mira climbs the lighthouse." }) },
];
const PROSE = "PROPOSAL-ONE The tide was at her heels when Mira reached the gate.";

let local: LocalFirstBook;
const store = () => createBrowserBookStore(local.book, local.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;
const ROOT = () => `/app/books/${local.book.id}`;

function show(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/writing" element={<WritingHubPage />} />
        <Route path="/app/books/:bookId/writing/:chapterId" element={<WritingChapterPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const sceneCard = (slot: string) => document.querySelector<HTMLElement>(`[data-writing-scene='${slot}']`);

beforeAll(() => {
  polyfillRadix();
});

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  local = await createLocalOnlyBook("The Glass Harbor", FILES);
  mocks.book = local.book;
  mocks.structure = local.structure;
  mocks.branch = local.branch;
  mocks.ai = createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "ghostwriter_scene") return { prose: PROSE, summary: "Mira reaches the gate before the tide." };
      if (request.json?.name === "scene_summary") return { summary: "FRESH-SUMMARY of the scene." };
      if (request.json?.name === "chapter_summary") return { summary: "FRESH-CHAPTER-SUMMARY." };
      return undefined;
    },
  });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the hub of Writing", () => {
  it("lists every chapter — written, written only as drafts, planned only — with what it has, and leads into the chapters not written yet too (B23)", async () => {
    show(`${ROOT()}/writing`);
    await screen.findByRole("heading", { level: 1, name: t("writing.hub.title") });
    const gate = await waitFor(() => {
      const found = document.getElementById("writing-chapter-1");
      if (!found) throw new Error("not drawn yet");
      return found;
    });
    const facts = within(gate).getByRole("list", { name: t("writing.hub.factsLabel", { number: 1 }) }).textContent ?? "";
    expect(facts).toContain(t("writing.hub.scenes", { count: 2 }));
    expect(facts).toContain(t("writing.hub.drafts", { count: 1 }));
    expect(facts).toContain(t("writing.hub.scripts", { count: 1 }));
    expect(facts).toContain(t("environments.phase.writing.working"));
    expect(within(gate).getByRole("link", { name: t("writing.hub.openLabel", { number: 1 }) })).toHaveAttribute("href", `${ROOT()}/writing/${GATE}`);

    const flood = document.getElementById("writing-chapter-2")!;
    expect(within(flood).getByText(t("writing.hub.notWritten"))).toBeInTheDocument();
    expect(within(flood).getByRole("link", { name: t("writing.hub.openLabel", { number: 2 }) })).toHaveAttribute("href", `${ROOT()}/writing/${FLOOD}`);

    const planned = await waitFor(() => {
      const found = document.getElementById("writing-chapter-4");
      if (!found) throw new Error("the Synopsis is not read yet");
      return found;
    });
    expect(within(planned).getByText(t("writing.hub.planned"))).toBeInTheDocument();
    expect(within(planned).queryByRole("link", { name: t("writing.hub.openLabel", { number: 4 }) })).toBeNull();
    expect(await read("autopilot/state.json"), "no autopilot is needed, none is started").toBeNull();
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("lists what the proposals used left to refresh, and refreshes it on demand from the consolidated text (B27)", async () => {
    await store().commit([{ path: "editorial/maintenance.yml", content: `version: 1\npending:\n  - id: m1\n    at: 2026-12-02T10:00:00.000Z\n    by: author\n    candidate: cand-x\n    chapter: ${GATE}\n    items:\n      - kind: summary\n        path: chapters/${GATE}/002-bell.md\n      - kind: story-state\n`, expectedHash: null }], "a promotion's refreshes");
    show(`${ROOT()}/writing`);
    const panel = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-writing-maintenance]");
      if (!found) throw new Error("no panel yet");
      return found;
    });
    expect(within(panel).getByText(t("writing.maintenance.item.summary", { path: `chapters/${GATE}/002-bell.md` }))).toBeInTheDocument();
    expect(within(panel).getByText(t("writing.maintenance.storyState"))).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: t("writing.maintenance.refresh") }));
    await waitFor(() => expect(panel.querySelector("[data-maintenance-outcome='done']")).not.toBeNull(), { timeout: 10_000 });
    expect(mocks.ai.calls.map((call) => [call.capability, call.json?.name])).toEqual([["simple-tasks", "scene_summary"]]);
    expect(mocks.ai.calls[0].user).toContain("FINAL-TWO The bell rang.");
    expect(parseMarkdown((await read(`chapters/${GATE}/002-bell.md`))!).frontmatter.summary).toBe("FRESH-SUMMARY of the scene.");
    expect(await read("editorial/maintenance.yml")).not.toContain("kind: summary");
  });
});

describe("a chapter in Writing", () => {
  it("shows each scene's working draft, consolidated text and proposals side by side; a proposal of the Ghostwriter joins them without replacing either (B22)", async () => {
    show(`${ROOT()}/writing/${GATE}`);
    await screen.findByRole("heading", { level: 1, name: `${t("writing.hub.chapter", { number: 1 })} — The Gate` });
    const arrival = await waitFor(() => {
      const card = sceneCard("001-arrival");
      if (!card?.textContent?.includes("FINAL-ONE")) throw new Error("the texts are not read yet");
      return card;
    });
    const objects = [...arrival.querySelectorAll<HTMLElement>("[data-writing-object]")];
    expect(objects.map((object) => object.dataset.writingObject)).toEqual(["draft", "final", "proposals"]);
    expect(objects[0]).toHaveTextContent("DRAFT-ONE mira runs");
    expect(objects[1]).toHaveTextContent("FINAL-ONE Mira walks to the gate.");
    expect(objects[2]).toHaveTextContent(t("writing.chapter.noProposal"));
    expect(arrival.querySelector(".lg\\:grid-cols-3"), "side by side on a wide screen, one under the other on a narrow one").not.toBeNull();
    const bell = sceneCard("002-bell")!;
    expect(within(bell).getByText(t("writing.chapter.script.suggestion"))).toBeInTheDocument();
    expect(within(bell).getByRole("button", { name: t("writing.chapter.draftFromScript") })).toBeInTheDocument();

    fireEvent.click(within(arrival).getByRole("button", { name: t("writing.chapter.fromDraft") }));
    const generate = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>("[data-ghostwriter-generate]");
      if (!found) throw new Error("no dialog yet");
      return found;
    });
    fireEvent.click(generate);
    await waitFor(() => expect(document.querySelector("[data-ghostwriter-outcome='proposed']")).not.toBeNull(), { timeout: 10_000 });
    expect(mocks.ai.calls).toHaveLength(1);
    expect(mocks.ai.calls[0].capability).toBe("ghostwriter");
    expect(mocks.ai.calls[0].user).toContain("DRAFT-ONE mira runs");
    // The three objects coexist: the draft and the consolidated text as they were, the proposal beside them.
    expect(await read(`drafts/${GATE}/001-arrival.md`)).toBe(DRAFT_1);
    expect(await read(`chapters/${GATE}/001-arrival.md`)).toBe(FINAL_1);
    await waitFor(() => expect(sceneCard("001-arrival")!.querySelector("[data-writing-proposal-state='pending']")).not.toBeNull(), { timeout: 10_000 });
    expect(sceneCard("001-arrival")!.querySelector("[data-writing-object='draft']")).toHaveTextContent("DRAFT-ONE");
    expect(sceneCard("001-arrival")!.querySelector("[data-writing-object='final']")).toHaveTextContent("FINAL-ONE");
  });

  it("consolidates a scene by hand (only the Writing's ledger is written) and reopens it", async () => {
    show(`${ROOT()}/writing/${GATE}`);
    const bell = await waitFor(() => {
      const card = sceneCard("002-bell");
      if (!card?.textContent?.includes("FINAL-TWO")) throw new Error("not read yet");
      return card;
    });
    fireEvent.click(within(bell).getByRole("button", { name: t("writing.chapter.consolidate") }));
    await waitFor(() => expect(document.querySelector("[data-writing-outcome='ok']")).toHaveTextContent(t("writing.chapter.outcome.consolidated")), { timeout: 10_000 });
    const ledger = (await read("editorial/consolidation/writing.yml"))!;
    expect(ledger).toContain("ref: scene:sc-bell0000001");
    expect(ledger).toContain("status: consolidated");
    expect(await read(`chapters/${GATE}/002-bell.md`)).toBe(FINAL_2);
    await waitFor(() => expect(sceneCard("002-bell")!.querySelector("[data-unit-phase='consolidated']")).not.toBeNull(), { timeout: 10_000 });
    fireEvent.click(within(sceneCard("002-bell")!).getByRole("button", { name: t("writing.chapter.reopen") }));
    await waitFor(() => expect(document.querySelector("[data-writing-outcome='ok']")).toHaveTextContent(t("writing.chapter.outcome.reopened")), { timeout: 10_000 });
  });

  it("works a chapter written only as drafts, and a Script consolidated in Scripting is shown as approved (B23, B25)", async () => {
    await consolidateUnits(store(), { level: "scripting", units: [{ level: "scripting", ref: "scene:sc-bell0000001", label: "Bell", fingerprint: "bellscript0001", empty: false, path: `scripts/${GATE}/002-bell.md`, dependencies: [] }], now: new Date() });
    const view = show(`${ROOT()}/writing/${FLOOD}`);
    await screen.findByRole("heading", { level: 1, name: `${t("writing.hub.chapter", { number: 2 })} — The Flood` });
    const water = await waitFor(() => {
      const card = sceneCard("001-water");
      if (!card?.textContent?.includes("DRAFT-FLOOD")) throw new Error("not read yet");
      return card;
    });
    expect(water.querySelector("[data-writing-object='final']")).toHaveTextContent(t("writing.chapter.noFinal"));
    expect(within(water).getByRole("button", { name: t("writing.chapter.fromDraft") })).toBeInTheDocument();
    view.unmount();
    show(`${ROOT()}/writing/${GATE}`);
    await waitFor(() => expect(sceneCard("002-bell")?.querySelector("[data-writing-script='approved']")).not.toBeNull(), { timeout: 10_000 });
  });
});

vi.setConfig({ testTimeout: 60_000 });

describe("the squad launchers of Writing (WP6)", () => {
  it("the hub starts the writing squad for the chapters not written yet first, and says where to follow it", async () => {
    show(`${ROOT()}/writing`);
    const button = await screen.findByRole("button", { name: t("writing.actions.hubSquad") }, { timeout: 8000 });
    expect(button).toHaveAccessibleDescription(t("writing.actions.hubSquadHint"));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "squad round" });
    expect(dialog.dataset.stubSquadDialog).toBe("writing");
    expect(JSON.parse(dialog.dataset.initial!)).toContain(4);
    fireEvent.click(within(dialog).getByRole("button", { name: "stub start" }));
    const started = await waitFor(() => document.querySelector<HTMLElement>("[data-writing-squad-started]")!);
    expect(within(started).getByRole("link", { name: t("squadRound.openAutopilot") })).toHaveAttribute("href", `${ROOT()}/autopilot`);
  });

  it("a chapter has the squad beside the quick Ghostwriter proposals, with the quick note", async () => {
    show(`${ROOT()}/writing/${GATE}`);
    await screen.findByRole("heading", { level: 1, name: `${t("writing.hub.chapter", { number: 1 })} — The Gate` });
    const actions = document.querySelector<HTMLElement>("[data-writing-chapter-actions]")!;
    const squad = within(actions).getByRole("button", { name: t("writing.actions.writeWithSquad") });
    expect(actions.querySelector("button")).toBe(squad);
    expect(document.querySelector("[data-writing-quick-note]")).toHaveTextContent(t("writing.actions.quickNote"));
    fireEvent.click(squad);
    const dialog = await screen.findByRole("dialog", { name: "squad round" });
    expect(JSON.parse(dialog.dataset.chapters!)).toEqual([{ number: 1, title: "The Gate", hasContent: true }]);
  });
});
