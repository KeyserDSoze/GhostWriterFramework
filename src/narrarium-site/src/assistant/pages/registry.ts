import type { AppRouteContext, LoadedWriterContext } from "@/assistant/context";
import { classifyMutationIntent } from "@/assistant/mutationIntent";
import { readPageView } from "@/assistant/pages/view";
import { scopeForRoute } from "@/assistant/scopes";
import type { LoadedPage, PageCapability, PageEnv, PageId } from "@/assistant/pages/types";
import type { AppSettings, BookEntry } from "@/types/settings";

/**
 * The pages that have a contract with the Copilot, and where each of them is. A page's contract is loaded with the first request made on it (or with the first
 * tool of it the Copilot is asked to run elsewhere): neither the app nor the Copilot's panel carries the pages it is never asked about.
 */

/** The tool of the Copilot's catalogue that changes the page the author is on (the batch of its proposing tool): what the author turns on or off in Settings. */
export const PAGE_TOOL = "edit-page";

/** The sections of the canon whose entries have a page that works with the Copilot: the secrets and the timeline do not. */
export const CANON_PAGE_SECTIONS = ["characters", "locations", "factions", "items"] as const;

const LOADERS: Partial<Record<PageId, () => Promise<PageCapability>>> = {
  readers: () => import("@/assistant/pages/readers").then((module) => module.readersPage),
  ghostwriters: () => import("@/assistant/pages/ghostwriters").then((module) => module.ghostwritersPage),
  director: () => import("@/assistant/pages/director").then((module) => module.directorPage),
  "evaluation-style": () => import("@/assistant/pages/evaluationStyle").then((module) => module.evaluationStylePage),
  "autopilot-settings": () => import("@/assistant/pages/autopilotSettings").then((module) => module.autopilotSettingsPage),
  canon: () => import("@/assistant/pages/canon").then((module) => module.canonPage),
  chapter: () => import("@/assistant/pages/chapter").then((module) => module.chapterPage),
  environments: () => import("@/assistant/pages/environments").then((module) => module.environmentsPage),
  assets: () => import("@/assistant/pages/assets").then((module) => module.assetsPage),
  provocateurs: () => import("@/assistant/pages/team").then((module) => module.provocateursPage),
  guardians: () => import("@/assistant/pages/team").then((module) => module.guardiansPage),
  squads: () => import("@/assistant/pages/squads").then((module) => module.squadsPage),
  brainstormer: () => import("@/assistant/pages/brainstormer").then((module) => module.brainstormerPage),
  researchers: () => import("@/assistant/pages/researchers").then((module) => module.researchersPage),
  auditors: () => import("@/assistant/pages/auditors").then((module) => module.auditorsPage),
  autopilot: () => import("@/assistant/pages/autopilot").then((module) => module.autopilotPage),
  research: () => import("@/assistant/pages/research").then((module) => module.researchPage),
  "app-state": () => import("@/assistant/pages/appState").then((module) => module.appStatePage),
  "team-hub": () => import("@/assistant/pages/teamHub").then((module) => module.teamHubPage),
  annotations: () => import("@/assistant/pages/annotations").then((module) => module.annotationsPage),
  "book-settings": () => import("@/assistant/pages/bookSettings").then((module) => module.bookSettingsPage),
  audit: () => import("@/assistant/pages/audit").then((module) => module.auditPage),
  network: () => import("@/assistant/pages/network").then((module) => module.networkPage),
  saga: () => import("@/assistant/pages/saga").then((module) => module.sagaPage),
};

/** The pages that work without a book: loaded on the library and on a saga's page, where the Copilot has no book of its own (see `PageCapability.appLevel`). */
const APP_LEVEL_PAGES: ReadonlySet<PageId> = new Set<PageId>(["saga"]);

/** The words that name what a page is about, in English and in Italian: a request that has them, and changes something, is about that page. */
const PAGE_SUBJECTS: Partial<Record<PageId, RegExp>> = {
  readers: /(?<![\p{L}])(?:lettor[ei]|lettrice|lettrici|readers?|personas?)(?![\p{L}])/iu,
  ghostwriters: /(?<![\p{L}])(?:ghost ?writers?|scrittor[ei] fantasma|voc[ei] narrant[ei]|narrating voices?|writing voices?|writing style|stile di scrittura)(?![\p{L}])/iu,
  director: /(?<![\p{L}])(?:director|direttore|direttrice|regista|approval score|punteggio di approvazione|red lines|linee rosse)(?![\p{L}])/iu,
  "evaluation-style": /(?<![\p{L}])(?:criteri[oa]?|criterion|evaluation style|stile di valutazione|evaluation method|metodo di valutazione)(?![\p{L}])/iu,
  canon: /(?<![\p{L}])(?:personagg(?:io|i)|characters?|luogh?[io]|locations?|places?|fazion[ei]|factions?|oggett[oi]|items?|scheda|descrizione|description|alias(?:es)?)(?![\p{L}])/iu,
  provocateurs: /(?<![\p{L}])(?:provocat(?:ore|ori|rice|rici)|provocateurs?|devil'?s advocate|avvocato del diavolo)(?![\p{L}])/iu,
  guardians: /(?<![\p{L}])(?:guardian[oi]?|guardians?|sentinell[ae]|sentinels?)(?![\p{L}])/iu,
  squads: /(?<![\p{L}])(?:squad(?:s|re|ra)?|editorial squads?|squadr[ae] editorial[ei])(?![\p{L}])/iu,
  brainstormer: /(?<![\p{L}])(?:brainstormers?|brainstormer profiles?|profil[oi] del brainstormer)(?![\p{L}])/iu,
  researchers: /(?<![\p{L}])(?:researchers?|ricercator[ei]|ricercatrice|ricercatrici)(?![\p{L}])/iu,
  auditors: /(?<![\p{L}])(?:auditors?|revisor[ei]|revisora|revisore)(?![\p{L}])/iu,
  annotations: /(?<![\p{L}])(?:annotazion[ei]|annotations?|annotated|annotat[eo])(?![\p{L}])/iu,
  research: /(?<![\p{L}])(?:research files?|research notes?|file di ricerca|note di ricerca)(?![\p{L}])/iu,
  "book-settings": /(?<![\p{L}])(?:book title|title of (?:the|this) book|titolo del libro|book language|language of (?:the|this) book|lingua del libro|book metadata|metadati del libro)(?![\p{L}])/iu,
  audit: /(?<![\p{L}])(?:audit findings?|findings? of the audit|problemi dell'audit|segnalazioni dell'audit)(?![\p{L}])/iu,
  saga: /(?<![\p{L}])(?:sag[ah]e?|sagas?|progett[oi]|projects?|volum[ei]|volumes?)(?![\p{L}])/iu,
  network: /(?<![\p{L}])(?:thread points?|points? of (?:the |a )?threads?|punt[oi] (?:del|dei) fil[oi]|narrative threads?|fil[oi] narrativ[oi]|narrative network|rete narrativa)(?![\p{L}])/iu,
};

/**
 * What a request names, for the packs it is about even when the author is elsewhere: `PAGE_SUBJECTS` and the pages those words leave out (the chapter, the autopilot,
 * the Studio, the settings and costs, the team, the assets). Only the discovery of tools reads this (`packsNamedBy`: the prompt lists the tools of the packs a request
 * names, so a request that crosses pages needs no `tools_of`); the keyword rules of a model without tool calls keep `PAGE_SUBJECTS` alone.
 */
const EXTRA_SUBJECTS: Partial<Record<PageId, RegExp>> = {
  chapter: /(?<![\p{L}])(?:capitol[oi]|chapters?|scen[ae]|scenes?|paragraf[oi]|paragraphs?|congel\w+|freez\w+|frozen|chapter (?:title|summary|metadata|status)|stato del capitolo)(?![\p{L}])/iu,
  autopilot: /(?<![\p{L}])(?:autopilot|auto-?pilota|pilota automatic[oa]|autopilot plan|piano dell'autopilot|stop after|fermati dopo|skip the (?:quality )?review|salta la revisione)(?![\p{L}])/iu,
  "autopilot-settings": /(?<![\p{L}])(?:autopilot settings|impostazioni dell'autopilot|autopilot budget|budget dell'autopilot)(?![\p{L}])/iu,
  research: /(?<![\p{L}])(?:research|ricerca|ricerche|wikipedia|fonti|sources)(?![\p{L}])/iu,
  "book-settings": /(?<![\p{L}])(?:book settings|impostazioni del libro|book title|book language|export draft)(?![\p{L}])/iu,
  audit: /(?<![\p{L}])(?:audits?|audit report|rapporto di audit|findings?|segnalazion[ei])(?![\p{L}])/iu,
  environments: /(?<![\p{L}])(?:studio|editorial runs?|design runs?|writing runs?|scripting|script(?:s| runs?)?|run editorial[ei]|consolidat\w+|consolida\w*|reopen|riapri|merge versions|unisci le versioni|compare versions|confronta le versioni)(?![\p{L}])/iu,
  "app-state": /(?<![\p{L}])(?:costs?|costi|spen[dt]\w*|spes[aeo]|budget|settings|impostazioni|router|sync|sincronizza\w*|integrations?|integrazioni|model(?:s|lo|li)?)(?![\p{L}])/iu,
  "team-hub": /(?<![\p{L}])(?:editorial team|team editoriale|squadra editoriale|the team|il team)(?![\p{L}])/iu,
  assets: /(?<![\p{L}])(?:assets?|images?|immagin[ei]|covers?|copertin[ae]|portraits?|ritratt[oi])(?![\p{L}])/iu,
};

/** The packs a request names, in the order of their first word in it (the page the author is on included: the caller leaves it out). */
export function packsNamedBy(prompt: string): PageId[] {
  const hits: Array<{ id: PageId; at: number }> = [];
  for (const id of pageIds()) {
    const at = [PAGE_SUBJECTS[id], EXTRA_SUBJECTS[id]].flatMap((subject) => (subject ? [prompt.search(subject)] : [])).filter((index) => index >= 0).sort((left, right) => left - right)[0];
    if (at !== undefined) hits.push({ id, at });
  }
  return hits.sort((left, right) => left.at - right.at).map((hit) => hit.id);
}

/** The page a request names by its subject: the page the author is on when it does, else the first that it names; `null` when it names none. */
export function pageIdForPrompt(prompt: string, current?: PageId | null): PageId | null {
  const names = (id: PageId) => Boolean(LOADERS[id] && PAGE_SUBJECTS[id]?.test(prompt));
  if (current && names(current)) return current;
  return pageIds().find(names) ?? null;
}

/** The keyword rule of a page that proposes its changes: on the page, a request that names what the page is about and changes something is its batch. */
export function pageChangeRule(id: PageId): (prompt: string) => string | null {
  return (prompt) => (pageIdForPrompt(prompt, id) === id && classifyMutationIntent(prompt, PAGE_TOOL) === "positive" ? PAGE_TOOL : null);
}

/** The page of a route that has a contract with the Copilot, or `null`. */
export function pageIdForRoute(route: AppRouteContext): PageId | null {
  if (route.kind === "canon" && !(CANON_PAGE_SECTIONS as readonly string[]).includes(route.section)) return null;
  const id = scopeForRoute(route)?.pack ?? null;
  return id && LOADERS[id] ? id : null;
}

/** Every page that has a contract, in the order the Copilot lists their tools. */
export function pageIds(): PageId[] {
  return Object.keys(LOADERS) as PageId[];
}

export async function loadPageCapability(id: PageId): Promise<PageCapability> {
  const load = LOADERS[id];
  if (!load) throw new Error(`No page of the Copilot is called ${id}.`);
  return load();
}

/** The language the author reads a proposal in: the request's when it is clearly Italian or English, else the app's. */
export function promptReadsItalian(prompt: string, settings: Pick<AppSettings, "ui">): boolean {
  if (/(?<![\p{L}])(?:il|lo|gli|di|del|della|dei|degli|che|non|sono|crea|creami|togli|leva|spegni|accendi|tutti|solo|lettori|lettore|voglio|fammi|metti|cambia|rendi|questo|questa)(?![\p{L}])/iu.test(prompt)) return true;
  if (/(?<![\p{L}])(?:the|and|of|create|make|turn|remove|only|all|readers?|please|want|change|set|this)(?![\p{L}])/iu.test(prompt)) return false;
  return settings.ui.language === "it";
}

export interface BookEnvInput {
  context: LoadedWriterContext;
  settings: AppSettings;
  book: BookEntry | null;
  branch: string;
  token: string;
  prompt: string;
  accountScope: string | null;
  signal?: AbortSignal;
}

/** What the tools of a page work on when the request was made elsewhere in the book: the book, and no view of the page. `null` without a book. */
export function bookEnv(input: BookEnvInput): PageEnv | null {
  const structure = input.context.structure;
  if (!input.book || !structure) return null;
  return { settings: input.settings, book: input.book, branch: input.branch, token: input.token, structure, context: input.context, prompt: input.prompt, italian: promptReadsItalian(input.prompt, input.settings), view: null, accountScope: input.accountScope, signal: input.signal };
}

/**
 * The environment of a page that works without a book: what the request has of the app (the settings, the language, the book that is open when there is one). The tools of such a
 * page take only that (`SagaEnv`): the book, the structure and the context are what the page was loaded with, when it had them, and are never read as a book's.
 */
function appEnv(input: BookEnvInput, id: PageId): PageEnv {
  return {
    settings: input.settings,
    book: input.book as BookEntry,
    branch: input.branch,
    token: input.token,
    structure: input.context.structure as PageEnv["structure"],
    context: input.context,
    prompt: input.prompt,
    italian: promptReadsItalian(input.prompt, input.settings),
    view: readPageView(id),
    accountScope: input.accountScope,
    signal: input.signal,
  };
}

/**
 * The page of a request, with what the Copilot sees of it: `null` when the route has no contract or no book is open. A state that cannot be read is left out (the
 * request goes on with the rest of the context, as it did before pages had one).
 */
export async function loadPage(input: BookEnvInput, options: { lazyState?: boolean } = {}): Promise<LoadedPage | null> {
  const structure = input.context.structure;
  if (!input.context.route) return null;
  const id = pageIdForRoute(input.context.route);
  if (!id) return null;
  const appLevel = APP_LEVEL_PAGES.has(id);
  if (!appLevel && (!input.book || !structure)) return null;
  const capability = await loadPageCapability(id);
  const env: PageEnv = appLevel ? appEnv(input, id) : { ...bookEnv(input)!, view: readPageView(id) };
  const read = async (): Promise<string> => {
    try {
      return await capability.state(env);
    } catch (error) {
      if (input.signal?.aborted) throw error;
      return "";
    }
  };
  if (!options.lazyState) return { id, capability, env, state: await read(), instruction: pageInstruction(capability) };
  const page: LoadedPage = { id, capability, env, state: "", instruction: pageInstruction(capability) };
  let reading: Promise<void> | null = null;
  page.readState = () => (reading ??= read().then((state) => { page.state = state; }));
  return page;
}

/** What the model is told of the page, in its instructions: the page's own lines, and that the page comes first (its state goes as data). */
export function pageInstruction(capability: Pick<PageCapability, "prompt">): string {
  return `CURRENT PAGE. ${capability.prompt}\nWork on this page first: a request that could be about it is about it. The tools of the other pages are found with tools_of.`;
}
