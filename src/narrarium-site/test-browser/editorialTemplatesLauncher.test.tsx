import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, editorialTemplateRequest, resolveEditorialConfig, type EditorialRunRequest, type EditorialRunTemplate, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { upsertAccountTemplate } from "@/editorial/accountTemplates";
import { editorialPrefillOf } from "@/editorial/form";
import { editorialRunHref, readEditorialLink } from "@/editorial/links";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { MemoryRouter } from "react-router-dom";

// The picker of the launcher: «Start from a preset» lists the run presets that fit the kind of work, choosing one fills the form (which stays editable and remembers where it
// came from), and the request the launcher makes is the one the preset resolves to, on the part of the book chosen.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour")];
const MINE: EditorialRunTemplate = {
  id: "tpl-mine",
  name: "My tight loop",
  description: "",
  kinds: ["chapter-design"],
  request: { rounds: { count: 3, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: ["standard-general"], readerIdeaReview: false, auditors: [] }, targets: { score: 9 }, apply: "ask", objective: "Keep it tight." },
};

function show(props: Partial<EditorialRunDialogProps> = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  render(<MemoryRouter><EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={[]} team={builtinTeamProfiles("en")} readers={builtinReaderPersonas("en")} language="en" onStart={onStart} {...props} /></MemoryRouter>);
  return { onStart };
}

const picker = () => screen.getByLabelText(t("editorialTemplates.picker.label")) as HTMLSelectElement;
const optionIds = () => [...picker().options].map((option) => option.value).filter(Boolean);
const rounds = () => screen.getByLabelText(t("editorialRuns.dialog.rounds.count")) as HTMLSelectElement;
const preset = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) });
const choose = (id: string) => fireEvent.change(picker(), { target: { value: id } });

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, editorialTemplates: upsertAccountTemplate(undefined, MINE, new Date("2026-12-01T10:00:00Z")) } });
});
afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the preset picker of the launcher (%s)", (language) => {
  beforeEach(async () => { await act(async () => { await i18n.changeLanguage(language); }); });

  it("lists only the presets that fit the kind of work: the built-in ones, then the author's own", () => {
    show();
    expect(optionIds()).toEqual(["builtin-full", "builtin-light", "builtin-minimal", "tpl-mine"]);
    fireEvent.click(preset("chapter-writing"));
    expect(optionIds()).toEqual(["builtin-full", "builtin-light", "builtin-minimal"]);
    fireEvent.click(preset("finding-resolution"));
    expect(optionIds()).toEqual(["builtin-full"]);
  });
});

describe("choosing a preset", () => {
  it("fills the form with the preset, keeps everything editable, remembers the preset, and starts the request the preset resolves to", async () => {
    const { onStart } = show();
    fireEvent.change(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(t("editorialRuns.dialog.objective.label")), { target: { value: "my own words" } });
    choose("builtin-light");
    expect(picker().value).toBe("builtin-light");
    expect(rounds().value).toBe("2");
    expect(document.querySelector("[data-editorial-template-applied]")).toHaveTextContent(t("editorialTemplates.picker.applied", { name: "Light" }));
    // The part of the book and the objective the author wrote stay (the preset says none).
    expect((screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")) as HTMLSelectElement).value).toBe("2");
    expect((screen.getByLabelText(t("editorialRuns.dialog.objective.label")) as HTMLTextAreaElement).value).toBe("my own words");
    const readers = screen.getByRole("group", { name: t("editorialRuns.dialog.participants.readers") });
    expect([...readers.querySelectorAll<HTMLInputElement>("input:checked")].map((box) => box.id.split("-reader-")[1])).toEqual(["standard-general", "standard-plot"]);

    // Everything stays editable.
    fireEvent.change(rounds(), { target: { value: "3" } });
    fireEvent.change(rounds(), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.start") }));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    const request = onStart.mock.calls[0][0] as EditorialRunRequest;
    const light = editorialTemplateRequest({ id: "builtin-light", name: "Light", description: "", kinds: ["chapter-design"], request: {}, builtin: true }, "chapter-design", request.scope);
    expect(request.scope).toMatchObject({ kind: "chapter", ref: "chapter:2" });
    expect(request.objective).toBe("my own words");
    expect(request.rounds).toMatchObject({ count: light.rounds!.count, mode: light.rounds!.mode, readerRounds: light.rounds!.readerRounds });
    expect(request.participants).toMatchObject({ provocateurs: [], guardians: [], readers: light.participants!.readers });
    expect(request.participants!.auditors ?? []).toEqual([]);
    expect(request.research).toEqual({ enabled: false });
    // And what the engine makes of it is what the preset resolves to.
    const run = resolveEditorialConfig({ request, runId: "run-test0000001", now: "2026-12-01T10:00:00.000Z", createdBy: "author" });
    expect(run.problems).toEqual([]);
  });

  it("a preset of the author's own sets the mode, the rounds, the vote, the voices and the result, and its objective", async () => {
    const { onStart } = show();
    fireEvent.change(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), { target: { value: "1" } });
    choose("tpl-mine");
    expect(rounds().value).toBe("3");
    expect((screen.getByLabelText(t("editorialRuns.dialog.objective.label")) as HTMLTextAreaElement).value).toBe("Keep it tight.");
    expect((screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: t("editorialRuns.apply.ask.label") }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.start") }));
    await waitFor(() => expect(onStart).toHaveBeenCalled());
    const request = onStart.mock.calls[0][0] as EditorialRunRequest;
    const expected = editorialTemplateRequest(MINE, "chapter-design", request.scope);
    expect(request).toMatchObject({ preset: "chapter-design", objective: expected.objective, apply: "ask", targets: { score: 9 } });
    expect(request.rounds).toMatchObject(expected.rounds!);
    expect(request.participants).toMatchObject({ provocateurs: ["devils-advocate"], guardians: [], readers: ["standard-general"] });
  });

  it("changing the kind of work forgets the preset; «no preset» keeps the fields and forgets where they came from", () => {
    show();
    choose("tpl-mine");
    expect(picker().value).toBe("tpl-mine");
    fireEvent.click(preset("chapter-writing"));
    expect(picker().value).toBe("");
    expect(document.querySelector("[data-editorial-template-applied]")).toBeNull();
    fireEvent.click(preset("chapter-design"));
    choose("tpl-mine");
    choose("");
    expect(picker().value).toBe("");
    expect(rounds().value).toBe("3");
  });

  it("says how many participants of the preset the book does not offer, and leaves them out", () => {
    // A book whose panel of readers has none of the readers of the preset.
    show({ readers: builtinReaderPersonas("en").filter((reader) => reader.slug !== "standard-plot") });
    choose("builtin-light");
    expect(document.querySelector("[data-editorial-template-applied]")).toHaveTextContent(t("editorialTemplates.picker.left", { count: 1 }));
  });

  it("opens already filled when a link names the preset, and ignores one that does not fit the kind of work", () => {
    const link = readEditorialLink(new URL(editorialRunHref("book-1", { preset: "chapter-design", template: "builtin-minimal" }), "http://x").search)!;
    expect(link.template).toBe("builtin-minimal");
    const prefill = editorialPrefillOf(link, { entries: ENTRIES, chapters: [] })!;
    expect(prefill.template).toBe("builtin-minimal");
    show({ prefill });
    expect(picker().value).toBe("builtin-minimal");
    expect(rounds().value).toBe("1");
    cleanup();
    show({ prefill: { preset: "chapter-writing", template: "tpl-mine" } });
    expect(picker().value).toBe("");
  });

  it("the redo mode and the loop for several chapters have the picker too", () => {
    show({ redo: { targets: [{ kind: "entry", number: 1 }], last: null }, onStartRedo: vi.fn(async () => ({})), onStart: undefined } as Partial<EditorialRunDialogProps>);
    expect(picker()).toBeInTheDocument();
    choose("builtin-minimal");
    expect(rounds().value).toBe("1");
    cleanup();
    show({ onStartMany: vi.fn(async () => ({})) });
    expect(picker()).toBeInTheDocument();
  });
});
