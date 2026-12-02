import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { EditorialResearchRequest } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { ResearchRequestFacts } from "@/components/research/ResearchRequestFacts";

// What the detail of an editorial run says of a research its Director asked (§12, §13): the researcher chosen and its mode, the structured request, a
// report adopted when the run came back to it, the cause of a failure and what it spent — only what the run recorded.

afterEach(() => cleanup());

const BASE: EditorialResearchRequest = { id: "rq-1", round: 1, query: "Meals in Judea", questions: [], context: "", reason: "A dinner.", depth: "low", refs: ["chapter:2"], status: "done" };

describe.each(["en", "it"] as const)("the research of a run, in its detail (%s)", (language) => {
  it("says who researched, how, what was asked and what it spent; an adopted report and a failure's cause", async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
    render(<ResearchRequestFacts request={{ ...BASE, researcher: "researcher:historian", researcherName: "Historian", mode: "deep", period: "early first century", place: "rural Judea", constraints: ["No plot"], output: "Times and foods", adopted: true, usage: { calls: 2, inputTokens: 200, outputTokens: 80, cost: 0.02, requests: 3 } }} />);
    expect(screen.getByText(t("researchRuns.who", { researcher: "Historian", mode: t("researchRuns.mode.deep") }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.period", { text: "early first century" }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.place", { text: "rural Judea" }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.constraints", { text: "No plot" }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.output", { text: "Times and foods" }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.spent", { count: 2, requests: 3 }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.adopted"))).toBeTruthy();
    cleanup();
    render(<ResearchRequestFacts request={{ ...BASE, status: "failed", mode: "deep", errorKind: "offline", problem: "no provider could be reached" }} />);
    expect(screen.getByText(t("researchRuns.cause", { kind: "offline" }))).toBeTruthy();
    expect(screen.getByText(t("researchRuns.who", { researcher: t("researchRuns.generalResearcher"), mode: t("researchRuns.mode.deep") }))).toBeTruthy();
    expect(t("editorialRuns.researchStatus.refused")).not.toBe("editorialRuns.researchStatus.refused");
    cleanup();
    render(<ResearchRequestFacts request={{ ...BASE, status: "running", researcher: "researcher:historian" }} />);
    expect(screen.getByRole("status")).toHaveTextContent(t("researchRuns.waiting"));
  });
});
