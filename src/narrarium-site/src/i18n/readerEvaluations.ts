import readerEvaluationsEn from "@/i18n/locales/readerEvaluations.en";
import readerEvaluationsIt from "@/i18n/locales/readerEvaluations.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the readers' evaluations (their page and the evaluation shown beside a text) travel with the views that show them: the app entry keeps only the items of the menus. Importing this module adds them to the shared i18next instance. */
registerTranslations(readerEvaluationsEn, readerEvaluationsIt);
