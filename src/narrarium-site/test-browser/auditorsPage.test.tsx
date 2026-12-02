import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocument } from "yaml";
import { AUDITOR_MAX_FINDINGS, EDITORIAL_EVALUATION_AUDITOR_ID, builtinAuditors } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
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
import { AuditorsPage } from "@/pages/AuditorsPage";
import { accessibilityProblems } from "./helpers/a11y";

// The Auditors of a book (§16): the twenty-one built-in ones (the Custodians among them), the author's changes and own auditors, and the book's evaluation
// style as the «Editorial evaluation» one. What the page writes goes into the book's working copy (`auditors/<slug>.md`), read and written by the engine.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

let local: LocalFirstBook;

function bookFile(language: string): { path: string; content: string } {
  return { path: "book.md", content: `---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: ${language}\ncanon: draft\n---\n\n# Book\n\nA harbor of glass.\n` };
}

async function openPage(language: "en" | "it" = "en") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [bookFile(language)]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/auditors`]}>
      <Routes><Route path="/app/books/:bookId/auditors" element={<AuditorsPage />} /></Routes>
    </MemoryRouter>,
  );
  return screen.findByRole("list", { name: t("auditors.list") }, { timeout: 20_000 });
}

const store = () => createBrowserBookStore(local.book, local.branch);
const frontmatterOf = (content: string) => parseDocument(/^---\n([\s\S]*?)\n---/.exec(content)![1]).toJSON() as Record<string, unknown>;
const editor = () => screen.getByRole("region", { name: t("auditors.editor") });

async function choose(list: HTMLElement, name: string) {
  fireEvent.click(within(list).getByText(name, { selector: "span" }));
  await waitFor(() => expect(within(editor()).getByRole("heading", { level: 2, name })).toBeInTheDocument());
}

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.reload.mockReset();
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the catalog of the auditors (%s)", (language) => {
  it("lists the twenty-one built-in auditors, the Custodians among them, and not the Devil's Advocate, which a note sends to the wildcards", async () => {
    const list = await openPage(language);
    const builtins = builtinAuditors(language);
    expect(builtins).toHaveLength(21);
    for (const auditor of builtins) expect(within(list).getAllByText(auditor.name, { selector: "span" }).length).toBeGreaterThan(0);
    for (const custodian of ["plot-keeper", "continuity-keeper", "secrets-knowledge-keeper", "timeline-causality-keeper", "characters-arcs-keeper", "voices-keeper", "author-identity-keeper", "universe-saga-keeper"]) {
      expect(within(list).getByText(builtins.find((auditor) => auditor.slug === custodian)!.name, { selector: "span" })).toBeInTheDocument();
    }
    expect(within(list).getAllByRole("listitem")).toHaveLength(21);
    expect(within(list).queryByText(/devil|diavolo/i)).not.toBeInTheDocument();
    expect(screen.getByText(t("auditors.devilsAdvocate"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("auditors.openWildcards") })).toHaveAttribute("href", `/app/books/${local.book.id}/provocateurs`);
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("shows the book's evaluation style as the «Editorial evaluation» auditor, with its criteria and a link to the evaluation style (A52, A53)", async () => {
    const list = await openPage(language);
    const editorial = builtinAuditors(language).find((auditor) => auditor.id === EDITORIAL_EVALUATION_AUDITOR_ID)!;
    const row = within(list).getByText(editorial.name, { selector: "span" }).closest("li")!;
    expect(within(row).getByText(t("auditors.origin.evaluation-style"))).toBeInTheDocument();
    await choose(list, editorial.name);
    expect(within(editor()).getByText(t("auditors.fromStyle"))).toBeInTheDocument();
    expect(within(editor()).getByRole("link", { name: t("auditors.openStyle") })).toHaveAttribute("href", `/app/books/${local.book.id}/evaluation-style`);
    // The criteria of the style (the scaffold's evaluation guidelines) are the auditor's, shown and not edited here.
    const criteria = within(editor()).getByRole("list", { name: t("auditors.fields.criteria") });
    expect(within(criteria).getAllByRole("listitem").length).toBeGreaterThan(2);
    expect(within(editor()).getByLabelText(t("auditors.fields.name"))).toBeDisabled();
  });

  it("describes where each auditor runs, and previews which ones a run would call and why the others are left out", async () => {
    await openPage(language);
    const preview = screen.getByRole("region", { name: t("auditors.preview.title") });
    fireEvent.change(within(preview).getByLabelText(t("auditors.preview.scope")), { target: { value: "scene" } });
    fireEvent.change(within(preview).getByLabelText(t("auditors.preview.mode")), { target: { value: "standalone" } });
    expect(within(preview).getByText(t("auditors.preview.calls", { count: 21 }))).toBeInTheDocument();
    fireEvent.change(within(preview).getByLabelText(t("auditors.preview.scope")), { target: { value: "saga" } });
    expect(within(preview).getByText(t("auditors.preview.calls", { count: 2 }))).toBeInTheDocument();
    expect(within(preview).getAllByText(t("auditors.preview.reasons.not_applicable"), { exact: false }).length).toBeGreaterThan(0);
  });
});

describe("changing the auditors of a book", () => {
  it("writes a change of a built-in auditor as a file with only what changed, and «Reset to default» deletes it after asking", async () => {
    const list = await openPage("en");
    await choose(list, "Grammar and syntax");
    const maxFindings = within(editor()).getByLabelText(t("auditors.fields.maxFindings")) as HTMLInputElement;
    expect(maxFindings.value).toBe("15");
    fireEvent.change(maxFindings, { target: { value: "5" } });
    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.save") }));

    await waitFor(async () => expect(await store().read("auditors/grammar-syntax.md")).not.toBeNull());
    const written = (await store().read("auditors/grammar-syntax.md"))!.content;
    expect(frontmatterOf(written)).toEqual({ type: "auditor", id: "auditor:grammar-syntax", max_findings: 5 });
    const row = () => within(list).getByText("Grammar and syntax", { selector: "span" }).closest("li")!;
    await waitFor(() => expect(within(row()).getByText(t("auditors.origin.changed"))).toBeInTheDocument());

    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.reset") }));
    const dialog = await screen.findByRole("dialog");
    expect(await store().read("auditors/grammar-syntax.md")).not.toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: t("auditors.resetDialog.confirm") }));
    await waitFor(async () => expect(await store().read("auditors/grammar-syntax.md")).toBeNull());
    await waitFor(() => expect(within(row()).getByText(t("auditors.origin.builtin"))).toBeInTheDocument());
    await waitFor(() => expect((within(editor()).getByLabelText(t("auditors.fields.maxFindings")) as HTMLInputElement).value).toBe("15"));
  });

  it("turns an auditor off without deleting it: the file says so, and the auditor stays in the list", async () => {
    const list = await openPage("en");
    const toggle = within(list).getByRole("switch", { name: t("auditors.toggle", { name: "Show, don't tell" }) });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    await waitFor(async () => expect(await store().read("auditors/show-dont-tell.md")).not.toBeNull());
    expect(frontmatterOf((await store().read("auditors/show-dont-tell.md"))!.content)).toEqual({ type: "auditor", id: "auditor:show-dont-tell", enabled: false });
    await waitFor(() => expect(within(list).getByRole("switch", { name: t("auditors.toggle", { name: "Show, don't tell" }) })).toHaveAttribute("aria-checked", "false"));
    const row = within(list).getByText("Show, don't tell", { selector: "span" }).closest("li")!;
    expect(within(row).getByText(t("auditors.state.off"))).toBeInTheDocument();
    expect(within(list).getAllByRole("listitem")).toHaveLength(21);
  });

  it("creates an auditor of the author's own, which keeps its file when turned off and is called where it applies", async () => {
    const list = await openPage("en");
    fireEvent.click(screen.getByRole("button", { name: t("auditors.actions.new") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(t("auditors.newDialog.name")), { target: { value: "Weather checker" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("auditors.actions.create") }));

    await waitFor(async () => expect(await store().read("auditors/weather-checker.md")).not.toBeNull());
    const created = frontmatterOf((await store().read("auditors/weather-checker.md"))!.content);
    expect(created).toMatchObject({ type: "auditor", id: "auditor:custom:weather-checker", name: "Weather checker", enabled: true, scopes: ["chapter", "scene"], content_types: ["prose"] });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(22));
    const row = within(list).getByText("Weather checker", { selector: "span" }).closest("li")!;
    expect(within(row).getByText(t("auditors.origin.custom"))).toBeInTheDocument();
    await waitFor(() => expect(within(editor()).getByRole("heading", { level: 2, name: "Weather checker" })).toBeInTheDocument());

    // Its mandate, then where it runs: the preview calls it for a scene of prose in the Audit.
    fireEvent.change(within(editor()).getByLabelText(t("auditors.fields.mandate")), { target: { value: "Check that the weather stays coherent within a day." } });
    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.save") }));
    await waitFor(async () => expect((await store().read("auditors/weather-checker.md"))!.content).toContain("Check that the weather stays coherent within a day."));
    const preview = screen.getByRole("region", { name: t("auditors.preview.title") });
    fireEvent.change(within(preview).getByLabelText(t("auditors.preview.scope")), { target: { value: "scene" } });
    fireEvent.change(within(preview).getByLabelText(t("auditors.preview.mode")), { target: { value: "standalone" } });
    const called = within(preview).getByRole("list", { name: t("auditors.preview.selected") });
    expect(within(called).getByText("Weather checker")).toBeInTheDocument();
    expect(within(preview).getByText(t("auditors.preview.calls", { count: 22 }))).toBeInTheDocument();

    // Off: the file and the profile stay.
    const weatherSwitch = within(list).getByRole("switch", { name: t("auditors.toggle", { name: "Weather checker" }) });
    await waitFor(() => expect(weatherSwitch).toBeEnabled());
    fireEvent.click(weatherSwitch);
    await waitFor(async () => expect(frontmatterOf((await store().read("auditors/weather-checker.md"))!.content)).toMatchObject({ enabled: false, name: "Weather checker" }));
    expect((await store().read("auditors/weather-checker.md"))!.content).toContain("Check that the weather stays coherent within a day.");
    await waitFor(() => expect(within(preview).getByText(t("auditors.preview.calls", { count: 21 }))).toBeInTheDocument());
  });

  it("duplicates an auditor as one of the author's own, with every field of its definition", async () => {
    const list = await openPage("en");
    await choose(list, "Dialogue and subtext");
    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.duplicate") }));
    await waitFor(async () => expect(await store().read("auditors/dialogue-subtext-copy.md")).not.toBeNull());
    const copy = frontmatterOf((await store().read("auditors/dialogue-subtext-copy.md"))!.content);
    const original = builtinAuditors("en").find((auditor) => auditor.slug === "dialogue-subtext")!;
    expect(copy).toMatchObject({ id: "auditor:custom:dialogue-subtext-copy", name: t("auditors.copyName", { name: original.name }), categories: original.categories, max_findings: original.maxFindings });
    expect((copy.criteria as unknown[]).length).toBe(original.criteria.length);
    await waitFor(() => expect(within(editor()).getByRole("heading", { level: 2, name: t("auditors.copyName", { name: original.name }) })).toBeInTheDocument());
    expect(AUDITOR_MAX_FINDINGS).toBe(50);
  });

  it("refuses to overwrite a change made elsewhere since it was opened, says so, and reloads on request", async () => {
    const list = await openPage("en");
    await choose(list, "Punctuation and typography");
    fireEvent.change(within(editor()).getByLabelText(t("auditors.fields.maxFindings")), { target: { value: "4" } });
    // Another tab changes the same auditor meanwhile.
    await store().commit([{ path: "auditors/punctuation-typography.md", content: "---\ntype: auditor\nid: auditor:punctuation-typography\nmax_findings: 9\n---\n", expectedHash: null }], "Another tab");
    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.save") }));
    expect(await within(editor()).findByText(t("auditors.errors.conflict"))).toBeInTheDocument();
    expect(frontmatterOf((await store().read("auditors/punctuation-typography.md"))!.content)).toMatchObject({ max_findings: 9 });
    fireEvent.click(within(editor()).getByRole("button", { name: t("auditors.actions.reload") }));
    await waitFor(() => expect((within(editor()).getByLabelText(t("auditors.fields.maxFindings")) as HTMLInputElement).value).toBe("9"));
    expect(within(editor()).queryByText(t("auditors.errors.conflict"))).not.toBeInTheDocument();
  });

  it("does not save a definition that cannot run, and says why next to the field", async () => {
    const list = await openPage("en");
    await choose(list, "Repetition and redundancy");
    fireEvent.change(within(editor()).getByLabelText(t("auditors.fields.maxFindings")), { target: { value: "80" } });
    expect(within(editor()).getByText(t("auditors.errors.maxFindings", { max: AUDITOR_MAX_FINDINGS }))).toBeInTheDocument();
    expect(within(editor()).getByRole("button", { name: t("auditors.actions.save") })).toBeDisabled();
  });
});
