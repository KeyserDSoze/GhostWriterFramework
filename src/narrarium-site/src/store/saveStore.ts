import { create } from "zustand";
import { useEffect, useRef } from "react";

export interface PageSaveRegistration {
  /** Whether there are unsaved changes right now. */
  dirty: boolean;
  /** Run the page's save action. */
  save: () => boolean | Promise<boolean>;
}

interface SaveState {
  current: PageSaveRegistration | null;
  setCurrent: (registration: PageSaveRegistration | null) => void;
}

export const useSaveStore = create<SaveState>()((set) => ({
  current: null,
  setCurrent: (registration) => set({ current: registration }),
}));

let activeSave: Promise<boolean> | null = null;
let failure: { message?: string } | null = null;

/** Why the last save the app asked for did not happen: what it said when it threw, and nothing when it only answered that it did not save. `null` after a save that worked. */
export function lastSaveFailure(): { message?: string } | null {
  return failure;
}

/** The page has changes that were not saved. */
export function hasUnsavedEdits(): boolean {
  return useSaveStore.getState().current?.dirty === true;
}

/** Trigger the active page's save action (used by Ctrl+S and the context menu). */
export async function triggerCurrentSave(): Promise<boolean> {
  const current = useSaveStore.getState().current;
  if (!current || !current.dirty) return true;
  if (activeSave) return activeSave;
  activeSave = Promise.resolve(current.save())
    .then((result) => { failure = result === true ? null : {}; return result === true; })
    .catch((error: unknown) => { failure = { message: error instanceof Error ? error.message : String(error) }; return false; })
    .finally(() => { activeSave = null; });
  return activeSave;
}

/**
 * Register the current page's save action so global shortcuts and the context menu
 * can invoke it. The latest onSave is kept in a ref so re-renders don't thrash the store.
 */
export function useRegisterPageSave(registration: { dirty: boolean; enabled?: boolean; onSave: () => boolean | Promise<boolean> }) {
  const { dirty, enabled = true, onSave } = registration;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    if (!enabled) {
      useSaveStore.getState().setCurrent(null);
      return;
    }
    const save = () => onSaveRef.current();
    useSaveStore.getState().setCurrent({ dirty, save });
    return () => {
      useSaveStore.setState((state) => (state.current?.save === save ? { current: null } : state));
    };
  }, [dirty, enabled]);
}
