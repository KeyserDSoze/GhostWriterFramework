import versionActionsEn from "@/i18n/locales/versionActions.en";
import versionActionsIt from "@/i18n/locales/versionActions.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the universal comparison's actions (the action bar, merge, regenerate, ask the readers, provenance) travel with its components: importing this module adds them to the shared i18next instance. */
registerTranslations(versionActionsEn, versionActionsIt);
