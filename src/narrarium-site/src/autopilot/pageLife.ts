/**
 * What the page itself says about being away and coming back. A phone that locks its screen freezes the page and lets the
 * network drop its connections without a word: the live connection to the personal server looks open to the page, and
 * nothing arrives on it. These are the signals that the page was away (hidden, frozen, or a clock that jumped over a gap
 * that no timer ran in), so that the connection can be checked at once instead of when the next heartbeat is missed.
 */

export type PageSignal = "visible" | "pageshow" | "focus" | "online" | "offline" | "resume" | "gap";

export interface PageEvent {
  reason: PageSignal;
  /** When the page went away (hidden or frozen), if it was and has not come back until now. */
  awaySince: number | null;
  /**
   * How long the page's own timers did not run before this: a page that was suspended (a phone's screen locked, a laptop's lid closed) did not
   * run, and heard nothing from the network either. Zero for a page that is hidden: the browser only slows its timers down.
   */
  suspendedFor: number;
  /** The page came back from the back/forward cache. */
  persisted: boolean;
}

/** A page that was away this long, with something to wait for, is looked at again when it comes back. */
export const AWAY_MS = 5_000;
/** Timers that did not run for this long, with the page shown, mean that the page was suspended (a timer of a shown page runs every 5 seconds). */
export const SUSPENDED_MS = 8_000;
const TICK_MS = 5_000;
const GAP_MS = 15_000;

type Listener = (event: PageEvent) => void;

const listeners = new Set<Listener>();
let attached = false;
let awaySince: number | null = null;
let lastTick = 0;
let ticker: ReturnType<typeof setInterval> | null = null;

const hidden = () => document.visibilityState === "hidden";

function emit(reason: PageSignal, options: { persisted?: boolean; returned?: boolean; suspendedFor?: number } = {}): void {
  const suspendedFor = hidden() ? 0 : options.suspendedFor ?? Date.now() - lastTick;
  const event: PageEvent = { reason, awaySince, suspendedFor: suspendedFor >= SUSPENDED_MS ? suspendedFor : 0, persisted: options.persisted === true };
  if (options.returned) awaySince = null;
  for (const listener of [...listeners]) listener(event);
}

const away = () => {
  if (awaySince === null) awaySince = Date.now();
};

const onVisibility = () => {
  if (hidden()) away();
  else emit("visible", { returned: true });
};
const onPageShow = (event: PageTransitionEvent) => emit("pageshow", { persisted: event.persisted, returned: true });
const onResume = () => emit("resume", { returned: true });
const onFocus = () => emit("focus");
const onOnline = () => emit("online");
const onOffline = () => emit("offline");

function tick(): void {
  const now = Date.now();
  const gap = now - lastTick;
  lastTick = now;
  if (gap <= GAP_MS) return;
  awaySince = awaySince === null ? now - gap : Math.min(awaySince, now - gap);
  // A page that is hidden has not come back: its timers were only slowed down, and the absence goes on until it is shown.
  emit("gap", { returned: !hidden(), suspendedFor: gap });
}

function attach(): void {
  if (attached) return;
  attached = true;
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("freeze", away);
  document.addEventListener("resume", onResume);
  window.addEventListener("pagehide", away);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("focus", onFocus);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  lastTick = Date.now();
  awaySince = hidden() ? awaySince ?? lastTick : null;
  ticker = setInterval(tick, TICK_MS);
}

function detach(): void {
  if (!attached) return;
  attached = false;
  document.removeEventListener("visibilitychange", onVisibility);
  document.removeEventListener("freeze", away);
  document.removeEventListener("resume", onResume);
  window.removeEventListener("pagehide", away);
  window.removeEventListener("pageshow", onPageShow);
  window.removeEventListener("focus", onFocus);
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  if (ticker) clearInterval(ticker);
  ticker = null;
}

/** Listen to the page's comings and goings for as long as the listener is kept; the page is watched only while somebody listens. */
export function onPageEvent(listener: Listener): () => void {
  listeners.add(listener);
  attach();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) detach();
  };
}

/**
 * The page came back after being away long enough to look again at what it was waiting for (a pause, an attempt to connect), or from a state that drops connections
 * (the network came back, the page was frozen or restored from the cache).
 */
export function isReturn(event: PageEvent, now = Date.now()): boolean {
  if (event.reason === "online" || event.reason === "resume" || event.persisted || event.suspendedFor > 0) return true;
  if (event.reason === "offline" || event.reason === "focus") return false;
  return event.awaySince !== null && now - event.awaySince >= AWAY_MS;
}

/**
 * Wait `milliseconds`, or less when the signal aborts or the page comes back (`isReturn`): a pause that grew while the
 * network was away must not make the author wait for its end when the network is back.
 */
export function pauseUntilReturn(milliseconds: number, signal: AbortSignal): Promise<"elapsed" | "returned" | "aborted"> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve("aborted");
      return;
    }
    const finish = (outcome: "elapsed" | "returned" | "aborted") => {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => finish("aborted");
    const timer = setTimeout(() => finish("elapsed"), milliseconds);
    const unsubscribe = onPageEvent((event) => {
      if (isReturn(event)) finish("returned");
    });
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
