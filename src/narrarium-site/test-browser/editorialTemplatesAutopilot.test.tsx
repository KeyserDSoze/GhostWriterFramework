import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BRIEF, DEFAULT_OPTIONS, builtinEditorialTemplates, createAutopilotState, type AutopilotState, type EditorialRunTemplate } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ estimateState: null as unknown }));

vi.mock("@/autopilot/useBookFiles", () => ({ useBookFiles: () => ({ files: new Map(), failed: false }) }));
vi.mock("@/autopilot/useRunEstimate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/useRunEstimate")>()),
  useRunEstimateSources: () => ({
    sources: { book: { read: true, directorFile: true, directorRounds: 2, context: {}, designWritten: false, outline: { entries: 4, lastChapter: 4, words: 400 } }, ai: null, aiFrom: "browser", activities: [], state: mocks.estimateState, chapters: null, canonEntries: 0, currency: "USD" },
    reading: false,
    server: { status: "idle" },
    host: "browser",
  }),
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { SetupCard } from "@/components/autopilot/config/SetupCard";
import { EMPTY_OUTLINE_BRIEF } from "@/autopilot/outlineBrief";
import { upsertAccountTemplate } from "@/editorial/accountTemplates";
import { autopilotMappingOfTemplate } from "@/editorial/templateAutopilot";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// «Use a preset for the reviews» in the autopilot's configuration: a lighter review is a run preset. The settings of a preset that the autopilot's own review has an
// equivalent for are set in the fields; the rest is said and ignored.

const T0 = "2026-11-26T10:00:00.000Z";
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: T0 };
const FORM = { outline: { brief: EMPTY_OUTLINE_BRIEF, chapters: 4, lastChapter: 4, readable: true, loaded: true, reload: vi.fn() }, tab: "review", onTab: vi.fn(), onReset: vi.fn(), profiles: null };
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const runtime = { start: vi.fn(async () => undefined), configure: vi.fn(async () => undefined) };
const run = vi.fn(async (_name: string, action: (runtime: unknown, bookId: string) => Promise<unknown>) => { await action(runtime, BOOK.id); return true; });
const state = (options: Record<string, unknown> = {}) => ({ ...createAutopilotState(new Date(T0), { ...DEFAULT_BRIEF, idea: "A glass harbor" }), options: { ...DEFAULT_OPTIONS, ...options } }) as AutopilotState;
const builtin = (id: string): EditorialRunTemplate => builtinEditorialTemplates("en").find((entry) => entry.id === id)!;

const MINE: EditorialRunTemplate = {
  id: "tpl-mine",
  name: "My review",
  description: "",
  kinds: ["chapter-writing"],
  request: { rounds: { count: 3, readerRounds: 2 }, targets: { score: 9 }, participants: { readers: ["standard-general"], auditors: ["style-check"], provocateurs: ["devils-advocate"], guardians: [] }, limits: { maxCalls: 80 }, apply: "ask", objective: "Careful." },
};

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  mocks.estimateState = null;
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, editorialTemplates: upsertAccountTemplate(undefined, MINE, new Date(T0)) } });
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("what a run preset means for the autopilot's review", () => {
  it("Complete says nothing the autopilot uses; Light turns the readers on for two, the specialists off, two rounds and the readers in the first one", () => {
    const full = autopilotMappingOfTemplate(builtin("builtin-full"));
    expect(full).toEqual({ review: {}, options: {}, used: [], ignored: [] });
    const light = autopilotMappingOfTemplate(builtin("builtin-light"));
    expect(light.review).toEqual({ rounds: "2", readerRounds: "1" });
    expect(light.options).toEqual({ readers: true, maxReaders: 2, specialists: false });
    expect(light.readers).toBe(2);
    expect(light.used).toEqual(["rounds", "readers", "readerRounds", "specialists"]);
    expect(light.ignored).toEqual([]);
  });

  it("Minimal turns the readers and the specialists off, with one round", () => {
    const minimal = autopilotMappingOfTemplate(builtin("builtin-minimal"));
    expect(minimal.review).toEqual({ rounds: "1" });
    expect(minimal.options).toEqual({ readers: false, specialists: false });
  });

  it("a preset of the author's maps the vote, the rounds and the readers, and says what the autopilot ignores", () => {
    const mine = autopilotMappingOfTemplate(MINE);
    expect(mine.review).toEqual({ target: "9", rounds: "3", readerRounds: "2" });
    expect(mine.options).toEqual({ readers: true, maxReaders: 1, specialists: true });
    expect(mine.ignored).toEqual(["provocateurs", "limits", "apply", "objective"]);
  });
});

describe("the chooser in the configuration of the autopilot", () => {
  function openForm(options: Record<string, unknown> = {}) {
    render(<MemoryRouter><SetupCard book={BOOK} state={state(options)} {...FORM} running={false} busy={false} disabled={false} run={run as never} /></MemoryRouter>);
  }
  const chooser = () => document.querySelector<HTMLElement>("[data-autopilot-template]")!;

  it("lists the presets made for writing chapters and applies the one chosen to the fields of the review and the options, saying what was used and what was ignored", async () => {
    openForm({ readers: false, specialists: true, maxReaders: 4 });
    await screen.findByLabelText(t("autopilot.review.target.label"));
    const select = within(chooser()).getByLabelText(t("editorialTemplates.autopilot.label")) as HTMLSelectElement;
    expect([...select.options].map((option) => option.value).filter(Boolean)).toEqual(["builtin-full", "builtin-light", "builtin-minimal", "tpl-mine"]);

    fireEvent.change(select, { target: { value: "builtin-light" } });
    fireEvent.click(within(chooser()).getByRole("button", { name: t("editorialTemplates.autopilot.apply") }));
    expect((screen.getByLabelText(t("autopilot.review.rounds.label")) as HTMLInputElement).value).toBe("2");
    expect((screen.getByLabelText(t("autopilot.review.readerRounds.label")) as HTMLInputElement).value).toBe("1");
    expect(screen.getByLabelText(t("autopilot.setup.maxReaders"))).toHaveValue(2);
    expect(screen.getByRole("switch", { name: t("autopilot.setup.readers") })).toBeChecked();
    expect(screen.getByRole("switch", { name: t("autopilot.setup.specialists") })).not.toBeChecked();
    expect(within(chooser()).getByRole("status")).toHaveTextContent(t("editorialTemplates.autopilot.applied", { name: "Light" }));

    fireEvent.change(select, { target: { value: "tpl-mine" } });
    fireEvent.click(within(chooser()).getByRole("button", { name: t("editorialTemplates.autopilot.apply") }));
    expect((screen.getByLabelText(t("autopilot.review.target.label")) as HTMLInputElement).value).toBe("9");
    const status = within(chooser()).getByRole("status");
    expect(status).toHaveTextContent(t("editorialTemplates.autopilot.ignored", { list: ["the Provocateurs", "the limits of calls and money", "what happens to the result", "the objective"].join(", ") }));
  });

  it("applies Minimal: the readers are off", async () => {
    openForm({ readers: true });
    await screen.findByLabelText(t("autopilot.review.target.label"));
    fireEvent.change(within(chooser()).getByLabelText(t("editorialTemplates.autopilot.label")), { target: { value: "builtin-minimal" } });
    fireEvent.click(within(chooser()).getByRole("button", { name: t("editorialTemplates.autopilot.apply") }));
    expect(screen.getByRole("switch", { name: t("autopilot.setup.readers") })).not.toBeChecked();
    expect((screen.getByLabelText(t("autopilot.review.rounds.label")) as HTMLInputElement).value).toBe("1");
  });
});
