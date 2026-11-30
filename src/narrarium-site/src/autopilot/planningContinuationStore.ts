import { create } from "zustand";
import type { AutopilotState } from "narrarium-engine";

export interface PlanningContinuationDecision {
  directorMinimum: number;
  readerMinimum: number;
  wildcardMinimum: number;
  perChapter: boolean;
  wholeBook: boolean;
  prompt: string;
}

interface PlanningContinuationIntent {
  bookId: string;
  state: AutopilotState | null;
  onContinue: (decision: PlanningContinuationDecision) => Promise<boolean>;
}

interface PlanningContinuationState {
  intent: PlanningContinuationIntent | null;
  request: (intent: PlanningContinuationIntent) => void;
  close: () => void;
}

export const usePlanningContinuationStore = create<PlanningContinuationState>((set) => ({
  intent: null,
  request: (intent) => set({ intent }),
  close: () => set({ intent: null }),
}));
