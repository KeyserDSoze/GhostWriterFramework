import type { Page } from "@playwright/test";
import { engineModule, type SeedBook } from "./autopilot";

/** A book with nothing but its description and its brief, made in Node by the engine: what the planning of a book starts from. */
export async function describedBook(book: { id: string; repo: string; name: string }, idea: string): Promise<SeedBook> {
  const { writeOutlineBrief } = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: book.name }));
  await writeOutlineBrief(store, { idea, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  return { ...book, files: store.toObject() };
}

/** Every request to GitHub is recorded and refused: the spec says afterwards that none was made. */
export function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}
