import coreEn from "@/i18n/locales/copilotScopes.core.en";
import coreIt from "@/i18n/locales/copilotScopes.core.it";
import uiEn from "@/i18n/locales/copilotScopes.ui.en";
import uiIt from "@/i18n/locales/copilotScopes.ui.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The few texts of the Copilot's scopes that the shell needs before the panel opens (the launcher's pill and shortcut hint); the rest comes with `@/i18n/copilotScopes`. */
registerTranslations(coreEn, coreIt);
registerTranslations(uiEn, uiIt);
