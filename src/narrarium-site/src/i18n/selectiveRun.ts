import selectiveRunEn from "@/i18n/locales/selectiveRun.en";
import selectiveRunIt from "@/i18n/locales/selectiveRun.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of «Work on chosen units» travel with its tab: not in the app's entry, not in the page of the configuration until the tab is drawn. */
registerTranslations(selectiveRunEn, selectiveRunIt);
