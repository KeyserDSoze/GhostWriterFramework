import { useEffect, useSyncExternalStore } from "react";
import { useAccountPalette } from "@/theme/accountPalette";
import { DEVICE_PALETTE_KEY, PALETTE_MIRROR_KEY, PALETTE_STYLE_ID, paletteCss, paletteMirror, sanitizePalette, type StoredPalette } from "@/theme/palette";

/**
 * Where the colours of the app come from on this device, in this order: what this device chose for itself (its own colours, or the default ones, kept in `localStorage` and never
 * synced), else what the author's account has (`settings.ui.palette`, synced with the other settings), else the default colours.
 */
export type DevicePalette = { mode: "default" } | { mode: "custom"; palette: StoredPalette };
export type PaletteSource = "default" | "account" | "device";

function parseDevicePalette(raw: string | null): DevicePalette | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { mode?: unknown } & Record<string, unknown>;
    if (value?.mode === "default") return { mode: "default" };
    if (value?.mode === "custom") {
      const palette = sanitizePalette(value);
      return palette ? { mode: "custom", palette } : null;
    }
  } catch { /* a value nobody wrote: no choice of this device */ }
  return null;
}

function readRaw(): string | null {
  try { return typeof localStorage === "undefined" ? null : localStorage.getItem(DEVICE_PALETTE_KEY); } catch { return null; }
}

/** What this device chose for itself, or null when it follows the account. */
export function readDevicePalette(): DevicePalette | null {
  return parseDevicePalette(readRaw());
}

const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

/** Keeps the choice of this device (`null` takes it back: the device follows the account again). Other tabs of the browser hear it. */
export function writeDevicePalette(value: DevicePalette | null): void {
  try {
    if (!value) localStorage.removeItem(DEVICE_PALETTE_KEY);
    else if (value.mode === "default") localStorage.setItem(DEVICE_PALETTE_KEY, JSON.stringify({ mode: "default" }));
    else localStorage.setItem(DEVICE_PALETTE_KEY, JSON.stringify({ mode: "custom", ...value.palette }));
  } catch { /* storage that cannot be written: the choice is not kept */ }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === DEVICE_PALETTE_KEY) listener(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

let snapshot: { raw: string | null; value: DevicePalette | null } = { raw: null, value: null };
function snapshotOf(): DevicePalette | null {
  const raw = readRaw();
  if (raw !== snapshot.raw) snapshot = { raw, value: parseDevicePalette(raw) };
  return snapshot.value;
}

/** The choice of this device, rendered again when it changes (here or in another tab). */
export function useDevicePalette(): DevicePalette | null {
  return useSyncExternalStore(subscribe, snapshotOf, () => null);
}

/** The colours in force and where they come from: the device's own choice wins, then the account's, then the default. */
export function effectivePalette(account: unknown, device: DevicePalette | null): { palette: StoredPalette | null; source: PaletteSource } {
  if (device?.mode === "default") return { palette: null, source: "default" };
  if (device?.mode === "custom") return { palette: device.palette, source: "device" };
  const fromAccount = sanitizePalette(account);
  return fromAccount ? { palette: fromAccount, source: "account" } : { palette: null, source: "default" };
}

/**
 * Puts a palette into the page: one style sheet (`#narrarium-palette`) and the mirror that the next first paint reads (`index.html`). `null` takes both away: the default colours.
 * It writes nothing when nothing changed.
 */
export function applyPalette(palette: StoredPalette | null): void {
  if (typeof document === "undefined") return;
  const existing = document.getElementById(PALETTE_STYLE_ID);
  const clean = sanitizePalette(palette);
  if (!clean) {
    existing?.remove();
    try { localStorage.removeItem(PALETTE_MIRROR_KEY); } catch { /* nothing kept to take away */ }
    return;
  }
  const mirror = paletteMirror(clean);
  const sheet = paletteCss(mirror);
  const style = existing ?? Object.assign(document.createElement("style"), { id: PALETTE_STYLE_ID });
  if (style.textContent !== sheet) style.textContent = sheet;
  if (!style.isConnected) document.head.appendChild(style);
  try {
    const text = JSON.stringify(mirror);
    if (localStorage.getItem(PALETTE_MIRROR_KEY) !== text) localStorage.setItem(PALETTE_MIRROR_KEY, text);
  } catch { /* the first paint of the next opening shows the default colours for a moment */ }
}

/**
 * Keeps the page in the colours in force: when the settings load, when the author's account changes them, when this device does. Until the settings have loaded the account's
 * choice is not known, and the colours the page was opened with (from the mirror) stay: nothing flashes back to the default. It reads the account through `@/theme/accountPalette`
 * and not from the settings store, which is too large to be part of what the page starts with.
 */
export function useAppliedPalette(): void {
  const { palette: account, loaded } = useAccountPalette();
  const device = useDevicePalette();
  useEffect(() => {
    if (!loaded && !device) return;
    applyPalette(effectivePalette(account, device).palette);
  }, [account, loaded, device]);
}
