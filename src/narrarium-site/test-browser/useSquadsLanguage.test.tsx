import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";

// Defect: the built-in squads were read in the language of the BOOK, so an Italian interface on a book in English showed English names and descriptions.

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: { id: "b" }, structure: { language: "en", loadedBranch: "main" } }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main" }) }));
vi.mock("@/autopilot/browserStore", () => ({ createBrowserBookStore: () => new MemoryBookStore({}) }));

import i18n from "@/i18n";
import { useSquads } from "@/squads/useSquads";

describe("useSquads speaks the interface's language", () => {
  beforeEach(async () => { await i18n.changeLanguage("it"); });

  it("offers the built-ins in Italian in an Italian interface, whatever the language of the book", async () => {
    const { result } = renderHook(() => useSquads("b"));
    await waitFor(() => expect(result.current.loaded).not.toBeNull());
    const squads = result.current.loaded!.squads;
    expect([...new Set(squads.map((squad) => squad.name))]).toEqual(["Completa", "Leggera", "Minima"]);
    expect(squads.every((squad) => /Tutta la stanza|Solo il|fa il progetto|fa gli Script|fa la scrittura/.test(squad.description))).toBe(true);
  });

  it("offers them in English in an English interface", async () => {
    await i18n.changeLanguage("en");
    const { result } = renderHook(() => useSquads("b"));
    await waitFor(() => expect(result.current.loaded).not.toBeNull());
    expect([...new Set(result.current.loaded!.squads.map((squad) => squad.name))]).toEqual(["Complete", "Light", "Minimal"]);
  });
});
