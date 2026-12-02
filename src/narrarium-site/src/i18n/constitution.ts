import constitutionEn from "@/i18n/locales/constitution.en";
import constitutionIt from "@/i18n/locales/constitution.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Constitution («Costituzione narrativa») in the Bible travel with its section: importing this module adds them to the shared i18next instance. */
registerTranslations(constitutionEn, constitutionIt);
