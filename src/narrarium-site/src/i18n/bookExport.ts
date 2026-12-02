import bookExportEn from "@/i18n/locales/bookExport.en";
import bookExportIt from "@/i18n/locales/bookExport.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the export of a book (`export.*`: its page, its dialog, its settings and the folders of the drives) travel with the views that show them: the app entry keeps only the item of the menu. Importing this module adds them to the shared i18next instance. */
registerTranslations(bookExportEn, bookExportIt);
