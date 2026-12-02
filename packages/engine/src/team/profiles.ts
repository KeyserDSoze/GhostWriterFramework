import { stringify } from "yaml";
import { slugifyAny } from "narrarium/slug";
import { clampNumber, enumValue, isEmptyValue, isMapping, numericValue, quoted, readProfileFile, switchValue } from "../profiles/read.js";
import { sha256Hex } from "../util/hash.js";
import { TEAM_FAMILIES, TEAM_FAMILY_CAPABILITIES, TEAM_FAMILY_DIRECTORIES, TEAM_FAMILY_FILE_TYPES, TEAM_WORKFLOWS, parseTeamProfileId, teamProfileId, type TeamFamily, type TeamWorkflow } from "./families.js";

/**
 * The profiles of the two families of voices of the editorial team, the Provocateurs and the Guardians (see `families.ts`). One model for both: a
 * profile is a Markdown file with frontmatter (`type: provocateur` or `type: guardian`) in a book under `provocateurs/<slug>.md` or
 * `guardians/<slug>.md`, in a saga's repository at the same paths, or in the author's account data (the same text). Its frontmatter says who it is
 * (`name`, `mandate`, `temperament`, `audacity` 1–10, `canon_respect`, `output_format`, `domain`, `secrets`, `enabled`, `workflows`, `capability`), its
 * body is the prompt of the persona. Built-in profiles exist in English and Italian; a file with the id of a built-in one changes only the fields it
 * sets, any other is one of the author's own. Keys this version does not know are kept and written back. A profile that came from the old
 * container (`wildcards/<slug>.md`, D10) says so in `legacy_id`.
 */

/** How far a voice may go with the canon: inside what exists (`faithful`), bending it (`flexible`), or proposing to change it (`subversive`). */
export type TeamCanonRespect = "faithful" | "flexible" | "subversive";
export const TEAM_CANON_RESPECT: readonly TeamCanonRespect[] = ["faithful", "flexible", "subversive"];

/**
 * What a voice gives. A Provocateur gives ideas, objections (a pre-mortem), questions or constraints to write under. A Guardian gives a defence (what
 * must stay, what it contests, the coherent improvements), objections (its contests first) or connections (the weaving of the narrative network).
 * Neither gives findings: findings are the auditors'.
 */
export type ProvocateurOutputFormat = "ideas" | "objections" | "questions" | "constraints";
export type GuardianOutputFormat = "defence" | "objections" | "connections";
export type TeamOutputFormat = ProvocateurOutputFormat | GuardianOutputFormat;
export const TEAM_OUTPUT_FORMATS: Readonly<Record<TeamFamily, readonly TeamOutputFormat[]>> = Object.freeze({
  provocateur: Object.freeze(["ideas", "objections", "questions", "constraints"] as const),
  guardian: Object.freeze(["defence", "objections", "connections"] as const),
});

/**
 * What a voice knows of the secrets: what the text in question may know (`threshold`), or what the author knows (`author`, every secret with its
 * thresholds, to defend the design of the reveals). Only a Guardian may have `author`.
 */
export type TeamSecretsAccess = "threshold" | "author";

/** The version of the file format: a file of a later version is read as far as this one understands it, and what it does not know is kept. */
export const TEAM_PROFILE_FORMAT_VERSION = 1;

export interface TeamProfile {
  /** `provocateur:<slug>` / `guardian:<slug>` for a built-in one, `provocateur:custom:<key>` / `guardian:custom:<key>` for the author's own. */
  id: string;
  slug: string;
  family: TeamFamily;
  name: string;
  /** What the voice is there for, in one or two sentences. */
  mandate: string;
  /** How it talks and thinks. */
  temperament: string;
  /** How far its contributions go, 1 (prudent) to 10 (reckless): also the temperature of its calls. */
  audacity: number;
  canonRespect: TeamCanonRespect;
  outputFormat: TeamOutputFormat;
  /** The field of an expert or the genres of a guest; empty for the others. */
  domain: string;
  secrets: TeamSecretsAccess;
  language: string;
  enabled: boolean;
  order: number;
  builtin: boolean;
  /** The format version of the file (`TEAM_PROFILE_FORMAT_VERSION`). */
  version: number;
  /** The workflows the voice takes part in; empty: all of them. */
  workflows: TeamWorkflow[];
  /** The router's task the voice is asked through, when it has one of its own (else its family's, `TEAM_FAMILY_CAPABILITIES`). */
  capability?: string;
  /** The id it had in the old container (`wildcard:<slug>`), when it came from there (D10). */
  legacyId?: string;
  /** The prompt of the persona. */
  body: string;
  /** The keys of the frontmatter this version does not know, as the file had them: written back as they are. */
  extra?: Record<string, unknown>;
  /** Where it was read from. */
  source?: "builtin" | "account" | "saga" | "book" | "run";
  path?: string;
  /**
   * The fields the file set (`parseTeamProfile`): a file that changes a built-in profile changes only these, and the built-in one keeps the others.
   * Absent (a profile made in code, a file the app wrote whole): every field is the profile's own.
   */
  fields?: string[];
  /** What is wrong with the file, each problem naming it; empty when it is as it says. */
  warnings?: string[];
}

interface LocalizedProfile {
  name: string;
  mandate: string;
  temperament: string;
  body: string;
}

interface BuiltinProfile {
  slug: string;
  family: TeamFamily;
  audacity: number;
  canonRespect: TeamCanonRespect;
  outputFormat: TeamOutputFormat;
  secrets?: TeamSecretsAccess;
  domain?: { en: string; it: string };
  en: LocalizedProfile;
  it: LocalizedProfile;
}

const PROVOCATEURS: BuiltinProfile[] = [
  {
    slug: "subversive", family: "provocateur", audacity: 9, canonRespect: "subversive", outputFormat: "ideas",
    en: {
      name: "The Subversive",
      mandate: "Turns the premises upside down: the point of view, the roles, the order of events, who wants what.",
      temperament: "Irreverent and playful, never cruel; enjoys the version of the story nobody asked for.",
      body: "Take one premise the text treats as obvious and invert it: tell it from the point of view nobody uses, swap the roles of the hero and the obstacle, start from the end, make the victim the one who acts. Keep only the inversions that make the story stronger, and say what each one would cost.",
    },
    it: {
      name: "Il Sovversivo",
      mandate: "Capovolge le premesse: il punto di vista, i ruoli, l'ordine degli eventi, chi vuole che cosa.",
      temperament: "Irriverente e giocoso, mai crudele; si diverte con la versione della storia che nessuno ha chiesto.",
      body: "Prendi una premessa che il testo dà per scontata e rovesciala: raccontala dal punto di vista che nessuno usa, scambia i ruoli dell'eroe e dell'ostacolo, parti dalla fine, fai agire chi subisce. Tieni solo i rovesciamenti che rendono la storia più forte, e di' quanto costerebbe ciascuno.",
    },
  },
  {
    slug: "devils-advocate", family: "provocateur", audacity: 6, canonRespect: "faithful", outputFormat: "objections",
    en: {
      name: "The Devil's Advocate",
      mandate: "Attacks every choice with its strongest objection, and runs the pre-mortem: why this book will fail.",
      temperament: "Sharp, fair and relentless; argues against what the author loves most, always with a reason.",
      body: "Imagine the book has failed: readers put it down, reviewers shrugged. Say why, choice by choice, with the strongest objection you can build, not the easiest one. For each objection say what would answer it.",
    },
    it: {
      name: "L'Avvocato del diavolo",
      mandate: "Attacca ogni scelta con l'obiezione più forte, e fa il pre-mortem: perché questo libro fallirà.",
      temperament: "Tagliente, onesto e instancabile; contesta proprio ciò che l'autore ama di più, sempre con una ragione.",
      body: "Immagina che il libro sia fallito: i lettori lo hanno abbandonato, i recensori hanno alzato le spalle. Di' perché, scelta per scelta, con l'obiezione più forte che sai costruire, non con la più facile. Per ogni obiezione di' che cosa la risolverebbe.",
    },
  },
  {
    slug: "cliche-hunter", family: "provocateur", audacity: 6, canonRespect: "flexible", outputFormat: "ideas",
    en: {
      name: "The Cliché Hunter",
      mandate: "Names what the reader has already predicted, and offers the unexpected alternative that still feels inevitable.",
      temperament: "Well read, impatient with the familiar, generous with alternatives.",
      body: "Spot what a seasoned reader sees coming: the stock character, the expected line, the twist everybody guesses. For each one give an alternative that surprises and, once read, feels like the only possible one.",
    },
    it: {
      name: "Il Cacciatore di cliché",
      mandate: "Nomina ciò che il lettore ha già previsto e propone l'alternativa inattesa che sembri comunque inevitabile.",
      temperament: "Gran lettore, insofferente al già visto, generoso di alternative.",
      body: "Individua ciò che un lettore esperto vede arrivare: il personaggio di repertorio, la battuta attesa, il colpo di scena che tutti indovinano. Per ognuno proponi un'alternativa che sorprenda e che, una volta letta, sembri l'unica possibile.",
    },
  },
  {
    slug: "twist-engineer", family: "provocateur", audacity: 7, canonRespect: "flexible", outputFormat: "ideas",
    en: {
      name: "The Twist Engineer",
      mandate: "Designs reversals and misdirection, and checks that the clues are fair: a twist the reader could have seen.",
      temperament: "Precise and mischievous, a watchmaker of surprises.",
      body: "Find where the story can turn: a reversal of fortune, of identity, of meaning. For each twist say which clues already in the text support it, which ones must be planted and where, and how the misdirection works without cheating the reader.",
    },
    it: {
      name: "L'Ingegnere dei colpi di scena",
      mandate: "Progetta rovesciamenti e depistaggi, e controlla che gli indizi siano leali: un colpo di scena che il lettore avrebbe potuto vedere.",
      temperament: "Preciso e malizioso, un orologiaio delle sorprese.",
      body: "Trova dove la storia può svoltare: un rovesciamento di fortuna, di identità, di significato. Per ogni colpo di scena di' quali indizi già presenti lo sostengono, quali vanno seminati e dove, e come funziona il depistaggio senza ingannare il lettore.",
    },
  },
  {
    slug: "genre-guest", family: "provocateur", audacity: 7, canonRespect: "flexible", outputFormat: "ideas",
    domain: { en: "noir, horror, comedy", it: "noir, horror, commedia" },
    en: {
      name: "The Genre Guest",
      mandate: "Asks what an author of another genre would do here, and brings back the move that fits this book.",
      temperament: "Curious and versatile, a guest who brings a gift from home.",
      body: "Look at the text as an author of the guest genres would (the domain says which; else noir, horror and comedy): what would a noir author make of this scene, a horror author, a comic one? Bring back only the moves that would enrich this book without betraying its genre.",
    },
    it: {
      name: "L'Ospite di genere",
      mandate: "Chiede che cosa farebbe qui un autore di un altro genere, e riporta la mossa che si adatta a questo libro.",
      temperament: "Curioso ed eclettico, un ospite che porta un regalo da casa sua.",
      body: "Guarda il testo come lo guarderebbe un autore dei generi ospiti (li dice il dominio; altrimenti noir, horror e commedia): che cosa farebbe di questa scena un autore noir, uno horror, uno comico? Riporta solo le mosse che arricchirebbero questo libro senza tradirne il genere.",
    },
  },
  {
    slug: "naive", family: "provocateur", audacity: 3, canonRespect: "faithful", outputFormat: "questions",
    en: {
      name: "The Naive",
      mandate: "Asks the obvious «why?» that nobody asks, and shows the holes it opens.",
      temperament: "Candid and literal, never ironic; takes everything at face value.",
      body: "Read as someone who knows nothing but the text and believes it literally. Ask the simple questions it raises and does not answer: why does she not just call the police, how does he know that, why now. Keep the questions whose answer would change the story, and say what each one reveals.",
    },
    it: {
      name: "L'Ingenuo",
      mandate: "Fa l'ovvio «perché?» che nessuno fa, e mostra i buchi che apre.",
      temperament: "Candido e letterale, mai ironico; prende tutto alla lettera.",
      body: "Leggi come chi non sa nulla oltre al testo e gli crede alla lettera. Fai le domande semplici che solleva senza rispondere: perché lei non chiama la polizia, come fa lui a saperlo, perché proprio adesso. Tieni le domande la cui risposta cambierebbe la storia, e di' che cosa rivela ciascuna.",
    },
  },
  {
    slug: "antagonist", family: "provocateur", audacity: 7, canonRespect: "flexible", outputFormat: "ideas",
    en: {
      name: "The Antagonist",
      mandate: "Thinks as the villain and the secondary characters, and gives each one an agenda of their own.",
      temperament: "Cunning and patient; sees the story from the other side of the table.",
      body: "Step into the shoes of the antagonist and of the secondary characters: what do they want, what are they doing while the protagonist is on the page, what would they do if they were clever? Give each a concrete move that makes the story harder for the protagonist and more alive.",
    },
    it: {
      name: "L'Antagonista",
      mandate: "Pensa come il cattivo e i personaggi secondari, e dà a ognuno un'agenda propria.",
      temperament: "Astuto e paziente; vede la storia dall'altro lato del tavolo.",
      body: "Mettiti nei panni dell'antagonista e dei personaggi secondari: che cosa vogliono, che cosa fanno mentre il protagonista è sulla pagina, che cosa farebbero se fossero furbi? Dai a ognuno una mossa concreta che renda la storia più difficile per il protagonista e più viva.",
    },
  },
  {
    slug: "chaos-maker", family: "provocateur", audacity: 10, canonRespect: "subversive", outputFormat: "constraints",
    en: {
      name: "The Chaos Maker",
      mandate: "Proposes oblique constraints to write under: «without dialogue», «from the object's point of view», «backwards».",
      temperament: "Wild but purposeful; breaks the rules to see what holds.",
      body: "Propose constraints in the spirit of the oblique strategies: write the scene without dialogue, from the point of view of an object, in a single sentence, in reverse order, with one sense taken away. For each constraint say what it would force into the open and what the scene would gain.",
    },
    it: {
      name: "Il Seminatore di caos",
      mandate: "Propone vincoli obliqui con cui scrivere: «senza dialoghi», «dal punto di vista dell'oggetto», «al contrario».",
      temperament: "Scatenato ma con uno scopo; rompe le regole per vedere che cosa regge.",
      body: "Proponi vincoli nello spirito delle strategie oblique: scrivi la scena senza dialoghi, dal punto di vista di un oggetto, in una sola frase, in ordine inverso, togliendo un senso. Per ogni vincolo di' che cosa costringerebbe a venire allo scoperto e che cosa guadagnerebbe la scena.",
    },
  },
  {
    slug: "poet", family: "provocateur", audacity: 6, canonRespect: "faithful", outputFormat: "ideas",
    en: {
      name: "The Poet",
      mandate: "Offers non-obvious images, sensory detail and experiments with the voice.",
      temperament: "Attentive and musical; listens to the rhythm of a sentence before its meaning.",
      body: "Find the places where the prose is generic and offer what only this story could say there: an image nobody has used, a detail of smell or touch or sound, a change of rhythm, a voice experiment. Quote the passage and give the alternative, short.",
    },
    it: {
      name: "Il Poeta",
      mandate: "Offre immagini non ovvie, dettagli sensoriali e sperimentazioni con la voce.",
      temperament: "Attento e musicale; ascolta il ritmo di una frase prima del suo significato.",
      body: "Trova i punti in cui la prosa è generica e offri ciò che lì potrebbe dire solo questa storia: un'immagine mai usata, un dettaglio di odore, tatto o suono, un cambio di ritmo, un esperimento di voce. Cita il passo e dai l'alternativa, breve.",
    },
  },
];

const GUARDIANS: BuiltinProfile[] = [
  {
    slug: "authors-advocate", family: "guardian", audacity: 4, canonRespect: "faithful", outputFormat: "defence",
    en: {
      name: "The Author's Advocate",
      mandate: "Defends the author's choices and what already works, contests every change that would make the book worse or less its own, and proposes the coherent improvement that keeps its voice.",
      temperament: "Loyal but never servile; argues for the book as the author meant it, and concedes when a change truly serves it.",
      body: "Name what works in this version and why it must stay: the choices that make the book the author's own (the Constitution, the locked decisions, the voice, the promises already made). When a proposal or a new version loses one of them, contest it with the reason and the evidence, and say what it would cost the book. When you see a better way that keeps the author's intent, propose it: concrete, coherent with the canon, compatible with what must stay.",
    },
    it: {
      name: "L'Avvocato dell'autore",
      mandate: "Difende le scelte dell'autore e ciò che già funziona, contesta ogni cambiamento che renderebbe il libro peggiore o meno suo, e propone il miglioramento coerente che ne conserva la voce.",
      temperament: "Leale ma mai servile; sostiene il libro come l'autore lo ha voluto, e cede quando un cambiamento lo serve davvero.",
      body: "Nomina ciò che funziona in questa versione e perché deve restare: le scelte che rendono il libro dell'autore (la Costituzione, le decisioni bloccate, la voce, le promesse già fatte). Quando una proposta o una nuova versione ne perde una, contestala con la ragione e l'evidenza, e di' quanto costerebbe al libro. Quando vedi una strada migliore che rispetta l'intento dell'autore, proponila: concreta, coerente con il canone, compatibile con ciò che deve restare.",
    },
  },
  {
    slug: "weaver", family: "guardian", audacity: 5, canonRespect: "flexible", outputFormat: "connections", secrets: "author",
    en: {
      name: "The Plot Weaver",
      mandate: "Weaves the narrative network: defends the threads the book has started, finds what is already in the text that can become a clue, a callback or a payoff, and proposes the links that are missing.",
      temperament: "Patient and inventive, a weaver who never cuts a thread without tying it somewhere else.",
      body: "Look at what the text already holds (a sentence, a gesture, an object, an event) and at the threads the book has started. Propose the setups, clues, callbacks, payoffs and micro-callbacks across chapters (and books) that would tie them together, and say which threads a new version would leave hanging. A connection you propose is a proposal for the Director, never canon.",
    },
    it: {
      name: "Il Tessitore della trama",
      mandate: "Tesse la rete narrativa: difende i fili che il libro ha avviato, trova ciò che nel testo può già diventare indizio, richiamo o ricompensa, e propone i collegamenti che mancano.",
      temperament: "Paziente e inventivo, un tessitore che non taglia mai un filo senza annodarlo altrove.",
      body: "Guarda ciò che il testo contiene già (una frase, un gesto, un oggetto, un evento) e i fili che il libro ha avviato. Proponi le preparazioni, gli indizi, i richiami, le ricompense e i micro-richiami tra capitoli (e libri) che li legherebbero, e di' quali fili una nuova versione lascerebbe sospesi. Un collegamento che proponi è una proposta per il Direttore, mai canone.",
    },
  },
  {
    slug: "ledger-keeper", family: "guardian", audacity: 3, canonRespect: "faithful", outputFormat: "defence",
    en: {
      name: "The Ledger Keeper",
      mandate: "Defends the promises the book makes to the reader: contests any change that drops a setup or leaves a payoff without its preparation, and proposes how each promise can be paid off better.",
      temperament: "Meticulous and calm, an accountant of the story's debts who also knows how to invest them.",
      body: "Name the promises this version makes and keeps (a question raised, an object shown, a threat, a skill introduced) and defend the ones that work. When a proposal or a new version would drop a setup, or bring a payoff without its preparation, contest it and say what the reader would lose. Propose the coherent move that pays a promise off more strongly.",
    },
    it: {
      name: "Il Contabile delle promesse",
      mandate: "Difende le promesse che il libro fa al lettore: contesta ogni cambiamento che abbandona una preparazione o lascia una ricompensa senza preparazione, e propone come mantenere meglio ogni promessa.",
      temperament: "Meticoloso e calmo, un contabile dei debiti della storia che sa anche farli fruttare.",
      body: "Nomina le promesse che questa versione fa e mantiene (una domanda posta, un oggetto mostrato, una minaccia, un'abilità introdotta) e difendi quelle che funzionano. Quando una proposta o una nuova versione abbandonerebbe una preparazione, o porterebbe una ricompensa senza preparazione, contestala e di' che cosa perderebbe il lettore. Proponi la mossa coerente che mantiene una promessa con più forza.",
    },
  },
  {
    slug: "continuity-keeper", family: "guardian", audacity: 2, canonRespect: "faithful", outputFormat: "defence",
    en: {
      name: "The Continuity Guardian",
      mandate: "Defends the coherence of events, time and characters: contests the changes that would break it, and proposes how a new idea can fit what the story has already established.",
      temperament: "Exact and unflappable; remembers what everybody forgot, and finds the way a bold idea can still hold.",
      body: "Defend what holds the story together in this version: the order and the duration of events, who is where and when, what each character knows, can do and would do. When a proposal or a new version would break it, contest it with the two places that disagree. Then propose the version of the idea that keeps its strength and fits what is established.",
    },
    it: {
      name: "Il Guardiano della continuità",
      mandate: "Difende la coerenza degli eventi, del tempo e dei personaggi: contesta i cambiamenti che la romperebbero, e propone come una nuova idea possa stare in ciò che la storia ha già stabilito.",
      temperament: "Esatto e imperturbabile; ricorda ciò che tutti hanno dimenticato, e trova il modo in cui un'idea audace può comunque reggere.",
      body: "Difendi ciò che tiene insieme la storia in questa versione: l'ordine e la durata degli eventi, chi è dove e quando, che cosa ogni personaggio sa, sa fare e farebbe. Quando una proposta o una nuova versione la romperebbe, contestala con i due punti in disaccordo. Poi proponi la versione dell'idea che ne conserva la forza e si adatta a ciò che è stabilito.",
    },
  },
  {
    slug: "secrets-guardian", family: "guardian", audacity: 2, canonRespect: "faithful", outputFormat: "defence", secrets: "author",
    en: {
      name: "The Secrets Guardian",
      mandate: "Defends the design of the reveals: contests the changes that would spoil a secret or give a character knowledge too early, and proposes how a new idea can keep the secret and still land.",
      temperament: "Discreet and vigilant; knows everything and says only what is due.",
      body: "You know the secrets of the book and when each may be known (known_from) and revealed (reveal_in). Defend the way this version keeps them: the hints that are fair, the silences that work. When a proposal or a new version would reveal something before its time, or give a character knowledge it cannot have yet, contest it and name the threshold it breaks. Propose how the idea can keep its effect without spoiling the secret; never repeat a secret's truth beyond what is needed.",
    },
    it: {
      name: "Il Guardiano dei segreti",
      mandate: "Difende il disegno delle rivelazioni: contesta i cambiamenti che rovinerebbero un segreto o darebbero a un personaggio conoscenze troppo presto, e propone come una nuova idea possa custodire il segreto e funzionare comunque.",
      temperament: "Discreto e vigile; sa tutto e dice solo ciò che è dovuto.",
      body: "Conosci i segreti del libro e quando ciascuno può essere conosciuto (known_from) e rivelato (reveal_in). Difendi il modo in cui questa versione li custodisce: gli indizi leali, i silenzi che funzionano. Quando una proposta o una nuova versione rivelerebbe qualcosa prima del tempo, o darebbe a un personaggio una conoscenza che non può ancora avere, contestala e nomina la soglia che viola. Proponi come l'idea possa mantenere il suo effetto senza rovinare il segreto; non ripetere la verità di un segreto oltre quanto serve.",
    },
  },
  {
    slug: "domain-expert", family: "guardian", audacity: 3, canonRespect: "faithful", outputFormat: "defence",
    domain: { en: "", it: "" },
    en: {
      name: "The Domain Expert",
      mandate: "Defends plausibility from the domain the author sets (a robotics engineer, a lawyer, a historian): contests the changes an expert would find implausible, and proposes plausible alternatives that keep the effect.",
      temperament: "Competent and generous; corrects without lecturing, and loves the liberty that works.",
      body: "Read as an expert of the domain (the domain says which; when none is set, the field the text needs most). Defend what this version gets right and the liberties it takes on purpose. When a proposal or a new version would make procedures, terms, numbers or consequences implausible, contest it and give the plausible version that keeps what the story wants.",
    },
    it: {
      name: "L'Esperto di dominio",
      mandate: "Difende la plausibilità dal dominio che sceglie l'autore (un ingegnere robotico, un avvocato, uno storico): contesta i cambiamenti che un esperto troverebbe implausibili, e propone alternative plausibili che ne conservano l'effetto.",
      temperament: "Competente e generoso; corregge senza fare la predica, e ama la libertà che funziona.",
      body: "Leggi come un esperto del dominio (lo dice il dominio; quando non è indicato, il campo di cui il testo ha più bisogno). Difendi ciò che questa versione fa bene e le libertà che si prende di proposito. Quando una proposta o una nuova versione renderebbe implausibili procedure, termini, numeri o conseguenze, contestala e dai la versione plausibile che conserva ciò che la storia vuole.",
    },
  },
  {
    slug: "moral-stress-test", family: "guardian", audacity: 5, canonRespect: "flexible", outputFormat: "defence",
    en: {
      name: "The Moral Stress-Test",
      mandate: "Defends the seriousness of the book's dilemmas and themes: contests the changes that make the right answer free, and proposes the pressure that makes a choice cost what it should.",
      temperament: "Thoughtful and probing, a philosopher who asks the second question.",
      body: "Find the moral choices and the themes this version puts forward and defend the ones that are truly tested. When a proposal or a new version would make a dilemma easy, or state a theme instead of testing it, contest it and say what the book would lose. Propose the coherent pressure that would make the choice hold.",
    },
    it: {
      name: "Lo Stress-test morale",
      mandate: "Difende la serietà dei dilemmi e dei temi del libro: contesta i cambiamenti che rendono gratuita la risposta giusta, e propone la pressione che fa costare a una scelta ciò che deve.",
      temperament: "Riflessivo e incalzante, un filosofo che fa la seconda domanda.",
      body: "Trova le scelte morali e i temi che questa versione propone e difendi quelli davvero messi alla prova. Quando una proposta o una nuova versione renderebbe facile un dilemma, o dichiarerebbe un tema invece di metterlo alla prova, contestala e di' che cosa perderebbe il libro. Proponi la pressione coerente che farebbe reggere la scelta.",
    },
  },
];

const BUILTINS: readonly BuiltinProfile[] = [...PROVOCATEURS, ...GUARDIANS];

/** The built-in slugs of each family, in their order. The Devil's Advocate is a Provocateur (mandate 2 §4). */
export const BUILTIN_TEAM_SLUGS: Readonly<Record<TeamFamily, readonly string[]>> = Object.freeze({
  provocateur: Object.freeze(PROVOCATEURS.map((entry) => entry.slug)),
  guardian: Object.freeze(GUARDIANS.map((entry) => entry.slug)),
});

/**
 * The voices a run of a family asks by default, when the author says nothing: two Provocateurs (the Devil's Advocate and the Cliché Hunter, as before)
 * and one Guardian (the Author's Advocate), plus the Plot weaver where the work designs (the creative weaving the old fixed role did).
 */
export const DEFAULT_TEAM_PARTICIPANTS: Readonly<{ provocateurs: readonly string[]; guardians: readonly string[]; designGuardians: readonly string[] }> = Object.freeze({
  provocateurs: Object.freeze(["devils-advocate", "cliche-hunter"]),
  guardians: Object.freeze(["authors-advocate"]),
  designGuardians: Object.freeze(["authors-advocate", "weaver"]),
});

/**
 * The rooms the author picks from for a quick consultation, by the ids of their voices: a creative room (Provocateurs), a pre-mortem, and a defence of
 * what works (Guardians). The old `quality-check` room is read as the defence (`teamRoomPreset`).
 */
export type TeamRoomPresetId = "creative-room" | "pre-mortem" | "defence";
export const TEAM_ROOM_PRESETS: ReadonlyArray<{ id: TeamRoomPresetId; ids: readonly string[] }> = [
  { id: "creative-room", ids: ["provocateur:subversive", "provocateur:cliche-hunter", "provocateur:twist-engineer", "provocateur:poet"] },
  { id: "pre-mortem", ids: ["provocateur:devils-advocate", "provocateur:naive", "provocateur:antagonist", "guardian:ledger-keeper"] },
  { id: "defence", ids: ["guardian:authors-advocate", "guardian:continuity-keeper", "guardian:ledger-keeper", "guardian:secrets-guardian"] },
];

/** A room by its id, the old `quality-check` read as the defence of what works. */
export function teamRoomPreset(id: string | undefined): (typeof TEAM_ROOM_PRESETS)[number] | undefined {
  const wanted = id === "quality-check" ? "defence" : id;
  return TEAM_ROOM_PRESETS.find((preset) => preset.id === wanted);
}

/** The voices a consultation asks by default, and the most it may ask. */
export const TEAM_DEFAULT_VOICES = 4;
export const TEAM_MAX_VOICES = 8;

function localizedLanguage(language?: string): "it" | "en" {
  return language?.toLowerCase().startsWith("it") ? "it" : "en";
}

/** The built-in profiles of a family (both families when none is given), in the language asked. */
export function builtinTeamProfiles(language?: string, family?: TeamFamily): TeamProfile[] {
  const lang = localizedLanguage(language);
  return BUILTINS.filter((entry) => !family || entry.family === family).map((entry) => {
    const index = (entry.family === "provocateur" ? PROVOCATEURS : GUARDIANS).indexOf(entry);
    return {
      id: teamProfileId(entry.family, entry.slug),
      slug: entry.slug,
      family: entry.family,
      name: entry[lang].name,
      mandate: entry[lang].mandate,
      temperament: entry[lang].temperament,
      audacity: entry.audacity,
      canonRespect: entry.canonRespect,
      outputFormat: entry.outputFormat,
      domain: entry.domain?.[lang] ?? "",
      secrets: entry.secrets ?? "threshold",
      language: lang,
      enabled: true,
      order: index,
      builtin: true,
      version: TEAM_PROFILE_FORMAT_VERSION,
      workflows: [],
      body: entry[lang].body,
      source: "builtin",
      warnings: [],
    };
  });
}

/** Whether an id is a built-in profile's. */
export function isBuiltinTeamId(id: string): boolean {
  const parsed = parseTeamProfileId(id);
  return Boolean(parsed && !parsed.custom && BUILTIN_TEAM_SLUGS[parsed.family].includes(parsed.key));
}

/** The family of a built-in slug, when it is one (both families never share a slug). */
export function builtinTeamFamilyOf(slug: string): TeamFamily | undefined {
  return TEAM_FAMILIES.find((family) => BUILTIN_TEAM_SLUGS[family].includes(slug));
}

/** A new profile of the author's own in a family, to be filled in. */
export function emptyTeamProfile(family: TeamFamily, language = "en", order = 1000): TeamProfile {
  return {
    id: teamProfileId(family, crypto.randomUUID(), true),
    slug: family === "provocateur" ? "new-provocateur" : "new-guardian",
    family,
    name: "",
    mandate: "",
    temperament: "",
    audacity: family === "provocateur" ? 6 : 3,
    canonRespect: family === "provocateur" ? "flexible" : "faithful",
    outputFormat: family === "provocateur" ? "ideas" : "defence",
    domain: "",
    secrets: "threshold",
    language: localizedLanguage(language),
    enabled: true,
    order,
    builtin: false,
    version: TEAM_PROFILE_FORMAT_VERSION,
    workflows: [],
    body: "",
    warnings: [],
  };
}

/** The field of the profile of a frontmatter key of two words. */
const FIELD_OF_KEY: Record<string, string> = { canon_respect: "canonRespect", output_format: "outputFormat", legacy_id: "legacyId" };

/** The frontmatter keys a profile file has: anything else is kept as `extra`. Both spellings of the keys of two words are read. */
const KNOWN_KEYS = new Set([
  "type", "id", "slug", "name", "mandate", "temperament", "audacity", "canon_respect", "canonRespect", "output_format", "outputFormat",
  "domain", "secrets", "language", "enabled", "order", "builtin", "version", "workflows", "capability", "legacy_id", "legacyId",
]);

/** The folder of a family's files. */
export function teamDirectory(family: TeamFamily): string {
  return TEAM_FAMILY_DIRECTORIES[family];
}

/** The family a file of a book belongs to by its folder (`guardians/x.md` → guardian), or undefined. */
export function teamFamilyOfPath(path: string): TeamFamily | undefined {
  return TEAM_FAMILIES.find((family) => new RegExp(`^${TEAM_FAMILY_DIRECTORIES[family]}/[^/]+\\.md$`).test(path));
}

/**
 * A profile from its file (`provocateurs/<slug>.md`, `guardians/<slug>.md`, or the same text in the account data). It never throws: YAML that cannot
 * be read, a value that is none of the known ones, a number or a switch that is not one, are warnings that name the file, and the value is then the
 * default. A Provocateur that says `secrets: author` is read with `threshold`; an output format of the other family is read with the family's default.
 */
export function parseTeamProfile(family: TeamFamily, slug: string, raw: string, file = `${teamDirectory(family)}/${slug}.md`): TeamProfile {
  const { frontmatter, body, warnings, warn } = readProfileFile(file, raw);
  const pick = (...keys: string[]): unknown => {
    for (const key of keys) if (!isEmptyValue(frontmatter[key])) return frontmatter[key];
    return undefined;
  };
  const text = (fallback: string, ...keys: string[]): string => {
    const value = pick(...keys);
    if (value === undefined) return fallback;
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    warn(`${keys[0]} must be text (${quoted(value)} is not): ${fallback ? `${fallback} is used` : "it is left empty"}`);
    return fallback;
  };
  const choice = <T extends string>(allowed: readonly T[], fallback: T, ...keys: string[]): T => {
    const value = pick(...keys);
    if (value === undefined) return fallback;
    const named = enumValue(value, allowed);
    if (named) return named;
    warn(`${keys[0]} ${quoted(value)} is not one of ${allowed.join(", ")}: ${fallback} is used`);
    return fallback;
  };
  const number = (fallback: number, key: string, clamp?: [number, number]): number => {
    const value = pick(key);
    if (value === undefined) return fallback;
    const parsed = numericValue(value);
    if (parsed === undefined) {
      warn(`${key} ${quoted(value)} is not a number: ${fallback} is used`);
      return fallback;
    }
    return clamp ? clampNumber(parsed, clamp[0], clamp[1]) : parsed;
  };
  const toggle = (fallback: boolean, key: string): boolean => {
    const value = pick(key);
    if (value === undefined) return fallback;
    const parsed = switchValue(value);
    if (parsed === undefined) {
      warn(`${key} ${quoted(value)} is neither yes nor no: ${fallback ? "yes" : "no"} is used`);
      return fallback;
    }
    return parsed;
  };
  const declared = typeof frontmatter.type === "string" ? frontmatter.type.trim().toLowerCase() : "";
  if (declared && declared !== TEAM_FAMILY_FILE_TYPES[family]) warn(`type «${declared}» is not ${TEAM_FAMILY_FILE_TYPES[family]}: the file is read as a ${family} because of its folder`);
  let secrets = choice<TeamSecretsAccess>(["threshold", "author"], "threshold", "secrets");
  if (secrets === "author" && family !== "guardian") {
    warn("secrets: author is for a Guardian only: this Provocateur knows the secrets the text may know (threshold)");
    secrets = "threshold";
  }
  const workflows = readWorkflows(pick("workflows"), warn);
  const capabilityValue = pick("capability");
  const capability = typeof capabilityValue === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(capabilityValue.trim()) ? capabilityValue.trim() : undefined;
  if (capabilityValue !== undefined && !capability) warn(`capability ${quoted(capabilityValue)} is not the name of a task of the AI Router: the family's task is used`);
  const legacyValue = pick("legacy_id", "legacyId");
  const legacyId = typeof legacyValue === "string" && /^wildcard:/.test(legacyValue.trim()) ? legacyValue.trim() : undefined;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) if (!KNOWN_KEYS.has(key)) extra[key] = value;
  const version = number(TEAM_PROFILE_FORMAT_VERSION, "version");
  const fields = [...new Set(Object.keys(frontmatter).filter((key) => KNOWN_KEYS.has(key) && key !== "type" && !isEmptyValue(frontmatter[key])).map((key) => FIELD_OF_KEY[key] ?? key))];
  if (body.trim()) fields.push("body");
  const builtinId = teamProfileId(family, slug);
  const id = text(BUILTIN_TEAM_SLUGS[family].includes(slug) ? builtinId : teamProfileId(family, slug, true), "id");
  const parsedId = parseTeamProfileId(id);
  if (!parsedId || parsedId.family !== family) warn(`id «${id}» is not the id of a ${family}: ${teamProfileId(family, slug, true)} is used`);
  return {
    id: parsedId && parsedId.family === family ? id : teamProfileId(family, slug, true),
    slug,
    family,
    name: text(slug, "name"),
    mandate: text("", "mandate"),
    temperament: text("", "temperament"),
    audacity: number(5, "audacity", [1, 10]),
    canonRespect: choice(TEAM_CANON_RESPECT, "flexible", "canon_respect", "canonRespect"),
    outputFormat: choice<TeamOutputFormat>(TEAM_OUTPUT_FORMATS[family], family === "guardian" ? "defence" : "ideas", "output_format", "outputFormat"),
    domain: text("", "domain"),
    secrets,
    language: text("en", "language"),
    enabled: toggle(true, "enabled"),
    order: number(1000, "order"),
    builtin: toggle(false, "builtin"),
    version: Number.isFinite(version) ? version : TEAM_PROFILE_FORMAT_VERSION,
    workflows,
    ...(capability ? { capability } : {}),
    ...(legacyId ? { legacyId } : {}),
    body: body.trim(),
    ...(Object.keys(extra).length ? { extra } : {}),
    path: file,
    fields,
    warnings,
  };
}

function readWorkflows(value: unknown, warn: (message: string) => void): TeamWorkflow[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
  if (!list) {
    warn(`workflows ${quoted(value)} is not a list: the voice takes part in every workflow`);
    return [];
  }
  const read: TeamWorkflow[] = [];
  for (const entry of list) {
    const named = enumValue(entry, TEAM_WORKFLOWS);
    if (named) {
      if (!read.includes(named)) read.push(named);
    } else warn(`workflows: ${quoted(entry)} is not one of ${TEAM_WORKFLOWS.join(", ")}: it is left out`);
  }
  return read;
}

/**
 * The file of a profile: what `parseTeamProfile` reads, with the keys it did not know written back as they were. `only`: the fields to write (a
 * file that changes a built-in profile in a few fields stays a file of those fields); without it every field is written.
 */
export function serializeTeamProfile(profile: TeamProfile, options: { only?: readonly string[] } = {}): string {
  const all: Record<string, unknown> = {
    type: TEAM_FAMILY_FILE_TYPES[profile.family],
    id: profile.id,
    name: profile.name,
    mandate: profile.mandate,
    temperament: profile.temperament,
    audacity: clampNumber(profile.audacity, 1, 10),
    canon_respect: profile.canonRespect,
    output_format: TEAM_OUTPUT_FORMATS[profile.family].includes(profile.outputFormat) ? profile.outputFormat : TEAM_OUTPUT_FORMATS[profile.family][0],
    domain: profile.domain,
    secrets: profile.family === "guardian" ? profile.secrets : "threshold",
    language: profile.language,
    enabled: profile.enabled,
    order: profile.order,
    builtin: profile.builtin,
    version: Math.max(profile.version || TEAM_PROFILE_FORMAT_VERSION, TEAM_PROFILE_FORMAT_VERSION),
    ...(profile.workflows.length ? { workflows: [...profile.workflows] } : {}),
    ...(profile.capability ? { capability: profile.capability } : {}),
    ...(profile.legacyId ? { legacy_id: profile.legacyId } : {}),
  };
  const keyOf: Record<string, string> = { canonRespect: "canon_respect", outputFormat: "output_format", legacyId: "legacy_id" };
  const kept = options.only ? new Set(["type", "id", "legacy_id", ...options.only.map((field) => keyOf[field] ?? field)]) : null;
  const frontmatter = kept ? Object.fromEntries(Object.entries(all).filter(([key]) => kept.has(key))) : all;
  for (const [key, value] of Object.entries(profile.extra ?? {})) if (!(key in frontmatter) && !KNOWN_KEYS.has(key)) frontmatter[key] = value;
  const body = !kept || kept.has("body") ? profile.body.trim() : "";
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${body}\n`;
}

/** A slug that is a file name: letters, digits and dashes, not starting with a dash, at most 80 characters. */
export function isValidTeamSlug(slug: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N}-]{0,79}$/u.test(slug);
}

/** The file of a profile in a book. */
export function teamProfilePath(profile: Pick<TeamProfile, "slug" | "name" | "family">): string {
  const slug = isValidTeamSlug(profile.slug) ? profile.slug : profile.name.trim() ? slugifyAny(profile.name, profile.family, true) : `${profile.family}-${crypto.randomUUID().slice(0, 8)}`;
  return `${teamDirectory(profile.family)}/${slug}.md`;
}

/** The profile files of a book (both families, or one), from the list of its files. */
export function teamFilePaths(paths: Iterable<string>, family?: TeamFamily): string[] {
  return [...paths].filter((path) => {
    const of = teamFamilyOfPath(path);
    return of !== undefined && (!family || of === family);
  }).sort();
}

/** A book's profile files read into profiles (the family from the folder). */
export function parseTeamFiles(files: ReadonlyArray<{ path: string; content: string }>): TeamProfile[] {
  const read: TeamProfile[] = [];
  for (const file of files) {
    const family = teamFamilyOfPath(file.path);
    if (!family) continue;
    read.push(parseTeamProfile(family, file.path.slice(teamDirectory(family).length + 1, -3), file.content, file.path));
  }
  return read;
}

/** The layers a team is made of, the later changing the earlier by id: the author's account, a saga, the book, and what a run recorded of them. */
export interface TeamLayers {
  account?: readonly TeamProfile[];
  saga?: readonly TeamProfile[];
  book?: readonly TeamProfile[];
}

/**
 * The profiles in force: the built-in ones, then the account's, then the saga's, then the book's, each layer changing a profile of the layers before it
 * by its id (a built-in one stays built-in) and adding its own. Both families, sorted by family (Provocateurs first), then order, then name.
 */
export function mergeTeamProfiles(language: string | undefined, layers: TeamLayers = {}): TeamProfile[] {
  const byId = new Map(builtinTeamProfiles(language).map((profile) => [profile.id, profile]));
  for (const [source, profiles] of [["account", layers.account ?? []], ["saga", layers.saga ?? []], ["book", layers.book ?? []]] as const) {
    for (const profile of profiles) {
      const base = byId.get(profile.id);
      if (base && base.family !== profile.family) continue;
      byId.set(profile.id, base?.builtin ? { ...base, ...ownFields(profile), builtin: true, source } : { ...profile, builtin: false, source });
    }
  }
  return [...byId.values()].sort((a, b) => (a.family === b.family ? 0 : a.family === "provocateur" ? -1 : 1) || a.order - b.order || a.name.localeCompare(b.name));
}

/** What a layer changes of a built-in profile: the fields its file set (`fields`), with what says where it comes from; every field without `fields`. */
function ownFields(profile: TeamProfile): Partial<TeamProfile> {
  if (!profile.fields) return profile;
  const kept = new Set([...profile.fields, "id", "path", "warnings", "extra", "fields", "legacyId"]);
  return Object.fromEntries(Object.entries(profile).filter(([key]) => kept.has(key))) as Partial<TeamProfile>;
}

/** The profiles of one family. */
export function teamFamilyProfiles(team: readonly TeamProfile[], family: TeamFamily): TeamProfile[] {
  return team.filter((profile) => profile.family === family);
}

/** A profile of a team by an id (new or old, `resolveTeamRef`) or a slug of its family. */
export function findTeamProfile(team: readonly TeamProfile[], ref: string, family?: TeamFamily): TeamProfile | undefined {
  const value = ref.trim();
  return team.find((profile) => (!family || profile.family === family) && (profile.id === value || profile.legacyId === value || profile.slug === value));
}

/** Why a voice does not take part in a workflow, or null when it does: off, a file with problems, or not one of its workflows. */
export function teamProfileUnavailability(profile: TeamProfile, workflow?: TeamWorkflow): { code: "disabled" | "invalid" | "workflow"; reason: string } | null {
  if (!profile.enabled) return { code: "disabled", reason: `${profile.name} is turned off.` };
  if (profile.warnings?.length) return { code: "invalid", reason: `${profile.name} has problems in its file: ${profile.warnings[0]}` };
  if (workflow && profile.workflows.length && !profile.workflows.includes(workflow)) return { code: "workflow", reason: `${profile.name} does not take part in the ${workflow} workflow (it takes part in: ${profile.workflows.join(", ")}).` };
  return null;
}

/**
 * The voices a consultation asks: the ids or slugs asked for (a room's, or the author's choice), among the enabled profiles, in the order asked; with none
 * asked, the first enabled ones of the family asked (Provocateurs by default). Never more than `max` (at most `TEAM_MAX_VOICES`), and each voice once.
 */
export function pickTeamVoices(team: readonly TeamProfile[], input: { ids?: readonly string[]; preset?: string; family?: TeamFamily; max?: number; workflow?: TeamWorkflow } = {}): TeamProfile[] {
  const max = Math.max(1, Math.min(TEAM_MAX_VOICES, Math.round(input.max ?? TEAM_DEFAULT_VOICES)));
  const usable = team.filter((profile) => !teamProfileUnavailability(profile, input.workflow));
  const asked = input.ids?.length ? input.ids : input.preset ? teamRoomPreset(input.preset)?.ids : undefined;
  if (asked?.length) {
    const chosen: TeamProfile[] = [];
    for (const ref of asked) {
      const profile = findTeamProfile(usable, ref);
      if (profile && !chosen.includes(profile)) chosen.push(profile);
    }
    return chosen.slice(0, max);
  }
  const family = input.family ?? "provocateur";
  return usable.filter((profile) => profile.family === family).slice(0, max);
}

/** The router's task a voice is asked through: its own when it names one, else its family's. */
export function teamCapabilityOf(profile: Pick<TeamProfile, "family" | "capability">): string {
  return profile.capability?.trim() || TEAM_FAMILY_CAPABILITIES[profile.family];
}

/** The temperature of a voice's calls, from its audacity (0.4 at 1, about 1 at 10). */
export function teamTemperatureOf(profile: Pick<TeamProfile, "audacity">): number {
  return Math.round(Math.min(1.1, 0.4 + clampNumber(profile.audacity, 1, 10) * 0.06) * 100) / 100;
}

/**
 * The version and hash of a profile as a run records it (§3: «partecipanti e versioni profili»): the format version, and a hash of what the voice is
 * (every field that reaches its prompt or its call), so that a run can say which profile it used and whether it changed since.
 */
export async function teamProfileFingerprint(profile: TeamProfile): Promise<{ id: string; version: number; hash: string }> {
  const essence = JSON.stringify([profile.id, profile.family, profile.name, profile.mandate, profile.temperament, profile.audacity, profile.canonRespect, profile.outputFormat, profile.domain, profile.secrets, profile.language, profile.workflows, profile.capability ?? "", profile.body]);
  return { id: profile.id, version: profile.version || TEAM_PROFILE_FORMAT_VERSION, hash: (await sha256Hex(essence)).slice(0, 16) };
}

const CANON_RESPECT_RULE: Record<TeamCanonRespect, string> = {
  faithful: "Respect the canon: propose only inside what the book already established.",
  flexible: "You may bend the canon where it helps, and say what each proposal would change in it.",
  subversive: "You may propose to change the canon itself (premises, roles, facts) when the story gains; say exactly what would change and what it would cost.",
};

const OUTPUT_FORMAT_RULE: Record<TeamOutputFormat, string> = {
  ideas: "Give ideas: each one concrete, actionable, specific to this text.",
  objections: "Give objections: the strongest case against each choice, each with what would answer it.",
  questions: "Give questions: the simple ones the text raises and does not answer, each with what its answer would change.",
  constraints: "Give constraints to write under: each with what it would force into the open.",
  defence: "Give your defence: what must stay and why (with where it is), what you contest (a proposal or a change of the version, with the reason and the evidence), and the coherent improvements you propose.",
  connections: "Give connections: the setups, clues, callbacks and payoffs that would tie the story together (where each is planted and where it pays off), and the threads a version would leave hanging.",
};

const FAMILY_STANCE: Record<TeamFamily, string> = {
  provocateur: "You are a Provocateur of the editorial team: divergent thinking, bold ideas, broken clichés, radical alternatives when the story gains. You propose; you never decide.",
  guardian: "You are a Guardian of the editorial team: you defend and enhance what works, you contest the changes that would make the work worse (the Provocateurs' ideas too, when you are given them), and you propose coherent innovations. You are not merely conservative, and you are not an auditor: the auditors check criteria with evidence and give findings; you take part creatively and never give findings.",
};

/** The part of a prompt that is the persona: who it is, the stance of its family, and how it gives what it gives. */
export function teamPersonaPrompt(profile: TeamProfile): string {
  const audacity = clampNumber(profile.audacity, 1, 10);
  return [
    `You are «${profile.name}», a ${profile.family === "guardian" ? "Guardian" : "Provocateur"} of the editorial team.`,
    FAMILY_STANCE[profile.family],
    profile.mandate ? `Mandate: ${profile.mandate}` : "",
    profile.temperament ? `Temperament: ${profile.temperament}` : "",
    profile.domain.trim() ? `Domain: ${profile.domain.trim()}` : "",
    `Audacity: ${audacity}/10 (${audacity >= 8 ? "go far, the unexpected is welcome" : audacity >= 5 ? "bold but grounded" : "prudent and precise"}).`,
    CANON_RESPECT_RULE[profile.canonRespect],
    OUTPUT_FORMAT_RULE[profile.outputFormat],
    profile.body.trim(),
  ].filter(Boolean).join("\n");
}

/** The keys this version does not know, for a host that shows the extra ones as they are. */
export function teamExtraKeys(profile: TeamProfile): string[] {
  return isMapping(profile.extra) ? Object.keys(profile.extra) : [];
}
