import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAutopilotState, type AutopilotState, type EnvironmentSelection } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/progressDots";
import { DotsBoard, DotsStrip } from "@/components/autopilot/progress/ProgressDots";
import { progressDots, type DotsInput, type UnitRow } from "@/autopilot/progressDots";
import { chapter, longPlan, planOf, scene } from "./helpers/autopilotFixtures";
import { accessibilityProblems } from "./helpers/a11y";

const T0 = "2026-11-22T09:00:00.000Z";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const base = (patch: Partial<AutopilotState> = {}): AutopilotState => ({ ...createAutopilotState(new Date(T0)), status: "running", phase: "write", ...patch });

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}{location.search}{location.hash}</p>;
}

const slugOf = (number: number) => (number <= 3 ? `${String(number).padStart(3, "0")}-chapter-${number}` : undefined);

const selection: EnvironmentSelection = { version: 2, input: { stages: ["writing-create"], chapters: [3, 5], validate: "end", language: "en" }, next: [], units: [{ stage: "writing-create", ref: "chapter:3", chapter: 3, label: "Chapter 3", action: "create", status: "created", runIds: ["run-3"] }, { stage: "writing-create", ref: "chapter:5", chapter: 5, label: "Chapter 5", action: "create", status: "created", runIds: ["run-5"] }] } as unknown as EnvironmentSelection;

function inputOf(extra: Partial<DotsInput> = {}): DotsInput {
  const chapters = [
    chapter(1, "done", { scenes: [scene(1, "reviewed"), scene(2, "reviewed")] }),
    chapter(2, "done", { scenes: [scene(1, "reviewed")] }),
    chapter(3, "writing", { scenes: [scene(1, "written"), scene(2, "planned"), scene(3, "planned")] }),
    chapter(4, "planned", { scenes: [scene(1, "planned")] }),
    chapter(5, "planned", { scenes: [scene(1, "planned")] }),
  ];
  return { state: base({ plan: planOf(chapters), editorial: { runs: ["run-3", "run-5"], done: [], purpose: "run", startedAt: T0, cursor: 0, selection } }), live: { task: "editorial", chapterNumber: 3 }, ...extra };
}

const scriptRows: UnitRow[] = [
  { chapter: 1, phase: "consolidated" }, { chapter: 1, scene: 1, phase: "consolidated" },
  { chapter: 2, phase: "working" }, { chapter: 2, scene: 1, phase: "working" },
];

function show(input: DotsInput = inputOf(), props: { reading?: boolean } = {}) {
  const dots = progressDots(input);
  return render(<MemoryRouter initialEntries={["/start"]}><DotsBoard bookId="book 1" dots={dots} slugOf={slugOf} {...props} /><Where /></MemoryRouter>);
}

const pressed = () => document.querySelector<HTMLElement>("[data-dots-tab][aria-pressed=true]") as HTMLElement;
const dot = (object: string, number: number) => document.querySelector<HTMLElement>(`[data-dot-object="${object}"][data-dot-number="${number}"]`) as HTMLElement;

beforeEach(async () => { await i18n.changeLanguage("en"); });
afterEach(async () => { cleanup(); await i18n.changeLanguage("en"); });

describe("the dots board", () => {
  it("opens the object the autopilot is on, with three buttons to switch and a mark on the one that works now", () => {
    show();
    const tabs = within(screen.getByRole("group", { name: t("progressDots.tabsLabel") })).getAllByRole("button");
    expect(tabs.map((tab) => tab.getAttribute("data-dots-tab"))).toEqual(["plan", "scripting", "writing"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
    expect(within(tabs[2]).getByText(t("progressDots.nowHere"), { exact: false })).toBeInTheDocument();
  });

  it("draws a capsule per chapter of the writing with its scenes, and says every state in its label", () => {
    show();
    const working = dot("writing", 3);
    expect(working).toHaveAttribute("data-dot-state", "working");
    expect(working).toHaveAttribute("data-dot-current");
    expect(working).toHaveAttribute("data-dot-requested");
    expect(working.getAttribute("aria-label")).toBe("Chapter 3: Chapter title 3, Working now, asked in this run, 3 scenes: 1 written, 2 not written");
    expect(working.querySelectorAll("[data-dot-tiny]")).toHaveLength(3);
    expect(dot("writing", 1)).toHaveAttribute("data-dot-quiet");
    expect(dot("writing", 1).getAttribute("aria-label")).toContain(t("progressDots.still"));
    expect(dot("writing", 1).getAttribute("aria-label")).toContain("Approved");
    expect(dot("writing", 5)).not.toHaveAttribute("data-dot-quiet");
  });

  it("counts what is asked by state, and what stays still, in the words of the object", () => {
    show();
    expect(document.querySelector("[data-dots-counts]")?.textContent).toContain("2 asked in this run · 1 working · 1 not written · 3 untouched");
  });

  it("has a different shape for each object, and a legend with the words of every state of it", () => {
    show(inputOf({ units: { scripting: scriptRows } }));
    expect(dot("writing", 1).className).toContain("rounded-[1.25rem]");
    const legend = screen.getByRole("list", { name: t("progressDots.legend") });
    expect(within(legend).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Not written", "Written", "Working now", "To review", "Waiting for you", "Approved", "Error", "Asked in this run", "Left as it is",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Scripting/ }));
    expect(dot("scripting", 1).className).toContain("rounded-md");
    expect(dot("scripting", 1).className).toContain("font-mono");
    const scripting = screen.getByRole("list", { name: t("progressDots.legend") });
    expect(within(scripting).getAllByRole("listitem")[0]).toHaveTextContent("No Script");
    expect(dot("scripting", 1)).toHaveAttribute("data-dot-state", "consolidated");
    expect(dot("scripting", 2)).toHaveAttribute("data-dot-state", "script-ready");
  });

  it("tells the plan apart: round dots with the number of the chapter and no scenes", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /Plan/ }));
    expect(dot("plan", 2).className).toContain("rounded-full");
    expect(dot("plan", 2)).toHaveTextContent("2");
    expect(dot("plan", 2).querySelectorAll("[data-dot-tiny]")).toHaveLength(0);
    expect(dot("plan", 2).getAttribute("aria-label")).toBe("Chapter 2: Chapter title 2, Done");
  });

  it("groups the chapters by five, each group a list of its own that says which chapters it holds", () => {
    const chapters = longPlan(12, 12);
    show({ state: base({ status: "completed", phase: "completed", plan: planOf(chapters) }) });
    const groups = screen.getAllByRole("list").filter((list) => /Chapters \d+ to \d+/.test(list.getAttribute("aria-label") ?? ""));
    expect(groups.map((list) => list.getAttribute("aria-label"))).toEqual(["Chapters 1 to 5", "Chapters 6 to 10", "Chapters 11 to 12"]);
    expect(within(groups[0]).getAllByRole("link")).toHaveLength(5);
  });

  it("opens the chapter when a dot is clicked: the Synopsis, the Scripts or the writing of the chapter", () => {
    show(inputOf({ units: { scripting: scriptRows } }));
    fireEvent.click(dot("writing", 2));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book%201/writing/002-chapter-2");
    fireEvent.click(dot("writing", 5));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book%201/writing?chapter=5");
    fireEvent.click(screen.getByRole("button", { name: /Scripting/ }));
    fireEvent.click(dot("scripting", 4));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book%201/scripting/4");
    fireEvent.click(screen.getByRole("button", { name: /Plan/ }));
    fireEvent.click(dot("plan", 3));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book%201/planning#outline-chapter-3");
  });

  it("says that the Scripts are read from the working copy when this device has not got it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /Scripting/ }));
    expect(document.querySelector("[data-dots-unknown]")).toHaveTextContent(t("progressDots.unknown"));
  });

  it("moves with the autopilot until the author chooses a tab, and then stays where the author is", () => {
    const view = show();
    expect(pressed()).toHaveAttribute("data-dots-tab", "writing");
    const planning = progressDots({ state: base({ status: "running", phase: "plan", plan: { ...planOf(longPlan(3, 0)), approved: false } }), live: { task: "plan" } });
    view.rerender(<MemoryRouter><DotsBoard bookId="book 1" dots={planning} slugOf={slugOf} /></MemoryRouter>);
    expect(pressed()).toHaveAttribute("data-dots-tab", "plan");
    fireEvent.click(screen.getByRole("button", { name: /Writing/ }));
    view.rerender(<MemoryRouter><DotsBoard bookId="book 1" dots={progressDots(inputOf())} slugOf={slugOf} /></MemoryRouter>);
    view.rerender(<MemoryRouter><DotsBoard bookId="book 1" dots={planning} slugOf={slugOf} /></MemoryRouter>);
    expect(pressed()).toHaveAttribute("data-dots-tab", "writing");
  });

  it("never moves by itself when the author asks for less motion: every animation is a motion-safe one", () => {
    show();
    const classes = Array.from(document.querySelectorAll<HTMLElement>("[class*='animate-']")).map((element) => element.getAttribute("class") ?? "");
    expect(classes.length).toBeGreaterThan(0);
    for (const className of classes) for (const token of className.split(/\s+/).filter((entry) => entry.includes("animate-"))) expect(token.startsWith("motion-safe:")).toBe(true);
    expect(dot("writing", 3).className).toContain("motion-safe:animate-pulse");
  });

  it("is accessible, with every dot named and no text under 12px", () => {
    show(inputOf({ units: { scripting: scriptRows } }));
    expect(accessibilityProblems(document.body)).toEqual([]);
    for (const link of Array.from(document.querySelectorAll("a"))) expect(link.getAttribute("aria-label")).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
  });

  it("says everything in Italian too, and has no key left bare", async () => {
    await i18n.changeLanguage("it");
    show(inputOf({ units: { scripting: scriptRows } }));
    expect(dot("writing", 3).getAttribute("aria-label")).toContain("In lavorazione ora");
    expect(document.querySelector("[data-dots-counts]")?.textContent).toContain("2 richiesti in questo giro · 1 in lavorazione · 1 da scrivere · 3 intatti");
    expect(screen.getByRole("list", { name: "Legenda" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/progressDots\./);
    expect(accessibilityProblems(document.body)).toEqual([]);
  });

  it("says that there is nothing yet when there is no chapter", () => {
    show({ state: base({ status: "idle", phase: "concept" }) });
    expect(screen.getByText(t("progressDots.empty"))).toBeInTheDocument();
  });
});

describe("the strip of the dock and of the card", () => {
  const strip = (input = inputOf()) => render(<DotsStrip dots={progressDots(input)} />);

  it("draws the dots of the object the autopilot is on, tiny, as one picture with the summary for a screen reader", () => {
    strip();
    const picture = screen.getByRole("img");
    expect(picture.getAttribute("aria-label")).toContain("Writing: 5 chapters.");
    expect(picture.getAttribute("aria-label")).toContain("1 working");
    expect(picture.querySelectorAll("[data-dot-tiny]")).toHaveLength(5);
    expect(Array.from(picture.querySelectorAll("[data-dot-tiny]")).map((entry) => entry.getAttribute("data-dot-tiny"))).toEqual(["done", "done", "working", "todo", "todo"]);
    expect(document.querySelector("[data-dots-strip]")?.textContent).toContain("2 asked in this run");
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
  });

  it("is not there when there is nothing to draw, and never moves under reduced motion", () => {
    const { container } = strip({ state: base({ status: "idle", phase: "concept" }) });
    expect(container).toBeEmptyDOMElement();
    cleanup();
    strip();
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("[class*='animate-']"))) for (const token of (element.getAttribute("class") ?? "").split(/\s+/).filter((entry) => entry.includes("animate-"))) expect(token.startsWith("motion-safe:")).toBe(true);
  });

  it("draws 240 chapters at most, in groups of five", () => {
    strip({ state: base({ status: "completed", phase: "completed", plan: planOf(longPlan(300, 300)) }) });
    expect(screen.getByRole("img").querySelectorAll("[data-dot-tiny]")).toHaveLength(240);
  });
});

describe("a book of thousands of chapters", () => {
  it("draws at most the limit of dots: the asked, working, waiting and failed first, then the ones around the work, and says how many are not drawn", async () => {
    const { dotsToDraw, GRID_LIMIT } = await import("@/components/autopilot/progress/ProgressDots");
    const items = Array.from({ length: 3000 }, (_, index) => ({ number: index + 1, title: "", state: index === 1500 ? "working" : "done", mark: index === 1500 ? "working" : "done", requested: index === 10 || index === 2900, scenes: [] }));
    const view = { object: "plan", items, focus: 1501 } as never;
    const drawn = dotsToDraw(view);
    expect(drawn.length).toBe(GRID_LIMIT);
    const numbers = drawn.map((item: { number: number }) => item.number);
    expect(numbers).toContain(1501);
    expect(numbers).toEqual([...numbers].sort((left, right) => left - right));
    expect(dotsToDraw({ object: "plan", items: items.slice(0, 50), focus: null } as never).length).toBe(50);
  });
});
