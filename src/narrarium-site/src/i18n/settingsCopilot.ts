import settingsCopilotEn from "@/i18n/locales/settingsCopilot.en";
import settingsCopilotIt from "@/i18n/locales/settingsCopilot.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Copilot's two changes of the author's settings (a task's route, the pilot's plan) travel with the Copilot: importing this module adds them to the shared i18next instance. */
registerTranslations(settingsCopilotEn, settingsCopilotIt);
