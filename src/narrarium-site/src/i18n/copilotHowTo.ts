import copilotHowToEn from "@/i18n/locales/copilotHowTo.en";
import copilotHowToIt from "@/i18n/locales/copilotHowTo.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The words of «how do I…?» travel with the Copilot's tool that answers it (never with the app shell): importing this module adds them to the shared i18next instance. */
registerTranslations(copilotHowToEn, copilotHowToIt);
