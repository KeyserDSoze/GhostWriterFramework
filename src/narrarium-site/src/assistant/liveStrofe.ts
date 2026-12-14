import { z } from "zod";

/**
 * The words of the live reading commands (repeat the last stanzas, rewrite them, answer the proposal), as the model's tools `repeat-strofe` and `rewrite-strofe` and
 * the keyword rules of a model without tool calls read them. Pure: the panel resolves a window against what is being read, `liveVoiceRewrite.ts` keeps the rewrite.
 */

/** What the panel knows of the reading the author is listening to, passed to the turn: the commands exist only while there is one. */
export interface LiveReadingState {
  /** The stanzas (spoken segments) of the reading, 0 when nothing was read aloud. */
  strofe: number;
  /** A rewrite proposal was read to the author and waits for their yes or no. */
  pendingRewrite: boolean;
}

/** A window over the stanzas of the reading, relative to the one being spoken now: the last `count` ones, or the single one `ago` back. */
export type StrofeWindowSpec = { kind: "last"; count: number } | { kind: "ago"; count: number };

const WORDS: Record<string, number> = { una: 1, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const COUNT = "(\\d+|una|uno|due|tre|quattro|cinque|sei|one|two|three|four|five|six)";
const UNIT = "(?:strof[ae]|stanzas?|frasi?|periodi?|righe?)";

function readCount(raw: string): number {
  const digits = raw.match(/\d+/);
  return digits ? Math.max(1, parseInt(digits[0], 10)) : WORDS[raw.trim().toLowerCase()] ?? 1;
}

/** The window the words name: «ultime due strofe», «la strofa precedente», «due strofe fa»; `null` when they name none. */
export function parseStrofeWindow(lower: string): StrofeWindowSpec | null {
  const ago = lower.match(new RegExp(`${COUNT}\\s+${UNIT}\\s+(?:fa|prima|indietro|ago|back|earlier)`));
  if (ago) return { kind: "ago", count: readCount(ago[1]) };
  const lastN = lower.match(new RegExp(`(?:ultime?|last)\\s+${COUNT}\\s+(?:${UNIT})?`));
  if (lastN) return { kind: "last", count: readCount(lastN[1]) };
  if (/(?:ultim[ao]|last|precedente|previous)\s+(?:strofa|stanza|frase|periodo|riga)/.test(lower)) return { kind: "last", count: 1 };
  return null;
}

/** The indices (inclusive) of a window over a reading of `total` stanzas whose live one is `live`; `null` when there is no reading. */
export function resolveStrofeWindow(spec: StrofeWindowSpec, live: number): { from: number; to: number } | null {
  if (live < 0) return null;
  if (spec.kind === "ago") {
    const index = Math.max(0, live - spec.count);
    return { from: index, to: index };
  }
  return { from: Math.max(0, live - spec.count + 1), to: live };
}

const count = z.number().int().min(1).max(50);

/** The typed arguments of `repeat-strofe` and `rewrite-strofe` as the model reads them (the stanza it names only picks WHAT is read or rewritten). */
export const REPEAT_STROFE_ARGS = '{"last"?:number,"ago"?:number}';
export const REWRITE_STROFE_ARGS = '{"last"?:number,"ago"?:number,"instruction"?:"how to rewrite it","synonym"?:"the word to replace","decision"?:"apply"|"cancel"}';

const repeatSchema = z.object({ last: count.optional(), ago: count.optional() });
const rewriteSchema = repeatSchema.extend({ instruction: z.string().trim().min(1).max(600).optional(), synonym: z.string().trim().min(1).max(80).optional(), decision: z.enum(["apply", "cancel"]).optional() });

/** What a call of one of the two tools asks of the panel. The panel acts on the live reading; the service only carries it. */
export interface LiveVoiceCommand {
  op: "repeat" | "rewrite" | "answer";
  window?: StrofeWindowSpec;
  instruction?: string;
  synonym?: string;
}

/** The arguments of a call as the model gave them, once valid. */
export type LiveVoiceArgs = z.infer<typeof rewriteSchema>;

/** Reads the arguments of a call of `repeat-strofe` / `rewrite-strofe`, or why they are not valid. */
export function parseLiveVoiceArgs(toolId: "repeat-strofe" | "rewrite-strofe", raw: unknown): { ok: true; value: LiveVoiceArgs } | { ok: false; error: string } {
  const parsed = (toolId === "repeat-strofe" ? repeatSchema : rewriteSchema).safeParse(raw ?? {});
  if (!parsed.success) return { ok: false, error: `${toolId}: the arguments are not valid, so nothing was run. It takes ${toolId === "repeat-strofe" ? REPEAT_STROFE_ARGS : REWRITE_STROFE_ARGS}.` };
  return { ok: true, value: parsed.data as LiveVoiceArgs };
}

function windowOf(args: LiveVoiceArgs): StrofeWindowSpec {
  if (args.ago) return { kind: "ago", count: args.ago };
  return { kind: "last", count: args.last ?? 1 };
}

/**
 * What the arguments of a call ask (the stanza defaults to the one being spoken). A `decision` is only «the author is answering the proposal»: whether it is a yes is
 * decided by the author's own words in the panel (`plainConfirmation`, then the classifier), never by what the model wrote.
 */
export function liveVoiceCommand(toolId: "repeat-strofe" | "rewrite-strofe", args: LiveVoiceArgs): LiveVoiceCommand {
  if (toolId === "repeat-strofe") return { op: "repeat", window: windowOf(args) };
  if (args.decision) return { op: "answer" };
  return { op: "rewrite", window: windowOf(args), ...(args.instruction ? { instruction: args.instruction } : {}), ...(args.synonym ? { synonym: args.synonym } : {}) };
}

const YES = /(?<![\p{L}])(?:s[iì]|ok|okay|va bene|certo|conferma|confermo|sostituisci|yes|yeah|sure|replace|confirm)(?![\p{L}])/iu;
const NO = /(?<![\p{L}])(?:no|non|annulla|lascia|cancel|keep|stop|nope)(?![\p{L}])/iu;
/** A longer answer is not a plain one: the classifier reads it. */
const PLAIN_MAX_WORDS = 8;

/** The author's answer to a proposal when their words are plain (a short yes, or a short no); `null` when they are not (the cheap classifier then decides). */
export function plainConfirmation(prompt: string): "yes" | "no" | null {
  const text = prompt.trim();
  if (!text || text.split(/\s+/).length > PLAIN_MAX_WORDS) return null;
  const yes = YES.test(text);
  const no = NO.test(text);
  return yes === no ? null : yes ? "yes" : "no";
}

const REWRITE_WORDS = /\b(?:riscriv|rescriv|cambia|modific|sostitu|migliora|rewrite|rephrase|change|replace|improve)/;
const SYNONYM = /\b(?:sinonimo|synonym)\b[^a-zàèéìòù]*(?:di|of|for|per)?\s*["“']?([\p{L}][\p{L}\s'-]*?)["”']?(?:\s|$|\.|,)/u;
const REPEAT_WORDS = /\b(ripeti|rileggi|rip[eé]tere|ridimmi|dimmi|cosa hai detto|che hai detto|repeat|read again|say again|what did you say)\b/;
const STROFA_TOPIC = /\b(strof[ae]|stanzas?|frasi?|periodi?|righe?)\b/;
const ORDINAL = /\b(ultim[ao]|last|precedente|previous)\b/;

/**
 * The keyword rules for a model that cannot call tools: which live-reading tool the author's words ask for, with the command. A pending proposal first (any answer is
 * its answer), then a request that names the stanzas it is about.
 */
export function detectLiveVoiceCommand(prompt: string, state: LiveReadingState): { tool: "repeat-strofe" | "rewrite-strofe"; command: LiveVoiceCommand } | null {
  if (state.pendingRewrite) return { tool: "rewrite-strofe", command: { op: "answer" } };
  if (!state.strofe) return null;
  const lower = prompt.toLowerCase().trim();
  if (!STROFA_TOPIC.test(lower) && !ORDINAL.test(lower)) return null;
  const window = parseStrofeWindow(lower);
  if (!window) return null;
  const synonym = lower.match(SYNONYM)?.[1]?.trim();
  if (REWRITE_WORDS.test(lower) || synonym) return { tool: "rewrite-strofe", command: { op: "rewrite", window, instruction: prompt, ...(synonym ? { synonym } : {}) } };
  if (REPEAT_WORDS.test(lower)) return { tool: "repeat-strofe", command: { op: "repeat", window } };
  return null;
}
