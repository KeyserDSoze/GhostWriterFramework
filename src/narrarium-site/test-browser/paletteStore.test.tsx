import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEVICE_PALETTE_KEY, PALETTE_MIRROR_KEY, PALETTE_STYLE_ID, paletteCss, paletteMirror } from "@/theme/palette";
import { applyPalette, effectivePalette, readDevicePalette, useAppliedPalette, useDevicePalette, writeDevicePalette } from "@/theme/paletteStore";
import { useSettingsStore } from "@/store/settingsStore";
import { publishAccountPalette, useAccountPalette } from "@/theme/accountPalette";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";

// Where the colours of the app come from on this device: what the device chose for itself, else what the account has, else the default colours; the page is kept in the ones in force.

const ACCOUNT = { primary: "#6d28d9", secondary: "#db2777" };
const OWN = { primary: "#0f766e" };
const sheet = () => document.getElementById(PALETTE_STYLE_ID)?.textContent ?? null;
const withPalette = (palette: AppSettings["ui"]["palette"]): AppSettings => ({ ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, ...(palette ? { palette } : {}) } });

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = "";
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, cloudLoaded: false });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  document.head.innerHTML = "";
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, cloudLoaded: false });
});

describe("which colours are in force", () => {
  it("the device's own choice wins, then the account's, then the default", () => {
    expect(effectivePalette(undefined, null)).toEqual({ palette: null, source: "default" });
    expect(effectivePalette(ACCOUNT, null)).toEqual({ palette: ACCOUNT, source: "account" });
    expect(effectivePalette(ACCOUNT, { mode: "custom", palette: OWN })).toEqual({ palette: OWN, source: "device" });
    expect(effectivePalette(ACCOUNT, { mode: "default" })).toEqual({ palette: null, source: "default" });
    expect(effectivePalette(undefined, { mode: "custom", palette: OWN })).toEqual({ palette: OWN, source: "device" });
  });

  it("an account palette that is not one (another client, a hand edit) is no palette", () => {
    for (const bad of [{}, { primary: "red" }, "x", 3, null, []]) expect(effectivePalette(bad, null)).toEqual({ palette: null, source: "default" });
    expect(effectivePalette({ primary: "#ABCDEF", secondary: "nope" }, null)).toEqual({ palette: { primary: "#abcdef" }, source: "account" });
  });
});

describe("the choice of this device", () => {
  it("is kept in the browser and read back; the account's settings are not touched", () => {
    const before = useSettingsStore.getState().settings;
    expect(readDevicePalette()).toBeNull();
    writeDevicePalette({ mode: "custom", palette: OWN });
    expect(JSON.parse(localStorage.getItem(DEVICE_PALETTE_KEY)!)).toEqual({ mode: "custom", primary: "#0f766e" });
    expect(readDevicePalette()).toEqual({ mode: "custom", palette: OWN });
    writeDevicePalette({ mode: "default" });
    expect(readDevicePalette()).toEqual({ mode: "default" });
    writeDevicePalette(null);
    expect(localStorage.getItem(DEVICE_PALETTE_KEY)).toBeNull();
    expect(useSettingsStore.getState().settings).toBe(before);
  });

  it("is read tolerantly: a value nobody wrote, or a custom palette with no colour, is no choice", () => {
    for (const bad of ["{", "null", "3", '{"mode":"x"}', '{"mode":"custom"}', '{"mode":"custom","primary":"red"}']) {
      localStorage.setItem(DEVICE_PALETTE_KEY, bad);
      expect(readDevicePalette(), bad).toBeNull();
    }
  });

  it("renders again when it changes, here or in another tab, and keeps the same object while it does not", () => {
    const { result } = renderHook(() => useDevicePalette());
    expect(result.current).toBeNull();
    act(() => writeDevicePalette({ mode: "custom", palette: OWN }));
    expect(result.current).toEqual({ mode: "custom", palette: OWN });
    const same = result.current;
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "something-else" })); });
    expect(result.current).toBe(same);
    localStorage.setItem(DEVICE_PALETTE_KEY, JSON.stringify({ mode: "default" }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: DEVICE_PALETTE_KEY })); });
    expect(result.current).toEqual({ mode: "default" });
  });
});

describe("what the page knows of the account's colours", () => {
  it("is told by the settings store as it loads and as it changes, and renders again only when it does", () => {
    const { result } = renderHook(() => useAccountPalette());
    expect(result.current).toEqual({ palette: undefined, loaded: false });
    act(() => useSettingsStore.setState({ settings: withPalette(ACCOUNT), cloudLoaded: true }));
    expect(result.current).toEqual({ palette: ACCOUNT, loaded: true });
    const same = result.current;
    act(() => publishAccountPalette(ACCOUNT, true));
    expect(result.current).toBe(same);
    act(() => publishAccountPalette(undefined, true));
    expect(result.current).toEqual({ palette: undefined, loaded: true });
  });
});

describe("the page in the colours in force", () => {
  it("keeps the colours the page was opened with until the settings have loaded, so nothing flashes back to the default", () => {
    applyPalette(ACCOUNT);
    const opened = sheet();
    renderHook(() => useAppliedPalette());
    expect(sheet()).toBe(opened);
    expect(localStorage.getItem(PALETTE_MIRROR_KEY)).not.toBeNull();
  });

  it("applies the account's colours once the settings are in, follows their changes, and goes back to the default when the account has none", () => {
    renderHook(() => useAppliedPalette());
    act(() => useSettingsStore.setState({ settings: withPalette(ACCOUNT), cloudLoaded: true }));
    expect(sheet()).toBe(paletteCss(paletteMirror(ACCOUNT)));
    act(() => useSettingsStore.setState({ settings: withPalette({ primary: "#b45309" }) }));
    expect(sheet()).toBe(paletteCss(paletteMirror({ primary: "#b45309" })));
    act(() => useSettingsStore.setState({ settings: withPalette(undefined) }));
    expect(sheet()).toBeNull();
    expect(localStorage.getItem(PALETTE_MIRROR_KEY)).toBeNull();
  });

  it("a device with its own colours shows them over the account's, from the first render, and a device on the default shows no colour at all", () => {
    writeDevicePalette({ mode: "custom", palette: OWN });
    renderHook(() => useAppliedPalette());
    expect(sheet()).toBe(paletteCss(paletteMirror(OWN)));
    act(() => useSettingsStore.setState({ settings: withPalette(ACCOUNT), cloudLoaded: true }));
    expect(sheet()).toBe(paletteCss(paletteMirror(OWN)));
    act(() => writeDevicePalette({ mode: "default" }));
    expect(sheet()).toBeNull();
    act(() => writeDevicePalette(null));
    expect(sheet()).toBe(paletteCss(paletteMirror(ACCOUNT)));
  });
});
