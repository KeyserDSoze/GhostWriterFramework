import { z } from "zod";
import {
  SAGA_FILE,
  VISION_SECTIONS,
  findSagaBook,
  parseMarkdown,
  readSagaManifest,
  renderMarkdown,
  reorderSagaBooks,
  sagaBooksInOrder,
  serializeSagaManifest,
  updateSagaBook,
  type SagaBookStatus,
  type SagaManifest,
  type VisionSection,
} from "narrarium-engine";
import { applyConstitutionChanges, type ConstitutionChange } from "@/outline/constitutionModel";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import { changeCounts, pageEditsRefusal, pageProposal, proposalHead, readPageFiles, shortValue } from "@/assistant/pages/proposal";
import { toolRefused, type ScopedTool, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { isSagaEntry, sagaEntries, sagaPageHref } from "@/saga/sagaCatalog";
import { libraryProjects } from "@/project/projectCatalog";
import { newProjectProposal, proposeAddBook, proposeAddSaga, proposeAddVolume, proposeCreateProject, proposeRemoveVolume, proposeRename, readProjects, readSagas, sagaPortsOf, say, sagaDescription, type SagaEnv } from "@/assistant/pages/projectTools";

export { sagaDescription, type SagaEnv };

/**
 * Projects and sagas with the Copilot, on the library («All books», the page that adds a book or a saga), on a project's page, on a saga's page and on a book of a project. A project is
 * a repository that holds books and sagas; a saga groups the books that share characters, places, secrets and decisions: both are CONTAINERS (the book itself is written by the
 * book's own pages and by the Brainstormer). This pack reads them (`read_projects`, `read_sagas`: names, ids, folders, language, reading order) and proposes ONE operation per card
 * (`projectTools.ts`): a new project with its saga and first books in one creation, a book or a saga added to a project, a volume added or taken out of a saga, a title changed. The confirm
 * runs the function the pages run (`projectConfirm.ts`) and nothing is written before. On a saga's page the changes to the saga itself (the description, the status and role of a volume,
 * the reading order, the Constitution) are the usual reviewed batch (`propose_saga_changes`).
 *
 * What it does not do: deep research per volume (it costs: only when asked), delete a book or a file, or create a repository on GitHub (the page that adds a book does).
 */

const PROMPT = [
  "The author is on the library (all books, or the page that adds a book or a saga), on a project's page, on a saga's page, or on a book. A PROJECT is one repository that holds books and sagas (the library groups them); a SAGA groups books that share characters, places, secrets and decisions (saga.md, its Bible, its Constitution); a VOLUME is a book of the saga. A book inside a project uses the project's language: you never choose one for it.",
  "Read first when you need ids or names: read_projects (projects, their sagas and books with ids, folders, language, reading order); read_sagas (the sagas).",
  "A NEW saga, a new book, or «a saga with its first volume X»: ONE call, propose_create_saga (when it is a saga) or propose_create_project (a book, or several), with the first volumes in `books`: the author sees ONE card that creates the project with everything in it and confirms. NEVER one call for the saga and another for its volume. Volumes only planned for later go in `volumes` (written in the description, not created). Plan it in your reply first (what the saga is, the first volume, the audience, the rule between volumes) and in the author's language.",
  "In a project that exists: propose_add_book (a new book; with `saga` it is a volume), propose_add_saga, propose_add_volume (a book that already exists joins a saga), propose_remove_volume (a volume leaves the saga: the book and its files stay), propose_rename (a book or a saga). Each one proposes a card; nothing is changed before the author confirms.",
  "On the page of a saga, change the saga itself with propose_saga_changes (description, status or role of a volume, the reading order, Constitution items). You cannot delete a book. Deep research per volume is the NEXT step and costs: offer it, never run it unasked.",
].join(" ");

const LANGUAGES = ["it", "en"] as const;
const STATUSES = ["planned", "writing", "written", "published"] as const satisfies readonly SagaBookStatus[];
const STATUS_WORDS: Record<SagaBookStatus, { en: string; it: string }> = {
  planned: { en: "planned", it: "pianificato" },
  writing: { en: "being written", it: "in scrittura" },
  written: { en: "written", it: "scritto" },
  published: { en: "published", it: "pubblicato" },
};

// ─── What the Copilot sees ──────────────────────────────────────────────────

/** The projects and sagas of the library in a few lines (names and ids; no file is read). */
export function sagaStateText(env: Pick<SagaEnv, "book" | "italian" | "context"> & { ports: ReturnType<typeof sagaPortsOf> }): string {
  const books = env.ports.books();
  const projects = libraryProjects(books);
  const sagas = sagaEntries(books);
  const here = env.book && isSagaEntry(env.book) ? env.book : null;
  const route = env.context?.route;
  const lines = [
    projects.length ? `Projects in the library: ${projects.length}.` : "The library has no project yet.",
    ...projects.map((project) => `- ${project.title} (project id ${project.projectId}${route?.kind === "project" && route.projectId === project.projectId ? ", open now" : ""}): ${project.sagas.length} saga(s), ${project.books.length} book(s)`),
    ...(sagas.length ? [`Sagas: ${sagas.map((saga) => `${saga.name} (id ${saga.id}${here?.id === saga.id ? ", open now" : ""})`).join("; ")}.`] : []),
    "Call read_projects for ids, folders, language and reading order.",
  ];
  return lines.join("\n");
}

// ─── A new saga ─────────────────────────────────────────────────────────────

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  language: z.enum(LANGUAGES).optional(),
  description: z.string().trim().max(2_000).optional(),
  audience: z.string().trim().max(300).optional(),
  rules: z.union([z.string().trim().max(600), z.array(z.string().trim().min(1).max(400)).max(10)]).optional(),
  volumes: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  books: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
}).strict();

const proposeCreateSaga: ScopedTool<z.infer<typeof createSchema>, SagaEnv> = {
  id: "propose_create_saga",
  description: "Proposes a NEW saga, with its first volumes, as ONE card the author confirms (it creates a project that holds the saga and each book of `books` as a volume, in one go; nothing is created before). «A saga with the first volume X» is ONE call with books:[\"X\"], never a second call for the book. It spends nothing",
  args: '{"title":"saga title","language"?:"it"|"en","description"?:"what ties the volumes together","audience"?:"readers and ages","rules"?:["a rule the volumes share"],"books"?:["titles of the volumes to CREATE NOW, in reading order"],"volumes"?:["titles of volumes only PLANNED for later: written in the description, not created"]}',
  schema: createSchema,
  writes: true,
  async run(args, env) {
    return newProjectProposal("propose_create_saga", env, { title: args.title, language: args.language, description: args.description, saga: { description: args.description }, books: args.books, audience: args.audience, rules: args.rules, planned: args.volumes });
  },
};

// ─── The page of a saga ─────────────────────────────────────────────────────

const volumeSchema = z.object({
  volume: z.string().trim().min(1).max(200),
  status: z.enum(STATUSES).optional(),
  role: z.string().trim().max(400).nullable().optional(),
}).strict();
const constitutionSchema = z.object({ section: z.enum(VISION_SECTIONS as unknown as [VisionSection, ...VisionSection[]]), text: z.string().trim().min(1).max(600) }).strict();
const changesSchema = z.object({
  summary: z.string().trim().max(300).optional(),
  description: z.string().trim().min(1).max(4_000).optional(),
  volumes: z.array(volumeSchema).max(30).optional(),
  order: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  constitution: z.array(constitutionSchema).max(10).optional(),
}).strict();

type Changes = z.infer<typeof changesSchema>;

/** A volume of the saga as the author names it: its place in the reading order, its title, or its reference. */
function volumeRef(manifest: SagaManifest, name: string): string | null {
  const books = sagaBooksInOrder(manifest, "reading");
  const byRef = findSagaBook(manifest, name);
  if (byRef) return byRef.ref;
  const number = /^\d+$/.test(name.trim()) ? Number(name) : null;
  const wanted = name.trim().toLowerCase();
  const found = books.find((book) => (number !== null && book.readingOrder === number) || book.title.trim().toLowerCase() === wanted) ?? books.find((book) => book.title.toLowerCase().includes(wanted));
  return found?.ref ?? null;
}

const VISION_FILE = "bible/vision.md";
const BOOK_FILE = "book.md";

const proposeSagaChanges: ScopedTool<Changes, SagaEnv> = {
  id: "propose_saga_changes",
  description: "On the page of a saga: proposes the changes of the saga as one reviewed batch the author applies, nothing written before: its description, the status or role of a volume, the reading order of the volumes, new items of its Constitution. It adds and removes no volume",
  args: '{"summary"?:"what changes, in a few words","description"?:"the whole new description","volumes"?:[{"volume":"title, number or ref","status"?:"planned|writing|written|published","role"?:"what it is in the saga"}],"order"?:["volume titles in the new reading order"],"constitution"?:[{"section":"experience|identity|messages_primary|messages_secondary|purpose|boundaries|principles|avoid|open_to_rethink|protected","text":"…"}]}',
  schema: changesSchema,
  writes: true,
  async run(args, env): Promise<ScopedToolOutcome> {
    const italian = env.italian;
    const refusal = pageEditsRefusal(env.settings);
    if (refusal) return toolRefused("propose_saga_changes", refusal);
    const book = env.book;
    if (!book || !isSagaEntry(book) || !env.branch || env.token === undefined) return toolRefused("propose_saga_changes", "This works on the page of a saga: the author is not on one. Say so, and offer to open the saga's page.");
    const target = { token: env.token, book, branch: env.branch };
    const current = await readPageFiles(target, [SAGA_FILE, BOOK_FILE, VISION_FILE]);
    const sagaFile = current.get(SAGA_FILE);
    if (!sagaFile) return toolRefused("propose_saga_changes", "The saga has no saga.md here: nothing can be proposed.");
    const reading = readSagaManifest(sagaFile.content);
    if (reading.problems.length) return toolRefused("propose_saga_changes", `saga.md cannot be read whole (${reading.problems.join("; ")}): it is never rewritten from a partial reading.`);
    let manifest = reading.value;
    const rows: PageChangeRow[] = [];
    const problems: string[] = [];
    const updates: AssistantFileUpdate[] = [];

    if (args.description !== undefined && args.description !== manifest.description) {
      rows.push({ id: "description", name: say(italian, "Description", "Descrizione"), change: "edited", from: shortValue(manifest.description) || "—", to: shortValue(args.description) });
      manifest = { ...manifest, description: args.description };
    }
    for (const patch of args.volumes ?? []) {
      const ref = volumeRef(manifest, patch.volume);
      if (!ref) { problems.push(say(italian, `«${patch.volume}» is not a volume of the saga.`, `«${patch.volume}» non è un volume della saga.`)); continue; }
      const before = findSagaBook(manifest, ref)!;
      const result = updateSagaBook(manifest, ref, { ...(patch.status ? { status: patch.status } : {}), ...(patch.role !== undefined ? { role: patch.role } : {}) });
      if (result.problems.length) { problems.push(`${before.title}: ${result.problems.join("; ")}`); continue; }
      manifest = result.manifest;
      const after = findSagaBook(manifest, ref)!;
      if (patch.status && after.status !== before.status) rows.push({ id: `${ref}:status`, name: `${before.title} · ${say(italian, "status", "stato")}`, change: "edited", from: STATUS_WORDS[before.status ?? "planned"][italian ? "it" : "en"], to: STATUS_WORDS[after.status ?? "planned"][italian ? "it" : "en"] });
      if (patch.role !== undefined && (after.role ?? "") !== (before.role ?? "")) rows.push({ id: `${ref}:role`, name: `${before.title} · ${say(italian, "role", "ruolo")}`, change: "edited", from: shortValue(before.role) || "—", to: shortValue(after.role) || "—" });
    }
    if (args.order?.length) {
      const refs = args.order.map((name) => volumeRef(manifest, name));
      const unknown = args.order.filter((_, index) => !refs[index]);
      const before = sagaBooksInOrder(manifest, "reading");
      if (unknown.length) problems.push(say(italian, `Not volumes of the saga: ${unknown.join(", ")}.`, `Non sono volumi della saga: ${unknown.join(", ")}.`));
      else if (new Set(refs).size !== refs.length || refs.length !== before.length) problems.push(say(italian, `The reading order must list every one of the ${before.length} volumes once.`, `L'ordine di lettura deve elencare una volta ciascuno dei ${before.length} volumi.`));
      else {
        const result = reorderSagaBooks(manifest, refs as string[], "reading_order");
        if (result.problems.length) problems.push(result.problems.join("; "));
        else {
          const names = (list: ReturnType<typeof sagaBooksInOrder>) => list.map((entry) => entry.title).join(" → ");
          manifest = result.manifest;
          const after = sagaBooksInOrder(manifest, "reading");
          if (names(before) !== names(after)) rows.push({ id: "reading-order", name: say(italian, "Reading order", "Ordine di lettura"), change: "edited", from: names(before), to: names(after) });
        }
      }
    }
    if (rows.length) {
      try {
        const content = serializeSagaManifest(manifest, sagaFile.content);
        if (content !== sagaFile.content) updates.push({ path: SAGA_FILE, content });
        if (args.description !== undefined) {
          const bookFile = current.get(BOOK_FILE);
          const document = bookFile ? parseMarkdown(bookFile.content) : null;
          if (bookFile && document && !document.error) {
            const next = renderMarkdown(document.frontmatter, manifest.description);
            if (next !== bookFile.content) updates.push({ path: BOOK_FILE, content: next });
          }
        }
      } catch (error) {
        return toolRefused("propose_saga_changes", error instanceof Error ? error.message : String(error));
      }
    }
    if (args.constitution?.length) {
      const changes: ConstitutionChange[] = args.constitution.map((item) => ({ kind: "add", section: item.section, text: item.text }));
      const result = applyConstitutionChanges(current.get(VISION_FILE)?.content ?? null, changes, new Date());
      if (result.ok === false) problems.push(say(italian, `The Constitution cannot take that (${result.refusal}): it is not proposed.`, `La Costituzione non può accoglierlo (${result.refusal}): non è proposto.`));
      else {
        updates.push({ path: VISION_FILE, content: result.content });
        for (const item of args.constitution) rows.push({ id: `vision:${item.section}:${rows.length}`, name: say(italian, `Constitution · ${item.section}`, `Costituzione · ${item.section}`), change: "created", to: shortValue(item.text) });
      }
    }
    if (!updates.length) return toolRefused("propose_saga_changes", problems.length ? problems.join(" ") : say(italian, "Nothing would change: the saga is already as asked.", "Non cambierebbe nulla: la saga è già come richiesto."));
    const proposal = pageProposal({ env: env as PageEnv, toolId: PAGE_TOOL, page: "saga", updates, current, rows, text: proposalHead({ en: `Changes to the saga «${manifest.title}»`, it: `Modifiche alla saga «${manifest.title}»` }, rows, italian, problems) });
    return { tool: "propose_saga_changes", kind: "proposal", message: proposal, text: `${changeCounts(rows, false)}. Shown to the author, who reviews and applies it: nothing is written before.${problems.length ? ` Not done: ${problems.join(" ")}` : ""}` };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };
const CREATE_PARAMETERS = { type: "object", required: ["title"], properties: { title: { type: "string" }, language: { type: "string", enum: [...LANGUAGES] }, description: { type: "string" }, audience: { type: "string" }, rules: STRING_LIST, volumes: STRING_LIST, books: STRING_LIST } };
const ADD_BOOK_PARAMETERS = { type: "object", required: ["title"], properties: { title: { type: "string" }, project: { type: "string" }, saga: { type: "string" } } };
const CHANGES_PARAMETERS = { type: "object", properties: { summary: { type: "string" }, description: { type: "string" }, volumes: { type: "array", items: { type: "object", properties: { volume: { type: "string" }, status: { type: "string", enum: [...STATUSES] }, role: { type: "string" } } } }, order: STRING_LIST, constitution: { type: "array", items: { type: "object", properties: { section: { type: "string", enum: [...VISION_SECTIONS] }, text: { type: "string" } } } } } };

/** The sagas page: the library, and the page of one saga. It has no book of its own to read (a saga is its own project), so it is loaded without one (`appLevel`). */
export const sagaPage: PageCapability = {
  id: "saga",
  appLevel: true,
  prompt: PROMPT,
  async state(env) {
    return sagaStateText({ book: (env as Partial<PageEnv>).book, italian: env.italian, ports: sagaPortsOf(env as SagaEnv), context: (env as Partial<PageEnv>).context });
  },
  tools: [readProjects, readSagas, proposeCreateProject, proposeCreateSaga, proposeAddBook, proposeAddSaga, proposeAddVolume, proposeRemoveVolume, proposeRename, proposeSagaChanges] as unknown as readonly PageTool[],
  fallbackToolId: pageChangeRule("saga"),
  proposeToolId: "propose_create_saga",
  proposeParameters: CREATE_PARAMETERS,
  proposeFor: (env) => (env.book && isSagaEntry(env.book) ? { toolId: "propose_saga_changes", parameters: CHANGES_PARAMETERS }
    : env.context?.route.kind === "project" ? { toolId: "propose_add_book", parameters: ADD_BOOK_PARAMETERS } : { toolId: "propose_create_saga", parameters: CREATE_PARAMETERS }),
};

export { sagaPageHref };
