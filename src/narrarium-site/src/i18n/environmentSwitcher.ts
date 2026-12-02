import environmentSwitcherEn from "@/i18n/locales/environmentSwitcher.en";
import environmentSwitcherIt from "@/i18n/locales/environmentSwitcher.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the switcher of the environments travel with it (it loads only on the pages of an environment): not in the app's entry. */
registerTranslations(environmentSwitcherEn, environmentSwitcherIt);
