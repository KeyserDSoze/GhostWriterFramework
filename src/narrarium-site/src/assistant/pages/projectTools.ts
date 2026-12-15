import { z } from "zod";
import { BOOK_FILE, findSagaBook, projectRootOf, readSagaManifest, sagaBookUid, sagaBooksInOrder } from "narrarium-engine";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import { pageEditsRefusal } from "@/assistant/pages/proposal";
import { toolData, toolRefused, type ScopedTool, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { fingerprint, type ProjectOp, type SettingsActionPreview } from "@/assistant/settingsActions";
import type { AssistantAction } from "@/assistant/store";
import type { PageEnv } from "@/assistant/pages/types";
import { isProjectMember, libraryProjects, projectKeyOf, projectPageHref, projectTitleOf, type LibraryProject } from "@/project/projectCatalog";
import { openProject, planBookInProject, planPaths, planSagaInProject, readProjectSnapshot, browserProjectPorts, type OpenProject, type ProjectPorts } from "@/project/projectActions";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import type { BookEntry } from "@/types/settings";

/**
 * The tools of the Copilot for the projects of the library: it reads them (`read_projects`, `read_sagas`) and proposes ONE operation as a card the author confirms
 * (`propose_create_project`, `propose_create_saga`, `propose_add_book`, `propose_add_saga`, `propose_add_volume`, `propose_remove_volume`, `propose_rename`). Nothing is
 * written before the confirmation, which runs the function the pages run (`assistant/pages/projectConfirm.ts`). The language of what is created inside a project is the
 * project's: no tool has a field for it (only a NEW project chooses one). A saga and a project are containers: nothing here writes the book itself.
 */

/** What the tools of this pack need: the part of a page's environment that is not about a book, and the ports to the library (the browser's unless a test gives its own). */
export type SagaEnv = Pick<PageEnv, "settings" | "italian" | "prompt" | "accountScope" | "signal"> & Partial<Pick<PageEnv, "book" | "branch" | "token" | "context">> & { ports?: SagaPorts; projectPorts?: ProjectPorts };

export const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

export const sagaPortsOf = (env: SagaEnv): SagaPorts => env.ports ?? browserSagaPorts();
export const projectPortsOf = (env: SagaEnv): ProjectPorts => env.projectPorts ?? browserProjectPorts();

const LANGUAGES = ["it", "en"] as const;
const LANGUAGE_NAMES = { it: { en: "Italian", it: "italiano" }, en: { en: "English", it: "inglese" } } as const;

const norm = (value: string) => value.trim().toLowerCase();

/** The description of a new saga, which becomes its `saga.md` and `book.md` body: what ties the volumes, the audience, the rules the volumes share, the volumes planned later. */
export function sagaDescription(input: { description?: string; audience?: string; rules?: string | string[]; volumes?: string[] }, italian: boolean): string {
  const rules = Array.isArray(input.rules) ? input.rules : input.rules ? [input.rules] : [];
  const volumes = input.volumes ?? [];
  return [
    input.description ?? "",
    input.audience ? `${say(italian, "Audience", "Pubblico")}: ${input.audience}` : "",
    rules.length ? `${say(italian, "Rules the volumes share", "Regole condivise tra i volumi")}:\n${rules.map((rule) => `- ${rule}`).join("\n")}` : "",
    volumes.length ? `${say(italian, "Volumes planned", "Volumi previsti")}:\n${volumes.map((title, index) => `${index + 1}. ${title}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

// ─── Where the author is, and what a name means ─────────────────────────────

/** The project the author is looking at: the project page, a saga's page, a book of a project; `null` anywhere else (the library, a book of an older repository). */
export function hereProjectKey(env: SagaEnv): string | null {
  const route = env.context?.route;
  if (route?.kind === "project") return route.projectId;
  return env.book && isProjectMember(env.book) ? projectKeyOf(env.book) : null;
}

/** The saga the author is on, when they are on a saga's page. */
export function hereSaga(env: SagaEnv): BookEntry | null {
  return env.book && isSagaEntry(env.book) ? env.book : null;
}

type Found<T> = { ok: T } | { error: string };

function listNames(entries: readonly { name: string }[]): string {
  return entries.map((entry) => `«${entry.name}»`).join(", ");
}

/** The project a name, an id or «here» means. */
export function resolveProject(env: SagaEnv, name: string | undefined): Found<LibraryProject> {
  const projects = libraryProjects(sagaPortsOf(env).books());
  const italian = env.italian;
  if (!name) {
    const key = hereProjectKey(env);
    const here = key ? projects.find((project) => project.projectId === key) : undefined;
    if (here) return { ok: here };
    if (projects.length === 1) return { ok: projects[0] };
    return { error: projects.length ? say(italian, `Say which project: ${projects.map((project) => `«${project.title}»`).join(", ")}.`, `Dì quale progetto: ${projects.map((project) => `«${project.title}»`).join(", ")}.`) : say(italian, "The library has no project yet: create one first.", "La libreria non ha ancora nessun progetto: creane uno prima.") };
  }
  const wanted = norm(name);
  const exact = projects.filter((project) => project.projectId === name || norm(project.title) === wanted || [...project.sagas, ...project.books].some((member) => member.id === name || norm(member.name) === wanted));
  const found = exact.length ? exact : projects.filter((project) => norm(project.title).includes(wanted) || [...project.sagas, ...project.books].some((member) => norm(member.name).includes(wanted)));
  if (found.length === 1) return { ok: found[0] };
  if (found.length > 1) return { error: say(italian, `«${name}» matches more than one project: ${found.map((project) => `«${project.title}»`).join(", ")}. Ask which.`, `«${name}» corrisponde a più di un progetto: ${found.map((project) => `«${project.title}»`).join(", ")}. Chiedi quale.`) };
  return { error: say(italian, `No project is called «${name}». The projects: ${projects.map((project) => `«${project.title}»`).join(", ") || "none"}.`, `Nessun progetto si chiama «${name}». I progetti: ${projects.map((project) => `«${project.title}»`).join(", ") || "nessuno"}.`) };
}

function pick(entries: readonly BookEntry[], name: string, italian: boolean, what: { en: string; it: string }): Found<BookEntry> {
  const wanted = norm(name);
  const exact = entries.filter((entry) => entry.id === name || norm(entry.name) === wanted);
  const found = exact.length ? exact : entries.filter((entry) => norm(entry.name).includes(wanted));
  if (found.length === 1) return { ok: found[0] };
  if (found.length > 1) return { error: say(italian, `«${name}» matches more than one ${what.en}: ${listNames(found)}. Ask which.`, `«${name}» corrisponde a più di un ${what.it}: ${listNames(found)}. Chiedi quale.`) };
  return { error: say(italian, `No ${what.en} of this project is called «${name}». ${entries.length ? `The ${what.en}s: ${listNames(entries)}.` : `It has no ${what.en}.`}`, `Nessun ${what.it} di questo progetto si chiama «${name}». ${entries.length ? `I ${what.it}: ${listNames(entries)}.` : `Non ha nessun ${what.it}.`}`) };
}

/** The saga of a project a name means; without a name, the saga the author is on, else the only saga the project has. */
export function resolveSaga(env: SagaEnv, project: LibraryProject, name: string | undefined, options: { fallbackToOnly: boolean }): Found<BookEntry> {
  const italian = env.italian;
  if (name) return pick(project.sagas, name, italian, { en: "saga", it: "saga" });
  const here = hereSaga(env);
  if (here && project.sagas.some((saga) => saga.id === here.id)) return { ok: here };
  if (options.fallbackToOnly && project.sagas.length === 1) return { ok: project.sagas[0] };
  return { error: project.sagas.length ? say(italian, `Say which saga: ${listNames(project.sagas)}.`, `Dì quale saga: ${listNames(project.sagas)}.`) : say(italian, `The project «${project.title}» has no saga.`, `Il progetto «${project.title}» non ha nessuna saga.`) };
}

const fingerprintOf = (op: ProjectOp, entries: readonly BookEntry[]) => fingerprint({ op, entries: entries.map((entry) => [entry.id, entry.name, entry.sagaId ?? null]) });

/** The proposal of one operation: the card (what will happen, the cost, how to take it back) and nothing written. */
function proposal(tool: string, env: SagaEnv, op: ProjectOp, preview: SettingsActionPreview, related: readonly BookEntry[]): ScopedToolOutcome {
  const italian = env.italian;
  const action: AssistantAction = {
    kind: "confirm-project-action",
    op,
    language: italian ? "it" : "en",
    preview,
    toolId: PAGE_TOOL,
    owner: "app",
    repo: "library",
    branch: "local",
    sourceRevision: fingerprintOf(op, related),
    sourceRevisions: {},
    generatedAt: new Date().toISOString(),
  };
  const text = [`**${preview.title}**`, preview.lines.map((line) => `- ${line}`).join("\n"), ...(preview.warnings ?? []).map((line) => `- ${line}`), say(italian, "Nothing is changed until you confirm.", "Non cambia nulla finché non confermi.")].join("\n\n");
  return { tool, kind: "proposal", message: { id: crypto.randomUUID(), role: "assistant", text, action }, text: `${preview.title}: shown to the author, who confirms it or not: nothing is changed before.` };
}

const NO_COST = (italian: boolean) => say(italian, "It costs nothing: no AI is called.", "Non costa nulla: non viene chiamata nessuna AI.");

async function openOwner(env: SagaEnv, project: LibraryProject): Promise<{ open: OpenProject } | { error: string }> {
  try {
    const open = await openProject(projectPortsOf(env), project.owner);
    if (!open.manifest) return { error: say(env.italian, `The project «${project.title}» cannot be read: ${open.problems.join("; ")}.`, `Il progetto «${project.title}» non si legge: ${open.problems.join("; ")}.`) };
    return { open };
  } catch (error) {
    return { error: error instanceof Error && error.name === "ProjectWorkingCopyMissingError" ? say(env.italian, `The working copy of the project «${project.title}» is not on this device: open one of its books here first.`, `La copia di lavoro del progetto «${project.title}» non è su questo dispositivo: apri prima qui uno dei suoi libri.`) : error instanceof Error ? error.message : String(error) };
  }
}

const refusalOf = (tool: string, env: SagaEnv): ScopedToolOutcome | null => {
  const refusal = pageEditsRefusal(env.settings);
  return refusal ? toolRefused(tool, refusal) : null;
};

// ─── Reading ────────────────────────────────────────────────────────────────

async function projectText(env: SagaEnv, project: LibraryProject, detailed: boolean): Promise<string> {
  const italian = env.italian;
  const ports = projectPortsOf(env);
  let open: OpenProject | null = null;
  try { open = await openProject(ports, project.owner); } catch { open = null; }
  const language = open?.manifest?.language;
  const head = `- «${project.title}» (project id ${project.projectId}${language ? `, ${say(italian, "language", "lingua")} ${language}` : ""}${open ? "" : `, ${say(italian, "its working copy is not on this device: folders and order cannot be read", "la sua copia di lavoro non è su questo dispositivo: cartelle e ordine non si leggono")}`})`;
  const lines = [head];
  const folderOf = (entry: BookEntry) => entry.root ? ` ${entry.root}` : "";
  for (const saga of project.sagas) {
    let volumes: string[] = [];
    let described = "";
    const store = open?.store;
    const file = store && saga.root ? await store.read(`${saga.root}/saga.md`).catch(() => null) : null;
    if (file) {
      const manifest = readSagaManifest(file.content).value;
      described = detailed && manifest.description.trim() ? `\n    ${say(italian, "Description", "Descrizione")}: ${manifest.description.trim().slice(0, 1_200)}` : "";
      volumes = sagaBooksInOrder(manifest, "reading").map((volume) => {
        const book = project.books.find((candidate) => candidate.bookUid === sagaBookUid(volume.ref));
        return `    ${volume.readingOrder}. ${volume.title} (${book ? `book id ${book.id},${folderOf(book)}` : say(italian, "not in this library", "non in questa libreria")}; ref ${volume.ref}; ${volume.status ?? "planned"})`;
      });
    }
    lines.push(`  ${say(italian, "Saga", "Saga")} «${saga.name}» (saga id ${saga.id},${folderOf(saga)}): ${file ? `${volumes.length} ${say(italian, "volume(s) in reading order", "volume/i in ordine di lettura")}` : say(italian, "volumes unknown (working copy not here)", "volumi sconosciuti (copia di lavoro non qui)")}${described}`);
    lines.push(...volumes);
  }
  const inSagas = new Set(project.books.filter((book) => book.sagaId && project.sagas.some((saga) => saga.id === book.sagaId)).map((book) => book.id));
  const loose = project.books.filter((book) => !inSagas.has(book.id));
  if (loose.length) lines.push(`  ${say(italian, "Books in no saga", "Libri in nessuna saga")}: ${loose.map((book) => `«${book.name}» (book id ${book.id},${folderOf(book)})`).join("; ")}`);
  return lines.join("\n");
}

/** The projects of the library (and the books and sagas of older repositories, which are in no project) as the model reads them: names, ids, folders, language, order. */
export async function projectsText(env: SagaEnv, options: { name?: string; sagasOnly?: boolean } = {}): Promise<{ text: string; matched: number; error?: string }> {
  const italian = env.italian;
  const books = sagaPortsOf(env).books();
  let projects = libraryProjects(books);
  if (options.name) {
    const found = resolveProject(env, options.name);
    if ("error" in found) return { text: found.error, matched: 0, error: found.error };
    projects = [found.ok];
  }
  if (options.sagasOnly) projects = projects.filter((project) => project.sagas.length > 0);
  const standalone = options.name ? [] : books.filter((entry) => !isProjectMember(entry) && (!options.sagasOnly || isSagaEntry(entry)));
  if (!projects.length && !standalone.length) return { text: options.sagasOnly ? say(italian, "The library has no saga yet.", "La libreria non ha ancora nessuna saga.") : say(italian, "The library has no project yet.", "La libreria non ha ancora nessun progetto."), matched: 0 };
  const blocks = await Promise.all(projects.map((project) => projectText(env, project, Boolean(options.name))));
  const older = standalone.map((entry) => `- «${entry.name}» (${isSagaEntry(entry) ? "saga" : "book"} id ${entry.id}): ${say(italian, "in a repository of its own (an older layout): not a project", "in un repository tutto suo (formato precedente): non è un progetto")}`);
  const title = options.sagasOnly ? say(italian, "Sagas of the library, by project", "Saghe della libreria, per progetto") : say(italian, "Projects of the library", "Progetti della libreria");
  return { text: [`${title}: ${projects.length}.`, ...blocks, ...older].join("\n"), matched: projects.length + standalone.length };
}

const readProjectsSchema = z.object({ project: z.string().trim().min(1).max(200).optional() }).strict();

export const readProjects: ScopedTool<z.infer<typeof readProjectsSchema>, SagaEnv> = {
  id: "read_projects",
  description: "Lists the projects of the library (a repository that holds books and sagas): each with its id, language, sagas and books with their ids, folders and reading order; one project, named, in detail. Reads only; use the ids it gives for the other tools",
  args: '{"project"?:"a project\'s title, id, or the name of one of its books or sagas"}',
  schema: readProjectsSchema,
  async run(args, env) {
    const result = await projectsText(env, { name: args.project });
    if (result.error) return toolRefused("read_projects", result.error);
    return toolData("read_projects", result.text);
  },
};

const readSagasSchema = z.object({ saga: z.string().trim().min(1).max(200).optional() }).strict();

export const readSagas: ScopedTool<z.infer<typeof readSagasSchema>, SagaEnv> = {
  id: "read_sagas",
  description: "Lists the sagas of the library with their volumes in reading order (title, book id, folder, status, project); one saga, named, with its description. Reads only",
  args: '{"saga"?:"a saga\'s name or id"}',
  schema: readSagasSchema,
  async run(args, env) {
    const books = sagaPortsOf(env).books();
    const sagas = books.filter((entry) => isSagaEntry(entry));
    if (!sagas.length) return toolData("read_sagas", say(env.italian, "The library has no saga yet.", "La libreria non ha ancora nessuna saga."));
    if (!args.saga) return toolData("read_sagas", (await projectsText(env, { sagasOnly: true })).text);
    const wanted = norm(args.saga);
    const chosen = sagas.filter((saga) => saga.id === args.saga || norm(saga.name).includes(wanted));
    if (!chosen.length) return toolRefused("read_sagas", `No saga is called «${args.saga}». The sagas: ${sagas.map((saga) => saga.name).join(", ")}.`);
    const keys = [...new Set(chosen.map((saga) => projectKeyOf(saga)))];
    const texts = await Promise.all(keys.map(async (key) => {
      const project = libraryProjects(books).find((candidate) => candidate.projectId === key);
      return project ? projectText(env, project, true) : `- «${chosen.find((saga) => projectKeyOf(saga) === key)?.name}»: ${say(env.italian, "in a repository of its own (an older layout)", "in un repository tutto suo (formato precedente)")}`;
    }));
    return toolData("read_sagas", texts.join("\n"), undefined, chosen.length === 1 ? { kind: "navigate", to: sagaPageHref(chosen[0].id), label: say(env.italian, "Open the saga", "Apri la saga") } : undefined);
  },
};

// ─── A new project (with its saga and first books) ──────────────────────────

const titleList = z.array(z.string().trim().min(1).max(200)).max(30);

const createProjectSchema = z.object({
  title: z.string().trim().min(1).max(200),
  language: z.enum(LANGUAGES).optional(),
  description: z.string().trim().max(2_000).optional(),
  saga: z.object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(2_000).optional() }).strict().optional(),
  books: titleList.optional(),
}).strict();

export interface NewProjectArgs {
  title: string;
  language?: "it" | "en";
  description?: string;
  saga?: { title?: string; description?: string } | null;
  books?: readonly string[];
  /** A saga's own wording: the audience, the rules the volumes share, the volumes planned LATER (text only), written in the saga's description. */
  audience?: string;
  rules?: string | readonly string[];
  planned?: readonly string[];
}

/** The card of a new project: ONE creation, whatever it holds (a book; a saga; a saga and its first books). */
export function newProjectProposal(tool: string, env: SagaEnv, args: NewProjectArgs): ScopedToolOutcome {
  const refused = refusalOf(tool, env);
  if (refused) return refused;
  const italian = env.italian;
  const language = args.language ?? (italian ? "it" : "en");
  const books = [...new Set((args.books ?? []).map((book) => book.trim()).filter(Boolean))];
  const hasSaga = Boolean(args.saga);
  if (!hasSaga && !books.length) return toolRefused(tool, say(italian, "A project needs a saga, a book, or both: ask the author which.", "Un progetto ha bisogno di una saga, di un libro, o di entrambi: chiedi all'autore quale."));
  const title = args.title.trim();
  const sagaTitle = (args.saga?.title ?? title).trim();
  const sagaText = hasSaga ? sagaDescription({ description: args.saga?.description ?? args.description, audience: args.audience, rules: args.rules as string | string[] | undefined, volumes: args.planned ? [...args.planned] : undefined }, italian) : "";
  const op: ProjectOp = { type: "create-project", title, language, description: args.description ?? "", saga: hasSaga ? { title: sagaTitle, description: sagaText } : null, books: books.map((book) => ({ title: book })) };
  const library = sagaPortsOf(env).books();
  const existing = library.filter((entry) => norm(entry.projectTitle ?? "") === norm(title) || (hasSaga && isSagaEntry(entry) && norm(entry.name) === norm(sagaTitle)));
  const lines = [
    say(italian, `Language: ${LANGUAGE_NAMES[language].en} (every book and saga added to this project will use it)`, `Lingua: ${LANGUAGE_NAMES[language].it} (la useranno tutti i libri e le saghe aggiunti a questo progetto)`),
    say(italian, "One repository kept on this device like a local book (you can publish it to GitHub later); no repository name is needed.", "Un repository tenuto su questo dispositivo come un libro locale (potrai pubblicarlo su GitHub in seguito); non serve un nome di repository."),
    ...(hasSaga ? [say(italian, `Saga «${sagaTitle}» (${projectRootOf("saga", "saga_001")}: saga.md, its description, the shared decisions)`, `Saga «${sagaTitle}» (${projectRootOf("saga", "saga_001")}: saga.md, la descrizione, le decisioni condivise)`)] : []),
    ...books.map((book, index) => say(italian, `${hasSaga ? `Volume ${index + 1}` : "Book"}: «${book}» (${projectRootOf("book", `book_${String(index + 1).padStart(3, "0")}`)})`, `${hasSaga ? `Volume ${index + 1}` : "Libro"}: «${book}» (${projectRootOf("book", `book_${String(index + 1).padStart(3, "0")}`)})`)),
    ...(hasSaga && !books.length ? [say(italian, "No volume yet: you can ask me to add the first one afterwards.", "Ancora nessun volume: puoi chiedermi di aggiungere il primo dopo.")] : []),
    ...(args.planned?.length ? [say(italian, `Planned volumes (only written in the saga's description, not created): ${args.planned.join(", ")}`, `Volumi previsti (scritti solo nella descrizione della saga, non creati): ${args.planned.join(", ")}`)] : []),
    NO_COST(italian),
  ];
  const what = hasSaga ? (books.length ? say(italian, `with a saga and ${books.length === 1 ? "its first book" : `its first ${books.length} books`}`, `con una saga e ${books.length === 1 ? "il suo primo libro" : `i suoi primi ${books.length} libri`}`) : say(italian, "with a saga", "con una saga")) : say(italian, `with ${books.length === 1 ? "a book" : `${books.length} books`}`, `con ${books.length === 1 ? "un libro" : `${books.length} libri`}`);
  const preview: SettingsActionPreview = {
    title: say(italian, `Create the project «${title}» ${what}`, `Creare il progetto «${title}» ${what}`),
    lines,
    ...(existing.length ? { warnings: [say(italian, `A project called «${title}» is in your library already: this would be a second one.`, `Nella tua libreria c'è già un progetto chiamato «${title}»: questo sarebbe il secondo.`)] } : {}),
    undo: say(italian, "Nothing is deleted or changed elsewhere. A project you do not want can be removed from the library like any book.", "Nulla viene eliminato o modificato altrove. Un progetto che non vuoi più si può togliere dalla libreria come qualsiasi libro."),
    confirm: say(italian, "Create the project", "Crea il progetto"),
  };
  return proposal(tool, env, op, preview, []);
}

export const proposeCreateProject: ScopedTool<z.infer<typeof createProjectSchema>, SagaEnv> = {
  id: "propose_create_project",
  description: "Proposes ONE new project as a card the author confirms (nothing is created before): a repository kept on this device that holds a book, or several, and/or a saga with its first volumes. «A saga with its first volume X» is ONE call with saga and books together; never a call for the saga and another for the book. It spends nothing",
  args: '{"title":"the project\'s title (for a saga, its title)","language"?:"it"|"en","description"?:"what it is","saga"?:{"title"?:"defaults to the project title","description"?:"what ties the volumes together"},"books"?:["titles of the books to create NOW (the volumes, when there is a saga), in reading order"]}',
  schema: createProjectSchema,
  writes: true,
  async run(args, env) {
    return newProjectProposal("propose_create_project", env, args);
  },
};

// ─── A book, a saga, a volume in a project that exists ──────────────────────

const addBookSchema = z.object({ title: z.string().trim().min(1).max(200), project: z.string().trim().min(1).max(200).optional(), saga: z.string().trim().min(1).max(200).optional() }).strict();

export const proposeAddBook: ScopedTool<z.infer<typeof addBookSchema>, SagaEnv> = {
  id: "propose_add_book",
  description: "Proposes a NEW book in a project that exists as a card the author confirms (its folder, its description and its line in the project, in one change; nothing before). With «saga» the book is a volume of that saga (on a saga's page: of that saga). Its language is the project's. A volume the author asks for is this tool",
  args: '{"title":"the book\'s title","project"?:"the project (title, id, or a book or saga of it); on a project, a saga or a book page: this one","saga"?:"the saga it is a volume of (name or id); omit for a book in no saga"}',
  schema: addBookSchema,
  writes: true,
  async run(args, env) {
    const refused = refusalOf("propose_add_book", env);
    if (refused) return refused;
    const italian = env.italian;
    const found = resolveProject(env, args.project);
    if ("error" in found) return toolRefused("propose_add_book", found.error);
    const project = found.ok;
    let saga: BookEntry | null = null;
    if (args.saga || hereSaga(env)) {
      const sagaFound = resolveSaga(env, project, args.saga, { fallbackToOnly: false });
      if ("error" in sagaFound) return toolRefused("propose_add_book", sagaFound.error);
      saga = sagaFound.ok;
    }
    const title = args.title.trim();
    if (project.books.some((book) => norm(book.name) === norm(title))) return toolRefused("propose_add_book", say(italian, `The project «${project.title}» has a book called «${title}» already: nothing to add.`, `Il progetto «${project.title}» ha già un libro chiamato «${title}»: non c'è nulla da aggiungere.`));
    const opened = await openOwner(env, project);
    if ("error" in opened) return toolRefused("propose_add_book", opened.error);
    const { open } = opened;
    const sagaItem = saga?.bookUid ? open.manifest!.sagas.find((item) => item.uid === saga!.bookUid) : undefined;
    if (saga && !sagaItem) return toolRefused("propose_add_book", say(italian, `«${saga.name}» is not listed by the project: nothing was proposed.`, `«${saga.name}» non è elencata dal progetto: non è stato proposto nulla.`));
    const snapshot = sagaItem ? await readProjectSnapshot(open.store, sagaItem.folder) : open.snapshot;
    const plan = planBookInProject(snapshot, { title, sagaUid: sagaItem?.uid ?? null }, new Date());
    if (plan.problems.length) return toolRefused("propose_add_book", say(italian, `This cannot be added: ${plan.problems.join("; ")}.`, `Non si può aggiungere: ${plan.problems.join("; ")}.`));
    const entity = plan.entities[0];
    const op: ProjectOp = { type: "add-book", projectId: project.projectId, title, ...(saga ? { sagaId: saga.id } : {}) };
    const preview: SettingsActionPreview = {
      title: saga ? say(italian, `Add «${title}» as a volume of the saga «${saga.name}»`, `Aggiungere «${title}» come volume della saga «${saga.name}»`) : say(italian, `Add the book «${title}» to the project «${project.title}»`, `Aggiungere il libro «${title}» al progetto «${project.title}»`),
      lines: [
        say(italian, `Folder: ${entity.root}`, `Cartella: ${entity.root}`),
        say(italian, `Language: ${open.manifest!.language} (the project's)`, `Lingua: ${open.manifest!.language} (quella del progetto)`),
        ...(saga ? [say(italian, `Its place: the last volume of the saga «${saga.name}», in one change with the project's list`, `Il suo posto: ultimo volume della saga «${saga.name}», in un solo cambiamento con l'elenco del progetto`)] : []),
        say(italian, `Written together: ${planPaths(plan).length} files (${planPaths(plan).slice(0, 4).join(", ")}${planPaths(plan).length > 4 ? ", …" : ""})`, `Scritti insieme: ${planPaths(plan).length} file (${planPaths(plan).slice(0, 4).join(", ")}${planPaths(plan).length > 4 ? ", …" : ""})`),
        NO_COST(italian),
      ],
      undo: say(italian, "Nothing is deleted. The book can leave the saga afterwards (ask me); its folder stays.", "Nulla viene eliminato. Il libro potrà uscire dalla saga dopo (chiedimelo); la sua cartella resta."),
      confirm: say(italian, "Add the book", "Aggiungi il libro"),
    };
    return proposal("propose_add_book", env, op, preview, [project.owner, ...(saga ? [saga] : [])]);
  },
};

const addSagaSchema = z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(2_000).optional(), project: z.string().trim().min(1).max(200).optional() }).strict();

export const proposeAddSaga: ScopedTool<z.infer<typeof addSagaSchema>, SagaEnv> = {
  id: "propose_add_saga",
  description: "Proposes a NEW saga in a project that exists as a card the author confirms (its folder and its line in the project, in one change; nothing before). Its language is the project's. It adds no volume (then propose_add_book with the saga)",
  args: '{"title":"the saga\'s title","description"?:"what ties the volumes together","project"?:"the project (title, id, or a book or saga of it); on a project, a saga or a book page: this one"}',
  schema: addSagaSchema,
  writes: true,
  async run(args, env) {
    const refused = refusalOf("propose_add_saga", env);
    if (refused) return refused;
    const italian = env.italian;
    const found = resolveProject(env, args.project);
    if ("error" in found) return toolRefused("propose_add_saga", found.error);
    const project = found.ok;
    const title = args.title.trim();
    if (project.sagas.some((saga) => norm(saga.name) === norm(title))) return toolRefused("propose_add_saga", say(italian, `The project «${project.title}» has a saga called «${title}» already: nothing to add.`, `Il progetto «${project.title}» ha già una saga chiamata «${title}»: non c'è nulla da aggiungere.`));
    const opened = await openOwner(env, project);
    if ("error" in opened) return toolRefused("propose_add_saga", opened.error);
    const description = args.description ?? "";
    const plan = planSagaInProject(opened.open.snapshot, { title, description }, new Date());
    if (plan.problems.length) return toolRefused("propose_add_saga", say(italian, `This cannot be added: ${plan.problems.join("; ")}.`, `Non si può aggiungere: ${plan.problems.join("; ")}.`));
    const op: ProjectOp = { type: "add-saga", projectId: project.projectId, title, description };
    const preview: SettingsActionPreview = {
      title: say(italian, `Add the saga «${title}» to the project «${project.title}»`, `Aggiungere la saga «${title}» al progetto «${project.title}»`),
      lines: [say(italian, `Folder: ${plan.entities[0].root}`, `Cartella: ${plan.entities[0].root}`), say(italian, `Language: ${opened.open.manifest!.language} (the project's)`, `Lingua: ${opened.open.manifest!.language} (quella del progetto)`), say(italian, "No volume yet: add the books afterwards.", "Ancora nessun volume: aggiungi i libri dopo."), NO_COST(italian)],
      undo: say(italian, "Nothing is deleted or changed elsewhere.", "Nulla viene eliminato o modificato altrove."),
      confirm: say(italian, "Add the saga", "Aggiungi la saga"),
    };
    return proposal("propose_add_saga", env, op, preview, [project.owner]);
  },
};

const addVolumeSchema = z.object({ book: z.string().trim().min(1).max(200), saga: z.string().trim().min(1).max(200).optional(), project: z.string().trim().min(1).max(200).optional() }).strict();

export const proposeAddVolume: ScopedTool<z.infer<typeof addVolumeSchema>, SagaEnv> = {
  id: "propose_add_volume",
  description: "Proposes that a book that ALREADY exists in the same project (and is in no saga) becomes the last volume of a saga: a card the author confirms (the saga's list and the book's link, in one change; nothing before). For a book that does not exist yet use propose_add_book",
  args: '{"book":"the existing book (title or id)","saga"?:"the saga (name or id); on a saga\'s page: this one","project"?:"the project, when not clear from the page"}',
  schema: addVolumeSchema,
  writes: true,
  async run(args, env) {
    const refused = refusalOf("propose_add_volume", env);
    if (refused) return refused;
    const italian = env.italian;
    const found = resolveProject(env, args.project);
    if ("error" in found) return toolRefused("propose_add_volume", found.error);
    const project = found.ok;
    const saga = resolveSaga(env, project, args.saga, { fallbackToOnly: true });
    if ("error" in saga) return toolRefused("propose_add_volume", saga.error);
    const free = project.books.filter((book) => !book.sagaId);
    const book = pick(free.length ? free : project.books, args.book, italian, { en: "book", it: "libro" });
    if ("error" in book) return toolRefused("propose_add_volume", book.error);
    if (book.ok.sagaId) return toolRefused("propose_add_volume", say(italian, `«${book.ok.name}» is a volume of a saga already: a book belongs to one saga at a time.`, `«${book.ok.name}» è già volume di una saga: un libro appartiene a una saga alla volta.`));
    const op: ProjectOp = { type: "add-volume", sagaId: saga.ok.id, bookId: book.ok.id };
    const preview: SettingsActionPreview = {
      title: say(italian, `Make «${book.ok.name}» a volume of the saga «${saga.ok.name}»`, `Rendere «${book.ok.name}» un volume della saga «${saga.ok.name}»`),
      lines: [say(italian, "It becomes the last volume in reading order; the saga's list and the book's link change in one commit.", "Diventa l'ultimo volume nell'ordine di lettura; l'elenco della saga e il collegamento del libro cambiano in un solo commit."), NO_COST(italian)],
      undo: say(italian, "Nothing is deleted. Ask me to take it out of the saga to put it back.", "Nulla viene eliminato. Chiedimi di toglierlo dalla saga per rimetterlo com'era."),
      confirm: say(italian, "Add the volume", "Aggiungi il volume"),
    };
    return proposal("propose_add_volume", env, op, preview, [saga.ok, book.ok]);
  },
};

const removeVolumeSchema = z.object({ volume: z.string().trim().min(1).max(200), saga: z.string().trim().min(1).max(200).optional(), project: z.string().trim().min(1).max(200).optional() }).strict();

export const proposeRemoveVolume: ScopedTool<z.infer<typeof removeVolumeSchema>, SagaEnv> = {
  id: "propose_remove_volume",
  description: "Proposes taking a volume OUT of a saga (a card the author confirms, in two steps by voice): the book and all its files stay, it only stops being a volume. Nothing before. The book is not deleted",
  args: '{"volume":"the volume (title, number in reading order, or id)","saga"?:"the saga; on a saga\'s page: this one","project"?:"the project, when not clear from the page"}',
  schema: removeVolumeSchema,
  writes: true,
  async run(args, env) {
    const refused = refusalOf("propose_remove_volume", env);
    if (refused) return refused;
    const italian = env.italian;
    const found = resolveProject(env, args.project);
    if ("error" in found) return toolRefused("propose_remove_volume", found.error);
    const project = found.ok;
    const saga = resolveSaga(env, project, args.saga, { fallbackToOnly: true });
    if ("error" in saga) return toolRefused("propose_remove_volume", saga.error);
    const opened = await openOwner(env, project);
    if ("error" in opened) return toolRefused("propose_remove_volume", opened.error);
    const sagaItem = opened.open.manifest!.sagas.find((item) => item.uid === saga.ok.bookUid);
    const file = sagaItem ? await opened.open.store.read(`${projectRootOf("saga", sagaItem.folder)}/saga.md`) : null;
    if (!file) return toolRefused("propose_remove_volume", say(italian, `The saga «${saga.ok.name}» has no saga.md here.`, `La saga «${saga.ok.name}» non ha saga.md qui.`));
    const manifest = readSagaManifest(file.content).value;
    const number = /^\d+$/.test(args.volume.trim()) ? Number(args.volume) : null;
    const wanted = norm(args.volume);
    const ordered = sagaBooksInOrder(manifest, "reading");
    const volume = findSagaBook(manifest, args.volume) ?? ordered.find((entry) => (number !== null && entry.readingOrder === number) || norm(entry.title) === wanted || sagaBookUid(entry.ref) === args.volume || project.books.find((book) => book.id === args.volume)?.bookUid === sagaBookUid(entry.ref)) ?? ordered.find((entry) => norm(entry.title).includes(wanted));
    if (!volume) return toolRefused("propose_remove_volume", say(italian, `«${args.volume}» is not a volume of the saga «${saga.ok.name}». Its volumes: ${ordered.map((entry) => `${entry.readingOrder}. ${entry.title}`).join(", ") || "none"}.`, `«${args.volume}» non è un volume della saga «${saga.ok.name}». I suoi volumi: ${ordered.map((entry) => `${entry.readingOrder}. ${entry.title}`).join(", ") || "nessuno"}.`));
    const op: ProjectOp = { type: "remove-volume", sagaId: saga.ok.id, ref: volume.ref, title: volume.title };
    const book = project.books.find((candidate) => candidate.bookUid === sagaBookUid(volume.ref));
    const preview: SettingsActionPreview = {
      title: say(italian, `Take «${volume.title}» out of the saga «${saga.ok.name}»`, `Togliere «${volume.title}» dalla saga «${saga.ok.name}»`),
      lines: [
        say(italian, `The book and every file of it stay${book?.root ? ` (${book.root})` : ""}: it stops being a volume of the saga, and the saga keeps it in its history of removed volumes.`, `Il libro e tutti i suoi file restano${book?.root ? ` (${book.root})` : ""}: smette di essere un volume della saga, e la saga lo tiene nella sua storia dei volumi rimossi.`),
        NO_COST(italian),
      ],
      warnings: [say(italian, "What the book took from the saga's shared canon no longer links to it.", "Quello che il libro prendeva dal canone condiviso della saga non è più collegato.")],
      undo: say(italian, "Nothing is deleted. Ask me to add the book back to the saga.", "Nulla viene eliminato. Chiedimi di rimettere il libro nella saga."),
      confirm: say(italian, "Take it out of the saga", "Toglilo dalla saga"),
    };
    return proposal("propose_remove_volume", env, op, preview, [saga.ok, ...(book ? [book] : [])]);
  },
};

const renameSchema = z.object({ target: z.string().trim().min(1).max(200), title: z.string().trim().min(1).max(200), project: z.string().trim().min(1).max(200).optional() }).strict();

export const proposeRename: ScopedTool<z.infer<typeof renameSchema>, SagaEnv> = {
  id: "propose_rename",
  description: "Proposes a new TITLE for a book or a saga of a project, as a card the author confirms (its own file, the project's list and the library change in one commit; nothing before). Folders are never renamed",
  args: '{"target":"the book or saga to rename (title or id; «this» on its own page)","title":"the new title","project"?:"the project, when not clear"}',
  schema: renameSchema,
  writes: true,
  async run(args, env) {
    const refused = refusalOf("propose_rename", env);
    if (refused) return refused;
    const italian = env.italian;
    const books = sagaPortsOf(env).books();
    const here = env.book && isProjectMember(env.book) ? env.book : null;
    let entry: BookEntry | null = null;
    if (/^(this|here|questo|questa|qui)$/i.test(args.target.trim())) entry = here;
    else {
      const found = args.project ? resolveProject(env, args.project) : null;
      if (found && "error" in found) return toolRefused("propose_rename", found.error);
      const named = found && "ok" in found ? found.ok : null;
      const pool = named ? [...named.sagas, ...named.books] : books.filter((candidate) => isProjectMember(candidate));
      const picked = pick(pool, args.target, italian, { en: "book or saga", it: "libro o saga" });
      if ("error" in picked) return toolRefused("propose_rename", picked.error);
      entry = picked.ok;
    }
    if (!entry) return toolRefused("propose_rename", say(italian, "Say which book or saga: the author is not on one.", "Dì quale libro o saga: l'autore non è su una di queste pagine."));
    if (!isProjectMember(entry)) return toolRefused("propose_rename", say(italian, `«${entry.name}» is in a repository of an older layout: it is renamed from its settings.`, `«${entry.name}» è in un repository di formato precedente: si rinomina dalle sue impostazioni.`));
    const title = args.title.trim();
    if (norm(entry.name) === norm(title) && entry.name === title) return toolRefused("propose_rename", say(italian, `«${entry.name}» is already called that.`, `«${entry.name}» si chiama già così.`));
    const kind = isSagaEntry(entry) ? say(italian, "saga", "saga") : say(italian, "book", "libro");
    const op: ProjectOp = { type: "rename", entryId: entry.id, title };
    const preview: SettingsActionPreview = {
      title: say(italian, `Rename the ${kind} «${entry.name}» to «${title}»`, `Rinominare ${isSagaEntry(entry) ? "la" : "il"} ${kind} «${entry.name}» in «${title}»`),
      lines: [say(italian, `Its ${kind === "saga" ? `saga.md and ${BOOK_FILE}` : BOOK_FILE}, ${isSagaEntry(entry) ? "" : "the saga's list when it is a volume, "}the project's list and the library change together; the folder keeps its name${entry.root ? ` (${entry.root})` : ""}.`, `${isSagaEntry(entry) ? `saga.md e ${BOOK_FILE}` : BOOK_FILE}, ${isSagaEntry(entry) ? "" : "l'elenco della saga se è un volume, "}l'elenco del progetto e la libreria cambiano insieme; la cartella mantiene il suo nome${entry.root ? ` (${entry.root})` : ""}.`), NO_COST(italian)],
      undo: say(italian, `Ask me to rename it back to «${entry.name}».`, `Chiedimi di rinominarlo di nuovo «${entry.name}».`),
      confirm: say(italian, "Rename", "Rinomina"),
    };
    return proposal("propose_rename", env, op, preview, [entry]);
  },
};

export const PROJECT_PARAMETERS = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string" },
    language: { type: "string", enum: [...LANGUAGES] },
    description: { type: "string" },
    saga: { type: "object", properties: { title: { type: "string" }, description: { type: "string" } } },
    books: { type: "array", items: { type: "string" } },
  },
} as const;

export { projectPageHref, projectTitleOf };
