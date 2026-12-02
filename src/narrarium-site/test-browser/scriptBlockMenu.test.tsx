import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { ScriptEditor } from "@/components/script/ScriptEditor";
import { useScriptDocument } from "@/components/script/useScriptDocument";
import type { ScriptNode } from "narrarium/script";
import type { BookStructure } from "@/types/book";
import { openMenu, polyfillRadix } from "./helpers/radix";

const last = (list: readonly string[]): string => list[list.length - 1];

// B10 (wave 1): the actions of a block of a script open from its «⋯» button (a finger, a mouse, Enter on the button), from a right click on its header
// and from the keyboard on the block (Shift+F10, the context menu key); the page adds its own actions to the same menu (the Scripting area's AI actions).

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const structure = { characters: [], locations: [], items: [], factions: [], secrets: [], timelines: [] } as unknown as BookStructure;

function Harness({ text, changes, actions }: { text: string; changes: string[]; actions?: (node: ScriptNode) => Array<{ id: string; label: string; run(): void }> }) {
  const editor = useScriptDocument(text, { onChange: (next) => changes.push(next) });
  return <ScriptEditor editor={editor} structure={structure} bookId="book-1" blockActions={actions} />;
}

describe("the menu of a block", () => {
  it("opens from a right click on the block's header and acts on that block", () => {
    const changes: string[] = [];
    render(<Harness text={"[action] First.\n[action] Second.\n"} changes={changes} />);
    const second = screen.getAllByRole("group", { name: "Action" })[1];
    fireEvent.contextMenu(within(second).getAllByText("Action")[0]);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Move up/ }));
    expect(last(changes)).toBe("[action] Second.\n[action] First.\n");
  });

  it("opens from the keyboard on a block (Shift+F10 and the context menu key) and from its button on a touch screen", () => {
    render(<Harness text={"[action] First.\n"} changes={[]} />);
    const card = screen.getByRole("group", { name: "Action" });
    card.focus();
    fireEvent.keyDown(card, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.keyDown(card, { key: "ContextMenu" });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    const button = within(card).getByRole("button", { name: "Actions of the block: Action" });
    expect(button.className).toMatch(/h-10 w-10/);
    expect(within(openMenu(button)).getByRole("menuitem", { name: /Duplicate/ })).toBeInTheDocument();
  });

  it("carries the actions the page adds, for the block they are about", async () => {
    const run = vi.fn();
    render(<Harness text={"[action] First.\n[gesture] A nod.\n"} changes={[]} actions={(node) => (node.type === "primitive" && node.kind === "gesture" ? [{ id: "explain", label: "Explain this block", run }] : [])} />);
    expect(within(openMenu(screen.getByRole("button", { name: "Actions of the block: Action" }))).queryByRole("menuitem", { name: "Explain this block" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    const menu = openMenu(screen.getByRole("button", { name: "Actions of the block: Gesture" }));
    await act(async () => { fireEvent.click(within(menu).getByRole("menuitem", { name: "Explain this block" })); });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("moves the focus to the next block when one is deleted, and locks a block for the author", () => {
    const changes: string[] = [];
    render(<Harness text={"[action] First.\n[gesture] A nod.\n"} changes={changes} />);
    const menu = openMenu(screen.getByRole("button", { name: "Actions of the block: Action" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Lock/ }));
    expect(last(changes)).toBe("[action locked=true] First.\n[gesture] A nod.\n");
    expect(within(screen.getByRole("group", { name: "Action" })).getByRole("img", { name: "Locked" })).toBeInTheDocument();
    fireEvent.click(within(openMenu(screen.getByRole("button", { name: "Actions of the block: Action" }))).getByRole("menuitem", { name: /Delete/ }));
    expect(last(changes)).toBe("[gesture] A nod.\n");
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Gesture" }));
  });
});
