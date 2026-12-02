import {
  newScriptKey,
  type ScriptAttr,
  type ScriptBeatKind,
  type ScriptCommentNode,
  type ScriptContainerNode,
  type ScriptDirectiveNode,
  type ScriptDocument,
  type ScriptLeafNode,
  type ScriptNode,
  type ScriptPrimitiveNode,
} from "./syntax.js";

/**
 * Edits of a script document, each returning a new document (the nodes it does not touch are the same objects): a node keeps the line it was read from,
 * so printing the result changes only the lines of what was edited, inserted, moved to another depth or removed. An edit that cannot be made (a key that
 * is not there, a move past the first block) returns the document unchanged.
 */

type Path = number[];

export interface ScriptNodeLocation {
  node: ScriptNode;
  /** The block it is in, `null` at the top level. */
  parent: ScriptContainerNode | null;
  index: number;
  path: Path;
}

function locate(nodes: readonly ScriptNode[], key: string, path: Path = []): Path | null {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node.key === key) return [...path, index];
    if (node.type === "container") {
      const found = locate(node.children, key, [...path, index]);
      if (found) return found;
    }
  }
  return null;
}

function nodeAt(nodes: readonly ScriptNode[], path: Path): ScriptNode {
  let list = nodes;
  let node = list[path[0]];
  for (const index of path.slice(1)) {
    list = (node as ScriptContainerNode).children;
    node = list[index];
  }
  return node;
}

function spliceAt(nodes: readonly ScriptNode[], parentPath: Path, index: number, remove: number, insert: readonly ScriptNode[]): ScriptNode[] {
  if (!parentPath.length) {
    const copy = [...nodes];
    copy.splice(index, remove, ...insert);
    return copy;
  }
  const [head, ...rest] = parentPath;
  const container = nodes[head] as ScriptContainerNode;
  const copy = [...nodes];
  copy[head] = { ...container, children: spliceAt(container.children, rest, index, remove, insert) };
  return copy;
}

/** Where a node is: the node, the block it is in and its place among its siblings. */
export function findScriptNode(document: ScriptDocument, key: string): ScriptNodeLocation | null {
  const path = locate(document.nodes, key);
  if (!path) return null;
  const parent = path.length > 1 ? (nodeAt(document.nodes, path.slice(0, -1)) as ScriptContainerNode) : null;
  return { node: nodeAt(document.nodes, path), parent, index: path[path.length - 1], path };
}

/** The nodes an editor shows: every one but the blank lines (which stay where they are). */
export function visibleScriptNodes(nodes: readonly ScriptNode[]): ScriptNode[] {
  return nodes.filter((node) => node.type !== "blank");
}

/** The fields an edit may change, by type of node. */
export type ScriptNodePatch =
  | { kind?: string; attrs?: ScriptAttr[]; text?: string; content?: string; command?: string; selfClosed?: boolean };

/** The document with the node of `key` changed: only the fields the node has are taken from `patch`. */
export function updateScriptNode(document: ScriptDocument, key: string, patch: ScriptNodePatch): ScriptDocument {
  const path = locate(document.nodes, key);
  if (!path) return document;
  const node = nodeAt(document.nodes, path);
  const single = (value: string | undefined) => (value === undefined ? undefined : value.replace(/\r?\n/g, " "));
  let next: ScriptNode;
  switch (node.type) {
    case "container": next = { ...node, ...(patch.kind !== undefined ? { kind: patch.kind } : {}), ...(patch.attrs ? { attrs: patch.attrs } : {}), ...(patch.selfClosed !== undefined ? { selfClosed: patch.selfClosed } : {}) }; break;
    case "primitive": next = { ...node, ...(patch.kind !== undefined ? { kind: patch.kind } : {}), ...(patch.attrs ? { attrs: patch.attrs } : {}), ...(patch.text !== undefined ? { text: single(patch.text)!.trim() } : {}) }; break;
    case "directive": next = { ...node, ...(patch.command !== undefined ? { command: patch.command } : {}), ...(patch.content !== undefined ? { content: single(patch.content)! } : patch.text !== undefined ? { content: single(patch.text)! } : {}) }; break;
    case "beat": next = { ...node, ...(patch.text !== undefined ? { text: single(patch.text)! } : {}) }; break;
    case "comment": next = { ...node, ...(patch.text !== undefined ? { text: /^\s/.test(patch.text) || !patch.text ? single(patch.text)! : ` ${single(patch.text)}` } : {}) }; break;
    case "text":
    case "invalid": next = { ...node, ...(patch.text !== undefined ? { text: single(patch.text)!.trim() } : {}) }; break;
    case "blank": return document;
  }
  return { ...document, nodes: spliceAt(document.nodes, path.slice(0, -1), path[path.length - 1], 1, [next]) };
}

/** Where to insert: after or before a node, or in a block (`parent`; `null` for the top level) at `index` (the end when absent). */
export type ScriptInsertPosition = { after: string } | { before: string } | { parent: string | null; index?: number };

/** The document with `node` inserted. A block with no children written as one line opens when it gets one. */
export function insertScriptNode(document: ScriptDocument, position: ScriptInsertPosition, node: ScriptNode): ScriptDocument {
  if ("after" in position || "before" in position) {
    const key = "after" in position ? position.after : position.before;
    const path = locate(document.nodes, key);
    if (!path) return document;
    const index = path[path.length - 1] + ("after" in position ? 1 : 0);
    return { ...document, nodes: spliceAt(document.nodes, path.slice(0, -1), index, 0, [node]) };
  }
  if (position.parent === null) {
    const index = position.index ?? trailingBlankStart(document.nodes);
    return { ...document, nodes: spliceAt(document.nodes, [], index, 0, [node]) };
  }
  const path = locate(document.nodes, position.parent);
  if (!path) return document;
  const parent = nodeAt(document.nodes, path);
  if (parent.type !== "container") return document;
  const index = position.index ?? trailingBlankStart(parent.children);
  return { ...document, nodes: spliceAt(document.nodes, path, index, 0, [node]) };
}

/** The index after the last node that is not a blank line (a block added at the end goes before the blank lines that close a list). */
function trailingBlankStart(nodes: readonly ScriptNode[]): number {
  let index = nodes.length;
  while (index > 0 && nodes[index - 1].type === "blank") index -= 1;
  return index;
}

/** The document without the node of `key` (a block goes with everything in it and its closing line). */
export function removeScriptNode(document: ScriptDocument, key: string): ScriptDocument {
  const path = locate(document.nodes, key);
  if (!path) return document;
  return { ...document, nodes: spliceAt(document.nodes, path.slice(0, -1), path[path.length - 1], 1, []) };
}

/** The document with the node swapped with the nearest sibling above or below that is not a blank line; unchanged at either end. */
export function moveScriptNode(document: ScriptDocument, key: string, direction: "up" | "down"): ScriptDocument {
  const path = locate(document.nodes, key);
  if (!path) return document;
  const parentPath = path.slice(0, -1);
  const siblings = parentPath.length ? (nodeAt(document.nodes, parentPath) as ScriptContainerNode).children : document.nodes;
  const index = path[path.length - 1];
  const step = direction === "up" ? -1 : 1;
  let other = index + step;
  while (other >= 0 && other < siblings.length && siblings[other].type === "blank") other += step;
  if (other < 0 || other >= siblings.length) return document;
  const swapped = [...siblings];
  [swapped[index], swapped[other]] = [swapped[other], swapped[index]];
  return { ...document, nodes: replaceChildren(document.nodes, parentPath, swapped) };
}

function replaceChildren(nodes: readonly ScriptNode[], parentPath: Path, children: ScriptNode[]): ScriptNode[] {
  if (!parentPath.length) return children;
  const [head, ...rest] = parentPath;
  const container = nodes[head] as ScriptContainerNode;
  const copy = [...nodes];
  copy[head] = { ...container, children: replaceChildren(container.children, rest, children) };
  return copy;
}

/** The document with the node moved into the block just above it (as its last child); unchanged when the sibling above is not a block. */
export function indentScriptNode(document: ScriptDocument, key: string): ScriptDocument {
  const path = locate(document.nodes, key);
  if (!path) return document;
  const parentPath = path.slice(0, -1);
  const siblings = parentPath.length ? (nodeAt(document.nodes, parentPath) as ScriptContainerNode).children : document.nodes;
  const index = path[path.length - 1];
  let above = index - 1;
  while (above >= 0 && siblings[above].type === "blank") above -= 1;
  const target = above >= 0 ? siblings[above] : undefined;
  if (!target || target.type !== "container" || target.unterminated) return document;
  const node = siblings[index];
  const without = removeScriptNode(document, key);
  return insertScriptNode(without, { parent: target.key }, node);
}

/** The document with the node moved out of its block, just after it; unchanged at the top level. */
export function outdentScriptNode(document: ScriptDocument, key: string): ScriptDocument {
  const location = findScriptNode(document, key);
  if (!location?.parent) return document;
  const without = removeScriptNode(document, key);
  return insertScriptNode(without, { after: location.parent.key }, location.node);
}

function cloneNode(node: ScriptNode): ScriptNode {
  const attrs = (list: readonly ScriptAttr[]) => list.filter((attr) => attr.key !== "id");
  if (node.type === "container") return { ...node, key: newScriptKey(), attrs: attrs(node.attrs), children: node.children.map(cloneNode) };
  if (node.type === "primitive") return { ...node, key: newScriptKey(), attrs: attrs(node.attrs) };
  return { ...node, key: newScriptKey() };
}

/** The document with a copy of the node right after it (a block with all it holds); the copy has no `id`, so that ids stay unique. */
export function duplicateScriptNode(document: ScriptDocument, key: string): ScriptDocument {
  const location = findScriptNode(document, key);
  if (!location || location.node.type === "blank") return document;
  return insertScriptNode(document, { after: key }, cloneNode(location.node));
}

// ─── New nodes ───────────────────────────────────────────────────────────────

/** A new block `{kind attrs` … `}`. */
export function createScriptContainer(kind: string, attrs: ScriptAttr[] = []): ScriptContainerNode {
  return { type: "container", key: newScriptKey(), kind, attrs, children: [], selfClosed: false, source: null, close: null };
}

/** A new element `[kind attrs] text`. */
export function createScriptPrimitive(kind: string, attrs: ScriptAttr[] = [], text = ""): ScriptPrimitiveNode {
  return { type: "primitive", key: newScriptKey(), kind, attrs, text: text.replace(/\r?\n/g, " ").trim(), source: null };
}

/** A new directive `@command{content}`. */
export function createScriptDirective(command: string, content = ""): ScriptDirectiveNode {
  return { type: "directive", key: newScriptKey(), command, content: content.replace(/\r?\n/g, " "), source: null };
}

/** A new comment `# text` (a note of the author, never sent to an agent as an instruction). */
export function createScriptComment(text = ""): ScriptCommentNode {
  return { type: "comment", key: newScriptKey(), text: ` ${text.replace(/\r?\n/g, " ").trim()}`, source: null };
}

/** A new v1 beat (kept for the books written with them). */
export function createScriptBeat(beat: ScriptBeatKind, text = ""): ScriptLeafNode {
  const delimiters: Record<ScriptBeatKind, [string, string]> = { tell: ["[", "]"], emotion: ["{", "}"], action: ["(", ")"], dialogue: ["«", "»"], location: ["Location: ", ""] };
  const [open, close] = delimiters[beat];
  return { type: "beat", key: newScriptKey(), beat, text: text.replace(/\r?\n/g, " "), open, close, trail: "", source: null };
}

/** A block id that is not in the document yet (`b-` and six base-36 characters). */
export function newScriptBlockId(document: ScriptDocument): string {
  const taken = new Set<string>();
  const visit = (nodes: readonly ScriptNode[]) => nodes.forEach((node) => {
    if (node.type === "container" || node.type === "primitive") for (const attr of node.attrs) if (attr.key === "id") taken.add(attr.value);
    if (node.type === "container") visit(node.children);
  });
  visit(document.nodes);
  for (;;) {
    const id = `b-${Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!taken.has(id)) return id;
  }
}
