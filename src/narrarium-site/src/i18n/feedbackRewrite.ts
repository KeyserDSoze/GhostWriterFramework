import feedbackRewriteEn from "@/i18n/locales/feedbackRewrite.en";
import feedbackRewriteIt from "@/i18n/locales/feedbackRewrite.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the rewrite from the readers' feedback travel with its dialog and the readers' page: the app entry keeps only the items of the menus that start it. Importing this module adds them to the shared i18next instance. */
registerTranslations(feedbackRewriteEn, feedbackRewriteIt);
