import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pilotNext, PILOT_ACTION_IDS, type PilotAction, type PilotSummary } from "narrarium-engine";
import { PILOT_FIXTURES } from "narrarium-engine/testing";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import "@/i18n/pilot";
import { NextActionCard } from "@/components/autopilot/pilot/NextActionCard";
import { PilotPanel } from "@/components/autopilot/pilot/PilotPanel";
import { type PilotDialogRequest, dialogOfSearch, pilotDialogHref, pilotEffect, pilotWaitsOnAuthor, stageEndStop } from "@/autopilot/pilotModel";
import { needsYou } from "@/environment/needsYou";
import pilotEn from "@/i18n/locales/pilot.en";
import pilotIt from "@/i18n/locales/pilot.it";
import autopilotEn from "@/i18n/locales/autopilot.en";
import autopilotIt from "@/i18n/locales/autopilot.it";


function summaryOf(id: string): PilotSummary {
  const fixture = PILOT_FIXTURES.find((entry) => entry.id === id)!;
  return { next: pilotNext(fixture.input), progress: fixture.input.progress, plan: fixture.input.plan };
}

const renderCard = (pilot: PilotSummary, onDialog: (dialog: PilotDialogRequest) => unknown = () => undefined) => render(<MemoryRouter><NextActionCard bookId="book-1" pilot={pilot} onDialog={onDialog} /></MemoryRouter>);

beforeEach(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

describe("the next action card", () => {
  it("shows the engine's headline, one hint and ONE primary button with the engine's label, for every fixture, in both languages", async () => {
    for (const language of ["en", "it"] as const) {
      await i18n.changeLanguage(language);
      for (const fixture of PILOT_FIXTURES) {
        const pilot = summaryOf(fixture.id);
        const { container, unmount } = renderCard(pilot);
        const card = container.querySelector("[data-next-action]")!;
        expect(card.getAttribute("data-next-action"), fixture.id).toBe(fixture.primary);
        expect(within(card as HTMLElement).getByRole("heading").textContent, `${fixture.id} ${language}`).toBe(pilot.next.headline[language]);
        const primary = container.querySelector(`[data-pilot-action="${fixture.primary}"]`);
        if (["pause", "retry", "answer"].includes(fixture.primary)) expect(primary, `${fixture.id}: owned by the band and the panels`).toBeNull();
        else expect(primary?.textContent, `${fixture.id} ${language}`).toContain(pilot.next.primary.label[language]);
        expect(container.querySelectorAll("[data-pilot-action]").length, "primary plus at most three secondary").toBeLessThanOrEqual(4);
        unmount();
      }
    }
  });

  it("is the 37/37 state: «Design created: 37/37» and the Director decides the project and the missing chapters", () => {
    const { container } = renderCard(summaryOf("design-created-37"));
    expect(screen.getByRole("heading").textContent).toBe("Design created: 37/37 · waiting for validation");
    expect(container.querySelector("[data-pilot-action='decide-design-director-missing']")?.textContent).toBe("Let the Director decide the project and the missing chapters");
    expect(document.body.textContent).not.toMatch(/Resume the autopilot/);
  });

  it("opens the dialog an action needs, and leaves the rest to commands and links", () => {
    const opened: unknown[] = [];
    const { container } = renderCard(summaryOf("scripts-todo"), (dialog) => opened.push(dialog));
    fireEvent.click(container.querySelector("[data-pilot-action='start-scripts']")!);
    expect(opened).toEqual([{ kind: "stage", stage: "scripting-create", action: "start-scripts" }]);
    fireEvent.click(container.querySelector("[data-pilot-action='change-plan']")!);
    expect(opened[1]).toEqual({ kind: "plan", edit: true });
  });

  it("explains how the stage will run only when asked", () => {
    const { container } = renderCard(summaryOf("scripts-todo"));
    expect(container.querySelector("[data-stage-round]")).toBeNull();
    fireEvent.click(container.querySelector("[data-how-it-runs]")!);
    expect(container.querySelector("[data-stage-round='scripting-create']")).not.toBeNull();
  });
});

describe("the panel", () => {
  it("has three groups of two chips with counters, the state in words and the stop marker", () => {
    const fixture = PILOT_FIXTURES.find((entry) => entry.id === "stop-after")!;
    const pilot: PilotSummary = { next: pilotNext(fixture.input), progress: fixture.input.progress, plan: fixture.input.plan };
    const { container } = render(<MemoryRouter><PilotPanel bookId="book-1" pilot={pilot} onPlan={() => undefined} /></MemoryRouter>);
    expect(container.querySelectorAll("[data-stage-group]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-stage-chip]")).toHaveLength(6);
    expect(container.querySelector("[data-stage-chip='design-create'] [data-stage-counter]")?.textContent).toBe("37/37");
    expect(container.querySelector("[data-stage-chip='scripting-create']")?.getAttribute("aria-label")).toBe("Scripts · create: 0 of 37 created, not started");
    expect(container.querySelector("[data-stage-chip='design-validate'] [data-stops-here]")).not.toBeNull();
    expect(container.querySelector("[data-stage-chip='writing-validate']")?.getAttribute("href")).toBe("/app/books/book-1/writing");
    expect(container.querySelector("[data-pilot-plan-name]")?.textContent).toBe("The whole book on its own");
  });
});

describe("what an action does", () => {
  const action = (id: (typeof PILOT_ACTION_IDS)[number], stage: PilotAction["stage"] = "scripting-create"): PilotAction => ({ id, stage, label: { en: "", it: "" }, hint: { en: "", it: "" } });

  it("gives every action of the engine a command, a link or a dialog", () => {
    for (const id of PILOT_ACTION_IDS) expect(["command", "link", "dialog"], id).toContain(pilotEffect(action(id), "b").kind);
  });

  it("leads the dock and the hub to the live page, which opens the dialog the address names", () => {
    const href = pilotDialogHref("book-1", action("start-scripts"));
    expect(href).toBe("/app/books/book-1/autopilot?pilot=start-scripts&stage=scripting-create#pilot-next");
    expect(dialogOfSearch(href.split("#")[0].split("?")[1] ? `?${href.split("?")[1].split("#")[0]}` : "")).toEqual({ kind: "stage", stage: "scripting-create", action: "start-scripts" });
    expect(dialogOfSearch("?pilot=pause")).toBeNull();
  });

  it("says when the pilot waits on the author, and when a stop is a stage's end", () => {
    const waiting = summaryOf("design-created-37");
    expect(pilotWaitsOnAuthor(waiting.next, waiting)).toBe(true);
    const running = summaryOf("running");
    expect(pilotWaitsOnAuthor(running.next, running)).toBe(false);
    expect(stageEndStop({ status: "paused", pilot: { ...waiting, stoppedAt: { stage: "design-create", counts: { done: 37, total: 37, proposals: 0 } } } }, false)).toBe(true);
    expect(stageEndStop({ status: "paused", pilot: waiting }, false)).toBe(false);
  });

  it("puts the pilot first in «Needs you», with the engine's words", () => {
    const pilot = summaryOf("scripts-todo");
    const items = needsYou({ bookId: "book-1", counts: null, autopilot: null, pilot: { ...pilot, stoppedAt: { stage: "design-validate", counts: { done: 37, total: 37, proposals: 0 } } }, language: "en" });
    expect(items[0]).toMatchObject({ kind: "pilot", action: "start-scripts" });
    expect((items[0] as { label: string }).label).toBe(`${pilot.next.headline.en} — ${pilot.next.primary.label.en}`);
  });
});

describe("the texts", () => {
  const leaves = (tree: object, prefix = ""): Array<[string, string]> => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, String(value)] as [string, string]]));
  it("speak both languages with the same keys and placeholders, and no «Resume the autopilot» is left anywhere", () => {
    const en = new Map(leaves(pilotEn));
    const it = new Map(leaves(pilotIt));
    expect([...it.keys()].sort()).toEqual([...en.keys()].sort());
    const holes = (text: string) => [...text.matchAll(/\{\{\s*(\w+)/g)].map((match) => match[1]).sort();
    for (const [key, value] of en) expect(holes(it.get(key)!), key).toEqual(holes(value));
    for (const text of [...leaves(autopilotEn), ...leaves(autopilotIt), ...en, ...it].map(([, value]) => value)) expect(text).not.toMatch(/Resume the autopilot|Riprendi l'autopilot/);
    expect(leaves(autopilotEn).some(([key]) => key.startsWith("autopilot.roundDone") || key.startsWith("roundDone"))).toBe(false);
  });
});
