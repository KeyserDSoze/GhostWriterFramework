import { parseScriptDocument, scriptAttr, scriptAttrRecord, type ScriptDiagnostic, type ScriptDiagnosticSeverity, type ScriptDocument, type ScriptNode } from "./syntax.js";

/**
 * What a script body says, read in ONE pass over its tree (format 4): the v2 directives wherever they are (also inside v3 blocks), the v3 blocks and
 * the elements of format 4, in the order of the lines. It replaces the two parsers that picked one generation for a whole file: a body that mixes them
 * is read whole. `body` is the view the script ledger has always read (commands, scene directives, secrets, variables, continuity, checks); `blocks`
 * and `scene` are what an agent reads of the scene (the writing context of the Ghostwriter, the Scripting area).
 */

export const SCRIPT_SECRET_MODES = ["protect", "seed", "partial", "misdirect", "reveal"] as const;
export type ScriptSecretMode = (typeof SCRIPT_SECRET_MODES)[number];

/** The v2 directives the format knows (any other is kept, with a warning). */
export const SCRIPT_KNOWN_COMMANDS: readonly string[] = Object.freeze([
  "allowed_clue", "allowed_clues", "assert", "blind_spot", "condition_change", "continuity_in", "continuity_out", "cost", "dialogue_constraint", "dialogue_hidden",
  "dialogue_surface", "distance", "dramatic_question", "end_secret", "false_history", "focus", "forbidden", "forbidden_on_page", "inventory_change", "knowledge_change",
  "lens", "location", "location_change", "misdirect", "narration", "open_loop", "pace", "payoff_later", "payoff_now", "pov", "reader_belief", "reader_surface",
  "relationship_change", "reveal", "reveal_limit", "scene_goal", "secret", "set", "stakes", "state_change", "subtext", "tone", "track", "transition_in",
  "transition_out", "turning_point", "unset", "var", "voice", "writer_truth",
]);
const KNOWN_COMMANDS: ReadonlySet<string> = /* @__PURE__ */ new Set(SCRIPT_KNOWN_COMMANDS);
const SECRET_FIELDS: ReadonlySet<string> = /* @__PURE__ */ new Set(["allowed_clue", "allowed_clues", "dialogue_hidden", "dialogue_surface", "forbidden", "forbidden_on_page", "misdirect", "reader_belief", "reader_surface", "reveal", "reveal_limit", "writer_truth"]);
const VARIABLE_COMMANDS: ReadonlySet<string> = /* @__PURE__ */ new Set(["assert", "set", "track", "unset", "var"]);
const CONTINUITY_COMMANDS: ReadonlySet<string> = /* @__PURE__ */ new Set(["condition_change", "false_history", "inventory_change", "knowledge_change", "location_change", "open_loop", "payoff_later", "payoff_now", "relationship_change", "state_change"]);
const VARIABLE_NAME = /^[a-z][a-z0-9_.-]*$/i;
const SECRET_REF = /^secret:[a-z0-9-]+$/i;

export type ScriptCommand = { command: string; content: string; line: number; raw: string };
export type ScriptLedgerCheck = { severity: "error" | "warning"; code: string; path: string; line?: number; message: string };
export type ParsedScriptSecretOccurrence = {
  ref: string; mode: ScriptSecretMode; line: number; raw: string;
  writer_truth: string[]; reader_surface: string[]; reader_belief: string[]; allowed_clues: string[];
  forbidden: string[]; forbidden_on_page: string[]; misdirect: string[]; reveal_limit: string[];
  reveal: string[]; dialogue_surface: string[]; dialogue_hidden: string[];
};
export type ScriptVariableOccurrence = { name: string; operation: "assert" | "set" | "track" | "unset" | "var"; value?: string; line: number; raw: string };
export type ScriptContinuityOccurrence = { kind: string; target?: string; fields: Record<string, string>; text: string; line: number; raw: string };
export type ParsedScriptBody = { commands: ScriptCommand[]; sceneDirectives: ScriptCommand[]; secrets: ParsedScriptSecretOccurrence[]; variables: ScriptVariableOccurrence[]; continuity: ScriptContinuityOccurrence[]; checks: ScriptLedgerCheck[] };

/** A block of the scene as an agent reads it: what it is, its text and attributes, where it is. */
export interface ScriptBlockView {
  key: string;
  line: number;
  depth: number;
  type: "container" | "primitive" | "directive" | "beat" | "comment" | "text" | "invalid";
  /** The kind of block or element, the command of a directive, the kind of a v1 beat. */
  kind: string;
  text: string;
  attrs: Record<string, string>;
  id?: string;
  /** The author's: an agent keeps it as it is. */
  locked: boolean;
  /** The kinds of the blocks around it, the outermost first. */
  within: string[];
  /** The secret it belongs to: the `{secret}` block it is in, or the v2 `@secret` block its directive is a field of. */
  secret?: string;
}

/** What the scene is, from its first `{section}` and its scene directives (the first one of each wins). */
export interface ScriptScene {
  title?: string;
  goal?: string;
  pov?: string;
  location?: string;
  time?: string;
  lens?: string;
  tone?: string;
  pace?: string;
  stakes?: string;
  question?: string;
}

export interface ScriptAnalysis {
  document: ScriptDocument;
  body: ParsedScriptBody;
  blocks: ScriptBlockView[];
  scene: ScriptScene;
  /** Block id → its line. */
  ids: Record<string, number>;
  /** The problems of the body, of its syntax and of what it says, by line. */
  diagnostics: ScriptDiagnostic[];
}

function list(value: string): string[] {
  return value.split(";").map((part) => part.trim()).filter(Boolean);
}

function targetFields(content: string): { target?: string; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  let target: string | undefined;
  for (const token of content.split(/\s+/).filter(Boolean)) {
    const index = token.indexOf("=");
    if (index > 0) fields[token.slice(0, index).trim()] = token.slice(index + 1).trim();
    else target ??= token.trim();
  }
  return { target, fields };
}

function blankSecret(ref: string, mode: ScriptSecretMode, line: number, raw: string): ParsedScriptSecretOccurrence {
  return { ref, mode, line, raw, writer_truth: [], reader_surface: [], reader_belief: [], allowed_clues: [], forbidden: [], forbidden_on_page: [], misdirect: [], reveal_limit: [], reveal: [], dialogue_surface: [], dialogue_hidden: [] };
}

const isMode = (value: string): value is ScriptSecretMode => (SCRIPT_SECRET_MODES as readonly string[]).includes(value);

/** The secret field an element of a `{secret}` block fills (the v3 names, the names the first parsers accepted, and those of format 4). */
const SECRET_ELEMENT_FIELDS: Record<string, keyof ParsedScriptSecretOccurrence> = {
  surface: "reader_surface", reader_surface: "reader_surface",
  reveal: "reveal",
  truth: "writer_truth", writer_truth: "writer_truth",
  belief: "reader_belief", reader_belief: "reader_belief",
  clue: "allowed_clues", allowed_clue: "allowed_clues", allowed_clues: "allowed_clues",
  forbidden: "forbidden_on_page", forbidden_on_page: "forbidden_on_page",
  misdirect: "misdirect",
  limit: "reveal_limit", reveal_limit: "reveal_limit",
  dialogue_surface: "dialogue_surface", dialogue_hidden: "dialogue_hidden",
};
const LISTED_FIELDS: ReadonlySet<string> = /* @__PURE__ */ new Set(["allowed_clues", "forbidden", "forbidden_on_page"]);

function appendSecretField(secret: ParsedScriptSecretOccurrence, field: keyof ParsedScriptSecretOccurrence, value: string): void {
  const target = secret[field];
  if (!Array.isArray(target)) return;
  if (LISTED_FIELDS.has(field)) target.push(...list(value));
  else target.push(value);
}

/** The field of a v2 secret directive (`@allowed_clue` fills `allowed_clues`; `@forbidden` stays apart from `@forbidden_on_page`, as it always did). */
function directiveSecretField(command: string): keyof ParsedScriptSecretOccurrence {
  if (command === "allowed_clue" || command === "allowed_clues") return "allowed_clues";
  return command as keyof ParsedScriptSecretOccurrence;
}

/**
 * Reads a body (a text, or a document already parsed). Never throws. `path` is the file the checks name; `lineOffset` makes the lines those of the file.
 */
export function analyzeScript(input: string | ScriptDocument, options: { path?: string; lineOffset?: number } = {}): ScriptAnalysis {
  const document = typeof input === "string" ? parseScriptDocument(input, { lineOffset: options.lineOffset }) : input;
  const path = options.path ?? "script";
  const commands: ScriptCommand[] = [];
  const sceneDirectives: ScriptCommand[] = [];
  const secrets: ParsedScriptSecretOccurrence[] = [];
  const variables: ScriptVariableOccurrence[] = [];
  const continuity: ScriptContinuityOccurrence[] = [];
  const checks: ScriptLedgerCheck[] = [];
  const diagnostics: ScriptDiagnostic[] = [...document.diagnostics];
  const blocks: ScriptBlockView[] = [];
  const scene: ScriptScene = {};
  const ids: Record<string, number> = {};
  for (const item of document.diagnostics) if (item.severity !== "info") checks.push({ severity: item.severity, code: item.code, path, line: item.line, message: item.message });

  const check = (severity: ScriptDiagnosticSeverity & ("error" | "warning"), code: string, line: number | undefined, message: string, params?: Record<string, string | number>) => {
    checks.push({ severity, code, path, message, ...(line ? { line } : {}) });
    diagnostics.push({ severity, code, message, line: line ?? 0, ...(params ? { params } : {}) });
  };
  const derived = (command: string, content: string, line: number, toScene = true) => {
    const entry: ScriptCommand = { command, content, line, raw: `${command}=${content}` };
    commands.push(entry);
    if (toScene) sceneDirectives.push(entry);
  };
  const setScene = (key: keyof ScriptScene, value: string | undefined) => {
    if (value && value.trim() && scene[key] === undefined) scene[key] = value.trim();
  };

  let v2Secret: ParsedScriptSecretOccurrence | null = null;
  const lineOf = (node: ScriptNode) => node.source?.line ?? 0;

  const directive = (node: Extract<ScriptNode, { type: "directive" }>, line: number, enclosingSecret: ParsedScriptSecretOccurrence | null): string | undefined => {
    const command = node.command.toLowerCase();
    const content = node.content.trim();
    const raw = node.source ? node.source.raw.trim() : `@${node.command}{${node.content}}`;
    const entry: ScriptCommand = { command, content, line, raw };
    commands.push(entry);
    if (!KNOWN_COMMANDS.has(command)) {
      check("warning", "unknown-command", line, `Unknown script command @${command}.`, { command });
      sceneDirectives.push(entry);
      return undefined;
    }
    if (command === "secret") {
      const parsed = targetFields(content);
      const ref = (parsed.fields.ref ?? parsed.target ?? "").trim();
      const modeValue = (parsed.fields.mode ?? "").trim();
      let mode: ScriptSecretMode = "protect";
      if (!ref) check("error", "missing-secret-ref", line, "@secret requires a secret:id reference.");
      else if (!SECRET_REF.test(ref)) check("error", "invalid-secret-ref", line, `@secret reference must look like secret:slug, got ${ref}.`, { ref });
      if (!modeValue) check("warning", "missing-secret-mode", line, "@secret has no mode; using protect.");
      else if (isMode(modeValue)) mode = modeValue;
      else check("error", "unknown-secret-mode", line, `Unknown secret mode ${modeValue}. Use protect, seed, partial, misdirect, or reveal.`, { mode: modeValue });
      v2Secret = blankSecret(ref, mode, line, raw);
      secrets.push(v2Secret);
      return ref || undefined;
    }
    if (command === "end_secret") {
      if (!v2Secret) check("warning", "end-secret-without-secret", line, "@end_secret was used without an open @secret block.");
      const ref = v2Secret?.ref;
      v2Secret = null;
      return ref;
    }
    if (SECRET_FIELDS.has(command)) {
      const owner = enclosingSecret ?? v2Secret;
      if (!owner) check("warning", "secret-field-without-secret", line, `@${command} must follow an @secret block.`, { command });
      else appendSecretField(owner, directiveSecretField(command), content);
      return owner?.ref || undefined;
    }
    if (VARIABLE_COMMANDS.has(command)) {
      if (command === "unset" || command === "track") {
        if (!VARIABLE_NAME.test(content)) check("error", "invalid-variable-name", line, `Invalid variable name: ${content}`, { name: content });
        else variables.push({ name: content, operation: command, line, raw });
      } else {
        const index = content.indexOf("=");
        if (index <= 0) check("error", "invalid-variable-assignment", line, `@${command} requires name=value.`, { command });
        else {
          const name = content.slice(0, index).trim();
          const value = content.slice(index + 1).trim();
          if (!VARIABLE_NAME.test(name)) check("error", "invalid-variable-name", line, `Invalid variable name: ${name}`, { name });
          else if (!value) check("error", "invalid-variable-assignment", line, `@${command} requires a non-empty value.`, { command });
          else variables.push({ name, operation: command as ScriptVariableOccurrence["operation"], value, line, raw });
        }
      }
      return undefined;
    }
    if (CONTINUITY_COMMANDS.has(command)) {
      continuity.push({ kind: command, ...targetFields(content), text: content, line, raw });
      return undefined;
    }
    sceneDirectives.push(entry);
    if (command === "scene_goal") setScene("goal", content);
    else if (command === "pov") setScene("pov", content);
    else if (command === "location") setScene("location", content);
    else if (command === "dramatic_question") setScene("question", content);
    else if (command === "tone" || command === "pace" || command === "stakes" || command === "lens") setScene(command, content);
    return undefined;
  };

  const walk = (nodes: readonly ScriptNode[], within: string[], enclosingSecret: ParsedScriptSecretOccurrence | null, depth: number) => {
    for (const node of nodes) {
      if (node.type === "blank") continue;
      const line = lineOf(node);
      const attrs = node.type === "container" || node.type === "primitive" ? scriptAttrRecord(node.attrs) : {};
      const view: ScriptBlockView = {
        key: node.key,
        line,
        depth,
        type: node.type,
        kind: node.type === "container" || node.type === "primitive" ? node.kind : node.type === "directive" ? node.command.toLowerCase() : node.type === "beat" ? node.beat : node.type,
        text: node.type === "primitive" || node.type === "beat" || node.type === "text" || node.type === "invalid" || node.type === "comment" ? node.text.trim() : node.type === "directive" ? node.content.trim() : "",
        attrs,
        locked: attrs.locked === "true",
        within,
        ...(attrs.id ? { id: attrs.id } : {}),
        ...(enclosingSecret?.ref ? { secret: enclosingSecret.ref } : {}),
      };
      if (attrs.id) {
        if (ids[attrs.id] !== undefined) check("warning", "duplicate-block-id", line, `The block id ${attrs.id} is used more than once (first on line ${ids[attrs.id]}).`, { id: attrs.id, first: ids[attrs.id] });
        else ids[attrs.id] = line;
      }
      blocks.push(view);

      if (node.type === "directive") {
        const secret = directive(node, line, enclosingSecret);
        if (secret && !view.secret) view.secret = secret;
        continue;
      }
      if (node.type === "comment") {
        if (/^\s*@/.test(node.text)) check("error", "commented-directive", line, `Commands must use @command{...} as real lines, not comments: #${node.text.trimEnd()}`);
        continue;
      }
      if (node.type === "beat") {
        if (node.beat === "location") setScene("location", node.text);
        continue;
      }
      if (node.type === "primitive") {
        primitive(node.kind, attrs, view.text, line, enclosingSecret, within);
        continue;
      }
      if (node.type !== "container") continue;

      const kind = node.kind;
      let secretHere = enclosingSecret;
      switch (kind) {
        case "section":
          if (attrs.goal) derived("scene_goal", attrs.goal, line);
          if (attrs.pov) derived("pov", attrs.pov, line);
          if (attrs.location) derived("location", attrs.location, line);
          if (attrs.tone) derived("tone", attrs.tone, line);
          if (attrs.pace) derived("pace", attrs.pace, line);
          if (attrs.stakes) derived("stakes", attrs.stakes, line);
          if (attrs.question) derived("dramatic_question", attrs.question, line);
          if (attrs.lens) derived("lens", attrs.lens, line);
          for (const key of ["title", "goal", "pov", "location", "time", "lens", "tone", "pace", "stakes", "question"] as const) setScene(key, attrs[key]);
          break;
        case "dialogue":
          // The first parsers read a speaker as a point of view; the ledger keeps reading it so.
          if (attrs.speaker) derived("pov", attrs.speaker, line);
          break;
        case "location":
        case "character":
          if (attrs.ref) derived(kind === "location" ? "location" : "pov", attrs.ref, line);
          break;
        case "timeline":
          derived("track", [attrs.ref, attrs.date].filter(Boolean).join(" | "), line);
          break;
        case "item":
        case "faction":
          if (attrs.ref) derived(kind, attrs.ref, line);
          break;
        case "secret": {
          const ref = attrs.ref ?? "";
          const modeValue = (attrs.mode ?? "").toLowerCase();
          const mode: ScriptSecretMode = isMode(modeValue) ? modeValue : "protect";
          if (!ref) check("error", "missing-secret-ref", line, "{secret} requires a ref=secret:slug attribute.");
          else if (!SECRET_REF.test(ref)) check("error", "invalid-secret-ref", line, `{secret} ref must look like secret:slug, got ${ref}.`, { ref });
          if (!attrs.mode) check("warning", "missing-secret-mode", line, "{secret} has no mode; using protect.");
          else if (!isMode(modeValue)) check("error", "unknown-secret-mode", line, `Unknown secret mode ${modeValue}. Use protect, seed, partial, misdirect, or reveal.`, { mode: modeValue });
          secretHere = blankSecret(ref, mode, line, `{secret ref=${ref} mode=${mode}}`);
          commands.push({ command: "secret", content: `${ref} mode=${mode}`, line, raw: secretHere.raw });
          secrets.push(secretHere);
          view.secret = ref || undefined;
          break;
        }
        default:
          break;
      }
      walk(node.children, [...within, kind], secretHere, depth + 1);
    }
  };

  const primitive = (kind: string, attrs: Record<string, string>, text: string, line: number, enclosingSecret: ParsedScriptSecretOccurrence | null, within: string[]) => {
    const field = SECRET_ELEMENT_FIELDS[kind];
    if (enclosingSecret && field && within[within.length - 1] === "secret") {
      if (text) appendSecretField(enclosingSecret, field, text);
      return;
    }
    const parent = within[within.length - 1];
    if (kind === "knowledge") {
      continuity.push({ kind: "knowledge_change", ...(attrs.who ? { target: attrs.who } : {}), fields: Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== "who" && key !== "id" && key !== "locked")), text, line, raw: `[knowledge] ${text}` });
    } else if (kind === "state" && parent === "state") {
      continuity.push({ kind: "state_change", ...(attrs.target ? { target: attrs.target } : {}), fields: Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== "target" && key !== "id" && key !== "locked")), text, line, raw: `[state] ${text}` });
    } else if (kind === "setup" || kind === "payoff" || kind === "callback") {
      const mapped = kind === "setup" ? "open_loop" : "payoff_now";
      continuity.push({ kind: mapped, ...(attrs.ref ? { target: attrs.ref } : {}), fields: attrs.ref ? { ref: attrs.ref } : {}, text, line, raw: `[${kind}] ${text}` });
    }
  };

  walk(document.nodes, [], null, 0);

  for (const secret of secrets) {
    const name = secret.ref || "@secret";
    if (!secret.writer_truth.length) check("warning", "secret-block-missing-writer-truth", secret.line, `${name} has no @writer_truth.`, { ref: name });
    if (!secret.reader_surface.length) check("warning", "secret-block-missing-reader-surface", secret.line, `${name} has no @reader_surface.`, { ref: name });
    if (["protect", "seed", "misdirect"].includes(secret.mode) && !secret.forbidden.length && !secret.forbidden_on_page.length) check("warning", "secret-block-missing-forbidden", secret.line, `${name} has no @forbidden_on_page.`, { ref: name });
    if (secret.mode === "seed" && !secret.allowed_clues.length) check("warning", "seed-secret-missing-allowed-clue", secret.line, `${secret.ref} is mode=seed but has no @allowed_clue.`, { ref: secret.ref });
    if (secret.mode === "misdirect" && !secret.misdirect.length) check("warning", "misdirect-secret-missing-misdirect", secret.line, `${secret.ref} is mode=misdirect but has no @misdirect.`, { ref: secret.ref });
    if (secret.mode === "partial" && !secret.reveal_limit.length) check("warning", "partial-secret-missing-reveal-limit", secret.line, `${secret.ref} is mode=partial but has no @reveal_limit.`, { ref: secret.ref });
    if (secret.mode === "reveal" && !secret.reveal.length) check("warning", "reveal-secret-missing-reveal", secret.line, `${secret.ref} is mode=reveal but has no @reveal.`, { ref: secret.ref });
  }
  diagnostics.sort((left, right) => left.line - right.line);
  return { document, body: { commands, sceneDirectives, secrets, variables, continuity, checks }, blocks, scene, ids, diagnostics };
}

/** The ledger's view of a body (what `parseScriptBody` has always returned), now from the one parser of the format. */
export function parseScriptBody(body: string, options: { path?: string } = {}): ParsedScriptBody {
  return analyzeScript(body, options).body;
}

/** The problems of a body, of its syntax and of what it says, with their lines (of the file, with `lineOffset`): for an editor and for a tool. */
export function scriptDiagnostics(input: string | ScriptDocument, options: { path?: string; lineOffset?: number } = {}): ScriptDiagnostic[] {
  return analyzeScript(input, options).diagnostics;
}

/** Whether a node is the author's (`locked=true`): an agent never changes it. */
export function isScriptNodeLocked(node: ScriptNode): boolean {
  return scriptAttr(node, "locked") === "true";
}
