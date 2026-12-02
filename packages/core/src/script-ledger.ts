import matter from "./frontmatter.js";
import { scriptSchema, type ScriptFrontmatter } from "./schemas.js";
import { renderMarkdown } from "./templates.js";
import { analyzeScript, type ParsedScriptSecretOccurrence, type ScriptCommand, type ScriptContinuityOccurrence, type ScriptLedgerCheck, type ScriptVariableOccurrence } from "./script/semantics.js";

export { parseScriptBody, type ParsedScriptBody, type ParsedScriptSecretOccurrence, type ScriptCommand, type ScriptContinuityOccurrence, type ScriptLedgerCheck, type ScriptSecretMode, type ScriptVariableOccurrence } from "./script/semantics.js";
export { scriptProseChecks } from "./script/prose-checks.js";

/**
 * The script ledger, `state/script-ledger.md`: what every script of the book says about its secrets, variables and continuity, with the checks of the
 * scripts, generated from the files and never written by hand. Schema 2 reads the scripts, the numbers of the chapters and the thresholds of the
 * secrets, and NOT the prose: the checks of the prose against a script are read live (`scriptProseChecks`), so an edit of the prose never makes the
 * ledger out of date. Every host writes it in the same commit as the script it changed.
 */

export const SCRIPT_LEDGER_PATH = "state/script-ledger.md";
const SCHEMA_VERSION = 2 as const;
export const SCRIPT_LEDGER_SCHEMA_VERSION = SCHEMA_VERSION;

/** The path of a scene's script, `scripts/<chapter>/<NNN-scene>.md`: a file there must be a script; any other Markdown under `scripts/` may be something else. */
export const SCENE_SCRIPT_PATH = /^scripts\/[^/]+\/\d{3}(?:-[^/]+)?\.md$/;

/** Whether the ledger is built from this file (a script, a chapter's `chapter.md` for its number, a secret for its thresholds). Prose is not. */
export function isScriptLedgerSource(path: string): boolean {
  return /^scripts\/.+\.md$/.test(path) || /^chapters\/[^/]+\/chapter\.md$/.test(path) || /^secrets\/[^/]+\.md$/.test(path);
}

export type ScriptLedgerSourceFile = { path: string; content: string };
export type ScriptLedgerSecretOccurrence = ParsedScriptSecretOccurrence & { script_path: string; chapter: string; chapter_number: number | null; paragraph: string; paragraph_number: number; title: string; canonical_secret: { exists: boolean; path?: string; title?: string; known_from?: string; reveal_in?: string; false_beliefs?: string[]; reveal_strategy?: string } };
export type ScriptLedgerVariableOccurrence = ScriptVariableOccurrence & { script_path: string; chapter: string; chapter_number: number | null; paragraph: string; paragraph_number: number };
export type ScriptLedgerContinuityOccurrence = ScriptContinuityOccurrence & { script_path: string; chapter: string; chapter_number: number | null; paragraph: string; paragraph_number: number };
export type ScriptLedger = {
  schema_version: typeof SCHEMA_VERSION; generated_at: string;
  scripts: Array<{ path: string; chapter: string; chapter_number: number | null; paragraph: string; paragraph_number: number; title: string; scene_uid?: string; chapter_uid?: string; location?: string; pov?: string; scene_goal?: string; commands: ScriptCommand[]; directives: ScriptCommand[] }>;
  secrets: ScriptLedgerSecretOccurrence[];
  variables: { timeline: ScriptLedgerVariableOccurrence[]; latest_by_name: Record<string, { value?: string; script_path: string; line: number }> };
  continuity: { state_changes: ScriptLedgerContinuityOccurrence[]; open_loops: ScriptLedgerContinuityOccurrence[]; payoffs_later: ScriptLedgerContinuityOccurrence[]; payoffs_now: ScriptLedgerContinuityOccurrence[]; false_history: ScriptLedgerContinuityOccurrence[]; other: ScriptLedgerContinuityOccurrence[] };
  checks: ScriptLedgerCheck[];
};

type CanonicalSecret = { path: string; title: string; known_from?: string; reveal_in?: string; false_beliefs: string[]; reveal_strategy?: string };

function check(checks: ScriptLedgerCheck[], severity: ScriptLedgerCheck["severity"], code: string, path: string, message: string, line?: number) {
  checks.push({ severity, code, path, message, ...(line ? { line } : {}) });
}
function optional(value: unknown): string | undefined { return typeof value === "string" && value.trim() ? value.trim() : undefined; }
function readFrontmatter(raw: string): { data: Record<string, unknown>; content: string; error?: string } {
  try {
    return matter(raw);
  } catch (error) {
    return { data: {}, content: raw, error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
  }
}

function chapterNumber(ref: string, chapters: Map<string, number>): number | null { const slug = ref.replace(/^chapter:/, ""); return chapters.get(slug) ?? null; }
function position(left: { chapter_number: number | null; paragraph_number: number; line: number; script_path: string }, right: { chapter_number: number | null; paragraph_number: number; line: number; script_path: string }) { return (left.chapter_number ?? Number.MAX_SAFE_INTEGER) - (right.chapter_number ?? Number.MAX_SAFE_INTEGER) || left.paragraph_number - right.paragraph_number || left.line - right.line || left.script_path.localeCompare(right.script_path); }
function resolveChapter(ref: string, chapters: Map<string, number>): number | null { const direct = Number(ref); if (Number.isFinite(direct) && direct > 0) return direct; const slug = ref.replace(/^chapter:/, ""); return chapters.get(slug) ?? (/^(\d{3,})-/.exec(slug) ? Number(RegExp.$1) : null); }
function summarize(value: string, length: number): string { const normalized = value.replace(/\s+/g, " ").trim(); return normalized.length <= length ? normalized : `${normalized.slice(0, Math.max(0, length - 1)).trimEnd()}…`; }

/** The `generated_at` written in a ledger, when it can be read. */
export function scriptLedgerGeneratedAt(content: string | null | undefined): string | undefined {
  return content ? /^generated_at:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(content)?.[1].trim() : undefined;
}

/**
 * The ledger of `files` (the scripts, the `chapter.md` of the chapters and the secrets; other files are ignored). With `previousContent` (the ledger
 * as it is in the book), a ledger that says the same keeps its `generated_at`, so regenerating it changes nothing when nothing changed.
 */
export function buildScriptLedgerDocument(files: Iterable<ScriptLedgerSourceFile>, options: { generatedAt?: string; previousContent?: string | null } = {}): { path: typeof SCRIPT_LEDGER_PATH; content: string; ledger: ScriptLedger } {
  const previousAt = options.previousContent ? scriptLedgerGeneratedAt(options.previousContent) : undefined;
  if (previousAt && options.previousContent) {
    const same = buildLedger(files, previousAt);
    if (same.content === options.previousContent) return same;
  }
  return buildLedger(files, options.generatedAt ?? new Date().toISOString());
}

function buildLedger(files: Iterable<ScriptLedgerSourceFile>, generatedAt: string): { path: typeof SCRIPT_LEDGER_PATH; content: string; ledger: ScriptLedger } {
  const source = new Map<string, string>(); for (const file of files) source.set(file.path.replace(/^\.\//, "").replace(/\\/g, "/"), file.content);
  const chapters = new Map<string, number>(), canonical = new Map<string, CanonicalSecret>();
  for (const [path, raw] of source) {
    const chapter = /^chapters\/([^/]+)\/chapter\.md$/.exec(path); if (chapter) { const number = Number(readFrontmatter(raw).data.number); if (Number.isFinite(number)) chapters.set(chapter[1], number); }
    const secret = /^secrets\/([^/]+)\.md$/.exec(path); if (secret) { const data = readFrontmatter(raw).data, ref = String(data.id ?? `secret:${secret[1]}`); canonical.set(ref.toLowerCase(), { path, title: String(data.title ?? ref), known_from: optional(data.known_from), reveal_in: optional(data.reveal_in), false_beliefs: Array.isArray(data.false_beliefs) ? data.false_beliefs.map(String).filter(Boolean) : [], reveal_strategy: optional(data.reveal_strategy) }); }
  }
  const checks: ScriptLedgerCheck[] = [], scripts: ScriptLedger["scripts"] = [], secrets: ScriptLedgerSecretOccurrence[] = [], timeline: ScriptLedgerVariableOccurrence[] = [];
  const continuity: ScriptLedger["continuity"] = { state_changes: [], open_loops: [], payoffs_later: [], payoffs_now: [], false_history: [], other: [] };
  for (const [path, raw] of [...source].filter(([path]) => /^scripts\/.*\.md$/.test(path)).sort(([a], [b]) => a.localeCompare(b))) {
    const document = readFrontmatter(raw);
    // A Markdown file under scripts/ that is not a scene's script and does not say it is one (a README, a chapter's notes) is not a script.
    if (!SCENE_SCRIPT_PATH.test(path) && document.data.type !== "script") continue;
    if (document.error) { check(checks, "error", "invalid-script-frontmatter", path, `The frontmatter cannot be read: ${document.error}`); continue; }
    let frontmatter: ScriptFrontmatter; try { frontmatter = scriptSchema.parse(document.data); } catch (error) { check(checks, "error", "invalid-script-frontmatter", path, error instanceof Error ? error.message : String(error)); continue; }
    const bodyOffset = raw.slice(0, raw.length - document.content.length).split("\n").length - 1;
    const parsed = analyzeScript(document.content, { path, lineOffset: bodyOffset }).body; checks.push(...parsed.checks);
    const chapterSlug = frontmatter.chapter.replace(/^chapter:/, ""), number = chapterNumber(frontmatter.chapter, chapters);
    const pov = parsed.sceneDirectives.find((entry) => entry.command === "pov"), goal = parsed.sceneDirectives.find((entry) => entry.command === "scene_goal"); if (!pov) check(checks, "warning", "missing-pov", path, "Script has no @pov directive."); if (!goal) check(checks, "warning", "missing-scene-goal", path, "Script has no @scene_goal directive.");
    const sceneUid = optional(frontmatter.scene_uid), chapterUid = optional(frontmatter.chapter_uid);
    scripts.push({ path, chapter: `chapter:${chapterSlug}`, chapter_number: number, paragraph: frontmatter.paragraph, paragraph_number: frontmatter.number, title: frontmatter.title, ...(sceneUid ? { scene_uid: sceneUid } : {}), ...(chapterUid ? { chapter_uid: chapterUid } : {}), location: frontmatter.location, pov: pov?.content, scene_goal: goal?.content, commands: parsed.commands, directives: parsed.sceneDirectives });
    for (const item of parsed.secrets) { const known = canonical.get(item.ref.toLowerCase()), occurrence: ScriptLedgerSecretOccurrence = { ...item, script_path: path, chapter: `chapter:${chapterSlug}`, chapter_number: number, paragraph: frontmatter.paragraph, paragraph_number: frontmatter.number, title: frontmatter.title, canonical_secret: known ? { exists: true, ...known } : { exists: false, path: item.ref ? `secrets/${item.ref.replace(/^secret:/, "")}.md` : undefined } }; secrets.push(occurrence); if (item.ref && !known) check(checks, "warning", "missing-secret-ref", path, `Script references missing secret: ${item.ref}.`, item.line); if (known?.reveal_in && number !== null) { const reveal = resolveChapter(known.reveal_in, chapters); if (item.mode === "reveal" && reveal !== null && number < reveal) check(checks, "error", "reveal-before-reveal-in", path, `${item.ref} is revealed in chapter ${number}, before reveal_in ${known.reveal_in}.`, item.line); if (item.mode === "protect" && reveal !== null && number > reveal) check(checks, "warning", "protect-after-reveal", path, `${item.ref} is still protected after reveal_in ${known.reveal_in}.`, item.line); } }
    parsed.variables.forEach((item) => timeline.push({ ...item, script_path: path, chapter: `chapter:${chapterSlug}`, chapter_number: number, paragraph: frontmatter.paragraph, paragraph_number: frontmatter.number }));
    parsed.continuity.forEach((item) => { const occurrence = { ...item, script_path: path, chapter: `chapter:${chapterSlug}`, chapter_number: number, paragraph: frontmatter.paragraph, paragraph_number: frontmatter.number }; if (item.kind === "state_change") continuity.state_changes.push(occurrence); else if (item.kind === "open_loop") continuity.open_loops.push(occurrence); else if (item.kind === "payoff_later") continuity.payoffs_later.push(occurrence); else if (item.kind === "payoff_now") continuity.payoffs_now.push(occurrence); else if (item.kind === "false_history") continuity.false_history.push(occurrence); else continuity.other.push(occurrence); });
  }
  scripts.sort((a, b) => (a.chapter_number ?? Number.MAX_SAFE_INTEGER) - (b.chapter_number ?? Number.MAX_SAFE_INTEGER) || a.chapter.localeCompare(b.chapter) || a.paragraph_number - b.paragraph_number || a.path.localeCompare(b.path)); secrets.sort(position); timeline.sort(position); Object.values(continuity).forEach((items) => items.sort(position));
  const reveals = new Map<string, ScriptLedgerSecretOccurrence[]>(); secrets.filter((item) => item.mode === "reveal" && item.ref).forEach((item) => reveals.set(item.ref, [...(reveals.get(item.ref) ?? []), item])); reveals.forEach((items, ref) => items.slice(1).forEach((item) => check(checks, "warning", "duplicate-reveal", item.script_path, `${ref} has more than one mode=reveal occurrence.`, item.line)));
  const latest: ScriptLedger["variables"]["latest_by_name"] = {}, initialized = new Set<string>(); for (const item of timeline) { if (item.operation === "var") { if (initialized.has(item.name)) check(checks, "warning", "variable-conflict", item.script_path, `Variable ${item.name} is declared more than once.`, item.line); initialized.add(item.name); latest[item.name] = { value: item.value, script_path: item.script_path, line: item.line }; } else if (item.operation === "set") { if (!initialized.has(item.name)) check(checks, "warning", "set-before-var", item.script_path, `Variable ${item.name} is set before @var declared it.`, item.line); latest[item.name] = { value: item.value, script_path: item.script_path, line: item.line }; } else if (item.operation === "unset") { if (!(item.name in latest)) check(checks, "warning", "unset-before-var", item.script_path, `Variable ${item.name} is unset before it has a value.`, item.line); delete latest[item.name]; } else if (item.operation === "assert" && latest[item.name]?.value !== item.value) check(checks, "error", "assertion-failed", item.script_path, `Assertion failed for ${item.name}: expected ${item.value}, current ${latest[item.name]?.value ?? "unset"}.`, item.line); }
  const sortedLatest = Object.fromEntries(Object.entries(latest).sort(([a], [b]) => a.localeCompare(b))); checks.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0) || a.severity.localeCompare(b.severity) || a.code.localeCompare(b.code));
  const ledger: ScriptLedger = { schema_version: SCHEMA_VERSION, generated_at: generatedAt, scripts, secrets, variables: { timeline, latest_by_name: sortedLatest }, continuity, checks };
  return { path: SCRIPT_LEDGER_PATH, content: renderMarkdown({ type: "script-ledger", id: "state:script-ledger", title: "Script Ledger", generated_at: generatedAt, source: "scripts", schema_version: SCHEMA_VERSION, script_count: scripts.length, secret_occurrence_count: secrets.length, variable_occurrence_count: timeline.length, check_count: checks.length }, renderBody(ledger)), ledger };
}

/** The data of a ledger, read back from its file (`null` when it has none, or it cannot be read). */
export function parseScriptLedgerData(content: string): ScriptLedger | null {
  const match = /<!-- narrarium:script-ledger:data -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- narrarium:script-ledger:data-end -->/m.exec(content);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as ScriptLedger;
  } catch {
    return null;
  }
}

function ordinal(value: number) { return String(value).padStart(3, "0"); }
function escape(value: string) { return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " "); }
function label(value: { chapter_number: number | null; paragraph_number: number; script_path: string; line?: number }) { return `${value.chapter_number === null ? "Chapter ?" : `Chapter ${ordinal(value.chapter_number)}`}, paragraph ${ordinal(value.paragraph_number)} (${value.script_path}${value.line ? `:${value.line}` : ""})`; }
function renderBody(ledger: ScriptLedger): string {
  const secretRows = ledger.secrets.length ? ["| Position | Secret | Mode | Explanation |", "| --- | --- | --- | --- |", ...ledger.secrets.map((item) => `| ${escape(label(item))} | \`${escape(item.ref)}\` | \`${item.mode}\` | ${escape(summarize(item.writer_truth[0] ?? item.canonical_secret.title ?? "No writer truth recorded.", 180))} |`)] : ["No script secrets tracked."];
  const variableRows = Object.entries(ledger.variables.latest_by_name).length ? ["| Variable | Latest Value | Last Position |", "| --- | --- | --- |", ...Object.entries(ledger.variables.latest_by_name).map(([name, value]) => `| \`${escape(name)}\` | \`${escape(value.value ?? "unset")}\` | ${escape(`${value.script_path}:${value.line}`)} |`)] : ["No script variables tracked."];
  const continuity = [...ledger.continuity.state_changes, ...ledger.continuity.open_loops, ...ledger.continuity.payoffs_later, ...ledger.continuity.payoffs_now, ...ledger.continuity.false_history, ...ledger.continuity.other].sort(position), continuityRows = continuity.length ? ["| Position | Kind | Value |", "| --- | --- | --- |", ...continuity.map((item) => `| ${escape(label(item))} | \`${item.kind}\` | ${escape(item.text)} |`)] : ["No script continuity directives tracked."];
  const checkRows = ledger.checks.length ? ["| Severity | Code | Location | Message |", "| --- | --- | --- | --- |", ...ledger.checks.map((item) => `| ${item.severity} | \`${escape(item.code)}\` | ${escape(`${item.path}${item.line ? `:${item.line}` : ""}`)} | ${escape(item.message)} |`)] : ["No script ledger checks reported."];
  return ["# Script Ledger", "", "Generated from the scripts (`scripts/<chapter>/<scene>.md`) in the same commit as every change of a script. Do not edit this file by hand (`sync_script_ledger` regenerates it).", "", "<!-- narrarium:script-ledger:data -->", "```json", JSON.stringify(ledger, null, 2), "```", "<!-- narrarium:script-ledger:data-end -->", "", "# Secret Map", "", ...secretRows, "", "# Variable Map", "", ...variableRows, "", "# Continuity Map", "", ...continuityRows, "", "# Checks", "", ...checkRows].join("\n");
}
