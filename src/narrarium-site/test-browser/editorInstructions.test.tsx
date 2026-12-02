import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readInstructions } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// B32/B33 where the prose is written by hand: the chapter page and the scene page show the author's persistent instructions that hold for the unit (its own
// and those it inherits from the book and the chapter), and add one for the unit itself, saved in `editorial/instructions.md` with the unit's stable ref.

const mocks = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});

import i18n from "@/i18n";
import "@/i18n/environments";
import EditorInstructions from "@/components/environment/EditorInstructions";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const SCENE = { path: "chapters/002-pier/001-quay.md", uid: "sc-aaaaaaaaaaaa" };
const CHAPTER = { slug: "002-pier", uid: "ch-222222222222", paragraphs: [SCENE] };
const FILE = [
  "---",
  "type: instructions",
  "instructions:",
  "  - id: in-001",
  "    scope: book",
  "    text: No flashbacks in this book.",
  "    status: active",
  "    by: author",
  "    created: 2026-12-01T10:00:00.000Z",
  "    updated: 2026-12-01T10:00:00.000Z",
  "    rev: 1",
  "  - id: in-002",
  "    scope: prose",
  "    target: chapter:ch-222222222222",
  "    text: Present tense in this chapter.",
  "    status: active",
  "    by: author",
  "    created: 2026-12-01T10:00:00.000Z",
  "    updated: 2026-12-01T10:00:00.000Z",
  "    rev: 1",
  "  - id: in-003",
  "    scope: chapter",
  "    target: chapter:3",
  "    text: Only for chapter three.",
  "    status: active",
  "    by: author",
  "    created: 2026-12-01T10:00:00.000Z",
  "    updated: 2026-12-01T10:00:00.000Z",
  "    rev: 1",
  "---",
  "",
].join("\n");

beforeAll(() => polyfillRadix());
afterEach(cleanup);

describe("the instructions of a unit in the editors of the prose (B32)", () => {
  it("on the scene page: shows what holds for the scene and saves a new instruction of the scene with its uid", async () => {
    mocks.store = new MemoryBookStore({ "editorial/instructions.md": FILE });
    render(<EditorInstructions book={BOOK} branch="main" chapter={CHAPTER} paragraph={SCENE} label="Scene 1 — Quay" />);
    await waitFor(() => expect(screen.getByText("No flashbacks in this book.")).toBeTruthy());
    expect(screen.getByText("Present tense in this chapter.")).toBeTruthy();
    expect(screen.queryByText("Only for chapter three.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("environments.instructions.addFor", { unit: "Scene 1 — Quay" }) }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Mira counts the boats." } });
    fireEvent.click(screen.getByRole("button", { name: t("environments.instructions.save") }));
    await waitFor(() => expect(readInstructions(mocks.store.files.get("editorial/instructions.md")).value.instructions.find((item) => item.text === "Mira counts the boats.")).toMatchObject({ scope: "scene", target: "scene:sc-aaaaaaaaaaaa" }));
  });

  it("on the chapter page: the instructions of the chapter's prose are its own", async () => {
    mocks.store = new MemoryBookStore({ "editorial/instructions.md": FILE });
    const { container } = render(<EditorInstructions book={BOOK} branch="main" chapter={CHAPTER} label="Chapter 2 — Pier" />);
    await waitFor(() => expect(screen.getByText("Present tense in this chapter.")).toBeTruthy());
    expect(container.querySelector('[data-unit-instructions="chapter:ch-222222222222"]')).toBeTruthy();
    expect(container.querySelector('[data-instruction="in-002"]')?.getAttribute("data-inherited")).toBeNull();
  });
});
