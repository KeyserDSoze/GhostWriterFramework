import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import type { AutopilotStatus } from "narrarium-engine";
import "@/i18n/progressDots";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { useProgressDots } from "@/autopilot/useProgressDots";
import { useProgressUnits } from "@/autopilot/useProgressUnits";
import { Card } from "@/components/autopilot/Card";
import { DotsBoard } from "@/components/autopilot/progress/ProgressDots";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import type { BookEntry } from "@/types/settings";

/**
 * The dots of the page of the autopilot: where the book is in its plan, its scripting and its writing, one tab for each, the one the autopilot is on open. The chapters and the scenes of the
 * Scripting and of the Writing come from the book's ledgers, read from the working copy of this device while the page is open (and again, not more than every few seconds, when the autopilot moves).
 */
export function ProgressPanel({ book, status, slugs, bare = false }: { book: BookEntry; status: AutopilotStatus | undefined; slugs: ReadonlyMap<number, string>; /** Only the dots, with no card around them: the pilot's panel holds them in a disclosure. */ bare?: boolean }) {
  const { t } = useTranslation();
  const { branch, ready } = useWorkingBranch(book.id);
  // A saved change of the state of the autopilot is a reason to read the ledgers again: a run that approves a chapter consolidates it.
  const version = useBookAutopilotView(book.id).snapshot?.state?.version ?? 0;
  const local = book.autopilotHost !== "server";
  const { units, reading } = useProgressUnits(book, branch, ready && local, version);
  const dots = useProgressDots(book.id, { ...(status ? { status } : {}), units, chapters: units?.chapters });
  const slugOf = useCallback((number: number) => slugs.get(number), [slugs]);
  const content = useMemo(() => (dots ? <DotsBoard bookId={book.id} dots={dots} slugOf={slugOf} reading={reading && !units} /> : null), [dots, book.id, slugOf, reading, units]);
  if (!content) return null;
  if (bare) return content;
  return <Card title={t("progressDots.title")} icon={<ListChecks className="h-4 w-4 text-primary" />}>{content}</Card>;
}
