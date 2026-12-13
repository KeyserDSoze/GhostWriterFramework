import { useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import i18n from "i18next";
import { parseAppRoute } from "@/assistant/context";
import { scopeForRoute } from "@/assistant/scopes";
import { useAssistantStore } from "@/assistant/store";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * The mode of the Copilot follows the page: on the Planning pages (the scopes whose mode is Brainstorm) the Copilot is «Copilot · Brainstorm», unless the author
 * chose the plain Copilot with the toggle; anywhere else it is the Copilot, and the next visit to Planning starts in Brainstorm again. `store.brainstorming` is the
 * result, kept by this hook (mounted with the launcher of the shell, which is always there), never set by a page.
 */

/** The book a route is Brainstorm for, or `null` when the Copilot is the plain Copilot there. */
export function brainstormBookOf(route: ReturnType<typeof parseAppRoute>): string | null {
  return route.kind === "book-outline" && scopeForRoute(route)?.mode === "brainstorm" ? route.bookId : null;
}

export function useBrainstormModeSync(): void {
  const { pathname } = useLocation();
  const bookId = useMemo(() => brainstormBookOf(parseAppRoute(pathname)), [pathname]);
  const device = useSettingsStore((state) => (bookId ? state.settings.books.find((entry) => entry.id === bookId) : undefined));
  const name = useBooksStore((state) => (bookId ? state.structures[bookId]?.title : undefined)) ?? device?.name ?? "";
  const mode = useAssistantStore((state) => state.planningMode);
  const onDevice = Boolean(device);
  useEffect(() => {
    const store = useAssistantStore.getState();
    if (!bookId || !onDevice) {
      if (store.planningMode !== "brainstorm") store.setPlanningMode("brainstorm");
      if (store.brainstorming) store.stopBrainstorming();
      return;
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
