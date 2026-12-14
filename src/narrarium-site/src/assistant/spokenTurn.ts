import type { AssistantMessage } from "@/assistant/store";
import { SpokenTagReader, resolveSpoken } from "@/assistant/voice/spokenStream";
import type { SegmenterLanguage } from "@/assistant/voice/sentenceSegmenter";

/**
 * The model's side of a voice turn: what the author hears (`spoken`) apart from what they read (`reply`). The contract, the instructions that ask for it, the
 * reader of the `<spoken>` block of a model that cannot call tools, and what a voice turn leaves on its message. Pure: the panel, the voice session and the
 * service only pass these events along.
 */

/** What a voice turn tells the voice while it runs. The written text keeps its own channel (`onText`, the text so far). */
export interface SpokenTurnEvents {
  /**
   * A piece of what is to be said. A turn says one segment per round of the model (the narration of the tools it calls, then the gist of the answer): `done` closes a
   * segment, and the next piece belongs to the next one. When the model gave no `spoken`, the rule fallback arrives as one segment at the end.
   */
  onSpoken?(delta: string, done: boolean): void;
  /** A tool of the turn is about to run (the progress line of the turn); `narrated` tells whether the model already said something about this round. */
  onToolCall?(tool: string, narrated: boolean): void;
}

/** What a turn may say aloud, in characters. */
export const SPOKEN_MAX_CHARS = 220;

/** The voice block of the Copilot's instructions (the round's function carries `spoken`, first). Kept short: it is read again every round. */
export const VOICE_LOOP_INSTRUCTION = "VOICE MODE: the author hears \"spoken\" and reads \"reply\". \"spoken\": 1-2 short plain sentences in the author's language, max 220 characters, no markdown, lists, URLs, code or paths. With calls, say what you are doing now. When you answer, say the gist, never the whole reply. If the author must choose, say the options in one breath (\"first…, second…\") and ask which.";

/** The same contract for a model that cannot call tools: a block ahead of the written answer. */
export const VOICE_TAG_INSTRUCTION = "VOICE MODE: start with <spoken>…</spoken>, what the author hears: 1-2 short plain sentences in the author's language, max 220 characters, no markdown, lists, URLs, code or paths; say the gist, never the whole answer. Then write the full answer. If the author must choose, say the options in one breath (\"first…, second…\") and ask which.";

/** Told to the model when the author's last turn was a decision. */
export const DECISION_MARKER = "The author's last turn was a decision: read this request as their choice among the options you listed (by number, ordinal or words); if unclear, ask again. Change nothing before you repeat what will change and the author says yes.";

/** How much of the end of the written answer the marker quotes. */
export const INTERRUPTED_QUOTE_CHARS = 280;

/**
 * Told to the model when the author deliberately stopped its last answer («Stop the request»): where the written text was cut (the end of what had arrived, trimmed), or that
 * it was cut before it said anything.
 */
export function interruptedMarker(written: string): string {
  const said = written.replace(/\s+/g, " ").trim();
  const clipped = said.length > INTERRUPTED_QUOTE_CHARS ? `…${said.slice(-INTERRUPTED_QUOTE_CHARS).trimStart()}` : said;
  return `The author deliberately interrupted your previous answer; it was cut at: «${clipped || "before you said anything"}». Answer their new request; do not simply repeat what is already above.`;
}

/** The description of `spoken` in the function's schema. */
export const SPOKEN_FIELD_DESCRIPTION = "What the author hears: 1-2 short plain sentences, max 220 characters.";

const CUES = [/\b(first|primo|prima)\b/i, /\b(second|secondo|seconda)\b/i, /\b(third|terzo|terza)\b/i, /\b(option|options|opzione|opzioni|choice|scelta)\b/i, /\b(one|uno)\b.*\b(two|due)\b/i];

/** Whether what was said puts a choice to the author: it ends in a question and lists options («first…, second…»). */
export function looksLikeDecision(spoken: string): boolean {
  const text = spoken.trim();
  if (!/[?？]["”»')\]]*$/.test(text)) return false;
  return CUES.filter((cue) => cue.test(text)).length >= 2;
}

/** An ordinal word names the option; a bare number (the second tier) only when no ordinal word does («the second one» is the second, not the first). */
const ORDINALS: ReadonlyArray<readonly [number, RegExp, RegExp]> = [
  [1, /\b(?:first|primo|prima|1st)\b/i, /\b(?:one|uno|una|1)\b/i],
  [2, /\b(?:second|secondo|seconda|2nd)\b/i, /\b(?:two|due|2)\b/i],
  [3, /\b(?:third|terzo|terza|3rd)\b/i, /\b(?:three|tre|3)\b/i],
  [4, /\b(?:fourth|quarto|quarta|4th)\b/i, /\b(?:four|quattro|4)\b/i],
  [5, /\b(?:fifth|quinto|quinta|5th)\b/i, /\b(?:five|cinque|5)\b/i],
];
const LAST = /\b(?:last|ultimo|ultima|latter)\b/i;
const MARKER = /\b(?:first|primo|prima|second|secondo|seconda|third|terzo|terza|fourth|quarto|quarta|fifth|quinto|quinta)\b[,:]?/gi;

/** The options a spoken line listed («first, rename it; second, keep it»), in order, each as the words after its ordinal. Empty when it listed fewer than two. */
export function listedOptions(spoken: string): string[] {
  const marks = [...spoken.matchAll(MARKER)];
  if (marks.length < 2) return [];
  return marks.map((mark, index) => spoken.slice((mark.index ?? 0) + mark[0].length, marks[index + 1]?.index ?? spoken.length).replace(/[.?!].*$/s, "").replace(/^[\s,;:\-–—]+|(?:[\s,;:\-–—]|\b(?:or|o|oppure))+$/gi, "").trim()).filter(Boolean);
}

/**
 * Which of `count` options the author's words choose (1-based): an ordinal («the second», «la seconda», «option 3», «numero due»), «the last», or a bare number. `null`
 * when they say none (a longer reply is never read as a number: «due to the length» is not a choice).
 */
export function resolveChoice(transcript: string, count: number): number | null {
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  if (count < 2 || !words.length || words.length > 6) return null;
  if (LAST.test(transcript)) return count;
  for (const tier of [1, 2] as const) {
    const found = ORDINALS.filter((entry) => entry[tier].test(transcript)).map(([number]) => number);
    if (found.length) return found.length === 1 && found[0] <= count ? found[0] : null;
  }
  return null;
}

/** The line that tells the model its next request is a choice, when the author's last turn was one, and which option the author's words name when they plainly do. */
export function decisionMarkerFor(history: readonly AssistantMessage[], prompt = ""): string {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role !== "assistant") continue;
    if (message.awaiting !== "choice") return "";
    const options = listedOptions(message.spoken ?? "");
    const chosen = prompt ? resolveChoice(prompt, options.length) : null;
    return chosen ? `${DECISION_MARKER} Their words name option ${chosen} of ${options.length}: «${options[chosen - 1].slice(0, 160)}».` : DECISION_MARKER;
  }
  return "";
}

/** The line that tells the model the author deliberately interrupted its last answer, when they did (the written text so far is what it was cut at). */
export function interruptedMarkerFor(history: readonly AssistantMessage[]): string {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role === "assistant") return message.interrupted ? interruptedMarker(message.text) : "";
  }
  return "";
}

/** What the system message of a request that is not a voice turn adds: only the marker of an interrupted answer (the typed «Stop the request» too). */
export function interruptedBlockFor(history: readonly AssistantMessage[]): string {
  const marker = interruptedMarkerFor(history);
  return marker ? `\n\n${marker}` : "";
}

/**
 * What the system message adds in a voice turn. `tool`: the function carries the contract (see `VOICE_LOOP_INSTRUCTION`), so only the decision marker is added;
 * `tag`: the `<spoken>` block too (a model without tool calls); `none`: a request that writes a file, which has nothing to say aloud (it still carries the marker of an interrupted answer).
 */
export function voiceSystemBlock(history: readonly AssistantMessage[], route: "tool" | "tag" | "none", prompt = ""): string {
  if (route === "none") return interruptedBlockFor(history);
  const parts = [route === "tag" ? VOICE_TAG_INSTRUCTION : "", decisionMarkerFor(history, prompt), interruptedMarkerFor(history)].filter(Boolean);
  return parts.length ? `\n\n${parts.join("\n")}` : "";
}

/** What a model's `spoken` must be, for the eval and the checks: present, short, plain, and not the written reply. */
export function spokenProblems(spoken: string | undefined | null, reply: string): string[] {
  const problems: string[] = [];
  const text = (spoken ?? "").trim();
  if (!text) return ["missing"];
  if (text.length > SPOKEN_MAX_CHARS) problems.push("too long");
  if (/[*_`#>|]|\[[^\]]*\]\([^)]*\)|https?:\/\/|^\s*(?:[-•]|\d+[.)])\s/m.test(text)) problems.push("markdown");
  const same = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  if (same(text) === same(reply)) problems.push("same as reply");
  return problems;
}

export interface PlainSpokenOptions extends SpokenTurnEvents {
  /** The text channel of the turn (the text so far): the chat shows this, never the `<spoken>` block. */
  onText?: (text: string) => void;
  language: SegmenterLanguage;
}

export interface PlainSpokenStream {
  /** Takes the text of the model so far (cumulative, as `onText` has it) and hands the voice and the chat their parts. */
  onText(text: string): void;
  /** The turn is over: the message of a model without `spoken` gets the one of the tag or the rule fallback, and says what it is waiting for. */
  finish(message: AssistantMessage): AssistantMessage;
}

/** The plain route (a model without tool calls): a leading `<spoken>` block streams to the voice, the rest to the chat; with no block, the rule fallback at the end. */
export function createPlainSpokenStream(options: PlainSpokenOptions): PlainSpokenStream {
  let reader = new SpokenTagReader();
  let seen = "";
  let written = "";
  let streamed = 0;
  let closed = false;
  const say = (delta: string, done: boolean) => {
    if (closed || (!delta && !done)) return;
    options.onSpoken?.(delta, done);
    if (done) closed = true;
  };
  return {
    onText(text) {
      // The text of an attempt that failed is cleared before the next one writes its own: start over.
      if (!text.startsWith(seen)) {
        reader = new SpokenTagReader();
        seen = "";
        written = "";
        streamed = 0;
        closed = false;
      }
      const delta = reader.push(text.slice(seen.length));
      seen = text;
      written += delta.written;
      if (delta.spoken) {
        streamed += delta.spoken.length;
        say(delta.spoken, false);
      }
      if (delta.written && reader.result().hadTag) say("", true);
      options.onText?.(written);
    },
    finish(message) {
      if (message.spoken !== undefined) return withVoice(message, message.spoken);
      const parsed = new SpokenTagReader();
      parsed.push(message.text);
      parsed.finish();
      const result = parsed.result();
      if (result.hadTag) {
        say(streamed > 0 ? "" : result.spoken, true);
        return withVoice({ ...message, text: result.written.trim() }, result.spoken);
      }
      const fallback = resolveSpoken(null, message.text, { language: options.language });
      say(fallback.text, true);
      return withVoice(message, fallback.text, false);
    },
  };
}

/** What a voice turn leaves on its message: that it was by voice, what was said, and whether the author has to choose. */
export function withVoice(message: AssistantMessage, spoken: string, own = true): AssistantMessage {
  const said = spoken.trim();
  return {
    ...message,
    via: "voice",
    ...(said ? { spoken: said } : {}),
    ...(own && looksLikeDecision(said) ? { awaiting: "choice" as const } : {}),
  };
}
