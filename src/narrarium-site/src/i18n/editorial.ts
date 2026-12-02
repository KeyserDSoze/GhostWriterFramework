import editorialEn from "@/i18n/locales/editorial.en";
import editorialIt from "@/i18n/locales/editorial.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the editorial runs (the list in the Studio, the launcher and the detail of a run) travel with them: importing this module adds them to the shared i18next instance. */
registerTranslations(editorialEn, editorialIt);
