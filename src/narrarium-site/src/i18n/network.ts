import networkEn from "@/i18n/locales/network.en";
import networkIt from "@/i18n/locales/network.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Network of a book (the planning view and the panel of a chapter) travel with it: importing this module adds them to the shared i18next instance. */
registerTranslations(networkEn, networkIt);
