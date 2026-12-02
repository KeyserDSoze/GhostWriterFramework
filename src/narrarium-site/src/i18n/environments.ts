import environmentsEn from "@/i18n/locales/environments.en";
import environmentsIt from "@/i18n/locales/environments.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/**
 * The texts of the three environments (the hubs of Scripting and Writing, the consolidation of the Synopsis, the persistent instructions) are bundled with
 * the pages that show them: the app entry does not carry them. The menu labels and the switcher's are the entry's (`nav.*`).
 */
registerTranslations(environmentsEn, environmentsIt);
