import type { DocEntry, DocGroup, DocLang, DocTranslation } from "./generated-docs";
import { appDocEntries } from "@/lib/appDocs";
import i18n from "@/i18n";

export type { DocEntry, DocGroup, DocLang, DocTranslation };

const GROUPS: DocGroup[] = ["guides", "overview", "reference", "packages"];

export function withGeneratedDocs(generated: DocEntry[]): DocEntry[] {
  return [...appDocEntries, ...generated.filter((entry) => !appDocEntries.some((appEntry) => appEntry.slug === entry.slug))];
}

export function normalizeDocLang(lang: string | undefined): DocLang {
  return lang?.split("-")[0] === "it" ? "it" : "en";
}

/** Localized title, summary and source of a doc entry, with fallback to the other language. Its text is loaded on demand: see `loadDocMarkdown`. */
export function localizedDoc(entry: DocEntry, lang: DocLang): DocTranslation {
  return entry.translations[lang] ?? entry.translations[lang === "it" ? "en" : "it"] ?? {
    title: entry.title,
    summary: entry.summary,
    sourcePath: entry.sourcePath,
  };
}

export function getDocGroups(entries: DocEntry[] = appDocEntries): Array<{ key: DocGroup; label: string; docs: DocEntry[] }> {
  return GROUPS.map((key) => ({
    key,
    label: groupLabel(key),
    docs: entries.filter((entry) => entry.group === key),
  })).filter((group) => group.docs.length > 0);
}

/** Guides that were renamed: their old address still opens them (a bookmark or a link written before keeps working). */
export const RENAMED_DOC_SLUGS: Readonly<Record<string, string>> = Object.freeze({ wildcards: "provocateurs-guardians" });

export function getDocBySlug(slug: string | undefined, entries: DocEntry[] = appDocEntries): DocEntry | undefined {
  const wanted = slug !== undefined && Object.prototype.hasOwnProperty.call(RENAMED_DOC_SLUGS, slug) ? RENAMED_DOC_SLUGS[slug] : slug;
  return entries.find((entry) => entry.slug === wanted);
}

function groupLabel(group: DocGroup): string {
  return i18n.t(`docsPage.groups.${group}`, { defaultValue: group });
}
