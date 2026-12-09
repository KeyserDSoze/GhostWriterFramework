import pilotEn from "@/i18n/locales/pilot.en";
import pilotIt from "@/i18n/locales/pilot.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the pilot travel with the Autopilot page and its dialogs: neither the app entry nor the shell carries them. The labels and the headlines of the actions are the engine's (`pilotNext`), in both languages. */
registerTranslations(pilotEn, pilotIt);
