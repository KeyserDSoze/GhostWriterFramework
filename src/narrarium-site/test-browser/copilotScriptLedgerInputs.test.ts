import "fake-indexeddb/auto";
import { afterEach, expect, test } from "vitest";
import { getLocalFile as getLocalFileScoped, putLocalRepository, removeLocalRepository } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { captureImmediateMutation, commitImmediateMutations } from "@/assistant/immediateMutation";
import { planCanonicalScriptMutation } from "@/narrarium/canonicalScriptMutationPlan";
import { buildParagraphScriptArtifact } from "@/narrarium/workspace";
import { useAuthStore } from "@/store/authStore";
import type { BookEntry } from "@/types/settings";
import { putCleanLocalFile } from "./helpers/localRepositorySeed";

// B20 on the Copilot's path: a write of what the script ledger reads that is not a script (a secret) carries the regenerated ledger in the same
// commit, so the ledger never disagrees with the secrets; a book without scripts gets no ledger.

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });
const getLocalFile = (repoIdValue: string, path: string) => getLocalFileScoped(repoIdValue, path, captureRepositoryOperationScope());

let repoId = "";
afterEach(async () => {
  if (repoId) await removeLocalRepository(repoId, captureRepositoryOperationScope());
  repoId = "";
});

const book = { id: "book", owner: "owner", repo: "repo", branch: "main" } as unknown as BookEntry;
const chapter = { path: "chapters/001-one/chapter.md", content: "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n" };
const secret = (revealIn: string) => ({ path: "secrets/door.md", content: `---\ntype: secret\nid: secret:door\ntitle: The Door\nreveal_in: ${revealIn}\n---\n\nThe door is a machine.\n` });

async function repository(files: Array<{ path: string; content: string }>) {
  const repo = await putLocalRepository({ bookId: "book", owner: "owner", repo: "repo", branch: "main", defaultBranch: "main", remoteHeadSha: "head", clonedAt: new Date().toISOString(), cloneComplete: true }, captureRepositoryOperationScope());
  repoId = repo.id;
  for (const file of files) await putCleanLocalFile({ repoId, path: file.path, kind: "text", text: file.content, size: file.content.length });
}

async function writeWithCopilot(path: string, content: string) {
  const snapshot = await captureImmediateMutation({ token: "token", book, branch: "main", path });
  await commitImmediateMutations({ token: "token", book, branch: "main", snapshots: [{ snapshot, content }], message: "Copilot edit" });
}

test("a secret changed by the Copilot carries the script ledger that reads it", async () => {
  const script = buildParagraphScriptArtifact({ chapterSlug: "001-one", number: 1, title: "Opening", paragraphSlug: "001-opening", body: "@scene_goal{Open}\n@pov{character:a}\n@secret{secret:door mode=reveal}\n@writer_truth{The door is a machine.}\n@reader_surface{The door opens.}\n@reveal{It is a machine.}\n@end_secret{}" });
  const initial = await planCanonicalScriptMutation([chapter, secret("chapter:001-one")], [{ path: script.path, content: script.content, expectedCurrentHash: null }]);
  const ledger = initial.mutations.find((mutation) => mutation.path === "state/script-ledger.md")!.content!;
  await repository([chapter, secret("chapter:001-one"), { path: script.path, content: script.content }, { path: "state/script-ledger.md", content: ledger }]);
  expect(ledger).not.toContain("reveal-before-reveal-in");

  await writeWithCopilot("secrets/door.md", secret("chapter:002-later").content);

  const after = (await getLocalFile(repoId, "state/script-ledger.md"))?.text ?? "";
  expect(after).toContain("reveal-before-reveal-in");
  expect(after).toContain("chapter:002-later");
});

test("a book without scripts gets no ledger from a secret the Copilot writes", async () => {
  await repository([chapter, secret("chapter:001-one")]);
  await writeWithCopilot("secrets/door.md", secret("chapter:002-later").content);
  expect((await getLocalFile(repoId, "secrets/door.md"))?.text).toContain("chapter:002-later");
  expect(await getLocalFile(repoId, "state/script-ledger.md")).toBeNull();
});
