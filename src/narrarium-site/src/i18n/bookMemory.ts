import bookMemoryEn from "@/i18n/locales/bookMemory.en";
import bookMemoryIt from "@/i18n/locales/bookMemory.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the book memory page travel with its components: importing this module adds them to the shared i18next instance. */
registerTranslations(bookMemoryEn, bookMemoryIt);
