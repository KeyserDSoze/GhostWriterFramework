import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, Loader2, RotateCcw, Save, X } from "lucide-react";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WRAP, useSandboxErrorText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { editableFiles, readAlternativeFile, saveAlternativeFile } from "@/sandbox/files";
import { sandboxActionError } from "@/sandbox/store";
import { cn } from "@/lib/utils";
import type { BookEntry } from "@/types/settings";

export interface SandboxEditorProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  /** The alternative is active: only then is anything written into it. */
  active: boolean;
  /** A file the author asked to edit from the list of the changes (`nonce`: a new request each time). */
  request: { path: string; nonce: number } | null;
  /** Changes when the alternative was read again: the list of its files is read again too. */
  refreshKey: string;
  /** Something was saved into the alternative. */
  onSaved: () => void;
}

interface Editing {
  path: string;
  /** The text as it was read, and its hash: what a save expects to find. */
  original: string;
  hash: string;
  text: string;
}

const FIELD_CLASS = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9";

/**
 * «Edit a file of the alternative»: any file of the book as the alternative sees it (never its own machinery), written back into the alternative only,
 * expecting the text it read. A file that changed meanwhile is never written over: the editor says so, keeps the author's text, and offers to reload it.
 */
export function SandboxEditor({ book, branch, sandboxId, active, request, refreshKey, onSaved }: SandboxEditorProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const [files, setFiles] = useState<string[] | null>(null);
  const [choice, setChoice] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const [focusText, setFocusText] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    editableFiles(book, branch, sandboxId, ui).then(
      (paths) => { if (current) setFiles(paths); },
      (error: unknown) => { if (current) { setFiles([]); setProblem(errorText(sandboxActionError(error))); } },
    );
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, branch, sandboxId, refreshKey]);

  useEffect(() => {
    if (!focusText) return;
    textRef.current?.focus();
    setFocusText(false);
  }, [focusText]);

  const open = useCallback(async (path: string) => {
    setReading(true);
    setProblem(null);
    setConflict(false);
    setSaved(null);
    try {
      const file = await readAlternativeFile(book, branch, sandboxId, path, ui);
      if (!alive.current) return;
      if (!file) {
        setEditing(null);
        setProblem(t("sandbox.editor.missing", { path }));
        return;
      }
      setEditing({ path, original: file.content, hash: file.hash, text: file.content });
      setFocusText(true);
    } catch (error) {
      if (alive.current) setProblem(errorText(sandboxActionError(error)));
    } finally {
      if (alive.current) setReading(false);
    }
  }, [book, branch, sandboxId, ui, t, errorText]);

  useEffect(() => {
    if (!request) return;
    setChoice(request.path);
    void open(request.path);
    // A new request each time the author asks for a file, even the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const save = async () => {
    if (!editing || saving) return;
    setSaving(true);
    setProblem(null);
    setSaved(null);
    try {
      await saveAlternativeFile(book, branch, sandboxId, editing.path, editing.text, editing.hash, ui);
      const file = await readAlternativeFile(book, branch, sandboxId, editing.path, ui);
      if (!alive.current) return;
      setEditing((now) => (now && file ? { ...now, original: file.content, hash: file.hash } : now));
      setConflict(false);
      setSaved(editing.path);
      onSaved();
    } catch (error) {
      if (!alive.current) return;
      const kind = sandboxActionError(error);
      if (kind.kind === "conflict") setConflict(true);
      else setProblem(errorText(kind));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  /** Reads the file again as the alternative has it now: the author's unsaved text gives way to it. */
  const reload = async () => {
    if (!editing) return;
    const path = editing.path;
    try {
      const file = await readAlternativeFile(book, branch, sandboxId, path, ui);
      if (!alive.current) return;
      setConflict(false);
      if (!file) {
        setEditing(null);
        setProblem(t("sandbox.editor.missing", { path }));
        return;
      }
      setEditing({ path, original: file.content, hash: file.hash, text: file.content });
      setFocusText(true);
    } catch (error) {
      if (alive.current) setProblem(errorText(sandboxActionError(error)));
    }
  };

  const textId = `${uid}-text`;
  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-editor="" className="space-y-3">
      <div className="space-y-1">
        <h4 id={`${uid}-title`} className="text-base font-semibold">{t("sandbox.editor.title")}</h4>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.editor.intro")}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Label htmlFor={`${uid}-file`} className="text-sm font-medium">{t("sandbox.editor.file")}</Label>
          <select id={`${uid}-file`} value={choice} disabled={files === null} className={FIELD_CLASS} onChange={(event) => setChoice(event.target.value)}>
            <option value="">{files === null ? t("sandbox.editor.loadingFiles") : t("sandbox.editor.choose")}</option>
            {(files ?? []).map((path) => <option key={path} value={path}>{path}</option>)}
          </select>
        </div>
        <Button type="button" size="sm" variant="outline" className={`${WRAP} sm:shrink-0`} disabled={!choice || reading} onClick={() => void open(choice)}>
          {reading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FolderOpen aria-hidden="true" />}{t("sandbox.editor.open")}
        </Button>
      </div>
      {reading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("sandbox.editor.loading")}</p>}
      {problem && <p className="break-words text-sm font-medium text-destructive">{problem}</p>}
      {editing && (
        <div className="space-y-2">
          <Label htmlFor={textId} className="block break-all text-sm font-medium">{t("sandbox.editor.content", { path: editing.path })}</Label>
          <Textarea
            ref={textRef}
            id={textId}
            rows={16}
            value={editing.text}
            spellCheck={false}
            readOnly={!active}
            className={cn("font-mono text-sm", !active && "bg-muted/40")}
            onChange={(event) => {
              const text = event.target.value;
              setSaved(null);
              setEditing((now) => (now ? { ...now, text } : now));
            }}
          />
          {conflict && (
            <Alert variant="destructive">
              <AlertDescription className="space-y-2">
                <p className="break-words">{t("sandbox.editor.conflict", { path: editing.path })}</p>
                <Button type="button" size="sm" variant="outline" className={`${WRAP} text-foreground`} onClick={() => void reload()}><RotateCcw aria-hidden="true" />{t("sandbox.editor.reload")}</Button>
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className={WRAP} disabled={!active || saving || editing.text === editing.original} onClick={() => void save()}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}{saving ? t("sandbox.editor.saving") : t("sandbox.editor.save")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => { setEditing(null); setConflict(false); setSaved(null); }}>
              <X aria-hidden="true" />{t("sandbox.editor.close")}
            </Button>
          </div>
        </div>
      )}
      <p role="status" className={saved ? "break-words text-sm font-medium" : "sr-only"}>{saved ? t("sandbox.editor.saved", { path: saved }) : ""}</p>
    </section>
  );
}

export default SandboxEditor;
