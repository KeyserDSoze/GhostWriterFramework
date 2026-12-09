import { useEffect, useState } from "react";
import type { PilotSummary } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * The pilot of a book as the engine says it (`summary.pilot`: the progress of the six stages, what to do next, the plan), the same on the browser and on the personal server. Light: nothing of the
 * engine is loaded for it, so the live panel and the hub read it freely.
 */
export function usePilot(bookId: string | undefined): PilotSummary | null {
  const control = useAutopilotControl(bookId);
  const snapshot = useBookAutopilotView(bookId).snapshot;
  // While a run goes on, the `state` events carry the pilot as the engine read it last. Once it stopped, what the download says of the saved state is newer than the last event (the event came
  // before the stage's last unit was counted), so it is the one that counts when it is of the same state.
  const downloaded = snapshot?.summary;
  const settled = !control.running && downloaded && snapshot?.state && downloaded.updatedAt === snapshot.state.updatedAt && downloaded.pilot;
  return (settled ? downloaded.pilot : null) ?? control.summary?.pilot ?? null;
}

/**
 * The same for the live page: when the engine has no summary of the pilot (a book with no plan and no selection yet, or one never started) and the book is kept in this browser, the progress of the
 * stages and the next action are read from the working copy through the engine's own functions, so that the page leads a first start the same way it leads every later one. `loading` is true until
 * the first answer; the summary the engine sends wins as soon as there is one.
 */
export function usePagePilot(bookId: string | undefined): { pilot: PilotSummary | null; loading: boolean } {
  const engine = usePilot(bookId);
  const view = useBookAutopilotView(bookId);
  const control = useAutopilotControl(bookId);
  const book = useSettingsStore((store) => store.settings.books.find((entry) => entry.id === bookId));
  const { branch, ready } = useWorkingBranch(bookId);
  const [local, setLocal] = useState<{ key: string; pilot: PilotSummary } | null>(null);
  const local_host = book?.autopilotHost !== "server";
  const state = view.snapshot?.state ?? null;
  const loaded = Boolean(view.snapshot || view.error);
  const key = `${bookId}:${branch}:${state?.updatedAt ?? "none"}:${state?.status ?? "idle"}:${control.running}`;
  const wanted = !engine && Boolean(book) && local_host && ready && loaded;
  useEffect(() => {
    if (!wanted || !book) return undefined;
    let cancelled = false;
    void Promise.all([import("@/autopilot/pilotLocal")]).then(([module]) => module.localPilotSummary(createBrowserBookStore(book, branch), { state, running: control.running, where: "browser" })).then((pilot) => {
      if (!cancelled) setLocal({ key, pilot });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  // The book entry is replaced whenever the settings reload: the answer is read again for another key, not for another object.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, key]);
  if (engine) return { pilot: engine, loading: false };
  return { pilot: local?.pilot ?? null, loading: wanted && local?.key !== key };
}
