import { describe, expect, it } from "vitest";
import { scriptBodyLine, scriptFileForSave, scriptSaveFailure, ScriptFrontmatterUnreadableError } from "@/narrarium/scriptSave";

// F-S1: saving a script from the page of its scene keeps the file as it was read except what was edited: the frontmatter as written when its fields
// did not change (comments, quotes, keys the page does not know), only the changed keys otherwise; a frontmatter that cannot be read is never
// rewritten. A refused save names the lines of the body the editor shows.

const PREFIX = "---\ntype: script\n# the author's note\ntitle: 'Cave'\nreveal_policy:\n  secret:x: protect\nnumber: 1\n---\n\n";
const BODY = "@pov{character:a}\n[action] He runs.\n";
const entries = [{ key: "type", value: "script" }, { key: "title", value: "Cave" }, { key: "reveal_policy", value: "{\"secret:x\":\"protect\"}" }, { key: "number", value: "1" }];
const t = (key: string, options?: Record<string, unknown>) => `${key}${options ? JSON.stringify(options) : ""}`;

describe("saving a script without loss", () => {
  it("keeps the frontmatter as it was written when its fields did not change", async () => {
    expect(await scriptFileForSave({ prefix: PREFIX, body: BODY, entries, savedEntries: entries, create: () => "never" })).toBe(PREFIX + BODY);
  });

  it("changes only the keys that changed, every other key and comment kept", async () => {
    const changed = [...entries, { key: "ghostwriter", value: "noir" }].filter((entry) => entry.key !== "number");
    const file = await scriptFileForSave({ prefix: PREFIX, body: BODY, entries: changed, savedEntries: entries, create: () => "never" });
    expect(file).toContain("# the author's note\n");
    expect(file).toContain("title: 'Cave'\n");
    expect(file).toContain("reveal_policy:\n  secret:x: protect\n");
    expect(file).toMatch(/^ghostwriter: noir$/m);
    expect(file).not.toMatch(/^number:/m);
    expect(file.endsWith(`---\n\n${BODY}`)).toBe(true);
  });

  it("never rewrites a frontmatter it cannot read, and writes a new script whole", async () => {
    await expect(scriptFileForSave({ prefix: "---\ntitle: [broken\n---\n\n", body: BODY, entries: [{ key: "title", value: "x" }], savedEntries: [], create: () => "never" })).rejects.toBeInstanceOf(ScriptFrontmatterUnreadableError);
    expect(await scriptFileForSave({ prefix: "---\ntitle: [broken\n---\n\n", body: BODY, entries: [], savedEntries: [], create: () => "never" })).toBe(`---\ntitle: [broken\n---\n\n${BODY}`);
    expect(await scriptFileForSave({ prefix: null, body: BODY, entries: [], savedEntries: [], create: () => "created" })).toBe("created");
    const created = await scriptFileForSave({ prefix: null, body: BODY, entries: [{ key: "ghostwriter", value: "noir" }], savedEntries: [{ key: "ghostwriter", value: "noir" }], create: () => `---\ntype: script\ntitle: New\n---\n\n${BODY}` });
    expect(created).toBe(`---\ntype: script\ntitle: New\nghostwriter: noir\n---\n\n${BODY}`);
  });

  it("says a refused save on the lines of the body", () => {
    expect(scriptBodyLine(11, PREFIX)).toBe(2);
    expect(scriptBodyLine(3, PREFIX)).toBeUndefined();
    const failure = scriptSaveFailure({ name: "ScriptLedgerValidationError", checks: [{ line: 11, message: "Invalid script command syntax: @pov x" }] }, PREFIX, t);
    expect(failure).toEqual({ title: "scriptEditor.saveRefused", description: "scriptEditor.saveRefusedLine{\"line\":2,\"message\":\"Invalid script command syntax: @pov x\"}" });
    expect(scriptSaveFailure(new Error("network"), PREFIX, t)).toBeNull();
  });
});
