import { useId } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, FolderOpen, GitBranch, HardDrive, Library, Plus, Trash2 } from "lucide-react";
import "@/i18n/project";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { addBookToProjectHref, projectPageHref, type LibraryProject } from "@/project/projectCatalog";
import { sagaPageHref } from "@/saga/sagaCatalog";
import { bookStorageMode } from "@/types/settings";

export interface ProjectShelfProps {
  projects: LibraryProject[];
  /** Removes the project from the library (the library's own dialog asks first; nothing is deleted). */
  onRemove: (project: LibraryProject) => void;
}

/**
 * The projects of the library that hold several books or a saga, each as one card that lists its saga and its books (open a book, add a book, open the
 * saga, open the project). A project of a single book is not here: it is shown as the book. Loaded by the library only when it has such a project.
 */
export function ProjectShelf({ projects, onRemove }: ProjectShelfProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold">{t("project.library.projects")}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((project) => <ProjectCard key={project.projectId} project={project} onRemove={onRemove} />)}
      </div>
    </section>
  );
}

function ProjectCard({ project, onRemove }: { project: LibraryProject; onRemove: (project: LibraryProject) => void }) {
  const { t } = useTranslation();
  const local = bookStorageMode(project.owner) === "local-only";
  return (
    <Card className="relative h-full border-layer">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2 pr-8">
          <CardTitle className="min-w-0 break-words text-base">
            <Link to={projectPageHref(project.projectId)} aria-label={t("project.library.open", { project: project.title })} className="underline-offset-4 hover:underline">{project.title}</Link>
          </CardTitle>
          <Badge variant="secondary" className="shrink-0 gap-1"><FolderOpen className="h-3 w-3" aria-hidden="true" />{t("project.kind")}</Badge>
        </div>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          {local ? <HardDrive className="h-3 w-3 shrink-0" aria-hidden="true" /> : <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />}
          <span className="min-w-0 truncate">{local ? t("project.page.deviceOnly") : `${project.owner.owner}/${project.owner.repo}`}</span>
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {project.sagas.length > 0 && (
          <ul aria-label={t("project.library.sagasOf", { project: project.title })} className="space-y-1 text-sm">
            {project.sagas.map((saga) => (
              <li key={saga.id}>
                <Link to={sagaPageHref(saga.id)} className="flex min-h-8 min-w-0 items-center gap-2 underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11">
                  <Library className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{t("project.library.saga", { saga: saga.name })}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {project.books.length > 0 ? (
          <ul aria-label={t("project.library.booksOf", { project: project.title })} className="space-y-1 text-sm">
            {project.books.map((book) => (
              <li key={book.id}>
                <Link to={`/app/books/${book.id}`} className="flex min-h-8 min-w-0 items-center gap-2 underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11">
                  <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{book.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted-foreground">{t("project.library.noBooks")}</p>}
        <Link to={addBookToProjectHref(project.projectId)} aria-label={t("project.library.addBookLabel", { project: project.title })} className="inline-flex min-h-8 items-center gap-1 text-sm font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("project.library.addBook")}
        </Link>
      </CardContent>
      <button
        type="button"
        onClick={() => onRemove(project)}
        className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-md bg-background/80 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        aria-label={t("books.removeAria", { name: project.title })}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Card>
  );
}
