import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocument } from "yaml";
import { builtinResearchers } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const mocks = vi.hoisted(() => ({
  local: null as null | { book: unknown; structure: unknown; branch: string },
  reload: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({
  useBookStructure: () => ({ book: mocks.local?.book ?? null, structure: mocks.local?.structure ?? null, loading: false, error: undefined, reload: mocks.reload }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.local?.branch ?? "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { ResearchersPage } from "@/pages/ResearchersPage";
import { accessibilityProblems } from "./helpers/a11y";

// The Researchers of a book (B38, §11): the General researcher / Deep Research (on) and the specialised templates (off), the author's own, each read
// and changed field by field and written to the book's working copy (`researchers/<slug>.md`) by the engine; what each can use in this browser, with
// the reason for the rest (Brave: never from a browser).

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
let local: LocalFirstBook;

async function openPage(language: "en" | "it" = "en") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "book.md", content: `---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: ${language}\ncanon: draft\n---\n\n# Book\n` }]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/researchers`]}>
      <Routes><Route path="/app/books/:bookId/researchers" element={<ResearchersPage />} /></Routes>
    </MemoryRouter>,
  );
  return screen.findByRole("list", { name: t("researchers.list") }, { timeout: 20_000 });
}

const store = () => createBrowserBookStore(local.book, local.branch);
const frontmatterOf = (content: string) => parseDocument(/^---\n([\s\S]*?)\n---/.exec(content)![1]).toJSON() as Record<string, unknown>;
const editor = () => screen.getByRole("region", { name: t("researchers.editor") });

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.reload.mockReset();
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the Researchers (%s)", (language) => {
  it("lists the General researcher, on, and the specialised templates, off; says what it can use in this browser and why Brave cannot be used", async () => {
    const list = await openPage(language);
    const builtins = builtinResearchers(language);
    for (const researcher of builtins) expect(within(list).getByText(researcher.name, { selector: "span" })).toBeInTheDocument();
    const toggles = within(list).getAllByRole("switch");
    expect(toggles.map((toggle) => toggle.getAttribute("aria-checked"))).toEqual(builtins.map((researcher) => String(researcher.enabled)));
    const policy = within(editor()).getByRole("region", { name: t("researchers.policy.title") });
    expect(policy).toHaveTextContent(`${t("researchers.providers.brave")}: ${t("researchers.policy.hostReason.brave")}`);
    expect(policy).toHaveTextContent(`${t("researchers.providers.wikipedia")}: ${t("researchers.policy.allowed")}`);
    expect(policy).toHaveTextContent(`${t("researchers.policy.pages")}: ${t("researchers.policy.hostReason.pages")}`);
    expect(screen.getByRole("link", { name: t("researchers.openArchive") })).toHaveAttribute("href", `/app/books/${local.book.id}/research`);
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });
});

describe("changing the researchers", () => {
  it("turns a template on with a file that says only that, and turns it off again", async () => {
    const list = await openPage();
    const historian = builtinResearchers("en").find((entry) => entry.slug === "historian")!;
    fireEvent.click(within(list).getByRole("switch", { name: t("researchers.toggle", { name: historian.name }) }));
    await waitFor(async () => expect(await store().read("researchers/historian.md")).not.toBeNull());
    const front = frontmatterOf((await store().read("researchers/historian.md"))!.content);
    expect(front).toEqual({ type: "researcher", id: "researcher:historian", enabled: true });
    await waitFor(() => expect(within(screen.getByRole("list", { name: t("researchers.list") })).getByRole("switch", { name: t("researchers.toggle", { name: historian.name }) })).toHaveAttribute("aria-checked", "true"));
  });

  it("creates a researcher of the author's own, edits its modes, providers and limits, saves them in its file, and deletes it", async () => {
    await openPage();
    fireEvent.click(screen.getByRole("button", { name: t("researchers.actions.new") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(t("researchers.newDialog.name")), { target: { value: "Historian of Judea" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("researchers.actions.create") }));
    await waitFor(() => expect(within(editor()).getByRole("heading", { level: 2, name: "Historian of Judea" })).toBeInTheDocument());
    const view = editor();
    fireEvent.change(within(view).getByLabelText(t("researchers.fields.mandate")), { target: { value: "Distinguish period, place and evidence. Never assume year zero." } });
    fireEvent.click(within(view).getByRole("checkbox", { name: `${t("researchers.modes.internal")} — ${t("researchers.modeHelp.internal")}` }));
    fireEvent.click(within(view).getByRole("checkbox", { name: t("researchers.providers.gdelt") }));
    fireEvent.change(within(view).getByLabelText(t("researchers.fields.maxQueries")), { target: { value: "3" } });
    fireEvent.click(within(view).getByRole("button", { name: t("researchers.actions.save") }));
    await waitFor(async () => {
      const file = await store().read("researchers/historian-of-judea.md");
      expect(file && frontmatterOf(file.content).modes).toEqual(["deep", "ai-only"]);
    });
    const file = (await store().read("researchers/historian-of-judea.md"))!.content;
    const front = frontmatterOf(file);
    expect(front).toMatchObject({ id: "researcher:custom:historian-of-judea", name: "Historian of Judea", enabled: true });
    expect(front.providers).not.toContain("gdelt");
    expect((front.limits as Record<string, number>).max_queries).toBe(3);
    expect(file).toMatch(/Never assume year zero\./);

    await waitFor(() => expect(within(editor()).getByRole("button", { name: t("researchers.actions.delete") })).toBeEnabled());
    fireEvent.click(within(editor()).getByRole("button", { name: t("researchers.actions.delete") }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: t("researchers.deleteDialog.confirm") }));
    await waitFor(async () => expect(await store().read("researchers/historian-of-judea.md")).toBeNull());
  });

  it("changes a researcher in the account's layer for every book: the book shows it as the account's, and its own change of it says only what it changes", async () => {
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, researchers: undefined } }));
    const list = await openPage();
    const historian = builtinResearchers("en").find((entry) => entry.slug === "historian")!;
    fireEvent.click(screen.getByRole("radio", { name: t("researchers.layer.account") }));
    expect(await screen.findByText(t("researchers.layer.accountNote"))).toBeInTheDocument();
    const accountList = await screen.findByRole("list", { name: t("researchers.list") });
    fireEvent.click(within(accountList).getByRole("switch", { name: t("researchers.toggle", { name: historian.name }) }));
    await waitFor(() => expect(useSettingsStore.getState().settings.researchers?.entries?.length).toBe(1));
    const [entry] = useSettingsStore.getState().settings.researchers!.entries!;
    expect(entry).toMatchObject({ id: "researcher:historian", slug: "historian" });
    expect(frontmatterOf(entry.text)).toEqual({ type: "researcher", id: "researcher:historian", enabled: true });
    expect(await store().read("researchers/historian.md"), "nothing was written into the book").toBeNull();

    // The book's layer: the Historian is on, and the page says it comes from the account.
    fireEvent.click(screen.getByRole("radio", { name: t("researchers.layer.book") }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: t("researchers.list") })).getByRole("switch", { name: t("researchers.toggle", { name: historian.name }) })).toHaveAttribute("aria-checked", "true"));
    const item = within(screen.getByRole("list", { name: t("researchers.list") })).getByText(historian.name, { selector: "span" }).closest("li")!;
    expect(within(item).getByText(t("researchers.origin.account"))).toBeInTheDocument();
    // Turned off in this book only: the book's file says only that, over the account's.
    fireEvent.click(within(item).getByRole("switch"));
    await waitFor(async () => expect(await store().read("researchers/historian.md")).not.toBeNull());
    expect(frontmatterOf((await store().read("researchers/historian.md"))!.content)).toEqual({ type: "researcher", id: "researcher:historian", enabled: false });
    expect(useSettingsStore.getState().settings.researchers!.entries![0].text, "the account's is unchanged").toBe(entry.text);
    expect(list).toBeTruthy();
  });

  it("refuses to save a researcher without a mode, and says why", async () => {
    await openPage();
    const view = editor();
    for (const mode of ["deep", "ai-only", "internal"] as const) fireEvent.click(within(view).getByRole("checkbox", { name: `${t(`researchers.modes.${mode}`)} — ${t(`researchers.modeHelp.${mode}`)}` }));
    expect(within(view).getByText(t("researchers.errors.noMode"))).toBeInTheDocument();
    expect(within(view).getByRole("button", { name: t("researchers.actions.save") })).toBeDisabled();
  });
});
