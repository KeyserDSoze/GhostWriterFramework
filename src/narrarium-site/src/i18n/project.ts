import projectEn from "@/i18n/locales/project.en";
import projectIt from "@/i18n/locales/project.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the projects travel with the pages that show them (a project's card in the library, its page, the page that adds a book to it): importing this module adds them to the shared i18next instance. */
registerTranslations(projectEn, projectIt);
