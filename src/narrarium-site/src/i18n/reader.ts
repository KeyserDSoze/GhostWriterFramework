import readerEn from "@/i18n/locales/reader.en";
import readerIt from "@/i18n/locales/reader.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the reader of a book (its preview, its settings and its part of the export) travel with the views that show them: the app entry keeps only the items of the menus. Importing this module adds them to the shared i18next instance. */
registerTranslations(readerEn, readerIt);
