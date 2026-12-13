import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { triggerCurrentSave } from "@/store/saveStore";
import { triggerCurrentRepositorySync } from "@/store/repositorySyncStore";
import { useProseEditorStore } from "@/components/editor/proseEditorStore";
import { useClipboardStore } from "@/clipboard/clipboardStore";
import { useUiStore } from "@/store/uiStore";
import { useBooksStore } from "@/store/booksStore";
import { parseAppRoute } from "@/assistant/context";
import { resolveContextualNavigation } from "@/lib/contextualNavigation";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { useAssistantStore } from "@/assistant/store";

function selectionFromElement(el: Element | null): string {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end > start) return el.value.slice(start, end);
  }
  return "";
}

function isFocusableEditorTarget(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : document.activeElement;
  return Boolean(
    el instanceof HTMLInputElement
    || el instanceof HTMLTextAreaElement
    || (el instanceof HTMLElement && (el.isContentEditable || !!el.closest("[contenteditable='true']"))),
  );
}

export function contextualNavigationDirection(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">): -1 | 0 | 1 {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
}

/**
 * Ctrl/Cmd+/ opens the Copilot, or puts the focus in its composer when it is open. Shift is allowed (the Italian layout types the slash with Shift+7), Alt is
 * not (Ctrl+Alt+M annotates), it works inside the fields (it edits nothing) and it is left alone while an input method is composing.
 */
export function isCopilotShortcut(event: Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "isComposing">): boolean {
  if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return false;
  return event.key === "/" || event.code === "Slash";
}

function focusCopilotComposer(attempts = 30): void {
  const field = document.querySelector<HTMLTextAreaElement>("[data-assistant-mode] textarea");
  if (field) {
    field.focus();
    return;
  }
  if (attempts > 0) window.requestAnimationFrame(() => focusCopilotComposer(attempts - 1));
}

/** Global keyboard shortcuts mounted once in the Shell. */
export function useGlobalShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();
  const structures = useBooksStore((s) => s.structures);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const direction = contextualNavigationDirection(event);
      if (direction) {
        const route = parseAppRoute(location.pathname);
        const bookId = "bookId" in route ? route.bookId : undefined;
        const structure = bookId ? structures[bookId] : undefined;
        const target = resolveContextualNavigation(structure, location.pathname, bookId);
        const href = direction < 0 ? target.previousHref : target.nextHref;
        if (!href) return;
        event.preventDefault();
        navigate(href);
        return;
      }

      if (isCopilotShortcut(event)) {
        event.preventDefault();
        const assistant = useAssistantStore.getState();
        if (!assistant.open) assistant.launch("chat");
        focusCopilotComposer();
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      // None of these takes Alt: Ctrl+Alt+M annotates in the reader (src/annotations/shortcut.ts), and is not Ctrl+M.
      if (!mod || event.altKey) return;
      const key = event.key.toLowerCase();

      // Ctrl/Cmd+S → save the active page (block the browser save dialog).
      if (key === "s") {
        event.preventDefault();
        void triggerCurrentSave();
        return;
      }

      // Ctrl/Cmd+D → open the LLM request debug modal.
      if (key === "d") {
        event.preventDefault();
        useUiStore.getState().setDebugOpen(true);
        return;
      }

      // Ctrl/Cmd+E → save active page edits, then auto-commit and push the current book.
      if (key === "e") {
        event.preventDefault();
        void triggerCurrentRepositorySync();
        return;
      }

      const route = parseAppRoute(location.pathname);
      const bookId = "bookId" in route ? route.bookId : undefined;
      const structure = bookId ? structures[bookId] : undefined;
      const target = resolveContextualNavigation(structure, location.pathname, bookId);

      // Ctrl/Cmd+Tab → switch to the next available view of the same chapter/paragraph.
      // Ctrl/Cmd+Shift+Tab → previous view of the same target.
      if (key === "tab") {
        const href = event.shiftKey ? target.previousViewHref : target.nextViewHref;
        if (!href) return;
        if (event.shiftKey && isFocusableEditorTarget(event.target)) return;
        event.preventDefault();
        navigate(href);
        return;
      }

      // Ctrl/Cmd+M → open quick notes.
      if (key === "m") {
        event.preventDefault();
        useUiStore.getState().setNotesOpen(true);
        return;
      }

      // Ctrl/Cmd+` → jump back to the previous document in the quick-switch stack.
      if (event.code === "Backquote") {
        const previous = useNavigationHistoryStore.getState().previous;
        if (!previous) return;
        event.preventDefault();
        navigate(previous.pathname);
        return;
      }

      // Ctrl/Cmd+C inside a registered prose editor → also push to clipboard history.
      // We do NOT preventDefault, so the native copy still fills the system clipboard.
      if (key === "c") {
        const active = document.activeElement;
        const registered = active ? useProseEditorStore.getState().forElement(active as HTMLTextAreaElement) : undefined;
        if (registered) {
          const selection = selectionFromElement(active);
          if (selection.trim()) useClipboardStore.getState().push(selection, "copy");
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location.pathname, navigate, structures]);
}
