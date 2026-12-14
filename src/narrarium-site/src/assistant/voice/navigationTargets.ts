/**
 * The pages the author can ask to open by voice, in both languages: the menu of the book (the same pages the quick jump offers, named as the menu names them in the language of the
 * interface), the ways people say them aloud, the settings pages and the chapters of the book. The ONE table of the app: the words are matched by `navigationResolver.ts`, for the
 * voice commands (`commands.ts`) and for the Copilot's `navigate-app` tool (`planner.ts`).
 */
import { bookMenuGroups, bookMenuPages } from "@/components/layout/bookMenu";
import type { NavigationTarget } from "../navigationResolver";

/** What the book's pages are called aloud, by the end of their address (empty: the book itself), in English and in Italian. */
const BOOK_PAGE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "": ["book", "the book", "libro", "il libro", "overview", "panoramica", "book overview", "panoramica del libro"],
  dashboard: ["dashboard", "cruscotto"],
  memory: ["book memory", "memoria del libro", "memoria libro"],
  settings: ["book settings", "settings of the book", "impostazioni del libro", "impostazioni libro"],
  planning: ["outline", "synopsis", "planning", "sinossi", "scaletta", "pianificazione"],
  "planning/bible": ["bible", "bibbia", "story bible"],
  "planning/studio": ["studio", "the studio", "lo studio"],
  "planning/network": ["network", "rete", "the network", "la rete"],
  "planning/memory": ["planning memory", "memoria di pianificazione"],
  scripting: ["scripting", "script", "scripts", "sceneggiatura", "copioni"],
  writing: ["writing", "scrittura"],
  autopilot: ["autopilot", "autopilota", "pilota automatico"],
  "autopilot/settings": ["autopilot settings", "autopilot configuration", "impostazioni autopilot", "configurazione autopilot"],
  team: ["team", "the team", "squadra", "la squadra", "team editoriale", "redazione"],
  "team/squads": ["squads", "editorial squads", "squadre", "squadre editoriali"],
  director: ["director", "direttore", "il direttore"],
  brainstormer: ["brainstormer"],
  ghostwriters: ["ghostwriters", "ghostwriter", "scrittori", "autore", "autori"],
  researchers: ["researchers", "ricercatori"],
  provocateurs: ["provocateurs", "provocatori"],
  guardians: ["guardians", "guardiani"],
  auditors: ["auditors", "revisori"],
  "evaluation-style": ["evaluation style", "stile di valutazione"],
  "simulated-readers": ["simulated readers", "lettori simulati"],
  reader: ["reader", "lettore", "lettura"],
  audit: ["audit", "controllo", "verifica"],
  export: ["export", "esportazione", "esporta", "epub", "pdf"],
  research: ["research", "ricerca", "ricerche"],
  annotations: ["annotations", "annotazioni"],
  assets: ["assets", "risorse", "immagini", "media"],
};

/** «first chapter», «primo capitolo»…: the ordinals people say aloud, by chapter number (the Copilot's chapter resolver reads the same ones, `targetRules.ts`). */
const ORDINALS: Readonly<Record<number, readonly string[]>> = {
  1: ["first chapter", "primo capitolo"], 2: ["second chapter", "secondo capitolo"], 3: ["third chapter", "terzo capitolo"], 4: ["fourth chapter", "quarto capitolo"], 5: ["fifth chapter", "quinto capitolo"],
};

/** The settings of the app: not part of a book, so they are always there. */
const APP_PAGES: ReadonlyArray<{ id: string; to: string; label: string; aliases: readonly string[] }> = [
  { id: "app-settings", to: "/app/settings", label: "Settings", aliases: ["settings", "impostazioni", "preferences", "preferenze"] },
  { id: "app-ai-integrations", to: "/app/settings/ai-integrations", label: "AI integrations", aliases: ["ai integrations", "integrazioni ai", "integrazioni"] },
  { id: "app-ai-router", to: "/app/settings/ai-router", label: "AI Router", aliases: ["ai router", "router", "il router"] },
  { id: "app-costs", to: "/app/settings/costs", label: "Costs", aliases: ["costs", "costi", "spese"] },
];

export interface NavigationChapter {
  slug: string;
  title: string;
}

/** The targets for one book (or none: the settings of the app only), the chapters included. `t` names the pages in the language of the interface. */
export function buildNavigationTargets(input: { bookId?: string | null; chapters?: readonly NavigationChapter[]; t: (key: string) => string }): NavigationTarget[] {
  const targets: NavigationTarget[] = APP_PAGES.map((page) => ({ ...page }));
  const bookId = input.bookId;
  if (!bookId) return targets;
  const root = `/app/books/${bookId}`;
  const groups = bookMenuGroups(bookId);
  for (const page of bookMenuPages(groups)) {
    const suffix = page.href === root ? "" : page.href.slice(root.length + 1);
    const label = input.t(page.labelKey);
    targets.push({ id: `page:${suffix || "book"}`, to: page.href, label, aliases: [label, ...(BOOK_PAGE_ALIASES[suffix] ?? [])] });
  }
  const chapters = input.chapters ?? [];
  chapters.forEach((chapter, index) => {
    const number = Number(/^\d+/.exec(chapter.slug)?.[0] ?? index + 1);
    const last = index === chapters.length - 1;
    targets.push({
      id: `chapter:${number}`,
      to: `${root}/chapters/${chapter.slug}`,
      label: chapter.title || `${number}`,
      aliases: [`chapter ${number}`, `capitolo ${number}`, ...(ORDINALS[number] ?? []), ...(chapter.title ? [chapter.title] : []), ...(last ? ["last chapter", "latest chapter", "ultimo capitolo"] : [])],
    });
  });
  return targets;
}
