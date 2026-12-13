import { z } from "zod";
import { parseDocument, stringify } from "yaml";
import { BRAINSTORMER_FILE, BRAINSTORMER_PROFILES_DIRECTORY, DEFAULT_BRAINSTORMER_PROFILE_ID, defaultBrainstormer, isValidProfileSlug, parseBrainstormer, slugifyAny, unescapePromptDataDeep, type BrainstormerProfile } from "narrarium-engine";
import { renderBrainstormerFile } from "@/narrarium/brainstormer";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import { fieldRow, pageEditsRefusal, pageProposal, proposalHead, readPageFiles, type CurrentFiles } from "@/assistant/pages/proposal";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";

/**
 * The Brainstormer page with the Copilot: the Brainstormer is a member of the team (not the brainstorm chat) whose profile — who it is, how bold, what it cares about,
 * what it refuses, its method — gives its voice to the design runs. The Copilot sees the book's Brainstormer profiles (the default `brainstormer.md` and the ones in
 * `brainstormers/`), reads them whole, proposes changes to the fields of one, and creates, chooses (a reviewed change of `book.md`) and deletes profiles. The files are
 * written as the page writes them (`renderBrainstormerFile`); a file with problems is never proposed over.
 */

const PROMPT = [
  "The author is on the Brainstormer page of the book: the Brainstormer is the co-author of the team that generates the ideas of a design run (the overview, the Synopsis, the design of chapters and scenes), in its own voice. It is not the brainstorm chat of the Planning page.",
  "Its profile: name, persona (who it is, how it argues), boldness (1-10: 1 keeps to what the genre expects, 10 questions the premise), priorities and avoid (lists: what it cares about, in order, and the clichés it refuses) and body (its method, Markdown).",
  "A book may have several Brainstormer profiles (the default brainstormer.md and the ones in brainstormers/): the book uses the one chosen in book.md. «This profile» is the one selected on the page.",
  "To change a profile call propose_brainstormer_changes once with every field to set (with \"profile\" for one other than the book's). To create one (from scratch or by copying another), to choose which one the book uses, or to delete one of the author's own call propose_brainstormer_profile: choosing is a reviewed change of book.md, and a profile is deleted alone, never in the same call as a creation or a choice; the default one and the one the book uses are never deleted.",
].join(" ");

const LABELS: Record<string, string> = { name: "Name", persona: "Persona", boldness: "Boldness", priorities: "Priorities", avoid: "Avoid", body: "Method" };
const KEYS = Object.keys(LABELS) as Array<keyof BrainstormerProfile>;
const LABELS_IT: Record<string, string> = { name: "Nome", persona: "Persona", boldness: "Audacia", priorities: "Priorità", avoid: "Da evitare", body: "Metodo" };

export interface BrainstormerEntry { id: string; path: string; name: string; custom: boolean }

/** The Brainstormer profiles of the book, the default first, as the page lists them. */
export function brainstormerEntries(env: Pick<PageEnv, "structure">): BrainstormerEntry[] {
  return [
    { id: DEFAULT_BRAINSTORMER_PROFILE_ID, path: BRAINSTORMER_FILE, name: "Default Brainstormer", custom: false },
    ...(env.structure.brainstormerProfiles ?? []).map((entry) => ({ id: entry.id, path: entry.path, name: entry.name || entry.slug, custom: true })),
  ];
}

/** The id of the profile the book uses (`brainstormer_profile` of book.md): the default when it names none, or one that does not exist. */
export function selectedBrainstormerId(env: Pick<PageEnv, "structure">): string {
  const id = env.structure.brainstormerProfileId;
  return id && brainstormerEntries(env).some((entry) => entry.id === id) ? id : DEFAULT_BRAINSTORMER_PROFILE_ID;
}

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

/** The profile a request names (id, slug, name, «default», «this» = the one open on the page); the open one, else the one the book uses, when it names none; `null` for one the book does not have. */
export function resolveBrainstormer(env: Pick<PageEnv, "structure" | "view">, ref?: string): BrainstormerEntry | null {
  const entries = brainstormerEntries(env);
  const open = typeof env.view?.profile === "string" ? entries.find((entry) => entry.id === env.view!.profile) : undefined;
  if (ref === undefined || !ref.trim() || /^(?:this|this profile|selected|questo|questo profilo|selezionato)$/.test(norm(ref))) return open ?? entries.find((entry) => entry.id === selectedBrainstormerId(env)) ?? entries[0];
  const wanted = norm(ref);
  if (/^(?:default|main|predefinit[oa]|brainstormer:main)$/.test(wanted)) return entries[0];
  return entries.find((entry) => norm(entry.id) === wanted || norm(entry.id.replace(/^brainstormer:custom:/, "")) === wanted) ?? entries.find((entry) => norm(entry.name) === wanted) ?? null;
}

function readEntry(env: Pick<PageEnv, "structure">, files: CurrentFiles, entry: BrainstormerEntry): { profile: BrainstormerProfile; exists: boolean; content: string | null } {
  const file = files.get(entry.path) ?? null;
  const language = env.structure.language;
  return file
    ? { profile: parseBrainstormer(file.content, language, { path: entry.path, id: entry.id }), exists: true, content: file.content }
    : { profile: { ...defaultBrainstormer(language), id: entry.id, path: entry.path }, exists: false, content: null };
}

function describe(profile: BrainstormerProfile, exists: boolean): string {
  const list = (values: readonly string[]) => (values.length ? values.join("; ") : "-");
  return [
    `Brainstormer: ${profile.name}${exists ? "" : " (the default: the file is not saved yet)"}; boldness ${profile.boldness}/10.`,
    `Persona: ${profile.persona || "-"}`,
    `Priorities: ${list(profile.priorities)}`,
    `Avoid: ${list(profile.avoid)}`,
    `Method: ${profile.body.trim().replace(/\s+/g, " ").slice(0, 1_500) || "-"}`,
  ].join("\n");
}

async function profilesText(env: PageEnv, files?: CurrentFiles): Promise<string> {
  const entries = brainstormerEntries(env);
  const used = selectedBrainstormerId(env);
  const read = files ?? await readPageFiles(env, entries.map((entry) => entry.path));
  const open = typeof env.view?.profile === "string" ? env.view.profile : null;
  const lines = entries.map((entry) => {
    const { profile, exists } = readEntry(env, read, entry);
    const flags = [entry.id === used ? "the book uses it" : "", entry.id === open ? "open on the page" : "", entry.custom ? `custom (${entry.path})` : "default", profile.warnings?.length ? `problems: ${profile.warnings.join("; ")}` : "", exists ? "" : "not saved yet"].filter(Boolean).join(", ");
    return `- ${profile.name} · ${entry.id} · boldness ${profile.boldness}/10 (${flags})`;
  });
  return [`Brainstormer profiles of the book: ${entries.length}; the book uses ${entries.find((entry) => entry.id === used)?.name ?? used}.`, ...lines].join("\n");
}

const list = z.array(z.string().max(400)).max(30);
const brainstormerSet = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  persona: z.string().max(4_000).optional(),
  boldness: z.number().min(1).max(10).optional(),
  priorities: list.optional(),
  avoid: list.optional(),
  body: z.string().max(30_000).optional(),
}).strict();
const reference = z.string().trim().min(1).max(200);
export const brainstormerChangesSchema = z.object({ summary: z.string().max(2_000).optional(), profile: reference.optional(), set: brainstormerSet }).strict();
type BrainstormerChanges = z.infer<typeof brainstormerChangesSchema>;

const MAX_NEW = 5;
export const brainstormerProfileSchema = z.object({
  summary: z.string().max(2_000).optional(),
  create: z.array(z.object({ name: z.string().trim().min(1).max(200), from: reference.optional(), set: brainstormerSet.optional() }).strict()).max(MAX_NEW).optional(),
  select: reference.optional(),
  remove: z.array(reference).max(MAX_NEW).optional(),
}).strict();
type BrainstormerProfileChanges = z.infer<typeof brainstormerProfileSchema>;

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

/** `book.md` with `brainstormer_profile` set to `id`: every other key and the body stay as they are. */
export function selectedBrainstormerBook(content: string | null, id: string): string {
  const match = content ? FRONTMATTER.exec(content) : null;
  if (!match) return `---\n${stringify({ brainstormer_profile: id }).trimEnd()}\n---\n\n${(content ?? "").trim()}\n`.replace(/\n\n\n$/, "\n");
  const doc = parseDocument(match[1]);
  doc.set("brainstormer_profile", id);
  return `---\n${String(doc).trimEnd()}\n---\n\n${match[2].trim()}\n`;
}

const labelOf = (key: string, italian: boolean) => (italian ? LABELS_IT : LABELS)[key] ?? key;

const readBrainstormer: PageTool = {
  id: "read_brainstormer",
  description: "the Brainstormer of the book whole (every field and its method), and the list of the book's Brainstormer profiles: without \"profile\" the one open on the page, else the one the book uses; with it another (id, slug or name; \"default\" for brainstormer.md)",
  args: '{"profile"?:"id, slug or name"}',
  schema: z.object({ profile: reference.optional() }).strict() as never,
  async run(args: { profile?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const entry = resolveBrainstormer(env, args.profile);
    if (!entry) return toolRefused("read_brainstormer", `The book has no Brainstormer «${args.profile}». ${await profilesText(env)}`);
    const files = await readPageFiles(env, brainstormerEntries(env).map((one) => one.path));
    const { profile, exists } = readEntry(env, files, entry);
    return toolData("read_brainstormer", `${await profilesText(env, files)}\n\n${describe(profile, exists)}\nThe whole method:\n${profile.body.trim() || "-"}`);
  },
};

const proposeBrainstormerChanges: PageTool = {
  id: "propose_brainstormer_changes",
  writes: true,
  description: "changes to the fields of a Brainstormer profile (the one open on the page, else the one the book uses, unless \"profile\" names another), shown to the author field by field (before and after) and applied only if the author confirms: \"set\" holds the fields to change, the others stay",
  args: '{"summary"?:"one sentence for the author","profile"?:"id, slug or name","set":{"name"?:"…","persona"?:"…","boldness"?:1-10,"priorities"?:["…"],"avoid"?:["…"],"body"?:"the method"}}',
  schema: brainstormerChangesSchema as never,
  async run(args: BrainstormerChanges, env: PageEnv): Promise<ScopedToolOutcome> {
    const tool = "propose_brainstormer_changes";
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused(tool, off);
    const entry = resolveBrainstormer(env, args.profile);
    if (!entry) return toolRefused(tool, `The book has no Brainstormer «${args.profile}». ${await profilesText(env)}`);
    const files = await readPageFiles(env, [entry.path]);
    const { profile, content } = readEntry(env, files, entry);
    if (profile.warnings?.length) return toolRefused(tool, `${entry.path} has problems the page shows (${profile.warnings.join("; ")}): the author corrects them on the page first.`);
    const set = unescapePromptDataDeep(args.set) as Partial<BrainstormerProfile>;
    const next: BrainstormerProfile = { ...profile, ...set };
    const file = renderBrainstormerFile(next, content);
    // What is written is what the engine reads back: a value it would not take is not proposed.
    const written = parseBrainstormer(file, env.structure.language, { path: entry.path, id: entry.id });
    const rows = KEYS.map((key) => fieldRow(String(key), labelOf(String(key), env.italian), profile[key], written[key]));
    if (!rows.some((row) => row.change === "edited")) return toolRefused(tool, "Nothing would change: the Brainstormer is already as asked.");
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "brainstormer", updates: [{ path: entry.path, content: file, reason: written.name }], current: files, rows, text: proposalHead({ en: "Proposed changes to the Brainstormer", it: "Modifiche proposte al Brainstormer" }, rows, env.italian) });
    return { tool, kind: "proposal", message, text: `Proposed to the author: ${rows.filter((row) => row.change === "edited").map((row) => row.id).join(", ")}. Nothing is applied until the author confirms.` };
  },
};

const proposeBrainstormerProfile: PageTool = {
  id: "propose_brainstormer_profile",
  writes: true,
  description: "the Brainstormer profiles of the book, as one reviewed proposal: \"create\" new profiles (from scratch, or \"from\" an existing one to duplicate it, with \"set\" for the fields that differ; a created profile is not used by the book until \"select\"), \"select\" the profile the book uses (a reviewed change of book.md), \"remove\" profiles of the author's own (alone: never together with create or select; never the default one nor the one the book uses)",
  args: '{"summary"?:"one sentence for the author","create"?:[{"name":"…","from"?:"id, slug or name","set"?:{same fields as propose_brainstormer_changes}}],"select"?:"id, slug or name (of an existing profile or one created here)","remove"?:["id, slug or name"]}',
  schema: brainstormerProfileSchema as never,
  async run(args: BrainstormerProfileChanges, env: PageEnv): Promise<ScopedToolOutcome> {
    const tool = "propose_brainstormer_profile";
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused(tool, off);
    const create = args.create ?? [];
    const remove = args.remove ?? [];
    if (!create.length && !args.select && !remove.length) return toolRefused(tool, "Nothing to do: give \"create\", \"select\" or \"remove\".");
    if (remove.length && (create.length || args.select)) return toolRefused(tool, "A profile is deleted alone: propose the deletion in one request, and the creation or the choice in another.");
    const it = env.italian;
    const entries = brainstormerEntries(env);
    const used = selectedBrainstormerId(env);
    const files = await readPageFiles(env, ["book.md", ...entries.map((entry) => entry.path)]);
    const problems: string[] = [];
    const rows: PageChangeRow[] = [];
    const updates: AssistantFileUpdate[] = [];
    const known = [...entries];
    const language = env.structure.language;

    for (const draft of create) {
      const name = String(unescapePromptDataDeep(draft.name)).trim();
      const slug = slugifyAny(name, "brainstormer", true);
      const id = `brainstormer:custom:${slug}`;
      const path = `${BRAINSTORMER_PROFILES_DIRECTORY}/${slug}.md`;
      if (!isValidProfileSlug(slug)) { problems.push(`«${name}»: the name cannot make a file name.`); continue; }
      if (known.some((entry) => entry.id === id || entry.path === path || norm(entry.name) === norm(name))) { problems.push(`«${name}»: the book already has a Brainstormer with that name.`); continue; }
      let base: BrainstormerProfile = defaultBrainstormer(language);
      if (draft.from !== undefined) {
        const source = resolveBrainstormer({ structure: env.structure, view: null }, draft.from);
        if (!source) { problems.push(`«${name}»: the book has no Brainstormer «${draft.from}» to copy.`); continue; }
        base = readEntry(env, files, source).profile;
        if (base.warnings?.length) { problems.push(`«${name}»: ${source.path} has problems the page shows (${base.warnings.join("; ")}).`); continue; }
      }
      const set = unescapePromptDataDeep(draft.set ?? {}) as Partial<BrainstormerProfile>;
      const next: BrainstormerProfile = { ...base, ...set, id, name: set.name ?? name, path, warnings: [] };
      const file = renderBrainstormerFile(next, null);
      const written = parseBrainstormer(file, language, { path, id });
      const fields = draft.set ? KEYS.filter((key) => JSON.stringify(base[key] ?? null) !== JSON.stringify(written[key] ?? null)).map((key) => labelOf(String(key), it)) : [];
      rows.push({ id, name: written.name, kind: draft.from !== undefined ? (it ? "copia" : "copy") : (it ? "personalizzato" : "custom"), change: "created", ...(fields.length ? { fields } : {}) });
      updates.push({ path, content: file, reason: written.name });
      known.push({ id, path, name: written.name, custom: true });
    }

    if (args.select) {
      const target = resolveBrainstormer({ structure: { ...env.structure, brainstormerProfiles: known.filter((entry) => entry.custom).map((entry) => ({ id: entry.id, slug: entry.id.replace(/^brainstormer:custom:/, ""), path: entry.path, name: entry.name })) }, view: null }, args.select);
      const current = known.find((entry) => entry.id === used);
      if (!target) problems.push(`«${args.select}»: the book has no such Brainstormer.`);
      else if (target.id === used) problems.push(`${target.name} is already the Brainstormer the book uses.`);
      else if (!files.get(target.path) && target.custom && !updates.some((update) => update.path === target.path)) problems.push(`«${target.name}»: its file ${target.path} is missing.`);
      else if (files.get(target.path) && readEntry(env, files, target).profile.warnings?.length) problems.push(`«${target.name}»: ${target.path} has problems the page shows: the author corrects them on the page first.`);
      else {
        const book = files.get("book.md") ?? null;
        if (!book) problems.push("book.md is missing, so the choice cannot be written.");
        else {
          updates.push({ path: "book.md", content: selectedBrainstormerBook(book.content, target.id), reason: `brainstormer_profile: ${target.id}` });
          rows.push({ id: "brainstormer_profile", name: it ? "Brainstormer usato dal libro" : "Brainstormer the book uses", change: "edited", from: current?.name ?? used, to: target.name });
        }
      }
    }

    for (const ref of remove) {
      const target = resolveBrainstormer({ structure: env.structure, view: null }, ref);
      if (!target) problems.push(`«${ref}»: the book has no such Brainstormer.`);
      else if (!target.custom) problems.push(`${target.name} is the default Brainstormer: it stays.`);
      else if (target.id === used) problems.push(`${target.name} is the Brainstormer the book uses: choose another first.`);
      else if (!files.get(target.path)) problems.push(`«${target.name}»: its file ${target.path} is already gone.`);
      else if (!updates.some((update) => update.path === target.path)) {
        updates.push({ path: target.path, content: null, reason: target.name });
        rows.push({ id: target.id, name: target.name, kind: it ? "personalizzato" : "custom", change: "removed" });
      }
    }

    if (!updates.length) return toolRefused(tool, `Nothing proposed. ${problems.join(" ")}`.trim());
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "brainstormer", updates, current: files, rows, text: proposalHead({ en: "Proposed changes to the Brainstormer profiles", it: "Modifiche proposte ai profili del Brainstormer" }, rows, it, problems) });
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused(tool, "This proposal is not valid, so it is not offered: the author makes the change on the Brainstormer page.");
    return { tool, kind: "proposal", message, text: `Proposed to the author: ${rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${problems.length ? ` Not done: ${problems.join(" ")}` : ""}` };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };
const SET_PROPERTIES = { name: { type: "string" }, persona: { type: "string" }, boldness: { type: "number" }, priorities: STRING_LIST, avoid: STRING_LIST, body: { type: "string" } };

export const brainstormerPage: PageCapability = {
  id: "brainstormer",
  prompt: PROMPT,
  async state(env) {
    const entry = resolveBrainstormer(env)!;
    const files = await readPageFiles(env, brainstormerEntries(env).map((one) => one.path));
    const { profile, exists } = readEntry(env, files, entry);
    return `${await profilesText(env, files)}\n${describe(profile, exists)}`;
  },
  tools: [readBrainstormer, proposeBrainstormerChanges, proposeBrainstormerProfile],
  proposeToolId: "propose_brainstormer_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, profile: { type: "string" }, set: { type: "object", properties: SET_PROPERTIES } }, required: ["set"] },
  fallbackToolId: pageChangeRule("brainstormer"),
};
