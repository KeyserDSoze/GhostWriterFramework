import assistantEn from "@/i18n/locales/assistant.en";
import assistantIt from "@/i18n/locales/assistant.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Copilot's panel and of the page of the saved chats travel with them: the app entry keeps only what the shell shows (the Copilot's button). Importing this module adds them to the shared i18next instance. */
registerTranslations(assistantEn, assistantIt);
