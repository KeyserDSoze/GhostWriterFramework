import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderInput, Loader2 } from "lucide-react";
import type { LegacyDraftMove } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { LegacyDraftsChangedError, legacyDraftsOf, moveLegacyDrafts } from "@/narrarium/legacyDrafts";
import { RepositoryError } from "@/repository/repositoryError";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

/** How many moves the list shows. */
const LISTED = 12;

/**
 * Above the chapters of a book: the drafts an older layout kept inside the chapter folders, which nothing reads any more, how many they are and where
 * each goes, and «Move them», which moves them all to `drafts/<chapter>/` in one commit (`moveLegacyDrafts`). Nothing is there when the book has none.
 */
export function LegacyDraftsNotice({ book, token, branch, structure, onMoved }: {
  book: BookEntry;
  token: string;
  branch: string;
  structure: Pick<BookStructure, "searchableFiles">;
  /** Called once the drafts are moved: the page reads the book again. */
  onMoved: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const moves = useMemo(() => legacyDraftsOf(structure), [structure]);
  const [phase, setPhase] = useState<{ kind: "idle" | "moving" | "changed" } | { kind: "failed"; text: string }>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  // The plan that was carried out: until the page reads the book again, it is not offered a second time.
  const [movedPlan, setMovedPlan] = useState<readonly LegacyDraftMove[] | null>(null);
  const renamed = moves.filter((move) => move.renamed).length;
  const moving = phase.kind === "moving";

  const move = async () => {
    setPhase({ kind: "moving" });
    setNotice("");
    try {
      const { moved } = await moveLegacyDrafts({ token, book, branch, moves });
      setPhase({ kind: "idle" });
      setMovedPlan(moves);
      setNotice(t("bookPage.legacyDrafts.done", { count: moved.length }));
      onMoved();
    } catch (error) {
      if (error instanceof LegacyDraftsChangedError || (error instanceof RepositoryError && error.kind === "conflict")) setPhase({ kind: "changed" });
      else setPhase({ kind: "failed", text: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <>
      {moves.length > 0 && movedPlan !== moves && (
        <section aria-labelledby={titleId} data-legacy-drafts className="mb-3 flex min-w-0 flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <h3 id={titleId} className="flex items-center gap-2 text-sm font-semibold"><FolderInput className="h-4 w-4 shrink-0" aria-hidden="true" />{t("bookPage.legacyDrafts.title")}</h3>
          <p className="max-w-3xl text-sm">{t("bookPage.legacyDrafts.text", { count: moves.length })}</p>
          {renamed > 0 && <p className="max-w-3xl text-sm text-muted-foreground">{t("bookPage.legacyDrafts.renamed", { count: renamed })}</p>}
          <details className="min-w-0 text-xs">
            <summary className="inline-flex min-h-9 cursor-pointer items-center font-medium [@media(pointer:coarse)]:min-h-11">{t("bookPage.legacyDrafts.list")}</summary>
            <ul className="mt-1 flex min-w-0 flex-col gap-1">
              {moves.slice(0, LISTED).map((entry) => (
                <li key={entry.from} className="min-w-0 break-all">
                  <code>{entry.from}</code> → <code>{entry.to}</code>
                </li>
              ))}
            </ul>
            {moves.length > LISTED && <p className="mt-1 text-muted-foreground">{t("bookPage.legacyDrafts.more", { count: moves.length - LISTED })}</p>}
          </details>
          <Button type="button" size="sm" variant="outline" className="self-start" disabled={moving} onClick={() => void move()}>
            {moving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {moving ? t("bookPage.legacyDrafts.moving") : t("bookPage.legacyDrafts.move", { count: moves.length })}
          </Button>
          {phase.kind === "changed" && <p role="alert" className="text-sm text-destructive">{t("bookPage.legacyDrafts.changed")}</p>}
          {phase.kind === "failed" && <p role="alert" className="break-words text-sm text-destructive">{t("bookPage.legacyDrafts.failed", { error: phase.text })}</p>}
        </section>
      )}
      <p role="status" className={notice ? "mb-3 text-sm font-medium" : "sr-only"}>{notice}</p>
    </>
  );
}
