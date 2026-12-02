import copilotToolsEn from "@/i18n/locales/copilotTools.en";
import copilotToolsIt from "@/i18n/locales/copilotTools.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Copilot's tools (the cards of the panel and their settings) travel with the views that show them: the app entry does not carry them. Importing this module adds them to the shared i18next instance. */
registerTranslations(copilotToolsEn, copilotToolsIt);
