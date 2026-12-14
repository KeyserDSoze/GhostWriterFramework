import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { SagaActionCard } from "@/components/assistant/SagaActionCard";
import { createEmptyAssistantSession, useAssistantStore, type AssistantMessage } from "@/assistant/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";

// The card of a new saga the Copilot proposes: named, 44 px buttons, a visible border, what will be created, nothing done before the click, then what was done and where to go next.

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
// The creation is the one of the «New saga» form (`createSagaProject`): here a stub that records what it was given.
vi.mock("@/saga/sagaActions", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/saga/sagaActions")>()), createSagaProject: (_ports: unknown, input: unknown) => mocks.create(input) }));

type Message = AssistantMessage & { action: Extract<NonNullable<AssistantMessage["action"]>, { kind: "confirm-create-saga" }> };

const preview = { title: "Create the saga «Names»", lines: ["Language: English", "Files: saga.md, README.md, book.md, bible/decisions.md", "It costs nothing: no AI is called."], undo: "Nothing is deleted or changed elsewhere.", confirm: "Create the saga" };
const message = (): Message => ({ id: "m1", role: "assistant", text: "Proposal", action: { kind: "confirm-create-saga", title: "Names", language: "en", description: "A saga.", preview, toolId: "edit-page", owner: "app", repo: "library", branch: "local", sourceRevision: "fp-1", sourceRevisions: {}, generatedAt: new Date().toISOString() } });
const seed = (value: AssistantMessage) => useAssistantStore.setState({ currentSession: { ...createEmptyAssistantSession("Narrarium"), messages: [value] } });

beforeEach(async () => {
  vi.clearAllMocks();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "en" } } as never });
  await i18n.changeLanguage("en");
});
afterEach(() => cleanup());

describe("the card of a new saga", () => {
  it("names its buttons, keeps them 44 px tall with a visible border, shows what will be created and does nothing before the click", () => {
    const proposal = message();
    seed(proposal);
    render(<SagaActionCard message={proposal} busy={false} enabled onOpen={() => {}} />);
    for (const name of ["Create the saga", "Cancel"]) expect(screen.getByRole("button", { name }).className).toContain("min-h-11");
    expect(screen.getByRole("region", { name: "A new saga the Copilot proposes" }).className).toContain("border-layer");
    expect(screen.getByText(preview.undo)).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("waits while the Copilot is busy and when the tool that proposed it is off", () => {
    const proposal = message();
    seed(proposal);
    const { rerender } = render(<SagaActionCard message={proposal} busy enabled onOpen={() => {}} />);
    expect((screen.getByRole("button", { name: "Create the saga" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SagaActionCard message={proposal} busy={false} enabled={false} onOpen={() => {}} />);
    expect((screen.getByRole("button", { name: "Create the saga" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("creates the saga on the click, says it in a status, and offers the saga's page and the form of its first volume", async () => {
    mocks.create.mockResolvedValue({ entry: { id: "saga-9", kind: "saga", name: "Names" } });
    const proposal = message();
    seed(proposal);
    const opened: string[] = [];
    const view = render(<SagaActionCard message={proposal} busy={false} enabled onOpen={(to) => opened.push(to)} />);
    fireEvent.click(screen.getByRole("button", { name: "Create the saga" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith({ title: "Names", language: "en", description: "A saga." });
    const done = (useAssistantStore.getState().currentSession!.messages[0] as Message);
    expect(done.action.outcome?.status).toBe("done");
    view.rerender(<SagaActionCard message={done} busy={false} enabled onOpen={(to) => opened.push(to)} />);
    expect(screen.getByRole("status").textContent).toContain("Done");
    fireEvent.click(screen.getByRole("button", { name: "Create the first volume" }));
    expect(opened).toEqual(["/app/books/add?saga=saga-9"]);
    expect(screen.getByRole("button", { name: "Open the saga" }).className).toContain("min-h-11");
    expect(screen.queryByRole("button", { name: "Create the saga" })).toBeNull();
  });

  it("says why nothing was created when the creation fails", async () => {
    mocks.create.mockRejectedValue(new Error("disk full"));
    const proposal = message();
    seed(proposal);
    const view = render(<SagaActionCard message={proposal} busy={false} enabled onOpen={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Create the saga" }));
    await waitFor(() => expect((useAssistantStore.getState().currentSession!.messages[0] as Message).action.outcome?.status).toBe("failed"));
    view.rerender(<SagaActionCard message={useAssistantStore.getState().currentSession!.messages[0] as Message} busy={false} enabled onOpen={() => {}} />);
    expect(screen.getByRole("status").textContent).toContain("Failed");
    expect(useAssistantStore.getState().currentSession!.messages[0].text).toContain("The saga was not created: disk full");
  });
});
