import assert from "node:assert/strict";
import test from "node:test";
import { howToSentences, isExplicitNavigationPrompt, isHowToQuestion, isReaderEvaluationsNavigationPrompt } from "../src/assistant/orchestratorRules.ts";
import { conceptsOf, placesFor, rankDocs, rankSections, splitSections, clipPassage } from "../src/assistant/howTo/rank.ts";

// A question of how to do something is never taken for an order: the words of the thing the author wants to learn (open, research, create…) must not choose a tool.

// The brief the author wrote on the library, which ends in a question.
const AUTHOR = "devo creare una nuova saga, questa saga è basata sui nomi delle persone, e ogni libro parlerà della nascita di uno di quei nomi, e del perché, dobbiamo fare una ricerca approfondita su ogni libro e ogni libro si chiamerà come il nome del libro, partiremo da Alessandro. Una cosa interessante, è che il personaggio principale deve essere sempre quello del nome, ma può incontrare anche i personaggi degli altri libri, e quindi è un ecosistema che si trova a passare referenze tra i vari libri. I libri devono essere per un pubblico tra gli 8 e i 13 anni. Quindi da bambini ma neanche troppo. Come faccio a creare la saga?";

const HOW_TO = [
  AUTHOR,
  "Come faccio a creare una saga?",
  "come posso aprire un libro da GitHub?",
  "Dove cambio il modello?",
  "dove imposto il router?",
  "Scusa, come si fa a esportare il libro?",
  "Ok, come faccio ad aprire la ricerca? Grazie",
  "In che modo posso collegare un repository?",
  "How do I create a book?",
  "how can I open the research page?",
  "Where do I change the model?",
  "Hi! How to add a saga?",
  "what is the best way to show the readers?",
  "How can we add a book?",
  "dove possiamo cambiare la lingua?",
];
const NOT_HOW_TO = [
  "apri la ricerca",
  "Vai al capitolo 3",
  "open the reader",
  "go to chapter 3",
  "mostra le impostazioni",
  "Come faccio",           // no question mark: not a question
  "come è andato il capitolo 3?",
  "how long is chapter 3?",
  "Dove si trova Mara nel capitolo 3?",
  "Dove è nascosta la chiave?",
  "Come si chiama il pilota?",
  "Come funziona la magia nel libro?",
  "In che modo Mara scappa dal porto?",
  "Where is the key hidden?",
  "How is the pacing of chapter 3?",
  "How would Mara react to the news?",
  "How can Mara escape the harbor?",
  "where was Mara born?",
  "crea un capitolo sulla tempesta",
  "I want to know how I create a book, show me chapter 2",
  "",
];

test("a how-to question is recognised, in Italian and in English, even at the end of a long brief", () => {
  for (const prompt of HOW_TO) assert.equal(isHowToQuestion(prompt), true, prompt.slice(0, 60));
  for (const prompt of NOT_HOW_TO) assert.equal(isHowToQuestion(prompt), false, prompt.slice(0, 60));
});

test("what a long request asks is its question, not its story", () => {
  assert.deepEqual(howToSentences(AUTHOR), ["Come faccio a creare la saga?"]);
  assert.deepEqual(howToSentences("How do I add a saga? And where? Show me."), ["How do I add a saga?"]);
});

test("an order to go somewhere is short and is not a question; a brief or a question is never a navigation", () => {
  for (const prompt of ["apri la ricerca", "Vai al capitolo 3", "mostrami le impostazioni", "open the reader", "go to chapter 3", "take me to the settings", "naviga alla dashboard"]) assert.equal(isExplicitNavigationPrompt(prompt), true, prompt);
  for (const prompt of ["Come faccio ad aprire la ricerca?", "how do I open the reader?", AUTHOR, "per favore mostra " + "molte parole ".repeat(14), "creare una saga con i nomi"]) assert.equal(isExplicitNavigationPrompt(prompt), false, prompt.slice(0, 60));
  // The navigation to the evaluations of the readers follows the same rule.
  assert.equal(isReaderEvaluationsNavigationPrompt("apri le valutazioni dei lettori"), true);
  assert.equal(isReaderEvaluationsNavigationPrompt("come faccio ad aprire le valutazioni dei lettori?"), false);
});

test("the concepts of a question meet across the two languages", () => {
  assert.deepEqual(conceptsOf("Come faccio a creare una saga?").sort(), ["create", "saga"]);
  assert.deepEqual(conceptsOf("how do I create sagas").sort(), ["create", "saga"]);
  assert.ok(conceptsOf("dove cambio il modello?").includes("model"));
  assert.ok(conceptsOf("which model does the router use").includes("model"));
});

const DOCS = [
  { slug: "first-book", title: "Create your first book", summary: "GitHub account, PAT, repository creation and first book settings.", extra: ["Crea il primo libro"] },
  { slug: "sagas", title: "Sagas", summary: "A saga groups books that share characters, places, secrets and decisions.", extra: [] },
  { slug: "ai-router", title: "AI integrations and Router", summary: "Configure providers, models, task routing, fallbacks and costs.", extra: ["Integrazioni AI e Router", "Configura provider, modelli, task, fallback e costi."] },
  { slug: "chapters", title: "Create a chapter", summary: "Create chapters and scenes of the book.", extra: ["Crea un capitolo"] },
  { slug: "canon", title: "Create characters", summary: "Create characters, places and items of the canon.", extra: ["Crea personaggi"] },
  { slug: "notes", title: "Create notes", summary: "Create notes and drafts.", extra: ["Crea appunti"] },
  { slug: "create-narrarium-book", title: "create-narrarium-book", summary: "Starter CLI for scaffolding book repositories.", extra: [], skip: true },
];

test("the guide that answers is found by what the question is about, a package's README never", () => {
  const rank = (question) => rankDocs(conceptsOf(question), DOCS).map((doc) => doc.slug);
  assert.equal(rank("Come faccio a creare una saga?")[0], "sagas");
  assert.equal(rank("dove cambio il modello?")[0], "ai-router");
  assert.equal(rank("how do I create my first book?")[0], "first-book");
  assert.ok(!rank("create a book").includes("create-narrarium-book"));
});

test("a long request is searched for what it asks, so its story does not decide", () => {
  // Without the cut, «libri», «personaggi» and «pubblico» would pull the book guide; the question alone is about the saga.
  const asked = conceptsOf(howToSentences(AUTHOR).join(" "));
  assert.deepEqual(asked.sort(), ["create", "saga"]);
  assert.equal(rankDocs(asked, DOCS)[0].slug, "sagas");
});

test("the places of the app that do it are named by the question, the most specific first", () => {
  const to = (question) => placesFor(conceptsOf(question)).map((place) => place.to);
  assert.deepEqual(to("Come faccio a creare una saga?"), ["/app/books/add?kind=saga"]);
  assert.equal(to("how do I add a book")[0], "/app/books/add");
  assert.equal(to("dove cambio il modello?")[0], "/app/settings/ai-router");
  assert.deepEqual(to("what is a character?"), []);
});

test("a guide is cut at its headings, code and tables left out, and the part that answers comes first", () => {
  const markdown = "---\ntitle: x\n---\n# Sagas\n\nIntro.\n\n## The files\n\n```yaml\nsaga: x\n```\n\n| a | b |\n|---|---|\n\nThe manifest lists volumes.\n\n## In the app\n\n- **New saga** creates a saga: title, language, description.\n";
  const sections = splitSections(markdown);
  assert.deepEqual(sections.map((section) => section.heading), ["Sagas", "The files", "In the app"]);
  assert.ok(!sections.some((section) => section.body.includes("saga: x") || section.body.includes("| a |")));
  assert.equal(rankSections(conceptsOf("how do I create a saga in the app"), sections, 1)[0].heading, "In the app");
  assert.ok(clipPassage("a. ".repeat(400), 100).length <= 101);
});
