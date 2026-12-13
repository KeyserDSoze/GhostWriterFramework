import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Info, Loader2, Plus, RefreshCcw, Telescope } from "lucide-react";
import { effectiveResearchPolicy, isBookConflictError, researcherPath, type ResearcherProfile } from "narrarium-engine";
import "@/i18n/researchers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { NewResearcherDialog, ResearcherConfirmDialog } from "@/components/research/ResearcherDialogs";
import { ResearcherEditor } from "@/components/research/ResearcherEditor";
import { ResearcherList, researcherOrigin, type ResearcherOriginKind } from "@/components/research/ResearcherList";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { browserResearchHost } from "@/research/engine";
import { formOfResearcher, researcherOfForm, sameResearcherForm, validateResearcherForm, type ResearcherForm } from "@/research/researcherForm";
import {
  createResearcher,
  deleteResearcher,
  duplicateResearcher,
  hasResearcherOverride,
  loadResearcherCatalog,
  resetBookResearcher,
  sagaOfBook,
  saveResearcher,
  type ResearcherCatalog,
  type ResearcherLayer,
} from "@/research/researchers";
import { useBooksStore } from "@/store/booksStore";
import { useRegisterPageSave } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";

type DialogKind = "new" | "reset" | "delete" | null;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The Researchers of a book (§11 of the mandate), in the editorial team beside the Auditors: the built-in General researcher / Deep Research, the
 * specialised templates (off until turned on) and the author's own. Each can be read and changed field by field — mandate, modes, kinds of source,
 * providers, pages, the book's sources and secrets, depth, limits, prompts, AI Router task, authorisation —, turned on or off without being deleted,
 * reset to its default, duplicated as one of the author's own; the page says what each can use in this browser and why the rest cannot be used.
 */
export function ResearchersPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));
  const language = structure?.language || "en";
  const [catalog, setCatalog] = useState<ResearcherCatalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<ResearcherForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [status, setStatus] = useState("");
  // The layer the page changes (§11: built-in → account → saga → book): the book's by default.
  const [layer, setLayer] = useState<ResearcherLayer>("book");
  const saga = book ? sagaOfBook(book, settings) : null;

  const selected = catalog?.researchers.find((profile) => profile.id === selectedId) ?? null;
  const dirty = Boolean(selected && form && !sameResearcherForm(form, formOfResearcher(selected)));
  const editing = useRef(false);
  editing.current = dirty;
  const changed = useMemo(() => new Set((catalog?.researchers ?? []).filter((profile) => catalog && hasResearcherOverride(catalog, profile)).map((profile) => profile.id)), [catalog]);
  const host = useMemo(() => browserResearchHost(settings), [settings]);
  const policy = useMemo(() => (selected && form ? effectiveResearchPolicy(researcherOfForm(form, selected), host) : null), [selected, form, host]);

  async function load(keep?: string): Promise<void> {
    if (!book) return;
    try {
      const next = await loadResearcherCatalog(book, branch, language, { layer: layer === "saga" && !saga ? "book" : layer, settings });
      const chosen = next.researchers.find((profile) => profile.id === keep) ?? next.researchers[0];
      setCatalog(next);
      setLoadError(null);
      setSelectedId(chosen?.id ?? "");
      setForm(chosen ? formOfResearcher(chosen) : null);
      setConflict(false);
      setSaveError(null);
    } catch (cause) {
      setLoadError(cause instanceof LocalWorkingCopyMissingError ? t("researchers.errors.workingCopy") : messageOf(cause));
    }
  }

  // The book changed elsewhere (the Copilot, a sync, another tab): read again, unless a researcher is being edited.
  useEffect(() => {
    if (!book || editing.current) return;
    void load(selectedId);
  }, [book?.id, branch, language, structure?.loadedBranch, generation, layer, settings.researchers]);

  function failed(cause: unknown) {
    if (isBookConflictError(cause)) setConflict(true);
    else setSaveError(cause instanceof LocalWorkingCopyMissingError ? t("researchers.errors.workingCopy") : t("researchers.errors.saveFailed", { reason: messageOf(cause) }));
    toast({ title: t("researchers.errors.title"), description: isBookConflictError(cause) ? t("researchers.errors.conflict") : messageOf(cause), variant: "destructive" });
  }

  function announce(message: string) {
    setStatus(message);
    toast({ title: message });
  }

  async function save(): Promise<boolean> {
    if (!book || !catalog || !selected || !form || Object.keys(validateResearcherForm(form)).length) return false;
    setBusy(true);
    setSaveError(null);
    try {
      await saveResearcher({ book, branch, catalog, profile: researcherOfForm(form, selected) });
      editing.current = false;
      await load(selected.id);
      announce(t("researchers.messages.saved"));
      void reload();
      return true;
    } catch (cause) {
      failed(cause);
      return false;
    } finally {
      setBusy(false);
    }
  }

  useRegisterPageSave({ dirty, enabled: Boolean(book && selected), onSave: save });

  function discard() {
    if (selected) setForm(formOfResearcher(selected));
    setSaveError(null);
  }

  async function choose(profile: ResearcherProfile) {
    if (profile.id === selectedId) return;
    const allowed = await resolveUnsavedChanges({ dirty, save, saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm"), onDiscard: discard });
    if (!allowed) return;
    setSelectedId(profile.id);
    setForm(formOfResearcher(profile));
    setConflict(false);
    setSaveError(null);
  }

  async function toggle(profile: ResearcherProfile) {
    if (!book || !catalog || dirty) return;
    setBusy(true);
    try {
      await saveResearcher({ book, branch, catalog, profile: { ...profile, enabled: !profile.enabled }, message: `${profile.enabled ? "Turn off" : "Turn on"} researcher ${profile.name}` });
      await load(selectedId);
      announce(t(profile.enabled ? "researchers.messages.off" : "researchers.messages.on", { name: profile.name }));
      void reload();
    } catch (cause) {
      failed(cause);
    } finally {
      setBusy(false);
    }
  }

  async function act(work: () => Promise<string | undefined>, message: string) {
    if (!book || !catalog) return;
    setBusy(true);
    try {
      const keep = await work();
      editing.current = false;
      await load(keep ?? selectedId);
      setDialog(null);
      announce(message);
      void reload();
    } catch (cause) {
      setDialog(null);
      failed(cause);
    } finally {
      setBusy(false);
    }
  }

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book && !loading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const originOf = (profile: ResearcherProfile): ResearcherOriginKind => {
    const path = researcherPath(profile.id);
    return researcherOrigin(profile, changed.has(profile.id), { layer: catalog?.layer ?? "book", fileHere: Boolean(path && catalog?.files[path]), below: catalog?.below ? catalog.below.some((entry) => entry.id === profile.id) : profile.builtin });
  };
  const origin = selected ? originOf(selected) : null;

  async function chooseLayer(next: ResearcherLayer) {
    if (next === layer) return;
    const allowed = await resolveUnsavedChanges({ dirty, save, saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm"), onDiscard: discard });
    if (!allowed) return;
    editing.current = false;
    setCatalog(null);
    setLayer(next);
  }
  const layers: Array<{ value: ResearcherLayer; label: string }> = [
    { value: "book", label: t("researchers.layer.book") },
    ...(saga ? [{ value: "saga" as const, label: t("researchers.layer.saga", { name: saga.name }) }] : []),
    { value: "account", label: t("researchers.layer.account") },
  ];
  const encodedBook = encodeURIComponent(book?.id ?? bookId ?? "");
  return (
    <div className="min-w-0 space-y-6" data-copilot-page="researchers" data-copilot-view={JSON.stringify(selectedId ? { selected: selectedId } : {})}>
      <BookPageHeader
        icon={<Telescope className="h-5 w-5" />}
        eyebrow={t("researchers.eyebrow")}
        title={t("researchers.title")}
        description={t("researchers.description")}
        actions={<Button onClick={() => setDialog("new")} disabled={busy || !catalog}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.actions.new")}</Button>}
      />

      <Alert>
        <Info className="h-4 w-4" aria-hidden />
        <AlertDescription className="flex flex-wrap items-center gap-3">
          <p>{t("researchers.archiveNote")}</p>
          <Button asChild size="sm" variant="outline"><Link to={`/app/books/${encodedBook}/research`}>{t("researchers.openArchive")}</Link></Button>
        </AlertDescription>
      </Alert>

      <p role="status" className="sr-only">{status}</p>

      <fieldset data-researcher-layers className="space-y-2 rounded-xl border border-field p-3">
        <legend className="px-1 text-sm font-medium">{t("researchers.layer.label")}</legend>
        <p className="text-xs text-muted-foreground">{t("researchers.layer.hint")}</p>
        <div role="radiogroup" aria-label={t("researchers.layer.label")} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {layers.map((entry) => (
            <label key={entry.value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-field px-3 text-sm sm:min-h-9">
              <input type="radio" name="researcher-layer" value={entry.value} checked={layer === entry.value} disabled={busy} onChange={() => void chooseLayer(entry.value)} className="h-4 w-4 accent-primary" />
              {entry.label}
            </label>
          ))}
        </div>
        {layer === "account" ? <p className="text-xs text-muted-foreground">{t("researchers.layer.accountNote")}</p> : layer === "saga" ? <p className="text-xs text-muted-foreground">{t("researchers.layer.sagaNote")}</p> : null}
      </fieldset>

      {loadError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("researchers.loadFailed", { reason: loadError })}</span>
            <Button size="sm" variant="outline" onClick={() => void load(selectedId)}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.retry")}</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {catalog ? (
        <MasterDetailWorkspace asideLabel={t("researchers.list")} aside={
          <ResearcherList researchers={catalog.researchers} selectedId={selectedId} changed={changed} busy={busy || dirty} originOf={originOf} onSelect={(profile) => void choose(profile)} onToggle={(profile) => void toggle(profile)} />
        }>
          {selected && form && origin && policy ? (
            <ResearcherEditor
              profile={selected}
              form={form}
              origin={origin}
              policy={policy}
              dirty={dirty}
              busy={busy}
              conflict={conflict}
              error={saveError}
              canReset={hasResearcherOverride(catalog, selected)}
              onChange={(next) => { setForm(next); setSaveError(null); }}
              onSave={() => void save()}
              onDiscard={discard}
              onDuplicate={() => void act(() => duplicateResearcher({ book: book!, branch, catalog, profile: researcherOfForm(form, selected), name: t("researchers.copyName", { name: selected.name }) }), t("researchers.messages.duplicated"))}
              onReset={() => setDialog("reset")}
              onDelete={() => setDialog("delete")}
              onReload={() => void load(selected.id)}
            />
          ) : <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{t("researchers.select")}</div>}
        </MasterDetailWorkspace>
      ) : !loadError ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("researchers.loading")}</div>
      ) : null}

      <NewResearcherDialog
        open={dialog === "new"}
        busy={busy}
        onOpenChange={(open) => setDialog(open ? "new" : null)}
        onCreate={(name) => void act(() => createResearcher({ book: book!, branch, catalog: catalog!, name }), t("researchers.messages.created"))}
      />
      {selected ? (
        <>
          <ResearcherConfirmDialog
            open={dialog === "reset"}
            title={t("researchers.resetDialog.title", { name: selected.name })}
            description={t("researchers.resetDialog.description", { path: `researchers/${selected.slug}.md` })}
            confirmLabel={t("researchers.resetDialog.confirm")}
            busy={busy}
            onOpenChange={(open) => setDialog(open ? "reset" : null)}
            onConfirm={() => void act(async () => { await resetBookResearcher({ book: book!, branch, catalog: catalog!, profile: selected }); return selected.id; }, t("researchers.messages.reset"))}
          />
          <ResearcherConfirmDialog
            open={dialog === "delete"}
            title={t("researchers.deleteDialog.title", { name: selected.name })}
            description={t("researchers.deleteDialog.description", { path: `researchers/${selected.slug}.md` })}
            confirmLabel={t("researchers.deleteDialog.confirm")}
            busy={busy}
            onOpenChange={(open) => setDialog(open ? "delete" : null)}
            onConfirm={() => void act(async () => { await deleteResearcher({ book: book!, branch, catalog: catalog!, profile: selected }); return ""; }, t("researchers.messages.deleted"))}
          />
        </>
      ) : null}
    </div>
  );
}

export default ResearchersPage;
