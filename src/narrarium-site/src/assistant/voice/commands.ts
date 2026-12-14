/**
 * The spoken commands the Copilot understands without any model: «yes, apply», «no», «apply all», «go to chapter 3». Pure: a transcript, the cards that wait for an answer and
 * the pages that can be opened go in, a decision comes out. The rules are deliberately strict: the utterance must be SHORT and made only of words of the vocabulary (a
 * «sì ma cambia il titolo» is a request for the model, not an approval), and an approval acts only on a card the author was READ (`narrated`).
 */

export type CommandKind = "approve" | "reject" | "approve-all" | "navigate" | "none";

/** A page the author can ask to open: `aliases` are the ways to say it, in either language. */
export interface NavigationTarget {
  id: string;
  to: string;
  label: string;
  aliases: readonly string[];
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
  | { type: "unknown-page"; phrase: string };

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
}

export interface RecognizeOptions {
  language?: string;
  pending?: PendingCards;
  navigation?: { targets: readonly NavigationTarget[] };
}

/** An approval or a navigation below this confidence is not carried out. */
export const COMMAND_MIN_CONFIDENCE = 0.75;
/** What a model must be sure of before an approval it read in the words is believed. */
export const MODEL_APPROVAL_MIN_CONFIDENCE = 0.85;
const MAX_ANSWER_WORDS = 6;
const MAX_NAVIGATION_WORDS = 8;

const NONE = (reason: string): CommandIntent => ({ kind: "none", confidence: 0, reason });

// ─── Normalisation ───────────────────────────────────────────────────────────────

export function normalizeUtterance(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`´]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\bdon t\b/g, "dont")
    .replace(/\s+/g, " ")
    .trim();
}

const FILLER_PHRASES = ["per favore", "per piacere", "per cortesia", "thank you", "mille grazie", "grazie mille"];
const FILLERS = new Set(["please", "dai", "allora", "ecco", "beh", "grazie", "thanks", "thx", "then", "now", "ora", "adesso", "pure", "just", "hey", "ehi"]);

function stripFillers(normalized: string): string[] {
  let text = ` ${normalized.replace(/\bvai pure\b/g, "procedi")} `;
  for (const phrase of FILLER_PHRASES) text = text.split(` ${phrase} `).join(" ");
  return text.split(" ").filter((word) => word && !FILLERS.has(word));
}

/** Damerau–Levenshtein limited to one edit: a letter more, one less, one changed, or two swapped. */
function withinOneEdit(left: string, right: string): boolean {
  if (left === right) return true;
  const gap = left.length - right.length;
  if (Math.abs(gap) > 1) return false;
  if (gap === 0) {
    let first = -1;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] === right[index]) continue;
      if (first < 0) first = index;
      else return index === first + 1 && left[first] === right[index] && left[index] === right[first] && left.slice(index + 1) === right.slice(index + 1);
    }
    return true;
  }
  const [long, short] = gap > 0 ? [left, right] : [right, left];
  let index = 0;
  while (index < short.length && long[index] === short[index]) index += 1;
  return long.slice(index + 1) === short.slice(index);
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

const NUMBER_WORDS: Record<string, string> = {
  uno: "1", una: "1", one: "1", due: "2", two: "2", tre: "3", three: "3", quattro: "4", four: "4", cinque: "5", five: "5", sei: "6", six: "6", sette: "7", seven: "7", otto: "8", eight: "8",
  nove: "9", nine: "9", dieci: "10", ten: "10", undici: "11", eleven: "11", dodici: "12", twelve: "12", tredici: "13", thirteen: "13", quattordici: "14", fourteen: "14", quindici: "15", fifteen: "15",
  sedici: "16", sixteen: "16", diciassette: "17", seventeen: "17", diciotto: "18", eighteen: "18", diciannove: "19", nineteen: "19", venti: "20", twenty: "20",
};
const PAGE_NOISE = new Set(["a", "al", "alla", "allo", "ai", "agli", "alle", "all", "in", "su", "sul", "sulla", "sullo", "verso", "il", "lo", "la", "le", "i", "gli", "l", "un", "una", "the", "to", "my", "mio", "mia", "pagina", "page", "sezione", "section", "schermata", "screen", "tab", "scheda", "vista", "view", "me"]);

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

function pageWords(words: readonly string[]): string[] {
  return words.filter((word) => !PAGE_NOISE.has(word)).map((word) => NUMBER_WORDS[word] ?? word);
}

function classifyNavigation(words: readonly string[], targets: readonly NavigationTarget[]): CommandIntent {
  const strong = matchVerb(words, STRONG_VERBS);
  const soft = strong ? 0 : matchVerb(words, SOFT_VERBS);
  const verb = strong || soft;
  if (!verb) return NONE("no-verb");
  if (words.length > MAX_NAVIGATION_WORDS) return NONE("too-long");
  if (hasQualifier(words.slice(verb))) return NONE("qualifier");
  const phrase = pageWords(words.slice(verb)).join(" ");
  if (!phrase) return NONE("no-target");
  let fuzzy: NavigationTarget | undefined;
  let fuzzyCount = 0;
  for (const target of targets) {
    for (const alias of target.aliases) {
      const wanted = pageWords(normalizeUtterance(alias).split(" ")).join(" ");
      if (!wanted) continue;
      if (wanted === phrase) return { kind: "navigate", confidence: 0.95, reason: "navigate:exact", navigation: { phrase, page: target } };
      if (wanted.length >= 6 && !/\d/.test(wanted) && withinOneEdit(phrase, wanted) && fuzzy?.id !== target.id) {
        fuzzy = target;
        fuzzyCount += 1;
      }
    }
  }
  if (fuzzy && fuzzyCount === 1) return { kind: "navigate", confidence: 0.8, reason: "navigate:fuzzy", navigation: { phrase, page: fuzzy } };
  // «open a discussion about…» is an ordinary request: only a verb that is plainly about going somewhere says «I do not know that page».
  if (!strong || phrase.split(" ").length > 4) return NONE("unknown-target");
  return { kind: "navigate", confidence: 0.9, reason: "navigate:unknown", navigation: { phrase } };
}

// ─── The recognizer ──────────────────────────────────────────────────────────────

/** What the words ask, without looking at any card. */
export function classifyUtterance(transcript: string, targets: readonly NavigationTarget[] = []): CommandIntent {
  const normalized = normalizeUtterance(transcript);
  if (!normalized) return NONE("empty");
  const words = stripFillers(normalized);
  const navigation = classifyNavigation(words, targets);
  if (navigation.kind !== "none") return navigation;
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
  return resolveIntent(classifyUtterance(transcript, options.navigation?.targets ?? []), options.pending);
}
