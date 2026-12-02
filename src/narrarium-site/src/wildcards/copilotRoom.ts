import { isItalian, loadBookSnapshot, type TeamFamily, type TeamProfile, type TeamRoomPresetId } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { AssistantMessage } from "@/assistant/store";
import { openWildcardsDialog, type WildcardsTarget } from "@/store/wildcardsDialogStore";
import type { AppSettings, BookEntry } from "@/types/settings";
import { consultBookRoom } from "@/wildcards/roomRunner";
import { roomTranscript } from "@/wildcards/roomText";
import { loadTeamLayers } from "@/team/teamFiles";
import type { BookStructure } from "@/types/book";

/**
 * «What do the Provocateurs think of this chapter?»: the Copilot asks the editorial team about the chapter or the scene it is on, with the tool of a family
 * (`ask-provocateurs`, `ask-guardians`) and the voices the request names (voices by name, a pre-mortem, the Guardians; else the family's room: the creative
 * room of the Provocateurs, the defence of the Guardians). Their answers are in the chat, each as its own character, and
 * in the table of the ideas, where the author accepts or skips them and applies them in one go: nothing is applied by the answer itself.
 */

export interface CopilotRoomInput {
  prompt: string;
  settings: AppSettings;
  book: BookEntry;
  branch: string;
  structure: BookStructure | null;
  token: string;
  accountScope: string | null;
  signal?: AbortSignal;
  onText?: (text: string) => void;
  /** The chapter (its slug) and the scene (its slug) the request is about, as the Copilot resolved them. */
  chapterSlug?: string;
  paragraphSlug?: string;
  /** The family the tool asks (the Provocateurs by default). */
  family?: TeamFamily;
}

// The Guardians, by their name (the old «sentinels» too) or what they do: the defence of what works.
const GUARDIANS = /(?<![\p{L}])(?:guardian[is]?|guardian[oi]|sentinel(?:s|le|la)?|defen[cs]e|difes[ao]|difend\p{L}*|controll[io] di qualit[àa]|quality check|continuit[yà]|spoiler)(?![\p{L}])/iu;
const PRE_MORTEM = /(?<![\p{L}])(?:pre-?mortem|devil'?s advocate|avvocato del diavolo|why (?:it|the book) (?:will )?fail|perch[ée] (?:il libro )?fallir)/iu;

/** The voices a request names: voices by name, else a room its words say, else the room of the family asked (the creative room of the Provocateurs by default). */
export function voicesOfPrompt(prompt: string, room: readonly TeamProfile[], family: TeamFamily = "provocateur"): { voices?: string[]; preset?: TeamRoomPresetId; family?: TeamFamily } {
  const lower = prompt.toLowerCase();
  const named = room.filter((profile) => profile.enabled && profile.name.trim().length > 3 && lower.includes(profile.name.toLowerCase().replace(/^(the|il|lo|la|l'|i|gli|le)\s+/i, "")));
  if (named.length) return { voices: named.map((profile) => profile.id) };
  if (family === "guardian" || GUARDIANS.test(prompt)) return { preset: "defence", family: "guardian" };
  if (PRE_MORTEM.test(prompt)) return { preset: "pre-mortem" };
  return { preset: "creative-room" };
}

function reply(text: string): AssistantMessage {
  return { id: crypto.randomUUID(), role: "assistant", text };
}

export async function askTeamFromPrompt(input: CopilotRoomInput): Promise<AssistantMessage> {
  const italian = isItalian(input.structure?.language || input.settings.ui.language);
  if (!input.chapterSlug) return reply(italian ? "Apri un capitolo o una scena, o nominali, per chiedere ai Provocatori e ai Guardiani." : "Open a chapter or a scene, or name one, to ask the Provocateurs and the Guardians.");
  const store = createBrowserBookStore(input.book, input.branch);
  const snapshot = await loadBookSnapshot(store);
  const chapter = snapshot.chapters.find((entry) => entry.slug === input.chapterSlug);
  if (!chapter) return reply(italian ? "Non trovo questo capitolo nel libro." : "This chapter is not in the book.");
  const paragraph = input.paragraphSlug ? chapter.paragraphs.find((entry) => entry.slug === input.paragraphSlug) : undefined;
  const { team: room } = await loadTeamLayers({ settings: input.settings, language: input.structure?.language || input.settings.ui.language, book: input.book, branch: input.branch });
  const choice = voicesOfPrompt(input.prompt, room, input.family);
  const result = await consultBookRoom({
    settings: input.settings,
    book: input.book,
    branch: input.branch,
    accountScope: input.accountScope,
    snapshot,
    panel: room,
    target: paragraph ? { kind: "paragraph", chapter: chapter.number, paragraph: paragraph.number } : { kind: "chapter", chapter: chapter.number },
    ...choice,
    question: input.prompt,
    by: "copilot",
    ...(input.signal ? { signal: input.signal } : {}),
    onVoice: (event) => input.onText?.(`**${event.name}**: ${event.status}`),
  });
  const target: WildcardsTarget = paragraph ? { kind: "paragraph", chapter: chapter.slug, paragraph: paragraph.slug } : { kind: "chapter", chapter: chapter.slug };
  // The table of the ideas opens with the answer: there the author accepts or skips them, and applies them in one go.
  if (result.ideas.length) openWildcardsDialog({ bookId: input.book.id, target, result, question: input.prompt });
  const next = result.ideas.length
    ? (italian ? "Le idee sono anche nella tabella che si è aperta: lì le accetti o le scarti, e le applichi in una volta." : "The ideas are also in the table that opened: accept or skip them there, and apply them in one go.")
    : (italian ? "Nessuna voce ha dato un'idea: prova altre voci, o chiedi più tardi." : "No voice gave an idea: try other voices, or ask again later.");
  return reply(`${roomTranscript(result, italian)}\n\n${next}`);
}
