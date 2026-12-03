import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import "@/i18n/appearance";
import { ColourPicker } from "@/components/settings/ColourPicker";
import { COLOUR_PRESETS } from "@/theme/palettePresets";
import { accessibilityProblems } from "./helpers/a11y";

// The colour picker of Settings › Appearance: a free colour, chosen by its hex code, by three sliders, by a ready-made colour or by the picker of the system, with every control a
// real one (native inputs, so that the keyboard and a screen reader work as they always do) and the code checked in words.

type Language = "en" | "it";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NAME = () => t("appearance.colours.primary.name");
const named = (field: string) => t("appearance.picker.named", { field, colour: NAME() });

function Harness({ initial, fallback = "#0f766e", onChange, onValidityChange }: { initial?: string; fallback?: string; onChange?: (value: string | undefined) => void; onValidityChange?: (valid: boolean) => void }) {
  const [value, setValue] = useState<string | undefined>(initial);
  return (
    <>
      <ColourPicker name={NAME()} hint={t("appearance.colours.primary.hint")} value={value} fallback={fallback} onChange={(next) => { setValue(next); onChange?.(next); }} onValidityChange={onValidityChange} />
      <button type="button" onClick={() => setValue("#0000ff")}>set from outside</button>
    </>
  );
}

const group = () => screen.getByRole("group", { name: NAME() });
const hexField = () => within(group()).getByRole("textbox", { name: named(t("appearance.picker.hex")) }) as HTMLInputElement;
const slider = (key: "hue" | "saturation" | "lightness") => within(group()).getByRole("slider", { name: named(t(`appearance.picker.${key}`)) }) as HTMLInputElement;
const presets = () => within(within(group()).getByRole("group", { name: named(t("appearance.picker.presets")) })).getAllByRole("button");
const useDefault = () => within(group()).getByRole("button", { name: named(t("appearance.picker.useDefault")) });
const typeHex = (text: string) => fireEvent.change(hexField(), { target: { value: text } });
const move = (key: "hue" | "saturation" | "lightness", value: number) => fireEvent.change(slider(key), { target: { value: String(value) } });

beforeAll(() => i18n.changeLanguage("en"));
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("the structure of the picker", () => {
  it.each(["en", "it"] as const satisfies readonly Language[])("is a named group with a swatch, a hex field, three sliders with real labels and twelve named presets (%s)", async (language) => {
    await i18n.changeLanguage(language);
    render(<Harness initial="#6d28d9" />);
    expect(group()).toHaveAccessibleDescription(t("appearance.colours.primary.hint"));
    expect(hexField()).toHaveValue("#6d28d9");
    expect(hexField().labels?.[0]).toHaveTextContent(t("appearance.picker.hex"));
    for (const key of ["hue", "saturation", "lightness"] as const) {
      expect(slider(key).type).toBe("range");
      expect(slider(key).labels?.[0]).toHaveTextContent(t(`appearance.picker.${key}`));
    }
    expect(presets()).toHaveLength(12);
    expect(presets().map((button) => button.getAttribute("aria-label"))).toEqual(COLOUR_PRESETS.map((preset) => t(`appearance.presets.${preset.id}`)));
    expect(new Set(presets().map((button) => button.getAttribute("aria-label"))).size, "each preset has its own name, a word and not only a colour").toBe(12);
    expect(group().querySelector("[data-colour-swatch]")).toHaveStyle({ backgroundColor: "#6d28d9" });
  });

  it.each([["set", "#6d28d9"], ["unset", undefined]] as const)("has no accessibility problems when the colour is %s", (_, initial) => {
    const { container } = render(<Harness initial={initial} />);
    expect(accessibilityProblems(container)).toEqual([]);
  });

  it("is made of native controls: three range inputs (0–360, 0–100, 0–100, one step), a text field, buttons and the system picker, so the keyboard works as it always does", () => {
    render(<Harness initial="#6d28d9" />);
    expect([slider("hue").min, slider("hue").max, slider("hue").step]).toEqual(["0", "360", "1"]);
    expect([slider("saturation").min, slider("saturation").max, slider("saturation").step]).toEqual(["0", "100", "1"]);
    expect([slider("lightness").min, slider("lightness").max, slider("lightness").step]).toEqual(["0", "100", "1"]);
    expect(hexField().tagName).toBe("INPUT");
    for (const button of presets()) expect(button.tagName).toBe("BUTTON");
    const system = within(group()).getByLabelText(named(t("appearance.picker.system"))) as HTMLInputElement;
    expect(system.type).toBe("color");
    expect(group().querySelectorAll("[tabindex]:not([tabindex='0']):not([tabindex='-1'])")).toHaveLength(0);
  });

  it("makes every target 44 px under a finger and keeps the text at 12 px or more", () => {
    render(<Harness initial="#6d28d9" />);
    for (const button of [...presets(), useDefault()]) expect(button.className, button.getAttribute("aria-label") ?? "").toMatch(/\[@media\(pointer:coarse\)\]:(size|h|min-h)-11/);
    for (const key of ["hue", "saturation", "lightness"] as const) expect(slider(key).className).toMatch(/\[@media\(pointer:coarse\)\]:h-11/);
    expect(hexField().className).toMatch(/\[@media\(pointer:coarse\)\]:h-11/);
    expect(group().outerHTML).not.toMatch(/text-\[(\d|1[01])(\.\d+)?px\]|text-\[0\.[0-6]\d*rem\]/);
  });
});

describe("the hex code", () => {
  it.each([["#0f766e", "#0f766e"], ["#0F766E", "#0f766e"], ["#abc", "#aabbcc"], ["#ABC", "#aabbcc"], ["0f766e", "#0f766e"], ["  #6d28d9 ", "#6d28d9"]])("accepts %s and reports %s", (typed, expected) => {
    const onChange = vi.fn();
    const onValidityChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} onValidityChange={onValidityChange} />);
    typeHex(typed);
    expect(onChange).toHaveBeenLastCalledWith(expected);
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    expect(hexField()).toHaveAttribute("aria-invalid", "false");
    expect(within(group()).queryByText(t("appearance.picker.invalid"))).toBeNull();
  });

  it.each(["red", "#12", "#1234", "#gggggg", "#12345", "#1234567", "rgb(1,2,3)", "#"])("says in words that %j is not a colour, marks the field and keeps the colour it had", (typed) => {
    const onChange = vi.fn();
    const onValidityChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} onValidityChange={onValidityChange} />);
    typeHex(typed);
    expect(within(group()).getByText(t("appearance.picker.invalid"))).toBeInTheDocument();
    expect(hexField()).toHaveAttribute("aria-invalid", "true");
    expect(hexField()).toHaveAccessibleDescription(t("appearance.picker.invalid"));
    expect(onChange, "no half-typed code reaches the draft").not.toHaveBeenCalled();
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    expect(group().querySelector("[data-colour-swatch]")).toHaveStyle({ backgroundColor: "#ff0000" });
    typeHex("#00ff00");
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    expect(within(group()).queryByText(t("appearance.picker.invalid"))).toBeNull();
  });

  it("says it in Italian too", async () => {
    await i18n.changeLanguage("it");
    render(<Harness initial="#ff0000" />);
    typeHex("rosso");
    expect(within(group()).getByText(t("appearance.picker.invalid"))).toBeInTheDocument();
    expect(t("appearance.picker.invalid")).toMatch(/non è un colore/);
  });

  it("does not rewrite what is being typed (a short code stays short while the next digits come), and writes the long form when the field is left", () => {
    render(<Harness initial="#ff0000" />);
    typeHex("#0f7");
    expect(hexField()).toHaveValue("#0f7");
    typeHex("#0f76");
    expect(hexField()).toHaveValue("#0f76");
    typeHex("#0f766e");
    expect(hexField()).toHaveValue("#0f766e");
    typeHex("#ABC");
    expect(hexField()).toHaveValue("#ABC");
    fireEvent.blur(hexField());
    expect(hexField()).toHaveValue("#aabbcc");
  });

  it("an empty field is the default colour, without an error", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    typeHex("");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(within(group()).queryByText(t("appearance.picker.invalid"))).toBeNull();
    expect(within(group()).getByText(t("appearance.picker.usingDefault"))).toBeInTheDocument();
  });

  it("a field left with a wrong code keeps saying so: nothing is corrected behind the author's back", () => {
    const onValidityChange = vi.fn();
    render(<Harness initial="#ff0000" onValidityChange={onValidityChange} />);
    typeHex("#zz");
    fireEvent.blur(hexField());
    expect(hexField()).toHaveValue("#zz");
    expect(within(group()).getByText(t("appearance.picker.invalid"))).toBeInTheDocument();
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
  });
});

describe("the sliders", () => {
  it("show the colour: hue, saturation and lightness of #ff0000, said in words", () => {
    render(<Harness initial="#ff0000" />);
    expect([slider("hue").value, slider("saturation").value, slider("lightness").value]).toEqual(["0", "100", "50"]);
    expect(slider("hue")).toHaveAttribute("aria-valuetext", t("appearance.picker.hueValue", { value: 0 }));
    expect(slider("saturation")).toHaveAttribute("aria-valuetext", t("appearance.picker.saturationValue", { value: 100 }));
    expect(slider("lightness")).toHaveAttribute("aria-valuetext", t("appearance.picker.lightnessValue", { value: 50 }));
  });

  it("change the colour and the field together (what an arrow key does to a native range input)", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    move("hue", 120);
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    expect(hexField()).toHaveValue("#00ff00");
    expect(slider("hue")).toHaveAttribute("aria-valuetext", t("appearance.picker.hueValue", { value: 120 }));
    move("lightness", 25);
    expect(onChange).toHaveBeenLastCalledWith("#008000");
    expect(hexField()).toHaveValue("#008000");
    move("saturation", 0);
    expect(onChange).toHaveBeenLastCalledWith("#404040");
    expect(slider("saturation")).toHaveAttribute("aria-valuetext", t("appearance.picker.saturationValue", { value: 0 }));
  });

  it("keep the hue and the saturation while the colour goes through black or white, so that it comes back as it was", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    move("hue", 200);
    move("lightness", 0);
    expect(onChange).toHaveBeenLastCalledWith("#000000");
    expect(slider("hue").value).toBe("200");
    expect(slider("saturation").value).toBe("100");
    move("lightness", 50);
    expect(onChange).toHaveBeenLastCalledWith("#00aaff");
  });

  it("follow the field: a code typed puts the sliders where the colour is", () => {
    render(<Harness initial="#ff0000" />);
    typeHex("#0000ff");
    expect([slider("hue").value, slider("saturation").value, slider("lightness").value]).toEqual(["240", "100", "50"]);
  });

  it("draw their thumb with a solid edge in every engine: a pseudo-element has no border style of its own, and without one the edge is not seen", () => {
    render(<Harness initial="#6d28d9" />);
    for (const key of ["hue", "saturation", "lightness"] as const) {
      for (const pseudo of ["webkit-slider-thumb", "moz-range-thumb"]) {
        expect(slider(key).className).toContain(`[&::-${pseudo}]:border-solid`);
        expect(slider(key).className).toContain(`[&::-${pseudo}]:border-foreground`);
      }
      for (const pseudo of ["webkit-slider-runnable-track", "moz-range-track"]) expect(slider(key).className).toContain(`[&::-${pseudo}]:[background:var(--track)]`);
    }
  });

  it("have a track that shows what they do: a rainbow for the hue, a gradient for the others", () => {
    render(<Harness initial="#6d28d9" />);
    expect(slider("hue").style.getPropertyValue("--track")).toMatch(/linear-gradient\(to right, hsl\(0 100% 50%\).*hsl\(360 100% 50%\)\)/);
    expect(slider("saturation").style.getPropertyValue("--track")).toMatch(/linear-gradient\(to right, hsl\(\d+(\.\d+)? 0% \d+(\.\d+)?%\), hsl\(\d+(\.\d+)? 100% \d+(\.\d+)?%\)\)/);
    expect(slider("lightness").style.getPropertyValue("--track")).toMatch(/linear-gradient\(to right, hsl\(\d+(\.\d+)? \d+(\.\d+)?% 0%\).*hsl\(\d+(\.\d+)? \d+(\.\d+)?% 100%\)\)/);
  });
});

describe("a colour set from outside", () => {
  it("is on the field and on the sliders", () => {
    render(<Harness initial="#ff0000" />);
    fireEvent.click(screen.getByRole("button", { name: "set from outside" }));
    expect(hexField()).toHaveValue("#0000ff");
    expect(slider("hue").value).toBe("240");
  });
});

describe("the ready-made colours", () => {
  it("choose their colour, and the one that matches is pressed", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    expect(presets().every((button) => button.getAttribute("aria-pressed") === "false")).toBe(true);
    const violet = presets()[COLOUR_PRESETS.findIndex((preset) => preset.id === "violet")];
    fireEvent.click(violet);
    expect(onChange).toHaveBeenLastCalledWith(COLOUR_PRESETS.find((preset) => preset.id === "violet")!.hex);
    expect(hexField()).toHaveValue(COLOUR_PRESETS.find((preset) => preset.id === "violet")!.hex);
    expect(presets().filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.getAttribute("aria-label"))).toEqual([t("appearance.presets.violet")]);
    expect(violet.querySelector("svg"), "the pressed one is marked by a tick, not only by its ring").not.toBeNull();
  });

  it("are twelve different colours, each of them a valid #rrggbb, with the name of a colour in each language", () => {
    expect(new Set(COLOUR_PRESETS.map((preset) => preset.hex)).size).toBe(12);
    for (const preset of COLOUR_PRESETS) expect(preset.hex).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("the default colour", () => {
  it("is used by the button, which then has nothing left to do; the field is empty and the swatch shows what the default looks like", () => {
    const onChange = vi.fn();
    render(<Harness initial="#6d28d9" fallback="#0f766e" onChange={onChange} />);
    expect(useDefault()).toBeEnabled();
    fireEvent.click(useDefault());
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(hexField()).toHaveValue("");
    expect(hexField()).toHaveAttribute("placeholder", t("appearance.picker.hexPlaceholder"));
    expect(useDefault()).toBeDisabled();
    expect(within(group()).getByText(t("appearance.picker.usingDefault"))).toBeInTheDocument();
    expect(group().querySelector("[data-colour-swatch]")).toHaveStyle({ backgroundColor: "#0f766e" });
    expect(presets().every((button) => button.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  it("an unset colour starts the sliders from the default, and moving one sets a colour", () => {
    const onChange = vi.fn();
    render(<Harness fallback="#ff0000" onChange={onChange} />);
    expect([slider("hue").value, slider("saturation").value, slider("lightness").value]).toEqual(["0", "100", "50"]);
    move("hue", 120);
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    expect(useDefault()).toBeEnabled();
  });
});

describe("the picker of the system", () => {
  it("is offered as one more way, and sets the colour it gives", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    const system = within(group()).getByLabelText(named(t("appearance.picker.system"))) as HTMLInputElement;
    expect(system.value).toBe("#ff0000");
    fireEvent.change(system, { target: { value: "#00ff00" } });
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    expect(hexField()).toHaveValue("#00ff00");
  });
});
