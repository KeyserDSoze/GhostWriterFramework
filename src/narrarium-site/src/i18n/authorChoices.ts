import authorChoicesEn from "@/i18n/locales/authorChoices.en";
import authorChoicesIt from "@/i18n/locales/authorChoices.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the director's questions to the author («Choices from the director»): the setting and the panel that asks. Importing this module adds them to the shared i18next instance. */
registerTranslations(authorChoicesEn, authorChoicesIt);
