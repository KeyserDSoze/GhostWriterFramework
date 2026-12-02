import readerPersonasEn from "@/i18n/locales/readerPersonas.en";
import readerPersonasIt from "@/i18n/locales/readerPersonas.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the readers' profiles travel with the views that show them: the app entry keeps only the items of the menus. Importing this module adds them to the shared i18next instance. */
registerTranslations(readerPersonasEn, readerPersonasIt);
