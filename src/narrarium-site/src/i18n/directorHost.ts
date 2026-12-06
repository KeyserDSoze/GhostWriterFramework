import directorHostEn from "@/i18n/locales/directorHost.en";
import directorHostIt from "@/i18n/locales/directorHost.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The words of the choice of where the Director works (both of its dialogs): they travel with the component, so that neither dialog needs the autopilot bundle for it. */
registerTranslations(directorHostEn, directorHostIt);
