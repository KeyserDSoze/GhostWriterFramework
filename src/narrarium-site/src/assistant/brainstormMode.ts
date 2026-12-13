import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import i18n from "i18next";
import { parseAppRoute } from "@/assistant/context";
import { useAssistantStore } from "@/assistant/store";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * The mode of the Copilot follows the page: on the Planning pages (the scopes whose mode is Brainstorm) the Copilot is «Copilot · Brainstorm», unless the author
 * chose the plain Copilot with the toggle for that book (the choice is remembered per book, also after a reload); anywhere else it is the Copilot. `store.brainstorming` is the
 * result, kept by this hook (mounted with the launcher of the shell, which is always there), never set by a page.
 */

/** The book a route is Brainstorm for (every view of the Planning page: the scopes of `defs/planning.ts`, kept out of the shell on purpose; the scope tests pin the mode of each), or `null` when the Copilot is the plain Copilot there. */
export function brainstormBookOf(route: ReturnType<typeof parseAppRoute>): string | null {
  return route.kind === "book-outline" ? route.bookId : null;
}

export function useBrainstormModeSync(): void {
  const { pathname } = useLocation();
  const bookId = useMemo(() => brainstormBookOf(parseAppRoute(pathname)), [pathname]);
  const device = useSettingsStore((state) => (bookId ? state.settings.books.find((entry) => entry.id === bookId) : undefined));
  const name = useBooksStore((state) => (bookId ? state.structures[bookId]?.title : undefined)) ?? device?.name ?? "";
  const mode = useAssistantStore((state) => state.planningMode);
  const onDevice = Boolean(device);
  const enteredBook = useRef<string | null>(null);
  useEffect(() => {
    const store = useAssistantStore.getState();
    if (!bookId || !onDevice) {
      enteredBook.current = null;
      if (store.planningMode !== "brainstorm") store.setPlanningMode("brainstorm");
      if (store.brainstorming) store.stopBrainstorming();
      return;
    }
    if (enteredBook.current !== bookId) {
      // Entering the Planning of a book brings back the choice the author made there; the change of `planningMode` runs this effect again.
      enteredBook.current = bookId;
      const remembered = store.planningModeOf(bookId);
      if (remembered !== store.planningMode) {
        store.setPlanningMode(remembered);
        return;
      }
    }
    if (mode === "copilot") {
      if (store.brainstorming) store.stopBrainstorming();
      return;
    }
    let live = true;
    // Its texts come with it: the first time the mode is entered they are loaded, then the mode starts.
    void import("@/i18n/brainstorm").then(() => {
      const now = useAssistantStore.getState();
      if (!live || now.planningMode !== "brainstorm") return;
      const title = i18n.t("brainstorm.sessionTitle", { book: name });
      if (now.brainstorming?.bookId === bookId) return;
      now.startBrainstorming({ bookId, title }, { open: false });
    });
    return () => { live = false; };
  }, [bookId, onDevice, mode, name]);
}
