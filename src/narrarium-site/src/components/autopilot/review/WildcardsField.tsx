import { useTranslation } from "react-i18next";
import { OptionalNumberField } from "@/components/autopilot/review/ReviewFields";
import { WILDCARDS_DESIGN_SERVER_VERSION, WILDCARDS_SERVER_VERSION, type ReviewForm } from "@/autopilot/reviewPolicy";

/** The fields of the room that are one text each. */
export type WildcardsTextField = "wildcardsVoices" | "wildcardsRounds" | "wildcardsMoney";

/** The switches of the room, as the form keeps them. */
export type WildcardsSwitch = "wildcardsDesign" | "wildcardsPlateau" | "wildcardsPitches" | "wildcardsDesignPlateau" | "wildcardsReview" | "wildcardsComplete";

export interface WildcardsFieldProps {
  /** The start of the ids of the fields. */
  id: string;
  form: Pick<ReviewForm, WildcardsSwitch | "wildcardsVoices" | "wildcardsRounds" | "wildcardsMoney" | "bookRound">;
  /** A switch changed. */
  onSwitch: (patch: Partial<Pick<ReviewForm, WildcardsSwitch>>) => void;
  /** A number changed, as it was typed. */
  onText: (field: WildcardsTextField, value: string) => void;
  /** What is wrong with a number, when it shows. */
  problems: Partial<Record<WildcardsTextField, string | null>>;
  /** Where the focus goes for a problem. */
  inputRef: (field: WildcardsTextField, element: HTMLInputElement | null) => void;
  /** Nothing can be edited (a run goes on, or the policy is not the author's to change here). */
  disabled: boolean;
  /** The personal server that runs the book predates the room in the autopilot: it would consult nobody. */
  unsupported: boolean;
  /** The personal server has the room but not at the other points of a design (before the pitches, at a stall of a design, before a review on request, before «Review and complete»). */
  designUnsupported?: boolean;
  /** The currency of the money cap. */
  currency: string;
  /** What one consultation costs, in words (`null`: not said, the room is off). */
  estimate: string | null;
}

/** The switches, in the two moments of a book they belong to, each with the key of its texts. */
const GROUPS: ReadonlyArray<{ key: "design" | "book"; switches: ReadonlyArray<{ key: string; field: WildcardsSwitch; design?: boolean }> }> = [
  {
    key: "design",
    switches: [
      { key: "pitches", field: "wildcardsPitches", design: true },
      { key: "design", field: "wildcardsDesign" },
      { key: "designPlateau", field: "wildcardsDesignPlateau", design: true },
      { key: "review", field: "wildcardsReview", design: true },
      { key: "complete", field: "wildcardsComplete", design: true },
    ],
  },
  { key: "book", switches: [{ key: "plateau", field: "wildcardsPlateau" }] },
];

/**
 * The room of the wildcards in the autopilot (#127, #132), in the Review tab of the configuration: in the design of the book (before the pitches, before the review of a design, when its
 * reviews stall, before a review asked on request, before «Review and complete») and when a review of the book stalls, the director triaging what it gives; the voices of a consultation,
 * the consultations at a stall and the money cap of one. Never a score, never a gate: the part says so, says that the stall of a review of the book needs a round for the book as a whole,
 * and what a consultation costs. Nothing can be chosen when the personal server would not know it, and the part says why.
 */
export function WildcardsField({ id, form, onSwitch, onText, problems, inputRef, disabled, unsupported, designUnsupported = false, currency, estimate }: WildcardsFieldProps) {
  const { t } = useTranslation();
  const headingId = `${id}-wildcards-title`;
  const off = disabled || unsupported;
  const on = (field: WildcardsSwitch, design?: boolean) => !unsupported && !(design && designUnsupported) && form[field] === true;
  const room = GROUPS.some((group) => group.switches.some((entry) => on(entry.field, entry.design)));
  const plateau = on("wildcardsPlateau");
  const stalls = plateau || on("wildcardsDesignPlateau", true);
  return (
    <section data-wildcards-field="" aria-labelledby={headingId} className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1">
        <h3 id={headingId} className="text-sm font-semibold">{t("autopilot.review.wildcards.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("autopilot.review.wildcards.intro")}</p>
      </div>
      {unsupported && <p data-review-old-server-wildcards="" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-xs font-medium">{t("autopilot.review.wildcards.oldServer", { version: WILDCARDS_SERVER_VERSION })}</p>}
      {!unsupported && designUnsupported && <p data-review-old-server-wildcards-design="" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-xs font-medium">{t("autopilot.review.wildcards.oldServerDesign", { version: WILDCARDS_DESIGN_SERVER_VERSION })}</p>}
      {GROUPS.map((group) => (
        <fieldset key={group.key} data-wildcards-group={group.key} className="space-y-1">
          <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(`autopilot.review.wildcards.groups.${group.key}`)}</legend>
          {group.switches.map((entry) => (
            <label key={entry.key} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md py-1 text-sm sm:min-h-0">
              <input
                type="checkbox"
                data-wildcards-switch={entry.key}
                className="mt-1 h-4 w-4 shrink-0 accent-primary"
                checked={on(entry.field, entry.design)}
                disabled={off || (entry.design === true && designUnsupported)}
                aria-labelledby={`${id}-wildcards-${entry.key}-label`}
                aria-describedby={`${id}-wildcards-${entry.key}-hint`}
                onChange={(event) => onSwitch({ [entry.field]: event.target.checked })}
              />
              <span className="min-w-0">
                <span id={`${id}-wildcards-${entry.key}-label`} className="block font-medium">{t(`autopilot.review.wildcards.${entry.key}.label`)}</span>
                <span id={`${id}-wildcards-${entry.key}-hint`} className="block text-xs text-muted-foreground">{t(`autopilot.review.wildcards.${entry.key}.hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ))}
      {plateau && (form.bookRound ?? "off") === "off" && (
        <p data-wildcards-needs-book-round="" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-xs font-medium">{t("autopilot.review.wildcards.needsBookRound")}</p>
      )}
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
        <OptionalNumberField
          ref={(element) => inputRef("wildcardsVoices", element)}
          id={`${id}-wildcardsVoices`}
          value={form.wildcardsVoices ?? ""}
          label={t("autopilot.review.wildcards.voices.label")}
          placeholder={t("autopilot.review.wildcards.voices.placeholder")}
          hint={t("autopilot.review.wildcards.voices.hint")}
          problem={problems.wildcardsVoices ?? null}
          disabled={off || !room}
          onChange={(value) => onText("wildcardsVoices", value)}
        />
        <OptionalNumberField
          ref={(element) => inputRef("wildcardsRounds", element)}
          id={`${id}-wildcardsRounds`}
          value={form.wildcardsRounds ?? ""}
          label={t("autopilot.review.wildcards.rounds.label")}
          placeholder={t("autopilot.review.wildcards.rounds.placeholder")}
          hint={t("autopilot.review.wildcards.rounds.hint")}
          problem={problems.wildcardsRounds ?? null}
          disabled={off || !stalls}
          onChange={(value) => onText("wildcardsRounds", value)}
        />
        <OptionalNumberField
          ref={(element) => inputRef("wildcardsMoney", element)}
          id={`${id}-wildcardsMoney`}
          value={form.wildcardsMoney ?? ""}
          label={t("autopilot.review.wildcards.money.label", { currency })}
          placeholder={t("autopilot.review.unlimited")}
          hint={t("autopilot.review.wildcards.money.hint")}
          problem={problems.wildcardsMoney ?? null}
          unit={currency}
          decimals
          disabled={off || !room}
          onChange={(value) => onText("wildcardsMoney", value)}
        />
      </div>
      {room && estimate && <p data-wildcards-estimate="" className="text-xs text-muted-foreground">{estimate}</p>}
    </section>
  );
}
