import { useEffect, useId, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, CircleCheck, FolderOpen, GitBranch, HardDrive, Library, Loader2, TriangleAlert } from "lucide-react";
import "@/i18n/project";
import "@/i18n/saga";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { AddBookToProjectForm, AddSagaToProjectForm } from "@/components/project/ProjectAddForms";
import { useSettings } from "@/drive/useSettings";
import { useBookStructure } from "@/hooks/useBookStructure";
import { cn } from "@/lib/utils";
import { addBookToProject, addSagaToProject, browserProjectPorts, healLibrary, type LibraryHealing, type ProjectOutcome } from "@/project/projectActions";
import { entriesOfProject, projectOwnerEntry, projectTitleOf } from "@/project/projectCatalog";
import { sagaPageHref } from "@/saga/sagaCatalog";
import { useSettingsStore } from "@/store/settingsStore";
import { bookStorageMode } from "@/types/settings";

type Shown = { tone: "success" | "warning" | "error"; text: string; reload?: boolean };
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The page of a project (`/app/projects/:projectId`, where the id is the entry that owns the project's working copy): its sagas and its books, the books and
 * sagas that its `project.md` lists and the library does not (added on request), and where a book or a saga is added to it, in one commit. A project of
 * one book has no page of its own in the library: its book is opened as always.
 */
export function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useTranslation();
  const { save } = useSettings();
  const books = useSettingsStore((state) => state.settings.books);
  const entries = useMemo(() => (projectId ? entriesOfProject(books, projectId) : []), [books, projectId]);
  const owner = projectId ? projectOwnerEntry(entries, projectId) : undefined;
  const { structure, error, reload } = useBookStructure(owner?.id);
  const branch = structure?.loadedBranch;
  const ports = useMemo(() => (owner ? browserProjectPorts({ save, branches: branch ? { [owner.id]: branch } : {} }) : null), [owner, branch, save]);
  const [pending, setPending] = useState<LibraryHealing | null>(null);
  const [missingCopy, setMissingCopy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Shown | null>(null);
  const headingId = useId();

  // What the library says is read against `project.md`: a stale folder or uid is corrected, what is missing is listed (and added when the author says so).
  useEffect(() => {
    if (!ports || !owner) return;
    let alive = true;
    healLibrary(ports, owner, { addMissing: false })
      .then((healing) => {
        if (!alive) return;
        setPending(healing);
        setMissingCopy(false);
        setLoadError(null);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        if (cause instanceof Error && cause.name === "ProjectWorkingCopyMissingError") setMissingCopy(true);
        else setLoadError(reasonOf(cause));
      });
    return () => {
      alive = false;
    };
  }, [ports, owner, generation]);

  function say(outcome: ProjectOutcome, doneText: string): boolean {
    switch (outcome.status) {
      case "done":
        setMessage(outcome.warning ? { tone: "warning", text: t("project.page.result.libraryNotSaved", { reason: outcome.warning }) } : { tone: "success", text: doneText });
        return true;
      case "conflict":
        setMessage({ tone: "error", text: t("project.page.result.conflict"), reload: true });
        return false;
      case "refused":
        setMessage({ tone: "error", text: outcome.reason === "working-copy-missing" ? t("project.page.noWorkingCopy") : t("project.page.result.refused", { reason: outcome.detail ?? outcome.reason }) });
        return false;
      case "failed":
        setMessage({ tone: "error", text: t("project.page.result.failed", { reason: outcome.detail }) });
        return false;
    }
  }

  async function run(action: () => Promise<ProjectOutcome>, doneText: string): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    try {
      return say(await action(), doneText);
    } catch (cause) {
      setMessage({ tone: "error", text: t("project.page.result.failed", { reason: reasonOf(cause) }) });
      return false;
    } finally {
      setBusy(false);
      setGeneration((value) => value + 1);
    }
  }

  async function addMissing() {
    if (!ports || !owner) return;
    setBusy(true);
    try {
      const healing = await healLibrary(ports, owner, { addMissing: true });
      setMessage({ tone: "success", text: t("project.page.missing.added", { count: healing.added.length }) });
    } catch (cause) {
      setMessage({ tone: "error", text: t("project.page.result.failed", { reason: reasonOf(cause) }) });
    } finally {
      setBusy(false);
      setGeneration((value) => value + 1);
    }
  }

  if (!projectId || !owner) return <Alert variant="destructive"><AlertDescription>{t("project.page.notFound")}</AlertDescription></Alert>;

  const sagas = entries.filter((entry) => entry.kind === "saga");
  const projectBooks = entries.filter((entry) => entry.kind !== "saga");
  const title = projectTitleOf(entries);
  const tone = message?.tone ?? "success";
  const Icon = tone === "success" ? CircleCheck : TriangleAlert;
  const missingCount = pending?.missing.length ?? 0;

  return (
    <div className="space-y-6">
      <BookPageHeader
        icon={<FolderOpen className="h-5 w-5" />}
        eyebrow={t("project.page.eyebrow")}
        title={title}
        description={t("project.page.description")}
        badges={<>
          <Badge variant="outline">{t("project.page.books", { count: projectBooks.length })}</Badge>
          <Badge variant="outline">{t("project.page.sagas", { count: sagas.length })}</Badge>
          {bookStorageMode(owner) === "local-only"
            ? <Badge variant="secondary" className="gap-1"><HardDrive className="h-3 w-3" aria-hidden="true" />{t("project.page.deviceOnly")}</Badge>
            : <Badge variant="secondary" className="gap-1"><GitBranch className="h-3 w-3" aria-hidden="true" />{`${owner.owner}/${owner.repo}`}</Badge>}
        </>}
      />

      <div role="status" aria-live="polite" data-testid="project-status">
        {message && (
          <div className={cn("flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between", tone === "error" ? "border-destructive/50 text-destructive" : tone === "warning" ? "border-amber-500/50 bg-amber-500/5" : "bg-background")}>
            <p className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere]"><Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{message.text}</span></p>
            {message.reload && <Button size="sm" variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={() => { setMessage(null); setGeneration((value) => value + 1); }}>{t("project.page.result.reload")}</Button>}
          </div>
        )}
      </div>

      {missingCopy && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("project.page.noWorkingCopy")}</span>
            {error && <BookStructureErrorAlert error={error} reload={reload} />}
            {projectBooks[0] && <Link to={`/app/books/${projectBooks[0].id}`} className="font-medium underline underline-offset-4">{t("project.page.openBook", { book: projectBooks[0].name })}</Link>}
          </AlertDescription>
        </Alert>
      )}
      {loadError && <Alert variant="destructive"><AlertDescription>{t("project.page.loadFailed", { reason: loadError })}</AlertDescription></Alert>}
      {!missingCopy && !loadError && !pending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("project.page.loading")}</p>}

      {missingCount > 0 && (
        <section aria-labelledby={`${headingId}-missing`} className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
          <h2 id={`${headingId}-missing`} className="text-base font-semibold">{t("project.page.missing.title", { count: missingCount })}</h2>
          <ul className="list-disc pl-5 text-sm">{pending?.missing.map((item) => <li key={item.item.uid}>{item.item.title}</li>)}</ul>
          <Button size="sm" className="[@media(pointer:coarse)]:h-11" disabled={busy} onClick={() => void addMissing()}>{t("project.page.missing.add")}</Button>
        </section>
      )}
      {(pending?.orphans.length ?? 0) > 0 && (
        <p className="text-sm text-muted-foreground">{t("project.page.orphans", { count: pending?.orphans.length ?? 0, names: pending?.orphans.map((entry) => entry.name).join(", ") })}</p>
      )}

      <section aria-labelledby={`${headingId}-sagas`} className="space-y-2">
        <h2 id={`${headingId}-sagas`} className="text-lg font-semibold">{t("project.page.sagasTitle")}</h2>
        {sagas.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {sagas.map((saga) => (
              <li key={saga.id}>
                <Link to={sagaPageHref(saga.id)} className="flex min-h-11 items-center gap-2 rounded-lg border border-layer bg-card px-3 py-2 text-sm font-medium underline-offset-4 hover:underline">
                  <Library className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{saga.name}</span>
                  <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">{t("project.page.openSaga")}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t("project.page.noSagas")}</p>}
      </section>

      <section aria-labelledby={`${headingId}-books`} className="space-y-2">
        <h2 id={`${headingId}-books`} className="text-lg font-semibold">{t("project.page.booksTitle")}</h2>
        {projectBooks.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {projectBooks.map((book) => (
              <li key={book.id}>
                <Link to={`/app/books/${book.id}`} className="flex min-h-11 items-center gap-2 rounded-lg border border-layer bg-card px-3 py-2 text-sm font-medium underline-offset-4 hover:underline">
                  <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{book.name}</span>
                  {book.root && <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">{book.root.split("/").pop()}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t("project.page.noBooks")}</p>}
      </section>

      {ports && !missingCopy && (
        <div className="grid gap-4 lg:grid-cols-2">
          <AddBookToProjectForm
            sagas={sagas.filter((saga) => saga.bookUid).map((saga) => ({ uid: saga.bookUid as string, name: saga.name }))}
            busy={busy}
            onSubmit={(input) => run(() => addBookToProject(ports, owner, { title: input.title, ...(input.sagaUid ? { sagaUid: input.sagaUid } : {}) }), t("project.page.result.bookAdded", { book: input.title }))}
          />
          <AddSagaToProjectForm busy={busy} onSubmit={(sagaTitle) => run(() => addSagaToProject(ports, owner, { title: sagaTitle }), t("project.page.result.sagaAdded", { saga: sagaTitle }))} />
        </div>
      )}
    </div>
  );
}

export default ProjectPage;
