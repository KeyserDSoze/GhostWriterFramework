import { z } from "zod";
import { type LiveVoiceArgs, parseLiveVoiceArgs, REPEAT_STROFE_ARGS, REWRITE_STROFE_ARGS } from "@/assistant/liveStrofe";

/**
 * The typed arguments of the catalogue tools that used to work out their target from the author's words alone (a chapter, a paragraph, what to focus on). A model
 * that calls tools may give them; they only say WHICH chapter or paragraph, and what to focus on: whether the tool may run at all is still decided by the author's
 * own request (`authorIntentGate`, in `writeAtOnce`), which a tool argument never reaches. Without them, or when they say nothing, the words of the request are read
 * as ever (`resolveChapterTarget`).
 */

/** A chapter or a paragraph as a model names it: a number, a word («last»), or a title. */
const reference = z.union([z.number().int().min(1).max(9_999), z.string().trim().min(1).max(160)]);
const text = (max: number) => z.string().trim().min(1).max(max);

export interface CatalogueArgsSpec {
  /** The arguments as the model reads them. */
  args: string;
  schema: z.ZodType<Record<string, unknown>>;
  /** The line of focus the generation is given besides the author's words. */
  focus(args: Record<string, unknown>): string;
}

const spec = <S extends z.ZodType<Record<string, unknown>>>(args: string, schema: S, focus: (args: z.infer<S>) => string): CatalogueArgsSpec => ({ args, schema, focus: focus as CatalogueArgsSpec["focus"] });

export const CATALOGUE_ARGS: Readonly<Record<string, CatalogueArgsSpec>> = {
  "create-chapter": spec('{"title"?:"working title","about"?:"what happens in it"}', z.object({ title: text(200).optional(), about: text(600).optional() }), (args) => [args.title ? `Working title: ${args.title}.` : "", args.about ? `It is about: ${args.about}.` : ""].filter(Boolean).join(" ")),
  "create-paragraph": spec('{"chapter"?:number|"title"|"last","title"?:"working title","about"?:"what happens in it"}', z.object({ chapter: reference.optional(), title: text(200).optional(), about: text(600).optional() }), (args) => [args.title ? `Working title: ${args.title}.` : "", args.about ? `It is about: ${args.about}.` : ""].filter(Boolean).join(" ")),
  "rewrite-current-paragraph": spec('{"chapter"?:number|"title","paragraph"?:number|"title"|"last","instruction"?:"how to rewrite it"}', z.object({ chapter: reference.optional(), paragraph: reference.optional(), instruction: text(600).optional() }), (args) => (args.instruction ? `How to rewrite it: ${args.instruction}.` : "")),
  "write-resume": spec('{"chapter"?:number|"title"|"last"}', z.object({ chapter: reference.optional() }), () => ""),
  "get-chapter": spec('{"chapter"?:number|"title"|"last"}', z.object({ chapter: reference.optional() }), () => ""),
  "read-aloud": spec('{"chapter"?:number|"title"|"last","paragraph"?:number|"title"|"last"}', z.object({ chapter: reference.optional(), paragraph: reference.optional() }), () => ""),
  "get-paragraph": spec('{"chapter"?:number|"title","paragraph"?:number|"title"|"last"}', z.object({ chapter: reference.optional(), paragraph: reference.optional() }), () => ""),
};

/** The tools of the live reading take their own arguments (which stanzas, how to rewrite them), read by `liveStrofe`. */
const LIVE_ARGS = { "repeat-strofe": REPEAT_STROFE_ARGS, "rewrite-strofe": REWRITE_STROFE_ARGS } as const;

/** The arguments of a catalogue tool as the model reads them, or `null` when the tool takes none. */
export function catalogueArgsLine(toolId: string): string | null {
  return CATALOGUE_ARGS[toolId]?.args ?? (LIVE_ARGS as Record<string, string>)[toolId] ?? null;
}

/** What a typed call resolved to: where it points (as the words the target rules read), and what to focus on. */
export interface CatalogueArgs {
  /** `chapter 5`, `paragraph "Title"`…: the words the target rules read in place of the author's for that target, `""` when the call names none (the author's words are read). */
  chapter: string;
  paragraph: string;
  focus: string;
  /** The arguments of `repeat-strofe` / `rewrite-strofe`. */
  live?: LiveVoiceArgs;
}

const NONE: CatalogueArgs = { chapter: "", paragraph: "", focus: "" };

function referenceWords(noun: "chapter" | "paragraph", value: string | number): string {
  const word = String(value).trim();
  if (/^\d+$/.test(word)) return `${noun} ${Number(word)}`;
  if (/^(?:last|latest|ultimo|ultima)$/i.test(word)) return `last ${noun}`;
  // «this», «current»: where the author is, which is what no hint says.
  if (/^(?:this|current|the current|questo|questa|corrente|attuale)$/i.test(word)) return "";
  return `${noun} "${word.replace(/["“”]/g, "'")}"`;
}

/** Reads the arguments of a call of a catalogue tool: the target and the focus they give, or why they are not valid. */
export function readCatalogueArgs(toolId: string, raw: unknown): { ok: true; value: CatalogueArgs } | { ok: false; error: string } {
  if (toolId === "repeat-strofe" || toolId === "rewrite-strofe") {
    const live = parseLiveVoiceArgs(toolId, raw);
    if (live.ok === false) return { ok: false, error: live.error };
    return { ok: true, value: { ...NONE, live: live.value } };
  }
  const entry = CATALOGUE_ARGS[toolId];
  if (!entry) return { ok: true, value: NONE };
  const given = raw ?? {};
  if (typeof given === "object" && !Array.isArray(given) && !Object.keys(given as object).length) return { ok: true, value: NONE };
  const parsed = entry.schema.safeParse(given);
  if (!parsed.success) return { ok: false, error: `${toolId}: the arguments are not valid (${parsed.error.issues.map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`).join("; ")}), so nothing was run. It takes ${entry.args}.` };
  const args = parsed.data;
  const chapter = args.chapter !== undefined ? referenceWords("chapter", args.chapter as string | number) : "";
  const paragraph = args.paragraph !== undefined ? referenceWords("paragraph", args.paragraph as string | number) : "";
  return { ok: true, value: { chapter, paragraph, focus: entry.focus(args) } };
}
