import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPOSITORY_SYNC_INTERVAL_MS, triggerCurrentRepositorySync, triggerOfficialRepositoryCheckpoint, useRegisterRepositorySync, useRepositorySyncStore } from "@/store/repositorySyncStore";
import { triggerCurrentSave, useSaveStore } from "@/store/saveStore";

const target = { bookId: "book", owner: "owner", repo: "repo", branch: "main", accountIdentity: "account" };

beforeEach(() => {
  vi.useFakeTimers();
  useSaveStore.setState({ current: null, parts: {} });
  useRepositorySyncStore.setState({ current: null, conflict: null, nextSyncAt: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("batched repository sync", () => {
  it("keeps 20 local saves local until the five-minute tick, then pushes once", async () => {
    const sync = vi.fn(() => true);
    const save = vi.fn(() => { useSaveStore.setState((state) => (state.current ? { current: { ...state.current, dirty: false } } : state)); return true; });
    useSaveStore.setState({ current: { dirty: true, save } });
    renderHook(() => useRegisterRepositorySync({ busy: false, onSync: sync, target, availability: "ready", cadence: "five-minutes" }));

    for (let index = 0; index < 20; index += 1) {
      useSaveStore.setState({ current: { dirty: true, save } });
      await triggerCurrentSave();
    }
    expect(save).toHaveBeenCalledTimes(20);
    expect(sync).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(REPOSITORY_SYNC_INTERVAL_MS); });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("flushes one manual publication even in manual mode", async () => {
    const sync = vi.fn(() => true);
    renderHook(() => useRegisterRepositorySync({ busy: false, onSync: sync, target, availability: "ready", cadence: "manual" }));
    await expect(triggerCurrentRepositorySync()).resolves.toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(REPOSITORY_SYNC_INTERVAL_MS * 2); });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("publishes one official decision batch, not ordinary draft/AI output saves", async () => {
    const sync = vi.fn(() => true);
    renderHook(() => useRegisterRepositorySync({ busy: false, onSync: sync, target, availability: "ready", cadence: "manual", publishOnOfficialCheckpoints: true }));
    await triggerCurrentSave();
    expect(sync).not.toHaveBeenCalled();
    await triggerOfficialRepositoryCheckpoint();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("respects disabled official checkpoints", async () => {
    const sync = vi.fn(() => true);
    renderHook(() => useRegisterRepositorySync({ busy: false, onSync: sync, target, availability: "ready", cadence: "manual", publishOnOfficialCheckpoints: false }));
    await expect(triggerOfficialRepositoryCheckpoint()).resolves.toBe(false);
    expect(sync).not.toHaveBeenCalled();
  });
});
