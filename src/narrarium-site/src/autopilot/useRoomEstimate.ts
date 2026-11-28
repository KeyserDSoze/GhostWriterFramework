import { useTranslation } from "react-i18next";
import { formatCount } from "@/autopilot/format";
import { autopilotRoomEstimate } from "@/autopilot/wildcardsEstimate";
import { useMoney } from "@/costs/useMoney";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * What one consultation of the room of the wildcards costs a run, in words, for a switch of a dialog that turns it on (`autopilotRoomEstimate`): its calls and their cost with the
 * models of this browser, or only its calls for a book on the personal server, which prices them with its own. `null` while the room is off or the book has no chapter to size it.
 */
export function useRoomEstimateText(input: { on: boolean; voices: number; chapters: number; server: boolean }): string | null {
  const { t } = useTranslation();
  const money = useMoney();
  const settings = useSettingsStore((current) => current.settings);
  if (!input.on || input.chapters <= 0) return null;
  const room = autopilotRoomEstimate(settings, { voices: input.voices, chapters: input.chapters });
  const calls = `${formatCount(room.calls.min)}–${formatCount(room.calls.max)}`;
  if (input.server) return t("autopilot.review.wildcards.estimateServer", { voices: input.voices, calls });
  if (!room.cost) return t("autopilot.review.wildcards.estimateNoPrice", { voices: input.voices, calls });
  const cost = `${money.amount(room.cost.min, room.cost.currency, { zero: "amount" })}–${money.amount(room.cost.max, room.cost.currency, { zero: "amount" })}`;
  return t("autopilot.review.wildcards.estimate", { voices: input.voices, calls, cost });
}
