import createDialogsEn from "@/i18n/locales/createDialogs.en";
import createDialogsIt from "@/i18n/locales/createDialogs.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the dialogs that create a chapter or an entry of the canon travel with them: the app entry does not carry them. Importing this module adds them to the shared i18next instance. */
registerTranslations(createDialogsEn, createDialogsIt);
