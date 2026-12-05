import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Copy, ListChecks, Loader2, Play, Plus, RefreshCcw, Save, Trash2, Undo2 } from "lucide-react";
import { editorialPreset, editorialTemplateFamily, type EditorialPresetId, type EditorialRunTemplate } from "narrarium-engine";
import "@/i18n/editorial";
import "@/i18n/editorialTemplates";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { TemplateEditor } from "@/components/editorial/templates/TemplateEditor";
import { TemplateEstimate } from "@/components/editorial/templates/TemplateEstimate";
import { FIELD_CLASS } from "@/components/editorial/formParts";
import { cn } from "@/lib/utils";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { removeAccountTemplate, upsertAccountTemplate } from "@/editorial/accountTemplates";
import type { EditorialFormContext } from "@/editorial/form";
import { editorialRunHref } from "@/editorial/links";
import { loadEditorialRoom, type EditorialRoom } from "@/editorial/runs";
import { allTemplates, draftOfTemplate, duplicateTemplate, newTemplateDraft, templateOfDraft, templateProblems, type TemplateDraft } from "@/editorial/runTemplates";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { useRegisterPageSave } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The draft as what it would save, to tell whether it changed. */
const fingerprint = (draft: TemplateDraft, context: EditorialFormContext) => JSON.stringify(templateOfDraft(draft, context));

/**
 * «Run presets» (Design): the recipes of editorial runs. The built-in ones (Complete, Light, Minimal) are read and duplicated; the author's own are created, edited, duplicated
 * and deleted, and kept in her account for every book. A preset is a run without its part of the book: the kinds of work it is for, the rounds, who takes part, the objective, the
 * limits. The editor shows the estimate of what a run started from it costs and every problem the engine finds, and «Start with this preset» opens the launcher of the Studio
 * already filled with it. The launcher and the autopilot's review use the presets from there.
 */
export function EditorialTemplatesPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const settings = useSettingsStore((store) => store.settings);
  const patchSettings = useSettingsStore((store) => store.patchSettings);
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const bookLanguage = structure?.language || "en";
  const uiLanguage = i18n.resolvedLanguage || i18n.language || "en";
  const [room, setRoom] = useState<EditorialRoom | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [saved, setSaved] = useState("");
  const [startKind, setStartKind] = useState<EditorialPresetId | "">("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const templates = useMemo(() => allTemplates(settings, uiLanguage), [settings, uiLanguage]);
  const builtin = templates.filter((template) => template.builtin);
  const own = templates.filter((template) => !template.builtin);
  const selected = templates.find((template) => template.id === selectedId) ?? null;
  const context = useMemo<EditorialFormContext | null>(() => (room ? { entries: [], chapters: [], team: room.team, readers: room.readers, auditors: room.auditors, language: bookLanguage, ...(room.saga ? { saga: room.saga } : {}) } : null), [room, bookLanguage]);

  async function loadRoom(): Promise<void> {
    if (!book) return;
    try {
      const loaded = await loadEditorialRoom(book, branch, bookLanguage);
      if (!alive.current) return;
      setRoom(loaded);
      setLoadError(loaded.problems.length ? loaded.problems.join("; ") : null);
    } catch (cause) {
      if (alive.current) setLoadError(cause instanceof LocalWorkingCopyMissingError ? t("editorialRuns.errors.workingCopy") : messageOf(cause));
    }
  }
  useEffect(() => { void loadRoom(); }, [book?.id, branch, bookLanguage, structure?.loadedBranch]); // eslint-disable-line react-hooks/exhaustive-deps

  const readOnly = Boolean(selected?.builtin);
  const dirty = Boolean(context && draft && !readOnly && fingerprint(draft, context) !== saved);
  const template = useMemo<EditorialRunTemplate | null>(() => (context && draft ? templateOfDraft(draft, context) : null), [context, draft]);
  const problems = useMemo(() => (template && !readOnly ? templateProblems(template) : []), [template, readOnly]);

  // The template as the estimate reads it: a built-in one is the engine's (shaped for each family of kinds), the author's is what the draft would save.
  const estimated = readOnly && selected ? selected : template;

  function show(next: TemplateDraft, context_: EditorialFormContext) {
    setDraft(next);
    setSaved(fingerprint(next, context_));
    setStartKind(next.kinds[0] ?? "");
  }

  function open(next: EditorialRunTemplate) {
    if (!context) return;
    setCreating(false);
    setSelectedId(next.id);
    show(draftOfTemplate(next, context), context);
  }

  // Nothing is chosen at first: the first built-in one is shown.
  useEffect(() => {
    if (!context || selectedId || creating || !templates.length) return;
    open(templates[0]);
  }, [context, templates.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // A preset the author deleted on another device while it was open is no more.
  useEffect(() => {
    if (!context || creating || !selectedId || selected) return;
    setDraft(null);
    setSelectedId("");
  }, [templates, selectedId, creating, selected, context]);

  function announce(message: string) {
    setStatus(message);
    toast({ title: message });
  }

  async function save(): Promise<boolean> {
    if (!context || !draft || readOnly || problems.length) return false;
    const stored = templateOfDraft(draft, context);
    patchSettings({ editorialTemplates: upsertAccountTemplate(settings.editorialTemplates, stored, new Date()) });
    const wasNew = creating;
    setCreating(false);
    setSelectedId(stored.id);
    setSaved(fingerprint(draft, context));
    announce(t(wasNew ? "editorialTemplates.messages.created" : "editorialTemplates.messages.saved"));
    return true;
  }
  useRegisterPageSave({ dirty, enabled: Boolean(context && draft && !readOnly && problems.length === 0), onSave: save });

  function discard() {
    if (!context) return;
    if (creating) {
      setCreating(false);
      setDraft(null);
      setSelectedId("");
    } else if (selected) show(draftOfTemplate(selected, context), context);
  }

  async function allowed(): Promise<boolean> {
    return resolveUnsavedChanges({ dirty, save, saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm"), onDiscard: discard });
  }

  async function choose(next: EditorialRunTemplate) {
    if (next.id === selectedId && !creating) return;
    if (!(await allowed())) return;
    open(next);
  }

  async function startNew() {
    if (!context || !(await allowed())) return;
    const next = newTemplateDraft(context);
    setCreating(true);
    setSelectedId("");
    show(next, context);
    setSaved("");
  }

  async function duplicate() {
    if (!context || !draft || !template) return;
    if (!(await allowed())) return;
    const source = selected ?? template;
    // A built-in preset is shaped for each family of kinds: the copy is what is shown, for the kinds of that family.
    const family = editorialTemplateFamily(draft.previewKind);
    const copy = source.builtin
      ? { ...templateOfDraft({ ...draft, kinds: source.kinds.filter((kind) => editorialTemplateFamily(kind) === family) }, context), name: t("editorialTemplates.copyName", { name: source.name }), id: duplicateTemplate(source, "").id }
      : duplicateTemplate(source, t("editorialTemplates.copyName", { name: source.name }));
    patchSettings({ editorialTemplates: upsertAccountTemplate(settings.editorialTemplates, copy, new Date()) });
    setCreating(false);
    setSelectedId(copy.id);
    const next = draftOfTemplate({ ...copy }, context, draft.previewKind);
    show(next, context);
    announce(t("editorialTemplates.messages.duplicated"));
  }

  function remove() {
    if (!selected || selected.builtin) return;
    patchSettings({ editorialTemplates: removeAccountTemplate(settings.editorialTemplates, selected.id, new Date()) });
    setConfirmDelete(false);
    setDraft(null);
    setSelectedId("");
    announce(t("editorialTemplates.messages.deleted"));
  }

  function previewKind(kind: EditorialPresetId) {
    if (!context || !draft) return;
    // A built-in preset reads differently for each family of kinds; the author's is the same fields for every kind.
    if (readOnly && selected) setDraft(draftOfTemplate(selected, context, kind));
    else setDraft({ ...draft, previewKind: kind, form: { ...draft.form, preset: kind } });
  }

  const startable = Boolean(selected && !creating && !dirty && startKind && selected.kinds.includes(startKind as EditorialPresetId));
  const start = () => {
    if (!selected || !startKind) return;
    navigate(editorialRunHref(book?.id ?? bookId ?? "", { preset: startKind, template: selected.id }));
  };

  const item = (entry: EditorialRunTemplate) => (
    <li key={entry.id}>
      <button
        type="button"
        data-template-item={entry.id}
        aria-current={entry.id === selectedId && !creating ? "true" : undefined}
        className={cn("flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", entry.id === selectedId && !creating ? "border-primary bg-primary/5" : "border-layer hover:bg-muted/40")}
        onClick={() => void choose(entry)}
      >
        <span className="break-words font-medium">{entry.name || t("editorialTemplates.editor.name")}</span>
        <span className="text-xs text-muted-foreground">{t("editorialTemplates.kindsCount", { count: entry.kinds.length })}</span>
      </button>
    </li>
  );

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book && !loading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  return (
    <div className="min-w-0 space-y-6">
      <BookPageHeader
        icon={<ListChecks className="h-5 w-5" />}
        eyebrow={t("editorialTemplates.eyebrow")}
        title={t("editorialTemplates.title")}
        description={t("editorialTemplates.description")}
        actions={<Button onClick={() => void startNew()} disabled={!context}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.new")}</Button>}
      />
      <p role="status" className="sr-only">{status}</p>

      {loadError && (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("editorialTemplates.loadFailed", { reason: loadError })}</span>
            <Button size="sm" variant="outline" onClick={() => void loadRoom()}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {!context ? (
        loadError ? null : <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("editorialTemplates.loading")}</div>
      ) : (
        <MasterDetailWorkspace
          asideLabel={t("editorialTemplates.list")}
          aside={(
            <div className="space-y-4">
              <section aria-labelledby="templates-builtin" className="space-y-2">
                <h2 id="templates-builtin" className="text-sm font-semibold">{t("editorialTemplates.builtinTitle")}</h2>
                <ul className="space-y-2">{builtin.map(item)}</ul>
              </section>
              <section aria-labelledby="templates-own" className="space-y-2">
                <h2 id="templates-own" className="text-sm font-semibold">{t("editorialTemplates.ownTitle")}</h2>
                {own.length === 0 && !creating ? <p className="text-sm text-muted-foreground">{t("editorialTemplates.ownEmpty")}</p> : null}
                <ul className="space-y-2">
                  {creating && <li><span data-template-item="new" aria-current="true" className="block rounded-lg border border-primary bg-primary/5 px-3 py-2 text-sm font-medium">{draft?.name.trim() || t("editorialTemplates.actions.new")}</span></li>}
                  {own.map(item)}
                </ul>
              </section>
            </div>
          )}
        >
          {draft && template ? (
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex min-w-0 items-center gap-2 break-words text-lg font-semibold">
                  {draft.name.trim() || t("editorialTemplates.editor.title")}
                  {readOnly && <span data-template-builtin-badge="" className="rounded-full border border-layer px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("editorialTemplates.builtinBadge")}</span>}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {!creating && <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => void duplicate()}><Copy className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.duplicate")}</Button>}
                  {!creating && !readOnly && <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.delete")}</Button>}
                </div>
              </div>

              {!creating && selected && (
                <div data-template-start="" className="flex flex-wrap items-end gap-2 rounded-lg border border-layer p-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="template-start-kind" className="text-sm font-medium">{t("editorialTemplates.actions.startFor")}</Label>
                    <select id="template-start-kind" value={startKind} className={cn(FIELD_CLASS, "sm:w-72")} onChange={(event) => setStartKind(event.target.value as EditorialPresetId)}>
                      {selected.kinds.map((kind) => <option key={kind} value={kind} disabled={editorialPreset(kind).scopes.every((scope) => scope === "saga") && !room?.saga}>{t(`editorialRuns.preset.${kind}.label`)}</option>)}
                    </select>
                  </div>
                  <Button type="button" className="h-11 sm:h-9" disabled={!startable} onClick={start}><Play className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.start")}</Button>
                </div>
              )}

              <TemplateEditor
                draft={draft}
                context={context}
                readOnly={readOnly}
                problems={problems}
                onChange={(next) => setDraft(next)}
                onPreviewKind={previewKind}
                estimate={estimated ? <TemplateEstimate template={estimated} kind={draft.previewKind} server={book?.autopilotHost === "server"} blocked={problems.length > 0} /> : null}
              />

              {problems.length > 0 && (
                <div role="alert" data-template-problems="" className="space-y-1 text-sm font-medium text-destructive">
                  <p>{t("editorialTemplates.problemsTitle")}</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {problems.map((problem, index) => (
                      <li key={`${problem.field}-${index}`}>{problem.source === "template" ? t(`editorialTemplates.problems.${problem.key}`, problem.values) : t(`editorialRuns.problems.${problem.key}`, typeof problem.values.kind === "string" ? { ...problem.values, kind: t(`editorialRuns.problems.kinds.${problem.values.kind}`, { defaultValue: problem.values.kind }) } : problem.values)}</li>
                    ))}
                  </ul>
                </div>
              )}

              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="h-11 sm:h-9" disabled={problems.length > 0 || (!creating && !dirty)} onClick={() => void save()}><Save className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.save")}</Button>
                  <Button type="button" variant="ghost" className="h-11 sm:h-9" disabled={!creating && !dirty} onClick={discard}><Undo2 className="mr-1.5 h-4 w-4" aria-hidden />{t("editorialTemplates.actions.discard")}</Button>
                </div>
              )}
            </div>
          ) : <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{t("editorialTemplates.select")}</div>}
        </MasterDetailWorkspace>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("editorialTemplates.deleteDialog.title", { name: selected?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("editorialTemplates.deleteDialog.description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={() => setConfirmDelete(false)}>{t("editorialTemplates.deleteDialog.cancel")}</Button>
            <Button type="button" variant="destructive" className="h-11 sm:h-9" data-template-confirm-delete="" onClick={remove}>{t("editorialTemplates.deleteDialog.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default EditorialTemplatesPage;
