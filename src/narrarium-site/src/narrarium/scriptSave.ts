/**
 * Saving a script from the page of its scene without loss: the file is its frontmatter as it was read plus the body of the editor, so only the lines
 * of the blocks that were edited change. When the fields of the frontmatter were changed, only those keys are set (or taken out) and every other key,
 * comment and byte stays (`patchScriptFrontmatter`); a frontmatter that cannot be read is never rewritten.
 */

export interface ScriptMetaEntry {
  key: string;
  value: string | string[];
}

/** A frontmatter that cannot be read, when a save would have to change it. */
export class ScriptFrontmatterUnreadableError extends Error {
  readonly code = "SCRIPT_FRONTMATTER_UNREADABLE";
  constructor() {
    super("The frontmatter of this script cannot be read: it is kept as it is and its fields cannot be changed here.");
    this.name = "ScriptFrontmatterUnreadableError";
  }
}

function scalar(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * The text to save. `prefix` is the frontmatter part of the file as it was read (`null` for a script that does not exist yet: `create` writes it, and
 * the fields already set are added to it).
 */
export async function scriptFileForSave(input: { prefix: string | null; body: string; entries: readonly ScriptMetaEntry[]; savedEntries: readonly ScriptMetaEntry[]; create: () => string }): Promise<string> {
  // A new script is written whole (its canonical frontmatter), with the fields the author already set on top.
  const before = new Map((input.prefix === null ? [] : input.savedEntries).map((entry) => [entry.key, JSON.stringify(entry.value)]));
  const now = new Set(input.entries.map((entry) => entry.key));
  const set = Object.fromEntries(input.entries.filter((entry) => before.get(entry.key) !== JSON.stringify(entry.value)).map((entry) => [entry.key, Array.isArray(entry.value) ? entry.value : scalar(entry.value)]));
  const remove = input.prefix === null ? [] : input.savedEntries.filter((entry) => !now.has(entry.key)).map((entry) => entry.key);
  const file = input.prefix === null ? input.create() : input.prefix + input.body;
  if (!Object.keys(set).length && !remove.length) return file;
  const { patchScriptFrontmatter } = await import("narrarium-engine/script");
  const patched = patchScriptFrontmatter(file, { set, remove });
  if (patched === null) throw new ScriptFrontmatterUnreadableError();
  return patched;
}

/** The line of the body that a line of the file is (the editor shows the body), or `undefined` for a line of the frontmatter. */
export function scriptBodyLine(fileLine: number | undefined, prefix: string | null): number | undefined {
  if (!fileLine) return undefined;
  const offset = prefix ? (prefix.match(/\n/g) ?? []).length : 0;
  return fileLine > offset ? fileLine - offset : undefined;
}

/**
 * What to tell the author when a save of a script is refused: the problems the change brings, each on the line of the body the editor shows; `null`
 * for any other failure (the page says it its own way).
 */
export function scriptSaveFailure(error: unknown, prefix: string | null, t: (key: string, options?: Record<string, unknown>) => string): { title: string; description: string } | null {
  if (error instanceof ScriptFrontmatterUnreadableError) return { title: t("common.saveFailed"), description: t("scriptEditor.frontmatterUnreadable", { reason: "YAML" }) };
  const checks = typeof error === "object" && error !== null && (error as { name?: unknown }).name === "ScriptLedgerValidationError" ? (error as { checks?: Array<{ line?: number; message: string }> }).checks : undefined;
  if (!checks) return null;
  return {
    title: t("scriptEditor.saveRefused"),
    description: checks.map((check) => {
      const line = scriptBodyLine(check.line, prefix);
      return line ? t("scriptEditor.saveRefusedLine", { line, message: check.message }) : check.message;
    }).join("\n"),
  };
}
