import { create } from "zustand";
import { persist } from "zustand/middleware";

interface NavGroupsState {
  /** What the author chose for a group of the menu of a book (`open` or `closed`), the same for every book. A group without a choice is as the menu has it (some start closed). */
  choices: Record<string, "open" | "closed">;
  setOpen: (group: string, open: boolean) => void;
}

/** Which groups of the menu of a book the author opened or closed, remembered on this device (`localStorage`): not synced, as the width of a screen is not. */
export const useNavGroupsStore = create<NavGroupsState>()(
  persist(
    (set) => ({
      choices: {},
      setOpen: (group, open) => set((state) => ({ choices: { ...state.choices, [group]: open ? "open" : "closed" } })),
    }),
    {
      name: "narrarium-nav-groups",
      partialize: (state) => ({ choices: state.choices }),
      // What another version, or a hand, left in the storage is read as far as it is a map of names to `open` or `closed`.
      merge: (persisted, current) => {
        const stored = (persisted as { choices?: unknown } | undefined)?.choices;
        const choices: NavGroupsState["choices"] = {};
        if (stored && typeof stored === "object" && !Array.isArray(stored)) {
          for (const [group, value] of Object.entries(stored)) if (value === "open" || value === "closed") choices[group] = value;
        }
        return { ...current, choices };
      },
    },
  ),
);
