import { z } from "zod";
import { parseDocument, stringify } from "yaml";
import { DEFAULT_DIRECTOR_PROFILE_ID, DIRECTOR_AUTONOMIES, DIRECTOR_FILE, DIRECTOR_PROFILES_DIRECTORY, defaultDirector, isValidProfileSlug, parseDirector, slugifyAny, unescapePromptDataDeep, type DirectorProfile } from "narrarium-engine";
import { renderDirectorFile } from "@/narrarium/director";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import { fieldRow, pageEditsRefusal, pageProposal, proposalHead, readPageFiles, type CurrentFiles } from "@/assistant/pages/proposal";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";

/**
 * The Director page with the Copilot: it sees the director of the book (who it is, how it judges, what it cares about, the weight of each reader, its vision) and
 * proposes changes to its fields, reviewed field by field before `director.md` is written. A director the book has not saved yet is the default one.
 */

const PROMPT = [
  "The author is on the Director page of the book: the director is the author's stand-in who approves the plan, decides on every finding of readers and specialists, and scores each chapter (director.md).",
  "Its fields: name, persona, autonomy (full, ask-on-critical, ask-always), strictness (1-10), approvalScore (1-10, the score a chapter needs), maxReviewRounds (1-3), priorities, taste and redLines (lists), readerWeights (reader slug → 0-3) and the vision (Markdown).",
  "To change it, call propose_director_changes once with every field to set (with \"profile\" to change a profile other than the one the book uses): the author reviews every field before and after and applies it.",
  "A book may have several director profiles (the default director.md and the ones in directors/): the book uses the one chosen in book.md. To create one (from scratch or by copying another), to choose which one the book uses, or to delete one of the author's own, call propose_director_profile once: choosing a profile is a reviewed change of book.md, and a profile is deleted alone, never in the same call as a creation or a choice; the default one and the one the book uses are never deleted.",
  "Autonomy \"full\" lets the director decide alone, without ever asking: propose it only when the author asks for it in so many words, and say it is a decision they take.",
].join(" ");

const LABELS: Record<string, string> = { name: "Name", persona: "Persona", autonomy: "Autonomy", strictness: "Strictness", approvalScore: "Approval score", maxReviewRounds: "Review rounds", priorities: "Priorities", taste: "Taste", redLines: "Red lines", readerWeights: "Reader weights", body: "Vision" };
const KEYS = Object.keys(LABELS) as Array<keyof DirectorProfile>;

/** A director of the book: the default (`director.md`) or one of its own profiles (`directors/<slug>.md`). */
export interface DirectorEntry {
  id: string;
  path: string;
  name: string;
  custom: boolean;
}

/** The directors of the book, the default first, as the page lists them. */
export function directorEntries(env: Pick<PageEnv, "structure">): DirectorEntry[] {
  return [
    { id: DEFAULT_DIRECTOR_PROFILE_ID, path: DIRECTOR_FILE, name: "Default director", custom: false },
    ...(env.structure.directorProfiles ?? []).map((entry) => ({ id: entry.id, path: entry.path, name: entry.name || entry.slug, custom: true })),
  ];
}

/** The id of the director the book uses (`director_profile` of book.md): the default when it names none, or one that does not exist. */
export function selectedDirectorId(env: Pick<PageEnv, "structure">): string {
  const id = env.structure.directorProfileId;
  return id && directorEntries(env).some((entry) => entry.id === id) ? id : DEFAULT_DIRECTOR_PROFILE_ID;
}

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

/** The director a request names (by id, slug, name, or «default»); the one the book uses when it names none; `null` when it names one the book does not have. */
export function resolveDirector(env: Pick<PageEnv, "structure">, ref?: string): DirectorEntry | null {
  const entries = directorEntries(env);
  if (ref === undefined || !ref.trim()) return entries.find((entry) => entry.id === selectedDirectorId(env)) ?? entries[0];
  const wanted = norm(ref);
  if (/^(?:default|main|predefinit[oa]|director:main)$/.test(wanted)) return entries[0];
  return entries.find((entry) => norm(entry.id) === wanted || norm(entry.id.replace(/^director:custom:/, "")) === wanted)
    ?? entries.find((entry) => norm(entry.name) === wanted)
    ?? null;
}

async function loadDirector(env: PageEnv, entry: DirectorEntry = resolveDirector(env)!): Promise<{ entry: DirectorEntry; profile: DirectorProfile; exists: boolean; content: string | null; files: CurrentFiles }> {
  const files = await readPageFiles(env, [entry.path]);
  const file = files.get(entry.path) ?? null;
  const selection = { path: entry.path, id: entry.id };
  return file
    ? { entry, profile: parseDirector(file.content, env.structure.language, selection), exists: true, content: file.content, files }
    : { entry, profile: { ...defaultDirector(env.structure.language), ...selection }, exists: false, content: null, files };
}

function describe(profile: DirectorProfile, exists: boolean): string {
  const list = (values: readonly string[]) => (values.length ? values.join("; ") : "-");
  const weights = Object.entries(profile.readerWeights).map(([slug, weight]) => `${slug} ${weight}`).join(", ");
  return [
    `Director: ${profile.name}${exists ? "" : " (the default: the book has no director.md yet)"}; autonomy ${profile.autonomy}; strictness ${profile.strictness}/10; approval score ${profile.approvalScore}/10; review rounds ${profile.maxReviewRounds}.`,
    `Persona: ${profile.persona || "-"}`,
    `Priorities: ${list(profile.priorities)}`,
    `Taste: ${list(profile.taste)}`,
    `Red lines: ${list(profile.redLines)}`,
    `Reader weights: ${weights || "every reader weighs 1"}`,
    `Vision: ${profile.body.trim().replace(/\s+/g, " ").slice(0, 1_500) || "-"}`,
  ].join("\n");
}

/** One line per director of the book: which one it uses, and how each judges (the file of a profile that cannot be read says so). */
async function profilesText(env: PageEnv): Promise<string> {
  const entries = directorEntries(env);
  const used = selectedDirectorId(env);
  const files = await readPageFiles(env, entries.map((entry) => entry.path));
  const lines = entries.map((entry) => {
    const file = files.get(entry.path) ?? null;
    const profile = file ? parseDirector(file.content, env.structure.language, { path: entry.path, id: entry.id }) : null;
    const flags = [entry.id === used ? "the book uses it" : "", entry.custom ? `custom (${entry.path})` : "default", profile?.warnings?.length ? `problems: ${profile.warnings.join("; ")}` : "", file ? "" : "not saved yet"].filter(Boolean).join(", ");
    return `- ${profile?.name ?? entry.name} · ${entry.id}${profile ? ` · autonomy ${profile.autonomy} · strictness ${profile.strictness}/10 · approval ${profile.approvalScore}/10` : ""} (${flags})`;
  });
  return [`Directors of the book: ${entries.length}; the book uses ${entries.find((entry) => entry.id === used)?.name ?? used}.`, ...lines].join("\n");
}

const list = z.array(z.string().max(400)).max(30);
const directorSet = z.object({
  name: z.string().trim().min(1).max(200).optional(), persona: z.string().max(4_000).optional(), autonomy: z.enum(DIRECTOR_AUTONOMIES as [string, ...string[]]).optional(),
  strictness: z.number().min(1).max(10).optional(), approvalScore: z.number().min(1).max(10).optional(), maxReviewRounds: z.number().int().min(1).max(3).optional(),
  priorities: list.optional(), taste: list.optional(), redLines: list.optional(), readerWeights: z.record(z.string().max(120), z.number().min(0).max(3)).optional(), body: z.string().max(30_000).optional(),
}).strict();
export const directorChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  profile: z.string().trim().min(1).max(200).optional(),
  set: directorSet,
}).strict();
type DirectorChanges = z.infer<typeof directorChangesSchema>;

const MAX_NEW_DIRECTORS = 5;
export const directorProfileSchema = z.object({
  summary: z.string().max(2_000).optional(),
  create: z.array(z.object({ name: z.string().trim().min(1).max(200), from: z.string().trim().min(1).max(200).optional(), set: directorSet.optional() }).strict()).max(MAX_NEW_DIRECTORS).optional(),
  select: z.string().trim().min(1).max(200).optional(),
  remove: z.array(z.string().trim().min(1).max(200)).max(MAX_NEW_DIRECTORS).optional(),
}).strict();
type DirectorProfileChanges = z.infer<typeof directorProfileSchema>;

/** The author asked, in so many words, for a director that decides alone (autonomy `full`): without it the Copilot does not propose it. */
export function asksForFullAutonomy(prompt: string): boolean {
  return /(?<![\p{L}])(?:full|fully|autonomous(?:ly)?|autonomy|alone|on (?:its|his|her|their) own|without (?:asking|stopping)|never ask|da (?:sol[oa])|piena|pieno|total[ei]|autonom[oiae]\w*|senza (?:chiedere|fermarsi)|mai chiedere)(?![\p{L}])/iu.test(prompt);
}

const FULL_AUTONOMY_REFUSAL = "Autonomy «full» lets the director decide everything alone, without ever asking the author: it is proposed only when the author asks for it in so many words. Ask the author if they want it; do not propose it otherwise.";
const FULL_AUTONOMY_WARNING = { en: "Warning: autonomy «full» lets the director decide alone, without asking you.", it: "Attenzione: l'autonomia «full» lascia decidere il direttore da solo, senza chiederti nulla." };

const readDirector: PageTool = {
  id: "read_director",
  description: "the director of the book whole (every field and its vision), and the list of the book's director profiles: without \"profile\" the one the book uses, with it another (its id, slug or name; \"default\" for director.md)",
  args: '{"profile"?:"id, slug or name"}',
  schema: z.object({ profile: z.string().trim().min(1).max(200).optional() }).strict() as never,
  async run(args: { profile?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const entry = resolveDirector(env, args.profile);
    if (!entry) return toolRefused("read_director", `The book has no director «${args.profile}». ${await profilesText(env)}`);
    const { profile, exists } = await loadDirector(env, entry);
    return toolData("read_director", `${await profilesText(env)}\n\n${describe(profile, exists)}\nThe whole vision:\n${profile.body.trim() || "-"}`);
  },
};

const proposeDirectorChanges: PageTool = {
  id: "propose_director_changes",
  description: "changes to the fields of a director (the one the book uses unless \"profile\" names another), shown to the author field by field (before and after) and applied only if the author confirms: \"set\" holds the fields to change, the others stay",
  args: '{"summary"?:"one sentence for the author","profile"?:"id, slug or name","set":{"name"?:"…","persona"?:"…","autonomy"?:"full|ask-on-critical|ask-always","strictness"?:N,"approvalScore"?:N,"maxReviewRounds"?:N,"priorities"?:["…"],"taste"?:["…"],"redLines"?:["…"],"readerWeights"?:{"reader-slug":N},"body"?:"the vision"}}',
  schema: directorChangesSchema as never,
  writes: true,
  async run(args: DirectorChanges, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_director_changes", off);
    const target = resolveDirector(env, args.profile);
    if (!target) return toolRefused("propose_director_changes", `The book has no director «${args.profile}». ${await profilesText(env)}`);
    const { entry, profile, content, files } = await loadDirector(env, target);
    if (profile.warnings?.length) return toolRefused("propose_director_changes", `${entry.path} has problems the page shows (${profile.warnings.join("; ")}): the author corrects them on the page first.`);
    const set = unescapePromptDataDeep(args.set) as Partial<DirectorProfile>;
    const goesFull = set.autonomy === "full" && profile.autonomy !== "full";
    if (goesFull && !asksForFullAutonomy(env.prompt)) return toolRefused("propose_director_changes", FULL_AUTONOMY_REFUSAL);
    const next: DirectorProfile = { ...profile, ...set, readerWeights: set.readerWeights ? { ...profile.readerWeights, ...set.readerWeights } : profile.readerWeights };
    const file = renderDirectorFile(next, content);
    // What is written is what the engine reads back: a value it would not take is not proposed.
    const written = parseDirector(file, env.structure.language, { path: entry.path, id: entry.id });
    const rows = KEYS.map((key) => fieldRow(String(key), LABELS[key as string], profile[key], written[key]));
    if (goesFull) {
      const row = rows.find((candidate) => candidate.id === "autonomy");
      if (row) row.to = `${row.to} ⚠ ${env.italian ? FULL_AUTONOMY_WARNING.it : FULL_AUTONOMY_WARNING.en}`;
    }
    if (!rows.some((row) => row.change === "edited")) return toolRefused("propose_director_changes", "Nothing would change: the director is already as asked.");
    const warning = goesFull ? `\n\n${env.italian ? FULL_AUTONOMY_WARNING.it : FULL_AUTONOMY_WARNING.en}` : "";
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "director", updates: [{ path: entry.path, content: file, reason: written.name }], current: files, rows, text: `${proposalHead({ en: "Proposed changes to the director", it: "Modifiche proposte al direttore" }, rows, env.italian)}${warning}` });
    return { tool: "propose_director_changes", kind: "proposal", message, text: `Proposed to the author: ${rows.filter((row) => row.change === "edited").map((row) => row.id).join(", ")}. Nothing is applied until the author confirms.${goesFull ? " Autonomy «full» was proposed: the author sees a warning." : ""}` };
  },
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

/** `book.md` with `director_profile` set to `id` (what choosing a director is): every other key and the body stay as they are. */
export function selectedDirectorBook(content: string | null, id: string): string {
  const match = content ? FRONTMATTER.exec(content) : null;
  if (!match) return `---\n${stringify({ director_profile: id }).trimEnd()}\n---\n\n${(content ?? "").trim()}\n`.replace(/\n\n\n$/, "\n");
  const doc = parseDocument(match[1]);
  doc.set("director_profile", id);
  return `---\n${String(doc).trimEnd()}\n---\n\n${match[2].trim()}\n`;
}

/** The profile `book.md` names in `director_profile`, when it is one of the book's; `null` when the file says none (the caller falls back on what the page loaded). */
function usedDirectorId(content: string | null, entries: readonly DirectorEntry[]): string | null {
  const match = content ? FRONTMATTER.exec(content) : null;
  if (!match) return null;
  const value = parseDocument(match[1]).get("director_profile");
  if (typeof value !== "string" || !value.trim()) return null;
  return entries.some((entry) => entry.id === value) ? value : DEFAULT_DIRECTOR_PROFILE_ID;
}

const proposeDirectorProfile: PageTool = {
  id: "propose_director_profile",
  description: "the profiles of the book's directors, as one reviewed proposal: \"create\" new profiles (from scratch, or \"from\" an existing one to duplicate it, with \"set\" for the fields that differ; a created profile is not used by the book until \"select\"), \"select\" the profile the book uses (a reviewed change of book.md), \"remove\" profiles of the author's own (alone: never together with create or select; never the default one nor the one the book uses)",
  args: '{"summary"?:"one sentence for the author","create"?:[{"name":"…","from"?:"id, slug or name","set"?:{same fields as propose_director_changes}}],"select"?:"id, slug or name (of an existing profile or one created here)","remove"?:["id, slug or name"]}',
  schema: directorProfileSchema as never,
  writes: true,
  async run(args: DirectorProfileChanges, env: PageEnv): Promise<ScopedToolOutcome> {
    const tool = "propose_director_profile";
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused(tool, off);
    const create = args.create ?? [];
    const remove = args.remove ?? [];
    if (!create.length && !args.select && !remove.length) return toolRefused(tool, "Nothing to do: give \"create\", \"select\" or \"remove\".");
    if (remove.length && (create.length || args.select)) return toolRefused(tool, "A profile is deleted alone: propose the deletion in one request, and the creation or the choice in another.");
    const entries = directorEntries(env);
    const files = await readPageFiles(env, ["book.md", ...entries.map((entry) => entry.path)]);
    // The director the book uses is what book.md says now: the book as the page loaded it may be a change behind (a choice just applied).
    const used = usedDirectorId(files.get("book.md")?.content ?? null, entries) ?? selectedDirectorId(env);
    const problems: string[] = [];
    const rows: PageChangeRow[] = [];
    const updates: AssistantFileUpdate[] = [];
    const known = [...entries];
    const language = env.structure.language;
    const readEntry = (entry: DirectorEntry) => {
      const file = files.get(entry.path) ?? null;
      return file ? parseDirector(file.content, language, { path: entry.path, id: entry.id }) : { ...defaultDirector(language), id: entry.id, path: entry.path };
    };

    for (const draft of create) {
      const name = String(unescapePromptDataDeep(draft.name)).trim();
      const slug = slugifyAny(name, "director", true);
      const id = `director:custom:${slug}`;
      const path = `${DIRECTOR_PROFILES_DIRECTORY}/${slug}.md`;
      if (!isValidProfileSlug(slug)) { problems.push(`«${name}»: the name cannot make a file name.`); continue; }
      if (known.some((entry) => entry.id === id || entry.path === path || norm(entry.name) === norm(name))) { problems.push(`«${name}»: the book already has a director with that name.`); continue; }
      let base: DirectorProfile = defaultDirector(language);
      if (draft.from !== undefined) {
        const source = resolveDirector(env, draft.from);
        if (!source) { problems.push(`«${name}»: the book has no director «${draft.from}» to copy.`); continue; }
        base = readEntry(source);
        if (base.warnings?.length) { problems.push(`«${name}»: ${source.path} has problems the page shows (${base.warnings.join("; ")}).`); continue; }
      }
      const set = unescapePromptDataDeep(draft.set ?? {}) as Partial<DirectorProfile>;
      if (set.autonomy === "full" && base.autonomy !== "full" && !asksForFullAutonomy(env.prompt)) { problems.push(`«${name}»: ${FULL_AUTONOMY_REFUSAL}`); continue; }
      const next: DirectorProfile = { ...base, ...set, readerWeights: set.readerWeights ? { ...base.readerWeights, ...set.readerWeights } : base.readerWeights, id, name: set.name ?? name, path, warnings: [] };
      const file = renderDirectorFile(next, null);
      const written = parseDirector(file, language, { path, id });
      const fields = draft.set ? KEYS.filter((key) => JSON.stringify(base[key] ?? null) !== JSON.stringify(written[key] ?? null)).map((key) => LABELS[key as string]) : [];
      const full = written.autonomy === "full";
      rows.push({ id, name: written.name, kind: draft.from !== undefined ? "copy" : "custom", change: "created", ...(fields.length ? { fields } : {}), ...(full ? { to: `autonomy full ⚠ ${env.italian ? FULL_AUTONOMY_WARNING.it : FULL_AUTONOMY_WARNING.en}` } : {}) });
      updates.push({ path, content: file, reason: written.name });
      known.push({ id, path, name: written.name, custom: true });
    }

    if (args.select) {
      const target = resolveDirector({ structure: { ...env.structure, directorProfiles: known.filter((entry) => entry.custom).map((entry) => ({ id: entry.id, slug: entry.id.replace(/^director:custom:/, ""), path: entry.path, name: entry.name })) } }, args.select);
      const current = known.find((entry) => entry.id === used);
      if (!target) problems.push(`«${args.select}»: the book has no such director.`);
      else if (target.id === used) problems.push(`${target.name} is already the director the book uses.`);
      else if (!files.get(target.path) && target.custom && !updates.some((update) => update.path === target.path)) problems.push(`«${target.name}»: its file ${target.path} is missing.`);
      else if (files.get(target.path) && readEntry(target).warnings?.length) problems.push(`«${target.name}»: ${target.path} has problems the page shows (${readEntry(target).warnings!.join("; ")}): the author corrects them on the page first.`);
      else {
        const book = files.get("book.md") ?? null;
        if (!book) problems.push("book.md is missing, so the choice cannot be written.");
        else {
          updates.push({ path: "book.md", content: selectedDirectorBook(book.content, target.id), reason: `director_profile: ${target.id}` });
          rows.push({ id: "director_profile", name: env.italian ? "Direttore usato dal libro" : "Director the book uses", change: "edited", from: current?.name ?? used, to: target.name });
        }
      }
    }

    if (remove.length) {
      for (const ref of remove) {
        const target = resolveDirector(env, ref);
        if (!target) problems.push(`«${ref}»: the book has no such director.`);
        else if (!target.custom) problems.push(`${target.name} is the default director: it stays.`);
        else if (target.id === used) problems.push(`${target.name} is the director the book uses: choose another first.`);
        else if (!files.get(target.path)) problems.push(`«${target.name}»: its file ${target.path} is already gone.`);
        else if (!updates.some((update) => update.path === target.path)) {
          updates.push({ path: target.path, content: null, reason: target.name });
          rows.push({ id: target.id, name: target.name, kind: "custom", change: "removed" });
        }
      }
    }

    if (!updates.length) return toolRefused(tool, `Nothing proposed. ${problems.join(" ")}`.trim());
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "director", updates, current: files, rows, text: proposalHead({ en: "Proposed changes to the directors", it: "Modifiche proposte ai direttori" }, rows, env.italian, problems) });
    // A deletion the proposal's validation does not accept is not offered: the author would not be able to apply it.
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused(tool, "Deleting a director profile is not available here yet: the author deletes it on the Director page.");
    const warning = rows.some((row) => row.to?.includes("⚠")) ? `\n\n${env.italian ? FULL_AUTONOMY_WARNING.it : FULL_AUTONOMY_WARNING.en}` : "";
    if (warning) message.text += warning;
    return { tool, kind: "proposal", message, text: `Proposed to the author: ${rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${problems.length ? ` Not done: ${problems.join(" ")}` : ""}` };
  },
};

const STRING_LIST = { type: "array", items: { type: "string" } };
const SET_PROPERTIES = { name: { type: "string" }, persona: { type: "string" }, autonomy: { type: "string", enum: DIRECTOR_AUTONOMIES }, strictness: { type: "number" }, approvalScore: { type: "number" }, maxReviewRounds: { type: "integer" }, priorities: STRING_LIST, taste: STRING_LIST, redLines: STRING_LIST, readerWeights: { type: "object" }, body: { type: "string" } };

export const directorPage: PageCapability = {
  id: "director",
  prompt: PROMPT,
  async state(env) {
    const { profile, exists } = await loadDirector(env);
    return `${await profilesText(env)}\n${describe(profile, exists)}`;
  },
  tools: [readDirector, proposeDirectorChanges, proposeDirectorProfile],
  proposeToolId: "propose_director_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, profile: { type: "string" }, set: { type: "object", properties: SET_PROPERTIES } }, required: ["set"] },
  fallbackToolId: pageChangeRule("director"),
};
