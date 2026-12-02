import writingEn from "@/i18n/locales/writing.en";
import writingIt from "@/i18n/locales/writing.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Writing environment's requests to the Ghostwriter travel with its components: importing this module adds them to the shared i18next instance. */
registerTranslations(writingEn, writingIt);
