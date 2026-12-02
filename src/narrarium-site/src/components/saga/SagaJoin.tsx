import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Info, Loader2 } from "lucide-react";
import "@/i18n/saga";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useSettings } from "@/drive/useSettings";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { sagaOutcomeMessage } from "@/saga/sagaMessages";

/** Where the link of a new book to its saga is: not asked yet, under way, done, or stopped (with why). */
export interface SagaJoinState {
  phase: "idle" | "joining" | "joined" | "failed";
  /** The title of the new book. */
  book?: string;
  bookId?: string;
  order?: number;
  reason?: string;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * A new book created for a saga (the page that adds a book, with `?saga=<id>`): once the book is created, `join` adds it to the saga with
 * `addExistingBookToSaga` (a book created on GitHub is first brought to this device with `github`: its token and its branch). It says whether it did.
 */
export function useSagaJoin(sagaId: string | null) {
  const { t } = useTranslation();
  const { save } = useSettings();
  const saga = useSettingsStore((state) => (sagaId ? state.settings.books.find((entry) => entry.id === sagaId && isSagaEntry(entry)) : undefined));
  const [state, setState] = useState<SagaJoinState>({ phase: "idle" });

  const join = useCallback(async (book: BookEntry, github?: { token: string; branch: string }): Promise<boolean> => {
    if (!saga) return false;
    setState({ phase: "joining", book: book.name, bookId: book.id });
    try {
      const { SagaWorkingCopyMissingError, addExistingBookToSaga, bringWorkingCopy, browserSagaPorts, openSagaProject } = await import("@/saga/sagaActions");
      if (github) await bringWorkingCopy(book, github);
      const ports = browserSagaPorts({ save });
      const project = await openSagaProject(ports, saga).catch((cause: unknown) => {
        if (cause instanceof SagaWorkingCopyMissingError) return null;
        throw cause;
      });
      if (!project) {
        setState({ phase: "failed", book: book.name, bookId: book.id, reason: t("saga.join.sagaNotHere") });
        return false;
      }
      const outcome = await addExistingBookToSaga(ports, project, book);
      if (outcome.status === "done") {
        setState({ phase: "joined", book: outcome.title, bookId: book.id, ...(outcome.order !== undefined ? { order: outcome.order } : {}) });
        return true;
      }
      setState({ phase: "failed", book: outcome.title, bookId: book.id, reason: sagaOutcomeMessage(t, "add", outcome).text });
    } catch (cause) {
      setState({ phase: "failed", book: book.name, bookId: book.id, reason: reasonOf(cause) });
    }
    return false;
  }, [saga, save, t]);

  return { requested: Boolean(sagaId), saga, state, join };
}

/** Before the creation: the saga the new book will join, or that the saga asked for is not in the library on this device. */
export function SagaJoinNotice({ requested, saga }: { requested: boolean; saga?: BookEntry }) {
  const { t } = useTranslation();
  if (!requested) return null;
  return (
    <Alert>
      <Info className="h-4 w-4" />
      <AlertDescription>{saga ? t("saga.join.notice", { saga: saga.name }) : t("saga.join.missing")}</AlertDescription>
    </Alert>
  );
}

/** After the creation: the link under way, done, or not done (with what to open to finish it). Nothing for a book created on its own. */
export function SagaJoinStatus({ saga, state }: { saga?: BookEntry; state: SagaJoinState }) {
  const { t } = useTranslation();
  if (!saga) return null;
  return (
    <div role="status" aria-live="polite">
      {state.phase === "joining" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("saga.join.joining", { saga: saga.name })}</p>
      )}
      {state.phase === "joined" && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
          <span>{t("saga.join.joined", { book: state.book ?? "", order: state.order ?? "", saga: saga.name })}</span>
          <Link to={sagaPageHref(saga.id)} className="font-medium underline underline-offset-4">{t("saga.join.openSaga")}</Link>
        </p>
      )}
      {state.phase === "failed" && (
        <div className="space-y-2 rounded-lg border border-destructive/50 p-3 text-sm text-destructive">
          <p className="[overflow-wrap:anywhere]">{t("saga.join.failed", { book: state.book ?? "", saga: saga.name, reason: state.reason ?? "" })}</p>
          <p className="flex flex-wrap gap-3">
            <Link to={sagaPageHref(saga.id)} className="font-medium underline underline-offset-4">{t("saga.join.openSaga")}</Link>
            {state.bookId && <Link to={`/app/books/${state.bookId}`} className="font-medium underline underline-offset-4">{t("saga.join.openBook")}</Link>}
          </p>
        </div>
      )}
    </div>
  );
}
