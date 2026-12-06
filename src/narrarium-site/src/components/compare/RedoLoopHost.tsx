import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EditorialRunRequest, OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/editorial";
import { EditorialRunDialog } from "@/components/editorial/EditorialRunDialog";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import type { LastLoop, RedoTarget } from "@/editorial/redoLoop";
import { loadEditorialRoom, startEditorialRuns, type EditorialActionError, type EditorialRoom } from "@/editorial/runs";
import type { BookEntry } from "@/types/settings";

export interface RedoLoopHostProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  book: BookEntry;
  branch: string;
  language?: string;
  /** The entries of the Synopsis and the written chapters, as the launcher takes them. */
  entries: readonly OutlineChapterEntry[];
  chapters: readonly EditorialWrittenChapter[];
  /** What the loop is redone for (one run for each) and the loop that made the first of the drafts (its settings are what the dialog opens with). */
  targets: readonly RedoTarget[];
  last: LastLoop | null;
  /** The runs are written in the book and handed to the autopilot (or saved, when it refused): the panel says what is being redone. */
  onStarted: (info: { runIds: string[]; targets: readonly RedoTarget[] }) => void;
}

/**
 * «Redo the loop» of the drafts of the Synopsis: the launcher dialog in its redo mode, with the room of the book (its Provocateurs, Guardians, readers and auditors) read when it
 * opens. Starting writes one run for each target and asks the autopilot to carry them out one after the other; what the autopilot refuses leaves the runs saved, said as the launcher says it.
 */
export default function RedoLoopHost({ open, onOpenChange, book, branch, language, entries, chapters, targets, last, onStarted }: RedoLoopHostProps) {
  const { t } = useTranslation();
  const [room, setRoom] = useState<EditorialRoom | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!open || room) return;
    void loadEditorialRoom(book, branch, language).then((loaded) => { if (alive.current) setRoom(loaded); });
  }, [open, room, book, branch, language]);

  const errorText = (error: EditorialActionError): string => {
    switch (error.kind) {
      case "conflict":
        return t("editorialRuns.errors.conflict");
      case "working-copy":
        return t("editorialRuns.errors.workingCopy");
      case "cancelled":
        return t("editorialRuns.errors.cancelled");
      case "timeout":
        return t("editorialRuns.errors.timeout");
      case "refused":
        return t("editorialRuns.errors.refused", { detail: error.detail });
      default:
        return t("editorialRuns.errors.failed", { detail: error.detail });
    }
  };

  const onStartRedo = async (requests: EditorialRunRequest[], signal?: AbortSignal): Promise<{ problems?: string[]; error?: string; runIds?: string[] }> => {
    const result = await startEditorialRuns({ book, branch, requests, ...(signal ? { signal } : {}) });
    if (result.runIds.length) onStarted({ runIds: result.runIds, targets });
    if (result.problems.length) return result.runIds.length ? { error: result.problems.join(" "), runIds: result.runIds } : { problems: result.problems };
    if (result.error) return { error: result.error.kind === "refused" || result.error.kind === "failed" ? result.error.detail : errorText(result.error), ...(result.runIds.length ? { runIds: result.runIds } : {}) };
    return {};
  };

  if (!open || !room) return null;
  return (
    <EditorialRunDialog
      open={open}
      onOpenChange={onOpenChange}
      book={book}
      entries={entries}
      chapters={chapters}
      team={room.team}
      readers={room.readers}
      {...(language ? { language } : {})}
      {...(room.saga ? { saga: room.saga } : {})}
      auditors={room.auditors}
      redo={{ targets, last }}
      onStart={async () => ({ error: "" })}
      onStartRedo={onStartRedo}
    />
  );
}
