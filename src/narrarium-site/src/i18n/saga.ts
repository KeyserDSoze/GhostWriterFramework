import sagaEn from "@/i18n/locales/saga.en";
import sagaIt from "@/i18n/locales/saga.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/** The texts of the sagas travel with the pages that show them (the library, the page of a saga, the creation, the badge of a volume): importing this module adds them to the shared i18next instance. */
registerTranslations(sagaEn, sagaIt);
