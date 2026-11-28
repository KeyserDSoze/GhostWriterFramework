import type { WildcardIdea, WildcardRoomResult, WildcardVoiceResult } from "narrarium-engine";

/**
 * The room as the chat shows it: each voice as its own character (a quote with its name, then its ideas or findings), never a score; and the same as the model
 * that synthesises it reads it. The words are the language of the conversation; the voices' own texts are theirs.
 */

const WORDS = {
  en: { head: (count: number) => `**The room (Fuori dal coro): ${count} ${count === 1 ? "voice" : "voices"}**`, provocateur: "provocateur", sentinel: "sentinel", why: "Why", risk: "Risk", changes: "Changes", evidence: "Where", failed: "did not answer", skipped: "not asked: the money cap of the room was reached", omitted: (count: number) => `${count} more ${count === 1 ? "idea" : "ideas"} not shown (the most a voice gives)`, clipped: (to: number, from: number) => `The room read ${to} of the ${from} characters of the material, shortened in the middle to fit its model.`, more: (count: number) => `${count} more ${count === 1 ? "voice was" : "voices were"} not asked (8 at most).`, advisory: "_Advisory: never a score, and nothing is applied by itself._" },
  it: { head: (count: number) => `**La stanza (Fuori dal coro): ${count} ${count === 1 ? "voce" : "voci"}**`, provocateur: "provocatore", sentinel: "sentinella", why: "Perché", risk: "Rischio", changes: "Cambia", evidence: "Dove", failed: "non ha risposto", skipped: "non interpellato: raggiunto il tetto di spesa della stanza", omitted: (count: number) => `${count} ${count === 1 ? "altra idea non mostrata" : "altre idee non mostrate"} (il massimo che una voce dà)`, clipped: (to: number, from: number) => `La stanza ha letto ${to} dei ${from} caratteri del materiale, accorciato nel mezzo per stare nel suo modello.`, more: (count: number) => `${count} ${count === 1 ? "altra voce non interpellata" : "altre voci non interpellate"} (al massimo 8).`, advisory: "_Consultivo: mai un voto, e nulla viene applicato da sé._" },
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function ideaLines(idea: WildcardIdea, words: typeof WORDS.en, index: number): string[] {
  const details = [
    idea.why ? `_${words.why}:_ ${oneLine(idea.why)}` : "",
    idea.changes.summary ? `_${words.changes}:_ ${oneLine(idea.changes.summary)}` : "",
    idea.evidence ? `_${words.evidence}:_ ${oneLine(idea.evidence)}` : "",
    idea.risk ? `_${words.risk}:_ ${oneLine(idea.risk)}` : "",
  ].filter(Boolean).join(" · ");
  return [`> ${index + 1}. **${oneLine(idea.title)}** — ${oneLine(idea.idea)}`, ...(details ? [`>    ${details}`] : [])];
}

function voiceBlock(voice: WildcardVoiceResult, words: typeof WORDS.en): string {
  const role = voice.persona.group === "sentinel" ? words.sentinel : words.provocateur;
  if (voice.status === "skipped") return `> **${voice.persona.name}** · ${role} — ${words.skipped}`;
  if (voice.status === "failed") return `> **${voice.persona.name}** · ${role} — ${words.failed}${voice.reason ? `: ${oneLine(voice.reason)}` : ""}`;
  return [
    `> **${voice.persona.name}** · ${role}`,
    ">",
    ...voice.ideas.flatMap((idea, index) => ideaLines(idea, words, index)),
    ...(voice.omitted ? [">", `> _${words.omitted(voice.omitted)}_`] : []),
  ].join("\n");
}

/** The voices of a consultation as the chat shows them, in Markdown. */
export function roomTranscript(result: Pick<WildcardRoomResult, "voices" | "voicesOmitted" | "clipped">, italian: boolean): string {
  const words = italian ? WORDS.it : WORDS.en;
  return [
    words.head(result.voices.length),
    ...result.voices.map((voice) => voiceBlock(voice, words)),
    result.voicesOmitted ? `_${words.more(result.voicesOmitted)}_` : "",
    result.clipped ? `_${words.clipped(result.clipped.to, result.clipped.from)}_` : "",
    words.advisory,
  ].filter(Boolean).join("\n\n");
}

/** The voices as the model that synthesises them reads them: one line for each idea, by voice. */
export function roomForModel(result: Pick<WildcardRoomResult, "voices">): string {
  return result.voices.map((voice) => {
    if (voice.status !== "ok") return `VOICE ${voice.persona.name} (${voice.persona.group}): did not answer${voice.reason ? ` (${voice.reason})` : ""}.`;
    return [`VOICE ${voice.persona.name} (${voice.persona.group}):`, ...voice.ideas.map((idea, index) => `  [${index + 1}] ${oneLine(idea.title)}: ${oneLine(idea.idea)}${idea.why ? ` Why: ${oneLine(idea.why)}.` : ""}${idea.changes.summary ? ` Changes: ${oneLine(idea.changes.summary)}.` : ""}${idea.risk ? ` Risk: ${oneLine(idea.risk)}.` : ""}`)].join("\n");
  }).join("\n");
}

const COST_WORDS = {
  en: {
    cost: (amount: string, asked: number) => `What the room cost: ${amount} for ${asked} ${asked === 1 ? "voice" : "voices"} asked, counted on the Costs page as «Wildcards' ideas».`,
    unknown: (count: number) => `The cost of ${count} ${count === 1 ? "voice" : "voices"} is not known: its model has no price.`,
    none: "The room has no price: its model has none, and its calls are counted on the Costs page as «Wildcards' ideas».",
    cap: (amount: string) => `The room's money cap (${amount}) was reached.`,
  },
  it: {
    cost: (amount: string, asked: number) => `Quanto è costata la stanza: ${amount} per ${asked} ${asked === 1 ? "voce interpellata" : "voci interpellate"}, contati nella pagina dei Costi come «Idee dei Fuori dal coro».`,
    unknown: (count: number) => `Il costo di ${count} ${count === 1 ? "voce non è noto" : "voci non è noto"}: il suo modello non ha un prezzo.`,
    none: "La stanza non ha un prezzo: il suo modello non ne ha, e le sue chiamate sono contate nella pagina dei Costi come «Idee dei Fuori dal coro».",
    cap: (amount: string) => `È stato raggiunto il tetto di spesa della stanza (${amount}).`,
  },
};

/**
 * What a consultation cost, in one line for the chat and the model: the money of the voices that were asked (by currency, in the currency of the prices when a reply says
 * none), the voices whose model has no price, and the money cap that stopped the others. `format` writes an amount (the app's money format).
 */
export function roomCostLine(result: Pick<WildcardRoomResult, "voices" | "capped">, input: { italian: boolean; currency: string; moneyCap?: number; format: (amount: number, currency: string) => string }): string {
  const words = input.italian ? COST_WORDS.it : COST_WORDS.en;
  const asked = result.voices.filter((voice) => voice.status !== "skipped");
  const byCurrency = new Map<string, number>();
  let unknown = 0;
  for (const voice of asked) {
    if (voice.costKnown === false || typeof voice.cost !== "number") {
      unknown += 1;
      continue;
    }
    const currency = voice.currency || input.currency;
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + voice.cost);
  }
  const amounts = [...byCurrency].map(([currency, amount]) => input.format(amount, currency)).join(" + ");
  return [
    amounts ? words.cost(amounts, asked.length) : words.none,
    amounts && unknown ? words.unknown(unknown) : "",
    result.capped && input.moneyCap ? words.cap(input.format(input.moneyCap, input.currency)) : "",
  ].filter(Boolean).join(" ");
}
