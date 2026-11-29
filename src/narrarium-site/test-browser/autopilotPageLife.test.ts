import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AWAY_MS, SUSPENDED_MS, isReturn, onPageEvent, pauseUntilReturn, type PageEvent } from "@/autopilot/pageLife";
import { WAKE_SILENCE_MS, connectionLooksDead } from "@/autopilot/streamWatchdog";

const NOW = Date.parse("2026-11-29T10:00:00.000Z");
const event = (patch: Partial<PageEvent> = {}): PageEvent => ({ reason: "visible", awaySince: null, suspendedFor: 0, persisted: false, ...patch });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  Reflect.deleteProperty(document, "visibilityState");
  vi.useRealTimers();
});

describe("what a page's connection to the server is taken for when the page comes back", () => {
  it("is dead when the network went away or came back, when the page was frozen or restored from the cache, however recently it heard the server", () => {
    for (const patch of [{ reason: "online" }, { reason: "offline" }, { reason: "resume" }, { reason: "pageshow", persisted: true }] as Array<Partial<PageEvent>>) {
      expect(connectionLooksDead(event(patch), NOW - 1_000, NOW), JSON.stringify(patch)).toBe(true);
    }
  });

  it("is dead when the page was suspended, though it heard the server a moment before", () => {
    expect(connectionLooksDead(event({ suspendedFor: SUSPENDED_MS }), NOW - 2_000, NOW)).toBe(true);
    expect(connectionLooksDead(event({ reason: "gap", suspendedFor: 40_000 }), NOW - 2_000, NOW)).toBe(true);
  });

  it("is dead when more than a heartbeat has gone by in silence, whatever woke the page", () => {
    for (const reason of ["visible", "focus", "pageshow", "gap"] as const) {
      expect(connectionLooksDead(event({ reason }), NOW - WAKE_SILENCE_MS - 1, NOW), reason).toBe(true);
      expect(connectionLooksDead(event({ reason }), NOW - WAKE_SILENCE_MS, NOW), reason).toBe(false);
    }
  });

  it("is fine when the page was only away and the server went on talking, however long", () => {
    expect(connectionLooksDead(event({ awaySince: NOW - 600_000 }), NOW - 9_000, NOW)).toBe(false);
    expect(connectionLooksDead(event({ reason: "focus" }), NOW - 1_000, NOW)).toBe(false);
    expect(connectionLooksDead(event({ reason: "pageshow" }), NOW - 1_000, NOW)).toBe(false);
  });

  it("waits no longer than a heartbeat and some margin: the server sends one every 15 seconds", () => {
    expect(WAKE_SILENCE_MS).toBeGreaterThan(15_000);
    expect(WAKE_SILENCE_MS).toBeLessThan(45_000);
  });
});

describe("what ends a pause or an attempt to connect", () => {
  it("is the network coming back, a frozen page resumed or restored, a page that was suspended, or a page that was away for a while and is shown", () => {
    expect(isReturn(event({ reason: "online" }), NOW)).toBe(true);
    expect(isReturn(event({ reason: "resume" }), NOW)).toBe(true);
    expect(isReturn(event({ reason: "pageshow", persisted: true }), NOW)).toBe(true);
    expect(isReturn(event({ reason: "gap", suspendedFor: 30_000 }), NOW)).toBe(true);
    expect(isReturn(event({ awaySince: NOW - AWAY_MS }), NOW)).toBe(true);
  });

  it("is not a page that was away for a moment, a window that gets the focus, or the network going away", () => {
    expect(isReturn(event({ awaySince: NOW - AWAY_MS + 1 }), NOW)).toBe(false);
    expect(isReturn(event({ reason: "focus", awaySince: NOW - 60_000 }), NOW)).toBe(false);
    expect(isReturn(event({ reason: "offline" }), NOW)).toBe(false);
    expect(isReturn(event(), NOW)).toBe(false);
  });
});

describe("the signals of the page", () => {
  const events: PageEvent[] = [];
  const listen = () => onPageEvent((seen) => events.push(seen));
  const hide = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    events.length = 0;
  });

  it("tell when the page went away, once it is shown again", () => {
    const stop = listen();
    hide("hidden");
    expect(events).toEqual([]);
    vi.setSystemTime(NOW + 30_000);
    hide("visible");
    expect(events).toEqual([{ reason: "visible", awaySince: NOW, suspendedFor: 30_000, persisted: false }]);
    // The absence is over: the next signal does not repeat it.
    window.dispatchEvent(new Event("focus"));
    expect(events[events.length - 1]).toMatchObject({ reason: "focus", awaySince: null });
    stop();
  });

  it("do not count the time of a page that kept running (its timers ran) as time suspended", () => {
    const stop = listen();
    hide("hidden");
    vi.advanceTimersByTime(40_000);
    hide("visible");
    expect(events[events.length - 1]).toMatchObject({ reason: "visible", awaySince: NOW, suspendedFor: 0 });
    stop();
  });

  it("say the page was suspended when its timers did not run, though it was never hidden", () => {
    const stop = listen();
    vi.setSystemTime(NOW + 30_000);
    vi.advanceTimersByTime(5_000);
    expect(events).toEqual([{ reason: "gap", awaySince: NOW, suspendedFor: 35_000, persisted: false }]);
    stop();
  });

  it("carry whether the page came back from the cache", () => {
    const stop = listen();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(events).toEqual([{ reason: "pageshow", awaySince: null, suspendedFor: 0, persisted: true }]);
    stop();
  });

  it("are watched only while somebody listens, and the page is left alone after", () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const first = listen();
    const second = listen();
    expect(added.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);
    first();
    expect(removed.mock.calls.filter(([type]) => type === "online")).toHaveLength(0);
    second();
    second();
    expect(removed.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);
    window.dispatchEvent(new Event("online"));
    expect(events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    added.mockRestore();
    removed.mockRestore();
  });
});

describe("a pause between two attempts", () => {
  it("lasts as long as it was asked to, when nothing happens", async () => {
    const controller = new AbortController();
    const outcome = pauseUntilReturn(8_000, controller.signal);
    await vi.advanceTimersByTimeAsync(7_999);
    let settled = false;
    void outcome.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toBe("elapsed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends when the network comes back, and when the signal aborts, and cleans up after itself", async () => {
    const controller = new AbortController();
    const returned = pauseUntilReturn(30_000, controller.signal);
    window.dispatchEvent(new Event("online"));
    await expect(returned).resolves.toBe("returned");
    expect(vi.getTimerCount()).toBe(0);

    const aborted = pauseUntilReturn(30_000, controller.signal);
    controller.abort();
    await expect(aborted).resolves.toBe("aborted");
    await expect(pauseUntilReturn(30_000, controller.signal)).resolves.toBe("aborted");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("goes on when the network goes away, or the window gets the focus", async () => {
    const controller = new AbortController();
    const outcome = pauseUntilReturn(5_000, controller.signal);
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(outcome).resolves.toBe("elapsed");
  });
});
