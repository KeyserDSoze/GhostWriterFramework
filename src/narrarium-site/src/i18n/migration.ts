import migrationEn from "@/i18n/locales/migration.en";
import migrationIt from "@/i18n/locales/migration.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page that moves the data of the account travel with it: the app entry keeps only the notice of the top bar. Importing this module adds them to the shared i18next instance. */
registerTranslations(migrationEn, migrationIt);
