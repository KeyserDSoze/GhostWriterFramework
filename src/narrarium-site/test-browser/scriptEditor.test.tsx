import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { ScriptEditor } from "@/components/script/ScriptEditor";
import { useScriptDocument } from "@/components/script/useScriptDocument";
import type { BookStructure } from "@/types/book";
import { chooseMenuItem, openMenu, polyfillRadix } from "./helpers/radix";

const last = (list: readonly string[]): string => list[list.length - 1];

// F-S1 and B09: the Script editor edits ONE lossless document. A block edit changes the lines of that block and nothing else (a v1 emotion, a v2
// directive, a secret's writer truth, a comment, an attribute nobody knows stay as they were written); the text mode is the same document (switching
// keeps everything); blocks are inserted, duplicated and moved; undo and redo step through the edits.

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const structure = { characters: [], locations: [], items: [], factions: [], secrets: [], timelines: [] } as unknown as BookStructure;

const SCRIPT = [
  "@scene_goal{Save the child}",
  "# the author's own note",
  "{Malachia is afraid}",
  "{section title=\"Cave\" pov=character:malachia mood=grim",
  "  [action] He lifts the child.",
  "  {secret ref=secret:the-queen mode=protect",
  "    [surface] A nameless child survives.",
  "    [truth] The woman was Mariamne.",
  "  }",
  "  @writer_truth{kept as written}",
  "}",
  "",
].join("\n");

function Harness({ text, changes }: { text: string; changes: string[] }) {
  const editor = useScriptDocument(text, { onChange: (next) => changes.push(next) });
  return <ScriptEditor editor={editor} structure={structure} bookId="book-1" />;
}

const lines = (text: string) => text.split("\n");
const changedLines = (before: string, after: string) => {
  const left = lines(before), right = lines(after);
  return Array.from({ length: Math.max(left.length, right.length) }, (_, index) => index).filter((index) => left[index] !== right[index]).map((index) => index + 1);
};
const block = (label: string, index = 0) => screen.getAllByRole("group", { name: label })[index];

describe("the Script editor", () => {
  it("opens a script without writing anything, and an edit of one block changes only its line", () => {
    const changes: string[] = [];
    render(<Harness text={SCRIPT} changes={changes} />);
    expect(changes).toEqual([]);
    const action = block("Action");
    fireEvent.change(within(action).getByRole("textbox", { name: "Action" }), { target: { value: "He lifts the child and runs." } });
    const saved = last(changes);
    expect(changedLines(SCRIPT, saved)).toEqual([5]);
    expect(lines(saved)[4]).toBe("  [action] He lifts the child and runs.");

    const section = block("Scene");
    fireEvent.change(within(section).getByRole("textbox", { name: "Title" }), { target: { value: "The cave" } });
    expect(changedLines(SCRIPT, last(changes))).toEqual([4, 5]);
    expect(lines(last(changes))[3]).toBe("{section title=\"The cave\" pov=character:malachia mood=grim");
    expect(last(changes)).toContain("{Malachia is afraid}\n");
    expect(last(changes)).toContain("    [truth] The woman was Mariamne.\n");
    expect(last(changes)).toContain("# the author's own note\n");
  });

  it("is the same document as blocks and as text: switching keeps everything, and a text edit appears as a block", () => {
    const changes: string[] = [];
    render(<Harness text={SCRIPT} changes={changes} />);
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    const area = screen.getByRole("textbox", { name: "The text of the script" }) as HTMLTextAreaElement;
    expect(area.value).toBe(SCRIPT);
    fireEvent.change(area, { target: { value: SCRIPT.replace("  [action] He lifts the child.\n", "  [action] He lifts the child.\n  [gesture] A hand on the knife.\n") } });
    fireEvent.click(screen.getByRole("radio", { name: "Blocks" }));
    expect(within(block("Gesture")).getByRole("textbox", { name: "Gesture" })).toHaveValue("A hand on the knife.");
    expect(last(changes)).toBe(SCRIPT.replace("  [action] He lifts the child.\n", "  [action] He lifts the child.\n  [gesture] A hand on the knife.\n"));
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect((screen.getByRole("textbox", { name: "The text of the script" }) as HTMLTextAreaElement).value).toBe(last(changes));
  });

  it("inserts, duplicates and moves blocks, and undoes and redoes each step", async () => {
    const changes: string[] = [];
    render(<Harness text={"[action] First.\n[action] Second.\n"} changes={changes} />);
    chooseMenuItem(screen.getByRole("button", { name: "Add block" }), "Gesture");
    expect(last(changes)).toBe("[action] First.\n[action] Second.\n[gesture]\n");

    chooseMenuItem(screen.getAllByRole("button", { name: "Actions of the block: Action" })[0], "Duplicate");
    expect(last(changes)).toBe("[action] First.\n[action] First.\n[action] Second.\n[gesture]\n");

    const second = block("Action", 2);
    second.focus();
    fireEvent.keyDown(second, { key: "ArrowUp", altKey: true });
    expect(last(changes)).toBe("[action] First.\n[action] Second.\n[action] First.\n[gesture]\n");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last(changes)).toBe("[action] First.\n[action] First.\n[action] Second.\n[gesture]\n");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last(changes)).toBe("[action] First.\n[action] Second.\n");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(last(changes)).toBe("[action] First.\n[action] Second.\n[gesture]\n");

    const gesture = block("Gesture");
    gesture.focus();
    await act(async () => { fireEvent.keyDown(gesture, { key: "Delete" }); });
    expect(last(changes)).toBe("[action] First.\n[action] Second.\n");
  });

  it("keeps every attribute, also the ones it does not know, editable in the block's attributes", () => {
    const changes: string[] = [];
    render(<Harness text={SCRIPT} changes={changes} />);
    const section = block("Scene");
    fireEvent.click(within(section).getByText("Attributes (1)"));
    fireEvent.change(within(section).getByRole("textbox", { name: "Value: mood" }), { target: { value: "bleak" } });
    expect(lines(last(changes))[3]).toBe("{section title=\"Cave\" pov=character:malachia mood=bleak");
  });

  it("shows each block's line and opens the block menu with its actions", () => {
    render(<Harness text={SCRIPT} changes={[]} />);
    expect(within(block("Action")).getByText("Line 5")).toBeInTheDocument();
    const menu = openMenu(within(block("Action")).getByRole("button", { name: "Actions of the block: Action" }));
    for (const name of ["Move up", "Move down", "Move into the block above", "Move out of its block", "Duplicate", "Delete"]) expect(within(menu).getByRole("menuitem", { name: new RegExp(name) })).toBeInTheDocument();
  });
});
