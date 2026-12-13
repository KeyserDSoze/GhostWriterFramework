import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { SettingsActionCard } from "@/components/assistant/SettingsActionCard";
import { createEmptyAssistantSession, useAssistantStore, type AssistantMessage } from "@/assistant/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";

// The card of a change of the author's settings the Copilot proposes: buttons named and 44 px, nothing done before the click, the engine's own reason and the Undo (or the
// word that there is none) after it.

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  undo: vi.fn(),
  pilot: vi.fn(),
}));
vi.mock("@/assistant/pages/routeChanges", () => ({
  liveRouteChangeDeps: vi.fn(async () => ({})),
  executeRouteChange: mocks.execute,
  undoRouteChange: mocks.undo,
}));
vi.mock("@/assistant/pages/autopilot", () => ({ executePilotEdit: mocks.pilot }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: vi.fn(async () => ({})) }));

type Action = NonNullable<AssistantMessage["action"]>;
type RouteMessage = AssistantMessage & { action: Extract<Action, { kind: "confirm-route-change" }> };
type PilotMessage = AssistantMessage & { action: Extract<Action, { kind: "confirm-pilot-edit" }> };

const preview = { title: "Route of the task «Provocateurs»: primary → Cheap Host / gpt-mini", lines: ["Now: Big Cloud / gpt-big"], warnings: ["The new model costs more per million tokens than the current one."], undo: "After you confirm, this card can put the previous route back.", confirm: "Change the route" };
const provenance = { toolId: "edit-page", owner: "local", repo: "book-1", branch: "main", sourceRevision: "fp-1", sourceRevisions: {}, generatedAt: new Date().toISOString() };

function routeMessage(): RouteMessage {
  return { id: "m1", role: "assistant", text: "Proposal", action: { kind: "confirm-route-change", bookId: "book-1", task: "provocateurs", level: 0, target: { integrationId: "cheap", model: "gpt-mini" }, before: { primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] }, preview, ...provenance } };
}

function pilotMessage(): PilotMessage {
  return { id: "m2", role: "assistant", text: "Proposal", action: { kind: "confirm-pilot-edit", bookId: "book-1", edit: { stopAfter: "design-create" }, preview: { title: "Change the autopilot's plan: 1 change", lines: ["Stop after: Design · create"], undo: "The pilot page has no Undo for the plan.", confirm: "Change the plan" }, ...provenance } };
}

function seed(message: AssistantMessage): void {
  useAssistantStore.setState({ currentSession: { ...createEmptyAssistantSession("Narrarium"), messages: [message] } });
}

beforeEach(async () => {
  vi.clearAllMocks();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "en" }, taskRouting: { provocateurs: { primary: { integrationId: "cheap", model: "gpt-mini" }, fallbacks: [] } } } as never });
  await i18n.changeLanguage("en");
});

afterEach(() => cleanup());

describe("the card of a change of the settings", () => {
  it("names its buttons, keeps them 44 px tall, shows what to know first, and does nothing before the click", () => {
    const message = routeMessage();
    seed(message);
    render(<SettingsActionCard message={message} busy={false} enabled branch="main" />);
    const confirm = screen.getByRole("button", { name: "Change the route" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    for (const button of [confirm, cancel]) expect(button.className).toContain("min-h-11");
    expect(screen.getByText("The new model costs more per million tokens than the current one.")).toBeTruthy();
    expect(screen.getByText(preview.undo)).toBeTruthy();
    expect(screen.getByRole("region", { name: "A change of your settings the Copilot proposes" }).className).toContain("border-layer");
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("waits while the Copilot is busy, and when the tool that proposed it is off", () => {
    const message = routeMessage();
    seed(message);
    const { rerender } = render(<SettingsActionCard message={message} busy enabled branch="main" />);
    expect((screen.getByRole("button", { name: "Change the route" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SettingsActionCard message={message} busy={false} enabled={false} branch="main" />);
    expect((screen.getByRole("button", { name: "Change the route" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("carries out a route change on the click, keeps the outcome in the message, and puts the route back", async () => {
    const message = routeMessage();
    seed(message);
    mocks.execute.mockResolvedValue({ status: "done", text: "The route of «provocateurs» is now Cheap Host / gpt-mini.", at: "2026-12-13T10:00:00.000Z" });
    mocks.undo.mockResolvedValue({ status: "restored", text: "The route of «provocateurs» is back to what it was.", at: "2026-12-13T10:01:00.000Z" });
    const view = render(<SettingsActionCard message={message} busy={false} enabled branch="main" />);
    fireEvent.click(screen.getByRole("button", { name: "Change the route" }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(1));
    const saved = useAssistantStore.getState().currentSession!.messages[0]!;
    expect(saved.action).toMatchObject({ outcome: { status: "done" } });
    expect(saved.text).toContain("is now Cheap Host / gpt-mini");

    view.rerender(<SettingsActionCard message={saved as RouteMessage} busy={false} enabled branch="main" />);
    const back = screen.getByRole("button", { name: "Put the previous route of provocateurs back" });
    expect(back.className).toContain("min-h-11");
    fireEvent.click(back);
    await waitFor(() => expect(mocks.undo).toHaveBeenCalledTimes(1));
    expect(useAssistantStore.getState().currentSession!.messages[0]!.action).toMatchObject({ outcome: { status: "restored" } });
  });

  it("shows the engine's own reason when a pilot edit is refused, and says the page has no Undo when it is done", async () => {
    const message = pilotMessage();
    seed(message);
    mocks.pilot.mockResolvedValueOnce({ status: "refused", text: "The engine refuses this change: design-create is over already.", at: "2026-12-13T10:00:00.000Z" });
    const view = render(<SettingsActionCard message={message} busy={false} enabled branch="main" />);
    fireEvent.click(screen.getByRole("button", { name: "Change the plan" }));
    await waitFor(() => expect(mocks.pilot).toHaveBeenCalledTimes(1));
    const refused = useAssistantStore.getState().currentSession!.messages[0]!;
    view.rerender(<SettingsActionCard message={refused as PilotMessage} busy={false} enabled branch="main" />);
    expect(screen.getByRole("status").textContent).toContain("design-create is over already.");
    expect(screen.queryByRole("button", { name: /put the previous/i })).toBeNull();

    cleanup();
    const base = pilotMessage();
    const done: PilotMessage = { ...base, action: { ...base.action, outcome: { status: "done", text: "The plan was changed.", at: "2026-12-13T10:00:00.000Z" } } };
    render(<SettingsActionCard message={done} busy={false} enabled branch="main" />);
    expect(screen.getByText("This page has no Undo for this change.")).toBeTruthy();
  });

  it("cancels without doing anything", () => {
    const message = routeMessage();
    seed(message);
    render(<SettingsActionCard message={message} busy={false} enabled branch="main" />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.execute).not.toHaveBeenCalled();
    const saved = useAssistantStore.getState().currentSession!.messages[0]!;
    expect(saved.action).toBeUndefined();
    expect(saved.text).toContain("Cancelled: nothing was changed.");
  });

  it("speaks Italian", async () => {
    await i18n.changeLanguage("it");
    useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, ui: { ...DEFAULT_SETTINGS.ui, language: "it" } } as never });
    const message = routeMessage();
    seed(message);
    render(<SettingsActionCard message={message} busy={false} enabled branch="main" />);
    expect(screen.getByRole("button", { name: "Annulla" })).toBeTruthy();
    expect(screen.getByText("Prima di confermare")).toBeTruthy();
  });
});
