import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { ScriptEditor } from "@/components/script/ScriptEditor";
import { useScriptDocument } from "@/components/script/useScriptDocument";
import type { BookStructure } from "@/types/book";
import { polyfillRadix } from "./helpers/radix";

const last = (list: readonly string[]): string => list[list.length - 1];

// B07: a script whose structure is unsure (a block never closed) is never rewritten: opening it writes nothing, its blocks are shown read-only with
// its problems and their lines, and it is repaired as text; once its structure is clear its blocks can be edited again. The problems are said in the
// language of the interface.

beforeAll(() => polyfillRadix());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

const structure = { characters: [], locations: [], items: [], factions: [], secrets: [], timelines: [] } as unknown as BookStructure;
const BROKEN = ["{section title=\"Cave\"", "  [tell] A woman has died.", "  @pov character:a", "  [action] He runs."].join("\n");

function Harness({ text, changes }: { text: string; changes: string[] }) {
  const editor = useScriptDocument(text, { onChange: (next) => changes.push(next) });
  return <ScriptEditor editor={editor} structure={structure} bookId="book-1" />;
}

describe("a script that cannot be edited as blocks", () => {
  it("is shown read-only with its problems by line, nothing is written, and it is repaired as text", async () => {
    await i18n.changeLanguage("en");
    const changes: string[] = [];
    render(<Harness text={BROKEN} changes={changes} />);
    expect(changes).toEqual([]);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The structure of this script is not clear");
    expect(alert).toHaveTextContent("Line 1:");
    expect(within(screen.getByRole("group", { name: "Telling" })).getByRole("textbox", { name: "Telling" })).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Add block" })).toBeNull();
    const problems = screen.getByRole("region", { name: "Problems of the script" });
    expect(within(problems).getByRole("button", { name: "Go to line 1" })).toBeInTheDocument();
    expect(within(problems).getByRole("button", { name: "Go to line 3" })).toBeInTheDocument();
    expect(problems).toHaveTextContent("This is not a directive: write it as @name{content}.");

    fireEvent.click(within(alert).getByRole("button", { name: "Edit as text" }));
    const area = screen.getByRole("textbox", { name: "The text of the script" }) as HTMLTextAreaElement;
    expect(area.value).toBe(BROKEN);
    fireEvent.click(within(problems).getByRole("button", { name: "Go to line 3" }));
    expect(area.value.slice(area.selectionStart, area.selectionEnd)).toBe("  @pov character:a");

    fireEvent.change(area, { target: { value: `${BROKEN.replace("@pov character:a", "@pov{character:a}")}\n}\n` } });
    expect(last(changes)).toBe(`${BROKEN.replace("@pov character:a", "@pov{character:a}")}\n}\n`);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Blocks" }));
    expect(within(screen.getByRole("group", { name: "Telling" })).getByRole("textbox", { name: "Telling" })).not.toHaveAttribute("readonly");
  });

  it("says its problems in Italian", async () => {
    await i18n.changeLanguage("it");
    render(<Harness text={BROKEN} changes={[]} />);
    expect(screen.getByRole("alert")).toHaveTextContent("La struttura di questo script non è chiara");
    expect(screen.getByRole("alert")).toHaveTextContent("Il blocco section aperto qui non viene mai chiuso");
    expect(screen.getByRole("button", { name: "Modifica come testo" })).toBeInTheDocument();
  });
});
