import compareEn from "@/i18n/locales/compare.en";
import compareIt from "@/i18n/locales/compare.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the comparison of drafts (the Synopsis in the Studio, the prose of a chapter) travel with its components: importing this module adds them to the shared i18next instance. */
registerTranslations(compareEn, compareIt);
