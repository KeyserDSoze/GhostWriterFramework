import coreEn from "@/i18n/locales/copilotScopes.core.en";
import coreIt from "@/i18n/locales/copilotScopes.core.it";
import appEn from "@/i18n/locales/copilotScopes.app.en";
import appIt from "@/i18n/locales/copilotScopes.app.it";
import bookEn from "@/i18n/locales/copilotScopes.book.en";
import bookIt from "@/i18n/locales/copilotScopes.book.it";
import planningEn from "@/i18n/locales/copilotScopes.planning.en";
import planningIt from "@/i18n/locales/copilotScopes.planning.it";
import teamEn from "@/i18n/locales/copilotScopes.team.en";
import teamIt from "@/i18n/locales/copilotScopes.team.it";
import team2En from "@/i18n/locales/copilotScopes.team2.en";
import team2It from "@/i18n/locales/copilotScopes.team2.it";
import uiEn from "@/i18n/locales/copilotScopes.ui.en";
import uiIt from "@/i18n/locales/copilotScopes.ui.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/**
 * The texts of the Copilot's scopes (what it is for on each page) travel with its panel: importing this module adds them to the shared i18next instance. The core
 * has the shared words; each work package keeps the scopes it owns in its own group file, so that no two of them edit the same text.
 */
registerTranslations(coreEn, coreIt);
registerTranslations(uiEn, uiIt);
registerTranslations(planningEn, planningIt);
registerTranslations(teamEn, teamIt);
registerTranslations(team2En, team2It);
registerTranslations(bookEn, bookIt);
registerTranslations(appEn, appIt);
