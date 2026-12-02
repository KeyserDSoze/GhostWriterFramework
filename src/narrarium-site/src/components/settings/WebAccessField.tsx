import { useId } from "react";
import { useTranslation } from "react-i18next";
import { modelBrowsesWeb } from "narrarium-engine";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChatModel } from "@/types/settings";
import "@/i18n/webAccess";

type WebAccessChoice = "auto" | "native" | "none";
const CHOICES: readonly WebAccessChoice[] = ["auto", "native", "none"];

/**
 * The author's word on whether a model searches the web on its own (`webAccess`): as its name says (absent), yes (`native`) or no (`none`). An AI-only
 * research never uses a model that browses, fallbacks included; what the engine reads from the name is said under the choice, so that the author knows
 * when a declaration is needed. The select is the card's own (its options exist only while it is open), as every other field of a model.
 */
export function WebAccessField({ model, onChange }: { model: Pick<ChatModel, "name" | "underlyingModel" | "webAccess">; onChange: (value: ChatModel["webAccess"]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const selectId = `${id}-select`;
  const hintId = `${id}-hint`;
  const byName = modelBrowsesWeb({ model: model.name, ...(model.underlyingModel ? { underlyingModel: model.underlyingModel } : {}) }).browses;
  const value: WebAccessChoice = model.webAccess === "native" || model.webAccess === "none" ? model.webAccess : "auto";
  return (
    <div data-web-access={value} className="grid gap-1">
      <Label htmlFor={selectId} className="text-xs">
        {t("webAccess.label")}
        {model.name.trim() && <span className="sr-only"> — {model.name}</span>}
      </Label>
      <Select value={value} onValueChange={(next) => onChange(next === "native" || next === "none" ? next : undefined)}>
        <SelectTrigger id={selectId} aria-describedby={hintId} className="h-auto min-h-8 py-1.5 text-left text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHOICES.map((choice) => <SelectItem key={choice} value={choice}>{t(`webAccess.${choice}`)}</SelectItem>)}
        </SelectContent>
      </Select>
      <p id={hintId} className="text-xs text-muted-foreground">
        {value === "auto" ? `${byName ? t("webAccess.byName") : t("webAccess.notByName")} ` : ""}{t("webAccess.hint")}
      </p>
    </div>
  );
}
