import type { AutopilotState } from "../autopilot/types.js";
import { referencedChapterNumber } from "./context.js";
import { readSecretLedger, type DesignCheckInput } from "./design.js";
import { loadTimelineEvents } from "./design-load.js";
import type { OutlineReader } from "./outline.js";
import type { BookSnapshot } from "./snapshot.js";
import type { BookStore } from "./store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";

/**
 * What the deterministic checks of a design read (`designChecks`), from the book: every entry of the Synopsis with its design, every secret with its ledger and
 * its reveal (`reveal_in`, else the chapter the plan reveals it in, else `known_from`), the cast and the places of the canon.
 */
export async function loadDesignCheckInput(store: BookStore, snapshot: BookSnapshot, outline: OutlineReader, state: Pick<AutopilotState, "concept" | "plan">): Promise<DesignCheckInput> {
  const entries = await outline.chapters();
  const planned = new Map(state.concept.secrets.map((secret) => [secret.slug, secret.revealChapter]));
  const secrets = await Promise.all(snapshot.canon.filter((entry) => entry.kind === "secret").map(async (entry) => {
    const file = await store.read(entry.path);
    const frontmatter = file ? parseMarkdown(file.content).frontmatter : {};
    const holders = Array.isArray(frontmatter.holders) ? frontmatter.holders.filter((item): item is string => typeof item === "string") : [];
    const reveal = referencedChapterNumber(entry.revealIn) ?? planned.get(entry.slug) ?? referencedChapterNumber(entry.knownFrom);
    const knownFrom = referencedChapterNumber(entry.knownFrom);
    return {
      slug: entry.slug,
      title: entry.name,
      holders,
      ledger: readSecretLedger(frontmatter).ledger,
      ...(reveal ? { revealChapter: reveal } : {}),
      ...(knownFrom ? { knownFromChapter: knownFrom } : {}),
    };
  }));
  const canonOf = (kind: "character" | "location") => snapshot.canon.filter((entry) => entry.kind === kind).map((entry) => ({ slug: entry.slug, name: entry.name, aliases: entry.aliases }));
  const lastPlanned = (state.plan?.chapters ?? []).reduce((highest, chapter) => Math.max(highest, chapter.number), 0);
  const timeline = await loadTimelineEvents(store, snapshot);
  return {
    chapters: entries.map((entry) => ({ number: entry.number, title: entry.title, ...(entry.design ? { design: entry.design } : {}) })),
    secrets,
    characters: canonOf("character"),
    locations: canonOf("location"),
    timeline,
    lastChapter: Math.max(outline.last, lastPlanned),
  };
}
