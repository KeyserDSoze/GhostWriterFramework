import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { AssistantLauncher } from "@/components/assistant/AssistantLauncher";
import { parseAppRoute } from "@/assistant/context";
import { capabilitiesOf, scopeForRoute } from "@/assistant/scopes";
import { createEmptyAssistantSession, useAssistantStore } from "@/assistant/store";
import { useAuthStore } from "@/store/authStore";
import { resetAssistantSessionIndex } from "@/assistant/sessionIndex";

// The ⓘ of the panel's header: what the Copilot can do on this page, from the page's scope; the empty chat's starters; the pill and the panel named by the scope.

const mocks = vi.hoisted(() => ({ runAssistantPrompt: vi.fn() }));
vi.mock("@/assistant/service", () => ({ appendAssistantNote: vi.fn(), applyParagraphRewrite: vi.fn(), compactAssistantSession: vi.fn(async ({ session }) => session), runAssistantPrompt: mocks.runAssistantPrompt }));
vi.mock("@/assistant/chatCloud", async (original) => ({ ...await original<typeof import("@/assistant/chatCloud")>(), listAssistantSessions: vi.fn(async () => []), saveAssistantSession: vi.fn(async () => ({ fileId: "f", revision: "r" })), loadAssistantSession: vi.fn(), deleteAssistantSession: vi.fn() }));
vi.mock("@/assistant/chatLocal", () => ({ listLocalChatSessions: vi.fn(async () => []), saveLocalChatSession: vi.fn(async () => undefined), loadLocalChatSession: vi.fn(), deleteLocalChatSession: vi.fn(async () => undefined) }));
vi.mock("@/assistant/context", async (original) => ({ ...await original<typeof import("@/assistant/context")>(), loadWriterContext: vi.fn(async () => ({ title: "Narrarium", summary: "", loadedFilePaths: [], availableFiles: [], route: { kind: "other", pathname: "/" } })) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false }) }));

const SQUADS = "/app/books/book-1/team/squads";

beforeEach(async () => {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  mocks.runAssistantPrompt.mockReset();
  useAuthStore.setState({ user: { provider: "google", providerAccountId: "writer-id", email: "writer@example.com", name: "Writer", picture: "" }, accessToken: "token", accessTokenExpiry: Date.now() + 60_000 });
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: createEmptyAssistantSession("Narrarium") });
  await i18n.changeLanguage("en");
});

afterEach(() => cleanup());

const panelAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AssistantPanel /></MemoryRouter>);
const scopeAt = (path: string) => scopeForRoute(parseAppRoute(path))!;
const infoButton = (page: string) => screen.findByRole("button", { name: `What the Copilot can do on ${page}` });

describe("the ⓘ of the Copilot's panel", () => {
  it("is named for the page in English and in Italian, and is a 44px target on a phone", async () => {
    const scope = scopeAt(SQUADS);
    panelAt(SQUADS);
    const button = await infoButton(i18n.t(scope.title));
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.className).toContain("h-11 w-11 sm:h-8 sm:w-8");
    cleanup();
    await i18n.changeLanguage("it");
    panelAt(SQUADS);
    expect(await screen.findByRole("button", { name: `Cosa può fare il Copilot in ${i18n.t(scope.title)}` })).toBeInTheDocument();
  });

  it("opens the capabilities of the current page, each with its kind in words, and the examples", async () => {
    const scope = scopeAt(SQUADS);
    panelAt(SQUADS);
    const button = await infoButton(i18n.t(scope.title));
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const popover = await screen.findByRole("dialog", { name: i18n.t(scope.title) });
    expect(button).toHaveAttribute("aria-controls", popover.id);
    expect(popover).toHaveTextContent(i18n.t(scope.summary));
    const rows = popover.querySelectorAll("[data-capability]");
    expect(rows).toHaveLength(capabilitiesOf(scope).length);
    for (const capability of capabilitiesOf(scope)) {
      const row = popover.querySelector(`[data-capability="${capability.id}"]`)!;
      expect(row).toHaveTextContent(i18n.t(capability.text));
      expect(row).toHaveTextContent(i18n.t(`copilotScopes.help.kind.${capability.kind}`));
    }
    expect(within(popover).getByRole("link", { name: "Tools for Copilot (Settings)" })).toHaveAttribute("href", "/app/settings/tools");
  });

  it("moves the focus into the info, closes with Escape before the panel and gives the focus back to the button", async () => {
    const scope = scopeAt(SQUADS);
    panelAt(SQUADS);
    const button = await infoButton(i18n.t(scope.title));
    fireEvent.click(button);
    const popover = await screen.findByRole("dialog", { name: i18n.t(scope.title) });
    expect(popover.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: i18n.t(scope.title) })).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveFocus();
    expect(useAssistantStore.getState().open, "the panel stays open").toBe(true);
  });

  it("fills the composer with an example and never sends it", async () => {
    const scope = scopeAt(SQUADS);
    const examples = capabilitiesOf(scope).filter((capability) => capability.example);
    expect(examples.length).toBeGreaterThan(0);
    panelAt(SQUADS);
    fireEvent.click(await infoButton(i18n.t(scope.title)));
    const popover = await screen.findByRole("dialog", { name: i18n.t(scope.title) });
    const tries = popover.querySelectorAll<HTMLButtonElement>("[data-scope-try]");
    expect(tries.length).toBeGreaterThan(0);
    fireEvent.click(tries[0]);
    expect(screen.queryByRole("dialog", { name: i18n.t(scope.title) })).toBeNull();
    expect(document.querySelector("textarea")!.value).toBe(i18n.t(examples[0].example!));
    expect(mocks.runAssistantPrompt).not.toHaveBeenCalled();
  });
});

describe("the empty chat and the names that come from the scope", () => {
  it("shows the page's name, what the Copilot is on it and its starters; a starter fills the composer, the ask button sends the help question", async () => {
    const scope = scopeAt(SQUADS);
    panelAt(SQUADS);
    const empty = await waitForEmpty(scope.id);
    expect(empty).toHaveTextContent(i18n.t(scope.title));
    expect(empty).toHaveTextContent(i18n.t(scope.summary));
    const starters = scope.starters.filter((starter) => starter.id !== "whatCanIDo");
    expect(starters.length).toBeGreaterThanOrEqual(2);
    expect(empty.querySelectorAll("[data-scope-starter]")).toHaveLength(starters.length);
    fireEvent.click(within(empty).getByRole("button", { name: i18n.t(starters[0].label) }));
    expect(document.querySelector("textarea")!.value).toBe(i18n.t(starters[0].prompt));
    expect(mocks.runAssistantPrompt).not.toHaveBeenCalled();
    mocks.runAssistantPrompt.mockResolvedValue({ id: "a", role: "assistant", text: "ok" });
    fireEvent.click(within(empty).getByRole("button", { name: "What can I do here?" }));
    await vi.waitFor(() => expect(mocks.runAssistantPrompt).toHaveBeenCalledTimes(1));
    expect(mocks.runAssistantPrompt.mock.calls[0][0].prompt).toBe("What can I do with you here?");
  });

  it("names the working-on line from the scope on every page", async () => {
    for (const path of [SQUADS, "/app/settings", "/app/books/book-1/chapters/001-dawn"]) {
      const scope = scopeAt(path);
      panelAt(path);
      expect(await screen.findByText(`Working on: ${i18n.t(scope.title)}`)).toBeInTheDocument();
      cleanup();
    }
  });

  it("names the launcher pill «Copilot» on a page, and «Copilot · Brainstorm» where the scope is Brainstorm's", async () => {
    useAssistantStore.setState({ open: false });
    const squads = render(<MemoryRouter initialEntries={[SQUADS]}><AssistantLauncher /></MemoryRouter>);
    expect(await screen.findByRole("button", { name: "Copilot" })).toBeInTheDocument();
    squads.unmount();
    expect(scopeAt("/app/books/book-1/planning").mode).toBe("brainstorm");
    render(<MemoryRouter initialEntries={["/app/books/book-1/planning"]}><AssistantLauncher /></MemoryRouter>);
    expect(await screen.findByRole("button", { name: "Copilot · Brainstorm" })).toBeInTheDocument();
  });
});

async function waitForEmpty(id: string): Promise<HTMLElement> {
  return await vi.waitFor(() => {
    const element = document.querySelector<HTMLElement>(`[data-scope-empty="${id}"]`);
    if (!element) throw new Error("no empty state");
    return element;
  });
}
