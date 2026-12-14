import voiceEn, { voicePhrasesEn, type VoicePhrase, type VoicePhraseGroup } from "@/i18n/locales/voice.en";
import voiceIt, { voicePhrasesIt } from "@/i18n/locales/voice.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the voice dialogue travel with the voice panel: the boot path never imports this module. */
registerTranslations(voiceEn, voiceIt);

export type { VoicePhrase, VoicePhraseGroup };
export const VOICE_PHRASE_GROUPS: readonly VoicePhraseGroup[] = ["wait", "still", "tool", "decide", "ack"];

/** The phrases of a group in the language of the turn (anything but Italian is English). */
export function voicePhrases(language: string, group: VoicePhraseGroup): readonly VoicePhrase[] {
  return (language.toLowerCase().startsWith("it") ? voicePhrasesIt : voicePhrasesEn)[group];
}
