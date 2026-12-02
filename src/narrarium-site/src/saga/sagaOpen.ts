import { SAGA_FILE, bookSagaRef, readSagaManifest, type BookStore, type SagaManifest } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { isSagaEntry } from "@/saga/sagaCatalog";
import { workingCopyBranch } from "@/saga/sagaPorts";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

/**
 * The saga a book names (`saga: saga:<uid>` of its book.md), opened the only way the app trusts: a saga of this library, from its working copy
 * on this device, whose manifest carries that uid. Never guessed from the files; `null` for a book without a saga, or a saga this device
 * cannot open.
 */
export async function openSagaOfBook(bookStore: BookStore): Promise<{ store: BookStore; manifest: SagaManifest; entry: BookEntry } | null> {
  const ref = bookSagaRef((await bookStore.read("book.md").catch(() => null))?.content);
  return ref ? openSagaByRef(ref) : null;
}

/** The saga with this reference (`saga:<uid>`), opened as `openSagaOfBook` says. */
export async function openSagaByRef(ref: string): Promise<{ store: BookStore; manifest: SagaManifest; entry: BookEntry } | null> {
  const uid = ref.replace(/^saga:/, "");
  for (const entry of useSettingsStore.getState().settings.books.filter((candidate) => isSagaEntry(candidate))) {
    const branch = await workingCopyBranch(entry);
    if (!branch) continue;
    const store = createBrowserBookStore(entry, branch);
    const file = await store.read(SAGA_FILE).catch(() => null);
    if (!file) continue;
    const manifest = readSagaManifest(file.content).value;
    if (manifest.uid === uid) return { store, manifest, entry };
  }
  return null;
}
