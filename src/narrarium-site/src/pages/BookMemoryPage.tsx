import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BrainCircuit } from "lucide-react";
import "@/i18n/bookMemory";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { BookMemoryView } from "@/components/bookMemory/BookMemoryView";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useBooksStore } from "@/store/booksStore";

/**
 * The book memory: the machine-kept state of the facts of the book (premise, characters now, open threads, established facts, timeline, style rules, locked decisions), each
 * entry with its sources, which the author edits, pins, excludes and adds to; the budget of its updates, their log and the rebuild from scratch. The decision register (what was
 * proposed and decided) is its neighbour in the menu and links back to this page.
 */
export function BookMemoryPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book && !loading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  return (
    <div className="min-w-0 space-y-6">
      <BookPageHeader icon={<BrainCircuit className="h-5 w-5" />} title={t("bookMemory.title")} description={t("bookMemory.intro")} />
      {book && <BookMemoryView book={book} branch={branch} language={structure?.language} refreshKey={`${generation}|${structure?.loadedBranch ?? ""}`} registerHref={`/app/books/${encodeURIComponent(book.id)}/planning/memory`} />}
    </div>
  );
}
