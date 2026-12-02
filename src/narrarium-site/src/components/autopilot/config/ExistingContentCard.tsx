import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { EXISTING_CONTENT_POLICIES, normalizeExistingContentPolicy, type ExistingContentOptions, type ExistingContentPolicy } from "narrarium-engine";
import "@/i18n/existingContent";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * What the autopilot does with what already exists (§10 of the editorial refactoring): one choice for the description and the Synopsis, one for the prose.
 * Each choice says in words what will happen: kept, an alternative in drafts the author chooses (or asks the Director to choose), chosen by the Director
 * within the mandate, or replaced with the author's authorisation (the original archived). Never what is missing: the autopilot makes it as always.
 */
export function ExistingContentCard({ value, onChange, disabled, chapters = [] }: { value: ExistingContentOptions | undefined; onChange: (next: ExistingContentOptions) => void; disabled: boolean; chapters?: ReadonlyArray<{ number: number; title: string }> }) {
  const { t } = useTranslation();
  const current = normalizeExistingContentPolicy(value);
  const set = (kind: "synopsis" | "script" | "prose", policy: ExistingContentPolicy) => onChange({ ...current, [kind]: policy });
  // The Scripts have no policy until the author sets one: the safe default, alternatives she chooses.
  const valueOf = (kind: "synopsis" | "script" | "prose") => (kind === "script" ? current.script ?? "draft" : current[kind]);
  const [chapter, setChapter] = useState("");
  const [synopsisOverride, setSynopsisOverride] = useState("");
  const [proseOverride, setProseOverride] = useState("");
  const overrides = Object.entries(current.chapters ?? {}).map(([number, entry]) => ({ number: Number(number), ...entry })).sort((left, right) => left.number - right.number);
  const titleOf = (number: number) => chapters.find((entry) => entry.number === number)?.title ?? "";
  const withChapters = (next: NonNullable<ExistingContentOptions["chapters"]>): ExistingContentOptions => {
    const { chapters: _chapters, ...rest } = current;
    return Object.keys(next).length ? { ...rest, chapters: next } : rest;
  };
  const addOverride = () => {
    const number = Number(chapter);
    if (!Number.isSafeInteger(number) || number < 1 || (!synopsisOverride && !proseOverride)) return;
    const entry = { ...(synopsisOverride ? { synopsis: synopsisOverride as ExistingContentPolicy } : {}), ...(proseOverride ? { prose: proseOverride as ExistingContentPolicy } : {}) };
    onChange(withChapters({ ...(current.chapters ?? {}), [number]: entry }));
    setChapter("");
    setSynopsisOverride("");
    setProseOverride("");
  };
  const removeOverride = (number: number) => {
    const next = { ...(current.chapters ?? {}) };
    delete next[number];
    onChange(withChapters(next));
  };
  return (
    <section className="space-y-3 rounded-xl border p-3" aria-labelledby="autopilot-existing-title" aria-describedby="autopilot-existing-hint">
      <h3 id="autopilot-existing-title" className="text-sm font-semibold">{t("existingContent.title")}</h3>
      <p id="autopilot-existing-hint" className="text-xs text-muted-foreground">{t("existingContent.hint")}</p>
      {(["synopsis", "script", "prose"] as const).map((kind) => (
        <fieldset key={kind} className="space-y-2" disabled={disabled}>
          <legend className="text-sm font-medium">{t(`existingContent.${kind}`)}</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EXISTING_CONTENT_POLICIES.map((policy) => {
              const id = `autopilot-existing-${kind}-${policy}`;
              return (
                <div key={policy} className={cn("rounded-lg border p-2 transition", valueOf(kind) === policy ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input type="radio" name={`autopilot-existing-${kind}`} className="h-4 w-4 accent-primary" value={policy} checked={valueOf(kind) === policy} disabled={disabled} aria-describedby={`${id}-help`} onChange={() => set(kind, policy)} />
                    {t(`existingContent.policy.${policy}`)}
                  </label>
                  <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">{t(`existingContent.help.${policy}`)}</p>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {chapters.length > 0 && (
        <fieldset className="space-y-2" disabled={disabled} data-existing-chapters>
          <legend className="text-sm font-medium">{t("existingContent.chapters.title")}</legend>
          <p className="text-xs text-muted-foreground">{t("existingContent.chapters.hint")}</p>
          {overrides.length > 0 && (
            <ul className="space-y-1">
              {overrides.map((entry) => (
                <li key={entry.number} className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
                  <span className="min-w-0 flex-1 break-words">
                    {t("existingContent.chapters.item", { number: entry.number, title: titleOf(entry.number) })}
                    {entry.synopsis && <> · {t("existingContent.synopsis")}: {t(`existingContent.policy.${entry.synopsis}`)}</>}
                    {entry.prose && <> · {t("existingContent.prose")}: {t(`existingContent.policy.${entry.prose}`)}</>}
                  </span>
                  <Button type="button" size="sm" variant="ghost" aria-label={t("existingContent.chapters.remove", { number: entry.number })} onClick={() => removeOverride(entry.number)}><X className="h-4 w-4" aria-hidden="true" /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <label className="space-y-1 text-xs">
              <span className="block font-medium">{t("existingContent.chapters.chapter")}</span>
              <select className="h-9 w-full rounded-md border border-field bg-background px-2 text-sm" value={chapter} onChange={(event) => setChapter(event.target.value)}>
                <option value="">—</option>
                {chapters.map((entry) => <option key={entry.number} value={entry.number}>{t("existingContent.chapters.item", { number: entry.number, title: entry.title })}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="block font-medium">{t("existingContent.chapters.synopsis")}</span>
              <select className="h-9 w-full rounded-md border border-field bg-background px-2 text-sm" value={synopsisOverride} onChange={(event) => setSynopsisOverride(event.target.value)}>
                <option value="">{t("existingContent.chapters.asBook")}</option>
                {EXISTING_CONTENT_POLICIES.map((policy) => <option key={policy} value={policy}>{t(`existingContent.policy.${policy}`)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="block font-medium">{t("existingContent.chapters.prose")}</span>
              <select className="h-9 w-full rounded-md border border-field bg-background px-2 text-sm" value={proseOverride} onChange={(event) => setProseOverride(event.target.value)}>
                <option value="">{t("existingContent.chapters.asBook")}</option>
                {EXISTING_CONTENT_POLICIES.map((policy) => <option key={policy} value={policy}>{t(`existingContent.policy.${policy}`)}</option>)}
              </select>
            </label>
            <Button type="button" size="sm" variant="outline" disabled={disabled || !chapter || (!synopsisOverride && !proseOverride)} onClick={addOverride}>{t("existingContent.chapters.add")}</Button>
          </div>
        </fieldset>
      )}
      <p className="text-xs text-muted-foreground">{t("existingContent.frozen")}</p>
    </section>
  );
}
