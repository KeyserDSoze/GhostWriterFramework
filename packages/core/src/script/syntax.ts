/**
 * The Narrarium Script format, read and printed without loss (format 4: v1 ∪ v2 ∪ v3 and the additions of 4). A script body is read LINE BY LINE,
 * never by guessing the generation of the whole file: each line is a blank, a comment (`# …`), a v2 directive (`@command{…}`), the open or close of a
 * v3 block (`{kind attr=value …` … `}`), a v3 element (`[kind attr=value] text`), a v1 beat (`[…]` telling, `{…}` emotion, `(…)` action, `«…»` dialogue
 * idea, `Location: …`) or free text. Blocks nest; everything else is a leaf of the block it is in.
 *
 * Every node keeps the line it was read from (`source`): a node printed with the same fields prints that line as it was, byte for byte, its spaces,
 * quotes and attribute order included, so `printScriptDocument(parseScriptDocument(text)) === text` for any text, malformed included. A node whose fields
 * changed is printed canonically (attributes in their order, values quoted when they need it, `"` escaped as `\"`), and only its lines change. Nothing a
 * line holds is dropped: attributes nobody knows, words that are not attributes, comments, blank lines and the line endings of the file stay.
 *
 * This module has no dependency: the browser, the engine, the personal server and the MCP servers read scripts with it.
 */

/** The version of the format this module reads and prints: every older body is a valid body of it, and no marker is needed in a file. */
export const SCRIPT_FORMAT_VERSION = 4 as const;

export type ScriptDiagnosticSeverity = "error" | "warning" | "info";

/** A problem of a body, on its line. `params` are the words of the message, for a translated text keyed by `code`. */
export interface ScriptDiagnostic {
  severity: ScriptDiagnosticSeverity;
  code: string;
  message: string;
  /** 1-based line in the text read (plus the `lineOffset` given to the parser: the line of the whole file). */
  line: number;
  params?: Record<string, string | number>;
  /** The structure of the body is unsure (a block that never closes): its blocks are not edited one by one, only its text. */
  structural?: boolean;
}

/** An attribute of a block or of an element: `key=value`, or a word that is not one (`key` empty), kept as it was written. */
export interface ScriptAttr {
  key: string;
  value: string;
  /** The token as written (`delivery='whisper'`): printed again while the value is the same. */
  raw?: string;
}

/** The line a node was read from, kept to print it again unchanged. */
export interface ScriptSource {
  /** The line without its line ending. */
  raw: string;
  /** `\n`, `\r\n`, or empty for a last line without one. */
  eol: string;
  line: number;
  /** How deep the line was (the blocks around it). */
  depth: number;
  /** The canonical print of the node as it was read: the line is kept while the node prints the same. */
  canonical: string;
}

/** The kinds of beat of the first format. */
export type ScriptBeatKind = "tell" | "emotion" | "action" | "dialogue" | "location";

export interface ScriptContainerNode {
  type: "container";
  /** An id of the editing session, never written. */
  key: string;
  kind: string;
  attrs: ScriptAttr[];
  children: ScriptNode[];
  /** Written as one line, `{kind attrs}`. */
  selfClosed: boolean;
  /** Read without a closing line: printed without one, as it was. */
  unterminated?: boolean;
  source: ScriptSource | null;
  close: ScriptSource | null;
}

export interface ScriptPrimitiveNode { type: "primitive"; key: string; kind: string; attrs: ScriptAttr[]; text: string; source: ScriptSource | null }
export interface ScriptDirectiveNode { type: "directive"; key: string; command: string; /** As written between the braces (not trimmed). */ content: string; source: ScriptSource | null }
export interface ScriptBeatNode {
  type: "beat";
  key: string;
  beat: ScriptBeatKind;
  text: string;
  /** The delimiters as written (`[`, `]`; `Location: `, ``), and what follows the closing one (the notes of a dialogue idea). */
  open: string;
  close: string;
  trail: string;
  source: ScriptSource | null;
}
export interface ScriptCommentNode { type: "comment"; key: string; /** What follows `#`, as written. */ text: string; source: ScriptSource | null }
export interface ScriptTextNode { type: "text"; key: string; text: string; source: ScriptSource | null }
export interface ScriptBlankNode { type: "blank"; key: string; source: ScriptSource | null }
export interface ScriptInvalidNode { type: "invalid"; key: string; text: string; code: string; source: ScriptSource | null }

export type ScriptLeafNode = ScriptPrimitiveNode | ScriptDirectiveNode | ScriptBeatNode | ScriptCommentNode | ScriptTextNode | ScriptBlankNode | ScriptInvalidNode;
export type ScriptNode = ScriptContainerNode | ScriptLeafNode;

/** A script body as a tree of nodes, with how its lines end and are indented, and the problems found reading it. */
export interface ScriptDocument {
  nodes: ScriptNode[];
  /** The line ending of new lines: the one the text uses most. */
  eol: "\n" | "\r\n";
  /** The indentation of one level for new lines: the one the text uses (two spaces when it has none). */
  indentUnit: string;
  /** Whether the text ended with a line ending (an empty text counts as one, so that what is added to it ends with one). */
  finalNewline: boolean;
  bom: boolean;
  lineOffset: number;
  diagnostics: ScriptDiagnostic[];
  /** False when the structure is unsure (`structural` problems): the body is edited as text only, never block by block. */
  editable: boolean;
}

// ─── The kinds the format knows (format 4) ───────────────────────────────────

/** Blocks (`{kind …` … `}`): the v3 ones and those of format 4 (`beat`: an ordered event; `contract`; `state`). */
export const SCRIPT_CONTAINER_KINDS: readonly string[] = Object.freeze(["section", "dialogue", "secret", "location", "character", "item", "faction", "timeline", "beat", "contract", "state"]);

/** Elements (`[kind …] text`): the v3 ones, the names the first parsers accepted for the children of a secret, and those of format 4. */
export const SCRIPT_PRIMITIVE_KINDS: readonly string[] = Object.freeze([
  "tell", "action", "emotion", "line",
  "surface", "reveal", "truth", "belief", "clue", "forbidden", "misdirect",
  "reader_surface", "writer_truth", "reader_belief", "allowed_clue", "allowed_clues",
  "event", "reaction", "gesture", "movement", "thought", "sense", "transition", "note", "knowledge",
  "setup", "payoff", "callback", "must", "must_not", "may", "precondition", "result", "freedom", "state",
  "limit", "reveal_limit", "dialogue_surface", "dialogue_hidden", "forbidden_on_page",
]);

const CONTAINERS: ReadonlySet<string> = /* @__PURE__ */ new Set(SCRIPT_CONTAINER_KINDS);
const PRIMITIVES: ReadonlySet<string> = /* @__PURE__ */ new Set(SCRIPT_PRIMITIVE_KINDS);

export const isScriptContainerKind = (kind: string): boolean => CONTAINERS.has(kind.toLowerCase());
export const isScriptPrimitiveKind = (kind: string): boolean => PRIMITIVES.has(kind.toLowerCase());

// ─── Keys of the session ─────────────────────────────────────────────────────

let keySequence = 0;

/** A key for a node of this session (never written to a file). */
export function newScriptKey(): string {
  keySequence += 1;
  return `s${keySequence.toString(36)}`;
}

// ─── Attributes ──────────────────────────────────────────────────────────────

const KEY = /^[A-Za-z_][\w.-]*/;
const KIND = /^[A-Za-z_][\w-]*/;
const LOWER_KIND = /^[a-z][a-z0-9_-]*$/;

interface HeaderScan {
  kind: string;
  attrs: ScriptAttr[];
  /** Where the header ends (after its `]` for an element). */
  end: number;
  terminated: boolean;
  unterminatedQuote: boolean;
  loose: string[];
}

/** Reads `kind attr=value …` from `start`; with `stop` (`]`), until that character outside quotes. */
function scanHeader(text: string, start: number, stop: string | null): HeaderScan | null {
  let index = start;
  while (index < text.length && /\s/.test(text[index])) index += 1;
  const kindMatch = KIND.exec(text.slice(index));
  if (!kindMatch) return null;
  const kind = kindMatch[0];
  index += kind.length;
  const attrs: ScriptAttr[] = [];
  const loose: string[] = [];
  let unterminatedQuote = false;
  for (;;) {
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (index >= text.length) return { kind, attrs, end: index, terminated: stop === null, unterminatedQuote, loose };
    if (stop !== null && text[index] === stop) return { kind, attrs, end: index + 1, terminated: true, unterminatedQuote, loose };
    const tokenStart = index;
    const keyMatch = KEY.exec(text.slice(index));
    if (keyMatch && text[index + keyMatch[0].length] === "=") {
      index += keyMatch[0].length + 1;
      let value = "";
      const quote = text[index];
      if (quote === "\"") {
        index += 1;
        let closed = false;
        while (index < text.length) {
          const char = text[index];
          if (char === "\\" && (text[index + 1] === "\"" || text[index + 1] === "\\")) {
            value += text[index + 1];
            index += 2;
            continue;
          }
          if (char === "\"") {
            closed = true;
            index += 1;
            break;
          }
          value += char;
          index += 1;
        }
        if (!closed) unterminatedQuote = true;
      } else if (quote === "'") {
        const close = text.indexOf("'", index + 1);
        if (close < 0) {
          unterminatedQuote = true;
          value = text.slice(index + 1);
          index = text.length;
        } else {
          value = text.slice(index + 1, close);
          index = close + 1;
        }
      } else {
        while (index < text.length && !/\s/.test(text[index]) && text[index] !== stop) {
          value += text[index];
          index += 1;
        }
      }
      attrs.push({ key: keyMatch[0], value, raw: text.slice(tokenStart, index) });
      continue;
    }
    while (index < text.length && !/\s/.test(text[index]) && text[index] !== stop) index += 1;
    const word = text.slice(tokenStart, index);
    attrs.push({ key: "", value: word, raw: word });
    loose.push(word);
  }
}

function quoteValue(value: string): string {
  if (value !== "" && !/[\s"'\][{}=\\]/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}

/** The text of the attributes, with a space before each: a token keeps how it was written while its value is the same. */
export function printScriptAttrs(attrs: readonly ScriptAttr[]): string {
  return attrs.map((attr) => ` ${attr.raw !== undefined ? attr.raw : attr.key ? `${attr.key}=${quoteValue(attr.value)}` : attr.value}`).join("");
}

/** The value of an attribute of a node (the last one when it is written twice), or `undefined`. */
export function scriptAttr(node: ScriptNode | { attrs?: readonly ScriptAttr[] } | null | undefined, key: string): string | undefined {
  const attrs = node && "attrs" in node ? node.attrs : undefined;
  if (!attrs) return undefined;
  for (let index = attrs.length - 1; index >= 0; index -= 1) if (attrs[index].key === key) return attrs[index].value;
  return undefined;
}

/** The attributes with `key` set to `value` (where it was, or at the end), or taken out when `value` is `undefined` or empty. */
export function setScriptAttr(attrs: readonly ScriptAttr[], key: string, value: string | undefined): ScriptAttr[] {
  if (value === undefined || value === "") return attrs.filter((attr) => attr.key !== key);
  let set = false;
  const next: ScriptAttr[] = [];
  for (const attr of attrs) {
    if (attr.key !== key) next.push(attr);
    else if (!set) {
      next.push(attr.value === value ? attr : { key, value });
      set = true;
    }
  }
  if (!set) next.push({ key, value });
  return next;
}

/** The attributes as a record (the last value of a key wins; words that are not attributes are left out). */
export function scriptAttrRecord(attrs: readonly ScriptAttr[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const attr of attrs) if (attr.key) record[attr.key] = attr.value;
  return record;
}

// ─── Lines ───────────────────────────────────────────────────────────────────

type LineClass =
  | { type: "blank" }
  | { type: "comment"; text: string }
  | { type: "directive"; command: string; content: string }
  | { type: "invalid"; text: string; code: string; message: string }
  | { type: "close"; name?: string }
  | { type: "open"; kind: string; attrs: ScriptAttr[]; selfClosed: boolean; unterminatedQuote: boolean; loose: string[] }
  | { type: "primitive"; kind: string; attrs: ScriptAttr[]; text: string; terminated: boolean; unterminatedQuote: boolean; loose: string[] }
  | { type: "beat"; beat: ScriptBeatKind; text: string; open: string; close: string; trail: string }
  | { type: "text"; text: string; unclosedBrace: boolean };

const DIRECTIVE = /^@([a-z][a-z0-9_]*)\{([\s\S]*)\}$/;
const NAMED_CLOSE = /^\{\/([A-Za-z][\w-]*)\}$/;
const LOCATION_LINE = /^location\s*:\s*/i;

function classify(content: string): LineClass {
  const trimmed = content.trim();
  if (!trimmed) return { type: "blank" };
  if (trimmed.startsWith("#")) return { type: "comment", text: trimmed.slice(1) };
  if (trimmed.startsWith("@")) {
    const match = DIRECTIVE.exec(trimmed);
    if (match) return { type: "directive", command: match[1], content: match[2] };
    return { type: "invalid", text: trimmed, code: "invalid-command-syntax", message: `Invalid script command syntax: ${trimmed}` };
  }
  if (trimmed === "}") return { type: "close" };
  const named = NAMED_CLOSE.exec(trimmed);
  if (named) return { type: "close", name: named[1].toLowerCase() };
  if (trimmed.startsWith("{")) {
    const closedOnLine = trimmed.length > 1 && trimmed.endsWith("}");
    const inner = closedOnLine ? trimmed.slice(1, -1) : trimmed.slice(1);
    const header = scanHeader(inner, 0, null);
    if (header) {
      const kind = header.kind.toLowerCase();
      if (closedOnLine) {
        // `{section title=x}` is an empty block; `{Mara is afraid}` and `{character - tired}` are v1 emotions.
        if (CONTAINERS.has(kind) && !header.loose.length && !header.unterminatedQuote) return { type: "open", kind, attrs: header.attrs, selfClosed: true, unterminatedQuote: false, loose: [] };
      } else if (LOWER_KIND.test(header.kind) || CONTAINERS.has(kind)) {
        return { type: "open", kind, attrs: header.attrs, selfClosed: false, unterminatedQuote: header.unterminatedQuote, loose: header.loose };
      }
    }
    if (closedOnLine) return { type: "beat", beat: "emotion", text: inner.trim(), open: "{", close: "}", trail: "" };
    return { type: "text", text: trimmed, unclosedBrace: true };
  }
  if (trimmed.startsWith("[")) {
    const header = scanHeader(trimmed, 1, "]");
    if (header) {
      const kind = header.kind.toLowerCase();
      const text = header.terminated ? trimmed.slice(header.end).trim() : "";
      const known = PRIMITIVES.has(kind);
      // `[tension]` alone, `[Scene summary]` and `[scene summary]` are v1 telling beats; `[rain] fine rain` is an element nobody knows.
      const unknownElement = !known && LOWER_KIND.test(header.kind) && !header.loose.length && (header.attrs.length > 0 || text.length > 0);
      if ((known && (header.terminated || header.unterminatedQuote)) || (unknownElement && header.terminated)) {
        return { type: "primitive", kind, attrs: header.attrs, text, terminated: header.terminated, unterminatedQuote: header.unterminatedQuote, loose: header.loose };
      }
    }
    const close = trimmed.indexOf("]");
    if (close < 0) return { type: "beat", beat: "tell", text: trimmed.slice(1).trim(), open: "[", close: "", trail: "" };
    return { type: "beat", beat: "tell", text: trimmed.slice(1, close), open: "[", close: "]", trail: trimmed.slice(close + 1) };
  }
  if (trimmed.startsWith("(")) {
    const close = trimmed.lastIndexOf(")");
    return close > 0 ? { type: "beat", beat: "action", text: trimmed.slice(1, close), open: "(", close: ")", trail: trimmed.slice(close + 1) } : { type: "beat", beat: "action", text: trimmed.slice(1), open: "(", close: "", trail: "" };
  }
  if (trimmed.startsWith("«")) {
    const close = trimmed.indexOf("»");
    return close > 0 ? { type: "beat", beat: "dialogue", text: trimmed.slice(1, close), open: "«", close: "»", trail: trimmed.slice(close + 1) } : { type: "beat", beat: "dialogue", text: trimmed.slice(1), open: "«", close: "", trail: "" };
  }
  const location = LOCATION_LINE.exec(trimmed);
  if (location) return { type: "beat", beat: "location", text: trimmed.slice(location[0].length), open: location[0], close: "", trail: "" };
  return { type: "text", text: trimmed, unclosedBrace: false };
}

// ─── Canonical print of a node ──────────────────────────────────────────────

/** The line of a node without its indentation, as it would be written now (for a block, its opening line). */
export function canonicalScriptLine(node: ScriptNode): string {
  switch (node.type) {
    case "container": return `{${node.kind}${printScriptAttrs(node.attrs)}${node.selfClosed && !node.children.length ? "}" : ""}`;
    case "primitive": return `[${node.kind}${printScriptAttrs(node.attrs)}]${node.text ? ` ${node.text}` : ""}`;
    case "directive": return `@${node.command}{${node.content}}`;
    case "beat": return `${node.open}${node.text}${node.close}${node.trail}`;
    case "comment": return `#${node.text}`;
    case "text": return node.text;
    case "invalid": return node.text;
    case "blank": return "";
  }
}

function sourceOf(raw: string, eol: string, line: number, depth: number, node: ScriptNode): ScriptSource {
  return { raw, eol, line, depth, canonical: canonicalScriptLine(node) };
}

// ─── Parse ───────────────────────────────────────────────────────────────────

interface RawLine { content: string; eol: string }

function splitLines(text: string): RawLine[] {
  const lines: RawLine[] = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    if (newline < 0) {
      lines.push({ content: text.slice(start), eol: "" });
      break;
    }
    const crlf = newline > start && text[newline - 1] === "\r";
    lines.push({ content: text.slice(start, crlf ? newline - 1 : newline), eol: crlf ? "\r\n" : "\n" });
    start = newline + 1;
  }
  return lines;
}

function leadingWhitespace(raw: string): string {
  return /^[ \t]*/.exec(raw)?.[0] ?? "";
}

function detectIndentUnit(nodes: readonly ScriptNode[]): string {
  const counts = new Map<string, number>();
  const visit = (list: readonly ScriptNode[], depth: number) => {
    for (const node of list) {
      if (node.source && node.type !== "blank" && depth > 0) {
        const indent = leadingWhitespace(node.source.raw);
        const unit = indent.length % depth === 0 ? indent.slice(0, indent.length / depth) : indent;
        counts.set(unit, (counts.get(unit) ?? 0) + 1);
      }
      if (node.type === "container") visit(node.children, depth + 1);
    }
  };
  visit(nodes, 0);
  let best = "  ";
  let most = 0;
  for (const [unit, count] of counts) if (count > most || (count === most && unit === "  ")) [best, most] = [unit, count];
  return best;
}

function diagnostic(severity: ScriptDiagnosticSeverity, code: string, line: number, message: string, params?: Record<string, string | number>, structural?: boolean): ScriptDiagnostic {
  return { severity, code, message, line, ...(params ? { params } : {}), ...(structural ? { structural } : {}) };
}

/**
 * Reads a script body. Never throws: what cannot be read as intended is a node of its own (`invalid`, `text`) with a diagnostic on its line. `lineOffset`
 * is added to every line (the lines of the frontmatter, so that the lines are those of the file).
 */
export function parseScriptDocument(text: string, options: { lineOffset?: number } = {}): ScriptDocument {
  const lineOffset = options.lineOffset ?? 0;
  const bom = text.startsWith("\uFEFF");
  const body = bom ? text.slice(1) : text;
  const lines = splitLines(body);
  const diagnostics: ScriptDiagnostic[] = [];
  const nodes: ScriptNode[] = [];
  const stack: ScriptContainerNode[] = [];
  let crlf = 0;
  let lf = 0;
  for (const [index, { content, eol }] of lines.entries()) {
    if (eol === "\r\n") crlf += 1;
    else if (eol === "\n") lf += 1;
    const line = lineOffset + index + 1;
    const depth = stack.length;
    const here = stack.length ? stack[stack.length - 1].children : nodes;
    const found = classify(content);
    switch (found.type) {
      case "close": {
        const open = stack.pop();
        if (!open) {
          const node: ScriptInvalidNode = { type: "invalid", key: newScriptKey(), text: content.trim(), code: "unexpected-close", source: null };
          node.source = sourceOf(content, eol, line, depth, node);
          nodes.push(node);
          diagnostics.push(diagnostic("error", "unexpected-close", line, "This line closes a block, but no block is open here.", {}));
          break;
        }
        open.close = { raw: content, eol, line, depth: stack.length, canonical: "}" };
        if (found.name && found.name !== open.kind) diagnostics.push(diagnostic("warning", "mismatched-close", line, `{/${found.name}} closes the block {${open.kind}} opened on line ${open.source?.line ?? "?"}.`, { name: found.name, kind: open.kind, opened: open.source?.line ?? 0 }));
        break;
      }
      case "open": {
        const node: ScriptContainerNode = { type: "container", key: newScriptKey(), kind: found.kind, attrs: found.attrs, children: [], selfClosed: found.selfClosed, source: null, close: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        if (!found.selfClosed) stack.push(node);
        if (!CONTAINERS.has(found.kind)) diagnostics.push(diagnostic("warning", "unknown-block-kind", line, `{${found.kind}} is not a kind of block the format knows: it is kept as it is.`, { kind: found.kind }));
        if (found.loose.length) diagnostics.push(diagnostic("warning", "loose-attribute-text", line, `"${found.loose.join(" ")}" is not part of any attribute: write values with spaces in quotes (title="The arrival").`, { text: found.loose.join(" ") }));
        if (found.unterminatedQuote) diagnostics.push(diagnostic("warning", "unterminated-quote", line, "A quoted value is not closed on this line.", {}));
        break;
      }
      case "primitive": {
        const node: ScriptPrimitiveNode = { type: "primitive", key: newScriptKey(), kind: found.kind, attrs: found.attrs, text: found.text, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        if (!PRIMITIVES.has(found.kind)) diagnostics.push(diagnostic("info", "unknown-element-kind", line, `[${found.kind}] is not a kind of element the format knows: it is kept as it is.`, { kind: found.kind }));
        if (found.loose.length) diagnostics.push(diagnostic("warning", "loose-attribute-text", line, `"${found.loose.join(" ")}" is not part of any attribute: write values with spaces in quotes (subtext="she knows").`, { text: found.loose.join(" ") }));
        if (found.unterminatedQuote) diagnostics.push(diagnostic("warning", "unterminated-quote", line, "A quoted value is not closed on this line.", {}));
        else if (!found.terminated) diagnostics.push(diagnostic("warning", "unterminated-element", line, "The element has no closing ].", {}));
        break;
      }
      case "directive": {
        const node: ScriptDirectiveNode = { type: "directive", key: newScriptKey(), command: found.command, content: found.content, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        break;
      }
      case "invalid": {
        const node: ScriptInvalidNode = { type: "invalid", key: newScriptKey(), text: found.text, code: found.code, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        diagnostics.push(diagnostic("error", found.code, line, found.message, { text: found.text }));
        break;
      }
      case "beat": {
        const node: ScriptBeatNode = { type: "beat", key: newScriptKey(), beat: found.beat, text: found.text, open: found.open, close: found.close, trail: found.trail, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        break;
      }
      case "comment": {
        const node: ScriptCommentNode = { type: "comment", key: newScriptKey(), text: found.text, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        break;
      }
      case "text": {
        const node: ScriptTextNode = { type: "text", key: newScriptKey(), text: found.text, source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        if (found.unclosedBrace) diagnostics.push(diagnostic("warning", "unclosed-brace", line, "A line that starts with { is a block ({kind attr=value) or an emotion closed on the same line ({Mara is afraid}).", {}));
        break;
      }
      case "blank": {
        const node: ScriptBlankNode = { type: "blank", key: newScriptKey(), source: null };
        node.source = sourceOf(content, eol, line, depth, node);
        here.push(node);
        break;
      }
    }
  }
  for (const open of stack) {
    open.unterminated = true;
    diagnostics.push(diagnostic("error", "unterminated-block", open.source?.line ?? lineOffset + 1, `The block {${open.kind}} opened here is never closed: add a line with } where it ends.`, { kind: open.kind }, true));
  }
  diagnostics.sort((left, right) => left.line - right.line);
  return {
    nodes,
    eol: crlf > lf ? "\r\n" : "\n",
    indentUnit: detectIndentUnit(nodes),
    finalNewline: body.length === 0 ? true : lines[lines.length - 1].eol !== "",
    bom,
    lineOffset,
    diagnostics,
    editable: !diagnostics.some((item) => item.structural),
  };
}

// ─── Print ───────────────────────────────────────────────────────────────────

interface PrintedLine { text: string; eol: string; key?: string }

function lineOf(document: ScriptDocument, canonical: string, source: ScriptSource | null, depth: number): string {
  if (source && canonical === source.canonical) {
    return source.depth === depth ? source.raw : document.indentUnit.repeat(depth) + source.raw.replace(/^[ \t]*/, "");
  }
  const indent = source && source.depth === depth ? leadingWhitespace(source.raw) : document.indentUnit.repeat(depth);
  return indent + canonical;
}

function collectLines(document: ScriptDocument): PrintedLine[] {
  const out: PrintedLine[] = [];
  const visit = (nodes: readonly ScriptNode[], depth: number) => {
    for (const node of nodes) {
      out.push({ text: lineOf(document, canonicalScriptLine(node), node.source, depth), eol: node.source?.eol ?? "", key: node.key });
      if (node.type !== "container" || (node.selfClosed && !node.children.length)) continue;
      visit(node.children, depth + 1);
      if (node.close) out.push({ text: lineOf(document, "}", node.close, depth), eol: node.close.eol });
      else if (!node.unterminated) out.push({ text: `${document.indentUnit.repeat(depth)}}`, eol: "" });
    }
  };
  visit(document.nodes, 0);
  return out;
}

function joinLines(document: ScriptDocument, lines: readonly PrintedLine[]): string {
  let text = document.bom ? "\uFEFF" : "";
  lines.forEach((line, index) => {
    const last = index === lines.length - 1;
    text += line.text + (last ? (document.finalNewline ? line.eol || document.eol : "") : line.eol || document.eol);
  });
  return text;
}

/** The text of a document: the lines of the nodes as they were read, and the canonical lines of the nodes that changed or are new. */
export function printScriptDocument(document: ScriptDocument): string {
  return joinLines(document, collectLines(document));
}

/** The line (1-based, plus the document's `lineOffset`) where each node starts in the printed text. */
export function scriptNodeLines(document: ScriptDocument): Map<string, number> {
  const map = new Map<string, number>();
  collectLines(document).forEach((line, index) => {
    if (line.key) map.set(line.key, document.lineOffset + index + 1);
  });
  return map;
}

// ─── The file around a body ──────────────────────────────────────────────────

/**
 * A script file as its frontmatter, kept as written (`prefix`: the delimiters, the YAML and the blank lines before the body), and its body. `prefix + body`
 * is the file. `frontmatter` is the YAML text, `null` when the file has none; `bodyLineOffset` is the number of lines before the body.
 */
export function splitScriptFile(raw: string): { prefix: string; body: string; frontmatter: string | null; bodyLineOffset: number } {
  const text = raw ?? "";
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const opening = /^---\r?\n/.exec(text.slice(bom.length));
  if (!opening) return { prefix: "", body: text, frontmatter: null, bodyLineOffset: 0 };
  let lineStart = bom.length + opening[0].length;
  for (;;) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd).replace(/\r$/, "");
    if (line === "---") {
      const yamlEnd = lineStart - (text[lineStart - 2] === "\r" ? 2 : 1);
      const frontmatter = lineStart === bom.length + opening[0].length ? "" : text.slice(bom.length + opening[0].length, yamlEnd);
      let bodyStart = newline < 0 ? text.length : newline + 1;
      for (;;) {
        const blank = /^[ \t]*\r?\n/.exec(text.slice(bodyStart));
        if (!blank) break;
        bodyStart += blank[0].length;
      }
      const prefix = text.slice(0, bodyStart);
      return { prefix, body: text.slice(bodyStart), frontmatter, bodyLineOffset: (prefix.match(/\n/g) ?? []).length };
    }
    if (newline < 0) return { prefix: "", body: text, frontmatter: null, bodyLineOffset: 0 };
    lineStart = newline + 1;
  }
}
