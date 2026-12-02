import scriptingEn from "@/i18n/locales/scripting.en";
import scriptingIt from "@/i18n/locales/scripting.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/**
 * The texts of the Scripting area (the chapter's page, its proposals, the comparison, the evaluations, the block actions) travel with its views: importing
 * this module adds them to the shared i18next instance; the app entry does not carry them.
 */
registerTranslations(scriptingEn, scriptingIt);
