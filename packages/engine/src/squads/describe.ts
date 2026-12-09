import { PILOT_CAPABILITIES } from "../autopilot/pilot-types.js";
import { resolveEditorialConfig } from "../editorial/config.js";
import { estimateEditorialCalls, estimateEditorialCost, type EditorialCostEstimateInput } from "../editorial/estimate.js";
import type { EditorialPresetId } from "../editorial/types.js";
import { SQUAD_FAMILY_PRESETS, lineupToEditorialRequest, placeholderEditorialScope, type ResolvedLineup } from "./resolve.js";
import { splitStage, type SquadFamily } from "./stages.js";
import type { SquadRoster } from "./types.js";

/**
 * The round in plain words (docs-internal/autopilot-squads-spec.md §3.6): one source for the confirmation step — the explainer card, the Copilot, the MCP and the screen
 * readers. The sentences are fixed templates in English and Italian filled with the real names of the roster; the estimate is the engine's own
 * (`estimateEditorialCalls` + `estimateEditorialCost` on the request the lineup resolves to) and says «not priced» where a price is not known.
 */

export interface RoundEstimateInput {
  /** The model each task of the run is routed to (`EditorialCostEstimateInput.models`): without it the money is not estimated. */
  models?: EditorialCostEstimateInput["models"];
  contextChars?: number;
  versionChars?: number;
  memoryChars?: number;
  tierChars?: EditorialCostEstimateInput["tierChars"];
  currency?: string;
  /** The windows of a long Synopsis each auditor reads (`synopsisAuditWindowCount`). */
  auditWindows?: number;
  /** Seconds one call takes, to say the minutes; without it the minutes are not estimated. */
  secondsPerCall?: number;
  /** Scenes of a chapter, for the writing family (one Ghostwriter call a scene). Default 6. */
  scenesPerUnit?: number;
  /** Overrides `PILOT_CAPABILITIES` (tests, and a host that knows better). */
  capabilities?: { writingCreateRoom: boolean };
}

export interface RoundDescription {
  /** «Scripts · create», «Design · validate». */
  title: string;
  lines: Array<{ role: "makes" | "discusses" | "votes" | "checks" | "decides" | "target" | "rounds" | "shortfall" | "then"; text: string }>;
  /** «Anna is switched off in this book: skipped.» */
  warnings: string[];
  estimate: { calls: { min: number; max: number }; cost: { min: number; max: number; currency: string } | null; minutes: { min: number; max: number } | null; units: number };
  /** The lines (and the estimate) as one paragraph, for the Copilot, the MCP and screen readers. */
  text: string;
}

type Lang = "en" | "it";

const FAMILY_NAME: Record<Lang, Record<SquadFamily, string>> = {
  en: { design: "Design", scripting: "Scripts", writing: "Writing" },
  it: { design: "Progetto", scripting: "Script", writing: "Scrittura" },
};
const KIND_NAME: Record<Lang, { create: string; validate: string }> = { en: { create: "create", validate: "validate" }, it: { create: "crea", validate: "valida" } };

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);
const tenth = (value: number) => String(Math.round(value * 10) / 10);

function listOf(items: readonly string[], lang: Lang, limit = 3): string {
  const and = lang === "it" ? "e" : "and";
  if (items.length <= 1) return items[0] ?? "";
  if (items.length <= limit) return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
  const more = items.length - limit;
  return `${items.slice(0, limit).join(", ")} ${and} ${more} ${lang === "it" ? plural(more, "altro", "altri") : "more"}`;
}

const FAMILY_PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher):/;
const sameId = (left: string, right: string) => left === right || left.replace(FAMILY_PREFIX, "") === right.replace(FAMILY_PREFIX, "");

function describedPreset(stage: ResolvedLineup["stage"]): EditorialPresetId {
  const { family, kind } = splitStage(stage);
  return SQUAD_FAMILY_PRESETS[family][kind][0]!;
}

function estimateOf(resolved: ResolvedLineup, family: SquadFamily, units: number, language: string, input: RoundEstimateInput): RoundDescription["estimate"] {
  const { kind } = splitStage(resolved.stage);
  const preset = describedPreset(resolved.stage);
  // The validation of a design is one book-wide run, not one a chapter.
  const runs = family === "design" && kind === "validate" ? (units > 0 ? 1 : 0) : units;
  const empty = { calls: { min: 0, max: 0 }, cost: null, minutes: null, units };
  if (runs <= 0) return empty;
  const request = lineupToEditorialRequest(resolved, { preset, scope: placeholderEditorialScope(preset), language });
  const { config } = resolveEditorialConfig({ request, runId: "run-describe01", now: "2026-01-01T00:00:00.000Z", createdBy: "author" });
  const room = input.capabilities?.writingCreateRoom ?? PILOT_CAPABILITIES.writingCreateRoom;
  const scenes = Math.max(1, Math.floor(input.scenesPerUnit ?? 6));
  let calls: { min: number; max: number };
  let cost: RoundDescription["estimate"]["cost"] = null;
  if (resolved.stage === "writing-create" && !room) {
    // The Ghostwriter alone, one call a scene: the room is not called here.
    calls = { min: scenes * runs, max: scenes * runs * (1 + config.limits.maxRetries) };
  } else {
    const base = estimateEditorialCalls(config, { ...(input.auditWindows !== undefined ? { auditWindows: input.auditWindows } : {}) });
    // With the segmented materialize the first version is one call a scene instead of one.
    const extra = resolved.stage === "writing-create" ? scenes - 1 : 0;
    calls = { min: (base.min + extra) * runs, max: (base.max + extra * (1 + config.limits.maxRetries)) * runs };
    if (input.models) {
      const priced = estimateEditorialCost(config, { models: input.models, ...(input.contextChars !== undefined ? { contextChars: input.contextChars } : {}), ...(input.versionChars !== undefined ? { versionChars: input.versionChars } : {}), ...(input.memoryChars !== undefined ? { memoryChars: input.memoryChars } : {}), ...(input.tierChars ? { tierChars: input.tierChars } : {}), ...(input.currency ? { currency: input.currency } : {}), ...(input.auditWindows !== undefined ? { auditWindows: input.auditWindows } : {}) });
      if (priced.cost) cost = { min: priced.cost.min * runs, max: priced.cost.max * runs, currency: priced.cost.currency ?? input.currency ?? "" };
    }
  }
  const minutes = input.secondsPerCall ? { min: Math.ceil((calls.min * input.secondsPerCall) / 60), max: Math.ceil((calls.max * input.secondsPerCall) / 60) } : null;
  return { calls, cost, minutes, units };
}

/** The round of a stage in plain words, for the lineup as resolved against the roster. */
export function describeRound(resolved: ResolvedLineup, roster: SquadRoster, input: { family: SquadFamily; units: number; language: string; estimate?: RoundEstimateInput }): RoundDescription {
  const lang: Lang = input.language.toLowerCase().startsWith("it") ? "it" : "en";
  const it = lang === "it";
  const { family, kind } = splitStage(resolved.stage);
  const { lineup } = resolved;
  const estimateInput = input.estimate ?? {};
  const room = estimateInput.capabilities?.writingCreateRoom ?? PILOT_CAPABILITIES.writingCreateRoom;
  const alone = resolved.stage === "writing-create" && !room;
  const validating = kind === "validate";
  const personas = lineup.readers.mode === "chosen" ? lineup.readers.personas : [];
  const nameIn = <T extends { name: string }>(list: readonly T[], match: (entry: T) => string, id: string) => list.find((entry) => sameId(match(entry), id))?.name ?? id.replace(FAMILY_PREFIX, "");
  const readerNames = personas.map((slug) => nameIn(roster.readers, (entry) => entry.slug, slug));
  const provocateurNames = lineup.provocateurs.map((id) => nameIn(roster.provocateurs, (entry) => entry.id, id));
  const guardianNames = lineup.guardians.map((id) => nameIn(roster.guardians, (entry) => entry.id, id));
  const auditorNames = lineup.auditors.map((id) => nameIn(roster.auditors, (entry) => entry.id, id));
  const director = roster.director?.name ?? (it ? "il Direttore" : "the Director");
  const directorLead = roster.director?.name ?? (it ? "Il Direttore" : "The Director");
  const brainstormer = lineup.brainstormer ? nameIn(roster.brainstormers, (entry) => entry.id, lineup.brainstormer) : it ? "il Brainstormer" : "the Brainstormer";
  const bookWriter = roster.ghostwriters.find((entry) => entry.selected === "book")?.name;
  const writer = lineup.ghostwriter ? nameIn(roster.ghostwriters, (entry) => entry.slug, lineup.ghostwriter) : bookWriter ?? (it ? "il Ghostwriter" : "the Ghostwriter");
  const maker = family === "design" ? brainstormer : writer;
  const makerRole = family === "design" ? "Brainstormer" : "Ghostwriter";
  const lines: RoundDescription["lines"] = [];
  const warnings: string[] = [];
  const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

  // ─ who makes the version
  if (alone) {
    lines.push({ role: "makes", text: it ? `${cap(writer)} (Ghostwriter) scrive ogni capitolo da solo, scena per scena, a partire dagli Script.` : `${cap(writer)} (Ghostwriter) writes each chapter alone, scene by scene, from the Scripts.` });
    warnings.push(it ? "In questa versione i capitoli sono scritti per la prima volta dal solo Ghostwriter; la stanza li rivede nella validazione." : "In this version the chapters are first written by the Ghostwriter alone; the room reviews them in the validation.");
    lines.push({ role: "then", text: it ? "Il risultato è una proposta: dove non c'era nulla diventa il testo di lavoro, mai approvato da solo." : "The result is a proposal: where nothing existed it becomes the working text, never approved by itself." });
  } else {
    const what = family === "design" ? (it ? "il progetto del capitolo" : "the chapter design") : family === "scripting" ? (it ? "gli Script del capitolo" : "the Scripts of the chapter") : it ? "il capitolo, scena per scena" : "the chapter, scene by scene";
    const verb = family === "design" ? (it ? "progetta" : "designs") : it ? "scrive" : "writes";
    lines.push({ role: "makes", text: validating ? (it ? `${cap(maker)} (${makerRole}) corregge soltanto quello che il giro chiede.` : `${cap(maker)} (${makerRole}) only fixes what the round asks for.`) : `${cap(maker)} (${makerRole}) ${verb} ${what}.` });

    // ─ who discusses
    const voices: string[] = [];
    if (lineup.brainstormer && family !== "design") voices.push(`${brainstormer} (Brainstormer)`);
    if (lineup.provocateurs.length) voices.push(it ? `${lineup.provocateurs.length} ${plural(lineup.provocateurs.length, "Provocatore", "Provocatori")} (${listOf(provocateurNames, lang)})` : `${lineup.provocateurs.length} ${plural(lineup.provocateurs.length, "Provocateur", "Provocateurs")} (${listOf(provocateurNames, lang)})`);
    if (lineup.guardians.length) voices.push(it ? `${lineup.guardians.length} ${plural(lineup.guardians.length, "Guardiano", "Guardiani")} (${listOf(guardianNames, lang)})` : `${lineup.guardians.length} ${plural(lineup.guardians.length, "Guardian", "Guardians")} (${listOf(guardianNames, lang)})`);
    if (voices.length) {
      const first = family === "scripting";
      const dialogue = lineup.guardianDialogue && lineup.guardians.length && lineup.provocateurs.length && !first ? (it ? " I Guardiani rispondono ai Provocatori." : " The Guardians answer the Provocateurs.") : "";
      lines.push({ role: "discusses", text: first ? (it ? `Prima che la versione sia scritta, ${listOf(voices, lang, 4)} discutono le scene.` : `Before the version is written, ${listOf(voices, lang, 4)} discuss the scenes.`) : (it ? `${cap(listOf(voices, lang, 4))} rivedono e mettono alla prova ogni versione.${dialogue}` : `${cap(listOf(voices, lang, 4))} review and challenge each version.${dialogue}`) });
    }

    // ─ who votes
    const gate = lineup.round.target.readers;
    const directorTarget = tenth(lineup.round.target.director);
    if (personas.length) {
      const subject = family === "design" ? (it ? "sul progetto" : "the design") : family === "scripting" ? (it ? "su ogni scena" : "every scene") : it ? "sul capitolo" : "the chapter";
      lines.push({ role: "votes", text: it ? `${cap(listOf(readerNames, lang))} votano ciascuno da 1 a 10 ${subject}.` : `${cap(listOf(readerNames, lang))} each vote from 1 to 10 on ${subject}.` });
    } else {
      lines.push({ role: "votes", text: validating ? (it ? `Nessun lettore vota: decide solo il voto del Direttore, ${directorTarget}.` : `No readers vote: only the Director's score of ${directorTarget} decides.`) : (it ? `Nessun lettore vota: i giri puntano al voto del Direttore, ${directorTarget}.` : `No readers vote: the rounds aim at the Director's score of ${directorTarget}.`) });
    }

    // ─ who checks
    if (auditorNames.length) lines.push({ role: "checks", text: it ? `${auditorNames.length} ${plural(auditorNames.length, "revisore", "revisori")} (${listOf(auditorNames, lang)}) ${plural(auditorNames.length, "controlla", "controllano")} il lavoro.` : `${auditorNames.length} ${plural(auditorNames.length, "auditor", "auditors")} (${listOf(auditorNames, lang)}) check${auditorNames.length === 1 ? "s" : ""} it.` });
    else lines.push({ role: "checks", text: it ? "Nessun revisore controlla il lavoro." : "No auditors check it." });

    // ─ who decides
    const research = lineup.researcher ? (it ? " Può chiedere una ricerca." : " It may ask for research.") : "";
    if (validating && lineup.decider === "author") lines.push({ role: "decides", text: it ? `${directorLead} (Direttore) giudica ogni giro, ma l'approvazione la dai tu: il pilota si ferma e lascia a te la scelta.${research}` : `${directorLead} (Director) judges each round, but you give the approval: the pilot stops and leaves the choice to you.${research}` });
    else if (validating) lines.push({ role: "decides", text: it ? `${directorLead} (Direttore) giudica ogni giro e approva ciò che passa, a tuo nome.${research}` : `${directorLead} (Director) judges each round and approves what passes, in your name.${research}` });
    else lines.push({ role: "decides", text: it ? `${directorLead} (Direttore) giudica ogni giro.${research}` : `${directorLead} (Director) judges each round.${research}` });

    // ─ the target
    if (personas.length) {
      const criteria = lineup.round.target.criteria && Object.keys(lineup.round.target.criteria).length;
      const readersPart = gate ? (it ? `una media dei lettori di ${tenth(gate.average)} (almeno ${gate.minVotes} ${plural(gate.minVotes, "voto", "voti")}) e ` : `a readers' average of ${tenth(gate.average)} (at least ${gate.minVotes} ${plural(gate.minVotes, "vote", "votes")}) and `) : "";
      const criteriaPart = criteria ? (it ? " e ogni criterio al suo obiettivo" : " and each criterion at its own target") : "";
      if (validating) lines.push({ role: "target", text: it ? `Passa con ${readersPart}un voto del Direttore di ${directorTarget}${criteriaPart}.` : `It passes at ${readersPart}a Director's score of ${directorTarget}${criteriaPart}.` });
      else lines.push({ role: "target", text: it ? `I giri puntano a ${readersPart}un voto del Direttore di ${directorTarget}${criteriaPart}; la versione migliore viene comunque proposta.` : `The rounds aim at ${readersPart}a Director's score of ${directorTarget}${criteriaPart}; the best version is proposed whatever the score.` });
    }

    // ─ the rounds
    const count = lineup.round.count;
    const readersVote = personas.length > 0 && lineup.round.readerRounds < count;
    const first = lineup.round.readerRounds;
    const firstWords = it ? (first === 0 ? "in nessuno dei primi" : first === 1 ? "nel primo giro" : `nei primi ${first} giri`) : first === 0 ? "in none of the first" : first === 1 ? "in the first round" : `in the first ${first} rounds`;
    const readerRoundsNote = readersVote ? (it ? `, con i lettori che votano ${first === 0 ? "solo" : `${firstWords}${gate ? " e"  : ""}`}${gate ? " nell'ultimo giro, per verificare l'obiettivo" : ""}` : `, with the readers voting ${first === 0 ? "only" : `${firstWords}${gate ? " and" : ""}`}${gate ? " in the last round, to check the target" : ""}`) : "";
    const polish = family === "scripting" && count > 1 && personas.length ? (it ? "; a ogni giro le scene sotto l'obiettivo vengono riscritte" : "; in each round the scenes under target are written again") : "";
    const exact = lineup.round.mode === "exact";
    lines.push({ role: "rounds", text: it ? `${count === 1 ? (exact ? "Esattamente 1 giro" : "Un giro") : `${exact ? "Esattamente" : "Fino a"} ${count} giri`}${readerRoundsNote}${polish}.` : `${count === 1 ? (exact ? "Exactly 1 round" : "One round") : `${exact ? "Exactly" : "Up to"} ${count} rounds`}${readerRoundsNote}${polish}.` });

    // ─ what happens at the end
    if (validating) {
      lines.push({ role: "shortfall", text: lineup.onShortfall === "accept-best" ? (it ? "Se l'obiettivo non è raggiunto il Direttore approva comunque la versione migliore, e lo dice." : "If the target is not reached the Director approves the best version anyway, and says so.") : (it ? "Se l'obiettivo non è raggiunto la versione migliore resta una proposta e il pilota si ferma, spiegando perché." : "If the target is not reached the best version stays a proposal and the pilot stops, telling you why.") });
      lines.push({ role: "then", text: lineup.decider === "author" ? (it ? "Ciò che passa aspetta la tua approvazione." : "What passes waits for your approval.") : (it ? "Ciò che passa viene approvato e consolidato." : "What passes is approved and consolidated.") });
    } else {
      lines.push({ role: "then", text: it ? "Il risultato è una proposta: dove non c'era nulla diventa il testo di lavoro, mai approvato da solo." : "The result is a proposal: where nothing existed it becomes the working text, never approved by itself." });
    }
  }

  // ─ warnings
  for (const skipped of resolved.skipped) {
    const label = skipped.id ? nameOf(roster, skipped.role, skipped.id) : "";
    if (skipped.role === "researcher") warnings.push(it ? "Il Direttore potrebbe chiedere una ricerca, ma nessun Ricercatore è attivo in questo libro: saltata." : "The Director could ask for research, but no Researcher is switched on in this book: skipped.");
    else if (skipped.reason === "disabled") warnings.push(it ? `${label} è spento in questo libro: saltato.` : `${label} is switched off in this book: skipped.`);
    else warnings.push(it ? `«${label}» non esiste in questo libro: saltato.` : `«${label}» does not exist in this book: skipped.`);
  }
  for (const shortage of alone ? [] : resolved.shortages ?? []) {
    warnings.push(shortage.role === "reader"
      ? (it ? `La squadra editoriale chiede ${shortage.wanted} ${plural(shortage.wanted, "lettore", "lettori")} ma nel libro ${plural(shortage.found, "è acceso", "sono accesi")} solo ${shortage.found}.` : `The editorial squad asks for ${shortage.wanted} reader${shortage.wanted === 1 ? "" : "s"} but only ${shortage.found} ${shortage.found === 1 ? "is" : "are"} switched on in this book.`)
      : (it ? `La squadra editoriale chiede ${shortage.wanted} ${plural(shortage.wanted, "revisore", "revisori")} ma nel libro ${plural(shortage.found, "è acceso", "sono accesi")} solo ${shortage.found}.` : `The editorial squad asks for ${shortage.wanted} auditor${shortage.wanted === 1 ? "" : "s"} but only ${shortage.found} ${shortage.found === 1 ? "is" : "are"} switched on in this book.`));
  }
  if (validating && !alone) {
    if (!personas.length) warnings.push(it ? "Nessun lettore vota in questa validazione: approva il solo voto del Direttore." : "No readers vote in this validation: the Director's score alone approves.");
    if (!lineup.auditors.length) warnings.push(it ? "Nessun revisore controlla il lavoro in questa validazione." : "No auditors check the work in this validation.");
  }

  const estimate = estimateOf(resolved, family, input.units, input.language, estimateInput);
  const estimateSentence = estimateText(estimate, family, kind, lang, Boolean(estimateInput.models));
  const title = `${FAMILY_NAME[lang][family]} · ${KIND_NAME[lang][kind]}`;
  const text = `${title}. ${lines.map((line) => line.text).join(" ")}${estimateSentence ? ` ${estimateSentence}` : ""}`;
  return { title, lines, warnings, estimate, text };
}

function nameOf(roster: SquadRoster, role: ResolvedLineup["skipped"][number]["role"], id: string): string {
  const pools: Record<string, ReadonlyArray<{ name: string; key: string }>> = {
    brainstormer: roster.brainstormers.map((entry) => ({ name: entry.name, key: entry.id })),
    ghostwriter: roster.ghostwriters.map((entry) => ({ name: entry.name, key: entry.slug })),
    provocateur: roster.provocateurs.map((entry) => ({ name: entry.name, key: entry.id })),
    guardian: roster.guardians.map((entry) => ({ name: entry.name, key: entry.id })),
    reader: roster.readers.map((entry) => ({ name: entry.name, key: entry.slug })),
    auditor: roster.auditors.map((entry) => ({ name: entry.name, key: entry.id })),
    researcher: roster.researchers.map((entry) => ({ name: entry.name, key: entry.id })),
  };
  return pools[role]?.find((entry) => sameId(entry.key, id))?.name ?? id.replace(FAMILY_PREFIX, "");
}

function estimateText(estimate: RoundDescription["estimate"], family: SquadFamily, kind: "create" | "validate", lang: Lang, priced: boolean): string {
  if (estimate.units <= 0 || estimate.calls.max <= 0) return "";
  const it = lang === "it";
  const range = (min: number, max: number) => (min === max ? String(min) : `${min}–${max}`);
  const money = estimate.cost ? `, ≈ ${range(Math.round(estimate.cost.min * 10) / 10, Math.round(estimate.cost.max * 10) / 10)}${estimate.cost.currency ? ` ${estimate.cost.currency}` : ""}` : priced ? (it ? ", prezzo non noto" : ", not priced") : "";
  const minutes = estimate.minutes ? (it ? `, circa ${range(estimate.minutes.min, estimate.minutes.max)} minuti` : `, about ${range(estimate.minutes.min, estimate.minutes.max)} minutes`) : "";
  const whole = family === "design" && kind === "validate";
  const forWhat = whole ? (it ? "tutta la Sinossi" : "the whole Synopsis") : estimate.units === 1 ? (it ? "questo capitolo" : "this chapter") : it ? `${estimate.units} capitoli` : `${estimate.units} chapters`;
  return it ? `Circa ${range(estimate.calls.min, estimate.calls.max)} chiamate${money}${minutes} per ${forWhat}.` : `About ${range(estimate.calls.min, estimate.calls.max)} calls${money}${minutes} for ${forWhat}.`;
}
