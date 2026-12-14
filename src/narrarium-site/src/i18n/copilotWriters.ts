import copilotWritersEn from "@/i18n/locales/copilotWriters.en";
import copilotWritersIt from "@/i18n/locales/copilotWriters.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The words of the Copilot's immediate writers travel with the assistant (they are loaded with its service, never with the app shell): importing this module adds them to the shared i18next instance. */
registerTranslations(copilotWritersEn, copilotWritersIt);
