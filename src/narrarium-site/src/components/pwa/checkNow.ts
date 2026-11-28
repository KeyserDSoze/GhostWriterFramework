import type { TFunction } from "i18next";
import { describeCheck, retryOf } from "@/components/pwa/updateWords";
import { toast } from "@/components/ui/use-toast";
import { checkForUpdates } from "@/pwaManager";
import { useAppUpdateStore } from "@/store/appUpdateStore";

/** The check for updates by hand, from the menu: it runs now and answers in words, in a message; the page «App and updates» says more. */
export async function checkForUpdatesAndSay(t: TFunction): Promise<void> {
  const result = await checkForUpdates({ manual: true });
  toast({ title: t("pwaUpdate.menuCheck"), description: describeCheck(t, result, retryOf(useAppUpdateStore.getState().retry, Date.now())) });
}
