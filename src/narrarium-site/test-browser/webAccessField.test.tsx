import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pickAiRuntimeConfig, withoutBrowsingModels } from "narrarium-engine";
import i18n from "@/i18n";
import { WebAccessField } from "@/components/settings/WebAccessField";
import { browserResearchHost } from "@/research/engine";
import { DEFAULT_SETTINGS, type AppSettings, type ChatModel } from "@/types/settings";
import { polyfillRadix } from "./helpers/radix";

// The author's declaration of a model that searches the web on its own (B41): set on the model's card of AI Integrations, kept by the configuration the
// engine reads, and honoured by an AI-only research — such a model is never a candidate of one, whatever its name says.

polyfillRadix();
afterEach(() => cleanup());

function settingsWith(model: Partial<ChatModel>): AppSettings {
  return { ...DEFAULT_SETTINGS, aiIntegrations: [{ id: "gw", name: "Gateway", provider: "openai", endpoint: "https://gateway.example.com/v1", apiKey: "sk-test", chatModels: [{ id: "m", name: "house-model", capabilities: ["deep-research"], ...model }] }] } as AppSettings;
}

/** Opens the select from the keyboard (the arrow), moves to the option by its name and takes it with Enter; the options are gone once it closes. */
async function choose(trigger: HTMLElement, option: string) {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const item = await screen.findByRole("option", { name: option });
  fireEvent.keyDown(item, { key: "Enter" });
  await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument());
}

describe.each(["en", "it"] as const)("the declaration of a model that searches the web (%s)", (language) => {
  it("says what the name tells, and gives the author's word", async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    const onChange = vi.fn();
    const { rerender } = render(<WebAccessField model={{ name: "gpt-4o-search-preview" }} onChange={onChange} />);
    // The card's own select: no option is in the page while it is closed (the other fields of a model are found by their options).
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: new RegExp(i18n.t("webAccess.label")) });
    expect(select).toHaveTextContent(i18n.t("webAccess.auto"));
    expect(screen.getByText(new RegExp(i18n.t("webAccess.byName")))).toBeTruthy();
    await choose(select, i18n.t("webAccess.none"));
    expect(onChange).toHaveBeenLastCalledWith("none");
    rerender(<WebAccessField model={{ name: "gpt-4o-search-preview", webAccess: "none" }} onChange={onChange} />);
    await choose(screen.getByRole("combobox", { name: new RegExp(i18n.t("webAccess.label")) }), i18n.t("webAccess.auto"));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    cleanup();
    render(<WebAccessField model={{ name: "house-model", webAccess: "native" }} onChange={onChange} />);
    expect(screen.getByRole("combobox")).toHaveTextContent(i18n.t("webAccess.native"));
  });
});

describe("what an AI-only research does with it", () => {
  it("keeps the declaration in the engine's configuration and leaves a declared model out of an AI-only research", () => {
    const declared = settingsWith({ webAccess: "native" });
    expect(pickAiRuntimeConfig(declared).aiIntegrations[0].chatModels[0].webAccess).toBe("native");
    expect(withoutBrowsingModels(declared).settings.aiIntegrations?.[0]?.chatModels ?? []).toEqual([]);
    expect(browserResearchHost(declared).noWebAi, "no model without the web: the AI-only mode is not offered").toBe(false);
    // A model whose name says it browses, declared as not browsing by the author: kept.
    const cleared = settingsWith({ name: "sonar-house", webAccess: "none" });
    expect(withoutBrowsingModels(cleared).settings.aiIntegrations?.[0]?.chatModels?.map((model) => model.name)).toEqual(["sonar-house"]);
    expect(browserResearchHost(cleared).noWebAi).toBe(true);
  });
});
