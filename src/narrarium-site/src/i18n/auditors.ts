import auditorsEn from "@/i18n/locales/auditors.en";
import auditorsIt from "@/i18n/locales/auditors.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Auditors page and of the Audit with auditors travel with them: importing this module adds them to the shared i18next instance. */
registerTranslations(auditorsEn, auditorsIt);
