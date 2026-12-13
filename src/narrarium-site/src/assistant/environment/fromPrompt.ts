import type { LoadedWriterContext } from "@/assistant/context";
import type { EnvironmentToolId } from "@/assistant/environment/ids";

/**
 * The arguments of a tool of the environments read from the author's own words, for a model that cannot call tools (the keyword rules chose the tool):
 * the chapters a request names («chapters 3, 8 and 11», «capitoli 3-5»), the environment it speaks of (the Synopsis, the Scripts, the prose — else the
 * one of the page the author is on), the text of an instruction, the preset of a run. A request that names no chapter works on the chapter of the page.
 */

const NUMBER_LIST = /(?:capitol[oi]|chapters?|cap\.)\s+((?:\d+\s*(?:[-–]\s*\d+)?\s*(?:,|\be\b|\band\b|\bed\b)?\s*)+)/gi;

/** The chapters a request names, by number (ranges included), in order and once each. */
export function chaptersInPrompt(prompt: string): number[] {
  const found: number[] = [];
  for (const match of prompt.matchAll(NUMBER_LIST)) {
    for (const part of match[1].matchAll(/(\d+)\s*(?:[-–]\s*(\d+))?/g)) {
      const from = Number(part[1]);
      const to = part[2] ? Number(part[2]) : from;
      for (let number = from; number <= Math.min(to, from + 200); number += 1) if (number > 0 && !found.includes(number)) found.push(number);
    }
  }
  return found;
}

/** The chapter of the page the author is on (a chapter, one of its scenes, the Scripts of a chapter, a chapter only planned in the Synopsis). */
export function routeChapter(context: Pick<LoadedWriterContext, "chapter" | "route">): number | undefined {
  if (context.route.kind === "book-scripting" && context.route.chapterNumber) return context.route.chapterNumber;
  const slug = context.chapter?.slug ?? ("chapterId" in context.route ? context.route.chapterId : undefined);
  const number = slug ? Number(/^(\d+)/.exec(slug)?.[1]) : Number.NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** The environment a request speaks of, else the one of the page. */
export function levelInPrompt(prompt: string, context: Pick<LoadedWriterContext, "route">): "design" | "scripting" | "writing" {
  if (/\b(sinossi|synopsis|progettazione|design|scaletta|outline)\b/i.test(prompt)) return "design";
  if (/\b(script|scripts|scripting|regia)\b/i.test(prompt)) return "scripting";
  if (/\b(prosa|prose|testo|text|scrittura|writing|consolidato|manoscritto)\b/i.test(prompt)) return "writing";
  const kind = context.route.kind;
  if (kind === "book-outline" || kind === "book") return "design";
  if (kind === "book-scripting") return "scripting";
  if (kind === "book-writing" || kind === "chapter" || kind === "paragraph" || kind === "chapter-workspace" || kind === "paragraph-workspace") return "writing";
  return "design";
}

/** The text after the first colon, or between quotes: what the author wants said (an instruction, a prompt). */
export function quotedText(prompt: string): string | undefined {
  const quoted = /[«"“]([^»"”]{2,2000})[»"”]/.exec(prompt)?.[1]?.trim();
  if (quoted) return quoted;
  const colon = prompt.indexOf(":");
  const after = colon >= 0 ? prompt.slice(colon + 1).trim() : "";
  return after.length >= 2 ? after : undefined;
}

function instructionArgs(prompt: string, chapters: number[]): Record<string, unknown> {
  const id = /\bin-\d{3,6}\b/.exec(prompt)?.[0];
  const disable = /\b(disattiva|disable|spegni|turn off)\b/i.test(prompt);
  const enable = !disable && /\b(riattiva|attiva|enable|turn on)\b/i.test(prompt);
  const scope = /\b(bozz[ae]|draft)\b/i.test(prompt) ? "draft"
    : /\b(prosa|prose)\b/i.test(prompt) ? "prose"
      : /\bscript\b/i.test(prompt) ? "script"
        : /\b(scena|scene)\b/i.test(prompt) && !chapters.length ? "scene"
          : /\b(sinossi|synopsis)\b/i.test(prompt) && !chapters.length ? "synopsis"
            : chapters.length ? "chapter" : "book";
  const text = id && (disable || enable) ? undefined : quotedText(prompt);
  return {
    ...(id ? { id } : { scope }),
    ...(chapters.length ? { chapter: chapters[0] } : {}),
    ...(text ? { text } : {}),
    ...(disable ? { status: "disabled" } : enable ? { status: "active" } : {}),
  };
}

function runArgs(prompt: string, chapters: number[], level: "design" | "scripting" | "writing"): Record<string, unknown> {
  const preset = /\bbrainstorm/i.test(prompt) ? "brainstorm"
    : /\b(revisione del libro|book review|rivedi il libro|review the book)\b/i.test(prompt) ? "book-review"
      : /\b(scenes?)\b/i.test(prompt) && level === "design" ? "scene-design"
        : level === "writing" ? (chapters.length ? "chapter-writing" : "book-review")
          : chapters.length ? "chapter-design" : "synopsis";
  const mode = /\b(rifinisci|affina|refine)\b/i.test(prompt) ? "refine"
    : /\b(riscrivi|rewrite)\b/i.test(prompt) ? "rewrite"
      : /\b(completa|complete)\b/i.test(prompt) ? "complete"
        : /\b(valuta|evaluate|giudica)\b/i.test(prompt) ? "evaluate"
          : /\b(rivedi|review)\b/i.test(prompt) ? "review" : undefined;
  const rounds = Number(/(\d+)\s*(?:giri|round|rounds)\b/i.exec(prompt)?.[1]);
  return {
    preset,
    ...(chapters.length ? { chapters } : {}),
    ...(mode ? { mode } : {}),
    ...(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10 ? { rounds } : {}),
    ...(/\b(esattamente|exactly)\b/i.test(prompt) ? { exact: true } : {}),
    objective: prompt.slice(0, 4000),
  };
}

/** The arguments of a tool for a request in words, or what is missing to make them. */
export function environmentArgsFromPrompt(id: EnvironmentToolId, prompt: string, context: Pick<LoadedWriterContext, "chapter" | "route">): Record<string, unknown> {
  const named = chaptersInPrompt(prompt);
  const here = routeChapter(context);
  const chapters = named.length ? named : here !== undefined ? [here] : [];
  const level = levelInPrompt(prompt, context);
  const book = /\b(descrizione del libro|description of the book|book'?s description|idea del libro)\b/i.test(prompt);
  switch (id) {
    case "unit-status":
      return { level, ...(named.length ? { chapters: named } : {}) };
    case "consolidate-units":
    case "reopen-units":
      return { level, ...(chapters.length ? { chapters } : {}), ...(book && level === "design" ? { book: true } : {}) };
    case "set-instruction":
      return instructionArgs(prompt, chapters);
    case "start-editorial-run":
      return runArgs(prompt, chapters, level);
    case "generate-prose-proposal": {
      const source = /\b(dallo script|from the script|da(l)? script)\b/i.test(prompt) ? "script" : /\b(dalla bozza|from the draft|from my draft|dalla mia bozza)\b/i.test(prompt) ? "draft" : "final";
      const target = source === "script" && /\b(una bozza|a draft|come bozza|as a draft)\b/i.test(prompt) ? "draft" : "final";
      return { ...(chapters.length ? { chapter: chapters[0] } : {}), source, target, prompt: prompt.slice(0, 4000) };
    }
    case "generate-script-proposal":
      return { ...(chapters.length ? { chapter: chapters[0] } : {}), prompt: prompt.slice(0, 4000) };
    case "query-network":
    case "query-memory": {
      const query = id === "query-memory" ? quotedText(prompt) : undefined;
      return { ...(named.length ? { chapter: named[0] } : here !== undefined ? { chapter: here } : {}), ...(query ? { query } : {}) };
    }
    case "control-run": {
      const run = /\brun-[0-9a-z][0-9a-z-]{3,80}\b/i.exec(prompt)?.[0];
      const action = /\b(riprendi|riprendere|resume)\b/i.test(prompt) ? "resume" : /\b(continua|continuare|continue|carry on)\b/i.test(prompt) ? "continue" : /\b(annulla|annullare|cancel|ferma|fermare|stop|abort|interrompi)\b/i.test(prompt) ? "cancel" : undefined;
      return { ...(run ? { run } : {}), ...(action ? { action } : {}) };
    }
    case "restore-design-version": {
      const version = /\b\d{4}-\d{2}-\d{2}T[\d:.-]+Z?\b/.exec(prompt)?.[0];
      return version ? { version } : {};
    }
    case "propose-memory-change": {
      const changeSet = /\bcs-[0-9a-z][0-9a-z._-]{2,80}\b/i.exec(prompt)?.[0];
      const id = /\b(?:idea|i)-[0-9a-z][0-9a-z-]{2,60}\b/i.exec(prompt)?.[0];
      if (changeSet) return { action: "undo-change-set", changeSet };
      return id ? { action: /\b(promuovi|promuovere|promote)\b/i.test(prompt) ? "promote" : "forget", ids: [id] } : {};
    }
    default: {
      const proposal = /\b(?:cand|run)-[0-9a-z][0-9a-z-]{5,60}\b|\b[0-9a-f]{8,}(?:-[0-9a-f]{4,}){0,4}\b/i.exec(prompt)?.[0];
      const kind = level === "design" ? "synopsis" : level === "scripting" ? "script" : "prose";
      return { kind, ...(proposal ? { proposal } : {}), ...(chapters.length ? { chapter: chapters[0] } : {}), ...(id === "decide-proposal" ? { decision: /\b(usa|use|adotta|adopt)\b/i.test(prompt) ? "use" : "keep" } : {}), ...(id === "merge-versions" || id === "regenerate-with-prompt" ? { prompt: (quotedText(prompt) ?? prompt).slice(0, 4000) } : {}) };
    }
  }
}
