import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { GlobalContextMenu } from "@/components/editor/GlobalContextMenu";
import { selectionMenuRegistry } from "@/components/editor/selectionMenuStore";
import { registerCopilotSelectionMenu } from "@/assistant/selectionMenu";
import { onCopilotRequest, requestCopilot, takeCopilotRequest } from "@/assistant/composerRequest";
import { useAssistantStore } from "@/assistant/store";

// The Copilot in the menu of a selection (mandate 2 §10): on the text of a page of a book — a text field too —, by right click, by the keyboard (Shift+F10)
// and on a touch screen through the same menu, «Ask the Copilot about this», «Explain this», «Edit / Regenerate / Merge with a prompt…». Each opens the
// Copilot with the request in its composer, the passage quoted: nothing is sent, and nothing is asked of a model, before the author sends it.

const ITEMS = ["ask", "explain", "edit", "regenerate", "merge"];

function page() {
  render(
    <MemoryRouter>
      <p data-testid="prose">The gate stood open beneath a sky the color of old steel.</p>
      <textarea data-testid="field" defaultValue="Mira walks to the gate. Nobody opens it." />
      <GlobalContextMenu />
    </MemoryRouter>,
  );
}

function selectInField(field: HTMLTextAreaElement, quote: string) {
  const start = field.value.indexOf(quote);
  field.focus();
  field.setSelectionRange(start, start + quote.length);
}

function selectText(node: Node, quote: string) {
  const start = (node.textContent ?? "").indexOf(quote);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + quote.length);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
}

const copilotItems = () => [...document.querySelectorAll<HTMLButtonElement>("[data-copilot-selection-action]")].map((button) => button.dataset.copilotSelectionAction);

it("carries an explicit one-turn AI capability with the current composer text", () => {
  requestCopilot("Review this repository recovery", { capability: "repository-merge" });
  expect(takeCopilotRequest()).toMatchObject({ text: "Review this repository recovery", capability: "repository-merge" });
});

let unregister: () => void = () => undefined;

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  window.history.pushState({}, "", "/app/books/book-1/chapters/001-the-gate");
  useAssistantStore.setState({ open: false, launchMode: null });
  takeCopilotRequest();
  unregister = registerCopilotSelectionMenu();
});

afterEach(() => {
  cleanup();
  unregister();
  window.getSelection()?.removeAllRanges();
  selectionMenuRegistry.setState({ extensions: [] });
  window.history.pushState({}, "", "/");
});

describe("the Copilot in the menu of a selection", () => {
  it("offers its items on a passage selected in a text field, and «Explain this» opens the Copilot with the request in its composer, not sent", async () => {
    page();
    const field = screen.getByTestId<HTMLTextAreaElement>("field");
    selectInField(field, "Nobody opens it.");
    fireEvent.contextMenu(field, { clientX: 40, clientY: 40 });
    const menu = screen.getByRole("menu");
    expect(copilotItems()).toEqual(ITEMS);
    expect(within(menu).getByRole("group", { name: "Copilot" })).toBeInTheDocument();
    // The field's own items stay.
    expect(within(menu).getByRole("menuitem", { name: i18n.t("ctx.cut") as string })).toBeInTheDocument();

    const notified = vi.fn();
    const stop = onCopilotRequest(notified);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Explain this" }));
    stop();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(notified).toHaveBeenCalledTimes(1);
    expect(useAssistantStore.getState()).toMatchObject({ open: true, launchMode: "chat" });
    const request = takeCopilotRequest();
    expect(request?.text).toBe("Explain this passage: what it does here, and why.\n«Nobody opens it.»");
    // Taken once: the panel puts it in the composer, and nothing else does.
    expect(takeCopilotRequest()).toBeNull();
  });

  it("opens from the keyboard (Shift+F10) on the focused field, its items reached with the arrows, in Italian too", async () => {
    await i18n.changeLanguage("it");
    page();
    const field = screen.getByTestId<HTMLTextAreaElement>("field");
    selectInField(field, "Mira walks to the gate.");
    fireEvent.keyDown(field, { key: "F10", shiftKey: true });
    const menu = screen.getByRole("menu");
    const first = within(menu).getByRole("menuitem", { name: "Chiedi al Copilot di questo" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Spiega questo" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Modifica con un prompt…" }));
    expect(takeCopilotRequest()?.text).toBe("Proponi una nuova versione di questo passaggio (una proposta accanto al testo: non si sovrascrive nulla).\n«Mira walks to the gate.»\nCome: ");
  });

  it("works on the text of a page too, and stays out of the menu with nothing selected or outside a book", () => {
    page();
    const prose = screen.getByTestId("prose");
    selectText(prose.firstChild!, "the color of old steel");
    fireEvent.contextMenu(prose, { clientX: 40, clientY: 40 });
    expect(copilotItems()).toEqual(ITEMS);
    fireEvent.click(screen.getByRole("menuitem", { name: "Merge with a prompt…" }));
    expect(takeCopilotRequest()?.text).toContain("«the color of old steel»");

    // A field with nothing selected: the menu of the field, without the Copilot's items.
    const field = screen.getByTestId<HTMLTextAreaElement>("field");
    field.focus();
    field.setSelectionRange(3, 3);
    fireEvent.contextMenu(field, { clientX: 40, clientY: 40 });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(copilotItems()).toEqual([]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    // Outside a book (the settings), nothing of the Copilot either.
    window.history.pushState({}, "", "/app/settings");
    selectInField(field, "Nobody opens it.");
    fireEvent.contextMenu(field, { clientX: 40, clientY: 40 });
    expect(copilotItems()).toEqual([]);
  });
});
