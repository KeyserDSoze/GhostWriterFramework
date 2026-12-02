import customActionsEn from "@/i18n/locales/customActions.en";
import customActionsIt from "@/i18n/locales/customActions.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page of the custom actions travel with it: the app entry keeps only what the menus and the runner of an action show. Importing this module adds them to the shared i18next instance. */
registerTranslations(customActionsEn, customActionsIt);
