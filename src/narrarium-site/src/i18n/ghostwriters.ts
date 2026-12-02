import ghostwritersEn from "@/i18n/locales/ghostwriters.en";
import ghostwritersIt from "@/i18n/locales/ghostwriters.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the page of the Ghostwriters travel with it: the app entry keeps only the items of the menus. Importing this module adds them to the shared i18next instance. */
registerTranslations(ghostwritersEn, ghostwritersIt);
