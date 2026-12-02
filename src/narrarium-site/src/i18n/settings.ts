import settingsEn from "@/i18n/locales/settings.en";
import settingsIt from "@/i18n/locales/settings.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the settings pages and of the fields they share with other views travel with them: the app entry keeps only what the sidebar and the shell show. Importing this module adds them to the shared i18next instance; the `settings.*` texts the entry has stay as they are. */
registerTranslations(settingsEn, settingsIt);
