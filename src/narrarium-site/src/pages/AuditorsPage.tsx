import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Info, Loader2, Plus, RefreshCcw, ShieldCheck } from "lucide-react";
import { isBookConflictError, type AuditorProfile } from "narrarium-engine";
import "@/i18n/auditors";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { confirmProfileSave } from "@/components/book/ProfileWarnings";
import { AuditorEditor } from "@/components/auditors/AuditorEditor";
import { AuditorList } from "@/components/auditors/AuditorList";
import { AuditorPreview } from "@/components/auditors/AuditorPreview";
import { ConfirmDialog, NewAuditorDialog } from "@/components/auditors/AuditorDialogs";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import {
  createAuditor,
  deleteAuditor,
  duplicateAuditor,
  hasBookOverride,
  loadAuditorCatalog,
  resetBookAuditor,
  saveAuditor,
  type AuditorCatalog,
} from "@/auditors/catalog";
import { formOf, profileOf, sameForm, validateForm, type AuditorForm } from "@/auditors/form";
import { auditorDisplayName, auditorOrigin } from "@/auditors/selection";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { useBooksStore } from "@/store/booksStore";
import { useRegisterPageSave } from "@/store/saveStore";

type DialogKind = "new" | "reset" | "delete" | null;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The Auditors of a book (§16 of the Editorial Quality Engine): the built-in ones — the Custodians among them —, the book's changes to them and the
 * author's own, and the book's evaluation style as the «Editorial evaluation». Each one can be read and changed field by field, turned off without being
 * deleted, reset to its default, duplicated as one of the author's own; a preview says which ones a run would call and why the others are left out. The
 * Devil's Advocate is not here: it is one of the Provocateurs of the editorial team.
 */
export function AuditorsPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));
  const language = structure?.language || "en";
  const [catalog, setCatalog] = useState<AuditorCatalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<AuditorForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [status, setStatus] = useState("");

  const selected = catalog?.auditors.find((profile) => profile.id === selectedId) ?? null;
  const names = useMemo(() => new Map((catalog?.auditors ?? []).map((profile) => [profile.id, auditorDisplayName(profile, language)])), [catalog, language]);
  const dirty = Boolean(selected && form && !sameForm(form, formOf(selected)));
  const editing = useRef(false);
  editing.current = dirty;

  async function load(keep?: string): Promise<AuditorCatalog | null> {
    if (!book) return null;
    try {
      const next = await loadAuditorCatalog(book, branch, language);
      const chosen = next.auditors.find((profile) => profile.id === keep) ?? next.auditors[0];
      setCatalog(next);
      setLoadError(null);
      setSelectedId(chosen?.id ?? "");
      setForm(chosen ? formOf(chosen) : null);
      setConflict(false);
      setSaveError(null);
      return next;
    } catch (cause) {
      setLoadError(cause instanceof LocalWorkingCopyMissingError ? t("auditors.errors.workingCopy") : messageOf(cause));
      return null;
    }
  }

  // The book changed elsewhere (the Copilot, a sync, another tab): read again, unless an auditor is being edited.
  useEffect(() => {
    if (!book || editing.current) return;
    void load(selectedId);
  }, [book?.id, branch, language, structure?.loadedBranch, generation]);

  function failed(cause: unknown, title: string) {
    if (isBookConflictError(cause)) setConflict(true);
    else setSaveError(cause instanceof LocalWorkingCopyMissingError ? t("auditors.errors.workingCopy") : t("auditors.errors.saveFailed", { reason: messageOf(cause) }));
    toast({ title, description: isBookConflictError(cause) ? t("auditors.errors.conflict") : messageOf(cause), variant: "destructive" });
  }

  function announce(message: string) {
    setStatus(message);
    toast({ title: message });
  }

  async function save(): Promise<boolean> {
    if (!book || !catalog || !selected || !form || Object.keys(validateForm(form)).length) return false;
    if (!confirmProfileSave(t, selected.warnings)) return false;
    setBusy(true);
    setSaveError(null);
    try {
      await saveAuditor({ book, branch, catalog, profile: profileOf(form, selected) });
      editing.current = false;
      await load(selected.id);
      announce(t("auditors.messages.saved"));
      void reload();
      return true;
    } catch (cause) {
      failed(cause, t("auditors.errors.title"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  useRegisterPageSave({ dirty, enabled: Boolean(book && selected), onSave: save });

  function discard() {
    if (selected) setForm(formOf(selected));
    setSaveError(null);
  }

  async function choose(profile: AuditorProfile) {
    if (profile.id === selectedId) return;
    const allowed = await resolveUnsavedChanges({ dirty, save, saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm"), onDiscard: discard });
    if (!allowed) return;
    setSelectedId(profile.id);
    setForm(formOf(profile));
    setConflict(false);
    setSaveError(null);
  }

  async function toggle(profile: AuditorProfile) {
    if (!book || !catalog || dirty) return;
    setBusy(true);
    try {
      await saveAuditor({ book, branch, catalog, profile: { ...profile, enabled: !profile.enabled }, message: `${profile.enabled ? "Turn off" : "Turn on"} auditor ${profile.name}` });
      await load(selectedId);
      announce(t(profile.enabled ? "auditors.messages.off" : "auditors.messages.on", { name: names.get(profile.id) ?? profile.name }));
      void reload();
    } catch (cause) {
      failed(cause, t("auditors.errors.title"));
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
      failed(cause, t("auditors.errors.title"));
    } finally {
      setBusy(false);
    }
  }

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book && !loading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const origin = selected ? auditorOrigin(selected) : null;
  const selectedName = selected ? names.get(selected.id) ?? selected.name : "";
  return (
    <div className="min-w-0 space-y-6" data-copilot-page="auditors" data-copilot-view={JSON.stringify(selectedId ? { selected: selectedId } : {})}>
      <BookPageHeader
        icon={<ShieldCheck className="h-5 w-5" />}
        eyebrow={t("auditors.eyebrow")}
        title={t("auditors.title")}
        description={t("auditors.description")}
        actions={<Button onClick={() => setDialog("new")} disabled={busy || !catalog}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.actions.new")}</Button>}
      />

      <Alert>
        <Info className="h-4 w-4" aria-hidden />
        <AlertDescription className="flex flex-wrap items-center gap-3">
          <p>{t("auditors.devilsAdvocate")}</p>
          <Button asChild size="sm" variant="outline"><Link to={`/app/books/${encodeURIComponent(book?.id ?? bookId ?? "")}/provocateurs`}>{t("auditors.openWildcards")}</Link></Button>
        </AlertDescription>
      </Alert>

      <p role="status" className="sr-only">{status}</p>

      {loadError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("auditors.loadFailed", { reason: loadError })}</span>
            <Button size="sm" variant="outline" onClick={() => void load(selectedId)}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.retry")}</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {catalog ? (
        <>
          <MasterDetailWorkspace asideLabel={t("auditors.list")} aside={
            <AuditorList auditors={catalog.auditors} selectedId={selectedId} names={names} busy={busy || dirty} onSelect={(profile) => void choose(profile)} onToggle={(profile) => void toggle(profile)} />
          }>
            {selected && form && origin ? (
              <AuditorEditor
                profile={selected}
                form={form}
                name={selectedName}
                origin={origin}
                bookId={book?.id ?? bookId ?? ""}
                dirty={dirty}
                busy={busy}
                conflict={conflict}
                error={saveError}
                canReset={hasBookOverride(catalog, selected)}
                onChange={(next) => { setForm(next); setSaveError(null); }}
                onSave={() => void save()}
                onDiscard={discard}
                onDuplicate={() => void act(() => duplicateAuditor({ book: book!, branch, catalog, profile: profileOf(form, selected), name: t("auditors.copyName", { name: selectedName }) }), t("auditors.messages.duplicated"))}
                onReset={() => setDialog("reset")}
                onDelete={() => setDialog("delete")}
                onReload={() => void load(selected.id)}
              />
            ) : <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{t("auditors.select")}</div>}
          </MasterDetailWorkspace>
          <AuditorPreview auditors={catalog.auditors} names={names} />
        </>
      ) : !loadError ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("auditors.loading")}</div>
      ) : null}

      <NewAuditorDialog
        open={dialog === "new"}
        busy={busy}
        onOpenChange={(open) => setDialog(open ? "new" : null)}
        onCreate={(name) => void act(() => createAuditor({ book: book!, branch, catalog: catalog!, name }), t("auditors.messages.created"))}
      />
      {selected ? (
        <>
          <ConfirmDialog
            open={dialog === "reset"}
            title={t("auditors.resetDialog.title", { name: selectedName })}
            description={t("auditors.resetDialog.description", { path: selected.evaluationStyle ? "auditors/editorial-evaluation.md" : `auditors/${selected.slug}.md` })}
            confirmLabel={t("auditors.resetDialog.confirm")}
            busy={busy}
            onOpenChange={(open) => setDialog(open ? "reset" : null)}
            onConfirm={() => void act(async () => { await resetBookAuditor({ book: book!, branch, catalog: catalog!, profile: selected }); return selected.id; }, t("auditors.messages.reset"))}
          />
          <ConfirmDialog
            open={dialog === "delete"}
            title={t("auditors.deleteDialog.title", { name: selectedName })}
            description={t("auditors.deleteDialog.description", { path: `auditors/${selected.slug}.md` })}
            confirmLabel={t("auditors.deleteDialog.confirm")}
            busy={busy}
            onOpenChange={(open) => setDialog(open ? "delete" : null)}
            onConfirm={() => void act(async () => { await deleteAuditor({ book: book!, branch, catalog: catalog!, profile: selected }); return ""; }, t("auditors.messages.deleted"))}
          />
        </>
      ) : null}
    </div>
  );
}

export default AuditorsPage;
