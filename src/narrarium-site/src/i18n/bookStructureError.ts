import bookStructureErrorEn from "@/i18n/locales/bookStructureError.en";
import bookStructureErrorIt from "@/i18n/locales/bookStructureError.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the notice of a book whose structure cannot be read travel with it: the app entry does not carry them. Importing this module adds them to the shared i18next instance. */
registerTranslations(bookStructureErrorEn, bookStructureErrorIt);
