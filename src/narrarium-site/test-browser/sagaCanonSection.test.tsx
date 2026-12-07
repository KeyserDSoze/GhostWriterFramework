import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addBookToSaga, newSagaManifest, serializeSagaManifest } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/sagaCanon";
import { SagaCanonSection } from "@/components/outline/bible/SagaCanonSection";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

// The Story Bible of a volume shows the canon it inherits from its saga, each entry with where it lives, and the conflicts the author settles;
// a book without a saga shows nothing of it (A04, A05).

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const SG = "sg-aaaaaaaaaaaa";
const BK = "bk-111111111111";
const NOW = new Date("2026-12-01T10:00:00.000Z");

async function sagaWithVolume() {
  let manifest = newSagaManifest({ title: "The Glass Cycle", language: "en", uid: SG });
  manifest = addBookToSaga(manifest, { ref: `book:${BK}`, title: "The Harbor", publicationOrder: 1 }, NOW).manifest;
  const saga = await createLocalOnlyBook("The Glass Cycle", [
    { path: "saga.md", content: serializeSagaManifest(manifest) },
    { path: "characters/orrin.md", content: "---\ntype: character\nid: character:orrin\nname: Orrin Hale\nsummary: The keeper of the wall.\n---\n" },
    { path: "characters/mira.md", content: "---\ntype: character\nid: character:mira\nname: Mira Vale\n---\n" },
  ]);
  const volume = await createLocalOnlyBook("The Harbor", [
    { path: "characters/mira.md", content: "---\ntype: character\nid: character:mira\nname: Mira Vale\nsummary: A second Mira.\n---\n" },
  ]);
  // The volume names its saga in book.md, as the saga page writes it.
  const { createBrowserBookStore } = await import("@/autopilot/browserStore");
  const store = createBrowserBookStore(volume.book, volume.branch);
  const bookMd = (await store.read("book.md"))!;
  await store.commit([{ path: "book.md", content: bookMd.content.replace(/^---\n/, `---\nuid: ${BK}\nsaga: saga:${SG}\n`), expectedHash: bookMd.hash }], "join");
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [{ ...saga.book, kind: "saga" }, { ...volume.book, sagaId: saga.book.id }] } });
  return { saga, volume };
}

beforeEach(async () => {
  await resetLocalWorkspace();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the canon a volume inherits from its saga (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("lists the saga's entries with where they live, and the conflicts for the author", async () => {
    const { volume } = await sagaWithVolume();
    render(<SagaCanonSection book={volume.book} branch={volume.branch} refreshKey="1" language={language} />);
    expect(await screen.findByText("Orrin Hale")).toBeInTheDocument();
    expect(screen.getByText(t("sagaCanon.from", { saga: "The Glass Cycle" }))).toBeInTheDocument();
    expect(await screen.findByText(t("sagaCanon.conflicts"))).toBeInTheDocument();
    // It is an advanced part: closed, with what it holds said in its summary.
    const details = document.querySelector<HTMLDetailsElement>("[data-saga-canon]")!;
    expect(details.tagName).toBe("DETAILS");
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")).toHaveTextContent(/The Glass Cycle/);
  });

  it("never opens a saga the book names but the library does not hold, nor one whose manifest is another (A06)", async () => {
    const { saga, volume } = await sagaWithVolume();
    // The book names a saga by a uid no saga of this library carries: nothing is opened, nothing is shown.
    const { createBrowserBookStore } = await import("@/autopilot/browserStore");
    const store = createBrowserBookStore(volume.book, volume.branch);
    const bookMd = (await store.read("book.md"))!;
    await store.commit([{ path: "book.md", content: bookMd.content.replace(`saga: saga:${SG}`, "saga: saga:sg-zzzzzzzzzzzz"), expectedHash: bookMd.hash }], "manipulated");
    const { openSagaOfBook } = await import("@/saga/sagaOpen");
    expect(await openSagaOfBook(store)).toBeNull();
    const { container } = render(<SagaCanonSection book={volume.book} branch={volume.branch} refreshKey="2" language={language} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(container.textContent).toBe("");
    // A saga entry that is not of kind saga in the library is never opened as one, whatever its files say.
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [{ ...saga.book }, { ...volume.book }] } });
    const restored = (await store.read("book.md"))!;
    await store.commit([{ path: "book.md", content: restored.content.replace("saga: saga:sg-zzzzzzzzzzzz", `saga: saga:${SG}`), expectedHash: restored.hash }], "back");
    expect(await openSagaOfBook(store)).toBeNull();
  });

  it("shows nothing for a book without a saga", async () => {
    const plain = await createLocalOnlyBook("Alone");
    const { container } = render(<SagaCanonSection book={plain.book} branch={plain.branch} refreshKey="1" language={language} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(container.textContent).toBe("");
  });
});
