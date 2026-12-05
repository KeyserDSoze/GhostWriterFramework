import editorialTemplatesEn from "@/i18n/locales/editorialTemplates.en";
import editorialTemplatesIt from "@/i18n/locales/editorialTemplates.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the run presets (the page, the picker of the launcher, «Use a preset» of the autopilot) travel with the views that show them: importing this module adds them to the shared i18next instance. */
registerTranslations(editorialTemplatesEn, editorialTemplatesIt);
