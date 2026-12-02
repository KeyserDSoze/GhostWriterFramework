import repoStatusEn from "@/i18n/locales/repoStatus.en";
import repoStatusIt from "@/i18n/locales/repoStatus.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the status of a book's repository (its dialog and the token's card) travel with them: the app entry keeps only what the top bar and the menus show. Importing this module adds them to the shared i18next instance. */
registerTranslations(repoStatusEn, repoStatusIt);
