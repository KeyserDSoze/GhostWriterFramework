import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({
  server: null as unknown as { verified: () => unknown; calls: string[] },
  local: null as unknown,
}));

vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: vi.fn() }) }));
vi.mock("@/autopilot/serverIdentity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/serverIdentity")>()),
  verifiedServer: async () => mocks.server.verified(),
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { autopilotRuntime, describeAutopilotError } from "@/autopilot/runtime";
import { AutopilotCampaignRefusedError } from "@/autopilot/campaign";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { FakeBookServer } from "./helpers/fakeBookServer";

const T0 = "2026-11-26T10:00:00.000Z";
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: T0 };

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  localStorage.clear();
  mocks.local = new MemoryBookStore();
  mocks.server = new FakeBookServer();
  useAutopilotStore.setState({ views: { [BOOK.id]: emptyView(BOOK.id) } });
});

afterEach(() => {
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  autopilotRuntime.ensureServerStream();
  useAutopilotStore.setState({ views: {}, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

describe("«Review the book again» through the runtime of the autopilot", () => {
  it("in this browser: the engine's refusal of a book that is not finished comes back with its code, in the author's words", async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
    const refused = await autopilotRuntime.reviewBook(BOOK.id, { targetScore: 8 }).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AutopilotCampaignRefusedError);
    expect((refused as AutopilotCampaignRefusedError).code).toBe("not_finished");
    expect(describeAutopilotError(refused)).toBe(i18n.t("autopilot.campaign.errors.not_finished"));
  });

  it("in this browser: a decision about corrections when none waits for it is refused by the engine, with its code, in the author's words", async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
    const refused = await autopilotRuntime.decideBookCorrections(BOOK.id, { round: 1, action: "apply" }).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AutopilotCampaignRefusedError);
    expect((refused as AutopilotCampaignRefusedError).code).toBe("no_proposal");
    expect(describeAutopilotError(refused)).toBe(i18n.t("autopilot.campaign.errors.no_proposal"));
  });
});
