import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => true), failure: null as { message?: string } | null }));
vi.mock("@/store/saveStore", () => ({ triggerCurrentSave: mocks.save, lastSaveFailure: () => mocks.failure, hasUnsavedEdits: () => false }));

import i18n from "@/i18n";
import { UpdateSplash } from "@/components/layout/UpdateSplash";
import { activateAvailableUpdate, handleServiceWorkerControllerChange } from "@/pwa";
import { useAppUpdateStore } from "@/store/appUpdateStore";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

function waitingWorker() {
  const worker = { postMessage: vi.fn(), scriptURL: "https://narrarium.net/sw.js?v=999.0.0" } as unknown as ServiceWorker;
  useAppUpdateStore.getState().setAvailable(worker, "999.0.0");
  return worker;
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.save.mockReset().mockResolvedValue(true);
  mocks.failure = null;
  vi.useFakeTimers();
  useAppUpdateStore.setState({ worker: null, version: null, promptOpen: false, stale: false, blocked: null, phase: "none", updateRequested: false, updating: undefined, updateProgress: undefined });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("what the app says once «Update» is pressed", () => {
  it("shows nothing until an update is being made", () => {
    const { container } = render(<UpdateSplash />);
    expect(container).toBeEmptyDOMElement();
  });

  it("covers the app with a splash: a ghost, what it is doing, and that every page of the new version is downloaded now", () => {
    useAppUpdateStore.setState({ updating: "working", updateProgress: { stage: "downloading", done: 120, total: 200, at: Date.now() } });
    render(<UpdateSplash />);
    const splash = screen.getByRole("dialog", { name: t("pwa.splash.title") });
    expect(splash).toHaveAttribute("aria-modal", "true");
    expect(splash.querySelector("[data-update-ghost]")).not.toBeNull();
    expect(splash).toHaveTextContent(t("pwa.splash.lead"));
    expect(t("pwa.splash.lead")).toMatch(/every page/i);
    const bar = within(splash).getByRole("progressbar", { name: t("pwa.splash.progress") });
    expect(bar).toHaveAttribute("aria-valuenow", "120");
    expect(bar).toHaveAttribute("aria-valuemax", "200");
    expect(splash).toHaveTextContent(t("pwa.splash.files", { done: 120, total: 200 }));
    const steps = within(splash).getAllByRole("listitem");
    expect(steps.map((step) => step.getAttribute("data-step-state"))).toEqual(["done", "current", "pending", "pending"]);
    expect(steps[1]).toHaveAttribute("aria-current", "step");
  });

  it("says the steps in order as the update goes on: saving, downloading, switching, restarting", () => {
    const stateOf = () => screen.getAllByRole("listitem").map((step) => step.getAttribute("data-step-state"));
    useAppUpdateStore.setState({ updating: "working", updateProgress: { stage: "saving", at: Date.now() } });
    render(<UpdateSplash />);
    expect(stateOf()).toEqual(["current", "pending", "pending", "pending"]);
    act(() => useAppUpdateStore.setState({ updateProgress: { stage: "activating", at: Date.now() } }));
    expect(stateOf()).toEqual(["done", "done", "current", "pending"]);
    act(() => useAppUpdateStore.setState({ updateProgress: { stage: "restarting", at: Date.now() } }));
    expect(stateOf()).toEqual(["done", "done", "done", "current"]);
  });

  it("does not claim a count it does not have: the bar is indeterminate until the worker says how many files there are", () => {
    useAppUpdateStore.setState({ updating: "working", updateProgress: { stage: "downloading", at: Date.now() } });
    render(<UpdateSplash />);
    const bar = screen.getByRole("progressbar", { name: t("pwa.splash.progress") });
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });

  it("speaks Italian, with the same steps, and keeps the keyboard in it", async () => {
    await i18n.changeLanguage("it");
    useAppUpdateStore.setState({ updating: "working", updateProgress: { stage: "downloading", done: 1, total: 4, at: Date.now() } });
    render(<UpdateSplash />);
    const splash = screen.getByRole("dialog", { name: "Sto aggiornando l'app" });
    expect(splash).toHaveTextContent("tutte le pagine");
    expect(splash).toHaveFocus();
    const tab = fireEvent.keyDown(splash, { key: "Tab" });
    expect(tab, "Tab does not leave the splash for the page behind it").toBe(false);
  });

  it("goes away when the update is not going on any more (refused, offline)", () => {
    useAppUpdateStore.setState({ updating: "working", updateProgress: { stage: "downloading", at: Date.now() } });
    const { container } = render(<UpdateSplash />);
    act(() => useAppUpdateStore.setState({ updating: undefined, updateProgress: undefined }));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the update that is asked for", () => {
  it("opens the splash at once, saving first, then downloading while the worker is asked to take over", async () => {
    const worker = waitingWorker();
    let finishSave: (value: boolean) => void = () => undefined;
    mocks.save.mockImplementation(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
    const asked = activateAvailableUpdate(false);
    expect(useAppUpdateStore.getState()).toMatchObject({ updating: "working", updateProgress: { stage: "saving" } });
    finishSave(true);
    expect(await asked).toBe(true);
    expect(useAppUpdateStore.getState()).toMatchObject({ updating: "working", updateProgress: { stage: "downloading" } });
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("closes the splash when the save that must come first failed, and says it in the prompt", async () => {
    waitingWorker();
    mocks.save.mockResolvedValue(false);
    expect(await activateAvailableUpdate(false)).toBe(false);
    expect(useAppUpdateStore.getState().updating).toBeUndefined();
    expect(useAppUpdateStore.getState().updateProgress).toBeUndefined();
    expect(useAppUpdateStore.getState().blocked).toMatchObject({ reason: "save-failed" });
  });

  it("says it restarts the app when the new version takes over", async () => {
    waitingWorker();
    await activateAvailableUpdate(false);
    const location = { reload: vi.fn(), replace: vi.fn() };
    handleServiceWorkerControllerChange("/", location as unknown as Location, "999.0.0", sessionStorage, () => false);
    expect(useAppUpdateStore.getState().updateProgress?.stage).toBe("restarting");
    expect(location.reload).toHaveBeenCalled();
  });

  it("does not leave the author in front of a splash that never ends: a minute and a half without a word, and it says the new version did not finish downloading", async () => {
    waitingWorker();
    await activateAvailableUpdate(false);
    expect(useAppUpdateStore.getState().updating).toBe("working");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(useAppUpdateStore.getState().updating).toBe("working");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(useAppUpdateStore.getState()).toMatchObject({ updating: undefined, updateRequested: false, blocked: { reason: "incomplete" }, promptOpen: true });
  });

  it("keeps waiting while the worker goes on telling that it downloads", async () => {
    waitingWorker();
    await activateAvailableUpdate(false);
    for (let step = 0; step < 6; step += 1) {
      await vi.advanceTimersByTimeAsync(30_000);
      act(() => useAppUpdateStore.setState({ updateProgress: { stage: "downloading", done: step, total: 10, at: Date.now() } }));
    }
    expect(useAppUpdateStore.getState().updating).toBe("working");
  });
});
