import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Bot, BookOpen, Cloud, PlusCircle, Lock, Globe, HardDrive, Library, Trash2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { useSettingsStore } from "@/store/settingsStore";
import { useSettings } from "@/drive/useSettings";
import "@/i18n/saga";
import { NEW_SAGA_HREF, sagaOfBook } from "@/saga/sagaCatalog";
import { libraryItems, type LibraryProject } from "@/project/projectCatalog";

// The sagas' cards read their volumes from the working copies: they load only for a library that has a saga of the old layout. The projects' cards are a chunk
// of their own as well, loaded only for a library that has a project with several books or a saga.
const SagaShelf = lazy(() => import("@/components/saga/SagaShelf").then((module) => ({ default: module.SagaShelf })));
const ProjectShelf = lazy(() => import("@/components/project/ProjectShelf").then((module) => ({ default: module.ProjectShelf })));

/** What the removal dialog is about: one entry, or every entry of a project (the library forgets them; nothing is deleted from a repository). */
interface Removal {
  name: string;
  ids: string[];
  /** The names of every entry a project's removal applies to (absent for one book or one saga). */
  names?: string[];
}

export function BooksPage() {
  const { t } = useTranslation();
  const { settings, patchSettings } = useSettingsStore();
  const { save } = useSettings();
  const books = settings.books;
  const items = libraryItems(books);
  const sagas = items.flatMap((item) => (item.kind === "saga" ? [item.entry] : []));
  const projects = items.flatMap((item) => (item.kind === "project" ? [item.project] : []));
  const plainBooks = items.flatMap((item) => (item.kind === "book" ? [item.entry] : []));
  const hasShelf = sagas.length > 0 || projects.length > 0;

  const [toDelete, setToDelete] = useState<Removal | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete() {
    if (!toDelete) return;
    const previousBooks = settings.books;
    setDeleting(true);
    patchSettings({ books: previousBooks.filter((b) => !toDelete.ids.includes(b.id)) });
    try {
      await save();
      setToDelete(null);
    } catch {
      patchSettings({ books: previousBooks });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("books.title")}</h1>
          <p className="text-muted-foreground">
            {t("books.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to="/app/books/add">
              <PlusCircle className="mr-2 h-4 w-4" />
              {t("saga.library.newBook")}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={NEW_SAGA_HREF}>
              <Library className="mr-2 h-4 w-4" />
              {t("saga.library.newSaga")}
            </Link>
          </Button>
        </div>
      </div>

      {books.length === 0 ? (
        <EmptyState />
      ) : (
        <>
        {sagas.length > 0 && (
          <Suspense fallback={null}>
            <SagaShelf sagas={sagas} books={books} onRemove={(saga) => setToDelete({ name: saga.name, ids: [saga.id] })} />
          </Suspense>
        )}
        {projects.length > 0 && (
          <Suspense fallback={null}>
            <ProjectShelf projects={projects} onRemove={(project: LibraryProject) => setToDelete({ name: project.title, ids: [...project.sagas, ...project.books].map((entry) => entry.id), names: [...project.sagas, ...project.books].map((entry) => entry.name) })} />
          </Suspense>
        )}
        <div className="space-y-3">
        {hasShelf && plainBooks.length > 0 && <h2 className="text-lg font-semibold">{t("saga.library.books")}</h2>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plainBooks.map((book) => {
            const saga = sagaOfBook(books, book);
            return (
            <div key={book.id} className="relative group">
              <Link to={`/app/books/${book.id}`} className="no-underline block h-full">
                <Card className="h-full transition-shadow group-hover:shadow-md">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <CardTitle className="text-base line-clamp-1 pr-6">
                        {book.name}
                      </CardTitle>
                      <Badge
                        variant="outline"
                        className="ml-2 shrink-0"
                      >
                        {book.storageMode === "local-only" ? (
                          <HardDrive className="mr-1 h-3 w-3" />
                        ) : book.bookToken || book.tokenIndex !== null ? (
                          <Lock className="mr-1 h-3 w-3" />
                        ) : (
                          <Globe className="mr-1 h-3 w-3" />
                        )}
                        {book.storageMode === "local-only" ? (settings.ui.language === "it" ? "Locale" : "Local") : `${book.owner}/${book.repo}`}
                      </Badge>
                    </div>
                    <CardDescription className="text-xs">
                      {book.storageMode === "local-only" ? (settings.ui.language === "it" ? "Solo su questo dispositivo" : "This device only") : `${book.owner}/${book.repo}`}
                    </CardDescription>
                    {saga && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Library className="h-3 w-3 shrink-0" aria-hidden="true" />{t("saga.library.inSaga", { saga: saga.name })}</p>}
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">
                      {t("books.added")}{" "}
                      {new Date(book.addedAt).toLocaleDateString(undefined, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </p>
                  </CardContent>
                </Card>
              </Link>
              {/* Delete button – floats over the card, only visible on hover */}
              <button
                onClick={(e) => {
                  e.preventDefault();
                  setToDelete({ name: book.name, ids: [book.id] });
                }}
                className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-background/80 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive sm:hidden sm:group-hover:flex"
                aria-label={t("books.removeAria", { name: book.name })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            );
          })}
        </div>
        </div>
        </>
      )}

      {/* Confirmation dialog */}
      <Dialog open={!!toDelete} onOpenChange={(open) => { if (!open) setToDelete(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("books.removeBook")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {toDelete?.names ? t("books.removeProjectDescription", { name: toDelete.name, names: toDelete.names.join(", ") }) : t("books.removeBookDescription", { name: toDelete?.name })}
          </p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={deleting}>
                {t("common.cancel")}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? t("books.removing") : t("books.remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmptyState() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6 rounded-3xl border border-dashed p-5 sm:p-8">
      <div className="text-center"><BookOpen className="mx-auto h-12 w-12 text-primary" /><h2 className="mt-4 font-serif text-2xl font-semibold">{t("books.emptyTitle")}</h2><p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{t("books.emptyDescription")}</p></div>
      <div className="grid gap-3 md:grid-cols-2">
        <QuickStartCard icon={<HardDrive className="h-5 w-5" />} step={t("books.quickStart.step", { number: 1 })} title={t("books.quickStart.githubTitle")} text={t("books.quickStart.githubBody")} action={<Link to="/app/books/add" className="text-sm font-medium text-primary underline">{t("books.quickStart.githubAction")}</Link>} />
        <QuickStartCard icon={<Cloud className="h-5 w-5" />} step={t("books.quickStart.step", { number: 2 })} title={t("books.quickStart.patTitle")} text={t("books.quickStart.patBody")} action={<Link to="/app/account-sync" className="text-sm font-medium text-primary underline">{t("books.quickStart.patAction")}</Link>} />
        <QuickStartCard icon={<Bot className="h-5 w-5" />} step={t("books.quickStart.step", { number: 3 })} title={t("books.quickStart.aiTitle")} text={t("books.quickStart.aiBody")} action={<Link to="/app/settings/ai-integrations" className="text-sm font-medium text-primary underline">{t("books.quickStart.aiAction")}</Link>} />
        <QuickStartCard icon={<BookOpen className="h-5 w-5" />} step={t("books.quickStart.step", { number: 4 })} title={t("books.quickStart.bookTitle")} text={t("books.quickStart.bookBody")} action={<Link to="/app/books/add" className="text-sm font-medium text-primary underline">{t("books.addFirst")}</Link>} />
      </div>
      <div className="flex flex-wrap justify-center gap-2"><Button asChild><Link to="/app/books/add"><PlusCircle className="mr-2 h-4 w-4" />{t("books.addFirst")}</Link></Button><Button variant="outline" onClick={() => window.dispatchEvent(new Event("narrarium:open-onboarding"))}>{t("onboarding.open")}</Button></div>
    </div>
  );
}

function QuickStartCard({ icon, step, title, text, action }: { icon: React.ReactNode; step: string; title: string; text: string; action: React.ReactNode }) {
  return <div className="rounded-2xl border bg-card p-4"><div className="flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</div><div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{step}</p><p className="font-semibold">{title}</p></div></div><p className="mt-3 text-sm leading-6 text-muted-foreground">{text}</p><div className="mt-3">{action}</div></div>;
}
