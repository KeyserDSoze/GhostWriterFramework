import bookSettingsEn from "@/i18n/locales/bookSettings.en";
import bookSettingsIt from "@/i18n/locales/bookSettings.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the settings of a book travel with its page and its tabs: the app entry does not carry them. Importing this module adds them to the shared i18next instance, with the texts of the tabs (`@/i18n/bookSettingsTabs`, `@/i18n/bookGithub`). */
registerTranslations(bookSettingsEn, bookSettingsIt);
