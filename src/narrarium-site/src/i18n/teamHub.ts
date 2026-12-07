import teamHubEn from "@/i18n/locales/teamHub.en";
import teamHubIt from "@/i18n/locales/teamHub.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Team page travel with it: neither the app entry nor the shell carries them. */
registerTranslations(teamHubEn, teamHubIt);
