import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/compare";
import { designFields, designValueText, type DesignValue, type VersionView } from "@/compare/synopsisCompareModel";

/** The name of a field of a design: the engine's fields (and the editorial ones) in words, the author's own keys as they are written. */
export function useDesignLabel(): (key: string) => string {
  const { t, i18n } = useTranslation();
  return (key: string) => {
    const name = `compare.design.${key}`;
    return i18n.exists(name) ? t(name) : key.replace(/[_-]+/g, " ");
  };
}

const ORIGIN: Record<string, string> = {
  autopilot: "compare.origin.autopilot",
  editorial: "compare.origin.editorial",
  brainstorming: "compare.origin.brainstorming",
  director: "compare.origin.director",
  author: "compare.origin.author",
  merge: "compare.origin.merge",
  previous: "compare.origin.previous",
  ghostwriter: "compare.origin.ghostwriter",
  feedback: "compare.origin.feedback",
};

/** The words of who proposed a draft (of the Synopsis or of the prose). */
export function useOriginWords(): (origin: string) => string {
  const { t } = useTranslation();
  return (origin: string) => t(ORIGIN[origin] ?? "compare.origin.unknown");
}

/** «Proposed by the autopilot»: where a draft comes from, in a line. The entry a use replaced says what it is, with no «proposed by». */
export function useOriginLine(): (origin: string) => string {
  const { t } = useTranslation();
  const words = useOriginWords();
  return (origin: string) => (origin === "previous" ? words(origin) : t("compare.meta.origin", { origin: words(origin) }));
}

export function DesignValueView({ value }: { value: DesignValue }) {
  const { t } = useTranslation();
  switch (value.kind) {
    case "list":
      return (
        <ul className="list-disc space-y-0.5 pl-5">
          {value.items.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}
        </ul>
      );
    case "flag":
      return <span>{t(value.value ? "compare.version.yes" : "compare.version.no")}</span>;
    case "other":
      return <p className="whitespace-pre-wrap break-words font-mono text-xs">{value.text}</p>;
    default:
      return <p className="whitespace-pre-wrap break-words">{value.text}</p>;
  }
}

/** A version of an entry of the Synopsis: its title, its ghostwriter, what happens, and its design, as definition lists that wrap on a phone. */
export function VersionBody({ version, empty }: { version: VersionView | null; empty: string }) {
  const { t } = useTranslation();
  const label = useDesignLabel();
  if (!version) return <p className="text-sm italic text-muted-foreground">{empty}</p>;
  const fields = designFields(version.design);
  return (
    <div className="space-y-3">
      <dl className="space-y-2">
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">{t("compare.version.title")}</dt>
          <dd className="break-words text-sm font-medium">{version.title || <span className="font-normal italic text-muted-foreground">{t("compare.version.untitled")}</span>}</dd>
        </div>
        {version.ghostwriter && (
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">{t("compare.version.ghostwriter")}</dt>
            <dd className="break-words text-sm">{version.ghostwriter}</dd>
          </div>
        )}
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">{t("compare.version.text")}</dt>
          <dd data-version-text="" className="whitespace-pre-wrap break-words text-sm">{version.body || <span className="italic text-muted-foreground">{t("compare.version.emptyText")}</span>}</dd>
        </div>
      </dl>
      {fields.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold">{t("compare.version.design")}</p>
          <dl className="space-y-2">
            {fields.map((field) => (
              <div key={field.key} data-design-field={field.key} className="min-w-0">
                <dt className="break-words text-xs font-semibold text-muted-foreground">{label(field.key)}</dt>
                <dd className="text-sm"><DesignValueView value={field.value} /></dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export interface Side {
  /** What the column holds: `active`, `final`, `draft`. */
  version: string;
  label: string;
  children: ReactNode;
}

/**
 * Two versions side by side: the active one (or the final) on the left and the draft on the right on a wide screen, one above the other on a phone, in
 * the same group. Nothing in them keeps a line from wrapping.
 */
export function SideBySide({ kind, left, right }: { kind: "draft" | "prose"; left: Side; right: Side }) {
  const grid = kind === "draft" ? { "data-draft-columns": "" } : { "data-prose-columns": "" };
  return (
    <div {...grid} className="grid gap-3 md:grid-cols-2">
      <div role="group" aria-label={left.label} data-version={left.version} className="min-w-0 space-y-2 rounded-lg border-l-4 border-muted-foreground/40 bg-muted/40 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{left.label}</p>
        {left.children}
      </div>
      <div role="group" aria-label={right.label} data-version={right.version} className="min-w-0 space-y-2 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">{right.label}</p>
        {right.children}
      </div>
    </div>
  );
}

/** A text of a value of a design, for a diff (a list one item per line, a flag in words). */
export function useValueText(): (value: DesignValue | null) => string {
  const { t } = useTranslation();
  return (value: DesignValue | null) => designValueText(value, { yes: t("compare.version.yes"), no: t("compare.version.no") });
}
