/**
 * Streaming sentence segmenter for speech: turns Markdown-ish text that arrives in arbitrary chunks into the clips a voice reads.
 * Pure (no DOM, no timers). Invariant: feeding a text in any chunking and calling `flush()` yields exactly the clips of the whole text.
 *
 * What is never read verbatim: fenced code, tables, bare URLs. They are dropped and reported as `omitted` keys on the clip (language-neutral:
 * the UI says "code omitted" in its own language, see `narration.ts`).
 */

export type Omission = "code" | "link" | "table";
export type SegmenterLanguage = "it" | "en";

export interface SpeechClip {
  /** What is spoken, plain text. Empty only for a clip that carries nothing but `omitted` (a code block at the very end). */
  text: string;
  /** What was dropped from, or just before, this clip's text. */
  omitted: Omission[];
}

export interface SegmenterOptions {
  language: SegmenterLanguage;
  /** A clip shorter than this waits for the next sentence (the first clip of a turn uses `firstMinChars`, for latency). */
  minChars?: number;
  firstMinChars?: number;
  /** Longest clip: a longer sentence is cut at the last `, ; : — –` or space before the cap, never mid-word. */
  maxChars?: number;
  /** Pictographs are skipped by default (a voice reads them as noise). */
  emoji?: "skip" | "say";
}

export const DEFAULT_MIN_CHARS = 20;
export const DEFAULT_FIRST_MIN_CHARS = 12;
export const DEFAULT_MAX_CHARS = 280;

// How far an unterminated inline construct (`code`, [link](u), <tag>) is waited for before its opener is taken literally.
const HOLD_LIMIT = 300;

// Abbreviations (lowercase, without the final dot). `always`: never ends a sentence. `number`: does not end it when a digit follows. `soft`: does not end it unless a capital follows.
interface AbbreviationSet {
  always: ReadonlySet<string>;
  number: ReadonlySet<string>;
  soft: ReadonlySet<string>;
}

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean));

const ABBREVIATIONS: Record<SegmenterLanguage, AbbreviationSet> = {
  it: {
    always: set("sig sigg sig.ra sig.na dott dott.ssa dr prof prof.ssa ing avv arch geom rag on es p.es vs cfr tel ed"),
    number: set("cap par pag pagg n nn art artt fig figg sez vol ss ca p pp no"),
    soft: set("ecc etc"),
  },
  en: {
    always: set("mr mrs ms dr prof sr jr st vs e.g i.e cf approx inc ltd co mt capt sgt rev hon gen col lt"),
    number: set("no fig ch p pp vol ed art sec ca n"),
    soft: set("etc"),
  },
};

const isWs = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);
const isTerminator = (char: string | undefined): boolean => char === "." || char === "!" || char === "?" || char === "…";
const isCloser = (char: string | undefined): boolean => char !== undefined && /["”»’')\]]/.test(char);
const isUpper = (char: string): boolean => /\p{Lu}/u.test(char);
const isLower = (char: string): boolean => /\p{Ll}/u.test(char);

const EMOJI = /[\p{Extended_Pictographic}\u200d\ufe0f\u{1F3FB}-\u{1F3FF}]/gu;
const LINK = /^\[([^\]]*)\]\(([^)]*)\)/;
const LINK_PENDING = /^\[[^\]]*(\]\(?[^)]*)?$/;
const TAG = /^<\/?[A-Za-z][^<>]*>/;
const TAG_PENDING = /^<\/?[A-Za-z][^<>]*$/;
const URL_WORD = /^[("'«“[<]*(https?:\/\/|www\.)\S*/i;

interface InlineResult {
  text: string;
  omits: Array<{ at: number; what: Omission }>;
  consumed: number;
  emitted: boolean;
}

/**
 * Cleans one line of inline Markdown. Unless `final`, the last word and any construct still open are held back (`consumed` stops before them,
 * and before the whitespace in front of them), so what is returned is always a stable prefix of what the whole line would give.
 */
function cleanInline(s: string, final: boolean, joined: boolean, emoji: "skip" | "say"): InlineResult {
  const n = s.length;
  let out = "";
  let emitted = false;
  const omits: Array<{ at: number; what: Omission }> = [];
  let pendingWs = false;
  let lastWsStart = 0;
  let consumed = n;

  const emit = (text: string): void => {
    if (!text) return;
    if (pendingWs && (out !== "" || joined) && !/^[.,;:!?…)]/.test(text)) out += " ";
    out += text;
    pendingWs = false;
    emitted = true;
  };

  let i = 0;
  scan: while (i < n) {
    if (isWs(s[i])) {
      lastWsStart = i;
      while (i < n && isWs(s[i])) i += 1;
      pendingWs = true;
      continue;
    }
    const holdAt = pendingWs ? lastWsStart : i;
    let word = "";
    let urlTag = false;
    let j = i;
    while (j < n && !isWs(s[j])) {
      const char = s[j];
      if (char === "`") {
        let run = 1;
        while (s[j + run] === "`") run += 1;
        const marker = "`".repeat(run);
        const windowEnd = j + HOLD_LIMIT;
        const close = s.indexOf(marker, j + run);
        if (close >= 0 && close + run <= windowEnd) {
          word += s.slice(j + run, close).trim();
          j = close + run;
          continue;
        }
        if (!final && n - j < HOLD_LIMIT) {
          consumed = holdAt;
          break scan;
        }
        j += run;
        continue;
      }
      if (char === "[" || (char === "!" && s[j + 1] === "[")) {
        const open = char === "!" ? j + 1 : j;
        const window = s.slice(open, open + HOLD_LIMIT);
        const link = LINK.exec(window);
        if (link) {
          word += cleanInline(link[1], true, false, emoji).text;
          j = open + link[0].length;
          continue;
        }
        if (!final && window.length < HOLD_LIMIT && LINK_PENDING.test(window)) {
          consumed = holdAt;
          break scan;
        }
        j = open + 1;
        continue;
      }
      if (char === "<" && /[A-Za-z/]/.test(s[j + 1] ?? "")) {
        const window = s.slice(j, j + HOLD_LIMIT);
        const tag = TAG.exec(window);
        if (tag) {
          if (/^<https?:/i.test(tag[0])) urlTag = true;
          j += tag[0].length;
          continue;
        }
        if (!final && window.length < HOLD_LIMIT && TAG_PENDING.test(window)) {
          consumed = holdAt;
          break scan;
        }
        word += "<";
        j += 1;
        continue;
      }
      if (char === "\\" && j + 1 < n && /[\\`*_{}[\]()#+\-.!|~<>]/.test(s[j + 1])) {
        word += s[j + 1];
        j += 2;
        continue;
      }
      if (char === "*") {
        j += 1;
        continue;
      }
      if (char === "~" && s[j + 1] === "~") {
        j += 2;
        continue;
      }
      if (char === "_") {
        const prev = j > i ? s[j - 1] : "";
        const next = s[j + 1] ?? "";
        if (/[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next)) word += "_";
        j += 1;
        continue;
      }
      word += char;
      j += 1;
    }
    if (j >= n && !final) {
      consumed = holdAt;
      break;
    }
    i = j;
    if (urlTag) omits.push({ at: out.length, what: "link" });
    if (!urlTag && URL_WORD.test(word)) {
      omits.push({ at: out.length, what: "link" });
      const bare = word.replace(/[)\]"'»”>]+$/, "");
      emit(/[.,;:!?…]+$/.exec(bare)?.[0] ?? "");
      continue;
    }
    if (/^[-_=*~#]{3,}$/.test(word)) continue;
    if (emoji === "skip") word = word.replace(EMOJI, "");
    emit(word);
  }
  if (consumed === n && pendingWs && !final) consumed = lastWsStart;
  return { text: out, omits, consumed, emitted };
}

type LineKind = { type: "prose" } | { type: "heading" } | { type: "list" } | { type: "blank" } | { type: "table" } | { type: "fence" };

interface CleanerSink {
  text(text: string): void;
  omit(what: Omission): void;
  hardBreak(): void;
}

/** Line-level Markdown (fences, tables, headings, lists, quotes) over a stream of chunks; the inline part is `cleanInline`. */
class MarkdownCleaner {
  private raw = "";
  private kind: LineKind | null = null;
  private consumed = 0;
  private lineEmitted = false;
  private inFence = false;
  private fenceChar = "";
  private fenceLength = 0;
  private inTable = false;
  private readonly sink: CleanerSink;
  private readonly emoji: "skip" | "say";

  constructor(sink: CleanerSink, emoji: "skip" | "say") {
    this.sink = sink;
    this.emoji = emoji;
  }

  push(chunk: string): void {
    this.raw += chunk;
    for (;;) {
      const newline = this.raw.indexOf("\n");
      if (newline < 0) break;
      const line = this.raw.slice(0, newline).replace(/\r$/, "");
      this.raw = this.raw.slice(newline + 1);
      this.advance(line, true);
      this.endLine();
    }
    if (this.raw) this.advance(this.raw, false);
  }

  finish(): void {
    if (this.raw) {
      this.advance(this.raw.replace(/\r$/, ""), true);
      this.endLine();
    }
    this.raw = "";
    this.inFence = false;
    this.inTable = false;
  }

  private advance(line: string, final: boolean): void {
    if (this.inFence) {
      if (final) {
        const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
        if (close && close[1][0] === this.fenceChar && close[1].length >= this.fenceLength) this.inFence = false;
      }
      return;
    }
    if (this.kind === null) {
      this.kind = this.classify(line, final);
      if (this.kind === null) return;
    }
    const kind = this.kind;
    if (kind.type === "fence") {
      if (final) {
        const open = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line);
        if (open && !open[2].includes(open[1])) {
          this.inFence = true;
          this.fenceChar = open[1][0];
          this.fenceLength = open[1].length;
        }
      }
      return;
    }
    if (kind.type === "table" || kind.type === "blank") return;
    const result = cleanInline(line.slice(this.consumed), final, this.lineEmitted, this.emoji);
    let from = 0;
    for (const omit of result.omits) {
      if (omit.at > from) this.sink.text(result.text.slice(from, omit.at));
      from = Math.max(from, omit.at);
      this.sink.omit(omit.what);
    }
    if (result.text.length > from) this.sink.text(result.text.slice(from));
    if (result.emitted) this.lineEmitted = true;
    this.consumed += result.consumed;
  }

  private classify(line: string, final: boolean): LineKind | null {
    let start = 0;
    for (;;) {
      const quote = /^\s*>\s?/.exec(line.slice(start));
      if (!quote) break;
      start += quote[0].length;
    }
    const rest = line.slice(start);
    const trimmed = rest.trimStart();
    const lead = rest.length - trimmed.length;
    if (trimmed === "") return final ? { type: "blank" } : null;
    if (/^(```|~~~)/.test(trimmed)) {
      this.sink.hardBreak();
      this.sink.omit("code");
      return { type: "fence" };
    }
    if (/^(`{1,2}|~{1,2})$/.test(trimmed)) return final ? this.prose(start) : null;
    if (trimmed.startsWith("|")) {
      if (!this.inTable) {
        this.sink.hardBreak();
        this.sink.omit("table");
      }
      this.inTable = true;
      return { type: "table" };
    }
    const prefixes: Array<[RegExp, RegExp, "heading" | "list"]> = [
      [/^#{1,6}\s+/, /^#{1,6}$/, "heading"],
      [/^[-*+]\s+/, /^[-*+]$/, "list"],
      [/^\d+[.)]\s+/, /^\d+[.)]?$/, "list"],
    ];
    for (const [full, partial, type] of prefixes) {
      const match = full.exec(trimmed);
      if (match) {
        this.consumed = start + lead + match[0].length;
        this.sink.hardBreak();
        return { type };
      }
      if (!final && partial.test(trimmed)) return null;
    }
    return this.prose(start);
  }

  private prose(start: number): LineKind {
    this.consumed = start;
    return { type: "prose" };
  }

  private endLine(): void {
    const kind = this.kind ?? ({ type: "blank" } as LineKind);
    if (kind.type === "prose") this.sink.text(" ");
    else this.sink.hardBreak();
    if (kind.type !== "table") this.inTable = false;
    this.kind = null;
    this.consumed = 0;
    this.lineEmitted = false;
  }
}

type Verdict = "yes" | "no" | "wait";

interface PendingOmission {
  pos: number;
  what: Omission;
}

export class SentenceSegmenter {
  private readonly language: SegmenterLanguage;
  private readonly minChars: number;
  private readonly firstMinChars: number;
  private readonly maxChars: number;
  private readonly cleaner: MarkdownCleaner;
  private buf = "";
  private omissions: PendingOmission[] = [];
  private pending = "";
  private pendingOmitted: Omission[] = [];
  private emittedCount = 0;
  private out: SpeechClip[] = [];

  constructor(options: SegmenterOptions) {
    this.language = options.language;
    this.minChars = options.minChars ?? DEFAULT_MIN_CHARS;
    this.firstMinChars = options.firstMinChars ?? DEFAULT_FIRST_MIN_CHARS;
    this.maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
    this.cleaner = new MarkdownCleaner(
      {
        text: (text) => this.appendText(text),
        omit: (what) => this.omissions.push({ pos: this.buf.length, what }),
        hardBreak: () => this.hardBreak(),
      },
      options.emoji ?? "skip",
    );
  }

  /** Feeds the next chunk; returns the clips that became complete. */
  push(chunk: string): SpeechClip[] {
    this.cleaner.push(chunk);
    this.run(false);
    return this.take();
  }

  /** The turn is over: returns what is left (the last sentence, even without a final stop). The segmenter can be reused afterwards. */
  flush(): SpeechClip[] {
    this.cleaner.finish();
    this.hardBreak();
    if (this.omissions.length > 0) {
      this.out.push({ text: "", omitted: this.dedupe(this.omissions.map((item) => item.what)) });
      this.omissions = [];
    }
    this.emittedCount = 0;
    return this.take();
  }

  private take(): SpeechClip[] {
    const clips = this.out;
    this.out = [];
    return clips;
  }

  private dedupe(items: Omission[]): Omission[] {
    return items.filter((item, index) => items.indexOf(item) === index);
  }

  private appendText(raw: string): void {
    let text = raw.replace(/\s+/g, " ");
    if (this.buf === "" || this.buf.endsWith(" ")) text = text.replace(/^ /, "");
    this.buf += text;
  }

  private hardBreak(): void {
    this.run(true);
    this.emitPending();
  }

  private emitPending(): void {
    if (!this.pending) return;
    this.out.push({ text: this.pending, omitted: this.dedupe(this.pendingOmitted) });
    this.pending = "";
    this.pendingOmitted = [];
    this.emittedCount += 1;
  }

  private accept(sentence: string, omitted: Omission[]): void {
    const text = sentence.trim();
    if (!text) {
      this.pendingOmitted.push(...omitted);
      return;
    }
    if (this.pending && this.pending.length + 1 + text.length > this.maxChars) this.emitPending();
    this.pending = this.pending ? `${this.pending} ${text}` : text;
    this.pendingOmitted.push(...omitted);
    if (this.pending.length >= (this.emittedCount === 0 ? this.firstMinChars : this.minChars)) this.emitPending();
  }

  private run(final: boolean): void {
    for (;;) {
      const trimmed = this.buf.length - this.buf.trimStart().length;
      if (trimmed > 0) this.consume(trimmed, -1);
      if (this.buf === "") return;
      const end = this.findEnd(final);
      if (end === null) return;
      const sentence = this.buf.slice(0, end);
      const omitted = this.omissions.filter((item) => item.pos <= end).map((item) => item.what);
      this.consume(end, end);
      this.accept(sentence, omitted);
    }
  }

  private consume(length: number, dropUpTo: number): void {
    this.buf = this.buf.slice(length);
    this.omissions = this.omissions.filter((item) => item.pos > dropUpTo).map((item) => ({ pos: Math.max(0, item.pos - length), what: item.what }));
  }

  /** The end of the next sentence in the buffer, or null when more text is needed to decide. */
  private findEnd(final: boolean): number | null {
    const buf = this.buf;
    const length = buf.length;
    let i = 0;
    while (i < length) {
      if (!isTerminator(buf[i])) {
        i += 1;
        continue;
      }
      let j = i;
      while (j < length && isTerminator(buf[j])) j += 1;
      let k = j;
      while (k < length && isCloser(buf[k])) k += 1;
      if (k > this.maxChars) break;
      if (k < length && !isWs(buf[k])) {
        i = k;
        continue;
      }
      const verdict = this.judge(buf, i, j, k, final);
      if (verdict === "wait") return null;
      if (verdict === "yes") return k;
      i = k;
    }
    if (length > this.maxChars) return this.capIndex(buf);
    return final ? length : null;
  }

  private capIndex(buf: string): number {
    const max = this.maxChars;
    if (isWs(buf[max])) return max;
    for (let index = max - 1; index > 0; index -= 1) {
      const char = buf[index];
      if (char === "," || char === ";" || char === ":" || char === "—" || char === "–") return index + 1;
      if (isWs(char)) return index;
    }
    return max;
  }

  private judge(buf: string, start: number, runEnd: number, end: number, final: boolean): Verdict {
    if (!this.balancedQuotes(buf.slice(0, end))) return "no";
    const run = buf.slice(start, runEnd);
    const closers = buf.slice(runEnd, end);
    let next = end;
    while (next < buf.length && isWs(buf[next])) next += 1;
    const following = next < buf.length ? buf[next] : undefined;
    const undecided = (): Verdict => (final ? "yes" : "wait");

    if (run.includes("…") || /^\.{3,}$/.test(run)) {
      if (following === undefined) return undecided();
      return isLower(following) ? "no" : "yes";
    }
    if (run === ".") {
      const token = /([\p{L}\p{N}.]+)$/u.exec(buf.slice(0, start))?.[1].replace(/^\.+/, "") ?? "";
      const lower = token.toLowerCase();
      const sets = ABBREVIATIONS[this.language];
      if (token.length === 1 && isUpper(token)) return "no";
      if (/^(\p{L}\.)+\p{L}$/u.test(token) && token.length > 2) return "no";
      if (sets.always.has(lower)) return "no";
      if (sets.number.has(lower) || (token.length === 1 && isLower(token))) {
        if (following === undefined) return undecided();
        return /\d/.test(following) ? "no" : "yes";
      }
      if (sets.soft.has(lower)) {
        if (following === undefined) return undecided();
        return isUpper(following) ? "yes" : "no";
      }
    }
    if (/["”»’']/.test(closers)) {
      if (following === undefined) return undecided();
      return isLower(following) ? "no" : "yes";
    }
    if (following === undefined && !final) return "wait";
    return "yes";
  }

  private balancedQuotes(text: string): boolean {
    let guillemets = 0;
    let curly = 0;
    let straight = 0;
    for (const char of text) {
      if (char === "«") guillemets += 1;
      else if (char === "»") guillemets = Math.max(0, guillemets - 1);
      else if (char === "“") curly += 1;
      else if (char === "”") curly = Math.max(0, curly - 1);
      else if (char === '"') straight += 1;
    }
    return guillemets === 0 && curly === 0 && straight % 2 === 0;
  }
}

/** The clips of a whole text (what streaming it in any chunking gives). */
export function segmentText(text: string, options: SegmenterOptions): SpeechClip[] {
  const segmenter = new SentenceSegmenter(options);
  return [...segmenter.push(text), ...segmenter.flush()];
}
