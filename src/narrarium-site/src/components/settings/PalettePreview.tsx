import { useMemo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/appearance";
import type { PaletteTheme, StoredPalette } from "@/theme/palette";
import { previewOf } from "@/theme/palettePreview";

const THEME_TEXT = {
  light: { name: "appearance.preview.themeLight", heading: "appearance.preview.lightHeading", adjusted: "appearance.preview.darker" },
  dark: { name: "appearance.preview.themeDark", heading: "appearance.preview.darkHeading", adjusted: "appearance.preview.lighter" },
} as const;
const COLOURS = [
  { id: "primary", name: "appearance.colours.primary.name" },
  { id: "secondary", name: "appearance.colours.secondary.name" },
] as const;

/**
 * A small interface drawn with the classes of the app in one theme, whatever theme the page is in: the element sets every variable the classes read (the defaults of that theme, with what the
 * palette derives over them). It is only to look at: nothing in it takes the focus, and a screen reader gets its name and what is written under it (the colour each theme shows, and when it had
 * to be a little darker or lighter than the one chosen, so that text stays readable). It uses no `dark:` class: that would follow the theme of the page, not the one of the preview.
 */
export function PalettePreview({ theme, palette }: { theme: PaletteTheme; palette: StoredPalette }) {
  const { t } = useTranslation();
  const { style, derived } = useMemo(() => previewOf(palette, theme), [palette.primary, palette.secondary, theme]);
  const words = THEME_TEXT[theme];
  const shown = COLOURS.flatMap((colour) => {
    const colourShown = derived[colour.id];
    return colourShown ? [{ ...colour, ...colourShown }] : [];
  });
  return (
    <div role="group" aria-label={t("appearance.preview.label", { theme: t(words.name) })} data-preview-theme={theme} style={style as CSSProperties} className="min-w-0 rounded-xl border border-border bg-background p-4 text-foreground">
      <h3 className="mb-3 text-sm font-semibold">{t(words.heading)}</h3>
      <div aria-hidden="true" className="space-y-3 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">{t("appearance.preview.samples.primary")}</span>
          <span className="inline-flex h-10 items-center rounded-md border border-border bg-background px-4 text-sm font-medium">{t("appearance.preview.samples.outline")}</span>
        </div>
        <p className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-primary underline underline-offset-4">{t("appearance.preview.samples.link")}</span>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t("appearance.preview.samples.badge")}</span>
        </p>
        <div className="rounded-md bg-accent px-3 py-2 text-sm text-accent-foreground">{t("appearance.preview.samples.selected")}</div>
        <div className="flex h-10 items-center rounded-md border border-field bg-background px-3 text-sm ring-2 ring-ring ring-offset-2 ring-offset-background">{t("appearance.preview.samples.field")}</div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {shown.length === 0 && <li>{t("appearance.preview.defaultColours")}</li>}
        {shown.map((colour) => (
          <li key={colour.id}>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-sm border border-field" style={{ backgroundColor: colour.hex }} />
              <span>{t("appearance.preview.shownAs", { name: t(colour.name), hex: colour.hex })}</span>
            </span>
            {colour.adjusted && <span className="mt-0.5 block text-muted-foreground">{t(words.adjusted, { name: t(colour.name) })}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
