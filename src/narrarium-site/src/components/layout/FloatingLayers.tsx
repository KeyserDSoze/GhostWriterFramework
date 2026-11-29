import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { ToolsToggle, useFloatingTools } from "./FloatingTools";

/** The screens where the floating buttons step aside: the layout of a phone (narrow) and every touch screen, whose keyboard covers half of it. */
const STEP_ASIDE_SCREENS = "(max-width: 1023px), (pointer: coarse)";
/** The kinds of `<input>` a phone opens its keyboard for. */
const TEXT_INPUT = /^(text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/;
/** The keys that move the focus from one control to the next. */
const MOVING_KEYS = /^(Tab|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/;
/** How long the buttons wait before coming back when the focus leaves for nowhere: a field that takes it again at once keeps them aside. */
const COME_BACK_MS = 50;

const ASIDE: CSSProperties = { opacity: 0, pointerEvents: "none" };

/** Whether `element` is written in: a field of text, or an editor. */
function takesText(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element.closest("[contenteditable='true'], [contenteditable='']")) return true;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  if (element instanceof HTMLInputElement) return TEXT_INPUT.test(element.type) && !element.readOnly && !element.disabled;
  return false;
}

/**
 * Whether the floating buttons should step aside now: on a phone or a touch screen, while the focus is on a field of the page that is being
 * written in (the keyboard is open), or on any control of the page that the keyboard reached (WCAG 2.2, 2.4.11: a focused control is never
 * hidden under them). A field of a dialog, of the dossier or of a floating panel does not count: it is not under them.
 */
function useStepAside(): boolean {
  const [aside, setAside] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    let keyboard = false;
    let timer: number | undefined;
    const wants = (element: Element | null) => Boolean(element?.closest("main")) && window.matchMedia(STEP_ASIDE_SCREENS).matches && (takesText(element) || keyboard);
    const decideLater = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAside(wants(document.activeElement)), COME_BACK_MS);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (MOVING_KEYS.test(event.key)) keyboard = true; };
    const onPointerDown = () => {
      keyboard = false;
      // A tap may take the focus from a field without giving it to anything (or remove the field): look again once it is done.
      decideLater();
    };
    const onFocusIn = (event: FocusEvent) => {
      window.clearTimeout(timer);
      setAside(wants(event.target as Element | null));
    };
    // Towards another control, its focusin decides; towards nowhere, the buttons come back unless a field takes the focus again at once.
    const onFocusOut = (event: FocusEvent) => { if (!event.relatedTarget) decideLater(); };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  return aside;
}

/** The tools close when something outside them is tapped, when Escape is pressed, and when the page changes: the stack never stays over the next page. */
function useCloseTools(wrapper: React.RefObject<HTMLElement | null>): boolean {
  const open = useFloatingTools((state) => state.open);
  const { pathname } = useLocation();
  const close = () => useFloatingTools.setState({ open: false });
  useEffect(close, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && (wrapper.current?.contains(target) || target.closest("[data-tools-toggle]"))) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role='dialog'][data-state='open'], [role='menu'][data-state='open']")) return;
      close();
      document.querySelector<HTMLElement>("[data-tools-toggle]")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, wrapper]);
  return open;
}

/**
 * The floating buttons of the app (the book actions, the Copilot, the autopilot and its mini-player). On a wide screen each stands in its corner. On a phone they are ONE
 * button, bottom right, that opens them in a stack above it (`group/tools`: each button hides itself below `lg` while the stack is closed, and stays in the page, so that what
 * the autopilot's launcher follows goes on), and they stand above the bar of actions a page keeps at the bottom (`--bottom-reserve`), never over it. They step aside while the author writes in a field of the page on a phone, and come back when the field is left; aside they
 * are transparent and let a tap through to the page, but they stay in the order of the Tab key: reached with it, they come back.
 */
export function FloatingLayers({ children }: { children: ReactNode }) {
  const aside = useStepAside();
  const wrapper = useRef<HTMLDivElement>(null);
  const open = useCloseTools(wrapper);
  return (
    <div
      ref={wrapper}
      id="floating-tools"
      data-floating-layers=""
      data-stepped-aside={aside ? "" : undefined}
      data-tools-open={open ? "" : undefined}
      style={aside ? ASIDE : undefined}
      className={cn(
        "group/tools max-lg:fixed max-lg:right-4 max-lg:z-40 max-lg:flex max-lg:flex-col-reverse max-lg:items-end max-lg:gap-2",
        // A box of its own while aside, so that the opacity and the pointer events it takes away reach what is in it.
        aside ? "lg:block" : "lg:contents",
        "max-lg:bottom-[calc(1rem+var(--bottom-reserve,0px)+env(safe-area-inset-bottom,0px))]",
      )}
    >
      <ToolsToggle />
      {children}
    </div>
  );
}
