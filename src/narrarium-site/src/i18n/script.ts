import scriptEn from "@/i18n/locales/script.en";
import scriptIt from "@/i18n/locales/script.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Script of a scene in its workspace and of the dialog that adds an entry of the canon from it travel with them: the app entry does not carry them (the Script editor has its own, `@/i18n/scriptEditor`). Importing this module adds them to the shared i18next instance. */
registerTranslations(scriptEn, scriptIt);
