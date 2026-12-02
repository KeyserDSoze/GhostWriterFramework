import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Library, Trash2 } from "lucide-react";
import "@/i18n/saga";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BookEntry } from "@/types/settings";
import { sagaPageHref } from "@/saga/sagaCatalog";
import { browserSagaPorts } from "@/saga/sagaPorts";
import { sagaShelf, type SagaShelf as Shelf } from "@/saga/sagaView";

export interface SagaShelfProps {
  /** The sagas of the library. */
  sagas: BookEntry[];
  /** The whole library: the books the cards link to. */
  books: BookEntry[];
  /** Removes a saga from the list (the library's own dialog asks first; nothing is deleted). */
  onRemove: (saga: BookEntry) => void;
}

/**
 * The sagas of the library, each as a card that opens its page and lists its volumes in reading order (a link to each book this device has). Loaded by
 * the library only when it has a saga: a library without one is as it always was.
 */
export function SagaShelf({ sagas, books, onRemove }: SagaShelfProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold">{t("saga.library.sagas")}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {sagas.map((saga) => <SagaCard key={saga.id} saga={saga} books={books} onRemove={onRemove} />)}
      </div>
    </section>
  );
}

function SagaCard({ saga, books, onRemove }: { saga: BookEntry; books: BookEntry[]; onRemove: (saga: BookEntry) => void }) {
  const { t } = useTranslation();
  // `undefined` while it is read, `null` when this device cannot read it.
  const [shelf, setShelf] = useState<Shelf | null | undefined>(undefined);
  const members = books.filter((book) => book.sagaId === saga.id).map((book) => `${book.id}:${book.name}`).join("|");

  useEffect(() => {
    let alive = true;
    sagaShelf(browserSagaPorts(), saga)
      .then((value) => { if (alive) setShelf(value); })
      .catch(() => { if (alive) setShelf(null); });
    return () => {
      alive = false;
    };
    // The card follows the saga's entry and the books the library says are in it.
  }, [saga, members]);

  return (
    <Card className="relative h-full">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2 pr-8">
          <CardTitle className="min-w-0 break-words text-base">
            <Link to={sagaPageHref(saga.id)} className="underline-offset-4 hover:underline">{saga.name}</Link>
          </CardTitle>
          <Badge variant="secondary" className="shrink-0 gap-1"><Library className="h-3 w-3" aria-hidden="true" />{t("saga.kind")}</Badge>
        </div>
        {shelf?.description ? <CardDescription className="line-clamp-2 text-xs">{shelf.description}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        {shelf === undefined ? (
          <p className="text-xs text-muted-foreground">{t("saga.library.loading")}</p>
        ) : shelf === null ? (
          <p className="text-xs text-muted-foreground">{t("saga.library.unavailable")}</p>
        ) : shelf.volumes.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("saga.library.noVolumes")}</p>
        ) : (
          <ol aria-label={t("saga.library.volumes", { saga: saga.name })} className="space-y-1 text-sm">
            {shelf.volumes.map((volume) => (
              <li key={volume.ref} className="flex min-w-0 gap-2">
                <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground" aria-hidden="true">{volume.readingOrder}.</span>
                {volume.book ? (
                  <Link to={`/app/books/${volume.book.id}`} className="min-w-0 truncate underline-offset-4 hover:underline">{volume.title}</Link>
                ) : (
                  <span className="min-w-0 truncate">{volume.title}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
      <button
        type="button"
        onClick={() => onRemove(saga)}
        className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-md bg-background/80 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        aria-label={t("books.removeAria", { name: saga.name })}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Card>
  );
}
