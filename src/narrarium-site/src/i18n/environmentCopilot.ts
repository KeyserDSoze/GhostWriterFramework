import environmentCopilotEn from "@/i18n/locales/environmentCopilot.en";
import environmentCopilotIt from "@/i18n/locales/environmentCopilot.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the Copilot's tools of the three environments travel with the Copilot and its tools' settings: importing this module adds them to the shared i18next instance. */
registerTranslations(environmentCopilotEn, environmentCopilotIt);
