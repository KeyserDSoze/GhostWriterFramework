import memoryEn from "@/i18n/locales/memory.en";
import memoryIt from "@/i18n/locales/memory.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the editorial memory (the planning view «Memory») and of the ChangeSets of the Studio travel with them: importing this module adds them to the shared i18next instance. */
registerTranslations(memoryEn, memoryIt);
