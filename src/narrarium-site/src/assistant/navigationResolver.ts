/**
 * The ONE resolver of «where to» for the app's pages and the chapters of a book, in both languages: the voice commands (`voice/commands.ts`: «go to chapter 3», the phrase after a
 * verb) and the Copilot's `navigate-app` tool (`planner.ts`: a whole request that names a page) read the same table (`voice/navigationTargets.ts`) through the same matcher.
 * Pure: words in, the page (or nothing) out.
 */

/** A page the author can ask to open: `aliases` are the ways to say it, in either language. */
export interface NavigationTarget {
  id: string;
  to: string;
  label: string;
  aliases: readonly string[];
}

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

/** Damerau–Levenshtein limited to one edit: a letter more, one less, one changed, or two swapped. */
export function withinOneEdit(left: string, right: string): boolean {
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

export const NUMBER_WORDS: Record<string, string> = {
  uno: "1", una: "1", one: "1", due: "2", two: "2", tre: "3", three: "3", quattro: "4", four: "4", cinque: "5", five: "5", sei: "6", six: "6", sette: "7", seven: "7", otto: "8", eight: "8",
  nove: "9", nine: "9", dieci: "10", ten: "10", undici: "11", eleven: "11", dodici: "12", twelve: "12", tredici: "13", thirteen: "13", quattordici: "14", fourteen: "14", quindici: "15", fifteen: "15",
  sedici: "16", sixteen: "16", diciassette: "17", seventeen: "17", diciotto: "18", eighteen: "18", diciannove: "19", nineteen: "19", venti: "20", twenty: "20",
};
const PAGE_NOISE = new Set(["a", "al", "alla", "allo", "ai", "agli", "alle", "all", "in", "su", "sul", "sulla", "sullo", "verso", "il", "lo", "la", "le", "i", "gli", "l", "un", "una", "the", "to", "my", "mio", "mia", "pagina", "page", "sezione", "section", "schermata", "screen", "tab", "scheda", "vista", "view", "me"]);
/** Inside a whole request the verb and the little words around the place are noise too. */
const REQUEST_NOISE = new Set([...PAGE_NOISE, "of", "del", "della", "dello", "dei", "delle", "di", "for", "per", "open", "apri", "show", "mostra", "mostrami", "aprimi", "go", "vai", "please", "favore"]);

/** The words of a phrase that name a place: the articles, prepositions and «page» dropped, number words as digits. */
export function pageWords(words: readonly string[]): string[] {
  return words.filter((word) => !PAGE_NOISE.has(word)).map((word) => NUMBER_WORDS[word] ?? word);
}

const aliasWords = (alias: string, noise: ReadonlySet<string> = PAGE_NOISE): string[] => normalizeUtterance(alias).split(" ").filter((word) => !noise.has(word)).map((word) => NUMBER_WORDS[word] ?? word);

export interface PageMatch {
  page: NavigationTarget;
  fuzzy: boolean;
}

/** The page a phrase (what came after the verb) names, exactly or one slip away from exactly one page; `null` when it names none. */
export function matchPageExact(words: readonly string[], targets: readonly NavigationTarget[]): { match: PageMatch | null; phrase: string } {
  const phrase = pageWords(words).join(" ");
  let fuzzy: NavigationTarget | undefined;
  let fuzzyCount = 0;
  for (const target of targets) {
    for (const alias of target.aliases) {
      const wanted = aliasWords(alias).join(" ");
      if (!wanted) continue;
      if (wanted === phrase) return { match: { page: target, fuzzy: false }, phrase };
      if (wanted.length >= 6 && !/\d/.test(wanted) && withinOneEdit(phrase, wanted) && fuzzy?.id !== target.id) {
        fuzzy = target;
        fuzzyCount += 1;
      }
    }
  }
  return { match: fuzzy && fuzzyCount === 1 ? { page: fuzzy, fuzzy: true } : null, phrase };
}

/** The page a whole request names (the longest alias that stands in it as whole words wins: «book settings» before «settings»); `skip` leaves some pages out. */
export function matchPageContained(text: string, targets: readonly NavigationTarget[], skip: (target: NavigationTarget) => boolean = () => false): NavigationTarget | null {
  const words = normalizeUtterance(text).split(" ").filter((word) => !REQUEST_NOISE.has(word)).map((word) => NUMBER_WORDS[word] ?? word);
  let best: { target: NavigationTarget; size: number; length: number } | null = null;
  for (const target of targets) {
    if (skip(target)) continue;
    for (const alias of target.aliases) {
      const wanted = aliasWords(alias, REQUEST_NOISE);
      if (!wanted.length) continue;
      const at = words.findIndex((_, index) => wanted.every((word, offset) => words[index + offset] === word));
      if (at < 0) continue;
      const length = wanted.join(" ").length;
      if (!best || wanted.length > best.size || (wanted.length === best.size && length > best.length)) best = { target, size: wanted.length, length };
    }
  }
  return best?.target ?? null;
}
