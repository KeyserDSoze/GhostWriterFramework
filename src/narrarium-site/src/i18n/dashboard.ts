import dashboardEn from "@/i18n/locales/dashboard.en";
import dashboardIt from "@/i18n/locales/dashboard.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the dashboard of a book travel with its page: the app entry keeps only the item of the menu. Importing this module adds them to the shared i18next instance. */
registerTranslations(dashboardEn, dashboardIt);
