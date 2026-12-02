import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { GlobalContextMenu } from "@/components/editor/GlobalContextMenu";
import { useProseEditorStore } from "@/components/editor/proseEditorStore";

// F-N6, B02 (mandate 2 §10): the context menu keeps what it offers and is a real menu for the keyboard — Shift+F10 or the Menu key open it on the focused
// field, the focus goes into it, the arrows, Home and End move between its items, Escape closes it and gives the focus back — and on a touch screen it is
// reached without selecting text: the button of the text actions is there as soon as a field that has actions takes the focus.

const develop = vi.fn();

function Field() {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!ref.current) return undefined;
    return useProseEditorStore.getState().register({ el: ref.current, improve: () => undefined, synonym: () => undefined, summarize: () => undefined, extra: [{ id: "develop", label: "Develop this chapter", icon: "sparkles", run: develop }] });
  }, []);
  return <textarea ref={ref} aria-label="What happens in chapter 2" defaultValue="Mira finds the key." />;
}

function page() {
  render(
    <MemoryRouter>
      <Field />
      <GlobalContextMenu />
    </MemoryRouter>,
  );
  return screen.getByRole("textbox", { name: "What happens in chapter 2" }) as HTMLTextAreaElement;
}

function pointer(coarse: boolean) {
  window.matchMedia = ((query: string) => ({ matches: coarse && query.includes("coarse"), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}

const t = (key: string) => i18n.t(key) as string;
const items = () => within(screen.getByRole("menu")).getAllByRole("menuitem");

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => {
  cleanup();
  develop.mockReset();
  useProseEditorStore.setState({ editors: [] });
  delete (window as { ontouchstart?: unknown }).ontouchstart;
});

describe("the context menu for the keyboard", () => {
  it("opens with Shift+F10 on the focused field as a menu, with the focus on its first item", async () => {
    pointer(false);
    const field = page();
    field.focus();
    fireEvent.keyDown(field, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: t("ctx.menuLabel") });
    expect(menu).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
    expect(items().map((item) => item.textContent)).toContain("Develop this chapter");
  });

  it("moves with the arrows, Home and End, activates with Enter, and gives the focus back on Escape", async () => {
    pointer(false);
    const field = page();
    field.focus();
    fireEvent.keyDown(field, { key: "ContextMenu" });
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
    const enabled = items().filter((item) => !(item as HTMLButtonElement).disabled);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(enabled[1]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(enabled[enabled.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement, "the arrows go round").toBe(enabled[0]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(enabled[enabled.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(enabled[0]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement, "the focus is back where it was").toBe(field);

    fireEvent.keyDown(field, { key: "F10", shiftKey: true });
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
    const target = items().find((item) => item.textContent === "Develop this chapter")!;
    target.focus();
    fireEvent.click(target);
    expect(develop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

describe("the context menu on a touch screen", () => {
  it("is reached without selecting text: the button of the text actions appears when a field with actions has the focus", async () => {
    pointer(true);
    (window as { ontouchstart?: unknown }).ontouchstart = null;
    const field = page();
    expect(screen.queryByRole("button", { name: t("ctx.textActions") })).toBeNull();
    act(() => field.focus());
    fireEvent.focusIn(field);
    const wand = await screen.findByRole("button", { name: t("ctx.textActions") });
    fireEvent.click(wand);
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Develop this chapter" }));
    expect(develop).toHaveBeenCalledWith(null);
  });
});
