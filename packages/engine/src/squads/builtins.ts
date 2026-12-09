import { SQUAD_FAMILIES, type SquadFamily } from "./stages.js";
import type { Squad, SquadLineup } from "./types.js";

/**
 * The built-in squads (docs-internal/autopilot-squads-spec.md §3.4): per family three, the same names as the old run presets — Complete, Light, Minimal. `readers: auto`
 * makes them valid on any book. Every one passes at 9: the readers' average 9 and the Director's score 9 (Light and Minimal differ from Complete by who takes part
 * and by the rounds, never by the threshold); Minimal has no readers and no auditors, so only the Director's score decides.
 */

export const SQUAD_LEVELS = ["complete", "light", "minimal"] as const;
export type SquadLevel = (typeof SQUAD_LEVELS)[number];

/** The threshold of every built-in squad: the readers' average and the Director's score. */
export const BUILTIN_PASS_SCORE = 9;

export function builtinSquadId(family: SquadFamily, level: SquadLevel): string {
  return `builtin-${family}-${level}`;
}

export function isBuiltinSquadId(id: unknown): id is string {
  return typeof id === "string" && SQUAD_FAMILIES.some((family) => SQUAD_LEVELS.some((level) => builtinSquadId(family, level) === id));
}

const LIGHT_READERS = ["standard-general", "standard-plot"] as const;

const base = (): SquadLineup => ({
  director: "director:main",
  brainstormer: null,
  ghostwriter: null,
  provocateurs: [],
  guardians: [],
  guardianDialogue: false,
  readers: { mode: "auto", count: 0 },
  auditors: [],
  researcher: false,
  round: { count: 1, mode: "up-to", readerRounds: 1, target: { director: BUILTIN_PASS_SCORE } },
  limits: {},
});

const gate = (minVotes: number) => ({ average: BUILTIN_PASS_SCORE, minVotes });

function lineups(family: SquadFamily, level: SquadLevel): { create: SquadLineup; validate: SquadLineup } {
  const designs = family === "design";
  if (level === "complete") {
    return {
      create: {
        ...base(),
        brainstormer: "brainstormer:main",
        provocateurs: ["devils-advocate", "cliche-hunter"],
        guardians: ["authors-advocate", "weaver"],
        readers: { mode: "auto", count: 3 },
        autoAuditors: 4,
        round: { count: 2, mode: "up-to", readerRounds: 1, target: { director: BUILTIN_PASS_SCORE, readers: gate(3) } },
      },
      validate: {
        ...base(),
        // The validation fixes only what the readers' gate finds: the Brainstormer in a design, the Ghostwriter (the book's) in Scripts and prose.
        brainstormer: designs ? "brainstormer:main" : null,
        guardians: ["authors-advocate", "weaver"],
        readers: { mode: "auto", count: 3 },
        autoAuditors: 4,
        round: { count: 2, mode: "up-to", readerRounds: 2, target: { director: BUILTIN_PASS_SCORE, readers: gate(3) } },
        decider: "director",
        onShortfall: "stop",
      },
    };
  }
  if (level === "light") {
    const readers = { mode: "chosen", personas: [...LIGHT_READERS] } as const;
    return {
      create: { ...base(), readers: { ...readers, personas: [...readers.personas] }, round: { count: 2, mode: "up-to", readerRounds: 1, target: { director: BUILTIN_PASS_SCORE, readers: gate(2) } } },
      validate: { ...base(), readers: { ...readers, personas: [...readers.personas] }, round: { count: 1, mode: "exact", readerRounds: 1, target: { director: BUILTIN_PASS_SCORE, readers: gate(2) } }, decider: "director", onShortfall: "stop" },
    };
  }
  return {
    create: { ...base(), round: { count: 1, mode: "up-to", readerRounds: 0, target: { director: BUILTIN_PASS_SCORE } } },
    validate: { ...base(), round: { count: 1, mode: "exact", readerRounds: 0, target: { director: BUILTIN_PASS_SCORE } }, decider: "director", onShortfall: "stop" },
  };
}

const FAMILY_WORD = {
  en: { design: "design", scripting: "Scripts", writing: "writing" },
  it: { design: "progetto", scripting: "Script", writing: "scrittura" },
} as const;

const MAKER = {
  en: { design: "the Brainstormer", scripting: "the Ghostwriter", writing: "the Ghostwriter" },
  it: { design: "il Brainstormer", scripting: "il Ghostwriter", writing: "il Ghostwriter" },
} as const;

type Texts = { name: string; description: string };
function textsOf(family: SquadFamily, level: SquadLevel, lang: "en" | "it"): Texts {
  const word = FAMILY_WORD[lang][family];
  const maker = MAKER[lang][family];
  if (lang === "en") {
    if (level === "complete") return { name: "Complete", description: `The whole room for the ${word}: the Brainstormer, Provocateurs, Guardians, three readers and the book's auditors, then the Director. Passes at 9 (readers' average) and 9 (Director).` };
    if (level === "light") return { name: "Light", description: `${maker[0].toUpperCase()}${maker.slice(1)} makes the ${word}; two readers (a general one and a plot one) vote and the Director decides. No Provocateurs, Guardians or auditors. Passes at 9 and 9.` };
    return { name: "Minimal", description: `Only ${maker} and the Director: no readers and no auditors. One round; the Director's score of 9 alone decides.` };
  }
  if (level === "complete") return { name: "Completa", description: `Tutta la stanza per ${word === "scrittura" ? "la scrittura" : word === "progetto" ? "il progetto" : "gli Script"}: il Brainstormer, i Provocatori, i Guardiani, tre lettori e i revisori del libro, poi il Direttore. Passa a 9 (media dei lettori) e 9 (Direttore).` };
  if (level === "light") return { name: "Leggera", description: `${maker[0].toUpperCase()}${maker.slice(1)} fa ${word === "scrittura" ? "la scrittura" : word === "progetto" ? "il progetto" : "gli Script"}; due lettori (uno generalista e uno di trama) votano e decide il Direttore. Niente Provocatori, Guardiani o revisori. Passa a 9 e 9.` };
  return { name: "Minima", description: `Solo ${maker} e il Direttore: nessun lettore e nessun revisore. Un giro; decide da solo il voto del Direttore, 9.` };
}

/** The nine built-in squads, in the language asked (`it…` Italian, anything else English): Complete, Light and Minimal for design, scripting and writing. */
export function builtinSquads(language?: string): Squad[] {
  const lang = language?.toLowerCase().startsWith("it") ? "it" : "en";
  return SQUAD_FAMILIES.flatMap((family) => SQUAD_LEVELS.map((level): Squad => {
    const texts = textsOf(family, level, lang);
    return { version: 1, id: builtinSquadId(family, level), name: texts.name, description: texts.description, family, ...lineups(family, level), builtin: true };
  }));
}

export function builtinSquad(id: string, language?: string): Squad | null {
  return builtinSquads(language).find((squad) => squad.id === id) ?? null;
}

/** The built-in Complete squad of a family: the default when the book names none. */
export function defaultSquadId(family: SquadFamily): string {
  return builtinSquadId(family, "complete");
}
