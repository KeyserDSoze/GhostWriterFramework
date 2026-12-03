import { useSyncExternalStore } from "react";

/**
 * What the account's settings say about the colours of the app, as far as the page needs to know to wear them. The settings store is a large module that the app loads after its first
 * screen (it is not part of the code the page starts with); this small one is, and the store tells it (`@/store/settingsStore` publishes into it as it loads and as it changes). Until
 * the settings have loaded the account's choice is not known: `loaded` is false.
 */
export interface AccountPaletteState { palette: unknown; loaded: boolean }

let current: AccountPaletteState = { palette: undefined, loaded: false };
const listeners = new Set<() => void>();

export function publishAccountPalette(palette: unknown, loaded: boolean): void {
  if (current.palette === palette && current.loaded === loaded) return;
  current = { palette, loaded };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAccountPalette(): AccountPaletteState {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
