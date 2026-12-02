import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({
  book: null as unknown,
  structure: null as unknown,
  store: null as unknown,
  capture: vi.fn(),
  commit: vi.fn(),
  commitMany: vi.fn(),
  saveSettings: vi.fn(),
  toast: vi.fn(),
  reload: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: mocks.reload }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autopilot/browserStore")>()), createBrowserBookStore: () => mocks.store }));
vi.mock("@/assistant/immediateMutation", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/assistant/immediateMutation")>()), captureImmediateMutation: mocks.capture, commitImmediateMutation: mocks.commit, commitImmediateMutations: mocks.commitMany }));
vi.mock("@/drive/useSettings", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/drive/useSettings")>()), saveSettingsNow: mocks.saveSettings }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import "@/i18n/team";
import { GuardiansPage, ProvocateursPage } from "@/pages/TeamFamilyPage";
import { accountTeamProfiles, parseTeamProfile } from "narrarium-engine";
import { useSaveStore } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

// The two pages of the editorial team (mandate 2 §4, B35, B36): the Provocateurs and the Guardians, each its own family, turned on and off, changed, given
// workflows, created into the book or the account, imported; the old voices («Fuori dal coro», `wildcards/`, `settings.wildcards`) read until the author
// moves them, in one commit and once (D10). Every write goes through the book's working copy (a memory store here) or the account's settings.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const POET_OFF = "---\ntype: wildcard\nid: wildcard:poet\nenabled: false\nmood: nocturnal\n---\n";
const OLD_HACKER = "---\ntype: wildcard\nid: wildcard:custom:hacker\nname: The Hacker\ngroup: provocateur\n---\n\nThink like an attacker.\n";

let store: MemoryBookStore;
const file = (path: string) => store.files.get(path);

function Page({ family }: { family: "provocateurs" | "guardians" }) {
  return (
    <MemoryRouter initialEntries={[`/app/books/book-1/${family}`]}>
      <Routes>
        <Route path="/app/books/:bookId/provocateurs" element={<ProvocateursPage />} />
        <Route path="/app/books/:bookId/guardians" element={<GuardiansPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const list = (family: "provocateur" | "guardian") => screen.getByRole("list", { name: t(`team.families.${family}`) });
const row = (family: "provocateur" | "guardian", name: string) => within(list(family)).getByRole("button", { name: new RegExp(`^${name}`) }).closest("li") as HTMLElement;

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  store = new MemoryBookStore({ "wildcards/poet.md": POET_OFF, "book.md": "---\ntitle: The Glass Harbor\nlanguage: en\n---\n" });
  mocks.store = store;
  mocks.book = { ...BOOK };
  mocks.structure = { title: "The Glass Harbor", language: "en", chapters: [], ghostwriters: [], readerPersonas: [], searchableFiles: [], loadedBranch: "main" };
  mocks.capture.mockReset().mockImplementation(async (input: { path: string }) => ({ path: input.path, content: file(input.path) ?? null, sha: "sha", hash: "hash", remoteHeadSha: "head" }));
  mocks.commit.mockReset().mockImplementation(async (input: { snapshot: { path: string }; content: string }) => {
    store.files.set(input.snapshot.path, input.content);
    return "commit";
  });
  mocks.commitMany.mockReset().mockImplementation(async (input: { snapshots: Array<{ snapshot: { path: string }; content: string | null }> }) => {
    for (const entry of input.snapshots) if (entry.content === null) store.files.delete(entry.snapshot.path);
    return "commit";
  });
  mocks.reload.mockReset().mockImplementation(async () => { mocks.structure = { ...(mocks.structure as object) }; });
  mocks.saveSettings.mockReset().mockResolvedValue(true);
  mocks.toast.mockReset();
  useSettingsStore.getState().patchSettings({ wildcards: undefined, team: undefined, taskRouting: undefined, ui: { ...useSettingsStore.getState().settings.ui, language: "en" } });
});

afterEach(() => {
  cleanup();
  useSaveStore.setState({ current: null });
  vi.restoreAllMocks();
});

describe("the pages of the Provocateurs and the Guardians", () => {
  it("are one family each: nine Provocateurs (the Devil's Advocate among them) and seven Guardians, with where each comes from", async () => {
    render(<Page family="provocateurs" />);
    await waitFor(() => expect(within(list("provocateur")).getAllByRole("listitem")).toHaveLength(9));
    expect(screen.getByRole("heading", { level: 1, name: t("team.families.provocateur") })).toBeInTheDocument();
    expect(within(row("provocateur", "The Devil's Advocate")).getByText(t("team.source.builtin"))).toBeInTheDocument();
    // The book's old file turned the Poet off: read as it is until it is moved, and changed only after.
    const poet = row("provocateur", "The Poet");
    expect(within(poet).getByText(t("team.source.book"))).toBeInTheDocument();
    expect(within(poet).getByRole("switch", { name: /The Poet/ })).not.toBeChecked();
    expect(within(poet).getByRole("switch", { name: /The Poet/ })).toBeDisabled();
    cleanup();
    render(<Page family="guardians" />);
    await waitFor(() => expect(within(list("guardian")).getAllByRole("listitem")).toHaveLength(7));
    expect(screen.getByRole("heading", { level: 1, name: t("team.families.guardian") })).toBeInTheDocument();
    expect(row("guardian", "The Author's Advocate")).toBeInTheDocument();
    expect(row("guardian", "The Plot Weaver")).toBeInTheDocument();
    expect(within(list("guardian")).queryByRole("button", { name: /^The Devil's Advocate/ })).toBeNull();
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("turns a Guardian off in the book with a file of its own, changes its mandate and its workflows, and shows the router task it is asked through", async () => {
    render(<Page family="guardians" />);
    await waitFor(() => expect(within(list("guardian")).getAllByRole("listitem")).toHaveLength(7));
    fireEvent.click(within(row("guardian", "The Continuity Guardian")).getByRole("switch"));
    await waitFor(() => expect(file("guardians/continuity-keeper.md")).toBeDefined());
    expect(parseTeamProfile("guardian", "continuity-keeper", file("guardians/continuity-keeper.md")!)).toMatchObject({ id: "guardian:continuity-keeper", family: "guardian", enabled: false });
    expect(file("guardians/continuity-keeper.md")).toMatch(/^---\ntype: guardian\n/);

    fireEvent.click(within(row("guardian", "The Author's Advocate")).getByRole("button", { name: /^The Author's Advocate/ }));
    const editor = await screen.findByLabelText(t("team.fields.mandate"));
    expect(screen.getByText(t("team.route.family", { task: t("routing.task.guardians") }))).toBeInTheDocument();
    fireEvent.change(editor, { target: { value: "Defends the quiet ending of every chapter." } });
    fireEvent.click(screen.getByRole("checkbox", { name: t("team.workflows.review") }));
    fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
    await waitFor(() => expect(file("guardians/authors-advocate.md")).toBeDefined());
    expect(parseTeamProfile("guardian", "authors-advocate", file("guardians/authors-advocate.md")!)).toMatchObject({ mandate: "Defends the quiet ending of every chapter.", workflows: ["review"], enabled: true });
  });

  it("moves the old profiles of the book and of the account in one go, and copies the old route to both families; a second look finds nothing to move", async () => {
    useSettingsStore.getState().patchSettings({
      wildcards: { version: 1, entries: [{ id: "wildcard:custom:hacker", slug: "hacker", text: OLD_HACKER, updatedAt: "2026-11-20T08:00:00.000Z" }] },
      taskRouting: { wildcards: { primary: { integrationId: "int-1", model: "model-a" }, fallbacks: [] } },
    });
    render(<Page family="provocateurs" />);
    const banner = await screen.findByText(t("team.migration.description", { book: 1, account: 1 }));
    expect(banner).toBeInTheDocument();
    // Until it is moved, the account's old voice is in force (B36) and read only.
    await waitFor(() => expect(within(row("provocateur", "The Hacker")).getByText(t("team.source.account"))).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: t("team.migration.move") }));
    await waitFor(() => expect(file("provocateurs/poet.md")).toBeDefined());
    expect(file("wildcards/poet.md")).toBeUndefined();
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].paths.sort()).toEqual(["provocateurs/poet.md", "wildcards/poet.md"]);
    expect(file("provocateurs/poet.md")).toMatch(/legacy_id: wildcard:poet/);
    expect(file("provocateurs/poet.md")).toMatch(/mood: nocturnal/);
    const settings = useSettingsStore.getState().settings;
    expect(accountTeamProfiles({ team: settings.team }).map((profile) => [profile.id, profile.legacyId])).toEqual([["provocateur:custom:hacker", "wildcard:custom:hacker"]]);
    expect(settings.wildcards?.entries?.[0]).toMatchObject({ id: "wildcard:custom:hacker", text: "", migratedTo: "team" });
    expect(settings.taskRouting?.provocateurs).toEqual(settings.taskRouting?.wildcards);
    expect(settings.taskRouting?.guardians).toEqual(settings.taskRouting?.wildcards);
    expect(mocks.saveSettings).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: t("team.migration.move") })).toBeNull());
    // The moved Poet is the book's, and changed like any other.
    await waitFor(() => expect(within(row("provocateur", "The Poet")).getByRole("switch")).not.toBeDisabled());
  });

  it("creates a Guardian of the author's own in the account, for every book, and lists it as the account's", async () => {
    render(<Page family="guardians" />);
    await waitFor(() => expect(within(list("guardian")).getAllByRole("listitem")).toHaveLength(7));
    fireEvent.click(screen.getByRole("button", { name: t("team.scope.account") }));
    await waitFor(() => expect(screen.getByRole("button", { name: t("team.scope.account") })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByRole("button", { name: t("team.guardian.new") }));
    fireEvent.change(await screen.findByLabelText(t("team.fields.name")), { target: { value: "The Harbour Master" } });
    fireEvent.change(screen.getByLabelText(t("team.fields.mandate")), { target: { value: "Defends the rules of the harbour." } });
    // A Guardian may know the secrets as the author does.
    expect(screen.getByLabelText(t("team.fields.secrets"))).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalled());
    const [entry] = useSettingsStore.getState().settings.team?.guardians?.entries ?? [];
    expect(entry.slug).toBe("the-harbour-master");
    expect(parseTeamProfile("guardian", entry.slug, entry.text)).toMatchObject({ family: "guardian", name: "The Harbour Master", mandate: "Defends the rules of the harbour." });
    await waitFor(() => expect(within(row("guardian", "The Harbour Master")).getByText(t("team.source.account"))).toBeInTheDocument());
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("imports an old voice's file into its family, and refuses one of the other family with the reason", async () => {
    render(<Page family="guardians" />);
    await waitFor(() => expect(within(list("guardian")).getAllByRole("listitem")).toHaveLength(7));
    const lawyer = new File(["---\ntype: wildcard\nid: wildcard:custom:lawyer\nname: The Lawyer\ngroup: sentinel\ndomain: maritime law\n---\n\nRead as a maritime lawyer.\n"], "lawyer.wildcard.md", { type: "text/markdown" });
    fireEvent.change(screen.getByLabelText(t("team.importLabel")), { target: { files: [lawyer] } });
    await waitFor(() => expect(file("guardians/lawyer.md")).toBeDefined());
    expect(parseTeamProfile("guardian", "lawyer", file("guardians/lawyer.md")!)).toMatchObject({ id: "guardian:custom:lawyer", family: "guardian", domain: "maritime law", legacyId: "wildcard:custom:lawyer" });
    const poet = new File(["---\ntype: provocateur\nid: provocateur:custom:bard\nname: The Bard\n---\n\nSing.\n"], "bard.provocateur.md", { type: "text/markdown" });
    fireEvent.change(screen.getByLabelText(t("team.importLabel")), { target: { files: [poet] } });
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", title: expect.stringContaining("is a Provocateur") })));
    expect(file("guardians/bard.md")).toBeUndefined();
  });
});
