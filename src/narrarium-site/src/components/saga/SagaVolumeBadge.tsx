import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Library } from "lucide-react";
import "@/i18n/saga";
import { badgeVariants } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";
import { sagaOfBook, sagaPageHref } from "@/saga/sagaCatalog";
import { browserSagaPorts } from "@/saga/sagaPorts";
import { volumeOrderOf } from "@/saga/sagaView";

/**
 * «Volume N of <saga>», a link to the saga's page, for a book the library says belongs to a saga. The place is read from the saga's `saga.md` and the
 * book's `book.md` on this device; until it is (or when they cannot be read here) it says only which saga. Nothing for a book in no saga.
 */
export function SagaVolumeBadge({ book }: { book: BookEntry }) {
  const { t } = useTranslation();
  const saga = useSettingsStore((state) => sagaOfBook(state.settings.books, book));
  const [order, setOrder] = useState<number | null>(null);

  useEffect(() => {
    setOrder(null);
    if (!saga) return;
    let alive = true;
    volumeOrderOf(browserSagaPorts(), saga, book)
      .then((value) => { if (alive) setOrder(value); })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [saga, book]);

  if (!saga) return null;
  return (
    <Link to={sagaPageHref(saga.id)} className={cn(badgeVariants({ variant: "outline" }), "gap-1 hover:bg-accent")}>
      <Library className="h-3 w-3" aria-hidden="true" />
      {order ? t("saga.dashboard.volumeOf", { order, saga: saga.name }) : t("saga.dashboard.inSaga", { saga: saga.name })}
    </Link>
  );
}
