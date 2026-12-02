import scriptEditorEn from "@/i18n/locales/scriptEditor.en";
import scriptEditorIt from "@/i18n/locales/scriptEditor.it";
import { registerTranslations } from "@/i18n/lazyBundles";

/**
 * The texts of the Script editor travel with the views that show it (the script of a scene, and the Scripting area): importing this module adds them
 * to the shared i18next instance; the app entry does not carry them.
 */
registerTranslations(scriptEditorEn, scriptEditorIt);
