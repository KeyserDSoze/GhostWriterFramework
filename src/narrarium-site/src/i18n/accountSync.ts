import accountSyncEn from "@/i18n/locales/accountSync.en";
import accountSyncIt from "@/i18n/locales/accountSync.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page Account & Sync and of its dialogs travel with them: the app entry keeps only the indicator of the sync and the errors of the connections that the shell shows. Importing this module adds them to the shared i18next instance. */
registerTranslations(accountSyncEn, accountSyncIt);
