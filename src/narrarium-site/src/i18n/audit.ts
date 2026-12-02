import auditEn from "@/i18n/locales/audit.en";
import auditIt from "@/i18n/locales/audit.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Audit (its page, the findings and the auditors' editor) travel with the views that show them: the app entry keeps only the items of the menus. Importing this module adds them to the shared i18next instance. */
registerTranslations(auditEn, auditIt);
