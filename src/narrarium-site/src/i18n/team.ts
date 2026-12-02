import teamEn from "@/i18n/locales/team.en";
import teamIt from "@/i18n/locales/team.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/**
 * The texts of the editorial team's Provocateurs and Guardians: their pages, the consultation and the table of its ideas import them, so neither the app
 * entry nor the shell carries them.
 */
registerTranslations(teamEn, teamIt);
