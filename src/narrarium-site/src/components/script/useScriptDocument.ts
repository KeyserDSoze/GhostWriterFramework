import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { parseScriptDocument, printScriptDocument, scriptDiagnostics, scriptNodeLines, type ScriptDiagnostic, type ScriptDocument } from "narrarium/script";

/**
 * The state of a Script being edited: ONE document of the core's lossless format, shown as blocks or as text. A block edit changes the document and
 * prints it (only the lines of what changed change); a text edit parses the text again. Undo and redo step through snapshots of both; typing in a
 * field or in the text is one step per pause, not per key. Nothing is ever written by opening a document: `onChange` is called only for an edit.
 */

export type ScriptEditorMode = "blocks" | "text";

interface Snapshot {
  document: ScriptDocument;
  text: string;
}

interface State extends Snapshot {
  mode: ScriptEditorMode;
  past: Snapshot[];
  future: Snapshot[];
  /** The edit the last step belongs to, and when: a next edit of the same kind soon after joins it. */
  group?: { key: string; at: number };
  /** Increases on every change of the document: what `onChange` follows. */
  revision: number;
  /** The revision of a reset (a body read from the book), which is not reported as an edit. */
  quiet?: number;
}

type Action =
  | { type: "reset"; text: string; lineOffset: number }
  | { type: "apply"; edit: (document: ScriptDocument) => ScriptDocument; group?: string; now: number }
  | { type: "text"; text: string; lineOffset: number; group?: string; now: number }
  | { type: "mode"; mode: ScriptEditorMode }
  | { type: "undo" }
  | { type: "redo" };

const GROUP_MS = 1200;
const HISTORY = 200;

function initial(text: string, lineOffset: number, mode: ScriptEditorMode = "blocks"): State {
  const document = parseScriptDocument(text, { lineOffset });
  return { document, text, mode, past: [], future: [], revision: 0 };
}

function step(state: State, next: Snapshot, group: string | undefined, now: number): State {
  if (next.text === state.text) return { ...state, document: next.document };
  const joins = group !== undefined && state.group?.key === group && now - state.group.at < GROUP_MS && state.past.length > 0;
  const past = joins ? state.past : [...state.past, { document: state.document, text: state.text }].slice(-HISTORY);
  return { ...state, ...next, past, future: [], group: group === undefined ? undefined : { key: group, at: now }, revision: state.revision + 1 };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "reset":
      return { ...initial(action.text, action.lineOffset, state.mode), revision: state.revision + 1, quiet: state.revision + 1 };
    case "apply": {
      const document = action.edit(state.document);
      if (document === state.document) return state;
      return step(state, { document, text: printScriptDocument(document) }, action.group, action.now);
    }
    case "text":
      if (action.text === state.text) return state;
      return step(state, { document: parseScriptDocument(action.text, { lineOffset: action.lineOffset }), text: action.text }, action.group ?? "text", action.now);
    case "mode":
      return { ...state, mode: action.mode, group: undefined };
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { ...state, ...previous, past: state.past.slice(0, -1), future: [{ document: state.document, text: state.text }, ...state.future], group: undefined, revision: state.revision + 1 };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { ...state, ...next, past: [...state.past, { document: state.document, text: state.text }], future: state.future.slice(1), group: undefined, revision: state.revision + 1 };
    }
  }
}

export interface ScriptEditorApi {
  document: ScriptDocument;
  /** The body as it will be saved. */
  text: string;
  mode: ScriptEditorMode;
  /** The problems of the body, of its syntax and of what it says, with their lines. */
  diagnostics: ScriptDiagnostic[];
  /** The line where each block starts. */
  lines: Map<string, number>;
  /** False when the structure of the body is unsure: it is shown, and edited as text only. */
  editable: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** A block edit; edits with the same `group` made in a short time are one step of the history. */
  apply(edit: (document: ScriptDocument) => ScriptDocument, group?: string): void;
  /** An edit of the text. */
  setText(text: string): void;
  /** A whole new body (a generated script) as one step that can be undone. */
  replaceText(text: string): void;
  setMode(mode: ScriptEditorMode): void;
  undo(): void;
  redo(): void;
  /** A body read from the book: the history starts again and `onChange` is not called. */
  reset(text: string): void;
}

/** The document state of a Script editor. `lineOffset`: lines before the body (0 when the lines shown are those of the body). */
export function useScriptDocument(text: string, options: { lineOffset?: number; onChange?: (text: string) => void } = {}): ScriptEditorApi {
  const lineOffset = options.lineOffset ?? 0;
  const [state, dispatch] = useReducer(reducer, undefined, () => initial(text, lineOffset));
  const onChange = useRef(options.onChange);
  onChange.current = options.onChange;
  const reported = useRef(state.revision);
  useEffect(() => {
    if (state.revision === reported.current) return;
    reported.current = state.revision;
    if (state.quiet !== state.revision) onChange.current?.(state.text);
  }, [state.revision, state.quiet, state.text]);

  const diagnostics = useMemo(() => scriptDiagnostics(state.document), [state.document]);
  const lines = useMemo(() => scriptNodeLines(state.document), [state.document]);
  const apply = useCallback((edit: (document: ScriptDocument) => ScriptDocument, group?: string) => dispatch({ type: "apply", edit, group, now: Date.now() }), []);
  const setText = useCallback((next: string) => dispatch({ type: "text", text: next, lineOffset, now: Date.now() }), [lineOffset]);
  const replaceText = useCallback((next: string) => dispatch({ type: "text", text: next, lineOffset, group: `replace-${Date.now()}`, now: Date.now() }), [lineOffset]);
  const setMode = useCallback((mode: ScriptEditorMode) => dispatch({ type: "mode", mode }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const reset = useCallback((next: string) => dispatch({ type: "reset", text: next, lineOffset }), [lineOffset]);

  return {
    document: state.document,
    text: state.text,
    mode: state.mode,
    diagnostics,
    lines,
    editable: state.document.editable,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    apply,
    setText,
    replaceText,
    setMode,
    undo,
    redo,
    reset,
  };
}
