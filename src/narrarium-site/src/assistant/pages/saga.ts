import { z } from "zod";
import {
  SAGA_FILE,
  VISION_SECTIONS,
  findSagaBook,
  newSagaManifest,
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
import { toolData, toolRefused, type ScopedTool, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { isSagaEntry, newBookInSagaHref, sagaEntries, sagaPageHref } from "@/saga/sagaCatalog";
import { sagaRepositoryFiles } from "@/saga/sagaModel";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import { sagaShelf, type SagaShelf } from "@/saga/sagaView";
import { fingerprint, type SettingsActionPreview } from "@/assistant/settingsActions";
import type { AssistantAction } from "@/assistant/store";

/**
 * Sagas with the Copilot, on the library («All books», the page that adds a book or a saga) and on the saga's own page. A saga is a project of its own (`saga.md`, its Bible and
 * the canon its volumes share) that groups books; this pack reads them (`read_sagas`), proposes a new one as a card the author confirms (`propose_create_saga`: the confirm runs
 * `createSagaProject`, the function the «New saga» form runs, and nothing is written before), and, on the saga's page, proposes changes to it as the usual reviewed batch
 * (`propose_saga_changes`: the description, the status and role of a volume, the reading order, the Constitution).
 *
 * What it cannot do, and says so: create a book (a volume is a book with a repository of its own: the form that adds a book does it, `/app/books/add?saga=<id>`), add a book
 * of the library to a saga (it is written in two repositories and in the library at once: the page of the saga does it, «Add a volume»), or remove a volume.
 */

const PROMPT = [
  "The author is on the library (all books, or the page that adds a book or a saga) or on the page of a saga. A saga groups books that share characters, places, secrets and decisions: it is a project of its own (saga.md, its Bible, its Constitution), and each volume is a book with a repository of its own.",
  "To create a saga call propose_create_saga once, with what the author told you (title, language, what ties the volumes together, the audience, the rules the volumes share, the volumes planned); the author sees what will be created and confirms: nothing is created before. Plan it in your reply first (what the saga is, the first volume's working title, the audience, the rule between volumes) and in the author's language.",
  "A volume is a book with its own repository: you cannot create one. After the saga exists, tell the author to use «Create a new book in this saga» on its page (the button is offered), and offer deep research per volume as the NEXT step: it costs, so never run it unasked.",
  "On the page of a saga, change it with propose_saga_changes (description, status or role of a volume, the reading order, Constitution items); adding or removing a volume is done on that page, not by you.",
].join(" ");

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

/** What the tools of this pack need: the part of a page's environment that is not about a book, and the ports to the library (the browser's unless a test gives its own). */
export type SagaEnv = Pick<PageEnv, "settings" | "italian" | "prompt" | "accountScope" | "signal"> & Partial<Pick<PageEnv, "book" | "branch" | "token">> & { ports?: SagaPorts };

const portsOf = (env: SagaEnv): SagaPorts => env.ports ?? browserSagaPorts();

const LANGUAGES = ["it", "en"] as const;
const LANGUAGE_NAMES = { it: { en: "Italian", it: "italiano" }, en: { en: "English", it: "inglese" } } as const;
const STATUSES = ["planned", "writing", "written", "published"] as const satisfies readonly SagaBookStatus[];
const STATUS_WORDS: Record<SagaBookStatus, { en: string; it: string }> = {
  planned: { en: "planned", it: "pianificato" },
  writing: { en: "being written", it: "in scrittura" },
  written: { en: "written", it: "scritto" },
  published: { en: "published", it: "pubblicato" },
};

// ─── What the Copilot sees ──────────────────────────────────────────────────

/** The sagas of the library in a few lines: no file is read (the volumes the library caches are counted). */
export function sagaStateText(env: Pick<SagaEnv, "book" | "italian"> & { ports: SagaPorts }): string {
  const books = env.ports.books();
  const sagas = sagaEntries(books);
  const here = env.book && isSagaEntry(env.book) ? env.book : null;
  return [
    sagas.length ? `Sagas in the library: ${sagas.length}.` : "The library has no saga yet.",
    ...sagas.map((saga) => `- ${saga.name} (id ${saga.id}${here?.id === saga.id ? ", open now" : ""}): ${books.filter((book) => book.sagaId === saga.id).length} volume(s) in the library`),
  ].join("\n");
}

function shelfText(saga: { id: string; name: string }, shelf: SagaShelf | null, full: boolean): string {
  if (!shelf) return `- ${saga.name} (id ${saga.id}): its working copy is not on this device, so its volumes cannot be read here.`;
  const volumes = shelf.volumes.map((volume) => `  ${volume.readingOrder}. ${volume.title}${volume.book ? "" : " (not in this library)"}`);
  const description = shelf.description.trim();
  return [
    `- ${shelf.title} (id ${saga.id}): ${shelf.volumes.length} volume(s)${full || !description ? "" : ` · ${shortValue(description, 200)}`}`,
    ...(full && description ? [`  Description: ${shortValue(description, 1200)}`] : []),
    ...volumes,
  ].join("\n");
}

const readSchema = z.object({ saga: z.string().trim().min(1).max(200).optional() }).strict();

const readSagas: ScopedTool<z.infer<typeof readSchema>, SagaEnv> = {
  id: "read_sagas",
  description: "Lists the sagas of the library with their volumes in reading order (title, whether the book is in the library); one saga, named, with its description. Reads only",
  args: '{"saga"?:"a saga\'s name or id"}',
  schema: readSchema,
  async run(args, env) {
    const ports = portsOf(env);
    const sagas = sagaEntries(ports.books());
    if (!sagas.length) return toolData("read_sagas", "The library has no saga yet.");
    const wanted = args.saga?.toLowerCase();
    const chosen = wanted ? sagas.filter((saga) => saga.id === args.saga || saga.name.toLowerCase().includes(wanted)) : sagas;
    if (!chosen.length) return toolRefused("read_sagas", `No saga is called «${args.saga}». The sagas: ${sagas.map((saga) => saga.name).join(", ")}.`);
    const shelves = await Promise.all(chosen.map(async (saga) => [saga, await sagaShelf(ports, saga).catch(() => null)] as const));
    const one = shelves.length === 1 ? shelves[0][0] : null;
    return toolData("read_sagas", shelves.map(([saga, shelf]) => shelfText(saga, shelf, Boolean(wanted))).join("\n"), undefined, one ? { kind: "navigate", to: newBookInSagaHref(one.id), label: say(env.italian, "Create a new book in this saga", "Crea un nuovo libro in questa saga") } : undefined);
  },
};

// ─── A new saga ─────────────────────────────────────────────────────────────

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  language: z.enum(LANGUAGES).optional(),
  description: z.string().trim().max(2_000).optional(),
  audience: z.string().trim().max(300).optional(),
  rules: z.union([z.string().trim().max(600), z.array(z.string().trim().min(1).max(400)).max(10)]).optional(),
  volumes: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
}).strict();

/** The description of the new saga, which becomes its `saga.md` and `book.md` body: what ties the volumes, the audience, the rules the volumes share, the volumes planned. */
export function sagaDescription(input: z.infer<typeof createSchema>, italian: boolean): string {
  const rules = Array.isArray(input.rules) ? input.rules : input.rules ? [input.rules] : [];
  const volumes = input.volumes ?? [];
  return [
    input.description ?? "",
    input.audience ? `${say(italian, "Audience", "Pubblico")}: ${input.audience}` : "",
    rules.length ? `${say(italian, "Rules the volumes share", "Regole condivise tra i volumi")}:\n${rules.map((rule) => `- ${rule}`).join("\n")}` : "",
    volumes.length ? `${say(italian, "Volumes planned", "Volumi previsti")}:\n${volumes.map((title, index) => `${index + 1}. ${title}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

const proposeCreateSaga: ScopedTool<z.infer<typeof createSchema>, SagaEnv> = {
  id: "propose_create_saga",
  description: "Proposes a new saga as a card the author confirms (what will be created is shown; the confirm runs the same creation as the «New saga» form, and nothing is written before). It creates no volume",
  args: '{"title":"saga title","language"?:"it"|"en","description"?:"what ties the volumes together","audience"?:"readers and ages","rules"?:["a rule the volumes share"],"volumes"?:["working titles, in reading order"]}',
  schema: createSchema,
  writes: true,
  async run(args, env) {
    const refusal = pageEditsRefusal(env.settings);
    if (refusal) return toolRefused("propose_create_saga", refusal);
    const italian = env.italian;
    const language = args.language ?? (italian ? "it" : "en");
    const description = sagaDescription(args, italian);
    let manifest: SagaManifest;
    try {
      manifest = newSagaManifest({ title: args.title, language, description });
    } catch (error) {
      return toolRefused("propose_create_saga", error instanceof Error ? error.message : String(error));
    }
    const existing = sagaEntries(portsOf(env).books()).filter((saga) => saga.name.trim().toLowerCase() === manifest.title.toLowerCase());
    const files = sagaRepositoryFiles(manifest).map((file) => file.path);
    const volumes = args.volumes ?? [];
    const preview: SettingsActionPreview = {
      title: say(italian, `Create the saga «${manifest.title}»`, `Creare la saga «${manifest.title}»`),
      lines: [
        say(italian, `Language: ${LANGUAGE_NAMES[language].en}`, `Lingua: ${LANGUAGE_NAMES[language].it}`),
        say(italian, "A repository of its own, kept on this device like a local book (you can publish it to GitHub later); no repository name is needed.", "Un repository tutto suo, conservato su questo dispositivo come un libro locale (potrai pubblicarlo su GitHub in seguito); non serve un nome di repository."),
        say(italian, `Files: ${["saga.md", ...files.filter((path) => path !== SAGA_FILE)].join(", ")}`, `File: ${["saga.md", ...files.filter((path) => path !== SAGA_FILE)].join(", ")}`),
        ...(args.audience ? [say(italian, `Audience: ${args.audience}`, `Pubblico: ${args.audience}`)] : []),
        ...(volumes.length ? [say(italian, `Volumes planned (written in the description; each is a book you create from the saga's page): ${volumes.join(", ")}`, `Volumi previsti (scritti nella descrizione; ognuno è un libro che crei dalla pagina della saga): ${volumes.join(", ")}`)] : []),
        say(italian, "It costs nothing: no AI is called.", "Non costa nulla: non viene chiamata nessuna AI."),
      ],
      ...(existing.length ? { warnings: [say(italian, `A saga called «${manifest.title}» is in your library already: this would be a second one.`, `Nella tua libreria c'è già una saga chiamata «${manifest.title}»: questa sarebbe la seconda.`)] } : {}),
      undo: say(italian, "Nothing is deleted or changed elsewhere. A saga you do not want can be removed from the library like any book.", "Nulla viene eliminato o modificato altrove. Una saga che non vuoi più si può togliere dalla libreria come qualsiasi libro."),
      confirm: say(italian, "Create the saga", "Crea la saga"),
    };
    const action: AssistantAction = {
      kind: "confirm-create-saga",
      title: manifest.title,
      language,
      description: manifest.description,
      preview,
      toolId: PAGE_TOOL,
      owner: "app",
      repo: "library",
      branch: "local",
      sourceRevision: fingerprint({ title: manifest.title, language, description: manifest.description }),
      sourceRevisions: {},
      generatedAt: new Date().toISOString(),
    };
    const text = [`**${preview.title}**`, preview.lines.map((line) => `- ${line}`).join("\n"), ...(preview.warnings ?? []).map((line) => `- ${line}`), say(italian, "Nothing is created until you confirm.", "Non viene creato nulla finché non confermi.")].join("\n\n");
    return { tool: "propose_create_saga", kind: "proposal", message: { id: crypto.randomUUID(), role: "assistant", text, action }, text: `${preview.title}: shown to the author, who confirms it or not: nothing is created before.` };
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
const CREATE_PARAMETERS = { type: "object", required: ["title"], properties: { title: { type: "string" }, language: { type: "string", enum: [...LANGUAGES] }, description: { type: "string" }, audience: { type: "string" }, rules: STRING_LIST, volumes: STRING_LIST } };
const CHANGES_PARAMETERS = { type: "object", properties: { summary: { type: "string" }, description: { type: "string" }, volumes: { type: "array", items: { type: "object", properties: { volume: { type: "string" }, status: { type: "string", enum: [...STATUSES] }, role: { type: "string" } } } }, order: STRING_LIST, constitution: { type: "array", items: { type: "object", properties: { section: { type: "string", enum: [...VISION_SECTIONS] }, text: { type: "string" } } } } } };

/** The sagas page: the library, and the page of one saga. It has no book of its own to read (a saga is its own project), so it is loaded without one (`appLevel`). */
export const sagaPage: PageCapability = {
  id: "saga",
  appLevel: true,
  prompt: PROMPT,
  async state(env) {
    return sagaStateText({ book: (env as Partial<PageEnv>).book, italian: env.italian, ports: portsOf(env as SagaEnv) });
  },
  tools: [readSagas, proposeCreateSaga, proposeSagaChanges] as unknown as readonly PageTool[],
  fallbackToolId: pageChangeRule("saga"),
  proposeToolId: "propose_create_saga",
  proposeParameters: CREATE_PARAMETERS,
  proposeFor: (env) => (env.book && isSagaEntry(env.book) ? { toolId: "propose_saga_changes", parameters: CHANGES_PARAMETERS } : { toolId: "propose_create_saga", parameters: CREATE_PARAMETERS }),
};

export { sagaPageHref };
