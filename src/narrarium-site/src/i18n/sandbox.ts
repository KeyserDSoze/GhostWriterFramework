import sandboxEn from "@/i18n/locales/sandbox.en";
import sandboxIt from "@/i18n/locales/sandbox.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the alternatives of a book (the list in the Studio and the view inside one) travel with them: importing this module adds them to the shared i18next instance. */
registerTranslations(sandboxEn, sandboxIt);
