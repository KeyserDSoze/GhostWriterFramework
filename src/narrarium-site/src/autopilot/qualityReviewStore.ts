import { create } from "zustand";
import type { AuthorReviewRequest, AutopilotState } from "narrarium-engine";

export interface QualityReviewIntent {
  bookId: string;
  state: AutopilotState;
  request: AuthorReviewRequest;
  onContinue: (input: { action: "retry" | "override"; prompt: string; note: string }) => Promise<boolean>;
}

interface QualityReviewState {
  intent: QualityReviewIntent | null;
  request: (intent: QualityReviewIntent) => void;
  close: () => void;
}

export const useQualityReviewStore = create<QualityReviewState>((set) => ({
  intent: null,
  request: (intent) => set({ intent }),
  close: () => set({ intent: null }),
}));
