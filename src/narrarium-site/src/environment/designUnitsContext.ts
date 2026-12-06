import { createContext } from "react";
import type { OutlineChapterEntry } from "narrarium-engine";
import type { BookUnits } from "@/environment/useBookUnits";

/**
 * The entries of the Synopsis and the units of Design as the Planning page already reads them (its editor's entries, its ledgers and drafts of the
 * Synopsis): the card that approves the entries uses them inside the page (the Synopsis, the Studio), so that a long Synopsis is read once and the card
 * says what the entries say; outside it (the hub of Scripting) the card reads them itself.
 */
export interface SharedDesignUnits {
  entries: readonly OutlineChapterEntry[];
  /** The entries are read (the editor has its snapshot). */
  ready: boolean;
  /** Read with the drafts of the Synopsis (`useBookUnits(source, { drafts: true })`). */
  units: BookUnits;
}

export const DesignUnitsContext = createContext<SharedDesignUnits | null>(null);
