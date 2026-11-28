import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Writes what THIS checkout of Narrarium writes to an account repository (GitHub layout) and to a Drive account snapshot, through its own local store
// and serializer. Run inside an old checkout to record what an old writer wrote: NARRARIUM_ACCOUNT_FIXTURE_OUT=<dir> npx vitest run <this file>.
const OUT = process.env.NARRARIUM_ACCOUNT_FIXTURE_OUT;

describe.runIf(Boolean(OUT))("the account data this version writes", () => {
  it("is recorded as a fixture", async () => {
    localStorage.setItem("narrarium-device-id-v1", "device-fixture-writer");
    const { initializeAccountLocalStore, loadLocalAccountSnapshot, saveLocalAssistantSession, saveLocalAccountClipboard } = await import("@/account/accountLocalStore");
    const { serializeAccountRepository, accountSyncEnvelope } = await import("@/account/serialization");
    const { DEFAULT_SETTINGS } = await import("@/types/settings");
    const { emptyCostsFile } = await import("@/costs/model");
    const { createEmptyAssistantSession } = await import("@/assistant/store");

    const settings = {
      ...DEFAULT_SETTINGS,
      defaultGitHubToken: "fixture-github-token",
      ui: { ...DEFAULT_SETTINGS.ui, language: "it", theme: "dark" },
      aiIntegrations: [{ id: "fixture-ai", name: "Fixture AI", provider: "openai", endpoint: "https://ai.example.test/v1", apiKey: "fixture-api-key", chatModels: [{ id: "fixture-model", name: "fixture-model", capabilities: ["default", "copilot", "review"] }] }],
      defaultWritingIntegrationId: "fixture-ai",
      defaultReviewIntegrationId: "fixture-ai",
      books: [
        { id: "book-github", owner: "writer", repo: "novel", name: "Il romanzo", tokenIndex: null, addedAt: "2026-11-01T08:00:00.000Z", activeBranch: "main", exportSettings: { googleDriveFolderId: "device-folder", pdf: true } },
        { id: "book-local", storageMode: "local-only", localRepositoryId: "local-repo", owner: "", repo: "", name: "Quaderno", tokenIndex: null, addedAt: "2026-11-02T08:00:00.000Z" },
      ],
    };
    const costs = { ...emptyCostsFile(), updatedAt: "2026-11-20T09:00:00.000Z" };
    await initializeAccountLocalStore({ settings: settings as never, costs, clipboard: [], chats: [] });

    // Two lossless segments whose identities do not sort in the order they were written (the older one sorts last).
    const older = { format: "narrarium-assistant-chat-segment" as const, version: 1 as const, id: "9b0f6c1e-5a41-4c3e-9d1a-2f7e8c4b6a10", createdAt: "2026-11-20T10:00:00.000Z", messages: [{ id: "m-1", role: "user" as const, text: "Riassumi il primo capitolo." }, { id: "m-2", role: "assistant" as const, text: "Il capitolo apre sul porto." }], attachments: [] };
    const newer = { format: "narrarium-assistant-chat-segment" as const, version: 1 as const, id: "1c7d2e9f-0b3a-4f5e-8a6d-3e9c1b7f5d22", createdAt: "2026-11-21T10:00:00.000Z", previous: { id: older.id, sha256: "a".repeat(64) }, messages: [{ id: "m-3", role: "user" as const, text: "E il secondo?" }], attachments: [] };
    const empty = createEmptyAssistantSession("Capitolo 1");
    const chat = {
      ...empty,
      id: "0f5b8e2a-7c1d-4e3f-9a6b-5d4c3b2a1f00",
      title: "Il porto",
      createdAt: "2026-11-20T09:30:00.000Z",
      updatedAt: "2026-11-21T10:05:00.000Z",
      messages: [{ id: "m-4", role: "assistant" as const, text: "Pronto per il terzo." }],
      losslessSegments: [older, newer],
      losslessArchive: { version: 1 as const, head: { id: newer.id, sha256: "b".repeat(64) }, segmentCount: 2, messageCount: 3, attachmentCount: 0, actionCount: 0, complete: true, missingRanges: [] },
      fileId: "device-file-id",
    };
    await saveLocalAssistantSession(chat as never);
    await saveLocalAccountClipboard([{ id: "clip-1", text: "Una frase da ricordare", at: "2026-11-21T11:00:00.000Z" }] as never);

    const snapshot = await loadLocalAccountSnapshot();
    expect(snapshot).not.toBeNull();
    const repository = await serializeAccountRepository(snapshot!);
    for (const [path, content] of repository.files) {
      const target = join(OUT!, "github", path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const envelope = await accountSyncEnvelope(snapshot!);
    mkdirSync(join(OUT!, "drive"), { recursive: true });
    writeFileSync(join(OUT!, "drive", "account-data.json"), `${JSON.stringify(envelope, null, 2)}\n`);
    expect(repository.manifest.contentHash).toBe(envelope.manifest.contentHash);
  });
});
