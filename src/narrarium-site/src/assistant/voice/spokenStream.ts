/**
 * Reading what the model wants said aloud (`spoken`) while it streams, and the rule fallback when it did not give any.
 * Pure: no DOM, no timers.
 */
import { segmentText, type Omission, type SegmenterLanguage } from "./sentenceSegmenter";

export interface FieldProgress {
  /** The text of the field so far (JSON escapes decoded). */
  text: string;
  /** The closing quote of the field has arrived. */
  complete: boolean;
  /** The field's key has been seen at all. */
  started: boolean;
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

/** What has arrived of a string field of the streamed JSON of a call, read as the JSON grows. */
export function turnFieldProgress(json: string, field: string): FieldProgress {
  const key = new RegExp(`"${field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*"`).exec(json);
  if (!key) return { text: "", complete: false, started: false };
  let text = "";
  for (let index = key.index + key[0].length; index < json.length; index += 1) {
    const char = json[index];
    if (char === '"') return { text, complete: true, started: true };
    if (char !== "\\") {
      text += char;
      continue;
    }
    const next = json[index + 1];
    if (next === undefined) break;
    if (next === "u") {
      const hex = json.slice(index + 2, index + 6);
      if (hex.length < 4) break;
      text += String.fromCharCode(Number.parseInt(hex, 16));
      index += 5;
      continue;
    }
    text += ESCAPES[next] ?? next;
    index += 1;
  }
  // A half-arrived surrogate pair is not a character yet.
  if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
  return { text, complete: false, started: true };
}

/** The text of one field of a streaming call so far (`turnReplySoFar` generalised to any field). */
export function turnFieldSoFar(json: string, field: string): string {
  return turnFieldProgress(json, field).text;
}

/**
 * Turns the growing text of a field into deltas: `read(json)` returns only what is new since the last call (the text of a field only ever grows),
 * and `complete` tells when the field is closed.
 */
export function createFieldDeltaReader(field: string): { read(json: string): { delta: string; complete: boolean } } {
  let sent = 0;
  return {
    read(json) {
      const progress = turnFieldProgress(json, field);
      const delta = progress.text.slice(sent);
      sent = progress.text.length;
      return { delta, complete: progress.complete };
    },
  };
}

const OPEN = "<spoken>";
const CLOSE = "</spoken>";

export interface SpokenTagDelta {
  /** New text of the `<spoken>` block. */
  spoken: string;
  /** New text of the written answer (what follows the block, or everything when the model did not use the block). */
  written: string;
}

export interface SpokenTagResult {
  spoken: string;
  written: string;
  /** The model wrote the block. False: use the rule fallback. */
  hadTag: boolean;
}

/**
 * Reads a leading `<spoken>…</spoken>` block out of streamed text (the plain route, which has no JSON): the block goes to the voice, the rest to the
 * chat, and the chat never shows the block. A text that does not start with the block is all written text.
 */
export class SpokenTagReader {
  private state: "start" | "spoken" | "written" = "start";
  private held = "";
  private spokenText = "";
  private writtenText = "";
  private tagSeen = false;
  private trimLeading = false;

  push(chunk: string): SpokenTagDelta {
    const delta: SpokenTagDelta = { spoken: "", written: "" };
    let text = this.held + chunk;
    this.held = "";
    if (this.state === "start") {
      const head = text.trimStart();
      const lower = head.toLowerCase();
      if (lower.startsWith(OPEN)) {
        this.state = "spoken";
        this.tagSeen = true;
        text = head.slice(OPEN.length);
      } else if (OPEN.startsWith(lower)) {
        this.held = text;
        return delta;
      } else {
        this.state = "written";
      }
    }
    if (this.state === "spoken") {
      const lower = text.toLowerCase();
      const close = lower.indexOf(CLOSE);
      if (close >= 0) {
        delta.spoken = text.slice(0, close);
        this.state = "written";
        text = text.slice(close + CLOSE.length);
        this.trimLeading = true;
      } else {
        const keep = this.partialTail(lower, CLOSE);
        delta.spoken = text.slice(0, text.length - keep);
        this.held = text.slice(text.length - keep);
        text = "";
      }
    }
    if (this.state === "written") {
      if (this.trimLeading) text = text.replace(/^\s+/, "");
      if (text) this.trimLeading = false;
      delta.written = text;
    }
    this.spokenText += delta.spoken;
    this.writtenText += delta.written;
    return delta;
  }

  /** The stream is over: anything still held (a text that looked like the start of a tag) is released. */
  finish(): SpokenTagDelta {
    const delta: SpokenTagDelta = { spoken: "", written: "" };
    if (this.held) {
      if (this.state === "spoken") delta.spoken = this.held;
      else delta.written = this.held;
      this.held = "";
      this.spokenText += delta.spoken;
      this.writtenText += delta.written;
    }
    this.state = "written";
    return delta;
  }

  result(): SpokenTagResult {
    return { spoken: this.spokenText.trim(), written: this.writtenText, hadTag: this.tagSeen };
  }

  private partialTail(lower: string, tag: string): number {
    for (let length = Math.min(tag.length - 1, lower.length); length > 0; length -= 1) {
      if (tag.startsWith(lower.slice(lower.length - length))) return length;
    }
    return 0;
  }
}

export const DETAILS_ON_SCREEN_KEY = "voice.detailsOnScreen";

export interface FallbackOptions {
  language: SegmenterLanguage;
  /** Cap on what is said (default 220 characters). */
  maxChars?: number;
  /** At most this many sentences (default 2). */
  maxSentences?: number;
}

export interface FallbackSpoken {
  /** The first one or two sentences of the written reply, plain text. */
  text: string;
  /** Said after the text when there is more on screen than was read: a language-neutral key the UI translates ("The details are on screen."). */
  detailsKey: typeof DETAILS_ON_SCREEN_KEY | null;
  /** What the cleaning dropped from the part that was read (code, links, tables). */
  omitted: Omission[];
}

/** No `spoken` from the model: the first one or two sentences of the cleaned reply, then a pointer to the screen when there is more. */
export function fallbackSpoken(reply: string, options: FallbackOptions): FallbackSpoken {
  const maxChars = options.maxChars ?? 220;
  const maxSentences = options.maxSentences ?? 2;
  const clips = segmentText(reply, { language: options.language, minChars: 1, firstMinChars: 1, maxChars });
  const taken: string[] = [];
  const omitted: Omission[] = [];
  let length = 0;
  let index = 0;
  for (; index < clips.length; index += 1) {
    const clip = clips[index];
    if (clip.text === "") continue;
    if (taken.length >= maxSentences) break;
    const next = length + (taken.length > 0 ? 1 : 0) + clip.text.length;
    if (taken.length > 0 && next > maxChars) break;
    taken.push(clip.text);
    length = next;
    for (const what of clip.omitted) if (!omitted.includes(what)) omitted.push(what);
  }
  const more = clips.slice(index).some((clip) => clip.text !== "") || clips.some((clip) => clip.omitted.length > 0);
  return { text: taken.join(" "), detailsKey: taken.length > 0 && more ? DETAILS_ON_SCREEN_KEY : null, omitted };
}

export interface ResolvedSpoken {
  text: string;
  source: "model" | "fallback";
  detailsKey: typeof DETAILS_ON_SCREEN_KEY | null;
  omitted: Omission[];
}

/** What the voice says for a turn: the model's `spoken` when there is one, else the rule fallback on the written reply. */
export function resolveSpoken(spoken: string | undefined | null, reply: string, options: FallbackOptions): ResolvedSpoken {
  const own = (spoken ?? "").trim();
  if (own) return { text: own, source: "model", detailsKey: null, omitted: [] };
  const fallback = fallbackSpoken(reply, options);
  return { text: fallback.text, source: "fallback", detailsKey: fallback.detailsKey, omitted: fallback.omitted };
}
