import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => undefined), toast: vi.fn(), syncStatus: "idle" as string }));

vi.mock("@/drive/useSettings", () => ({
  useSettings: () => ({ load: async () => undefined, save: mocks.save, resolveOfflineConflict: async () => undefined, syncStatus: mocks.syncStatus, lastSynced: null }),
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import "@/i18n/appearance";
import { AppearanceSettingsBody } from "@/components/settings/AppearanceSettingsBody";
import { MobileSidebar, Sidebar } from "@/components/layout/Sidebar";
import { SettingsPage } from "@/pages/SettingsPage";
import { useSettingsStore } from "@/store/settingsStore";
import { DEVICE_PALETTE_KEY, derivePalette, type StoredPalette } from "@/theme/palette";
import { readDevicePalette, writeDevicePalette, type DevicePalette } from "@/theme/paletteStore";
import { COLOUR_PRESETS } from "@/theme/palettePresets";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { polyfillRadix } from "./helpers/radix";
import { accessibilityProblems } from "./helpers/a11y";

// Settings › Appearance: the three states of the colours of a device (the default ones, the account's, this device's own), the editor with its two pickers, what each button writes and
// where, the preview of both themes, the status line, and the way into the page.

type Language = "en" | "it";
type Which = "primary" | "secondary";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

const ACCOUNT: StoredPalette = { primary: "#6d28d9", secondary: "#db2777" };
const OWN: StoredPalette = { primary: "#0f766e" };

async function showBody({ account, device, language = "en" }: { account?: StoredPalette; device?: DevicePalette; language?: Language } = {}) {
  await i18n.changeLanguage(language);
  localStorage.clear();
  if (device) writeDevicePalette(device);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language, ...(account ? { palette: account } : {}) } }, cloudLoaded: true });
  return render(<AppearanceSettingsBody />);
}

const radio = (key: "default" | "account" | "device") => screen.getByRole("radio", { name: t(`appearance.source.${key}.title`) }) as HTMLInputElement;
const colourName = (which: Which) => t(`appearance.colours.${which}.name`);
const picker = (which: Which) => screen.getByRole("group", { name: colourName(which) });
const hexOf = (which: Which) => within(picker(which)).getByRole("textbox", { name: t("appearance.picker.named", { field: t("appearance.picker.hex"), colour: colourName(which) }) }) as HTMLInputElement;
const setHex = (which: Which, value: string) => fireEvent.change(hexOf(which), { target: { value } });
const useDefaultOf = (which: Which) => within(picker(which)).getByRole("button", { name: t("appearance.picker.named", { field: t("appearance.picker.useDefault"), colour: colourName(which) }) });
const apply = () => screen.getByRole("button", { name: t("appearance.editor.apply") });
const clearButton = () => screen.queryByRole("button", { name: t("appearance.editor.clear") });
const editor = (scope: "account" | "device") => screen.queryByRole("region", { name: t(`appearance.editor.${scope}Title`) });
const status = () => screen.getByRole("status");
const preview = (theme: "light" | "dark") => screen.getByRole("group", { name: t("appearance.preview.label", { theme: t(theme === "light" ? "appearance.preview.themeLight" : "appearance.preview.themeDark") }) });
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };
const settingsNow = () => useSettingsStore.getState().settings;
const deviceRecord = () => { const raw = localStorage.getItem(DEVICE_PALETTE_KEY); return raw ? JSON.parse(raw) : null; };

vi.setConfig({ testTimeout: 60_000 });
beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  mocks.syncStatus = "idle";
  mocks.save.mockReset();
  mocks.save.mockResolvedValue(undefined);
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, cloudLoaded: false, offlineConflict: null });
  await i18n.changeLanguage("en");
});

describe("the three states of the colours of a device", () => {
  it("with nothing chosen anywhere the default colours are selected, there is no editor, and the account option says it has no colours", async () => {
    await showBody();
    expect(screen.getByRole("radiogroup", { name: t("appearance.source.legend") })).toBeInTheDocument();
    expect([radio("default").checked, radio("account").checked, radio("device").checked]).toEqual([true, false, false]);
    expect(editor("account")).toBeNull();
    expect(editor("device")).toBeNull();
    expect(radio("account")).toHaveAccessibleDescription(new RegExp(t("appearance.source.account.none")));
    for (const key of ["default", "account", "device"] as const) expect(radio(key)).toHaveAccessibleDescription(new RegExp(t(`appearance.source.${key}.description`)));
    expect(screen.queryByRole("button", { name: t("appearance.editor.apply") })).toBeNull();
  });

  it("the colours of the account are the selected state when it has some, shown as two swatches with their codes, and the editor holds them", async () => {
    await showBody({ account: ACCOUNT });
    expect([radio("default").checked, radio("account").checked, radio("device").checked]).toEqual([false, true, false]);
    const option = radio("account").closest("label")!;
    expect(option.querySelectorAll("[data-colour-swatch]")).toHaveLength(2);
    expect(within(option).getByText(t("appearance.source.account.swatch", { name: colourName("primary"), hex: "#6d28d9" }))).toBeInTheDocument();
    expect(within(option).getByText(t("appearance.source.account.swatch", { name: colourName("secondary"), hex: "#db2777" }))).toBeInTheDocument();
    expect(within(option).queryByText(t("appearance.source.account.none"))).toBeNull();
    expect(editor("account")).not.toBeNull();
    expect(editor("device")).toBeNull();
    expect([hexOf("primary").value, hexOf("secondary").value]).toEqual(["#6d28d9", "#db2777"]);
    expect(apply()).toBeDisabled();
  });

  it("only one colour in the account shows one swatch", async () => {
    await showBody({ account: { secondary: "#db2777" } });
    expect(radio("account").closest("label")!.querySelectorAll("[data-colour-swatch]")).toHaveLength(1);
  });

  it("the colours of this device are the selected state when it has its own, and the editor holds them, not the account's", async () => {
    await showBody({ account: ACCOUNT, device: { mode: "custom", palette: OWN } });
    expect([radio("default").checked, radio("account").checked, radio("device").checked]).toEqual([false, false, true]);
    expect(editor("device")).not.toBeNull();
    expect(editor("account")).toBeNull();
    expect(hexOf("primary").value).toBe("#0f766e");
    expect(hexOf("secondary").value).toBe("");
  });

  it("a device on the default colours has them selected even though the account has colours, and no editor", async () => {
    await showBody({ account: ACCOUNT, device: { mode: "default" } });
    expect([radio("default").checked, radio("account").checked, radio("device").checked]).toEqual([true, false, false]);
    expect(editor("account")).toBeNull();
    expect(editor("device")).toBeNull();
  });
});

describe("choosing a state", () => {
  it("the default colours, when the account has colours, are the choice of this device alone: the account is not touched", async () => {
    await showBody({ account: ACCOUNT });
    const before = settingsNow();
    await press(radio("default"));
    expect(deviceRecord()).toEqual({ mode: "default" });
    expect(settingsNow()).toBe(before);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(radio("default").checked).toBe(true);
    expect(editor("account")).toBeNull();
    expect(status()).toHaveTextContent(t("appearance.status.default"));
  });

  it("the default colours, when the account has none, only take back what this device had chosen", async () => {
    await showBody({ device: { mode: "custom", palette: OWN } });
    await press(radio("default"));
    expect(localStorage.getItem(DEVICE_PALETTE_KEY)).toBeNull();
    expect(readDevicePalette()).toBeNull();
    expect(radio("default").checked).toBe(true);
    expect(status()).toHaveTextContent(t("appearance.status.default"));
  });

  it("the account's colours make this device follow the account again: its own choice is taken away, nothing else is written", async () => {
    await showBody({ account: ACCOUNT, device: { mode: "custom", palette: OWN } });
    const before = settingsNow();
    await press(radio("account"));
    expect(localStorage.getItem(DEVICE_PALETTE_KEY)).toBeNull();
    expect(settingsNow()).toBe(before);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(radio("account").checked).toBe(true);
    expect(editor("account")).not.toBeNull();
    expect(hexOf("primary").value).toBe("#6d28d9");
    expect(status()).toHaveTextContent(t("appearance.status.following"));
  });

  it("the account's colours, when the account has none, open the editor and change nothing until Apply: what this device has chosen is not lost by a click", async () => {
    await showBody({ device: { mode: "custom", palette: OWN } });
    await press(radio("account"));
    expect(deviceRecord()).toEqual({ mode: "custom", primary: "#0f766e" });
    expect(radio("account").checked).toBe(true);
    expect(editor("account")).not.toBeNull();
    expect([hexOf("primary").value, hexOf("secondary").value]).toEqual(["", ""]);
    expect(screen.getByText(t("appearance.editor.pending"))).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    setHex("primary", "#b45309");
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ primary: "#b45309" });
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(DEVICE_PALETTE_KEY), "this device follows the account").toBeNull();
    expect(status()).toHaveTextContent(t("appearance.status.accountApplied"));
    expect(radio("account").checked).toBe(true);
  });

  it("the colours for this device start from the account's colours, change nothing until Apply, and then are written to this browser only", async () => {
    await showBody({ account: ACCOUNT });
    const before = settingsNow();
    await press(radio("device"));
    expect(radio("device").checked).toBe(true);
    expect(editor("device")).not.toBeNull();
    expect(editor("account")).toBeNull();
    expect([hexOf("primary").value, hexOf("secondary").value]).toEqual(["#6d28d9", "#db2777"]);
    expect(screen.getByText(t("appearance.editor.pending"))).toBeInTheDocument();
    expect(localStorage.getItem(DEVICE_PALETTE_KEY)).toBeNull();
    setHex("primary", "#0f766e");
    await press(apply());
    expect(deviceRecord()).toEqual({ mode: "custom", primary: "#0f766e", secondary: "#db2777" });
    expect(settingsNow()).toBe(before);
    expect(settingsNow().ui.palette).toEqual(ACCOUNT);
    expect(mocks.save, "the settings are not touched").not.toHaveBeenCalled();
    expect(status()).toHaveTextContent(t("appearance.status.deviceApplied"));
    expect(radio("device").checked).toBe(true);
  });

  it("the colours for this device, when the account has none, start from the default look and cannot be applied empty", async () => {
    await showBody();
    await press(radio("device"));
    expect([hexOf("primary").value, hexOf("secondary").value]).toEqual(["", ""]);
    expect(apply()).toBeDisabled();
    setHex("secondary", "#db2777");
    expect(apply()).toBeEnabled();
    await press(apply());
    expect(deviceRecord()).toEqual({ mode: "custom", secondary: "#db2777" });
  });

  it("the choice of this device made in another tab is followed", async () => {
    await showBody({ account: ACCOUNT });
    expect(radio("account").checked).toBe(true);
    act(() => writeDevicePalette({ mode: "custom", palette: OWN }));
    await waitFor(() => expect(radio("device").checked).toBe(true));
    expect(hexOf("primary").value).toBe("#0f766e");
  });
});

describe("the editor of the account's colours", () => {
  it("applies only when something changed, writes the colours with the settings, saves them, and lets this device follow the account", async () => {
    await showBody({ account: ACCOUNT, device: undefined });
    expect(apply()).toBeDisabled();
    setHex("primary", "#B45309");
    expect(apply()).toBeEnabled();
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ primary: "#b45309", secondary: "#db2777" });
    expect(settingsNow().ui.language).toBe("en");
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(deviceRecord()).toBeNull();
    expect(status()).toHaveTextContent(t("appearance.status.accountApplied"));
    expect(apply(), "nothing changed since").toBeDisabled();
  });

  it("is the one whose Apply also takes away what this device had chosen, once the account has them", async () => {
    await showBody({ account: ACCOUNT, device: { mode: "default" } });
    await press(radio("account"));
    expect(deviceRecord()).toBeNull();
    setHex("secondary", "#15803d");
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ primary: "#6d28d9", secondary: "#15803d" });
    expect(deviceRecord()).toBeNull();
  });

  it("keeps one colour only when the other is given back to the default", async () => {
    await showBody({ account: ACCOUNT });
    fireEvent.click(useDefaultOf("primary"));
    expect(hexOf("primary").value).toBe("");
    expect(useDefaultOf("primary")).toBeDisabled();
    expect(apply()).toBeEnabled();
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ secondary: "#db2777" });
  });

  it("removes the colours from the settings when both are given back to the default", async () => {
    await showBody({ account: ACCOUNT });
    fireEvent.click(useDefaultOf("primary"));
    fireEvent.click(useDefaultOf("secondary"));
    await press(apply());
    expect("palette" in settingsNow().ui).toBe(false);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(status()).toHaveTextContent(t("appearance.status.accountCleared"));
  });

  it.each(["red", "#12", "#gggggg"])("cannot be applied with the code %j, says why, and can once the code is right", async (typed) => {
    await showBody({ account: ACCOUNT });
    setHex("primary", typed);
    expect(within(picker("primary")).getByText(t("appearance.picker.invalid"))).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    setHex("primary", "#abc");
    expect(apply()).toBeEnabled();
    expect(within(picker("primary")).queryByText(t("appearance.picker.invalid"))).toBeNull();
  });

  it("a wrong code in one field keeps Apply off even when the other colour was changed", async () => {
    await showBody({ account: ACCOUNT });
    setHex("secondary", "#15803d");
    setHex("primary", "nope");
    expect(apply()).toBeDisabled();
  });

  it("says why it could not save, and leaves the settings and this device as they were, ready to try again", async () => {
    mocks.save.mockRejectedValue(new Error("The drive is not reachable"));
    await showBody({ account: ACCOUNT });
    setHex("primary", "#b45309");
    await press(apply());
    expect(status()).toHaveTextContent(t("appearance.status.failedReason", { reason: "The drive is not reachable" }));
    expect(settingsNow().ui.palette, "the unsaved colours are not left in the settings").toEqual(ACCOUNT);
    expect(deviceRecord()).toBeNull();
    expect(hexOf("primary").value, "what was typed is still there").toBe("#b45309");
    expect(apply()).toBeEnabled();
    mocks.save.mockResolvedValue(undefined);
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ primary: "#b45309", secondary: "#db2777" });
    expect(status()).toHaveTextContent(t("appearance.status.accountApplied"));
  });

  it("when the save fails the choice of this device stays as it was, also when it had its own colours", async () => {
    mocks.save.mockRejectedValue(new Error("offline"));
    await showBody({ device: { mode: "custom", palette: OWN } });
    await press(radio("account"));
    setHex("primary", "#b45309");
    await press(apply());
    expect(deviceRecord()).toEqual({ mode: "custom", primary: "#0f766e" });
    expect("palette" in settingsNow().ui).toBe(false);
    expect(status()).toHaveTextContent(t("appearance.status.failedReason", { reason: "offline" }));
    expect(screen.getByRole("radio", { name: t("appearance.source.account.title") })).toBeChecked();
  });

  it("says it without a reason when the failure has none", async () => {
    mocks.save.mockRejectedValue("");
    await showBody({ account: ACCOUNT });
    setHex("primary", "#b45309");
    await press(apply());
    expect(status()).toHaveTextContent(t("appearance.status.failed"));
  });

  it("keeps Apply off while it saves, and is back when it has", async () => {
    let finish: () => void = () => undefined;
    mocks.save.mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    await showBody({ account: ACCOUNT });
    setHex("primary", "#b45309");
    await press(apply());
    expect(apply()).toBeDisabled();
    expect(clearButton()).toBeDisabled();
    await act(async () => { finish(); });
    expect(status()).toHaveTextContent(t("appearance.status.accountApplied"));
  });

  it("does not save over settings that are still loading, or over a conflict with the copy of the account that the author has not settled; this device's own colours are not held back", async () => {
    mocks.syncStatus = "loading";
    await showBody({ account: ACCOUNT });
    setHex("primary", "#b45309");
    expect(apply(), "the settings are still loading").toBeDisabled();
    cleanup();
    mocks.syncStatus = "idle";
    await showBody({ account: ACCOUNT });
    act(() => useSettingsStore.setState({ offlineConflict: { cloudSettings: DEFAULT_SETTINGS, cloudRevision: "r1", fileId: "f1", changedKeys: ["ui"] } }));
    setHex("primary", "#b45309");
    expect(apply(), "a conflict is waiting for the author").toBeDisabled();
    await press(radio("device"));
    setHex("primary", "#0f766e");
    expect(apply()).toBeEnabled();
  });

  it("starts from what the account has once the settings have loaded", async () => {
    await showBody();
    await press(radio("account"));
    expect(hexOf("primary").value).toBe("");
    act(() => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, palette: ACCOUNT } } }));
    await waitFor(() => expect(hexOf("primary").value).toBe("#6d28d9"));
    expect(hexOf("secondary").value).toBe("#db2777");
  });
});

describe("clearing the colours", () => {
  it("of the account: asks first in words, does nothing on Cancel, and on confirm takes them out of the settings and saves", async () => {
    await showBody({ account: ACCOUNT });
    await press(clearButton()!);
    const dialog = screen.getByRole("dialog", { name: t("appearance.confirm.accountTitle") });
    expect(within(dialog).getByText(t("appearance.confirm.accountBody"))).toBeInTheDocument();
    await press(within(dialog).getByRole("button", { name: t("common.cancel") }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(settingsNow().ui.palette).toEqual(ACCOUNT);
    expect(mocks.save).not.toHaveBeenCalled();
    await press(clearButton()!);
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: t("appearance.confirm.confirm") }));
    expect("palette" in settingsNow().ui).toBe(false);
    expect(settingsNow().ui.language).toBe("en");
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(status()).toHaveTextContent(t("appearance.status.accountCleared"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(radio("default").checked, "no colours left: the default ones").toBe(true);
  });

  it("of this device: asks first in words, and on confirm takes its own choice away, so that it follows the account again, without touching the settings", async () => {
    await showBody({ account: ACCOUNT, device: { mode: "custom", palette: OWN } });
    const before = settingsNow();
    await press(clearButton()!);
    const dialog = screen.getByRole("dialog", { name: t("appearance.confirm.deviceTitle") });
    expect(within(dialog).getByText(t("appearance.confirm.deviceBody"))).toBeInTheDocument();
    await press(within(dialog).getByRole("button", { name: t("common.cancel") }));
    expect(deviceRecord()).toEqual({ mode: "custom", primary: "#0f766e" });
    await press(clearButton()!);
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: t("appearance.confirm.confirm") }));
    expect(localStorage.getItem(DEVICE_PALETTE_KEY)).toBeNull();
    expect(settingsNow()).toBe(before);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(status()).toHaveTextContent(t("appearance.status.deviceCleared"));
    expect(radio("account").checked).toBe(true);
  });

  it("is offered only where there is something to clear", async () => {
    await showBody();
    await press(radio("account"));
    expect(clearButton()).toBeNull();
    await press(radio("device"));
    expect(clearButton()).toBeNull();
    cleanup();
    await showBody({ account: ACCOUNT });
    expect(clearButton()).not.toBeNull();
    await press(radio("device"));
    expect(clearButton(), "the account has colours, this device has none of its own").toBeNull();
  });

  it("when the account cannot be saved leaves the colours where they were", async () => {
    mocks.save.mockRejectedValue(new Error("offline"));
    await showBody({ account: ACCOUNT });
    await press(clearButton()!);
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: t("appearance.confirm.confirm") }));
    expect(settingsNow().ui.palette).toEqual(ACCOUNT);
    expect(status()).toHaveTextContent(t("appearance.status.failedReason", { reason: "offline" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the preview", () => {
  it("shows the draft in both themes, side by side, with the variables of each theme, and follows what is typed", async () => {
    await showBody({ account: ACCOUNT });
    for (const theme of ["light", "dark"] as const) expect(preview(theme).style.getPropertyValue("--primary")).toBe(derivePalette(ACCOUNT, theme).tokens.primary);
    expect(preview("light").style.getPropertyValue("--primary")).not.toBe(preview("dark").style.getPropertyValue("--primary"));
    setHex("primary", "#b45309");
    for (const theme of ["light", "dark"] as const) {
      expect(preview(theme).style.getPropertyValue("--primary")).toBe(derivePalette({ ...ACCOUNT, primary: "#b45309" }, theme).tokens.primary);
      expect(preview(theme).style.getPropertyValue("--accent-foreground")).toBe(derivePalette(ACCOUNT, theme).tokens["accent-foreground"]);
    }
    expect(screen.getByRole("heading", { name: t("appearance.preview.heading") })).toBeInTheDocument();
    expect(preview("light").parentElement).toBe(preview("dark").parentElement);
    expect(preview("light").parentElement!.className).toMatch(/\bgrid\b/);
    expect(preview("light").parentElement!.className, "stacked on a phone, side by side from the medium screen").toMatch(/md:grid-cols-2/);
  });

  it("says that a pale yellow is shown darker in the light theme, and says nothing of a deep violet", async () => {
    await showBody({ account: ACCOUNT });
    setHex("primary", "#ffeb3b");
    expect(within(preview("light")).getByText(t("appearance.preview.darker", { name: colourName("primary") }))).toBeInTheDocument();
    expect(within(preview("light")).getByText(t("appearance.preview.shownAs", { name: colourName("primary"), hex: derivePalette({ primary: "#ffeb3b" }, "light").primary!.hex }))).toBeInTheDocument();
    expect(within(preview("dark")).queryByText(t("appearance.preview.darker", { name: colourName("primary") }))).toBeNull();
    setHex("primary", "#6d28d9");
    expect(within(preview("light")).queryByText(t("appearance.preview.darker", { name: colourName("primary") }))).toBeNull();
    expect(within(preview("dark")).getByText(t("appearance.preview.lighter", { name: colourName("primary") }))).toBeInTheDocument();
  });

  it("keeps the last good colour while a code is wrong", async () => {
    await showBody({ account: ACCOUNT });
    setHex("primary", "#12");
    expect(preview("light").style.getPropertyValue("--primary")).toBe(derivePalette(ACCOUNT, "light").tokens.primary);
  });

  it("is there with the default colours when no editor is open, showing what is in force", async () => {
    await showBody();
    expect(preview("light").style.getPropertyValue("--primary")).toBe("174 76% 24%");
    expect(within(preview("dark")).getByText(t("appearance.preview.defaultColours"))).toBeInTheDocument();
  });
});

describe("the status line", () => {
  it("is a polite status, there from the start, empty until something happens", async () => {
    await showBody({ account: ACCOUNT });
    expect(status()).toBeEmptyDOMElement();
    expect(status().getAttribute("aria-live") ?? "polite").toBe("polite");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("forgets the last result when the colours are edited again", async () => {
    await showBody({ account: ACCOUNT });
    setHex("primary", "#b45309");
    await press(apply());
    expect(status()).not.toBeEmptyDOMElement();
    setHex("primary", "#15803d");
    expect(status()).toBeEmptyDOMElement();
  });
});

describe("in Italian", () => {
  it("says everything in Italian: the states, the editor, the results", async () => {
    await showBody({ account: ACCOUNT, language: "it" });
    expect(t("appearance.source.default.title")).toBe("Colori predefiniti");
    expect(radio("account").checked).toBe(true);
    expect(screen.getByText(t("appearance.editor.accountHint"))).toBeInTheDocument();
    setHex("primary", "#b45309");
    await press(apply());
    expect(status()).toHaveTextContent("Colori applicati al tuo account.");
    await press(radio("default"));
    expect(status()).toHaveTextContent("Di nuovo i colori predefiniti.");
    await press(radio("device"));
    expect(screen.getByRole("region", { name: "I colori di questo dispositivo" })).toBeInTheDocument();
    expect(within(preview("light")).getByText("Tema chiaro")).toBeInTheDocument();
  });
});

describe("the keyboard", () => {
  it("the three states are native radios of one group, one of them selected, so that Tab enters the group once and the arrows move through it", async () => {
    await showBody({ account: ACCOUNT });
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(radios.every((input) => input.tagName === "INPUT" && input.type === "radio")).toBe(true);
    expect(new Set(radios.map((input) => input.name)).size).toBe(1);
    expect(radios[0].name).not.toBe("");
    expect(radios.filter((input) => input.checked)).toHaveLength(1);
    expect(radios.every((input) => !input.disabled && input.tabIndex >= 0)).toBe(true);
    // A key on a native radio ends in the click the browser makes for it.
    radios[2].focus();
    await press(radios[2]);
    expect(radios.filter((input) => input.checked).map((input) => input.value)).toEqual([radios[2].value]);
  });

  it("the sliders are native ranges: an arrow key is a change of their value, and moves the colour", async () => {
    await showBody({ account: ACCOUNT });
    const hue = within(picker("primary")).getByRole("slider", { name: t("appearance.picker.named", { field: t("appearance.picker.hue"), colour: colourName("primary") }) }) as HTMLInputElement;
    expect(hue.type).toBe("range");
    const before = hexOf("primary").value;
    fireEvent.change(hue, { target: { value: String(Number(hue.value) + 1) } });
    expect(hexOf("primary").value).not.toBe(before);
    expect(apply()).toBeEnabled();
  });
});

describe("accessibility", () => {
  const STATES: Array<[string, { account?: StoredPalette; device?: DevicePalette }]> = [
    ["the default colours", {}],
    ["the account's colours", { account: ACCOUNT }],
    ["this device's colours", { account: ACCOUNT, device: { mode: "custom", palette: OWN } }],
  ];
  it.each(STATES)("has no accessibility problems with %s", async (_, options) => {
    const { container } = await showBody(options);
    expect(accessibilityProblems(container)).toEqual([]);
  });

  it("the previews and the pickers are not heading-skipping: the headings of the page go down one level at a time", async () => {
    const { container } = await showBody({ account: ACCOUNT });
    const levels = Array.from(container.querySelectorAll("h1, h2, h3, h4")).map((heading) => Number(heading.tagName.slice(1)));
    expect(levels.length).toBeGreaterThan(1);
    for (let index = 1; index < levels.length; index += 1) expect(levels[index]).toBeLessThanOrEqual(levels[index - 1] + 1);
  });

  it("the confirmation is a dialog with a title and a description", async () => {
    await showBody({ account: ACCOUNT });
    await press(clearButton()!);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName(t("appearance.confirm.accountTitle"));
    expect(dialog).toHaveAccessibleDescription(t("appearance.confirm.accountBody"));
  });

  it("makes every row of the three states and every button 44 px under a finger", async () => {
    const { container } = await showBody({ account: ACCOUNT });
    for (const key of ["default", "account", "device"] as const) expect(radio(key).closest("label")!.className).toMatch(/\bmin-h-11\b|\[@media\(pointer:coarse\)\]:min-h-11/);
    expect(apply().className).toMatch(/\[@media\(pointer:coarse\)\]:h-11/);
    expect(clearButton()!.className).toMatch(/\[@media\(pointer:coarse\)\]:h-11/);
    expect(container.innerHTML).not.toMatch(/text-\[(\d|1[01])(\.\d+)?px\]/);
  });

  it("uses no animation of its own, so that reduced motion has nothing to switch off beyond the global rule", async () => {
    const { container } = await showBody({ account: ACCOUNT });
    expect(container.innerHTML).not.toMatch(/\banimate-(?!spin)|\btransition-(?!colors)/);
  });
});

describe("the page", () => {
  const home = (language: Language = "en") => i18n.changeLanguage(language).then(() => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language } } });
    return render(<MemoryRouter initialEntries={["/app/settings"]}><SettingsPage /></MemoryRouter>);
  });
  const open = (path: string, settings: AppSettings = DEFAULT_SETTINGS) => {
    useSettingsStore.setState({ settings });
    return render(<MemoryRouter initialEntries={[path]}><SettingsPage /></MemoryRouter>);
  };

  it.each(["en", "it"] as const)("has a card on the settings home, with its own icon, that opens /app/settings/appearance (%s)", async (language) => {
    await home(language);
    const card = document.querySelector('a[href="/app/settings/appearance"]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByText(t("nav.appearance"))).toBeInTheDocument();
    expect(within(card).getByText(t("appearance.description"))).toBeInTheDocument();
    expect(card.querySelector("svg")?.getAttribute("class")).toMatch(/lucide-palette/);
    expect(t("nav.appearance")).toBe(language === "en" ? "Appearance" : "Aspetto");
  });

  it("is a settings page of its own: its title, a way back, the colours — and no save bar, since it saves by itself", async () => {
    open("/app/settings/appearance");
    expect(screen.getByRole("heading", { level: 1, name: t("nav.appearance") })).toBeInTheDocument();
    expect(screen.getAllByText(t("appearance.description")).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: t("common.back") })).toHaveAttribute("href", "/app/settings");
    expect(await screen.findByRole("radiogroup", { name: t("appearance.source.legend") })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("settings.save") })).toBeNull();
    await press(radio("device"));
    setHex("primary", "#b45309");
    expect(screen.queryByText(t("settingsBar.unsaved"))).toBeNull();
    expect(screen.queryByRole("button", { name: t("settings.save") })).toBeNull();
  });

  it("saves the account's colours with its own button, and the settings page does not ask to save again", async () => {
    open("/app/settings/appearance", { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, palette: ACCOUNT } });
    await screen.findByRole("radiogroup");
    setHex("primary", "#b45309");
    await press(apply());
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(settingsNow().ui.palette).toEqual({ primary: "#b45309", secondary: "#db2777" });
    expect(screen.queryByText(t("settingsBar.unsaved"))).toBeNull();
  });
});

describe.each(["desktop", "mobile"] as const)("the %s settings menu", (menu) => {
  it.each(["en", "it"] as const)("has Appearance, with a palette icon of its own, before App and updates, and highlights it on its page (%s)", async (language) => {
    await i18n.changeLanguage(language);
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language } } });
    const Menu = menu === "desktop" ? Sidebar : MobileSidebar;
    render(<MemoryRouter initialEntries={["/app/settings/appearance"]}><Menu /></MemoryRouter>);
    const links = screen.getAllByRole("link").filter((link) => (link.getAttribute("href") ?? "").startsWith("/app/settings"));
    const entry = links.find((link) => link.getAttribute("href") === "/app/settings/appearance")!;
    expect(entry).toHaveTextContent(t("nav.appearance"));
    expect(entry).toHaveClass("bg-primary");
    expect(entry.querySelector("svg")?.getAttribute("class")).toMatch(/lucide-palette/);
    const hrefs = links.map((link) => link.getAttribute("href"));
    expect(hrefs.indexOf("/app/settings/appearance")).toBe(hrefs.indexOf("/app/settings/app") - 1);
    expect(links.filter((link) => link !== entry).every((link) => !link.classList.contains("bg-primary"))).toBe(true);
  });
});

describe("the presets", () => {
  it("are the twelve the picker offers: choosing one in the editor puts its colour in the draft", async () => {
    await showBody({ account: ACCOUNT });
    const amber = COLOUR_PRESETS.find((preset) => preset.id === "amber")!;
    fireEvent.click(within(within(picker("secondary")).getByRole("group", { name: t("appearance.picker.named", { field: t("appearance.picker.presets"), colour: colourName("secondary") }) })).getByRole("button", { name: t("appearance.presets.amber") }));
    expect(hexOf("secondary").value).toBe(amber.hex);
    await press(apply());
    expect(settingsNow().ui.palette).toEqual({ primary: "#6d28d9", secondary: amber.hex });
  });
});
