import { expect, test } from "vitest";
import { contextualNavigationDirection, isCopilotShortcut } from "@/hooks/useGlobalShortcuts";
import { resolveContextualNavigation } from "@/lib/contextualNavigation";

test("Alt arrow keys drive contextual navigation without consuming Ctrl/Cmd shortcuts", () => {
  expect(contextualNavigationDirection({ key: "ArrowLeft", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(-1);
  expect(contextualNavigationDirection({ key: "ArrowRight", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(1);
  expect(contextualNavigationDirection({ key: "ArrowRight", altKey: false, ctrlKey: true, metaKey: false, shiftKey: false })).toBe(0);
  expect(contextualNavigationDirection({ key: "n", altKey: false, ctrlKey: true, metaKey: false, shiftKey: false })).toBe(0);
  expect(contextualNavigationDirection({ key: "b", altKey: false, ctrlKey: true, metaKey: false, shiftKey: false })).toBe(0);
});

test("contextual next preserves the view and crosses into the next chapter", () => {
  const structure = {
    chapters: [
      { slug: "001-one", title: "One", path: "chapters/001-one", paragraphs: [{ number: "001", title: "End", path: "chapters/001-one/001-end.md" }] },
      { slug: "002-two", title: "Two", path: "chapters/002-two", paragraphs: [{ number: "001", title: "Start", path: "chapters/002-two/001-start.md" }] },
    ],
  } as any;
  expect(resolveContextualNavigation(structure, "/app/books/book/chapters/001-one/paragraphs/001/workspace/draft", "book").nextHref)
    .toBe("/app/books/book/chapters/002-two/paragraphs/001/workspace/draft");
  expect(resolveContextualNavigation(structure, "/app/books/book/chapters/001-one", "book").nextHref)
    .toBe("/app/books/book/chapters/002-two");
});

test("Ctrl/Cmd+/ is the shortcut of the Copilot: no other chord, no Alt, and not while an input method is composing", () => {
  const base = { key: "/", code: "Slash", altKey: false, ctrlKey: true, metaKey: false, isComposing: false };
  expect(isCopilotShortcut(base)).toBe(true);
  expect(isCopilotShortcut({ ...base, ctrlKey: false, metaKey: true })).toBe(true);
  expect(isCopilotShortcut({ ...base, key: "/", code: "Digit7" })).toBe(true);
  expect(isCopilotShortcut({ ...base, ctrlKey: false })).toBe(false);
  expect(isCopilotShortcut({ ...base, altKey: true })).toBe(false);
  expect(isCopilotShortcut({ ...base, isComposing: true })).toBe(false);
  for (const key of ["s", "e", "d", "m", "ArrowLeft", "ArrowRight"]) expect(isCopilotShortcut({ ...base, key, code: `Key${key}` })).toBe(false);
});

test("the shortcut opens the Copilot and focuses its composer", async () => {
  const { renderHook } = await import("@testing-library/react");
  const { MemoryRouter } = await import("react-router-dom");
  const { createElement } = await import("react");
  const { useGlobalShortcuts } = await import("@/hooks/useGlobalShortcuts");
  const { useAssistantStore } = await import("@/assistant/store");
  useAssistantStore.setState({ open: false, launchMode: null });
  const panel = document.createElement("div");
  panel.setAttribute("data-assistant-mode", "copilot");
  const field = document.createElement("textarea");
  panel.append(field);
  document.body.append(panel);
  const view = renderHook(() => useGlobalShortcuts(), { wrapper: ({ children }) => createElement(MemoryRouter, null, children) });
  const event = new KeyboardEvent("keydown", { key: "/", code: "Slash", ctrlKey: true, cancelable: true, bubbles: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(useAssistantStore.getState().open).toBe(true);
  expect(document.activeElement).toBe(field);
  view.unmount();
  panel.remove();
});
