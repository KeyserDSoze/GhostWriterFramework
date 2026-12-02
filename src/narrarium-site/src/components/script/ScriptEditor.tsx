import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronDown, Lock, Plus, Redo2, Undo2 } from "lucide-react";
import {
  createScriptComment,
  createScriptContainer,
  createScriptDirective,
  createScriptPrimitive,
  duplicateScriptNode,
  findScriptNode,
  indentScriptNode,
  insertScriptNode,
  isScriptContainerKind,
  isScriptPrimitiveKind,
  moveScriptNode,
  outdentScriptNode,
  removeScriptNode,
  scriptAttr,
  setScriptAttr,
  updateScriptNode,
  visibleScriptNodes,
  type ScriptAttr,
  type ScriptDiagnostic,
  type ScriptDocument,
  type ScriptNode,
} from "narrarium/script";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CreateCanonInlineDialog } from "@/components/script/CreateCanonInlineDialog";
import { ScriptBlockMenu, type ScriptBlockAction } from "@/components/script/ScriptBlockMenu";
import { ScriptDiagnosticsList, scriptDiagnosticText } from "@/components/script/ScriptDiagnostics";
import { ScriptTextEditor, type ScriptTextEditorHandle } from "@/components/script/ScriptTextEditor";
import type { ScriptEditorApi } from "@/components/script/useScriptDocument";
import type { BookStructure } from "@/types/book";
import type { EntityKind } from "@/narrarium/canon";
import "@/i18n/scriptEditor";

export type { ScriptBlockAction } from "@/components/script/ScriptBlockMenu";

/**
 * The Script editor: the blocks of one script, or its text, over the same lossless document (`useScriptDocument`). Every edit goes through the core's
 * edits of the document, so saving changes the lines of what was edited and nothing else; blocks and attributes the editor does not know are shown and
 * kept; a script whose structure is unsure is shown read-only with its problems, and edited as text. Each block has its actions in a menu (its «⋯»
 * button, a right click on its header, Shift+F10 on it) and its shortcuts; `blockActions` adds the actions of the page around it.
 */

type Translate = ReturnType<typeof useTranslation>["t"];
type Ref = { id: string; label: string };

function refsFrom(files: { path: string; name?: string }[] | undefined, prefix: string): Ref[] {
  return (files ?? []).map((file) => {
    const slug = (file.path.split("/").pop() ?? "").replace(/\.md$/i, "");
    return { id: `${prefix}:${slug}`, label: file.name || slug.replace(/-/g, " ") };
  });
}

interface Catalog {
  characters: Ref[];
  locations: Ref[];
  items: Ref[];
  factions: Ref[];
  secrets: Ref[];
  timelines: Ref[];
  bookId: string | undefined;
}

/** Which block takes the focus after an edit: one by its key, or the one that follows a block (a duplicate is the block after the original). */
type FocusRequest = string | { after: string };

interface EditorContext {
  catalog: Catalog;
  readOnly: boolean;
  document: ScriptDocument;
  diagnostics: readonly ScriptDiagnostic[];
  lines: Map<string, number>;
  apply(edit: (document: ScriptDocument) => ScriptDocument, group?: string, focus?: FocusRequest): void;
  blockActions?: (node: ScriptNode) => ScriptBlockAction[];
  register(key: string, element: HTMLElement | null): void;
}

const SECRET_ELEMENTS = ["surface", "reveal", "truth", "belief", "clue", "forbidden", "misdirect", "limit", "dialogue_surface", "dialogue_hidden"];
const OBLIGATION_ELEMENTS = ["must", "must_not", "may", "precondition", "result", "freedom"];
const SCENE_ELEMENTS = ["action", "line", "reaction", "gesture", "movement", "emotion", "thought", "sense", "tell", "event", "transition", "knowledge", "setup", "payoff", "callback", "note"];
const BLOCKS = ["section", "dialogue", "beat", "secret", "contract", "state"];
const CANON_BLOCKS = ["location", "character", "item", "faction", "timeline"];
const DIRECTIVES = ["scene_goal", "pov", "tone", "pace", "stakes", "transition_in", "transition_out"];
const BEAT_KINDS = ["action", "reaction", "turn", "reveal", "decision", "transition"];
const KNOWLEDGE_STATES = ["learns", "knows", "suspects", "believes", "hides", "forgets"];
const SECRET_MODES = ["protect", "seed", "partial", "misdirect", "reveal"];

/** The attributes each kind shows in fields of its own; the others are listed under «Attributes». */
const SHOWN_ATTRS: Record<string, string[]> = {
  section: ["title", "goal", "pov", "location", "time"],
  dialogue: ["speaker", "aim", "hides"],
  secret: ["ref", "mode"],
  location: ["ref"], character: ["ref"], item: ["ref"], faction: ["ref"],
  timeline: ["ref", "date"],
  beat: ["kind", "tension"],
  state: ["at"],
  line: ["speaker", "subtext", "delivery", "intent", "exact"],
  knowledge: ["who", "state", "about"],
  setup: ["ref"], payoff: ["ref"], callback: ["ref"],
  reaction: ["who"],
};

/** The words that name a block for a person: its kind in the interface's language. */
export function scriptBlockLabel(node: ScriptNode, t: Translate): string {
  switch (node.type) {
    case "container": return isScriptContainerKind(node.kind) ? t(`scriptEditor.kinds.${node.kind}`) : t("scriptEditor.kinds.unknownBlock", { kind: node.kind });
    case "primitive": return isScriptPrimitiveKind(node.kind) ? t(`scriptEditor.kinds.${node.kind}`) : t("scriptEditor.kinds.unknownElement", { kind: node.kind });
    case "directive": return t("scriptEditor.kinds.directive", { command: node.command });
    case "beat": return t(`scriptEditor.kinds.v1.${node.beat}`);
    case "comment": return t("scriptEditor.kinds.comment");
    case "text": return t("scriptEditor.kinds.text");
    case "invalid": return t("scriptEditor.kinds.invalid");
    case "blank": return "";
  }
}

function newNode(kind: string): ScriptNode {
  if (kind.startsWith("@")) return createScriptDirective(kind.slice(1));
  if (kind === "#") return createScriptComment("");
  return isScriptContainerKind(kind) ? createScriptContainer(kind) : createScriptPrimitive(kind);
}

export interface ScriptEditorProps {
  editor: ScriptEditorApi;
  structure: BookStructure | undefined;
  bookId: string | undefined;
  /** Nothing can be changed (a save in progress, a page that only shows the script). */
  readOnly?: boolean;
  /** The actions the page adds to the menu of each block. */
  blockActions?: (node: ScriptNode) => ScriptBlockAction[];
}

export function ScriptEditor({ editor, structure, bookId, readOnly = false, blockActions }: ScriptEditorProps) {
  const { t } = useTranslation();
  const problemsId = useId();
  const text = useRef<ScriptTextEditorHandle | null>(null);
  const blocks = useRef(new Map<string, HTMLElement>());
  const [focus, setFocus] = useState<FocusRequest | undefined>();
  const catalog: Catalog = useMemo(() => ({
    characters: refsFrom(structure?.characters, "character"),
    locations: refsFrom(structure?.locations, "location"),
    items: refsFrom(structure?.items, "item"),
    factions: refsFrom(structure?.factions, "faction"),
    secrets: refsFrom(structure?.secrets, "secret"),
    timelines: refsFrom(structure?.timelines, "timeline-event"),
    bookId,
  }), [structure, bookId]);
  const blocked = readOnly || !editor.editable;

  useEffect(() => {
    if (!focus) return;
    let key: string | undefined = typeof focus === "string" ? focus : undefined;
    if (typeof focus !== "string") {
      const location = findScriptNode(editor.document, focus.after);
      const siblings = location?.parent ? location.parent.children : editor.document.nodes;
      key = location ? visibleScriptNodes(siblings.slice(location.index + 1))[0]?.key : undefined;
    }
    if (key) blocks.current.get(key)?.focus();
    setFocus(undefined);
  }, [focus, editor.document]);

  const context: EditorContext = {
    catalog,
    readOnly: blocked,
    document: editor.document,
    diagnostics: editor.diagnostics,
    lines: editor.lines,
    apply(edit, group, request) {
      if (blocked) return;
      editor.apply(edit, group);
      if (request) setFocus(request);
    },
    blockActions,
    register(key, element) {
      if (element) blocks.current.set(key, element);
      else blocks.current.delete(key);
    },
  };

  const errors = editor.diagnostics.filter((item) => item.severity === "error");
  const warnings = editor.diagnostics.filter((item) => item.severity === "warning");
  const structural = editor.diagnostics.find((item) => item.structural);
  const goTo = (line: number) => {
    if (editor.mode === "text") {
      text.current?.goToLine(line);
      return;
    }
    let best: string | undefined;
    for (const [key, start] of editor.lines) if (start <= line && (!best || start > (editor.lines.get(best) ?? 0))) best = key;
    if (best) blocks.current.get(best)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']") || readOnly) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      editor.undo();
    } else if (mod && ((event.shiftKey && event.key.toLowerCase() === "z") || event.key.toLowerCase() === "y")) {
      event.preventDefault();
      editor.redo();
    }
  };

  return (
    <div className="space-y-3" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={t("scriptEditor.modes.label")} className="inline-flex rounded-lg border p-0.5">
          {(["blocks", "text"] as const).map((mode) => (
            <Button key={mode} type="button" role="radio" aria-checked={editor.mode === mode} variant={editor.mode === mode ? "secondary" : "ghost"} size="sm" className="h-9 px-3 sm:h-8" onClick={() => editor.setMode(mode)}>
              {t(`scriptEditor.modes.${mode}`)}
            </Button>
          ))}
        </div>
        <Button type="button" variant="outline" size="sm" className="h-9 sm:h-8" onClick={editor.undo} disabled={readOnly || !editor.canUndo}><Undo2 className="mr-1 h-4 w-4" />{t("scriptEditor.undo")}</Button>
        <Button type="button" variant="outline" size="sm" className="h-9 sm:h-8" onClick={editor.redo} disabled={readOnly || !editor.canRedo}><Redo2 className="mr-1 h-4 w-4" />{t("scriptEditor.redo")}</Button>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {errors.length + warnings.length ? t("scriptEditor.problems.count", { count: errors.length + warnings.length }) : t("scriptEditor.problems.none")}
        </span>
      </div>

      {!editor.editable && structural && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-start">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t("scriptEditor.unsure.title")}</p>
            <p>{t("scriptEditor.unsure.body", { line: structural.line, problem: scriptDiagnosticText(t, structural) })}</p>
          </div>
          {editor.mode === "blocks" && <Button type="button" size="sm" variant="outline" onClick={() => editor.setMode("text")}>{t("scriptEditor.unsure.action")}</Button>}
        </div>
      )}

      {editor.mode === "text" ? (
        <ScriptTextEditor ref={text} value={editor.text} onChange={editor.setText} readOnly={readOnly} describedBy={problemsId} />
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("scriptEditor.shortcuts")}</p>
          <BlockList nodes={editor.document.nodes} depth={0} context={context} />
          {!blocked && (
            <AddBlockMenu
              label={t("scriptEditor.add.block")}
              wide
              parentKind={undefined}
              onAdd={(kind) => {
                const node = newNode(kind);
                context.apply((document) => insertScriptNode(document, { parent: null }, node), undefined, node.key);
              }}
            />
          )}
        </div>
      )}
      <ScriptDiagnosticsList id={problemsId} diagnostics={editor.diagnostics} onGoTo={goTo} />
    </div>
  );
}

function BlockList({ nodes, depth, context }: { nodes: readonly ScriptNode[]; depth: number; context: EditorContext }) {
  const { t } = useTranslation();
  const visible = visibleScriptNodes(nodes);
  return (
    <div className="space-y-2">
      {visible.map((node, index) => (
        <BlockCard key={node.key} node={node} depth={depth} context={context} first={index === 0} last={index === visible.length - 1} previousIsBlock={index > 0 && visible[index - 1].type === "container"} />
      ))}
      {visible.length === 0 && depth === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{t("scriptEditor.empty")}</p>}
    </div>
  );
}

function BlockCard({ node, depth, context, first, last, previousIsBlock }: { node: ScriptNode; depth: number; context: EditorContext; first: boolean; last: boolean; previousIsBlock: boolean }) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const label = scriptBlockLabel(node, t);
  const locked = scriptAttr(node, "locked") === "true";
  const line = context.lines.get(node.key) ?? 0;
  const problems = context.diagnostics.filter((item) => item.line === line && item.severity !== "info");
  const readOnly = context.readOnly;
  const key = node.key;
  const isContainer = node.type === "container";
  const canAttrs = node.type === "container" || node.type === "primitive";
  /** The block that takes the focus when this one goes: the next one, else the one before, else its container. */
  const successor = () => {
    const location = findScriptNode(context.document, key);
    const siblings = location?.parent ? location.parent.children : context.document.nodes;
    const index = location ? location.index : -1;
    const rest = visibleScriptNodes(siblings.slice(index + 1));
    const before = visibleScriptNodes(siblings.slice(0, Math.max(0, index)));
    return rest[0]?.key ?? before[before.length - 1]?.key ?? location?.parent?.key;
  };
  const actions = {
    up: () => context.apply((document) => moveScriptNode(document, key, "up"), undefined, key),
    down: () => context.apply((document) => moveScriptNode(document, key, "down"), undefined, key),
    indent: () => context.apply((document) => indentScriptNode(document, key), undefined, key),
    outdent: () => context.apply((document) => outdentScriptNode(document, key), undefined, key),
    duplicate: () => context.apply((document) => duplicateScriptNode(document, key), undefined, { after: key }),
    remove: () => {
      const target = successor();
      context.apply((document) => removeScriptNode(document, key), undefined, target);
    },
    toggleLock: () => context.apply((document) => {
      const current = findScriptNode(document, key)?.node;
      return current && (current.type === "container" || current.type === "primitive") ? updateScriptNode(document, key, { attrs: setScriptAttr(current.attrs, "locked", locked ? undefined : "true") }) : document;
    }),
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
      event.preventDefault();
      setMenuOpen(true);
      return;
    }
    if (readOnly) return;
    const mod = event.ctrlKey || event.metaKey;
    const handled =
      event.altKey && event.key === "ArrowUp" ? actions.up
      : event.altKey && event.key === "ArrowDown" ? actions.down
      : event.altKey && event.key === "ArrowRight" ? actions.indent
      : event.altKey && event.key === "ArrowLeft" ? actions.outdent
      : mod && event.key.toLowerCase() === "d" ? actions.duplicate
      : event.key === "Delete" ? actions.remove
      : undefined;
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
    handled();
  };
  const addAfter = (kind: string) => {
    const created = newNode(kind);
    context.apply((document) => insertScriptNode(document, { after: key }, created), undefined, created.key);
  };

  return (
    <section
      ref={(element) => context.register(key, element)}
      role="group"
      aria-label={label}
      tabIndex={0}
      data-script-block={key}
      onKeyDown={onKeyDown}
      className={`${isContainer ? "rounded-xl border bg-muted/20 p-3" : "rounded-lg border bg-card p-2.5"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <div
        className="mb-2 flex flex-wrap items-center gap-2"
        data-no-context-menu
        onContextMenu={(event) => {
          event.preventDefault();
          setMenuOpen(true);
        }}
      >
        <span className={isContainer ? "rounded bg-primary/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-accent-foreground" : "rounded bg-muted px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground"}>{label}</span>
        {locked && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label={t("scriptEditor.block.locked")} role="img" />}
        {problems.length > 0 && (
          <span className={problems.some((item) => item.severity === "error") ? "rounded bg-destructive/10 px-1.5 text-xs text-destructive" : "rounded bg-amber-500/10 px-1.5 text-xs text-amber-800 dark:text-amber-300"} title={problems.map((item) => scriptDiagnosticText(t, item)).join("\n")}>
            {t("scriptEditor.problems.onBlock", { count: problems.length })}
          </span>
        )}
        {line > 0 && <span className="text-xs text-muted-foreground">{t("scriptEditor.problems.line", { line })}</span>}
        <div className="ml-auto">
          <ScriptBlockMenu
            label={label}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            readOnly={readOnly}
            locked={locked}
            can={{ up: !first, down: !last, indent: previousIsBlock, outdent: depth > 0 }}
            on={actions}
            addItems={<AddItems parentKind={undefined} onAdd={addAfter} />}
            actions={context.blockActions?.(node)}
          />
        </div>
      </div>
      <BlockFields node={node} context={context} />
      {canAttrs && <AttributesEditor node={node} context={context} />}
      {isContainer && (
        <div className="mt-3 space-y-2 border-l-2 border-primary/20 pl-3">
          <BlockList nodes={node.children} depth={depth + 1} context={context} />
          {!readOnly && (
            <AddBlockMenu
              label={t("scriptEditor.add.inside")}
              parentKind={node.kind}
              onAdd={(kind) => {
                const created = newNode(kind);
                context.apply((document) => insertScriptNode(document, { parent: key }, created), undefined, created.key);
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}

// ─── The fields of a block ───────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
      {children(id)}
    </div>
  );
}

function RefSelect({ id, value, options, onChange, bookId, createKind, readOnly }: { id: string; value: string | undefined; options: Ref[]; onChange: (value: string | undefined) => void; bookId: string | undefined; createKind?: EntityKind; readOnly: boolean }) {
  const { t } = useTranslation();
  // A reference that is not in the canon (yet) stays visible and selected.
  const all = value && !options.some((option) => option.id === value) ? [...options, { id: value, label: value }] : options;
  return (
    <div className="flex gap-2">
      <Select value={value || "__none__"} onValueChange={(next) => onChange(next === "__none__" ? undefined : next)} disabled={readOnly}>
        <SelectTrigger id={id} className="h-9 flex-1 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="__none__">{t("scriptEditor.fields.none")}</SelectItem>
          {all.map((option) => <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {createKind && !readOnly && <CreateCanonInlineDialog bookId={bookId} kind={createKind} onCreated={(created) => onChange(created)} />}
    </div>
  );
}

function ChoiceSelect({ id, value, choices, onChange, readOnly, fallback }: { id: string; value: string | undefined; choices: Array<{ value: string; label: string }>; onChange: (value: string) => void; readOnly: boolean; fallback?: string }) {
  const all = value && !choices.some((choice) => choice.value === value) ? [...choices, { value, label: value }] : choices;
  return (
    <Select value={value ?? fallback ?? ""} onValueChange={onChange} disabled={readOnly}>
      <SelectTrigger id={id} className="h-9 text-sm"><SelectValue /></SelectTrigger>
      <SelectContent>{all.map((choice) => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function BlockFields({ node, context }: { node: ScriptNode; context: EditorContext }) {
  const { t } = useTranslation();
  const { catalog, readOnly } = context;
  const key = node.key;
  const attr = (name: string) => scriptAttr(node, name);
  const setAttr = (name: string, value: string | undefined) => context.apply((document) => {
    const current = findScriptNode(document, key)?.node;
    return current && (current.type === "container" || current.type === "primitive") ? updateScriptNode(document, key, { attrs: setScriptAttr(current.attrs, name, value) }) : document;
  }, `attr:${key}:${name}`);
  const setText = (value: string) => context.apply((document) => updateScriptNode(document, key, { text: value }), `text:${key}`);
  const textArea = (label: string, value: string) => (
    <Field label={label}>{(id) => <AutoTextarea id={id} value={value} onChange={(event) => setText(event.target.value)} readOnly={readOnly} className="text-sm" minRows={1} />}</Field>
  );
  const input = (label: string, name: string) => (
    <Field label={label}>{(id) => <Input id={id} value={attr(name) ?? ""} onChange={(event) => setAttr(name, event.target.value)} readOnly={readOnly} className="h-9 text-sm" />}</Field>
  );
  const ref = (label: string, name: string, options: Ref[], createKind?: EntityKind) => (
    <Field label={label}>{(id) => <RefSelect id={id} value={attr(name)} options={options} onChange={(value) => setAttr(name, value)} bookId={catalog.bookId} createKind={createKind} readOnly={readOnly} />}</Field>
  );

  if (node.type === "container") {
    switch (node.kind) {
      case "section":
        return (
          <div className="grid gap-2 sm:grid-cols-2">
            {input(t("scriptEditor.fields.title"), "title")}
            {input(t("scriptEditor.fields.goal"), "goal")}
            {ref(t("scriptEditor.fields.pov"), "pov", catalog.characters, "character")}
            {ref(t("scriptEditor.fields.location"), "location", catalog.locations, "location")}
            {input(t("scriptEditor.fields.time"), "time")}
          </div>
        );
      case "dialogue":
        return (
          <div className="grid gap-2 sm:grid-cols-2">
            {ref(t("scriptEditor.fields.speaker"), "speaker", catalog.characters, "character")}
            {input(t("scriptEditor.fields.aim"), "aim")}
            {input(t("scriptEditor.fields.hides"), "hides")}
          </div>
        );
      case "secret":
        return (
          <div className="grid gap-2 sm:grid-cols-2">
            {ref(t("scriptEditor.fields.ref"), "ref", catalog.secrets, "secret")}
            <Field label={t("scriptEditor.fields.mode")}>{(id) => <ChoiceSelect id={id} value={attr("mode")} fallback="protect" choices={SECRET_MODES.map((mode) => ({ value: mode, label: t(`scriptEditor.secretModes.${mode}`) }))} onChange={(value) => setAttr("mode", value)} readOnly={readOnly} />}</Field>
          </div>
        );
      case "location": return ref(t("scriptEditor.kinds.location"), "ref", catalog.locations, "location");
      case "character": return ref(t("scriptEditor.kinds.character"), "ref", catalog.characters, "character");
      case "item": return ref(t("scriptEditor.kinds.item"), "ref", catalog.items, "item");
      case "faction": return ref(t("scriptEditor.kinds.faction"), "ref", catalog.factions, "faction");
      case "timeline":
        return (
          <div className="grid gap-2 sm:grid-cols-2">
            {ref(t("scriptEditor.kinds.timeline"), "ref", catalog.timelines, "timeline-event")}
            {input(t("scriptEditor.fields.date"), "date")}
          </div>
        );
      case "beat":
        return (
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t("scriptEditor.fields.kind")}>{(id) => <ChoiceSelect id={id} value={attr("kind")} choices={BEAT_KINDS.map((kind) => ({ value: kind, label: t(`scriptEditor.beatKinds.${kind}`) }))} onChange={(value) => setAttr("kind", value)} readOnly={readOnly} />}</Field>
            {input(t("scriptEditor.fields.tension"), "tension")}
          </div>
        );
      case "state":
        return <Field label={t("scriptEditor.fields.at")}>{(id) => <ChoiceSelect id={id} value={attr("at")} fallback="end" choices={[{ value: "start", label: t("scriptEditor.fields.atStart") }, { value: "end", label: t("scriptEditor.fields.atEnd") }]} onChange={(value) => setAttr("at", value)} readOnly={readOnly} />}</Field>;
      default:
        return null;
    }
  }
  if (node.type === "primitive") {
    if (node.kind === "line") {
      return (
        <div className="space-y-2">
          {ref(t("scriptEditor.fields.speaker"), "speaker", catalog.characters, "character")}
          {textArea(t("scriptEditor.kinds.line"), node.text)}
          <div className="grid gap-2 sm:grid-cols-3">
            {input(t("scriptEditor.fields.intent"), "intent")}
            {input(t("scriptEditor.fields.subtext"), "subtext")}
            {input(t("scriptEditor.fields.delivery"), "delivery")}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={attr("exact") === "true"} disabled={readOnly} onChange={(event) => setAttr("exact", event.target.checked ? "true" : undefined)} />
            {t("scriptEditor.fields.exact")}
          </label>
        </div>
      );
    }
    if (node.kind === "knowledge") {
      return (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-3">
            {ref(t("scriptEditor.fields.who"), "who", catalog.characters, "character")}
            <Field label={t("scriptEditor.fields.state")}>{(id) => <ChoiceSelect id={id} value={attr("state")} fallback="learns" choices={KNOWLEDGE_STATES.map((state) => ({ value: state, label: t(`scriptEditor.knowledgeStates.${state}`) }))} onChange={(value) => setAttr("state", value)} readOnly={readOnly} />}</Field>
            {input(t("scriptEditor.fields.about"), "about")}
          </div>
          {textArea(t("scriptEditor.fields.text"), node.text)}
        </div>
      );
    }
    if (node.kind === "setup" || node.kind === "payoff" || node.kind === "callback") {
      return <div className="space-y-2">{input(t("scriptEditor.fields.ref"), "ref")}{textArea(t("scriptEditor.fields.text"), node.text)}</div>;
    }
    if (node.kind === "reaction") return <div className="space-y-2">{ref(t("scriptEditor.fields.who"), "who", catalog.characters, "character")}{textArea(t("scriptEditor.fields.text"), node.text)}</div>;
    return textArea(scriptBlockLabel(node, t), node.text);
  }
  if (node.type === "directive") {
    return <Field label={`@${node.command}`}>{(id) => <Input id={id} value={node.content} onChange={(event) => context.apply((document) => updateScriptNode(document, key, { content: event.target.value }), `text:${key}`)} readOnly={readOnly} className="h-9 font-mono text-sm" />}</Field>;
  }
  if (node.type === "beat" || node.type === "comment" || node.type === "text") {
    const value = node.type === "comment" ? node.text.replace(/^ /, "") : node.text;
    return <Field label={scriptBlockLabel(node, t)}>{(id) => <Input id={id} value={value} onChange={(event) => setText(event.target.value)} readOnly={readOnly} className="h-9 text-sm" />}</Field>;
  }
  if (node.type === "invalid") {
    return (
      <Field label={t("scriptEditor.kinds.invalid")}>
        {(id) => (
          <>
            <Input id={id} value={node.text} readOnly className="h-9 font-mono text-sm" />
            <p className="text-xs text-muted-foreground">{t("scriptEditor.structureHint")}</p>
          </>
        )}
      </Field>
    );
  }
  return null;
}

/** The attributes a block has besides the ones it shows in fields: every attribute is kept, also the ones the editor does not know. */
function AttributesEditor({ node, context }: { node: Extract<ScriptNode, { type: "container" | "primitive" }>; context: EditorContext }) {
  const { t } = useTranslation();
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const shown = new Set([...(SHOWN_ATTRS[node.kind] ?? []), "locked"]);
  const extra = node.attrs.filter((attr) => !shown.has(attr.key));
  const key = node.key;
  const replace = (index: number, next: ScriptAttr | null) => context.apply((document) => {
    const current = findScriptNode(document, key)?.node;
    if (!current || (current.type !== "container" && current.type !== "primitive")) return document;
    const position = current.attrs.indexOf(extra[index]);
    if (position < 0) return document;
    const attrs = [...current.attrs];
    if (next) attrs[position] = next;
    else attrs.splice(position, 1);
    return updateScriptNode(document, key, { attrs });
  }, `attrs:${key}:${index}`);
  if (!extra.length && context.readOnly) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-xs text-muted-foreground">{t("scriptEditor.fields.attributes", { count: extra.length })}</summary>
      <div className="mt-2 space-y-1.5">
        {extra.map((attr, index) => (
          <div key={`${attr.key}-${index}`} className="flex flex-wrap items-center gap-2">
            {attr.key ? (
              <>
                <span className="font-mono text-xs">{attr.key}</span>
                <Input aria-label={`${t("scriptEditor.fields.attributeValue")}: ${attr.key}`} value={attr.value} readOnly={context.readOnly} onChange={(event) => replace(index, { key: attr.key, value: event.target.value })} className="h-8 min-w-0 flex-1 font-mono text-xs" />
              </>
            ) : (
              <span className="min-w-0 flex-1 font-mono text-xs">{attr.value}</span>
            )}
            {!context.readOnly && <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" aria-label={t("scriptEditor.fields.removeAttribute", { key: attr.key || attr.value })} onClick={() => replace(index, null)}>×</Button>}
          </div>
        ))}
        {!context.readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label={t("scriptEditor.fields.attributeKey")} placeholder={t("scriptEditor.fields.attributeKey")} value={newKey} onChange={(event) => setNewKey(event.target.value.replace(/[^\w.-]/g, ""))} className="h-8 w-32 font-mono text-xs" />
            <Input aria-label={t("scriptEditor.fields.attributeValue")} placeholder={t("scriptEditor.fields.attributeValue")} value={newValue} onChange={(event) => setNewValue(event.target.value)} className="h-8 min-w-0 flex-1 font-mono text-xs" />
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={!/^[A-Za-z_][\w.-]*$/.test(newKey) || !newValue} onClick={() => {
              const name = newKey;
              const value = newValue;
              context.apply((document) => {
                const current = findScriptNode(document, key)?.node;
                return current && (current.type === "container" || current.type === "primitive") ? updateScriptNode(document, key, { attrs: setScriptAttr(current.attrs, name, value) }) : document;
              });
              setNewKey("");
              setNewValue("");
            }}>{t("scriptEditor.fields.addAttribute")}</Button>
          </div>
        )}
      </div>
    </details>
  );
}

// ─── Adding blocks ───────────────────────────────────────────────────────────

function AddItems({ parentKind, onAdd }: { parentKind: string | undefined; onAdd: (kind: string) => void }) {
  const { t } = useTranslation();
  const item = (kind: string) => (
    <DropdownMenuItem key={kind} onSelect={() => onAdd(kind)}>
      {kind.startsWith("@") ? `@${kind.slice(1)}` : t(`scriptEditor.kinds.${kind}`)}
    </DropdownMenuItem>
  );
  return (
    <>
      {parentKind === "secret" && (<><DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.secret")}</DropdownMenuLabel>{SECRET_ELEMENTS.map(item)}<DropdownMenuSeparator /></>)}
      {parentKind === "contract" && (<><DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.contract")}</DropdownMenuLabel>{OBLIGATION_ELEMENTS.map(item)}<DropdownMenuSeparator /></>)}
      {parentKind === "state" && (<><DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.state")}</DropdownMenuLabel>{item("state")}<DropdownMenuSeparator /></>)}
      <DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.elements")}</DropdownMenuLabel>
      {SCENE_ELEMENTS.map(item)}
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.blocks")}</DropdownMenuLabel>
      {BLOCKS.map(item)}
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.canon")}</DropdownMenuLabel>
      {CANON_BLOCKS.map(item)}
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs">{t("scriptEditor.add.groups.directives")}</DropdownMenuLabel>
      {DIRECTIVES.map((command) => item(`@${command}`))}
      <DropdownMenuItem onSelect={() => onAdd("#")}>{t("scriptEditor.kinds.comment")}</DropdownMenuItem>
    </>
  );
}

function AddBlockMenu({ label, onAdd, wide, parentKind }: { label: string; onAdd: (kind: string) => void; wide?: boolean; parentKind: string | undefined }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" className={wide ? "h-10 w-full justify-center gap-2" : "h-9 gap-2"} variant="outline" size={wide ? "default" : "sm"}>
          <Plus className="h-4 w-4" />{label}<ChevronDown className="h-4 w-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="max-h-96 w-64 overflow-y-auto">
        <AddItems parentKind={parentKind} onAdd={onAdd} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
