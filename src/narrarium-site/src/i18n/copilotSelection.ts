import copilotSelectionEn from "@/i18n/locales/copilotSelection.en";
import copilotSelectionIt from "@/i18n/locales/copilotSelection.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Copilot's items of the menu of a selection travel with that menu's extension: importing this module adds them to the shared i18next instance. */
registerTranslations(copilotSelectionEn, copilotSelectionIt);
