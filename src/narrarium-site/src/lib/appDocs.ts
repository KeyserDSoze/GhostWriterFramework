import type { DocEntry, DocGroup } from "@/lib/generated-docs";

/** Where the text of the guides is, from the root of the repository: `<slug>.<lang>.md`, a file for each language. */
const GUIDES = "src/narrarium-site/src/content/guides";

type GuideText = { title: string; summary: string };

/**
 * A guide of the app: its title and summary in each language. Its text is the file `src/content/guides/<slug>.<lang>.md`, loaded when the guide is
 * opened (a chunk of its own: see `loadDocMarkdown`), so what lists the guides (the menu of the help, the index of the documentation) carries no text.
 */
function entry(slug: string, group: DocGroup, en: GuideText, it: GuideText): DocEntry {
  return {
    title: en.title,
    href: `/docs/${slug}`,
    slug,
    group,
    groupLabel: group,
    sourcePath: `${GUIDES}/${slug}.en.md`,
    summary: en.summary,
    translations: {
      en: { ...en, sourcePath: `${GUIDES}/${slug}.en.md` },
      it: { ...it, sourcePath: `${GUIDES}/${slug}.it.md` },
    },
  };
}

/** The guides of the app, in the order the help lists them. To add one: its two files in `src/content/guides`, a line here, then `node scripts/generate-docs.mjs`. */
export const appDocEntries: DocEntry[] = [
  entry("overview", "overview", { title: "How Narrarium works", summary: "The application architecture, where data lives, and the main writing workflow." }, { title: "Come funziona Narrarium", summary: "Architettura dell'app, posizione dei dati e flusso principale di scrittura." }),
  entry("first-book", "guides", { title: "Create your first book", summary: "GitHub account, PAT, repository creation and first book settings." }, { title: "Crea il primo libro", summary: "Account GitHub, PAT, creazione repository e prime impostazioni del libro." }),
  entry("github-sync", "guides", { title: "Git, branches and synchronization", summary: "Local working copy, clean/dirty state, commits, pulls, pushes and recovery." }, { title: "Git, branch e sincronizzazione", summary: "Working copy locale, stati clean/dirty, commit, pull, push e recupero." }),
  entry("ai-router", "guides", { title: "AI integrations and Router", summary: "Configure providers, models, task routing, fallbacks, browser speech and costs." }, { title: "Integrazioni AI e Router", summary: "Configura provider, modelli, task, fallback, voce browser e costi." }),
  entry("book-structure", "reference", { title: "Books, chapters and paragraphs", summary: "Repository structure and the relationship between the main writing documents." }, { title: "Libri, capitoli e paragrafi", summary: "Struttura repository e relazione tra i principali documenti di scrittura." }),
  entry("three-environments", "guides", { title: "The three environments", summary: "Design, Scripting and Writing: what each one approves, consolidating and reopening, persistent instructions, and the autopilot on chosen units." }, { title: "I tre ambienti", summary: "Progettazione, Scripting e Scrittura: che cosa approva ognuno, consolidare e riaprire, istruzioni persistenti e l'autopilot sulle unità scelte." }),
  entry("outline", "guides", { title: "The Synopsis", summary: "Design: the plan of the book chapter by chapter, the Bible and the Studio; what the autopilot follows, how to edit, consolidate and regenerate it, and how to talk to the Copilot about it." }, { title: "La Sinossi", summary: "Progettazione: il piano del libro capitolo per capitolo, la Bibbia e lo Studio; cosa segue l'autopilot, come modificarla, consolidarla e rigenerarla, e come parlarne al Copilot." }),
  entry("scene-scripts", "guides", { title: "Scripting: the Scripts of the scenes", summary: "The Script of every scene: the Scripting pages, the editor in blocks or as text, generating scene scripts, proposals, readers and Director, and Scripting runs." }, { title: "Scripting: gli Script delle scene", summary: "Lo Script di ogni scena: le pagine dello Scripting, l'editor a blocchi o a testo, generare gli Script, proposte, lettori e Direttore, e i giri di Scripting." }),
  entry("writing-workflow", "guides", { title: "Writing: drafts, consolidated text and proposals", summary: "Your working draft, the consolidated text and the proposals that wait: the Writing pages, the Ghostwriter from a draft or a Script, comparing, using and refreshing." }, { title: "Scrittura: bozze, testo consolidato e proposte", summary: "La tua bozza di lavoro, il testo consolidato e le proposte in attesa: le pagine della Scrittura, il Ghostwriter da una bozza o da uno Script, confrontare, usare e aggiornare." }),
  entry("compare-merge", "guides", { title: "Compare and merge with a prompt", summary: "One comparison for the Synopsis, the Scripts, the prose and Brainstorming: keep, use, the Director, the readers, regenerate or merge with a prompt, and continue what stopped." }, { title: "Confrontare e unire con un prompt", summary: "Un solo confronto per Sinossi, Script, prosa e Brainstorming: mantieni, usa, il Direttore, i lettori, rigenera o unisci con un prompt, e riprendi ciò che si è fermato." }),
  entry("copilot-tools", "reference", { title: "Copilot, Fantasmino and tools", summary: "Text and voice assistants, Tool Registry, the tools of Design, Scripting and Writing, navigation, Git and local no-LLM actions." }, { title: "Copilot, Fantasmino e tool", summary: "Assistente testuale e vocale, Tool Registry, gli strumenti di Progettazione, Scripting e Scrittura, navigazione, Git e azioni locali senza LLM." }),
  entry("canon-research", "reference", { title: "Canon, research and assets", summary: "Characters, locations, factions, items, secrets, timelines, deep research and images." }, { title: "Canone, ricerche e asset", summary: "Personaggi, luoghi, fazioni, oggetti, segreti, timeline, Deep Research e immagini." }),
  entry("editorial-work", "guides", { title: "Editorial work", summary: "Sagas, the Constitution, editorial runs and their proposals, work on what exists, auditors, the Director's research, the memory of the room, the narrative network and alternatives." }, { title: "Lavoro editoriale", summary: "Saghe, Costituzione narrativa, giri editoriali e le loro proposte, lavoro su ciò che esiste, auditor, ricerche del Direttore, memoria della stanza, rete narrativa e alternative." }),
  entry("book-memory", "guides", { title: "The book memory", summary: "The compact, machine-kept state of the facts of the book: sections with sources, pin, edit and exclude, secrets by chapter, two sizes, the monthly and per-update limits, the log and the rebuild." }, { title: "La memoria del libro", summary: "Lo stato compatto, tenuto dalla macchina, dei fatti del libro: sezioni con fonti, fissare, modificare ed escludere, segreti per capitolo, due misure, i limiti mensile e per aggiornamento, il registro e la ricostruzione." }),
  entry("provocateurs-guardians", "guides", { title: "Provocateurs and Guardians", summary: "The two families of the editorial team who challenge and defend the work, never with a score: their pages, asking them about a passage, a scene or a chapter, and how runs and the autopilot use them." }, { title: "Provocatori e Guardiani", summary: "Le due famiglie della squadra editoriale che sfidano e difendono l'opera, mai con un voto: le loro pagine, chiedere a loro su un passo, una scena o un capitolo, e come le usano i giri e l'autopilot." }),
  entry("deep-research", "guides", { title: "Researchers and Deep Research", summary: "The Researchers and their modes (external sources, AI-only, the book's own sources), the archive, the Director's research in editorial runs and where a research runs." }, { title: "Ricercatori e Deep Research", summary: "I Ricercatori e le loro modalità (fonti esterne, solo AI, fonti del libro), l'archivio, le ricerche del Direttore nei giri editoriali e dove gira una ricerca." }),
  entry("evaluations-readers", "guides", { title: "Evaluations and simulated readers", summary: "Critical evaluation style, numeric scores, reader personas, separate evaluations and panel summaries." }, { title: "Valutazioni e lettori simulati", summary: "Stile valutativo critico, punteggi, Reader Persona, valutazioni separate e sintesi del panel." }),
  entry("autopilot", "guides", { title: "Autopilot, director and personal server", summary: "Let the autopilot write while the director decides as your stand-in, follow it live, intervene, and run it on your own server." }, { title: "Autopilot, direttore e server personale", summary: "Lascia scrivere l'autopilot mentre il direttore decide al posto tuo, seguilo in diretta, intervieni e fallo girare sul tuo server." }),
  entry("book-mcp", "guides", { title: "MCP server of a book", summary: "Let Claude Code, Cursor, VS Code, ChatGPT or Claude.ai read and edit a book on your personal server, and see which apps are connected." }, { title: "Server MCP di un libro", summary: "Fai leggere e modificare un libro del tuo server personale a Claude Code, Cursor, VS Code, ChatGPT o Claude.ai, e guarda quali app sono collegate." }),
  entry("reader-export", "guides", { title: "Reader and publishing", summary: "Reading settings, visible metadata, paragraph separators and book exports." }, { title: "Reader e pubblicazione", summary: "Impostazioni di lettura, metadati visibili, separatori ed export del libro." }),
  entry("privacy-settings", "reference", { title: "Settings, privacy and recovery", summary: "Cloud settings, credentials, chats, costs, migration, backup and repair." }, { title: "Impostazioni, privacy e recupero", summary: "Impostazioni cloud, credenziali, chat, costi, migrazione, backup e riparazione." }),
];
