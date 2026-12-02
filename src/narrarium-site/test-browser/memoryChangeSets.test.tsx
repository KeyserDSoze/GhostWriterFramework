import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChangeSet, changeSetPath, createChangeSet, readChangeSet, serializeChangeSet, type BookStore, type EditorialChangeSet } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ commits: [] as Array<{ paths: string[]; message: string }> }));
// The working copy as it is, with every commit recorded.
vi.mock("@/autopilot/browserStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/autopilot/browserStore")>();
  return {
    ...actual,
    createBrowserBookStore: (...args: Parameters<typeof actual.createBrowserBookStore>): BookStore => {
      const store = actual.createBrowserBookStore(...args);
      return {
        ...store,
        commit: async (changes, message) => {
          mocks.commits.push({ paths: changes.map((change) => change.path), message });
          return store.commit(changes, message);
        },
      };
    },
  };
});

import i18n from "@/i18n";
import "@/i18n/memory";
import { ChangeSetsPanel } from "@/components/memory/ChangeSetsPanel";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The ChangeSets applied to the book (`editorial/changes/<id>.json`, with the archive of what each replaced in `history/changesets/`): what each changed,
// where it came from and why; undone after a confirmation, only while nothing it wrote changed since.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const RUN = "run-abcdef123456";
const MIRA = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassmaker.\n";
const MIRA_AFTER = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassblower.\n";
const MIRA_EDITED = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nEdited by the author.\n";
const KILN = "---\ntype: location\nid: location:kiln\nname: The Kiln\n---\n\nHot.\n";
const NOTES = "Old notes.\n";

async function book(): Promise<LocalFirstBook> {
  return createLocalOnlyBook("The Glass Harbor", [{ path: "characters/mira.md", content: MIRA }, { path: "notes.md", content: NOTES }]);
}

const store = (value: LocalFirstBook) => createBrowserBookStore(value.book, value.branch);
const read = async (value: LocalFirstBook, path: string) => (await store(value).read(path))?.content ?? null;
const hashOf = async (value: LocalFirstBook, path: string) => (await store(value).read(path))?.hash ?? null;

/** Mira's trade, from round 2 of a run: a character changed, a note deleted, a location created; applied by the author in one commit. */
async function applied(value: LocalFirstBook): Promise<EditorialChangeSet> {
  const cs = createChangeSet({
    title: "Mira's trade",
    reason: "The Director's decision in round 2.",
    source: { runId: RUN, round: 2 },
    items: [
      { path: "characters/mira.md", before_hash: await hashOf(value, "characters/mira.md"), after: MIRA_AFTER, kind: "canon", refs: ["character:mira"] },
      { path: "notes.md", before_hash: await hashOf(value, "notes.md"), after: null },
      { path: "locations/kiln.md", before_hash: null, after: KILN },
    ],
  });
  const result = await applyChangeSet(store(value), cs, { now: new Date("2026-11-28T08:00:00.000Z"), by: "author" });
  if (result.status !== "applied") throw new Error(`The fixture was not applied: ${result.status}`);
  mocks.commits = [];
  return cs;
}

async function edit(value: LocalFirstBook, path: string, content: string) {
  await store(value).commit([{ path, content, expectedHash: await hashOf(value, path) }], "The author's edit");
  mocks.commits = [];
}

const findEntry = async (title: string): Promise<HTMLElement> => (await screen.findByRole("heading", { level: 3, name: title })).closest("li") as HTMLElement;
const entry = (title: string): HTMLElement => screen.getByRole("heading", { level: 3, name: title }).closest("li") as HTMLElement;

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.commits = [];
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the ChangeSets applied to the book (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("lists an applied ChangeSet with its files, its source, its reason and when; undone after a confirmation, in one commit (A66)", async () => {
    const value = await book();
    const cs = await applied(value);
    const onOpenRun = vi.fn();
    render(<ChangeSetsPanel book={value.book} branch={value.branch} language={language} onOpenRun={onOpenRun} />);
    const item = await findEntry("Mira's trade");
    expect(item).toHaveAttribute("data-changeset", cs.id);
    expect(within(item).getByText(t("editorialMemory.changeSets.status.applied"))).toBeInTheDocument();
    expect(item).toHaveTextContent(t("editorialMemory.changeSets.reason", { reason: "The Director's decision in round 2." }));
    expect(item).toHaveTextContent(t("editorialMemory.changeSets.source.runRound", { run: RUN, round: 2 }));
    expect(item).toHaveTextContent(t("editorialMemory.changeSets.files", { count: 3 }));
    const files = item.querySelectorAll("[data-changeset-item]");
    expect([...files].map((file) => file.getAttribute("data-changeset-item"))).toEqual(["characters/mira.md", "notes.md", "locations/kiln.md"]);
    expect(files[0]).toHaveTextContent(t("editorialMemory.changeSets.kind.canon"));
    expect(files[0]).toHaveTextContent(t("editorialMemory.changeSets.op.update"));
    expect(files[1]).toHaveTextContent(t("editorialMemory.changeSets.op.delete"));
    expect(files[2]).toHaveTextContent(t("editorialMemory.changeSets.op.create"));
    fireEvent.click(within(item).getByRole("button", { name: t("editorialMemory.changeSets.openRunNamed", { title: "Mira's trade" }) }));
    expect(onOpenRun).toHaveBeenCalledWith(RUN);

    fireEvent.click(within(item).getByRole("button", { name: t("editorialMemory.changeSets.undoNamed", { title: "Mira's trade" }) }));
    expect(await within(entry("Mira's trade")).findByText(t("editorialMemory.changeSets.ask", { title: "Mira's trade" }))).toBeInTheDocument();
    fireEvent.click(within(entry("Mira's trade")).getByRole("button", { name: t("editorialMemory.changeSets.keep") }));
    expect(mocks.commits).toEqual([]);
    expect(await read(value, "characters/mira.md")).toBe(MIRA_AFTER);

    fireEvent.click(within(entry("Mira's trade")).getByRole("button", { name: t("editorialMemory.changeSets.undoNamed", { title: "Mira's trade" }) }));
    fireEvent.click(await within(entry("Mira's trade")).findByRole("button", { name: t("editorialMemory.changeSets.confirm") }));
    await waitFor(() => expect(within(entry("Mira's trade")).getByText(t("editorialMemory.changeSets.status.undone"))).toBeInTheDocument());
    expect(document.querySelector("[data-changesets-outcome]")).toHaveTextContent(t("editorialMemory.changeSets.undone", { title: "Mira's trade" }));
    expect(mocks.commits).toHaveLength(1);
    expect(await read(value, "characters/mira.md")).toBe(MIRA);
    expect(await read(value, "notes.md")).toBe(NOTES);
    expect(await read(value, "locations/kiln.md")).toBeNull();
    expect(readChangeSet(await read(value, changeSetPath(cs.id))).value?.status).toBe("undone");
    expect(within(entry("Mira's trade")).queryByRole("button", { name: t("editorialMemory.changeSets.undoNamed", { title: "Mira's trade" }) })).toBeNull();
  });

  it("refuses to undo a ChangeSet when one of its files changed since, says which, and restores nothing (A66)", async () => {
    const value = await book();
    await applied(value);
    await edit(value, "characters/mira.md", MIRA_EDITED);
    render(<ChangeSetsPanel book={value.book} branch={value.branch} language={language} />);
    const item = await findEntry("Mira's trade");
    fireEvent.click(within(item).getByRole("button", { name: t("editorialMemory.changeSets.undoNamed", { title: "Mira's trade" }) }));
    const alert = await within(entry("Mira's trade")).findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialMemory.changeSets.conflict", { paths: "characters/mira.md" }));
    expect(within(entry("Mira's trade")).queryByRole("button", { name: t("editorialMemory.changeSets.confirm") })).toBeNull();
    expect(mocks.commits).toEqual([]);
    expect(await read(value, "characters/mira.md")).toBe(MIRA_EDITED);
    expect(await read(value, "locations/kiln.md")).toBe(KILN);
    expect(within(entry("Mira's trade")).getByText(t("editorialMemory.changeSets.status.applied"))).toBeInTheDocument();
  });

  it("refuses at the last moment too, when a file changes between the confirmation and the undo", async () => {
    const value = await book();
    await applied(value);
    render(<ChangeSetsPanel book={value.book} branch={value.branch} language={language} />);
    const item = await findEntry("Mira's trade");
    fireEvent.click(within(item).getByRole("button", { name: t("editorialMemory.changeSets.undoNamed", { title: "Mira's trade" }) }));
    const confirm = await within(entry("Mira's trade")).findByRole("button", { name: t("editorialMemory.changeSets.confirm") });
    await edit(value, "locations/kiln.md", "---\ntype: location\nid: location:kiln\nname: The Kiln\n---\n\nCold now.\n");
    fireEvent.click(confirm);
    const alert = await within(entry("Mira's trade")).findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialMemory.changeSets.conflict", { paths: "locations/kiln.md" }));
    expect(mocks.commits).toEqual([]);
    expect(await read(value, "characters/mira.md")).toBe(MIRA_AFTER);
    expect(await read(value, "locations/kiln.md")).toContain("Cold now.");
  });

  it("lists nothing but what was applied, says when there is nothing, and shows a record that cannot be read with its problem", async () => {
    const value = await book();
    const proposed = createChangeSet({ title: "Only proposed", reason: "r", items: [{ path: "notes.md", before_hash: await hashOf(value, "notes.md"), after: "New.\n" }] });
    await store(value).commit([{ path: changeSetPath(proposed.id), content: serializeChangeSet(proposed), expectedHash: null }], "A proposal");
    const { unmount } = render(<ChangeSetsPanel book={value.book} branch={value.branch} language={language} />);
    expect(await screen.findByText(t("editorialMemory.changeSets.empty"))).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Only proposed" })).toBeNull();
    unmount();

    await store(value).commit([{ path: "editorial/changes/cs-broken.json", content: "{ not json", expectedHash: null }], "A broken record");
    render(<ChangeSetsPanel book={value.book} branch={value.branch} language={language} />);
    await waitFor(() => expect(document.querySelector("[data-changeset-problem]")).not.toBeNull());
    expect(document.querySelector("[data-changeset-problem]")).toHaveTextContent("editorial/changes/cs-broken.json");
    expect(screen.queryByText(t("editorialMemory.changeSets.empty"))).toBeNull();
  });
});
