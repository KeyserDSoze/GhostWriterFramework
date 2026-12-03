import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import "@/i18n/appearance";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ColourPicker } from "@/components/settings/ColourPicker";
import { PalettePreview } from "@/components/settings/PalettePreview";
import { useSettings } from "@/drive/useSettings";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";
import { samePalette, sanitizePalette, type StoredPalette } from "@/theme/palette";
import { DEFAULT_PRIMARY_HEX, DEFAULT_SECONDARY_HEX } from "@/theme/palettePresets";
import { effectivePalette, useDevicePalette, writeDevicePalette, type PaletteSource } from "@/theme/paletteStore";
import type { AppSettings } from "@/types/settings";

type Scope = "account" | "device";
type Which = "primary" | "secondary";
interface Result { kind: "ok" | "error"; text: string }

const OPTIONS = ["default", "account", "device"] as const satisfies readonly PaletteSource[];
const EMPTY: StoredPalette = {};
const VALID = { primary: true, secondary: true };
const PICKERS = [
  { which: "primary", name: "appearance.colours.primary.name", hint: "appearance.colours.primary.hint", fallback: DEFAULT_PRIMARY_HEX },
  { which: "secondary", name: "appearance.colours.secondary.name", hint: "appearance.colours.secondary.hint", fallback: DEFAULT_SECONDARY_HEX },
] as const;

/** The settings with the palette of the account set (or taken away, when there is none). */
function withPalette(ui: AppSettings["ui"], palette: AppSettings["ui"]["palette"]): AppSettings["ui"] {
  const { palette: _previous, ...rest } = ui;
  return palette ? { ...rest, palette } : rest;
}

/**
 * Settings › Appearance: where the colours of this device come from (the default ones, the account's, or its own), and the editor of them, with a live preview in both themes. It saves by
 * itself, not with the bar of the settings page: the account's colours go with the settings (`settings.ui.palette`, synced to every device), the colours of this device only to this browser.
 */
export function AppearanceSettingsBody() {
  const { t } = useTranslation();
  const { save, syncStatus } = useSettings();
  const accountRaw = useSettingsStore((state) => state.settings.ui.palette);
  const offlineConflict = useSettingsStore((state) => state.offlineConflict);
  const patchSettings = useSettingsStore((state) => state.patchSettings);
  const device = useDevicePalette();
  const account = useMemo(() => sanitizePalette(accountRaw), [accountRaw]);
  const { palette: inForce, source } = effectivePalette(accountRaw, device);
  const deviceOwn = device?.mode === "custom" ? device.palette : undefined;
  const ids = { group: useId(), legend: useId(), hint: useId(), editor: useId(), preview: useId() };

  // The state the author is looking at. It follows where the colours really come from, and goes ahead of it when she has chosen a state that needs her colours first.
  const [choice, setChoice] = useState<PaletteSource>(source);
  const lastSource = useRef(source);
  useEffect(() => {
    if (lastSource.current === source) return;
    lastSource.current = source;
    setChoice(source);
  }, [source]);
  const scope: Scope | null = choice === "account" ? "account" : choice === "device" ? "device" : null;

  // The editor starts from what its state has; the colours of this device start from the account's when it has none of its own.
  const saved = scope === "account" ? account : scope === "device" ? deviceOwn : undefined;
  const seed = scope === "account" ? account ?? EMPTY : scope === "device" ? deviceOwn ?? account ?? EMPTY : EMPTY;
  const seedKey = `${scope ?? "-"}|${seed.primary ?? ""}|${seed.secondary ?? ""}`;
  const [draft, setDraft] = useState<StoredPalette>(seed);
  const [epoch, setEpoch] = useState(0);
  const [valid, setValid] = useState<Record<Which, boolean>>(VALID);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Scope | null>(null);
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const applying = useRef(false);
  const last = useRef({ scope, seed });
  const groupRef = useRef<HTMLFieldSetElement>(null);
  const cleared = useRef(false);
  const confirmScope = useRef<Scope>("account");
  if (confirm) confirmScope.current = confirm;

  // What the editor shows is replaced by a new start (a state chosen, the settings that loaded, another tab) unless the author has edited it, and never while the account's colours are being
  // saved: the settings change under it for a moment, and a failure puts them back.
  useEffect(() => {
    if (applying.current) return;
    const previous = last.current;
    last.current = { scope, seed };
    const restart = previous.scope !== scope || (samePalette(draftNow.current, previous.seed) && !samePalette(draftNow.current, seed));
    if (!restart) return;
    setDraft(seed);
    setValid(VALID);
    setEpoch((value) => value + 1);
  }, [seedKey]);

  const shownDraft = sanitizePalette(draft) ?? EMPTY;
  const allValid = valid.primary && valid.secondary;
  const changed = !samePalette(draft, saved);
  const canApply = allValid && changed && !busy && (scope !== "account" || (!offlineConflict && syncStatus !== "loading"));
  const hasSaved = scope === "account" ? Boolean(account) : deviceOwn !== undefined;

  const say = (kind: Result["kind"], text: string) => setResult({ kind, text });
  const failure = (error: unknown) => {
    const reason = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim();
    return reason ? t("appearance.status.failedReason", { reason }) : t("appearance.status.failed");
  };

  function chooseDefault() {
    setChoice("default");
    writeDevicePalette(account ? { mode: "default" } : null);
    say("ok", t("appearance.status.default"));
  }

  function chooseOption(option: PaletteSource) {
    if (option === "default") return chooseDefault();
    setChoice(option);
    if (option === "account" && account) {
      writeDevicePalette(null);
      return say("ok", t("appearance.status.following"));
    }
    setResult(null);
  }

  /** Writes the colours of the account with the other settings and saves them; this device follows the account only once that has worked. */
  async function saveAccount(palette: StoredPalette | undefined) {
    const before = useSettingsStore.getState().settings.ui;
    applying.current = true;
    setBusy(true);
    setResult(null);
    try {
      patchSettings({ ui: withPalette(before, palette) });
      try {
        await save();
      } catch (error) {
        try { patchSettings({ ui: withPalette(useSettingsStore.getState().settings.ui, before.palette) }); } catch { /* the settings are as they were */ }
        throw error;
      }
      writeDevicePalette(null);
      last.current = { scope: "account", seed: palette ?? EMPTY };
      say("ok", palette ? t("appearance.status.accountApplied") : t("appearance.status.accountCleared"));
    } catch (error) {
      say("error", failure(error));
    } finally {
      applying.current = false;
      setBusy(false);
    }
  }

  function apply() {
    if (!canApply) return;
    const palette = sanitizePalette(draft);
    if (scope === "account") return void saveAccount(palette);
    if (!palette) return chooseDefault();
    writeDevicePalette({ mode: "custom", palette });
    say("ok", t("appearance.status.deviceApplied"));
  }

  async function clearConfirmed() {
    const which = confirm;
    cleared.current = true;
    setConfirm(null);
    if (which === "device") {
      writeDevicePalette(null);
      return say("ok", t("appearance.status.deviceCleared"));
    }
    await saveAccount(undefined);
  }

  const edit = (which: Which, hex: string | undefined) => {
    setDraft((current) => {
      const { [which]: _previous, ...rest } = current;
      return hex ? { ...rest, [which]: hex } : rest;
    });
    setResult(null);
  };

  return (
    <div className="space-y-6">
      <fieldset ref={groupRef} role="radiogroup" aria-labelledby={ids.legend} aria-describedby={ids.hint} className="min-w-0 space-y-2">
        <legend id={ids.legend} className="mb-1 text-sm font-semibold">{t("appearance.source.legend")}</legend>
        <p id={ids.hint} className="mb-2 text-sm text-muted-foreground">{t("appearance.source.hint")}</p>
        {OPTIONS.map((option) => {
          const checked = choice === option;
          return (
            <label key={option} className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3", checked ? "border-primary bg-accent/40" : "border-border hover:bg-accent/30")}>
              <input
                type="radio"
                name={ids.group}
                value={option}
                checked={checked}
                onChange={() => chooseOption(option)}
                aria-labelledby={`${ids.group}-${option}-title`}
                aria-describedby={`${ids.group}-${option}-description`}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span className="min-w-0 space-y-1">
                <span id={`${ids.group}-${option}-title`} className="block font-medium">{t(`appearance.source.${option}.title`)}</span>
                <span id={`${ids.group}-${option}-description`} className="block text-sm text-muted-foreground">
                  {t(`appearance.source.${option}.description`)}
                  {option === "account" && !account && <span className="mt-1 block">{t("appearance.source.account.none")}</span>}
                  {option === "account" && account && (
                    <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {PICKERS.filter((picker) => account[picker.which]).map((picker) => (
                        <span key={picker.which} className="inline-flex items-center gap-1.5">
                          <span data-colour-swatch aria-hidden="true" className="size-4 shrink-0 rounded-sm border border-field" style={{ backgroundColor: account[picker.which] }} />
                          {t("appearance.source.account.swatch", { name: t(picker.name), hex: account[picker.which] })}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {scope && (
        <section aria-labelledby={ids.editor} className="space-y-4 rounded-xl border border-layer bg-card p-4">
          <div className="space-y-1">
            <h2 id={ids.editor} className="text-base font-semibold">{t(`appearance.editor.${scope}Title`)}</h2>
            <p className="text-sm text-muted-foreground">{t(`appearance.editor.${scope}Hint`)}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {PICKERS.map((picker) => (
              <ColourPicker
                key={`${scope}-${picker.which}-${epoch}`}
                name={t(picker.name)}
                hint={t(picker.hint)}
                value={draft[picker.which]}
                fallback={picker.fallback}
                onChange={(hex) => edit(picker.which, hex)}
                onValidityChange={(ok) => setValid((current) => (current[picker.which] === ok ? current : { ...current, [picker.which]: ok }))}
              />
            ))}
          </div>
          {choice !== source && <p className="text-sm text-muted-foreground">{t("appearance.editor.pending")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={apply} disabled={!canApply} className="[@media(pointer:coarse)]:h-11">
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t("appearance.editor.apply")}
            </Button>
            {hasSaved && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(scope)} className="[@media(pointer:coarse)]:h-11">
                {t("appearance.editor.clear")}
              </Button>
            )}
          </div>
        </section>
      )}

      <p role="status" aria-live="polite" aria-atomic="true" className={cn("text-sm", result?.kind === "error" && "text-destructive")}>
        {result && (
          <>
            {result.kind === "error" ? <CircleAlert className="mr-1.5 inline size-4 align-text-bottom" aria-hidden="true" /> : <CircleCheck className="mr-1.5 inline size-4 align-text-bottom" aria-hidden="true" />}
            {result.text}
          </>
        )}
      </p>

      <section aria-labelledby={ids.preview} className="space-y-3">
        <div className="space-y-1">
          <h2 id={ids.preview} className="text-base font-semibold">{t("appearance.preview.heading")}</h2>
          <p className="text-sm text-muted-foreground">{t("appearance.preview.description")}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <PalettePreview theme="light" palette={scope ? shownDraft : inForce ?? EMPTY} />
          <PalettePreview theme="dark" palette={scope ? shownDraft : inForce ?? EMPTY} />
        </div>
      </section>

      <Dialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            if (!cleared.current) return;
            cleared.current = false;
            event.preventDefault();
            groupRef.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(`appearance.confirm.${confirmScope.current}Title`)}</DialogTitle>
            <DialogDescription>{t(`appearance.confirm.${confirmScope.current}Body`)}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirm(null)}>{t("common.cancel")}</Button>
            <Button type="button" onClick={() => void clearConfirmed()}>{t("appearance.confirm.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
