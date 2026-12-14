import "@/i18n/copilotHowTo";
import i18n from "@/i18n";
import type { AssistantAction } from "@/assistant/store";
import { howToSentences } from "@/assistant/orchestratorRules";
import { clipPassage, conceptsOf, placesFor, rankDocs, rankSections, splitSections } from "./rank";

/**
 * «How do I…?», answered from what the app already ships: its bilingual guides and the documentation of the repository, loaded when the first question
 * is asked (the index of titles and summaries, then the text of the few guides that match: a chunk each), never with the app shell. Nothing is written and no model is called.
 */

export type HowToLanguage = "it" | "en";

export interface HowToPassage {
  slug: string;
  title: string;
  /** The route of the guide in the app. */
  route: string;
  heading: string;
  text: string;
}

export interface HowToResult {
  language: HowToLanguage;
  /** The pages of the app that do it, by their id (`copilotHowTo.places.<id>`) and route. */
  places: Array<{ id: string; to: string }>;
  passages: HowToPassage[];
  /** The guide that matched best: where «open the guide» goes. */
  guide: { slug: string; title: string; route: string } | null;
}

const MAX_PASSAGES = 3;

const docRoute = (slug: string): string => `/app/docs/${slug}`;

export async function findHowTo(question: string, language: HowToLanguage): Promise<HowToResult> {
  // A long request tells its story before it asks: the guides are searched for what it asks, not for every word of the story.
  const asked = howToSentences(question);
  const concepts = conceptsOf(asked.length && question.split(/\s+/).length > 30 ? asked.join(" ") : question);
  const [{ docEntries }, { withGeneratedDocs, localizedDoc }, { loadDocMarkdown }] = await Promise.all([import("@/lib/generated-docs"), import("@/lib/docs"), import("@/lib/docContent")]);
  const entries = withGeneratedDocs(docEntries);
  const ranked = rankDocs(concepts, entries.map((entry) => ({ slug: entry.slug, title: localizedDoc(entry, language).title, summary: localizedDoc(entry, language).summary, skip: entry.group === "packages", extra: [entry.translations.en?.title ?? "", entry.translations.en?.summary ?? "", entry.translations.it?.title ?? "", entry.translations.it?.summary ?? ""] })));
  const passages: HowToPassage[] = [];
  for (const doc of ranked) {
    const entry = entries.find((candidate) => candidate.slug === doc.slug);
    if (!entry) continue;
    const markdown = await loadDocMarkdown(entry, language).catch(() => "");
    const title = localizedDoc(entry, language).title;
    for (const section of rankSections(concepts, splitSections(markdown), 1)) {
      passages.push({ slug: entry.slug, title, route: docRoute(entry.slug), heading: section.heading, text: clipPassage(section.body) });
    }
    if (passages.length >= MAX_PASSAGES) break;
  }
  const best = ranked[0];
  return {
    language,
    places: placesFor(concepts).map((place) => ({ id: place.id, to: place.to })),
    passages: passages.slice(0, MAX_PASSAGES),
    guide: best ? { slug: best.slug, title: localizedDoc(entries.find((entry) => entry.slug === best.slug)!, language).title, route: docRoute(best.slug) } : null,
  };
}

const textOf = (language: HowToLanguage) => i18n.getFixedT(language);

/** What the model reads as the tool's result: the pages that do it and the passages, in English labels (the passages are in the author's language when the guide has it). */
export function howToForModel(result: HowToResult): string {
  const t = textOf("en");
  const places = result.places.map((place) => `- ${t(`copilotHowTo.places.${place.id}.label`)} (${place.to}): ${t(`copilotHowTo.places.${place.id}.note`)}`);
  const passages = result.passages.map((passage) => `[${passage.title}${passage.heading ? ` > ${passage.heading}` : ""}] (${passage.route})\n${passage.text}`);
  if (!places.length && !passages.length) return "No guide of the app answers this: say so, answer only what you know of the app from the context, and offer to open the documentation.";
  return [
    places.length ? `Where in the app:\n${places.join("\n")}` : "",
    passages.length ? `From the guides:\n\n${passages.join("\n\n")}` : "",
    "Answer briefly in the author's language from this. The author sees a button for the page or the guide: do not write addresses.",
  ].filter(Boolean).join("\n\n");
}

/** What the author reads when no model answers (a model that cannot call tools): the same material, in their language. */
export function howToForAuthor(result: HowToResult): string {
  const t = textOf(result.language);
  if (!result.places.length && !result.passages.length) return t("copilotHowTo.none");
  const places = result.places.slice(0, 2).map((place) => t("copilotHowTo.place", { label: t(`copilotHowTo.places.${place.id}.label`), note: t(`copilotHowTo.places.${place.id}.note`) }));
  const passages = result.passages.map((passage) => `${t("copilotHowTo.guide", { title: passage.title, section: passage.heading ? ` › ${passage.heading}` : "" })}\n\n${passage.text}`);
  return [t("copilotHowTo.intro"), ...places, ...passages, passages.length ? t("copilotHowTo.more") : ""].filter(Boolean).join("\n\n");
}

/** The button under the answer: the page that does it, else the guide that matched best, else nothing. */
export function howToAction(result: HowToResult): Extract<AssistantAction, { kind: "navigate" }> | undefined {
  const t = textOf(result.language);
  const place = result.places[0];
  if (place) return { kind: "navigate", to: place.to, label: t("copilotHowTo.openPlace", { label: t(`copilotHowTo.places.${place.id}.label`) }) };
  if (result.guide) return { kind: "navigate", to: result.guide.route, label: t("copilotHowTo.openGuide", { title: result.guide.title }) };
  return undefined;
}
