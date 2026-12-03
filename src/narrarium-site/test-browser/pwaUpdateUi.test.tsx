import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  failure: null as { message?: string } | null,
  save: vi.fn(async () => true),
  sync: vi.fn(async () => true),
}));
vi.mock("@/store/saveStore", () => ({ triggerCurrentSave: mocks.save, lastSaveFailure: () => mocks.failure, hasUnsavedEdits: () => false }));
vi.mock("@/store/repositorySyncStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/store/repositorySyncStore")>()), triggerCurrentRepositorySync: mocks.sync }));

import i18n from "@/i18n";
import "@/i18n/shell";
import "@/i18n/pwaUpdate";
import { provideUpdateBlockedView, UpdatePrompt } from "@/components/layout/UpdatePrompt";
import { UpdateChip } from "@/components/layout/UpdateChip";
import { UpdateBlockedNotice } from "@/components/pwa/UpdateBlockedNotice";
import { ReinstallAppFiles } from "@/components/pwa/ReinstallAppFiles";
import { AppUpdateSettingsBody } from "@/components/pwa/AppUpdateSettingsBody";
import { RouteErrorFallback } from "@/components/layout/RouteErrorFallback";
import { activateAvailableUpdate, applyUpdateNow, reinstallAppFiles } from "@/pwa";
import { setLocalRuns } from "@/autopilot/localRuns";
import { useRepositorySyncStore } from "@/store/repositorySyncStore";
import { useAppUpdateStore } from "@/store/appUpdateStore";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const reload = vi.fn();
const originalLocation = window.location;

beforeAll(() => {
  provideUpdateBlockedView(UpdateBlockedNotice);
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, reload, assign: vi.fn(), replace: vi.fn() } });
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  reload.mockReset();
  mocks.save.mockReset().mockResolvedValue(true);
  mocks.sync.mockReset().mockResolvedValue(true);
  mocks.failure = null;
  useAppUpdateStore.setState({ updating: undefined, updateProgress: undefined, worker: null, version: null, promptOpen: false, stale: false, blocked: null, phase: "none", updateRequested: false, result: undefined, install: undefined, lastCheckAt: undefined, siteVersion: undefined, checking: false, retry: { made: 0, at: null } });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  act(() => setLocalRuns([]));
  useRepositorySyncStore.setState({ current: null, conflict: null });
  vi.unstubAllGlobals();
});

function waitingWorker(version = "0.150.0") {
  const worker = { postMessage: vi.fn(), scriptURL: `https://narrarium.net/sw.js?v=${version}` } as unknown as ServiceWorker;
  useAppUpdateStore.getState().setAvailable(worker, version);
  return worker;
}

describe("an update that cannot start because the save that comes first failed", () => {
  it("says so, with what the save said, and does not start; nothing is silent", async () => {
    const worker = waitingWorker();
    mocks.save.mockResolvedValue(false);
    mocks.failure = { message: "The commit was rejected" };
    expect(await activateAvailableUpdate(false)).toBe(false);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(useAppUpdateStore.getState().blocked).toEqual({ reason: "save-failed", detail: "The commit was rejected" });
    expect(useAppUpdateStore.getState().promptOpen, "the prompt opens to say it, wherever the update was asked for").toBe(true);
  });

  it("goes on when the author says so, and what is unsaved stays in the working copy", async () => {
    const worker = waitingWorker();
    mocks.save.mockResolvedValue(false);
    await activateAvailableUpdate(false);
    expect(await activateAvailableUpdate(false, { force: true })).toBe(true);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(useAppUpdateStore.getState().blocked).toBeNull();
    expect(useAppUpdateStore.getState().updateRequested).toBe(true);
  });

  it("is the same for a page that is only out of date: the reload does not happen over a save that failed", async () => {
    mocks.save.mockResolvedValue(false);
    expect(await applyUpdateNow(false)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(useAppUpdateStore.getState().blocked).toEqual({ reason: "save-failed" });
    expect(await applyUpdateNow(false, { force: true })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("shows in the prompt the alert, the words of the save, «Update anyway» and, when the book has a repository to sync, «Open the conflict window»", async () => {
    const worker = waitingWorker();
    mocks.save.mockResolvedValue(false);
    mocks.failure = { message: "Conflict in chapter 3" };
    useRepositorySyncStore.setState({ current: { busy: false, sync: () => true } });
    render(<UpdatePrompt />);
    fireEvent.click(screen.getByRole("button", { name: t("pwa.updateOnly") }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("What you are editing could not be saved first, so the update did not start.");
    expect(alert).toHaveTextContent("It said: «Conflict in chapter 3».");
    expect(alert).toHaveTextContent("stays in the working copy of the book on this device");
    fireEvent.click(within(alert).getByRole("button", { name: "Open the conflict window" }));
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(useAppUpdateStore.getState().promptOpen).toBe(false);
    useAppUpdateStore.setState({ promptOpen: true });
    fireEvent.click(await screen.findByRole("button", { name: "Update anyway" }));
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" }));
  });

  it("offers no conflict window when the book has nothing to sync, and says it in Italian when the app is", async () => {
    await i18n.changeLanguage("it");
    waitingWorker();
    useAppUpdateStore.setState({ blocked: { reason: "save-failed" }, promptOpen: true });
    render(<UpdatePrompt />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Ciò che stai modificando non è stato salvato prima, quindi l'aggiornamento non è partito.");
    expect(within(alert).getByRole("button", { name: "Aggiorna comunque" })).toBeInTheDocument();
    expect(within(alert).queryByRole("button", { name: "Apri la finestra del conflitto" })).toBeNull();
  });
});

describe("the prompt of a page that could not load a part of itself", () => {
  it("says what the reload does for it: the app files are loaded anew, and books and settings are not touched", () => {
    useAppUpdateStore.setState({ stale: true, staleReason: "chunk", promptOpen: true });
    render(<UpdatePrompt />);
    const dialog = screen.getByRole("dialog", { name: t("pwa.updateTitle") });
    expect(dialog).toHaveTextContent(t("pwa.staleDescription"));
    expect(dialog).toHaveTextContent("Your books and settings on this device are not touched.");
  });

  it("does not say it for a page that another tab updated: a reload is only a reload", () => {
    useAppUpdateStore.setState({ stale: true, staleReason: "took-over", promptOpen: true });
    render(<UpdatePrompt />);
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Your books and settings");
  });
});

describe("what the prompt says it is doing while one press is carried out", () => {
  it.each([
    ["working", "Getting the new version…"],
    ["reinstalling", "Reinstalling the app files from the site. Your books and settings are not touched."],
    ["offline", "You are offline, so nothing was changed. Try again when you are connected."],
  ] as const)("%s", (updating, words) => {
    useAppUpdateStore.setState({ stale: true, staleReason: "chunk", promptOpen: true, updating });
    render(<UpdatePrompt />);
    expect(screen.getByRole("status")).toHaveTextContent(words);
    expect(screen.getByRole("button", { name: "Reload now" }).hasAttribute("disabled")).toBe(updating !== "offline");
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    useAppUpdateStore.setState({ stale: true, staleReason: "chunk", promptOpen: true, updating: "reinstalling" });
    render(<UpdatePrompt />);
    expect(screen.getByRole("status")).toHaveTextContent("Reinstallo i file dell'app dal sito. I tuoi libri e le impostazioni non vengono toccati.");
  });
});

describe("an update that was not put over the version in use because it did not finish downloading", () => {
  it("says so with the file, and offers to check again and to reinstall the app files", async () => {
    waitingWorker();
    useAppUpdateStore.setState({ blocked: { reason: "incomplete", detail: "https://narrarium.net/assets/PublicDocs-abc.js" }, promptOpen: true });
    render(<UpdatePrompt />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-update-blocked", "incomplete");
    expect(alert).toHaveTextContent("The new version has not finished downloading, so it was not put over this one. It could not get assets/PublicDocs-abc.js.");
    expect(within(alert).getByRole("button", { name: "Check for updates" })).toBeInTheDocument();
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [] } });
    vi.stubGlobal("caches", { keys: async () => [], delete: async () => true });
    fireEvent.click(within(alert).getByRole("button", { name: "Reinstall the app files" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    waitingWorker();
    useAppUpdateStore.setState({ blocked: { reason: "incomplete" }, promptOpen: true });
    render(<UpdatePrompt />);
    expect(await screen.findByRole("alert")).toHaveTextContent("La nuova versione non ha finito di scaricarsi, quindi non è stata messa al posto di questa.");
  });
});

describe("the chip of an update that waits", () => {
  it("is not there without an update", () => {
    render(<UpdateChip />);
    expect(document.querySelector("[data-update-chip]")).toBeNull();
  });

  it("is a button with the whole sentence for a screen reader, that opens the prompt that was closed", () => {
    waitingWorker("0.150.0");
    useAppUpdateStore.getState().dismissPrompt();
    expect(useAppUpdateStore.getState().promptOpen).toBe(false);
    render(<UpdateChip />);
    const chip = screen.getByRole("button", { name: "Update available: v0.150.0. Open the update." });
    expect(chip).toHaveClass("h-8", "min-w-8");
    fireEvent.click(chip);
    expect(useAppUpdateStore.getState().promptOpen).toBe(true);
  });

  it("says that the page is out of date when no version waits", () => {
    useAppUpdateStore.setState({ stale: true });
    render(<UpdateChip />);
    expect(screen.getByRole("button", { name: "This page is out of date. Open the update." })).toBeInTheDocument();
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    waitingWorker("0.150.0");
    render(<UpdateChip />);
    expect(screen.getByRole("button", { name: "Aggiornamento disponibile: v0.150.0. Apri l'aggiornamento." })).toBeInTheDocument();
  });
});

describe("reinstalling the app files", () => {
  it("unregisters the service worker, deletes the caches of the app and no other, and reloads", async () => {
    const unregister = vi.fn(async () => true);
    const deleted: string[] = [];
    // What the browser holds goes when it is taken away; the page looks again and finds nothing before it reloads.
    let registrations = [{ unregister: async () => { await unregister(); registrations = registrations.filter((entry) => entry !== first); return true; } }, { unregister: async () => { await unregister(); registrations = registrations.filter((entry) => entry !== second); return true; } }];
    const [first, second] = registrations;
    let held = ["narrarium-precache-0.1.0", "narrarium-runtime-0.1.0", "other-app-cache"];
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [...registrations] } });
    vi.stubGlobal("caches", { keys: async () => [...held], delete: async (name: string) => { deleted.push(name); held = held.filter((other) => other !== name); return true; } });
    await reinstallAppFiles();
    expect(unregister).toHaveBeenCalledTimes(2);
    expect(deleted).toEqual(["narrarium-precache-0.1.0", "narrarium-runtime-0.1.0"]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads even when the browser has nothing to unregister, and never touches the storage of the books", async () => {
    const storage = vi.spyOn(Storage.prototype, "clear");
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => { throw new Error("denied"); } } });
    await expect(reinstallAppFiles()).rejects.toThrow("denied");
    expect(reload, "the way out is not lost when one step fails").toHaveBeenCalledTimes(1);
    expect(storage).not.toHaveBeenCalled();
  });

  it("is asked for in the page of a route that failed, with what it does not touch, and does nothing until the author agrees", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [] } });
    const router = createMemoryRouter([{ path: "/", element: <div />, errorElement: <RouteErrorFallback />, loader: () => { throw new Error("The page broke"); } }]);
    render(<RouterProvider router={router} />);
    const button = await screen.findByRole("button", { name: "Reinstall the app files" });
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Your books and settings on this device are not touched."));
    expect(reload).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

describe("the confirmation of the reinstall in the settings", () => {
  const open = () => {
    render(<ReinstallAppFiles />);
    fireEvent.click(screen.getByRole("button", { name: "Reinstall the app files" }));
    return screen.getByRole("dialog", { name: "Reinstall the app files" });
  };

  beforeEach(() => {
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [] } });
    vi.stubGlobal("caches", { keys: async () => [], delete: async () => true });
  });

  it("says that books and settings stored on the device are not touched, and reinstalls when confirmed", async () => {
    const dialog = open();
    expect(dialog).toHaveTextContent("Your books and settings on this device are not touched.");
    expect(within(dialog).queryByRole("note")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reinstall now" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("says that an autopilot that runs in this tab is stopped", () => {
    act(() => setLocalRuns(["book-1"]));
    const dialog = open();
    expect(within(dialog).getByRole("note")).toHaveTextContent("An autopilot runs in this tab: reinstalling reloads the page and stops it.");
  });

  it("does not reload over a save that failed: it says so, and goes on only when the author says «Reinstall anyway»", async () => {
    mocks.save.mockResolvedValue(false);
    mocks.failure = { message: "Disk full" };
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reinstall now" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("What you are editing could not be saved first.");
    expect(alert).toHaveTextContent("It said: «Disk full».");
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reinstall anyway" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    render(<ReinstallAppFiles />);
    fireEvent.click(screen.getByRole("button", { name: "Reinstalla i file dell'app" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("I tuoi libri e le impostazioni su questo dispositivo non vengono toccati.");
    expect(screen.getByRole("button", { name: "Reinstalla ora" })).toBeInTheDocument();
  });
});

describe("the page «App and updates»", () => {
  const show = () => render(<MemoryRouter><AppUpdateSettingsBody /></MemoryRouter>);

  it("says the version of the app, that the site was not asked yet, the state of the app files and that nothing was checked", () => {
    show();
    expect(document.querySelector("[data-app-version]")).toHaveTextContent(/^v/);
    expect(document.querySelector("[data-site-version]")).toHaveTextContent("not checked yet");
    expect(document.querySelector("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "none");
    expect(document.querySelector("[data-last-check]")).toHaveTextContent("never");
    expect(document.querySelector("[data-check-result]")).toBeNull();
  });

  it("says in words what the last check found: the version of the site, the state of the files, the time and the reason when something failed", () => {
    useAppUpdateStore.setState({
      siteVersion: "0.150.0",
      phase: "redundant",
      lastCheckAt: Date.now(),
      result: { kind: "install-failed", siteVersion: "0.150.0", url: "https://narrarium.net/assets/index-abc.js", status: 503, reason: "http" },
      retry: { made: 1, at: Date.now() + 60_000 },
    });
    show();
    expect(document.querySelector("[data-site-version]")).toHaveTextContent("v0.150.0");
    expect(document.querySelector("[data-worker-phase]")).toHaveTextContent("the last install failed or was replaced");
    const sentence = document.querySelector("[data-check-result]")!;
    expect(sentence).toHaveAttribute("data-check-result", "install-failed");
    expect(sentence).toHaveTextContent("The files of version v0.150.0 could not be installed (the site answered 503 for assets/index-abc.js). It is tried again by itself in 60 s.");
    expect(document.querySelector("[data-last-check]")).not.toHaveTextContent("never");
  });

  it("offers the update when one waits, and reloads the page when it is only out of date", () => {
    const worker = waitingWorker("0.150.0");
    const { unmount } = show();
    fireEvent.click(screen.getByRole("button", { name: "Update to v0.150.0" }));
    return waitFor(() => expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })).then(() => {
      unmount();
      useAppUpdateStore.setState({ worker: null, version: null, stale: true });
      show();
      fireEvent.click(screen.getByRole("button", { name: t("pwa.reloadNow") }));
      return waitFor(() => expect(reload).toHaveBeenCalled());
    });
  });

  it("is in Italian, and has the reinstall under the status", async () => {
    await i18n.changeLanguage("it");
    show();
    expect(screen.getByRole("heading", { name: "Stato dell'app" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Controlla gli aggiornamenti" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reinstalla i file dell'app" })).toBeInTheDocument();
  });
});
