import type { ParsedScriptBody, ScriptLedgerCheck } from "./semantics.js";

/**
 * The checks of a scene's prose against its script: a forbidden term of a secret on the page (error), a writer truth written almost word for word
 * (warning), a directive of the script copied into the prose (error). They are read live (the doctor, the Scripting area, a draft just generated): the
 * ledger does not hold them, so an edit of the prose never makes the ledger out of date.
 */

const DIRECTIVE_LINE = /^@[a-z][a-z0-9_]*\{.*\}$/;

function summarize(value: string, length: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= length ? normalized : `${normalized.slice(0, Math.max(0, length - 1)).trimEnd()}…`;
}

function find(text: string, value: string): { line: number; snippet: string } | null {
  const needle = value.toLowerCase();
  for (const [index, line] of text.split(/\r?\n/).entries()) if (line.toLowerCase().includes(needle)) return { line: index + 1, snippet: summarize(line.trim(), 160) };
  return null;
}

/** The problems of `prose` (the body of the scene, without its frontmatter) against what its script says; each names `prosePath`. */
export function scriptProseChecks(script: Pick<ParsedScriptBody, "secrets">, prose: string, options: { prosePath: string }): ScriptLedgerCheck[] {
  const checks: ScriptLedgerCheck[] = [];
  const path = options.prosePath;
  for (const secret of script.secrets) {
    for (const term of [...new Set([...secret.forbidden_on_page, ...secret.forbidden].map((value) => value.trim()).filter(Boolean))]) {
      const found = find(prose, term);
      if (found) checks.push({ severity: "error", code: "forbidden-term-in-prose", path, line: found.line, message: `Forbidden term "${term}" from ${secret.ref} appears in prose: ${found.snippet}` });
    }
    for (const truth of secret.writer_truth.flatMap((value) => value.split(";").map((part) => part.trim()).filter(Boolean))) {
      if (truth.length < 12) continue;
      const found = find(prose, truth);
      if (found) checks.push({ severity: "warning", code: "writer-truth-leaked-into-prose", path, line: found.line, message: `Writer truth from ${secret.ref} appears almost verbatim in prose: ${found.snippet}` });
    }
  }
  for (const [index, line] of prose.split(/\r?\n/).entries()) {
    if (DIRECTIVE_LINE.test(line.trim())) checks.push({ severity: "error", code: "directive-leaked-into-prose", path, line: index + 1, message: `Script directive leaked into prose: ${line.trim()}` });
  }
  return checks;
}
