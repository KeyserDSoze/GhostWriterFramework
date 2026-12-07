import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { PageTrail } from "@/components/layout/PageTrail";
import { bookMenuGroups } from "@/components/layout/bookMenu";
import { TeamHubPage } from "@/pages/TeamHubPage";
import teamHubEn from "@/i18n/locales/teamHub.en";
import teamHubIt from "@/i18n/locales/teamHub.it";

const ROOT = "/app/books/book-1";
const t = (key: string) => i18n.t(key) as string;
const members = bookMenuGroups("book-1").find((group) => group.id === "team")?.items[0]?.members ?? [];

function team() {
  return render(<MemoryRouter initialEntries={[`${ROOT}/team`]}><Routes><Route path="/app/books/:bookId/team" element={<TeamHubPage />} /></Routes></MemoryRouter>);
}

beforeEach(async () => { await i18n.changeLanguage("en"); });
afterEach(async () => { cleanup(); await i18n.changeLanguage("en"); });

describe("the Team page", () => {
  it("opens each of the nine members of the team from one page, in four sections, each with a line that says what it is", () => {
    team();
    expect(screen.getByRole("heading", { level: 1, name: "Team" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Steering", "Writing", "Challenge and defend", "Evaluation"]);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(9);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["director", "brainstormer", "ghostwriters", "researchers", "provocateurs", "guardians", "auditors", "evaluation-style", "simulated-readers"].map((id) => `${ROOT}/${id}`));
    for (const link of links) {
      expect(link.className).toMatch(/min-h-11/);
      expect(link.textContent?.length ?? 0).toBeGreaterThan(30);
    }
  });

  it("lists exactly the members the menu model holds under Team: the page and the menu cannot disagree", () => {
    team();
    const model = bookMenuGroups("book-1").find((group) => group.id === "team")?.items[0]?.members?.map((member) => member.href).sort();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href")).sort()).toEqual(model);
  });

  it("has a description in both languages for every member, and the Italian is not the English", () => {
    expect(Object.keys(teamHubEn.teamHub.members).sort()).toEqual(Object.keys(teamHubIt.teamHub.members).sort());
    expect(Object.keys(teamHubEn.teamHub.members).sort()).toEqual(members.map((member) => member.id).sort());
    for (const id of Object.keys(teamHubEn.teamHub.members) as Array<keyof typeof teamHubEn.teamHub.members>) expect(teamHubIt.teamHub.members[id]).not.toBe(teamHubEn.teamHub.members[id]);
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    team();
    expect(screen.getByRole("heading", { level: 1, name: "Squadra" })).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Direttore/ })).getByText(/Ti sostituisce/)).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Guida", "Scrittura", "Mettere alla prova e difendere", "Valutazione"]);
  });
});

describe("where am I, on a page under another", () => {
  const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><PageTrail /></MemoryRouter>);

  it("shows the Team above a member of the team, as a link, and the member as the current page", () => {
    at(`${ROOT}/guardians`);
    const trail = screen.getByRole("navigation", { name: t("nav.trail") });
    expect(within(trail).getByRole("link", { name: "Team" })).toHaveAttribute("href", `${ROOT}/team`);
    expect(within(trail).getByText(t("routing.task.guardians"))).toHaveAttribute("aria-current", "page");
  });

  it("shows the Studio above the run presets", () => {
    at(`${ROOT}/planning/presets`);
    expect(within(screen.getByRole("navigation", { name: t("nav.trail") })).getByRole("link", { name: t("nav.studio") })).toHaveAttribute("href", `${ROOT}/planning/studio`);
  });

  it.each([`${ROOT}/team`, `${ROOT}/planning`, `${ROOT}/chapters/001-start`, `${ROOT}/audit`, "/app/settings", "/app/books"])("shows nothing on %s, which the menu marks itself", (path) => {
    const view = at(path);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("is named in Italian", async () => {
    await i18n.changeLanguage("it");
    at(`${ROOT}/director`);
    expect(screen.getByRole("navigation", { name: "Dove sei" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Squadra" })).toBeInTheDocument();
  });
});
