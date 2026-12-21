import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerRequestError, type AuthorChoiceRecord, type AuthorChoiceSet } from "narrarium-engine";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import AuthorChoicesCard, { AuthorChoiceHistory } from "@/components/autopilot/AuthorChoicesCard";
import { acceptAllAnswer, answerOf, changedQuestions, initialDraft, invalidQuestions, isChoicesClosed, OWN_ANSWER } from "@/autopilot/authorChoicesModel";

const SET: AuthorChoiceSet = {
  id: "choices-1",
  stage: "writing",
  trigger: "loop",
  checkpoint: "writing:loop:run-1:2",
  runId: "run-1",
  unit: "The prose of chapter 3: The harbour",
  chapterNumber: 3,
  round: 2,
  askedAt: "2026-01-01T00:00:00.000Z",
  questions: [
    { id: "q1", question: "Does Mira trust Orrin?", context: "The next turn depends on it.", options: [
      { id: "o1", label: "She does not trust him", kind: "recommended", rationale: "It keeps the tension." },
      { id: "o2", label: "She trusts him for now", kind: "valid", rationale: "It sets up a betrayal." },
      { id: "o3", label: "She tells him everything", kind: "bold", rationale: "The antagonist becomes an ally." },
    ] },
    { id: "q2", question: "Who holds the ledger?", context: "", options: [
      { id: "o1", label: "The harbor master", kind: "recommended" },
      { id: "o2", label: "The council", kind: "valid" },
    ] },
  ],
};

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const runtime = { answerChoices: vi.fn(async () => undefined), start: vi.fn(async () => undefined), refresh: vi.fn(async () => undefined) };
const run = vi.fn(async (name: string, action: (rt: typeof runtime, book: string) => Promise<unknown>, _success?: string, onError?: (error: unknown) => boolean) => {
  try {
    await action(runtime, "book-1");
    return true;
  } catch (error) {
    onError?.(error);
    return false;
  }
});
const draw = (set = SET, disabled = false) => render(<AuthorChoicesCard set={set} disabled={disabled} run={run as never} />);
const question = (id: string) => document.querySelector<HTMLElement>(`[data-author-choice-question="${id}"]`) as HTMLElement;
const option = (id: string, label: string) => within(question(id)).getByRole("radio", { name: new RegExp(label) });

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  runtime.answerChoices.mockClear().mockImplementation(async () => undefined);
  runtime.start.mockClear();
  runtime.refresh.mockClear();
  run.mockClear();
});

afterEach(cleanup);

describe("the questions of the director about the story", () => {
  it("shows the stage, the trigger, the chapter and the round in its heading, and takes the focus when it appears", async () => {
    draw();
    const section = document.getElementById("autopilot-question") as HTMLElement;
    expect(screen.getByRole("heading", { level: 2, name: t("autopilot.authorChoices.panel.title") })).toBeInTheDocument();
    expect(section).toHaveAccessibleName(t("autopilot.authorChoices.panel.title"));
    expect(document.querySelector("[data-author-choices-about]")).toHaveTextContent("The prose of chapter 3: The harbour · after the Director's verdict · round 2");
    await waitFor(() => expect(document.activeElement).toBe(section));
  });

  it("has a fieldset per question with the options as radio buttons, the recommended preselected and tagged, and the reason under each", () => {
    draw();
    expect(screen.getAllByRole("group")).toHaveLength(2);
    expect(within(question("q1")).getAllByRole("radio")).toHaveLength(4);
    expect(within(question("q2")).getAllByRole("radio")).toHaveLength(3);
    expect(option("q1", "does not trust")).toBeChecked();
    expect(option("q2", "harbor master")).toBeChecked();
    expect(question("q1").querySelector('[data-author-choice-kind="recommended"]')).toHaveTextContent("Recommended");
    expect(question("q1").querySelector('[data-author-choice-kind="valid"]')).toHaveTextContent("Valid");
    expect(question("q1").querySelector('[data-author-choice-kind="bold"]')).toHaveTextContent("Out of the box");
    expect(option("q1", "trusts him for now")).toHaveAccessibleDescription("It sets up a betrayal.");
    expect(within(question("q1")).getByText("The next turn depends on it.")).toBeInTheDocument();
    expect(within(question("q1")).getByRole("radiogroup")).toBeInTheDocument();
  });

  it("sends the choices as they are: an option by id, the free text of a question that has it, and the recommended of the rest", async () => {
    draw();
    fireEvent.click(option("q1", "tells him everything"));
    fireEvent.click(within(question("q2")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    fireEvent.change(within(question("q2")).getByRole("textbox", { name: t("autopilot.authorChoices.panel.ownLabel", { number: 2 }) }), { target: { value: "  Nobody: Orrin burned it.  " } });
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") }));
    await waitFor(() => expect(runtime.answerChoices).toHaveBeenCalledTimes(1));
    expect(runtime.answerChoices).toHaveBeenCalledWith("book-1", { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o3" }, { questionId: "q2", text: "Nobody: Orrin burned it." }] });
    expect(runtime.start, "the autopilot goes on after the answer").toHaveBeenCalledWith("book-1");
  });

  it("answers every question with the recommended option in one click", async () => {
    draw();
    fireEvent.click(option("q1", "trusts him for now"));
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.acceptAll") }));
    await waitFor(() => expect(runtime.answerChoices).toHaveBeenCalledWith("book-1", { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o1" }, { questionId: "q2", optionId: "o1" }] }));
    expect(runtime.start).toHaveBeenCalled();
  });

  it("cannot be sent while an own answer is empty: the field says so, the button is disabled and the message is announced", () => {
    draw();
    fireEvent.click(within(question("q1")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    const field = within(question("q1")).getByRole("textbox");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(new RegExp(t("autopilot.authorChoices.panel.ownRequired")));
    const send = screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription(t("autopilot.authorChoices.panel.problems", { numbers: "1" }));
    expect(document.querySelector("[data-author-choices-problems]")?.parentElement).toHaveAttribute("aria-live", "polite");
    fireEvent.change(field, { target: { value: "   " } });
    expect(send, "spaces are not an answer").toBeDisabled();
    fireEvent.change(field, { target: { value: "Yes." } });
    expect(send).toBeEnabled();
    expect(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.acceptAll") }), "the recommended can always be taken").toBeEnabled();
  });

  it("keeps what was typed when the send fails, and says why", async () => {
    runtime.answerChoices.mockRejectedValueOnce(new Error("The server is busy."));
    draw();
    fireEvent.click(within(question("q1")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    fireEvent.change(within(question("q1")).getByRole("textbox"), { target: { value: "My own words." } });
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server is busy.");
    expect(within(question("q1")).getByRole("textbox")).toHaveValue("My own words.");
    expect(runtime.start, "a failed answer does not resume").not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") })).toBeEnabled());
  });

  it("says the set is no longer open on a 409 choices_closed, keeps what was typed and offers the refresh", async () => {
    runtime.answerChoices.mockRejectedValueOnce(new ServerRequestError("Those choices are closed.", 409, "choices_closed"));
    draw();
    fireEvent.click(within(question("q1")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    fireEvent.change(within(question("q1")).getByRole("textbox"), { target: { value: "My own words." } });
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("autopilot.authorChoices.panel.closed"));
    expect(within(question("q1")).getByRole("textbox")).toHaveValue("My own words.");
    expect(screen.queryByRole("button", { name: t("autopilot.authorChoices.panel.send") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.refresh") }));
    await waitFor(() => expect(run).toHaveBeenCalledWith("refresh", expect.any(Function)));
    expect(runtime.refresh).toHaveBeenCalledWith("book-1");
  });

  it("is locked while the autopilot works or another action holds the book", () => {
    draw(SET, true);
    expect(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") })).toBeDisabled();
    expect(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.acceptAll") })).toBeDisabled();
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
  });

  it("starts from the recommended options again for another set, and speaks Italian", async () => {
    const view = draw();
    fireEvent.click(option("q1", "tells him everything"));
    view.rerender(<AuthorChoicesCard set={{ ...SET, id: "choices-2", trigger: "chapter", unit: undefined, round: undefined }} disabled={false} run={run as never} />);
    await waitFor(() => expect(option("q1", "does not trust")).toBeChecked());
    expect(document.querySelector("[data-author-choices-about]")).toHaveTextContent("Writing · chapter 3 · its rounds are over");
    await i18n.changeLanguage("it");
    await waitFor(() => expect(screen.getByRole("button", { name: "Invia le mie scelte" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Accetta tutte le consigliate" })).toBeInTheDocument();
    expect(question("q1").querySelector('[data-author-choice-kind="bold"]')).toHaveTextContent("Fuori dagli schemi");
    expect(document.querySelector("[data-author-choices-about]")).toHaveTextContent("Scrittura · capitolo 3 · i suoi giri sono finiti");
  });
});

const BIG: AuthorChoiceSet = {
  ...SET,
  id: "choices-big",
  questions: Array.from({ length: 12 }, (_, index) => ({
    id: `q${index + 1}`,
    question: `Fork number ${index + 1}?`,
    context: "",
    options: [{ id: "o1", label: `Keep ${index + 1}`, kind: "recommended" as const }, { id: "o2", label: `Turn ${index + 1}`, kind: "valid" as const }, { id: "o3", label: `Burn ${index + 1}`, kind: "bold" as const }],
  })),
};

describe("a long set of questions", () => {
  it("counts the questions changed from the recommended, in a polite status that follows the author, in both languages", async () => {
    draw(BIG);
    const status = () => document.querySelector("[data-author-choices-progress] [role=status]") as HTMLElement;
    expect(status()).toHaveAttribute("aria-live", "polite");
    expect(status()).toHaveTextContent("12 questions · none changed from the recommended");
    fireEvent.click(option("q3", "Turn 3"));
    fireEvent.click(option("q9", "Burn 9"));
    expect(status()).toHaveTextContent("12 questions · 2 changed from the recommended");
    fireEvent.click(option("q3", "Keep 3"));
    expect(status(), "going back to the recommended is not a change").toHaveTextContent("12 questions · 1 changed from the recommended");
    fireEvent.click(within(question("q4")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    expect(status(), "an own answer is a change, even before it is written").toHaveTextContent("12 questions · 2 changed from the recommended");
    await i18n.changeLanguage("it");
    await waitFor(() => expect(status()).toHaveTextContent("12 domande · risposte cambiate rispetto alla consigliata: 2"));
  });

  it("has one answer for each of the twelve questions, with the recommended preselected, and sends all twelve", async () => {
    draw(BIG);
    expect(document.querySelectorAll("[data-author-choice-question]")).toHaveLength(12);
    expect(within(question("q12")).getByText(t("autopilot.authorChoices.panel.question", { number: 12, total: 12 }))).toBeInTheDocument();
    fireEvent.click(option("q7", "Burn 7"));
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") }));
    await waitFor(() => expect(runtime.answerChoices).toHaveBeenCalledTimes(1));
    const answers = (runtime.answerChoices.mock.calls[0] as unknown as [string, { answers: Array<{ questionId: string; optionId: string }> }])[1].answers;
    expect(answers).toHaveLength(12);
    expect(answers.filter((answer) => answer.optionId !== "o1")).toEqual([{ questionId: "q7", optionId: "o3" }]);
  });

  it("offers a keyboard list to jump to a question or to the send button, marks the changed and incomplete ones, and moves the focus", () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    draw(BIG);
    const nav = screen.getByRole("navigation", { name: t("autopilot.authorChoices.panel.jumpLabel") });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(13);
    fireEvent.click(option("q5", "Turn 5"));
    fireEvent.click(within(question("q6")).getByRole("radio", { name: t("autopilot.authorChoices.panel.own") }));
    expect(within(nav).getByRole("button", { name: t("autopilot.authorChoices.panel.jumpToChanged", { number: 5 }) })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: t("autopilot.authorChoices.panel.jumpToIncomplete", { number: 6 }) })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: t("autopilot.authorChoices.panel.jumpTo", { number: 12 }) })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: t("autopilot.authorChoices.panel.jumpTo", { number: 12 }) }));
    expect(document.activeElement).toBe(question("q12"));
    expect(scrolled).toHaveBeenCalled();
    fireEvent.click(within(nav).getByRole("button", { name: t("autopilot.authorChoices.panel.jumpSend") }));
    expect((document.activeElement as HTMLElement).contains(screen.getByRole("button", { name: t("autopilot.authorChoices.panel.send") }))).toBe(true);
  });

  it("keeps every question and the list narrow-safe: fieldsets can shrink and the list wraps", () => {
    draw(BIG);
    for (const fieldset of document.querySelectorAll("[data-author-choice-question]")) expect(fieldset).toHaveClass("min-w-0");
    expect(document.querySelector("[data-author-choices-jump] ul")).toHaveClass("flex-wrap");
  });

  it("a short set (two questions) has the counter but no list to jump; a single question has neither", () => {
    const view = draw();
    expect(document.querySelector("[data-author-choices-progress]")).not.toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    view.unmount();
    draw({ ...SET, questions: SET.questions.slice(0, 1) });
    expect(document.querySelector("[data-author-choices-progress]")).toBeNull();
  });

  it("counts the changed ones in the model", () => {
    const draft = initialDraft(BIG);
    expect(changedQuestions(BIG, draft)).toEqual([]);
    expect(changedQuestions(BIG, { ...draft, q2: { pick: "o2", text: "" }, q5: { pick: OWN_ANSWER, text: "x" } })).toEqual(["q2", "q5"]);
  });
});

describe("what the author chose, in the history", () => {
  it("folds a long set into one line that says how many answers and how many were applied, and keeps a short set open", () => {
    const answers = Array.from({ length: 9 }, (_, index) => ({ questionId: `q${index + 1}`, question: `Fork ${index + 1}?`, chosen: `Choice ${index + 1}`, kind: (index % 3 ? "recommended" : "bold") as "recommended" | "bold", applied: index % 3 === 0 }));
    render(<AuthorChoiceHistory history={[{ setId: "long", stage: "planning", trigger: "chapter", answeredAt: "2026-01-01T00:00:00.000Z", answers }, { setId: "short", stage: "planning", trigger: "chapter", answeredAt: "2026-01-02T00:00:00.000Z", answers: answers.slice(0, 2) }]} />);
    const folded = document.querySelectorAll("[data-author-choice-history-set]");
    expect(folded).toHaveLength(1);
    expect(folded[0]).toHaveTextContent("9 answers · 3 applied");
    expect(folded[0] as HTMLDetailsElement).not.toHaveAttribute("open");
    expect(within(folded[0] as HTMLElement).getAllByRole("listitem")).toHaveLength(9);
  });


  const RECORDS: AuthorChoiceRecord[] = [
    { setId: "a", stage: "planning", trigger: "chapter", answeredAt: "2026-01-01T00:00:00.000Z", answers: [{ questionId: "q1", question: "How does it begin?", chosen: "At the harbor", optionId: "o1", kind: "recommended", applied: false }] },
    { setId: "b", stage: "writing", trigger: "loop", unit: "The Scripts of chapter 3", chapterNumber: 3, round: 1, answeredAt: "2026-01-02T00:00:00.000Z", answers: [{ questionId: "q1", question: "Does Mira trust Orrin?", chosen: "Nobody does", kind: "free", applied: true }] },
  ];

  it("lists the newest first with the question, the choice, its kind and whether it changed anything; and nothing without history", () => {
    const view = render(<AuthorChoiceHistory history={RECORDS} />);
    const details = document.querySelector("[data-author-choice-history]") as HTMLElement;
    expect(within(details).getByText(t("autopilot.authorChoices.history.title", { count: 2 }))).toBeInTheDocument();
    const items = within(details).getAllByRole("listitem").filter((item) => item.querySelector("ul"));
    expect(items[0]).toHaveTextContent("The Scripts of chapter 3 · after the Director's verdict · round 1");
    expect(items[0]).toHaveTextContent("Nobody does");
    expect(items[0]).toHaveTextContent("Your words · Applied");
    expect(items[1]).toHaveTextContent("Design · its rounds are over");
    expect(items[1]).toHaveTextContent("At the harbor");
    expect(items[1]).toHaveTextContent("Recommended · No change");
    view.rerender(<AuthorChoiceHistory history={[]} />);
    expect(document.querySelector("[data-author-choice-history]")).toBeNull();
  });
});

describe("the model of the answers", () => {
  it("builds each answer as the contract says", () => {
    const draft = initialDraft(SET);
    expect(draft).toEqual({ q1: { pick: "o1", text: "" }, q2: { pick: "o1", text: "" } });
    expect(answerOf(SET, draft).answers).toEqual([{ questionId: "q1", optionId: "o1" }, { questionId: "q2", optionId: "o1" }]);
    const own = { ...draft, q2: { pick: OWN_ANSWER, text: " free " } };
    expect(invalidQuestions(SET, { ...draft, q2: { pick: OWN_ANSWER, text: " " } })).toEqual(["q2"]);
    expect(answerOf(SET, own).answers[1]).toEqual({ questionId: "q2", text: "free" });
    expect(answerOf(SET, { ...own, q2: { pick: OWN_ANSWER, text: "x".repeat(1500) } }).answers[1]?.text).toHaveLength(1200);
    expect(acceptAllAnswer(SET)).toEqual({ setId: "choices-1", answers: [{ questionId: "q1", optionId: "o1" }, { questionId: "q2", optionId: "o1" }] });
  });

  it("tells a set that is no longer open from another failure", () => {
    expect(isChoicesClosed(new ServerRequestError("x", 409, "choices_closed"))).toBe(true);
    expect(isChoicesClosed(new Error("These choices are no longer open."))).toBe(true);
    expect(isChoicesClosed(new ServerRequestError("x", 400, "invalid_request"))).toBe(false);
    expect(isChoicesClosed(null)).toBe(false);
  });
});
