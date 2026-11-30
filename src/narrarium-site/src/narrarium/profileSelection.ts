import { parseDocument, stringify } from "yaml";
import { captureImmediateMutation, commitImmediateMutation } from "@/assistant/immediateMutation";
import type { BookEntry } from "@/types/settings";

export type BookProfileSelectionKey = "director_profile" | "brainstormer_profile" | "evaluation_style";

export async function setBookProfileSelection(input: {
  token: string;
  book: BookEntry;
  branch: string;
  key: BookProfileSelectionKey;
  profileId: string;
}): Promise<void> {
  const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: "book.md" });
  const match = snapshot.content ? /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(snapshot.content) : null;
  const frontmatter = match ? ((parseDocument(match[1]).toJSON() as Record<string, unknown> | null) ?? {}) : {};
  frontmatter[input.key] = input.profileId;
  await commitImmediateMutation({
    token: input.token,
    book: input.book,
    branch: input.branch,
    snapshot,
    content: `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${(match?.[2] ?? "").trim()}\n`,
    message: `Select ${input.profileId}`,
  });
}
