import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newEditorialRunState, resolveEditorialConfig, stopRun, type EditorialRunState } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { ResearchProvenance } from "@/components/research/ResearchProvenance";
import { researchOriginOf } from "@/research/origin";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// F-R1 (A61): a research report and a run's research are data written by providers, models and anyone who can commit to the book. A source whose
// address is not http or https is shown as text, never as a link: a `javascript:` address would run as script in an app that holds GitHub tokens.

const HOSTILE = ["javascript:alert(document.cookie)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)"];
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };

const hrefs = (root: ParentNode) => [...root.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");

beforeEach(async () => {
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});
afterEach(() => cleanup());

describe("the links of research sources", () => {
  it("a report's sources: http and https are links, any other address is text", () => {
    const sources = [...HOSTILE.map((url, index) => `  - title: Hostile ${index}\n    url: "${url.replace(/"/g, "\\\"")}"`), "  - title: A study\n    url: https://example.org/study"].join("\n");
    const { container } = render(<MemoryRouter><ResearchProvenance origin={researchOriginOf(`---\ntitle: X\nsources:\n${sources}\n---\n\n# X\n`)} bookId="b1" /></MemoryRouter>);
    expect(hrefs(container).filter((href) => !href.startsWith("/"))).toEqual(["https://example.org/study"]);
    for (const [index] of HOSTILE.entries()) expect(screen.getByText(`Hostile ${index}`)).toBeInTheDocument();
  });

  it("the research of an editorial run: the same rule in the run's detail", () => {
    const { config, problems } = resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" }, research: { enabled: true, maxRequests: 1 }, participants: { researcher: true } }, runId: "run-abcdef123", now: "2026-12-01T10:00:00.000Z", createdBy: "author" });
    expect(problems).toEqual([]);
    const state: EditorialRunState = {
      ...newEditorialRunState(config, "2026-12-01T10:00:00.000Z"),
      research: [{ id: "rq-1", round: 1, query: "Meals in Judea", questions: [], context: "", reason: "", depth: "low", refs: [], status: "done", report: "research/2026-12-01-meals.md", sources: [...HOSTILE.map((url, index) => ({ title: `Hostile ${index}`, url })), { title: "A study", url: "https://example.org/study" }] }],
    };
    const { container } = render(<MemoryRouter><EditorialRunView book={BOOK} branch="main" state={stopRun(state, "completed_proposed", "completed_proposed", "Done.", "2026-12-01T11:00:00.000Z")} /></MemoryRouter>);
    const external = hrefs(container).filter((href) => !href.startsWith("/"));
    expect(external).toEqual(["https://example.org/study"]);
    expect(container.textContent).toContain("Hostile 0");
  });
});
