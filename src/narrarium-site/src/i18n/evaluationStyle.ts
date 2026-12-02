import evaluationStyleEn from "@/i18n/locales/evaluationStyle.en";
import evaluationStyleIt from "@/i18n/locales/evaluationStyle.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page of the evaluation style travel with it: the app entry keeps only the item of the menu. Importing this module adds them to the shared i18next instance. */
registerTranslations(evaluationStyleEn, evaluationStyleIt);
