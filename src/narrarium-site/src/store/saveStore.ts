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
  parts: Record<string, PageSaveRegistration>;
  setCurrent: (registration: PageSaveRegistration | null) => void;
  setPart: (id: string, registration: PageSaveRegistration | null) => void;
}

export const useSaveStore = create<SaveState>()((set) => ({
  current: null,
  parts: {},
  setCurrent: (registration) => set({ current: registration }),
  setPart: (id, registration) => set((state) => {
    const parts = { ...state.parts };
    if (registration) parts[id] = registration;
    else delete parts[id];
    return { parts };
  }),
}));

let activeSave: Promise<boolean> | null = null;
let failure: { message?: string } | null = null;

/** Why the last save the app asked for did not happen: what it said when it threw, and nothing when it only answered that it did not save. `null` after a save that worked. */
export function lastSaveFailure(): { message?: string } | null {
  return failure;
}

/** Mark the active page save clean before an action navigates away after consuming its form. */
export function markCurrentPageSaveClean(): void {
  useSaveStore.setState((state) => state.current ? { current: { ...state.current, dirty: false } } : state);
}

/** The page has changes that were not saved. */
export function hasUnsavedEdits(): boolean {
  const state = useSaveStore.getState();
  return state.current?.dirty === true || Object.values(state.parts).some((part) => part.dirty);
}

/** Trigger the active page's save action (used by Ctrl+S and the context menu). */
export async function triggerCurrentSave(): Promise<boolean> {
  const state = useSaveStore.getState();
  const saves = [state.current, ...Object.values(state.parts)].filter((part): part is PageSaveRegistration => Boolean(part?.dirty));
  if (!saves.length) return true;
  if (activeSave) return activeSave;
  activeSave = (async () => {
    let result = true;
    let firstError: unknown;
    for (const part of saves) {
      try {
        if (!(await part.save())) result = false;
      } catch (error) {
        result = false;
        firstError ??= error;
      }
    }
    failure = result ? null : firstError ? { message: firstError instanceof Error ? firstError.message : String(firstError) } : {};
    return result;
  })()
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

/** A second save surface on the same page, for an editor that owns a separate file or action (for example an Autopilot rule). */
export function useRegisterPageSavePart(id: string, registration: { dirty: boolean; enabled?: boolean; onSave: () => boolean | Promise<boolean> }) {
  const { dirty, enabled = true, onSave } = registration;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  useEffect(() => {
    if (!enabled) {
      useSaveStore.getState().setPart(id, null);
      return;
    }
    const save = () => onSaveRef.current();
    useSaveStore.getState().setPart(id, { dirty, save });
    return () => useSaveStore.getState().setPart(id, null);
  }, [dirty, enabled, id]);
}
