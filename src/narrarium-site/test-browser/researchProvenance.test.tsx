import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { ResearchProvenance } from "@/components/research/ResearchProvenance";
import { matchesOrigin, researchOriginOf } from "@/research/origin";

afterEach(() => cleanup());

const DIRECTOR = "---\ntitle: Meals in Judea\norigin: director\nrequest_id: rq-1\nrun_id: run-000000000001\nround: 2\nscope_refs:\n  - chapter:2\nreason: Chapter 2 has a dinner.\nquestions:\n  - What time was the main meal?\nsources:\n  - title: A study\n    url: https://example.org/study\n    provider: tavily\n---\n\n# Meals\n";

describe.each(["en", "it"])("where a research report comes from (%s)", (language) => {
  it("says who asked, why, for which run and part of the book, and lists its sources", async () => {
    await i18n.changeLanguage(language);
    const origin = researchOriginOf(DIRECTOR);
    render(<MemoryRouter><ResearchProvenance origin={origin} bookId="b1" /></MemoryRouter>);
    expect(screen.getByText(language === "it" ? "Chiesta dal Direttore" : "Asked by the Director")).toBeTruthy();
    expect(screen.getByText("Chapter 2 has a dinner.")).toBeTruthy();
    expect(screen.getByText("What time was the main meal?")).toBeTruthy();
    // The run's link opens that very run in the Studio, not the list.
    expect(screen.getByRole("link", { name: "run-000000000001" }).getAttribute("href")).toBe("/app/books/b1/planning/studio?run=run-000000000001#studio-editorial");
    const source = screen.getByRole("link", { name: /A study/ });
    expect(source.getAttribute("href")).toBe("https://example.org/study");
    expect(source.getAttribute("rel")).toContain("noopener");
  });

  it("says plainly when a report has no structured sources", async () => {
    await i18n.changeLanguage(language);
    render(<MemoryRouter><ResearchProvenance origin={researchOriginOf("---\ntitle: Old\n---\n\nText")} bookId="b1" /></MemoryRouter>);
    expect(screen.getByText(language === "it" ? /fonti strutturate/ : /no structured sources/)).toBeTruthy();
  });
});

describe("the origin of a report", () => {
  it("is the author's when the report says nothing, and filters by kind", () => {
    expect(researchOriginOf(undefined).kind).toBe("author");
    expect(researchOriginOf("---\norigin: copilot\n---\n").kind).toBe("copilot");
    const director = researchOriginOf(DIRECTOR);
    expect(director).toMatchObject({ kind: "director", runId: "run-000000000001", round: 2, refs: ["chapter:2"] });
    expect(matchesOrigin(director, "director")).toBe(true);
    expect(matchesOrigin(director, "author")).toBe(false);
    expect(matchesOrigin(director, "all")).toBe(true);
  });
});
