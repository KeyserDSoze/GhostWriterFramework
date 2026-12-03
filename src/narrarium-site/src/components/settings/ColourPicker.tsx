import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleAlert, Pipette } from "lucide-react";
import "@/i18n/appearance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hexToRgb, hslToRgb, normalizeHex, rgbToHex, rgbToHsl, type Hsl } from "@/theme/colour";
import { COLOUR_PRESETS } from "@/theme/palettePresets";

const TRACK = "--track";
const HUE_TRACK = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360].map((hue) => `hsl(${hue} 100% 50%)`).join(", ")})`;
// The track and the thumb of a native range input, drawn the same in the engines that have their own pseudo-elements. The track is the gradient of `--track`, edged with the field colour so that it is
// told from the page where the gradient is pale; the thumb has an edge in the text colour and the page colour inside, so that it is seen over any part of the gradient (a pseudo-element has no
// border style from the base styles, hence `border-solid`).
const SLIDER = [
  "h-6 w-full cursor-pointer appearance-none rounded-full bg-transparent ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [@media(pointer:coarse)]:h-11",
  "[&::-webkit-slider-runnable-track]:h-3 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:shadow-[0_0_0_1px_hsl(var(--field))] [&::-webkit-slider-runnable-track]:[background:var(--track)]",
  "[&::-webkit-slider-thumb]:-mt-1.5 [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-foreground [&::-webkit-slider-thumb]:bg-background [&::-webkit-slider-thumb]:shadow",
  "[&::-moz-range-track]:h-3 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:shadow-[0_0_0_1px_hsl(var(--field))] [&::-moz-range-track]:[background:var(--track)]",
  "[&::-moz-range-thumb]:size-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-foreground [&::-moz-range-thumb]:bg-background [&::-moz-range-thumb]:shadow",
].join(" ");

/** `#0f766e`, `#0F766E`, `#abc` and `0f766e` (the # is easy to leave out when a code is pasted); anything else gives null. */
function parseTyped(text: string): string | null {
  const trimmed = text.trim();
  return normalizeHex(/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) ? `#${trimmed}` : trimmed);
}

const round = (value: number) => Math.round(value * 100) / 100;

interface ColourPickerProps {
  /** The name of the colour (“Primary colour”): the name of the group, and what tells the fields of two pickers apart. */
  name: string;
  hint?: string;
  /** The colour chosen as `#rrggbb`, or undefined when the default colour is in use. */
  value: string | undefined;
  /** What the swatch and the sliders show while no colour is chosen. */
  fallback: string;
  onChange: (value: string | undefined) => void;
  /** Whether what is typed in the field is a colour (or nothing); a wrong code never reaches `onChange`. */
  onValidityChange?: (valid: boolean) => void;
}

/**
 * A colour picker of any hue, with every way to a colour made of native controls: the hex code, three sliders (hue, saturation, lightness), twelve ready-made colours with their names and the
 * picker of the system as one more button. The hex code is checked in words; an empty field is the default colour. Nothing here knows about themes: the colour is what the author chooses.
 */
export function ColourPicker({ name, hint, value, fallback, onChange, onValidityChange }: ColourPickerProps) {
  const { t } = useTranslation();
  const id = useId();
  const named = (field: string) => t("appearance.picker.named", { field, colour: name });
  const [hsl, setHsl] = useState<Hsl>(() => rgbToHsl(hexToRgb(value ?? fallback)));
  const [text, setText] = useState(value ?? "");
  const [invalid, setInvalid] = useState(false);
  // What the picker last reported or was given: a colour that comes from outside (a preset of another view, a reset, the settings that loaded) brings the field and the sliders along.
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    setText(value ?? "");
    setInvalid(false);
    if (value) setHsl(rgbToHsl(hexToRgb(value)));
  }

  const report = useRef(onValidityChange);
  report.current = onValidityChange;
  useEffect(() => { report.current?.(!invalid); }, [invalid]);
  useEffect(() => () => report.current?.(true), []);

  const choose = (hex: string | undefined, next?: Hsl) => {
    setSynced(hex);
    setText(hex ?? "");
    setInvalid(false);
    if (next) setHsl(next);
    else if (hex) setHsl(rgbToHsl(hexToRgb(hex)));
    onChange(hex);
  };
  const commit = (next: Hsl) => choose(rgbToHex(hslToRgb(next.h, next.s, next.l)), next);

  const type = (typed: string) => {
    if (!typed.trim()) return choose(undefined);
    const hex = parseTyped(typed);
    if (!hex) {
      setText(typed);
      setInvalid(true);
      return;
    }
    setText(typed);
    setInvalid(false);
    setSynced(hex);
    setHsl(rgbToHsl(hexToRgb(hex)));
    onChange(hex);
  };

  const hue = Math.round(hsl.h);
  const saturation = Math.round(hsl.s);
  const lightness = Math.round(hsl.l);
  const tracks = {
    hue: HUE_TRACK,
    saturation: `linear-gradient(to right, hsl(${round(hsl.h)} 0% ${round(hsl.l)}%), hsl(${round(hsl.h)} 100% ${round(hsl.l)}%))`,
    lightness: `linear-gradient(to right, hsl(${round(hsl.h)} ${round(hsl.s)}% 0%), hsl(${round(hsl.h)} ${round(hsl.s)}% 50%), hsl(${round(hsl.h)} ${round(hsl.s)}% 100%))`,
  };
  const sliders = [
    { key: "hue", min: 0, max: 360, value: hue, text: t("appearance.picker.hueValue", { value: hue }), label: t("appearance.picker.hue"), change: (next: number) => commit({ ...hsl, h: next }) },
    { key: "saturation", min: 0, max: 100, value: saturation, text: t("appearance.picker.saturationValue", { value: saturation }), label: t("appearance.picker.saturation"), change: (next: number) => commit({ ...hsl, s: next }) },
    { key: "lightness", min: 0, max: 100, value: lightness, text: t("appearance.picker.lightnessValue", { value: lightness }), label: t("appearance.picker.lightness"), change: (next: number) => commit({ ...hsl, l: next }) },
  ] as const;

  return (
    <div role="group" aria-labelledby={`${id}-name`} aria-describedby={hint ? `${id}-hint` : undefined} className="min-w-0 space-y-4 rounded-xl border border-border p-4">
      <div>
        <p id={`${id}-name`} className="font-semibold">{name}</p>
        {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      </div>

      <div className="flex items-start gap-3">
        <span data-colour-swatch aria-hidden="true" className={`size-11 shrink-0 rounded-lg border ${value ? "border-field" : "border-dashed border-field"}`} style={{ backgroundColor: value ?? fallback }} />
        <div className="grid min-w-0 flex-1 gap-1">
          <Label htmlFor={`${id}-hex`}>{t("appearance.picker.hex")}</Label>
          <Input
            id={`${id}-hex`}
            value={text}
            onChange={(event) => type(event.target.value)}
            onBlur={() => { if (!invalid && value && text !== value) setText(value); }}
            placeholder={t("appearance.picker.hexPlaceholder")}
            aria-label={named(t("appearance.picker.hex"))}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono [@media(pointer:coarse)]:h-11"
          />
          {!value && !invalid && <p className="text-xs text-muted-foreground">{t("appearance.picker.usingDefault")}</p>}
          {invalid && (
            <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {t("appearance.picker.invalid")}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {sliders.map((slider) => (
          <div key={slider.key} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor={`${id}-${slider.key}`}>{slider.label}</Label>
              <span aria-hidden="true" className="text-xs tabular-nums text-muted-foreground">{slider.text}</span>
            </div>
            <input
              id={`${id}-${slider.key}`}
              type="range"
              min={slider.min}
              max={slider.max}
              step={1}
              value={slider.value}
              aria-label={named(slider.label)}
              aria-valuetext={slider.text}
              onChange={(event) => slider.change(Number(event.target.value))}
              style={{ [TRACK]: tracks[slider.key] } as CSSProperties}
              className={SLIDER}
            />
          </div>
        ))}
      </div>

      <div role="group" aria-label={named(t("appearance.picker.presets"))} className="flex flex-wrap gap-2">
        {COLOUR_PRESETS.map((preset) => {
          const label = t(`appearance.presets.${preset.id}`);
          const pressed = value === preset.hex;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={pressed}
              aria-label={label}
              title={label}
              onClick={() => choose(preset.hex)}
              style={{ backgroundColor: preset.hex }}
              className="inline-flex size-9 items-center justify-center rounded-full border border-field text-white ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 [@media(pointer:coarse)]:size-11"
            >
              {pressed && <Check className="size-4" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={value === undefined} aria-label={named(t("appearance.picker.useDefault"))} onClick={() => choose(undefined)} className="[@media(pointer:coarse)]:h-11">
          {t("appearance.picker.useDefault")}
        </Button>
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium ring-offset-background hover:bg-accent hover:text-accent-foreground focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 [@media(pointer:coarse)]:h-11">
          <Pipette className="size-4 shrink-0" aria-hidden="true" />
          <span>{t("appearance.picker.system")}</span>
          <input type="color" value={value ?? fallback} onChange={(event) => choose(normalizeHex(event.target.value) ?? undefined)} aria-label={named(t("appearance.picker.system"))} className="sr-only" />
        </label>
      </div>
    </div>
  );
}
