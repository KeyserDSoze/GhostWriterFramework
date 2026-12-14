/**
 * The pure part of «how do I…?»: what a question is about (its concepts, in English and Italian), which guide and which part of it answer, and which page of the app does what the
 * author asks. No i18n, no documents: the texts are given, so a test reads this without the app.
 */

const normalize = (text: string): string => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’`´]/g, " ").replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();

const STOP = new Set([
  "a", "al", "alla", "allo", "ai", "agli", "alle", "all", "in", "su", "sul", "sulla", "per", "con", "di", "da", "del", "della", "dei", "delle", "il", "lo", "la", "le", "i", "gli", "un", "una", "uno", "e", "o", "ma", "che", "chi", "cosa", "come", "dove", "quando", "si", "mi", "ti", "ci", "ho", "ha", "hanno", "sono", "devo", "dobbiamo", "voglio", "vorrei", "posso", "possiamo", "faccio", "fare", "fai", "fa", "puo", "possibile", "questo", "questa", "questi", "queste", "essere", "anche", "poi", "quindi", "ogni", "tra", "fra", "nel", "nella", "nei", "sua", "suo", "loro", "essa",
  "the", "an", "of", "to", "for", "on", "in", "at", "by", "with", "from", "and", "or", "but", "is", "are", "be", "do", "does", "how", "where", "what", "when", "which", "can", "could", "should", "would", "i", "my", "me", "we", "you", "it", "its", "this", "that", "these", "those", "need", "want", "make", "get", "set", "so", "if", "there", "about", "into",
]);

/** The words that mean the same thing in the app's two languages (and the endings of a word): one concept each. */
const CONCEPTS: ReadonlyArray<readonly [string, RegExp]> = [
  ["saga", /^(?:saga|saghe|sagas)$/],
  ["book", /^(?:libro|libri|book|books|volume|volumi|volumes?)$/],
  ["create", /^(?:crea|creo|creare|creiamo|creato|creata|create|creating|creation|creazione|nuovo|nuova|nuovi|nuove|new|aggiungere|aggiungo|aggiungi|add|adding|iniziare|inizio|start|starting)$/],
  ["model", /^(?:modello|modelli|model|models|llm)$/],
  ["router", /^(?:router|routing|instradamento|instradare|task)$/],
  ["integration", /^(?:integrazione|integrazioni|integration|integrations|provider|fornitore|chiave|chiavi|key|keys|api|openai|azure|anthropic|gemini)$/],
  ["github", /^(?:github|git|repository|repo|branch|sync|sincronizzazione|sincronizzare|sincronizza|synchronization|synchronize|commit|push|pull)$/],
  ["cost", /^(?:costo|costi|cost|costs|spesa|spese|budget|prezzo|prezzi|price|spending)$/],
  ["tool", /^(?:strumento|strumenti|tool|tools|abilitare|disabilitare|enable|disable)$/],
  ["copilot", /^(?:copilota|copilot|assistente|assistant|chat|fantasmino)$/],
  ["chapter", /^(?:capitolo|capitoli|chapter|chapters|scena|scene|paragrafo|paragrafi|paragraph|paragraphs)$/],
  ["research", /^(?:ricerca|ricerche|research|approfondita|approfondire|wikipedia|fonti|sources|deep)$/],
  ["character", /^(?:personaggio|personaggi|character|characters|canone|canon|luogo|luoghi|location|locations)$/],
  ["export", /^(?:esporta|esportare|esportazione|export|epub|pdf|pubblicare|publish|publishing)$/],
  ["reader", /^(?:lettore|lettori|reader|readers|valutazione|valutazioni|evaluation|evaluations)$/],
  ["autopilot", /^(?:autopilot|autopilota|pilota)$/],
  ["outline", /^(?:sinossi|scaletta|outline|synopsis|bibbia|bible|trama|plot)$/],
  ["language", /^(?:lingua|lingue|language|languages|italiano|inglese|english|italian)$/],
  ["audience", /^(?:pubblico|bambini|ragazzi|eta|age|ages|kids|children|audience|target|lettori)$/],
];

/** The concept of a word: the one of the table, else the word itself cut to five letters (so «saga» and «sagas», «creare» and «creating» meet). */
export function conceptOf(word: string): string {
  for (const [concept, pattern] of CONCEPTS) if (pattern.test(word)) return concept;
  return word.length > 5 ? word.slice(0, 5) : word;
}

/** What a text is about: its concepts, once each, without the little words. */
export function conceptsOf(text: string): string[] {
  return [...new Set(normalize(text).split(" ").filter((word) => word.length > 1 && !STOP.has(word)).map(conceptOf))];
}

export interface RankableDoc {
  slug: string;
  title: string;
  summary: string;
  /** The titles and summaries in each language: a question in Italian finds a guide whose English summary says the word, and the other way round. */
  extra?: readonly string[];
  /** A document that is not for the app's author (the README of a package): never an answer. */
  skip?: boolean;
}

/** How much a concept says: one that few documents have counts more than one that nearly all have («book», «create»), so a long question is not drowned by its common words. */
function weights(sets: ReadonlyArray<ReadonlySet<string>>): (concept: string) => number {
  const frequency = new Map<string, number>();
  for (const set of sets) for (const concept of set) frequency.set(concept, (frequency.get(concept) ?? 0) + 1);
  return (concept) => Math.log(1 + sets.length / (1 + (frequency.get(concept) ?? 0)));
}

/** The documents that answer a question, best first: a concept in a title weighs three times one in a summary. */
export function rankDocs(question: readonly string[], docs: readonly RankableDoc[], limit = 3): RankableDoc[] {
  const candidates = docs.filter((doc) => !doc.skip);
  const titles = candidates.map((doc) => new Set(conceptsOf(`${doc.title} ${doc.slug.replace(/-/g, " ")}`)));
  const rests = candidates.map((doc) => new Set(conceptsOf([doc.summary, ...(doc.extra ?? [])].join(" "))));
  const weight = weights(candidates.map((_, index) => new Set([...titles[index], ...rests[index]])));
  const scored = candidates.map((doc, index) => ({ doc, score: question.reduce((sum, concept) => sum + weight(concept) * ((titles[index].has(concept) ? 3 : 0) + (rests[index].has(concept) ? 1 : 0)), 0) }));
  return scored.filter((entry) => entry.score > 0).sort((left, right) => right.score - left.score).slice(0, limit).map((entry) => entry.doc);
}

export interface Section {
  heading: string;
  body: string;
}

/** A markdown text cut at its headings: each part is its heading and the paragraphs under it (code blocks and tables left out). */
export function splitSections(markdown: string): Section[] {
  const sections: Section[] = [];
  let current: { heading: string; lines: string[] } = { heading: "", lines: [] };
  let fenced = false;
  const close = () => {
    const body = current.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body) sections.push({ heading: current.heading, body });
  };
  for (const line of markdown.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")) {
    if (/^```/.test(line)) { fenced = !fenced; continue; }
    if (fenced || /^\s*\|/.test(line)) continue;
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) { close(); current = { heading: heading[1].replace(/[`*_]/g, "").trim(), lines: [] }; continue; }
    current.lines.push(line);
  }
  close();
  return sections;
}

/** The parts of a text that say most about a question: a concept in the heading weighs three times one in the body; a part with none is left out. */
export function rankSections(question: readonly string[], sections: readonly Section[], limit = 2): Section[] {
  const headings = sections.map((section) => new Set(conceptsOf(section.heading)));
  const bodies = sections.map((section) => new Set(conceptsOf(section.body)));
  const weight = weights(sections.map((_, index) => new Set([...headings[index], ...bodies[index]])));
  const scored = sections.map((section, index) => ({ section, score: question.reduce((sum, concept) => sum + weight(concept) * ((headings[index].has(concept) ? 3 : 0) + (bodies[index].has(concept) ? 1 : 0)), 0) }));
  return scored.filter((entry) => entry.score > 0).sort((left, right) => right.score - left.score).slice(0, limit).map((entry) => entry.section);
}

/** A passage as long as the model needs: whole paragraphs up to `max` characters, the rest cut at a paragraph or a sentence. */
export function clipPassage(text: string, max = 700): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf("\n\n"), cut.lastIndexOf(". "));
  return `${(end > max / 2 ? cut.slice(0, end + 1) : cut).trim()}…`;
}

/** A place of the app that does what a question asks, by the concepts that name it (`all`: every one must be in the question; `any`: one is enough). */
export interface Place {
  id: string;
  to: string;
  all?: readonly string[];
  any?: readonly string[];
}

export const PLACES: readonly Place[] = [
  { id: "new-saga", to: "/app/books/add?kind=saga", all: ["saga", "create"] },
  { id: "saga", to: "/app/books/add?kind=saga", all: ["saga"] },
  { id: "new-book", to: "/app/books/add", all: ["book", "create"] },
  { id: "models", to: "/app/settings/ai-router", any: ["model", "router"] },
  { id: "integrations", to: "/app/settings/ai-integrations", any: ["integration"] },
  { id: "github", to: "/app/settings/github", any: ["github"] },
  { id: "costs", to: "/app/settings/costs", any: ["cost"] },
  { id: "tools", to: "/app/settings/tools", all: ["tool", "copilot"] },
];

/** The places that a question names, the most specific first (a place that needs two concepts before one that needs one). */
export function placesFor(question: readonly string[]): Place[] {
  const has = new Set(question);
  const hits = PLACES.filter((place) => (place.all ? place.all.every((concept) => has.has(concept)) : true) && (place.any ? place.any.some((concept) => has.has(concept)) : true));
  return hits.sort((left, right) => (right.all?.length ?? 0) - (left.all?.length ?? 0)).filter((place, index, list) => list.findIndex((other) => other.to === place.to) === index);
}
