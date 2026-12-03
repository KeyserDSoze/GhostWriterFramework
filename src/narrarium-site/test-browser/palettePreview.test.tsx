import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/appearance";
import { PalettePreview } from "@/components/settings/PalettePreview";
import { BASE_TOKENS, derivePalette, type PaletteTheme, type StoredPalette } from "@/theme/palette";
import { previewStyle } from "@/theme/palettePreview";
import { accessibilityProblems } from "./helpers/a11y";

// The preview of a palette in the light and in the dark theme, side by side: a small interface built with the classes of the app and scoped by the variables of its own theme, so that a
// light preview inside the dark app (and the reverse) is drawn in its own colours, with what each theme shows said in words under it.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const YELLOW: StoredPalette = { primary: "#ffeb3b" };
const VIOLET: StoredPalette = { primary: "#6d28d9" };
const themeName = (theme: PaletteTheme) => t(theme === "light" ? "appearance.preview.themeLight" : "appearance.preview.themeDark");
const preview = (theme: PaletteTheme) => screen.getByRole("group", { name: t("appearance.preview.label", { theme: themeName(theme) }) });

beforeAll(() => i18n.changeLanguage("en"));
afterEach(async () => {
  cleanup();
  document.documentElement.classList.remove("dark");
  await i18n.changeLanguage("en");
});

describe("the tokens a preview needs", () => {
  it("BASE_TOKENS has the border and the field of each theme, as src/index.css writes them", () => {
    expect([BASE_TOKENS.light.border, BASE_TOKENS.light.field]).toEqual(["120 4% 85%", "120 4% 50%"]);
    expect([BASE_TOKENS.dark.border, BASE_TOKENS.dark.field]).toEqual(["186 10% 20%", "186 10% 44%"]);
  });

  it("are the defaults of the theme with the tokens of the palette over them, written as CSS variables", () => {
    const plain = previewStyle({}, "light");
    for (const [name, value] of Object.entries(BASE_TOKENS.light)) expect(plain[`--${name}`], name).toBe(value);
    const custom = previewStyle(YELLOW, "light");
    const derived = derivePalette(YELLOW, "light").tokens;
    for (const [name, value] of Object.entries(derived)) expect(custom[`--${name}`], name).toBe(value);
    expect(custom["--background"]).toBe(BASE_TOKENS.light.background);
    expect(custom["--border"]).toBe("120 4% 85%");
    expect(custom["--field"]).toBe("120 4% 50%");
    expect(previewStyle(YELLOW, "dark")["--primary"]).toBe(derivePalette(YELLOW, "dark").tokens.primary);
    expect(previewStyle(YELLOW, "dark")["--primary"]).not.toBe(custom["--primary"]);
    expect(previewStyle(YELLOW, "dark")["--background"]).toBe(BASE_TOKENS.dark.background);
  });

  it("every name it writes is a CSS variable of the shape --name", () => {
    for (const theme of ["light", "dark"] as const) for (const name of Object.keys(previewStyle({ primary: "#6d28d9", secondary: "#db2777" }, theme))) expect(name).toMatch(/^--[a-z-]+$/);
  });
});

describe.each(["light", "dark"] as const)("the %s preview", (theme) => {
  it("is a group named for its theme, with the variables of its own theme in its style, whatever theme the app is in", () => {
    const palette = { primary: "#6d28d9", secondary: "#db2777" };
    for (const app of ["light", "dark"]) {
      document.documentElement.classList.toggle("dark", app === "dark");
      render(<PalettePreview theme={theme} palette={palette} />);
      const group = preview(theme);
      expect(group).not.toHaveAttribute("role", "img");
      expect(group.tagName).toBe("DIV");
      for (const [name, value] of Object.entries(previewStyle(palette, theme))) expect(group.style.getPropertyValue(name), `${app} app, ${name}`).toBe(value);
      expect(within(group).getByText(t(theme === "light" ? "appearance.preview.lightHeading" : "appearance.preview.darkHeading"))).toBeInTheDocument();
      cleanup();
    }
  });

  it("shows a primary button, an outline button, a link, a badge, a selected row and a field with its focus ring, in the classes of the app", () => {
    render(<PalettePreview theme={theme} palette={{ primary: "#6d28d9", secondary: "#db2777" }} />);
    const group = preview(theme);
    const sample = (key: string) => within(group).getByText(t(`appearance.preview.samples.${key}`));
    expect(sample("primary")).toHaveClass("bg-primary", "text-primary-foreground");
    expect(sample("outline")).toHaveClass("border", "bg-background");
    expect(sample("link")).toHaveClass("text-primary");
    expect(sample("badge")).toHaveClass("bg-primary/10", "text-primary");
    expect(sample("selected")).toHaveClass("bg-accent", "text-accent-foreground");
    expect(sample("field")).toHaveClass("border-field", "ring-2", "ring-ring");
  });

  it("is only to look at: nothing in it takes the focus or is announced, and no class follows the theme of the app instead of its own", () => {
    render(<PalettePreview theme={theme} palette={{ primary: "#6d28d9" }} />);
    const group = preview(theme);
    expect(group.querySelectorAll("button, a, input, select, textarea, [tabindex], [role=button], [role=link]")).toHaveLength(0);
    expect(group.querySelector("[aria-hidden='true']")).not.toBeNull();
    expect(group.outerHTML, "a dark: class would follow the app, not the preview").not.toMatch(/(^|[\s"])dark:/);
    expect(accessibilityProblems(group)).toEqual([]);
  });

  it("says what colour it shows, the default one when none is chosen", () => {
    const derived = derivePalette({ primary: "#6d28d9", secondary: "#db2777" }, theme);
    const { unmount } = render(<PalettePreview theme={theme} palette={{ primary: "#6d28d9", secondary: "#db2777" }} />);
    expect(within(preview(theme)).getByText(t("appearance.preview.shownAs", { name: t("appearance.colours.primary.name"), hex: derived.primary!.hex }))).toBeInTheDocument();
    expect(within(preview(theme)).getByText(t("appearance.preview.shownAs", { name: t("appearance.colours.secondary.name"), hex: derived.secondary!.hex }))).toBeInTheDocument();
    expect(within(preview(theme)).queryByText(t("appearance.preview.defaultColours"))).toBeNull();
    unmount();
    render(<PalettePreview theme={theme} palette={{}} />);
    expect(within(preview(theme)).getByText(t("appearance.preview.defaultColours"))).toBeInTheDocument();
    expect(within(preview(theme)).queryByText(/#[0-9a-f]{6}/)).toBeNull();
    expect(preview(theme).style.getPropertyValue("--primary")).toBe(BASE_TOKENS[theme].primary);
  });

  it("shows only the colour that was chosen", () => {
    render(<PalettePreview theme={theme} palette={{ secondary: "#db2777" }} />);
    expect(within(preview(theme)).queryByText(new RegExp(t("appearance.colours.primary.name")))).toBeNull();
    expect(within(preview(theme)).getAllByText(new RegExp(t("appearance.colours.secondary.name"))).length).toBeGreaterThan(0);
  });
});

describe("what a theme cannot show as it was chosen", () => {
  const darker = (name: string) => t("appearance.preview.darker", { name });
  const lighter = (name: string) => t("appearance.preview.lighter", { name });
  const primary = () => t("appearance.colours.primary.name");

  it("a pale yellow is said to be shown darker in the light theme, with the colour it is shown as", () => {
    expect(derivePalette(YELLOW, "light").primary!.adjusted, "the premise: the light theme cannot show #ffeb3b as text").toBe(true);
    render(<PalettePreview theme="light" palette={YELLOW} />);
    const group = preview("light");
    expect(within(group).getByText(darker(primary()))).toBeInTheDocument();
    expect(within(group).getByText(t("appearance.preview.shownAs", { name: primary(), hex: derivePalette(YELLOW, "light").primary!.hex }))).toBeInTheDocument();
    expect(derivePalette(YELLOW, "light").primary!.hex).not.toBe("#ffeb3b");
    expect(within(group).queryByText(lighter(primary()))).toBeNull();
  });

  it("a pale yellow needs nothing in the dark theme, and a deep violet nothing in the light one", () => {
    expect(derivePalette(YELLOW, "dark").primary!.adjusted).toBe(false);
    render(<PalettePreview theme="dark" palette={YELLOW} />);
    expect(within(preview("dark")).queryByText(darker(primary()))).toBeNull();
    expect(within(preview("dark")).queryByText(lighter(primary()))).toBeNull();
    expect(within(preview("dark")).getByText(t("appearance.preview.shownAs", { name: primary(), hex: "#ffeb3b" }))).toBeInTheDocument();
    cleanup();
    expect(derivePalette(VIOLET, "light").primary!.adjusted).toBe(false);
    render(<PalettePreview theme="light" palette={VIOLET} />);
    expect(within(preview("light")).queryByText(darker(primary()))).toBeNull();
    expect(within(preview("light")).queryByText(lighter(primary()))).toBeNull();
  });

  it("a deep violet is said to be shown lighter in the dark theme: the sentence follows what the derivation did", () => {
    expect(derivePalette(VIOLET, "dark").primary!.adjusted, "the premise: the dark theme cannot show #6d28d9 as text").toBe(true);
    render(<PalettePreview theme="dark" palette={VIOLET} />);
    expect(within(preview("dark")).getByText(lighter(primary()))).toBeInTheDocument();
    expect(within(preview("dark")).queryByText(darker(primary()))).toBeNull();
  });

  it("says it for the secondary colour as well, in Italian too", async () => {
    await i18n.changeLanguage("it");
    expect(derivePalette({ secondary: "#ffeb3b" }, "light").secondary!.adjusted).toBe(true);
    render(<PalettePreview theme="light" palette={{ secondary: "#ffeb3b" }} />);
    const group = preview("light");
    expect(within(group).getByText(t("appearance.preview.darker", { name: t("appearance.colours.secondary.name") }))).toBeInTheDocument();
    expect(t("appearance.preview.darker", { name: "X" })).toMatch(/più scuro/);
    expect(within(group).getByText(t("appearance.preview.lightHeading"))).toBeInTheDocument();
  });
});
