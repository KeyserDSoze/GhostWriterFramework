import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMarkdown } from "narrarium-engine";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setFallbackAcknowledgementAccountScope } from "@/assistant/fallbackDisclosure";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { assertProvidersClean, createFakeProvider, toolReply, type ProviderCall } from "./helpers/fakeProvider";
import { chatModel, compatible, endpointsOf, settingsOf } from "./helpers/aiFixtures";

const mocks = vi.hoisted(() => ({
  local: null as null | { book: unknown; structure: unknown; branch: string },
  reload: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({
  useBookStructure: () => ({ book: mocks.local?.book ?? null, structure: mocks.local?.structure ?? null, loading: false, error: undefined, reload: mocks.reload }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.local?.branch ?? "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { DeepResearchPage } from "@/pages/DeepResearchPage";

// The Deep Research page with the researchers and their modes (B38, B40, B44): the author chooses a researcher and a mode, sees why a mode or a
// provider cannot be used here (a browser and Brave; AI-only with only models that browse), and an AI-only research reaches no research host and is
// saved in the book's archive labelled as not verified. Faked at the boundary: the AI provider's HTTP and the research hosts.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
let local: LocalFirstBook;
let researchHosts: string[];

function reply(call: ProviderCall): Response {
  if (call.body?.tools?.[0]?.function?.name === "research_ai_only") return toolReply({ title: "Meals in Judea", answer: "The main meal was probably in the evening.", claims: [{ text: "The main meal was in the evening.", kind: "hypothesis" }], uncertainties: ["Practice varied."], to_verify: ["Rabbinic sources."] });
  return toolReply({ queries: ["x"] });
}

async function openPage(settings: AppSettings) {
  useSettingsStore.setState({ settings });
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "book.md", content: "---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: en\ncanon: draft\n---\n\n# Book\n" }]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/research`]}>
      <Routes><Route path="/app/books/:bookId/research" element={<DeepResearchPage />} /></Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: t("research.new") }));
  const form = await screen.findByRole("region", { name: t("research.newTitle") }, { timeout: 20_000 });
  return { form, mode: await within(form).findByLabelText(t("researchRun.mode"), {}, { timeout: 20_000 }) };
}

function stub(settings: AppSettings) {
  const ai = createFakeProvider(endpointsOf((settings.aiIntegrations ?? []).map((integration) => ({ integration, endpoint: { id: integration.id, apiKey: integration.apiKey, base: integration.endpoint!, auth: "bearer" as const } }))), reply);
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname.endsWith(".example.test")) return ai.fetch(input, init);
    researchHosts.push(url.hostname);
    throw new TypeError("Failed to fetch");
  }) as typeof fetch);
  return ai;
}

beforeEach(async () => {
  await resetLocalWorkspace();
  researchHosts = [];
  mocks.reload.mockReset();
  mocks.toast.mockReset();
  setFallbackAcknowledgementAccountScope(localWorkspaceScope());
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setFallbackAcknowledgementAccountScope(null);
  assertProvidersClean();
});

describe("researching from the Deep Research page", () => {
  it("offers the researchers and their modes, and says why Brave cannot be used from the browser", async () => {
    const settings = settingsOf([compatible("plain", [chatModel("gpt-4.1")])]);
    stub(settings);
    const { form, mode } = await openPage(settings);
    const researcher = within(form).getByLabelText(t("researchRun.researcher"));
    expect(within(researcher).getAllByRole("option").map((option) => option.textContent)).toContain("General researcher / Deep Research");
    expect(within(researcher).getByRole("option", { name: t("researchRun.researcherOff", { name: "Historian" }) })).toBeDisabled();
    expect(within(mode).getAllByRole("option").every((option) => !(option as HTMLOptionElement).disabled)).toBe(true);
    expect(within(form).getByText(t("researchRun.pagesNotRead"))).toBeInTheDocument();
    expect(within(form).getByText(`${t("researchers.providers.brave")}: ${t("researchers.policy.hostReason.brave")}`)).toBeInTheDocument();
    expect(within(form).getByRole("link", { name: t("researchRun.manageResearchers") })).toHaveAttribute("href", `/app/books/${local.book.id}/researchers`);
  });

  it("an AI-only research asks no research host, and is saved in the archive labelled as not verified", async () => {
    const settings = settingsOf([compatible("plain", [chatModel("gpt-4.1")])]);
    const ai = stub(settings);
    const { form, mode } = await openPage(settings);
    fireEvent.change(mode, { target: { value: "ai-only" } });
    expect(within(form).getByText(t("researchRun.aiOnlyNote"))).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText(t("research.queryLabel")), { target: { value: "When was the main meal in Judea?" } });
    fireEvent.click(within(form).getByRole("button", { name: t("research.runResearch") }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Meals in Judea" })), { timeout: 20_000 });
    expect(researchHosts).toEqual([]);
    expect(ai.calls).toHaveLength(1);
    const paths = (await createBrowserBookStore(local.book, local.branch).list()).map((entry) => entry.path).filter((path) => path.startsWith("research/"));
    expect(paths).toHaveLength(1);
    const report = (await createBrowserBookStore(local.book, local.branch).read(paths[0]))!.content;
    expect(parseMarkdown(report).frontmatter).toMatchObject({ mode: "ai-only", verified: false, origin: "author", researcher: "researcher:deep-research" });
    expect(report).toMatch(/not verified against external sources/);
  });

  it("with only a model that browses the web, AI-only is offered disabled with its reason", async () => {
    const settings = settingsOf([compatible("web", [chatModel("gpt-4o-search-preview")])]);
    stub(settings);
    const { mode } = await openPage(settings);
    const aiOnly = within(mode).getByRole("option", { name: t("researchRun.modeUnavailable", { mode: t("researchers.modes.ai-only"), reason: t("researchers.policy.hostReason.aiOnly") }) });
    expect(aiOnly).toBeDisabled();
  });
});
