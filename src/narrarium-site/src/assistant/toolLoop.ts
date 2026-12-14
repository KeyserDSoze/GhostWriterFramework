import { z } from "zod";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import type { ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantAction, AssistantFileUpdate, AssistantMessage } from "@/assistant/store";

/**
 * The assistant's tool loop, as Brainstorming and the page-aware Copilot run it: the model answers with a turn (its reply and the tools it calls), the results of
 * the tools that read come back to it in the next round, and a proposal, or a tool that answers the author itself, ends the turn. The last round is told to
 * answer. How a turn is asked is the caller's: Brainstorming asks for one JSON object in the text, which any model can write; the Copilot asks a model that
 * calls tools for one forced function.
 */

export interface ToolTurn {
  /** What the author hears, in a voice turn that asked for it (see `spokenTurn`). */
  spoken?: string;
  reply: string;
  calls: Array<{ tool: string; args: unknown }>;
}

/** The rounds a turn may take (the last one is told to answer), the calls of a round, and how much the results may weigh. */
export const MAX_TOOL_ROUNDS = 4;
export const MAX_TOOL_CALLS = 6;
export const TOOL_RESULTS_CHARS = 48_000;

const turnSchema = z.object({
  spoken: z.string().max(4_000).optional(),
  reply: z.string().max(40_000).default(""),
  calls: z.array(z.object({ tool: z.string().max(80), args: z.unknown().optional() })).max(16).default([]),
});

function turnFrom(value: unknown): ToolTurn | null {
  const parsed = turnSchema.safeParse(value);
  return parsed.success ? { ...(parsed.data.spoken?.trim() ? { spoken: parsed.data.spoken.trim() } : {}), reply: parsed.data.reply.trim(), calls: parsed.data.calls.map((call) => ({ tool: call.tool, args: argsOf(call.args) })) } : null;
}

/** The arguments of a call: an object, or the same object written as text (some models put JSON in a string). */
function argsOf(value: unknown): unknown {
  if (typeof value !== "string") return value ?? {};
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return {};
  }
}

/** The model's answer: its JSON (in a fence or among words), or, from a model that answered in plain words, those words and no call. */
export function parseToolTurn(raw: string): ToolTurn {
  const text = raw.trim();
  const unfenced = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const first = unfenced.indexOf("{");
  const last = unfenced.lastIndexOf("}");
  for (const candidate of [unfenced, ...(first >= 0 && last > first ? [unfenced.slice(first, last + 1)] : [])]) {
    try {
      const turn = turnFrom(JSON.parse(candidate));
      if (turn) return turn;
    } catch {
      // Not this one.
    }
  }
  return { reply: text, calls: [] };
}

/** A turn as a forced function delivers it: its arguments as an object (or as text, from a model that answered in words). */
export function toolTurnOf(value: unknown): ToolTurn {
  if (typeof value === "string") return parseToolTurn(value);
  return turnFrom(value) ?? { reply: "", calls: [] };
}

/** What one call made: a tool of the scope (what it read, a proposal, a refusal), or a tool that answered the author itself (the turn ends with its message). */
export type ToolLoopOutcome = ScopedToolOutcome | { tool: string; kind: "answer"; message: AssistantMessage };

export interface ToolLoopResult {
  /** The model's last reply. */
  answer: string;
  /** The proposal of the turn, which waits for the author. */
  proposal: AssistantMessage | null;
  /** The message of the tools that answered the author themselves (those of one round, joined into one message), or `null`. */
  final: AssistantMessage | null;
  /** How many tools of the catalogue answered. */
  answered: number;
  /** How many calls were run in all (the tools of the scope, a proposal, a refusal, an answer). */
  ran: number;
  /** The calls of a round beyond the limit: not run. */
  dropped: string[];
  /** The lines the tools wrote for the author, once each. */
  notes: string[];
  /** The tools the model called that the scope does not have. */
  refused: string[];
  /** The button a tool that read offered (open a guide, a page): it goes under the model's answer when nothing else does. */
  suggested: AssistantAction | null;
}

export async function runToolLoop(input: {
  ask(results: readonly string[], last: boolean): Promise<ToolTurn>;
  run(call: { tool: string; args: unknown }): Promise<ToolLoopOutcome>;
  /** How a reply is read back (the prompt's escaping undone). */
  unescape?: (text: string) => string;
  /** Called just before each call runs: what the progress text of the turn says (the model's reply of the round and the call). */
  onCall?: (call: { tool: string; args: unknown }, reply: string) => void;
  maxRounds?: number;
  maxCalls?: number;
}): Promise<ToolLoopResult> {
  const maxRounds = input.maxRounds ?? MAX_TOOL_ROUNDS;
  const results: string[] = [];
  const notes: string[] = [];
  const refused = new Set<string>();
  let proposal: AssistantMessage | null = null;
  const finals: AssistantMessage[] = [];
  const dropped: string[] = [];
  let ran = 0;
  let answer = "";
  let suggested: AssistantAction | null = null;
  for (let round = 0; round < maxRounds; round += 1) {
    const last = round === maxRounds - 1;
    const turn = await input.ask(results, last);
    answer = (input.unescape ? input.unescape(turn.reply) : turn.reply) || answer;
    if (!turn.calls.length || last) break;
    let read = false;
    const limit = input.maxCalls ?? MAX_TOOL_CALLS;
    for (const call of turn.calls.slice(limit)) dropped.push(call.tool);
    for (const call of turn.calls.slice(0, limit)) {
      input.onCall?.(call, answer);
      const outcome = await input.run(call);
      ran += 1;
      // A tool that answers the author itself ends the turn, but not the round: the other calls of the round are run too, and what each answered is said.
      if (outcome.kind === "answer") {
        finals.push(outcome.message);
        results.push(`${outcome.tool}: ${outcome.message.text}`);
        continue;
      }
      if (outcome.kind === "proposal") {
        if (proposal) {
          results.push(`${outcome.tool}: not proposed, one proposal at a time: the author decides about the first one before another.`);
          continue;
        }
        proposal = outcome.message;
        results.push(`${outcome.tool}: ${outcome.text}`);
        continue;
      }
      read = true;
      results.push(`${outcome.tool}${outcome.kind === "refused" ? " (refused)" : ""}: ${outcome.text}`);
      if (outcome.kind === "refused" && outcome.unknown) refused.add(outcome.tool);
      if (outcome.kind === "data" && outcome.note) notes.push(outcome.note);
      if (outcome.kind === "data" && outcome.action && !suggested) suggested = outcome.action;
    }
    // A proposal waits for the author, a tool that answered has answered, and a round that only refused what it asked has nothing new to read.
    if (finals.length || proposal || !read) break;
  }
  return { answer, proposal, final: finals.length ? joinAnswers(finals) : null, answered: finals.length, ran, dropped, notes: [...new Set(notes)], refused: [...refused], suggested };
}

export function clipToolResults(text: string, max = TOOL_RESULTS_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}\n… (cut)` : text;
}

/**
 * The messages of the tools that answered in one turn, as one: their texts in order, the paths they changed together, and one action: the Undo of every write
 * of the turn in one (what each took back, once), else the first action that is not a plain navigation, else the first.
 */
export function joinAnswers(messages: readonly AssistantMessage[]): AssistantMessage {
  if (messages.length === 1) return messages[0];
  const text = messages.map((message) => message.text).filter(Boolean).join("\n\n");
  const paths = [...new Set(messages.flatMap((message) => message.mutation?.changedPaths ?? []))];
  const actions = messages.flatMap((message) => (message.action ? [message.action] : []));
  const undos = actions.filter((action): action is Extract<AssistantAction, { kind: "undo-file-updates" }> => action.kind === "undo-file-updates");
  let action: AssistantAction | undefined;
  if (undos.length > 1 && undos.length === actions.length) {
    const byPath = new Map<string, AssistantFileUpdate>();
    // What a path was before the turn is what its first write found; where it ended is where its last one left it.
    for (const update of undos.flatMap((entry) => entry.updates)) byPath.set(update.path, byPath.has(update.path) ? { ...byPath.get(update.path)!, appliedHash: update.appliedHash } : update);
    const updates = [...byPath.values()];
    const sourceRevisions = Object.fromEntries(updates.map((update) => [update.path, update.appliedHash ?? null]));
    action = { ...undos[0], updates, sourceRevisions, sourceRevision: sourceRevisionFromFiles(sourceRevisions) };
  } else {
    action = actions.find((entry) => entry.kind !== "navigate") ?? actions[0];
  }
  return {
    ...messages[0],
    id: crypto.randomUUID(),
    text,
    ...(paths.length ? { mutation: { changedPaths: paths, refresh: "book-structure-and-context" as const } } : {}),
    ...(action ? { action } : {}),
  };
}
