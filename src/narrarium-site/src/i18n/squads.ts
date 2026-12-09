import squadsEn from "@/i18n/locales/squads.en";
import squadsIt from "@/i18n/locales/squads.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the squads travel with the Squads page, the round explainer and the Team page: neither the app entry nor the shell carries them. */
registerTranslations(squadsEn, squadsIt);
