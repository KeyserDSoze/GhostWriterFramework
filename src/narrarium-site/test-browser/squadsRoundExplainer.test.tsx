import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinSquads, duplicateSquad, type PilotStageId } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/squads";
import { RoundExplainer } from "@/components/squads/RoundExplainer";
import { accessibilityProblems } from "./helpers/a11y";
import { roster } from "./helpers/squadsRoster";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

function explain(language: "en" | "it", props: { stage?: PilotStageId; squadId?: string; units?: number; compact?: boolean; squad?: ReturnType<typeof duplicateSquad> | null; rosterOverrides?: Parameters<typeof roster>[0] } = {}) {
  const squads = builtinSquads(language);
  return render(
    <MemoryRouter>
      <RoundExplainer bookId="book-1" stage={props.stage ?? "scripting-create"} squadId={props.squadId ?? "builtin-scripting-complete"} units={props.units ?? 1} roster={roster({ language, ...(props.rosterOverrides ?? {}) })} squads={squads} {...(props.compact ? { compact: true } : {})} {...(props.squad !== undefined ? { squad: props.squad } : {})} />
    </MemoryRouter>,
  );
}

beforeEach(async () => { await i18n.changeLanguage("en"); });
afterEach(async () => { cleanup(); await i18n.changeLanguage("en"); });

describe.each(["en", "it"] as const)("the round explainer (%s)", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("is a section named by its title, with the lines as a real list and the estimate as a status", () => {
    explain(language);
    const section = screen.getByRole("region", { name: new RegExp(t("squads.stage.scripting-create")) });
    expect(section).toHaveAttribute("data-round-explainer", "scripting-create");
    const list = within(section).getByRole("list", { name: "" , hidden: false });
    expect(list).toBeTruthy();
    const roles = [...section.querySelectorAll("[data-role]")].map((item) => item.getAttribute("data-role"));
    expect(roles).toEqual(expect.arrayContaining(["makes", "discusses", "votes", "checks", "decides", "target", "rounds"]));
    expect(section.querySelector("[data-round-estimate]")).toHaveAttribute("role", "status");
    expect(accessibilityProblems()).toEqual([]);
  });

  it("names the people of the book in the lines", () => {
    explain(language);
    const text = screen.getByRole("region").textContent ?? "";
    for (const name of ["Dante", "Nora"]) expect(text).toContain(name);
    // The three first readers switched on.
    for (const name of ["Anna", "Marco", "Luca"]) expect(text).toContain(name);
  });

  it("says in words that nobody votes and nobody checks for the Minimal squad, and fits in a compact card", () => {
    explain(language, { squadId: "builtin-scripting-minimal" });
    const text = screen.getByRole("region").textContent ?? "";
    expect(text).toMatch(language === "en" ? /No readers vote/ : /Nessun lettore vota/);
    expect(text).toMatch(language === "en" ? /No auditors/ : /Nessun revisore/);
    expect(screen.getByRole("region").querySelector("[data-round-warnings]")).toBeNull();
  });

  it("says nothing about the room in the writing create now that the room is on in this version, as in the validation", () => {
    explain(language, { stage: "writing-create", squadId: "builtin-writing-complete" });
    expect(screen.getByRole("region").querySelector("[data-round-warnings]")).toBeNull();
    cleanup();
    explain(language, { stage: "writing-validate", squadId: "builtin-writing-complete" });
    expect(screen.getByRole("region").querySelector("[data-round-warnings]")).toBeNull();
  });

  it("shows an estimate in calls (a range) and says when no price is known", () => {
    explain(language, { units: 4 });
    const estimate = screen.getByRole("region").querySelector("[data-round-estimate]")!.textContent ?? "";
    expect(estimate).toMatch(/\d+–\d+/);
    expect(estimate).toContain(t("squads.round.unpriced"));
    expect(estimate).toContain(t("squads.round.units", { count: 4 }));
  });

  it("is one short paragraph when compact: no list", () => {
    explain(language, { compact: true });
    const section = screen.getByRole("region");
    expect(section.querySelector("ul[data-round-lines]")).toBeNull();
    expect(section.querySelector("[data-round-text]")).not.toBeNull();
  });

  it("describes an unsaved squad as it stands, not the saved one", () => {
    const base = builtinSquads(language).find((squad) => squad.id === "builtin-design-minimal")!;
    const draft = duplicateSquad(base, { id: "sq-00000001", name: "Mine" });
    draft.create.readers = { mode: "auto", count: 2 };
    explain(language, { stage: "design-create", squadId: draft.id, squad: draft });
    const text = screen.getByRole("region").textContent ?? "";
    expect(text).toContain("Mine");
    expect(text).toContain("Anna");
    expect(text).toContain("Marco");
  });

  it("names the stand-in when the squad does not exist any more, and the loading state while the book is read", () => {
    render(<MemoryRouter><RoundExplainer bookId="book-1" stage="design-create" squadId="sq-gone" fallbackSquadId="builtin-design-complete" units={1} roster={roster({ language })} squads={builtinSquads(language)} /></MemoryRouter>);
    expect(screen.getByText(t("squads.round.unknownSquad"))).toBeInTheDocument();
    cleanup();
    render(<MemoryRouter><RoundExplainer bookId="book-1" stage="design-create" squadId="builtin-design-complete" units={1} roster={null} squads={builtinSquads(language)} /></MemoryRouter>);
    expect(screen.getByRole("status")).toHaveTextContent(t("squads.round.loading"));
  });
});

describe("on a phone", () => {
  it("shows the first line and a button that opens the rest", () => {
    explain("en");
    const lines = [...screen.getByRole("region").querySelectorAll("[data-role]")];
    expect(lines.slice(1).every((line) => line.className.includes("hidden sm:flex"))).toBe(true);
    const button = screen.getByRole("button", { name: t("squads.round.show") });
    expect(button.className).toMatch(/min-h-11/);
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: t("squads.round.hide") })).toHaveAttribute("aria-expanded", "true");
    expect([...screen.getByRole("region").querySelectorAll("[data-role]")].every((line) => !line.className.includes("hidden"))).toBe(true);
  });
});
