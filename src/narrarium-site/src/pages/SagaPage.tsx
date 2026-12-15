import { useEffect, useId, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CircleCheck, GitBranch, HardDrive, Info, Library, Loader2, Pencil, RefreshCcw, TriangleAlert } from "lucide-react";
import { BookConflictError } from "narrarium-engine";
import "@/i18n/saga";
import "@/i18n/localFirst";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { SagaAddVolume } from "@/components/saga/SagaAddVolume";
import { SagaDetailsForm } from "@/components/saga/SagaDetailsForm";
import { SagaIssues } from "@/components/saga/SagaIssues";
import { SagaRemoveDialog } from "@/components/saga/SagaRemoveDialog";
import { SagaVolumeEditor } from "@/components/saga/SagaVolumeEditor";
import { SagaVolumeList } from "@/components/saga/SagaVolumeList";
import { useSettings } from "@/drive/useSettings";
import { addBookToProject, browserProjectPorts } from "@/project/projectActions";
import { projectPageHref } from "@/project/projectCatalog";
import { useBookStructure } from "@/hooks/useBookStructure";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";
import { bookStorageMode } from "@/types/settings";
import {
  addExistingBookToSaga,
  moveVolume,
  removeVolumeFromSaga,
  renameSaga,
  repairSagaIssue,
  updateVolume,
  writeSagaManifest,
  type SagaOutcome,
} from "@/saga/sagaActions";
import { isSagaEntry, sagaOfBook, sagaPageHref } from "@/saga/sagaCatalog";
import { sagaErrorMessage, sagaOutcomeMessage, type SagaActionKind, type SagaMessage } from "@/saga/sagaMessages";
import { browserSagaPorts } from "@/saga/sagaPorts";
import { SagaWorkingCopyMissingError, loadSagaView, type SagaProject, type SagaView, type SagaVolume } from "@/saga/sagaView";

type Action = (project: SagaProject) => Promise<SagaOutcome>;
type Shown = SagaMessage & { retry?: { kind: SagaActionKind; action: Action } };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The page of a saga (`/app/books/:bookId/saga`, where `bookId` is the saga's entry in the library): its title and description, its volumes in reading
 * order (each with its publication order, its place in story time, its status and its role; moved, edited and removed here), the books of the library
 * that can join it, a new book created in it, and where the saga, its books and the library disagree, with the repair of a half that is missing. The
 * three orders are said to be three different things. Nothing here deletes a book.
 */
export function SagaPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { save } = useSettings();
  const books = useSettingsStore((state) => state.settings.books);
  const entry = books.find((item) => item.id === bookId);
  const isSaga = isSagaEntry(entry);
  const { structure, error, reload } = useBookStructure(bookId);
  const branch = structure?.loadedBranch;
  const ports = useMemo(() => (bookId && isSaga ? browserSagaPorts({ save, branches: branch ? { [bookId]: branch } : {} }) : null), [bookId, isSaga, branch, save]);
  const projectPorts = useMemo(() => (bookId && isSaga ? browserProjectPorts({ save, branches: branch ? { [bookId]: branch } : {} }) : null), [bookId, isSaga, branch, save]);
  const [view, setView] = useState<SagaView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Shown | null>(null);
  const [editing, setEditing] = useState(false);
  const [editVolume, setEditVolume] = useState<SagaVolume | null>(null);
  const [removeVolume, setRemoveVolume] = useState<SagaVolume | null>(null);
  const headingId = useId();
  // What the view depends on in the library: the kind, the saga and the name of each entry.
  const libraryKey = books.map((item) => `${item.id}:${item.kind ?? ""}:${item.sagaId ?? ""}:${item.name}`).join("|");

  useEffect(() => {
    const current = useSettingsStore.getState().settings.books.find((item) => item.id === bookId);
    if (!ports || !current) return;
    let alive = true;
    loadSagaView(ports, current)
      .then((next) => {
        if (!alive) return;
        setView(next);
        setLoadError(null);
        setMissing(false);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        if (cause instanceof SagaWorkingCopyMissingError) setMissing(true);
        else setLoadError(reasonOf(cause));
      });
    return () => {
      alive = false;
    };
  }, [ports, bookId, generation, libraryKey]);

  async function run(kind: SagaActionKind, action: Action): Promise<boolean> {
    if (!view) return false;
    setBusy(true);
    setMessage(null);
    let done = false;
    try {
      const outcome = await action(view.project);
      const shown = sagaOutcomeMessage(t, kind, outcome);
      setMessage(shown.repair ? { ...shown, retry: { kind, action } } : shown);
      done = outcome.status === "done";
    } catch (cause) {
      setMessage(cause instanceof BookConflictError ? { tone: "error", text: t("saga.page.result.conflict"), reload: true } : sagaErrorMessage(t, cause));
    } finally {
      setBusy(false);
      setGeneration((value) => value + 1);
    }
    return done;
  }

  /** A new book in the saga's project, joined to the saga in the same commit. */
  async function createVolume(title: string): Promise<boolean> {
    if (!view?.project.manifest || !projectPorts || !entry) return false;
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await addBookToProject(projectPorts, entry, { title, sagaUid: view.project.manifest.uid });
      if (outcome.status === "done") setMessage({ tone: outcome.warning ? "warning" : "success", text: outcome.warning ? t("saga.page.result.addedHalfCatalog", { book: title, reason: outcome.warning }) : t("saga.page.result.bookCreated", { book: title }) });
      else if (outcome.status === "conflict") setMessage({ tone: "error", text: t("saga.page.result.conflict"), reload: true });
      else if (outcome.status === "failed") setMessage({ tone: "error", text: t("saga.page.result.failed", { reason: outcome.detail }) });
      else setMessage({ tone: "error", text: t("saga.page.result.failed", { reason: outcome.detail ?? outcome.reason }) });
      return outcome.status === "done";
    } catch (cause) {
      setMessage(sagaErrorMessage(t, cause));
      return false;
    } finally {
      setBusy(false);
      setGeneration((value) => value + 1);
    }
  }

  if (!bookId || !entry) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  if (!isSaga) {
    const saga = sagaOfBook(books, entry);
    return (
      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription className="flex flex-wrap items-center gap-3">
          <span>{t("saga.page.notSaga")}</span>
          {saga && <Link to={sagaPageHref(saga.id)} className="font-medium underline underline-offset-4">{t("saga.page.openItsSaga", { saga: saga.name })}</Link>}
        </AlertDescription>
      </Alert>
    );
  }

  if (!view) {
    if (error && (missing || !structure)) return <BookStructureErrorAlert error={error} reload={reload} />;
    if (loadError) {
      return (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("saga.page.loadFailed", { reason: loadError })}</span>
            <Button size="sm" variant="outline" onClick={() => { setLoadError(null); setGeneration((value) => value + 1); }}>{t("saga.page.retry")}</Button>
          </AlertDescription>
        </Alert>
      );
    }
    return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("saga.page.loading")}</p>;
  }

  const manifest = view.project.manifest;
  const title = manifest?.title ?? entry.name;
  const tone = message?.tone ?? "success";
  const Icon = tone === "success" ? CircleCheck : TriangleAlert;

  return (
    <div className="space-y-6">
      <BookPageHeader
        icon={<Library className="h-5 w-5" />}
        eyebrow={t("saga.page.eyebrow")}
        title={title}
        description={manifest?.description || t("saga.page.noDescription")}
        badges={<>
          <Badge variant="outline">{t("saga.page.count", { count: view.volumes.length })}</Badge>
          {bookStorageMode(entry) === "local-only"
            ? <Badge variant="secondary" className="gap-1"><HardDrive className="h-3 w-3" aria-hidden="true" />{t("localFirst.deviceOnly")}</Badge>
            : <Badge variant="secondary" className="gap-1"><GitBranch className="h-3 w-3" aria-hidden="true" />{`${entry.owner}/${entry.repo}`}</Badge>}
          {entry.root && (
            <Link to={projectPageHref(entry.projectId ?? entry.id)} className="inline-flex items-center text-xs font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("saga.page.openProject", { project: entry.projectTitle ?? entry.name })}</Link>
          )}
        </>}
        actions={manifest && !editing ? (
          <Button variant="outline" className="min-h-11 sm:min-h-10" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            {t("saga.page.edit")}
          </Button>
        ) : null}
      />

      {editing && manifest && (
        <SagaDetailsForm
          title={manifest.title}
          description={manifest.description}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={(input) => void run("rename", (project) => renameSaga(ports!, project, input)).then((done) => {
            if (!done) return;
            setEditing(false);
            reload();
          })}
        />
      )}

      <div role="status" aria-live="polite" data-testid="saga-status">
        {message && (
          <div className={cn("flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between", tone === "error" ? "border-destructive/50 text-destructive" : tone === "warning" ? "border-amber-500/50 bg-amber-500/5" : "bg-background")}>
            <p className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere]"><Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{message.text}</span></p>
            <div className="flex shrink-0 flex-wrap gap-2">
              {message.reload && (
                <Button size="sm" variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={() => { setMessage(null); setGeneration((value) => value + 1); }}>
                  <RefreshCcw aria-hidden="true" />
                  {t("saga.page.result.reload")}
                </Button>
              )}
              {message.retry && (
                <Button size="sm" className="[@media(pointer:coarse)]:h-11" disabled={busy} onClick={() => void run(message.retry!.kind, message.retry!.action)}>{t("saga.page.issues.repair")}</Button>
              )}
            </div>
          </div>
        )}
      </div>

      {!manifest && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("saga.page.noManifest")}</span>
            <Button size="sm" disabled={busy} onClick={() => void run("manifest", (project) => writeSagaManifest(project))}>{t("saga.page.createManifest")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {view.project.problems.length > 0 && (
        <Alert variant="destructive">
          <TriangleAlert className="h-4 w-4" />
          <AlertDescription className="[overflow-wrap:anywhere]">{t("saga.page.manifestProblems", { problems: view.project.problems.join("; ") })}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby={`${headingId}-orders`} className="rounded-xl border bg-muted/30 p-4 text-sm">
        <h2 id={`${headingId}-orders`} className="font-semibold">{t("saga.page.orders.title")}</h2>
        <p className="mt-1 leading-6 text-muted-foreground">{t("saga.page.orders.body")}</p>
      </section>

      <SagaIssues
        issues={view.issues}
        busy={busy}
        onRepair={(issue, repair) => void run(repair === "unlink" || repair === "clear-catalog" ? "repair-remove" : "repair-add", (project) => repairSagaIssue(ports!, project, issue, repair))}
      />

      {manifest && (
        <section aria-labelledby={`${headingId}-volumes`} className="space-y-3">
          <h2 id={`${headingId}-volumes`} className="text-lg font-semibold">{t("saga.page.volumes.title")}</h2>
          <SagaVolumeList
            volumes={view.volumes}
            busy={busy}
            onMove={(volume, direction) => void run("move", (project) => moveVolume(project, volume.entry.ref, direction))}
            onEdit={setEditVolume}
            onRemove={setRemoveVolume}
          />
        </section>
      )}

      {manifest && (
        <SagaAddVolume
          inProject={Boolean(entry.root)}
          candidates={view.candidates}
          busy={busy}
          onAdd={(book) => void run("add", (project) => addExistingBookToSaga(ports!, project, book))}
          onCreate={(title) => createVolume(title)}
        />
      )}

      <SagaVolumeEditor
        volume={editVolume}
        busy={busy}
        onOpenChange={(open) => { if (!open) setEditVolume(null); }}
        onSave={(patch) => {
          const volume = editVolume;
          setEditVolume(null);
          if (volume) void run("update", (project) => updateVolume(project, volume.entry.ref, patch));
        }}
      />
      <SagaRemoveDialog
        volume={removeVolume}
        busy={busy}
        onOpenChange={(open) => { if (!open) setRemoveVolume(null); }}
        onConfirm={() => {
          const volume = removeVolume;
          setRemoveVolume(null);
          if (volume) void run("remove", (project) => removeVolumeFromSaga(ports!, project, { ref: volume.entry.ref, book: volume.book, title: volume.entry.title }));
        }}
      />
    </div>
  );
}

export default SagaPage;
