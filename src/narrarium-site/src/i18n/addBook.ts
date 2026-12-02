import addBookEn from "@/i18n/locales/addBook.en";
import addBookIt from "@/i18n/locales/addBook.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page that adds a book travel with it: the app entry does not carry them. Importing this module adds them to the shared i18next instance. */
registerTranslations(addBookEn, addBookIt);
