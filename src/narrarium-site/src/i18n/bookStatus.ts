import bookStatusEn from "@/i18n/locales/bookStatus.en";
import bookStatusIt from "@/i18n/locales/bookStatus.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The words of the one status of a book travel with the component that shows it (the Autopilot page and dock, the Studio overview). */
registerTranslations(bookStatusEn, bookStatusIt);
