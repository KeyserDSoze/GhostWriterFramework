/**
 * The spoken commands the Copilot understands without any model: «yes, apply», «no», «apply all», «go to chapter 3». Pure: a transcript, the cards that wait for an answer and
 * the pages that can be opened go in, a decision comes out. The rules are deliberately strict: the utterance must be SHORT and made only of words of the vocabulary (a
 * «sì ma cambia il titolo» is a request for the model, not an approval), and an approval acts only on a card the author was READ (`narrated`).
 */

import { type StrofeWindowSpec, parseStrofeWindow } from "../liveStrofe";
import { NUMBER_WORDS, type NavigationTarget, matchPageExact, normalizeUtterance, withinOneEdit } from "../navigationResolver";

export { normalizeUtterance, type NavigationTarget };

export type CommandKind = "approve" | "reject" | "approve-all" | "confirm-destructive" | "navigate" | "read" | "repeat" | "none";

/** What a card that is confirmed in two steps does to the book: it names the verbs that count as an explicit second confirmation. */
export type DestructiveKind = "delete" | "switch" | "stop" | "remove";

/** The card whose second, explicit confirmation is awaited. */
export interface PendingConfirmation {
  id: string;
  kind: DestructiveKind;
}

export interface PendingCards {
  /** Every card that waits for an answer, oldest first. */
  cards: readonly string[];
  /** The ones the Copilot has read to the author (their spoken part finished playing). */
  narrated: readonly string[];
}

export type CommandTarget =
  | { type: "cards"; ids: string[]; unread: string[] }
  | { type: "page"; id: string; to: string; label: string }
  | { type: "unknown-page"; phrase: string }
  /** «read chapter 3»: `prompt` is the canonical request the Copilot's own read-aloud resolver reads (`resolveReadAloudAction`). */
  | { type: "read"; prompt: string }
  /** «repeat the last two stanzas»: the window of the live reading (`resolveStrofeWindow`). */
  | { type: "repeat"; window: StrofeWindowSpec };

export interface CommandResult {
  kind: CommandKind;
  target?: CommandTarget;
  confidence: number;
  reason: string;
}

/** What the words say, before the state of the cards is looked at. */
export interface CommandIntent {
  kind: CommandKind;
  confidence: number;
  reason: string;
  navigation?: { phrase: string; page?: NavigationTarget };
  read?: string;
  repeat?: StrofeWindowSpec;
}

export interface RecognizeOptions {
  language?: string;
  pending?: PendingCards;
  navigation?: { targets: readonly NavigationTarget[] };
  /** A destructive card was read back to the author and waits for the explicit second confirmation: only that counts, nothing else is looked at. */
  confirmation?: PendingConfirmation;
}

/** An approval or a navigation below this confidence is not carried out. */
export const COMMAND_MIN_CONFIDENCE = 0.75;
/** What a model must be sure of before an approval it read in the words is believed. */
export const MODEL_APPROVAL_MIN_CONFIDENCE = 0.85;
const MAX_ANSWER_WORDS = 6;
const MAX_NAVIGATION_WORDS = 8;

const NONE = (reason: string): CommandIntent => ({ kind: "none", confidence: 0, reason });

// ─── Normalisation ───────────────────────────────────────────────────────────────

const FILLER_PHRASES = ["per favore", "per piacere", "per cortesia", "thank you", "mille grazie", "grazie mille"];
const FILLERS = new Set(["please", "dai", "allora", "ecco", "beh", "grazie", "thanks", "thx", "then", "now", "ora", "adesso", "pure", "just", "hey", "ehi"]);

function stripFillers(normalized: string): string[] {
  let text = ` ${normalized.replace(/\bvai pure\b/g, "procedi")} `;
  for (const phrase of FILLER_PHRASES) text = text.split(` ${phrase} `).join(" ");
  return text.split(" ").filter((word) => word && !FILLERS.has(word));
}

// ─── The vocabulary ──────────────────────────────────────────────────────────────

type Category = "yes" | "apply" | "no" | "neg" | "all" | "object";

const WORDS: Record<Category, readonly string[]> = {
  yes: ["si", "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "okey", "certo", "certamente", "esatto", "perfetto", "perfect", "great", "ottimo", "volentieri", "assolutamente", "absolutely", "bene", "affermativo", "affirmative"],
  apply: [
    "applica", "applicalo", "applicala", "applicali", "applicale", "applico", "applicare", "apply", "applying",
    "approvo", "approvato", "approvata", "approva", "approvare", "approve", "approved",
    "accetto", "accettato", "accettata", "accetta", "accettare", "accept", "accepted",
    "conferma", "confermo", "confermato", "confermare", "confirm", "confirmed",
    "procedi", "procedere", "proceed", "fallo", "falla", "avanti",
  ],
  no: ["no", "nope", "nah", "rifiuto", "rifiutato", "rifiutata", "rifiuta", "rifiutare", "reject", "rejected", "scarta", "scartato", "scartata", "scarto", "scartare", "discard", "discarded", "annulla", "annullato", "annullare", "cancel", "cancelled", "canceled", "niente", "nulla"],
  neg: ["non", "dont", "not"],
  all: ["tutto", "tutta", "tutte", "tutti", "all", "everything", "every"],
  object: ["la", "le", "il", "lo", "i", "gli", "l", "un", "una", "questa", "questo", "queste", "questi", "quella", "quelle", "quello", "the", "this", "that", "these", "those", "it", "them", "io", "mi", "e", "and", "proposta", "proposte", "proposal", "proposals", "modifiche", "cambiamenti", "changes", "mille", "molto", "tanto", "you", "ci", "we", "ahead", "of"],
};

/** Phrases of more than one word, longest first. `not-` ones mean the opposite. */
const PHRASES: ReadonlyArray<readonly [string, Category]> = [
  ["non va bene", "no"], ["lascia stare", "no"], ["lascia perdere", "no"], ["never mind", "no"], ["leave it", "no"], ["do not", "neg"],
  ["va bene", "yes"], ["d accordo", "yes"], ["mi sta bene", "yes"], ["sounds good", "yes"], ["sounds great", "yes"], ["looks good", "yes"], ["that works", "yes"],
  ["go ahead", "apply"], ["do it", "apply"], ["vai avanti", "apply"],
];

const LEXICON: ReadonlyArray<readonly [string, Category]> = (Object.entries(WORDS) as Array<[Category, readonly string[]]>).flatMap(([category, words]) => words.map((word) => [word, category] as const));
const EXACT = new Map<string, Category>(LEXICON);

/** A word of the vocabulary: exact, or (for a word of five letters or more) one slip away from exactly one category. */
function categoryOf(word: string): { category: Category; fuzzy: boolean } | null {
  const exact = EXACT.get(word);
  if (exact) return { category: exact, fuzzy: false };
  if (word.length < 5) return null;
  const found = new Set<Category>();
  for (const [candidate, category] of LEXICON) if (candidate.length >= 6 && withinOneEdit(word, candidate)) found.add(category);
  return found.size === 1 ? { category: [...found][0], fuzzy: true } : null;
}

const QUALIFIER_WORDS = new Set(["ma", "pero", "but", "except", "eccetto", "tranne", "cambia", "cambiare", "modifica", "change", "invece", "instead", "however", "tuttavia", "prima", "before", "solo", "only", "senza", "without", "unless", "purche", "pero"]);
const QUALIFIER_PHRASES = ["a patto", "a condizione", "as long", "a meno"];

function hasQualifier(words: readonly string[]): boolean {
  if (words.some((word) => QUALIFIER_WORDS.has(word))) return true;
  const joined = ` ${words.join(" ")} `;
  return QUALIFIER_PHRASES.some((phrase) => joined.includes(` ${phrase} `));
}

// ─── Approve / reject ────────────────────────────────────────────────────────────

function classifyAnswer(words: readonly string[]): CommandIntent {
  if (!words.length) return NONE("empty");
  if (words.length > MAX_ANSWER_WORDS) return NONE("too-long");
  if (hasQualifier(words)) return NONE("qualifier");
  const units: Array<{ category: Category; fuzzy: boolean }> = [];
  let index = 0;
  while (index < words.length) {
    const phrase = PHRASES.find(([text]) => {
      const parts = text.split(" ");
      return parts.every((part, offset) => words[index + offset] === part);
    });
    if (phrase) {
      units.push({ category: phrase[1], fuzzy: false });
      index += phrase[0].split(" ").length;
      continue;
    }
    const found = categoryOf(words[index]);
    if (!found) return NONE("unknown-word");
    units.push(found);
    index += 1;
  }
  const fuzzy = units.some((unit) => unit.fuzzy);
  // A negation reverses the verb it stands before («non applicare», «don't apply»).
  let positive = 0;
  let negative = 0;
  let everything = false;
  let negated = false;
  let sawNegation = false;
  for (const unit of units) {
    if (unit.category === "neg") { negated = true; sawNegation = true; continue; }
    if (unit.category === "all") { everything = true; continue; }
    if (unit.category === "object") continue;
    if (unit.category === "no") negative += 1;
    else if (negated) { negative += 1; negated = false; }
    else positive += 1;
  }
  if (sawNegation && negated && positive + negative === 0) return NONE("bare-negation");
  if (positive && negative) return NONE("contradiction");
  if (!positive && !negative) return NONE("no-verdict");
  const confidence = fuzzy ? 0.8 : 0.95;
  const how = fuzzy ? "fuzzy" : "exact";
  if (negative) return { kind: "reject", confidence, reason: `reject:${how}` };
  return { kind: everything ? "approve-all" : "approve", confidence, reason: `${everything ? "approve-all" : "approve"}:${how}` };
}

// ─── Navigation ──────────────────────────────────────────────────────────────────

/** Verbs that ask for a page by themselves, and the ones («open») that are also an ordinary request unless the page is a known one. */
const STRONG_VERBS: ReadonlyArray<readonly string[]> = [["vai"], ["naviga"], ["portami"], ["andiamo"], ["go", "to"], ["navigate"], ["take", "me"], ["jump", "to"]];
const SOFT_VERBS: ReadonlyArray<readonly string[]> = [["apri"], ["aprimi"], ["open"], ["mostra"], ["mostrami"], ["show", "me"], ["show"]];

function matchVerb(words: readonly string[], verbs: ReadonlyArray<readonly string[]>): number {
  for (const verb of verbs) if (verb.every((part, index) => words[index] === part)) return verb.length;
  return 0;
}

/** True when the words begin with a verb that asks to go somewhere. */
export function startsWithNavigationVerb(transcript: string): boolean {
  const words = stripFillers(normalizeUtterance(transcript));
  return matchVerb(words, STRONG_VERBS) > 0 || matchVerb(words, SOFT_VERBS) > 0;
}

export function commandWordCount(transcript: string): number {
  return stripFillers(normalizeUtterance(transcript)).length;
}

function classifyNavigation(words: readonly string[], targets: readonly NavigationTarget[]): CommandIntent {
  const strong = matchVerb(words, STRONG_VERBS);
  const soft = strong ? 0 : matchVerb(words, SOFT_VERBS);
  const verb = strong || soft;
  if (!verb) return NONE("no-verb");
  if (words.length > MAX_NAVIGATION_WORDS) return NONE("too-long");
  if (hasQualifier(words.slice(verb))) return NONE("qualifier");
  const { match, phrase } = matchPageExact(words.slice(verb), targets);
  if (!phrase) return NONE("no-target");
  if (match) return match.fuzzy ? { kind: "navigate", confidence: 0.8, reason: "navigate:fuzzy", navigation: { phrase, page: match.page } } : { kind: "navigate", confidence: 0.95, reason: "navigate:exact", navigation: { phrase, page: match.page } };
  // «open a discussion about…» is an ordinary request: only a verb that is plainly about going somewhere says «I do not know that page».
  if (!strong || phrase.split(" ").length > 4) return NONE("unknown-target");
  return { kind: "navigate", confidence: 0.9, reason: "navigate:unknown", navigation: { phrase } };
}

// ─── Read aloud and repeat ───────────────────────────────────────────────────────

const READ_VERBS = new Set(["leggi", "leggimi", "leggilo", "leggila", "read", "play", "riproduci"]);
const CHAPTER_WORDS = new Set(["capitolo", "chapter"]);
const PARAGRAPH_WORDS = new Set(["paragrafo", "paragraph", "scena", "scene"]);
const LAST_WORDS = new Set(["ultimo", "ultima", "last", "latest"]);
const HERE_WORDS = new Set(["questo", "questa", "this", "current", "corrente", "attuale"]);
const ORDINAL_NUMBERS: Record<string, string> = { primo: "1", prima: "1", first: "1", secondo: "2", seconda: "2", second: "2", terzo: "3", terza: "3", third: "3", quarto: "4", quarta: "4", fourth: "4", quinto: "5", quinta: "5", fifth: "5" };
const MAX_READ_WORDS = 7;
const READ_NOISE = new Set(["il", "lo", "la", "l", "the", "a", "al", "del", "of", "me", "ad", "alta", "voce", "aloud", "out", "loud", "mi"]);

/** «leggi il capitolo 3», «read paragraph 2», «leggi l'ultimo capitolo», «read this chapter»: what to read, as the request the Copilot's read-aloud resolver reads. */
function classifyRead(words: readonly string[]): CommandIntent {
  if (!words.length || !READ_VERBS.has(words[0])) return NONE("no-verb");
  if (words.length > MAX_READ_WORDS) return NONE("too-long");
  const rest = words.slice(1).filter((word) => !READ_NOISE.has(word));
  const parts: string[] = [];
  let index = 0;
  let seen = 0;
  while (index < rest.length) {
    const noun = CHAPTER_WORDS.has(rest[index]) ? "chapter" : PARAGRAPH_WORDS.has(rest[index]) ? "paragraph" : null;
    const before = rest[index - 1];
    if (noun) {
      const after = rest[index + 1];
      const number = after ? ORDINAL_NUMBERS[after] ?? (NUMBER_WORDS[after] ?? after).match(/^\d+$/)?.[0] : undefined;
      if (number) { parts.push(`${noun} ${number}`); index += 2; seen += 1; continue; }
      const word = before && (LAST_WORDS.has(before) || HERE_WORDS.has(before)) ? before : after && (LAST_WORDS.has(after) || HERE_WORDS.has(after)) ? after : undefined;
      if (word) { parts.push(LAST_WORDS.has(word) ? `last ${noun}` : `this ${noun}`); index += after === word ? 2 : 1; seen += 1; continue; }
      return NONE("no-target");
    }
    if ((LAST_WORDS.has(rest[index]) || HERE_WORDS.has(rest[index]) || ORDINAL_NUMBERS[rest[index]]) && (CHAPTER_WORDS.has(rest[index + 1]) || PARAGRAPH_WORDS.has(rest[index + 1]))) {
      const target = rest[index + 1];
      const nounName = CHAPTER_WORDS.has(target) ? "chapter" : "paragraph";
      const ordinal = ORDINAL_NUMBERS[rest[index]];
      parts.push(ordinal ? `${nounName} ${ordinal}` : LAST_WORDS.has(rest[index]) ? `last ${nounName}` : `this ${nounName}`);
      index += 2;
      seen += 1;
      continue;
    }
    return NONE("unknown-word");
  }
  if (!seen) return NONE("no-target");
  // «chapter 3 paragraph 2» reads best as «paragraph 2 of chapter 3»; the resolver reads either order, in this one.
  return { kind: "read", confidence: 0.95, reason: "read:exact", read: `read ${parts.join(" ")}` };
}

const REPEAT_VERBS = new Set(["ripeti", "ripetilo", "ripetila", "ripetere", "rileggi", "rileggilo", "rileggila", "repeat", "reread", "say", "leggi", "leggilo", "leggila", "read", "riproduci", "dimmi", "dillo"]);
const REPEAT_AGAIN = new Set(["again", "ancora", "nuovo", "nuovamente"]);
const REPEAT_FILLER = new Set(["di", "it", "that", "ultima", "ultime", "ultimo", "last", "previous", "precedente", "precedenti", "strofa", "strofe", "stanza", "stanzas", "frase", "frasi", "periodo", "periodi", "riga", "righe", "line", "lines", "fa", "indietro", "ago", "back", "earlier", "prima", "il", "lo", "la", "le", "l", "the", "una", "uno", "a", "one"]);

/** «ripeti», «leggi di nuovo», «read it again», «ripeti le ultime due strofe»: the last stanzas of the live reading, said again. */
function classifyRepeat(words: readonly string[]): CommandIntent {
  if (!words.length || words.length > 8 || !REPEAT_VERBS.has(words[0])) return NONE("no-verb");
  const rest = words.slice(1);
  const verb = words[0];
  const again = rest.some((word) => REPEAT_AGAIN.has(word));
  // «leggi»/«read»/«say»/«dimmi» are about the stanzas only with «again» («leggi di nuovo»): alone they are a request to read something.
  if (/^(leggi|leggilo|leggila|read|say|riproduci|dimmi|dillo)$/.test(verb) && !again) return NONE("not-a-repeat");
  const known = (word: string) => REPEAT_AGAIN.has(word) || REPEAT_FILLER.has(word) || /^\d+$/.test(word) || NUMBER_WORDS[word] !== undefined;
  if (!rest.every(known)) return NONE("unknown-word");
  const window = parseStrofeWindow(rest.join(" ")) ?? { kind: "last" as const, count: 1 };
  return { kind: "repeat", confidence: 0.95, reason: "repeat:exact", repeat: window };
}

// ─── The second confirmation of a destructive card ───────────────────────────────

const CONFIRM_WORDS = new Set(["confermo", "conferma", "confermare", "confermato", "confirm", "confirmed"]);
const DESTRUCTIVE_VERBS: Record<DestructiveKind, readonly string[]> = {
  delete: ["elimina", "eliminalo", "eliminala", "eliminare", "cancella", "cancellalo", "cancellala", "cancellare", "rimuovi", "rimuovilo", "rimuovere", "delete", "remove", "erase"],
  switch: ["cambia", "cambiare", "passa", "passare", "switch", "change"],
  stop: ["interrompi", "interrompilo", "ferma", "fermalo", "stop", "halt"],
  remove: ["togli", "toglilo", "toglila", "togliere", "rimuovi", "rimuovilo", "rimuovila", "rimuovere", "remove", "take", "out"],
};
const CONFIRM_FILLER = new Set(["va", "i", "io", "it", "lo", "la", "il", "l", "the", "this", "that", "questo", "questa", "ramo", "branch", "file", "files", "e", "and", "yes", "si"]);
const MAX_CONFIRMATION_WORDS = 6;

/**
 * The author's words against a destructive card that was read back to them: `confirm` only for an EXPLICIT confirmation («I confirm», «confermo», «yes, delete», «sì, elimina»,
 * «yes, switch»), made of those words and nothing else; a bare «yes»/«sì» is `bare` (it does not count), a «no» is `no`, anything else `other`.
 */
export function classifyConfirmation(transcript: string, kind: DestructiveKind): "confirm" | "bare" | "no" | "other" {
  const words = stripFillers(normalizeUtterance(transcript));
  if (!words.length || words.length > MAX_CONFIRMATION_WORDS) return "other";
  const verbs = new Set(DESTRUCTIVE_VERBS[kind]);
  const yes = (word: string) => EXACT.get(word) === "yes";
  if (words.some((word) => word === "no" || word === "nope" || word === "non" || word === "dont" || word === "not" || word === "nah")) return "no";
  if (!words.every((word) => CONFIRM_WORDS.has(word) || verbs.has(word) || CONFIRM_FILLER.has(word) || yes(word))) return "other";
  if (words.some((word) => CONFIRM_WORDS.has(word))) return "confirm";
  if (words.some(yes) && words.some((word) => verbs.has(word))) return "confirm";
  return words.every((word) => yes(word) || CONFIRM_FILLER.has(word)) && words.some(yes) ? "bare" : "other";
}

// ─── The recognizer ──────────────────────────────────────────────────────────────

/** What the words ask, without looking at any card. */
export function classifyUtterance(transcript: string, targets: readonly NavigationTarget[] = []): CommandIntent {
  const normalized = normalizeUtterance(transcript);
  if (!normalized) return NONE("empty");
  const words = stripFillers(normalized);
  const navigation = classifyNavigation(words, targets);
  if (navigation.kind !== "none") return navigation;
  const repeat = classifyRepeat(words);
  if (repeat.kind !== "none") return repeat;
  const read = classifyRead(words);
  if (read.kind !== "none") return read;
  return classifyAnswer(words);
}

/** An intent against the cards that wait: an answer acts only on a card that was read to the author, and only with a confidence worth acting on. */
export function resolveIntent(intent: CommandIntent, pending: PendingCards | undefined): CommandResult {
  const { kind, confidence, reason } = intent;
  if (kind === "none") return { kind: "none", confidence, reason };
  if (kind === "navigate") {
    if (intent.navigation?.page) return confidence >= COMMAND_MIN_CONFIDENCE ? { kind, confidence, reason, target: { type: "page", id: intent.navigation.page.id, to: intent.navigation.page.to, label: intent.navigation.page.label } } : { kind: "none", confidence, reason: "low-confidence" };
    return { kind, confidence, reason, target: { type: "unknown-page", phrase: intent.navigation?.phrase ?? "" } };
  }
  if (kind === "read") return { kind, confidence, reason, target: { type: "read", prompt: intent.read ?? "" } };
  if (kind === "repeat") return { kind, confidence, reason, target: { type: "repeat", window: intent.repeat ?? { kind: "last", count: 1 } } };
  const cards = pending?.cards ?? [];
  if (!cards.length) return { kind: "none", confidence, reason: "no-pending-card" };
  if (confidence < COMMAND_MIN_CONFIDENCE) return { kind: "none", confidence, reason: "low-confidence" };
  const read = cards.filter((id) => pending!.narrated.includes(id));
  const unread = cards.filter((id) => !pending!.narrated.includes(id));
  if (kind === "reject") {
    // Throwing a proposal away that was not read yet is the model's business (the words may be about something else).
    if (!read.length) return { kind: "none", confidence, reason: "reject-not-narrated" };
    return { kind, confidence, reason, target: { type: "cards", ids: [read[read.length - 1]], unread: [] } };
  }
  if (!read.length) return { kind, confidence, reason: "not-narrated", target: { type: "cards", ids: [], unread: [unread[unread.length - 1]] } };
  return { kind, confidence, reason, target: { type: "cards", ids: kind === "approve-all" ? read : [read[read.length - 1]], unread: kind === "approve-all" ? unread : [] } };
}

export function recognizeCommand(transcript: string, options: RecognizeOptions = {}): CommandResult {
  // A destructive card waits for its second confirmation: nothing else is looked at, and only an explicit confirmation acts.
  if (options.confirmation) {
    const answer = classifyConfirmation(transcript, options.confirmation.kind);
    if (answer === "confirm") return { kind: "confirm-destructive", confidence: 0.95, reason: "confirm-destructive:explicit", target: { type: "cards", ids: [options.confirmation.id], unread: [] } };
    return { kind: "none", confidence: 0, reason: `confirmation-${answer}` };
  }
  return resolveIntent(classifyUtterance(transcript, options.navigation?.targets ?? []), options.pending);
}
