import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinSquads, builtinTeamProfiles, type OutlineChapterEntry } from "narrarium-engine";
import { roster } from "./helpers/squadsRoster";

// WP6: the Studio launcher's Squad block: a squad of the kind of work's family fills rounds, who takes part and the targets; every setting stays under «Customize», open while no squad is chosen.

const mocks = vi.hoisted(() => ({ squads: null as unknown }));
vi.mock("@/squads/useSquads", () => ({ useSquads: () => ({ loaded: mocks.squads, error: null, reload: vi.fn(), save: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }) }));
vi.mock("@/squads/roster", () => ({ useSquadRoster: () => ({ roster: roster({ readers: builtinReaderPersonas("en").map((reader) => ({ slug: reader.slug, name: reader.name, enabled: true })) }), error: null, reload: vi.fn() }) }));
vi.mock("@/components/squads/RoundExplainer", () => ({ RoundExplainer: ({ squadId }: { squadId: string }) => <section data-explainer={squadId}>explainer</section> }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import "@/i18n/squadRound";
import { EditorialRunDialog } from "@/components/editorial/EditorialRunDialog";
import { applySquadToForm, squadFamilyOfPreset } from "@/editorial/squadForm";
import { initialRunForm, type EditorialFormContext } from "@/editorial/form";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate")];
const context: EditorialFormContext = { entries: ENTRIES, chapters: [], team: builtinTeamProfiles("en"), readers: builtinReaderPersonas("en") };

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.squads = { squads: builtinSquads("en"), defaults: {}, problems: [], hashes: {}, defaultsHash: null };
});
afterEach(() => cleanup());

describe("the form a squad fills", () => {
  it("knows the family of a kind of work", () => {
    expect(squadFamilyOfPreset("chapter-design")).toBe("design");
    expect(squadFamilyOfPreset("chapter-scripting")).toBe("scripting");
    expect(squadFamilyOfPreset("chapter-writing")).toBe("writing");
    expect(squadFamilyOfPreset("version-comparison")).toBeNull();
  });

  it("takes rounds and who takes part from the squad and leaves the kind of work, the mode and the objective", () => {
    const form = { ...initialRunForm(context, "chapter-design"), objective: "Darker.", rounds: "9" };
    const minimal = builtinSquads("en").find((entry) => entry.id === "builtin-design-minimal")!;
    const next = applySquadToForm(form, minimal, roster(), context, "en")!;
    expect(next.rounds).toBe(String(minimal.create.round.count));
    expect(next.readers).toEqual([]);
    expect(next.preset).toBe("chapter-design");
    expect(next.objective).toBe("Darker.");
    const writing = builtinSquads("en").find((entry) => entry.id === "builtin-writing-complete")!;
    expect(applySquadToForm(form, writing, roster(), context, "en")).toBeNull();
  });
});

describe.each(["en", "it"] as const)("the Studio launcher (%s)", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("offers the squads of the kind of work, fills the form from the one chosen and closes Customize, which can be opened again", async () => {
    render(
      <MemoryRouter>
        <EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={[]} team={builtinTeamProfiles("en")} readers={builtinReaderPersonas("en")} language="en" onStart={vi.fn(async () => ({}))} />
      </MemoryRouter>,
    );
    const dialog = screen.getByRole("dialog");
    const select = await within(dialog).findByLabelText(t("studioSquad.label"), {}, { timeout: 5000 });
    const customize = dialog.querySelector("[data-editorial-customize]") as HTMLElement;
    expect(customize).toHaveAttribute("data-editorial-customize", "open");
    const names = [...(select as HTMLSelectElement).options].map((option) => option.textContent);
    expect(names).toHaveLength(1 + 3);
    fireEvent.change(select, { target: { value: "builtin-design-minimal" } });
    await waitFor(() => expect(customize).toHaveAttribute("data-editorial-customize", "closed"));
    expect(dialog.querySelector("[data-explainer='builtin-design-minimal']")).not.toBeNull();
    expect(dialog.querySelector("[data-editorial-squad-applied]")).toHaveTextContent(t("studioSquad.applied", { name: builtinSquads("en").find((entry) => entry.id === "builtin-design-minimal")!.name }));
    const toggle = within(dialog).getByRole("button", { name: t("studioSquad.customize") });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(customize).toHaveAttribute("data-editorial-customize", "open");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
